// Ghost replay — zero dependencies (Node.js >= 22 built-ins only).
// Child env allowlist, fail-closed sandbox resolution, `node --test` TAP summary parsing, outcome classification, a
// single-pass in-memory repo snapshot, its materializer, and the two-phase replay runner built from them.
//
// Isolation boundaries:
// - Replay itself never writes to the live repo. The baseline and the re-broken replay each run in their own fresh /tmp
//   workspace, both written from ONE in-memory snapshot.
// - Under `srt`, srt/srt-settings.example.json denies network and host credentials and limits writes to the working
//   directory, /tmp, and /private/tmp. A repo that itself lives inside /tmp is therefore still writable by replayed code.
//   srt's env trampoline (lib/sandbox.mjs) picks the sandboxed TMPDIR.
// - Under an explicit `none` there is NO OS confinement: replayed code can write anywhere this user can. Only TMPDIR is
//   redirected, to each phase's own temp subdirectory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  UTF8_BOM, applyGhostPatch, assertPinnedRoot, collectSnapshotAncestors, decodeUtf8Strict, isExcludedSnapshotPath,
  listSnapshotCandidates, readSnapshotFile, validateGhostSpec, validateNodeTestNamePattern,
} from './ghost.mjs';
import { lstatOrNull } from './runner.mjs';
import { isLoaderEnvVar, resolveSandbox, runSandboxed } from './sandbox.mjs';

export const GHOST_DEFAULT_TIMEOUT_MS = 30_000;
export const GHOST_MIN_TIMEOUT_MS = 1_000;
export const GHOST_MAX_TIMEOUT_MS = 300_000;
export const GHOST_STATUSES = Object.freeze(['PROTECTED', 'UNPROTECTED', 'DRIFTED', 'BROKEN_BASELINE', 'TIMEOUT', 'ERROR']);

// Hard ceilings for one in-memory snapshot: callers may tighten them, never raise them.
export const GHOST_MAX_WORKSPACE_FILES = 10_000;
export const GHOST_MAX_WORKSPACE_FILE_BYTES = 16 * 1024 * 1024;
export const GHOST_MAX_WORKSPACE_TOTAL_BYTES = 128 * 1024 * 1024;

// Positive allowlist: anything not named here (auth, API, DB, Git, proxy, NODE_TEST_CONTEXT, ...) never reaches a replay.
const GHOST_ENV_ALLOW = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'TMPDIR', 'TMP', 'TEMP', 'NO_COLOR', 'FORCE_COLOR', 'CI',
  'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH',
]);

export function buildGhostChildEnv(baseEnv = process.env, { tmpDir = null } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    // win32 env names are case-insensitive: emit one canonical spelling so `Path`/`PATH` or `Temp`/`TEMP` cannot coexist.
    const key = process.platform === 'win32' ? k.toUpperCase() : k;
    if (v === undefined || key === 'NODE_TEST_CONTEXT' || isLoaderEnvVar(k)) continue;
    if (GHOST_ENV_ALLOW.has(key)) out[key] = v;
  }
  if (typeof tmpDir === 'string' && tmpDir !== '') {
    out.TMPDIR = tmpDir;
    out.TMP = tmpDir;
    out.TEMP = tmpDir;
  }
  return out;
}

// Unlike resolveSandbox, `auto` never silently degrades to unsandboxed: replays execute deliberately re-broken code.
export function resolveGhostSandbox(mode = 'auto', opts = {}) {
  const adapter = resolveSandbox(mode, opts);
  if (mode === 'auto' && adapter.name !== 'srt') {
    throw new Error(
      `ghost replay requires the srt sandbox in --sandbox auto mode (${adapter.fallbackReason ?? 'srt unavailable'}); pass --sandbox none to opt into unsandboxed replay`,
    );
  }
  return adapter;
}

const TAP_COUNT_KEYS = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];
const TAP_SUMMARY_KEYS = new Set([...TAP_COUNT_KEYS, 'suites', 'duration_ms']);

const noTapSummary = () => ({ hasSummary: false, tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, executed: 0 });

// Reads ONLY the contiguous `# ` comment block that ends stdout, so earlier console output cannot pose as the summary.
// Other comments in that block (e.g. runner warnings) are ignored; a repeated summary key is ambiguous and rejected.
export function parseNodeTapExecuted(stdout) {
  const lines = String(stdout ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/g, '') // OSC sequences (never across lines: must not swallow the footer)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '') // CSI sequences
    .split('\n');
  let i = lines.length - 1;
  while (i >= 0 && lines[i].trim() === '') i--;

  const found = new Map();
  for (; i >= 0 && lines[i].startsWith('# '); i--) {
    const [, key, value] = /^# (\S*) ?(.*)$/.exec(lines[i]) ?? [];
    if (!TAP_SUMMARY_KEYS.has(key)) continue;
    if (found.has(key)) return noTapSummary();
    found.set(key, value);
  }

  const counts = {};
  for (const key of TAP_COUNT_KEYS) {
    const raw = found.get(key);
    if (raw === undefined || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return noTapSummary();
    counts[key] = Number(raw);
  }
  return { hasSummary: true, ...counts, executed: counts.pass + counts.fail };
}

// `baseline` = targeted tests on current code; `replay` = the same tests with the captured bug put back.
export function classifyGhostReplayOutcome({ phase, res, tap }) {
  if (phase !== 'baseline' && phase !== 'replay') {
    throw new Error(`unknown ghost replay phase "${phase}" (expected baseline or replay)`);
  }
  const outcome = (status, reason, executed = 0, fatal_cleanup = false) => ({ status, phase, reason, executed, fatal_cleanup });

  if (res?.error?.code === 'ECLEANUP') return outcome('ERROR', res.error.message || 'watchdog cleanup failed', 0, true);
  if (res?.error?.code === 'ETIMEDOUT') return outcome('TIMEOUT', res.error.message || 'ghost replay timed out');
  if (res?.error) return outcome('ERROR', res.error.message || 'spawn error');
  if (res?.status === null && res?.signal) return outcome('ERROR', `terminated by signal ${res.signal}`);

  if (phase === 'baseline') {
    if (res.status !== 0 || tap.fail > 0) return outcome('BROKEN_BASELINE', 'baseline test failed on current code', tap.executed);
    // DRIFTED passes the run, so an unreadable summary must never be mistaken for "0 tests executed".
    if (!tap.hasSummary) return outcome('ERROR', 'baseline test output missing valid TAP summary', 0);
    if (tap.executed < 1) return outcome('DRIFTED', 'test_pattern matched 0 executed tests (test renamed, skipped, or removed)');
    return outcome('BASELINE_OK', null, tap.executed);
  }

  // Only a recorded test failure proves protection; a bare nonzero exit (crash, cancellation) never does.
  if (tap.hasSummary && tap.fail >= 1) return outcome('PROTECTED', null, tap.executed);
  if (res.status !== 0) return outcome('ERROR', 'mutated replay exited nonzero without a recorded test failure', tap.executed);
  if (!tap.hasSummary) return outcome('ERROR', 'mutated replay output missing valid TAP summary', 0);
  if (tap.executed < 1) return outcome('DRIFTED', 'mutated replay executed 0 tests');
  return outcome('UNPROTECTED', 'resurrected bug passed targeted tests', tap.executed);
}

// ---------------------------------------------------------------------------------------------------------------
// Workspace snapshot. Its read-only file helpers live in lib/ghost.mjs, shared with capture.

// Reads the repository ONCE into memory, so the baseline and the re-broken replay run on identical bytes apart from the
// one patched target. An honest mismatch (target gone, binary, or no longer matching) returns DRIFTED; anything unsafe
// or ambiguous (bad input, race, cap exceeded, git failure) throws. Never writes to disk.
export function captureGhostWorkspaceSnapshot(realRoot, rootId, specInput, {
  env = process.env,
  timeoutMs = 15_000,
  maxFiles = GHOST_MAX_WORKSPACE_FILES,
  maxFileBytes = GHOST_MAX_WORKSPACE_FILE_BYTES,
  maxTotalBytes = GHOST_MAX_WORKSPACE_TOTAL_BYTES,
} = {}) {
  if (typeof realRoot !== 'string' || !path.isAbsolute(realRoot)) throw new Error('realRoot must be an absolute path');
  if (!rootId || !Number.isInteger(rootId.dev) || !Number.isInteger(rootId.ino)) throw new Error('a valid rootId { dev, ino } is required');
  const spec = validateGhostSpec(specInput);
  // A lone surrogate would silently become U+FFFD when encoded, so the replayed bug would not be the captured one.
  if (!spec.fixed_snippet.isWellFormed() || !spec.bug_snippet.isWellFormed()) {
    throw new Error('ghost spec snippets must not contain unpaired UTF-16 surrogates');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs must be a positive integer');
  for (const [name, value, ceiling] of [
    ['maxFiles', maxFiles, GHOST_MAX_WORKSPACE_FILES],
    ['maxFileBytes', maxFileBytes, GHOST_MAX_WORKSPACE_FILE_BYTES],
    ['maxTotalBytes', maxTotalBytes, GHOST_MAX_WORKSPACE_TOTAL_BYTES],
  ]) {
    if (!Number.isInteger(value) || value <= 0 || value > ceiling) throw new Error(`${name} must be an integer between 1 and ${ceiling}`);
  }
  assertPinnedRoot(realRoot, rootId);

  const files = new Map();
  let totalBytes = 0;
  const assertWithinCaps = (rel, size) => {
    if (size > maxFileBytes) throw new Error(`workspace snapshot file exceeds ${maxFileBytes} bytes: ${rel}`);
    if (totalBytes + size > maxTotalBytes) throw new Error(`workspace snapshot exceeds ${maxTotalBytes} total bytes at: ${rel}`);
  };
  for (const rel of listSnapshotCandidates(realRoot, env, timeoutMs)) {
    if (isExcludedSnapshotPath(rel)) continue; // before ANY filesystem access
    const segs = rel.split('/');
    const ancestors = collectSnapshotAncestors(realRoot, rootId, segs.slice(0, -1));
    if (!ancestors) continue;
    const full = path.join(realRoot, ...segs);
    const pre = lstatOrNull(full);
    if (!pre || pre.isSymbolicLink() || !pre.isFile() || pre.nlink !== 1) continue;
    if (files.size >= maxFiles) throw new Error(`workspace snapshot exceeds ${maxFiles} files`);
    assertWithinCaps(rel, pre.size);
    const file = readSnapshotFile(full, rel, pre, ancestors, assertWithinCaps);
    totalBytes += file.bytes.length;
    files.set(rel, file);
  }
  assertPinnedRoot(realRoot, rootId);

  const drifted = (reason) => ({ ok: false, status: 'DRIFTED', reason, files: null, patchedBytes: null });
  if (!files.has(spec.file) || !files.has(spec.test_file)) return drifted('target or test file missing or excluded from workspace snapshot');

  const rawTarget = files.get(spec.file).bytes;
  if (rawTarget.includes(0x00)) return drifted('target file contains NUL bytes (binary)');
  const hasBom = rawTarget.subarray(0, 3).equals(UTF8_BOM);
  let bodyText;
  try {
    bodyText = decodeUtf8Strict(hasBom ? rawTarget.subarray(3) : rawTarget);
  } catch {
    return drifted('target file is not valid UTF-8');
  }
  const patch = applyGhostPatch(bodyText, spec);
  if (patch.status !== 'APPLIED') return drifted(patch.reason);
  if (!patch.patchedText.isWellFormed()) throw new Error('patched target contains unpaired UTF-16 surrogates');
  const patchedBody = Buffer.from(patch.patchedText, 'utf8');
  const patchedBytes = hasBom ? Buffer.concat([UTF8_BOM, patchedBody]) : patchedBody;
  if (decodeUtf8Strict(patchedBody) !== patch.patchedText) throw new Error('patched target does not round-trip through UTF-8');
  if (patchedBytes.equals(rawTarget)) throw new Error('patched target is byte-identical to the original');

  return { ok: true, status: 'APPLIED', reason: null, files, patchedBytes, targetRel: spec.file, testRel: spec.test_file, patch };
}

// ---------------------------------------------------------------------------------------------------------------
// Workspace materializer.

// Everything checkable without a filesystem, so bad input can never leave a temp directory behind.
function assertMaterializable(snapshot, overrideFile) {
  if (!snapshot || !(snapshot.files instanceof Map)) throw new Error('a workspace snapshot with a files Map is required');
  if (overrideFile !== null) {
    if (!overrideFile || typeof overrideFile !== 'object' || typeof overrideFile.rel !== 'string' || !Buffer.isBuffer(overrideFile.bytes)) {
      throw new Error('overrideFile must be { rel: string, bytes: Buffer }');
    }
    if (!snapshot.files.has(overrideFile.rel)) throw new Error(`overrideFile.rel is not in the workspace snapshot: ${JSON.stringify(overrideFile.rel)}`);
  }
  const seenFiles = new Set();
  const seenDirs = new Set();
  for (const [rel, entry] of snapshot.files) {
    const shown = JSON.stringify(rel);
    if (isExcludedSnapshotPath(rel)) throw new Error(`workspace snapshot contains an unsafe or protected path: ${shown}`);
    if (!entry || !Buffer.isBuffer(entry.bytes)) throw new Error(`workspace snapshot entry bytes must be a Buffer: ${shown}`);
    if (entry.mode !== 0o644 && entry.mode !== 0o755) throw new Error(`workspace snapshot entry mode must be 0644 or 0755: ${shown}`);
    if (seenDirs.has(rel)) throw new Error(`workspace snapshot path is both a file and a directory: ${shown}`);
    const segs = rel.split('/');
    for (let i = 1; i < segs.length; i++) {
      const dir = segs.slice(0, i).join('/');
      if (seenFiles.has(dir)) throw new Error(`workspace snapshot path is both a file and a directory: ${JSON.stringify(dir)}`);
      seenDirs.add(dir);
    }
    seenFiles.add(rel);
  }
}

// Writes one snapshot into a fresh private temp workspace, optionally swapping the bytes of a single file. Names that
// differ in spelling but that this filesystem treats as equal (case, Unicode normalization, ...) are left to the kernel:
// non-recursive mkdir and exclusive writes raise EEXIST instead of silently merging or overwriting.
export function materializeGhostSnapshot(snapshot, { overrideFile = null } = {}) {
  assertMaterializable(snapshot, overrideFile);

  const posix = process.platform !== 'win32';
  // Literal /tmp, not os.tmpdir(): it is inside the srt sandbox's allowWrite list.
  const tmpBase = fs.realpathSync(posix ? '/tmp' : os.tmpdir());
  const tmpRoot = fs.mkdtempSync(path.join(tmpBase, 'p000-ghost-replay-'));
  try {
    if (posix) fs.chmodSync(tmpRoot, 0o700);
    const workDir = path.join(tmpRoot, 'work');
    fs.mkdirSync(workDir, { mode: 0o700 });
    const tmpSubdir = path.join(tmpRoot, 'tmp');
    fs.mkdirSync(tmpSubdir, { mode: 0o700 });

    const createdDirs = new Set();
    for (const [rel, entry] of snapshot.files) {
      const segs = rel.split('/');
      for (let i = 1; i < segs.length; i++) {
        const dirOrig = segs.slice(0, i).join('/');
        if (createdDirs.has(dirOrig)) continue;
        fs.mkdirSync(path.join(workDir, ...segs.slice(0, i)), { mode: 0o700 }); // never recursive: EEXIST is the collision check
        createdDirs.add(dirOrig);
      }
      const dest = path.join(workDir, ...segs);
      const bytes = overrideFile && rel === overrideFile.rel ? overrideFile.bytes : entry.bytes;
      fs.writeFileSync(dest, bytes, { flag: 'wx', mode: entry.mode });
      if (posix) fs.chmodSync(dest, entry.mode); // exact mode regardless of umask
    }
    return { tmpRoot, workDir, tmpSubdir, cleanup: () => fs.rmSync(tmpRoot, { recursive: true, force: true }) };
  } catch (err) {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (cleanupErr) {
      throw new AggregateError(
        [err, cleanupErr],
        `ghost workspace setup failed (${err?.message ?? err}) and cleanup of ${tmpRoot} also failed (${cleanupErr?.message ?? cleanupErr})`,
      );
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Two-phase replay.
const BUDGET_EXCEEDED = 'combined ghost timeout budget exceeded';

function validateReplayTimeout(timeoutMs) {
  if (timeoutMs === undefined) return GHOST_DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < GHOST_MIN_TIMEOUT_MS || timeoutMs > GHOST_MAX_TIMEOUT_MS) {
    throw new RangeError(`timeoutMs must be an integer between ${GHOST_MIN_TIMEOUT_MS} and ${GHOST_MAX_TIMEOUT_MS}`);
  }
  return timeoutMs;
}

// Returned, not thrown, so a removal failure can never mask the outcome of the phase that just ran.
function cleanupWorkspace(mat) {
  try {
    mat.cleanup();
    return null;
  } catch (err) {
    return err;
  }
}

// Internal on purpose: exported entry points resolve the adapter themselves, so callers cannot inject one.
function replayWithAdapter(realRoot, rootId, specInput, adapter, { timeoutMs = GHOST_DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  const validTimeoutMs = validateReplayTimeout(timeoutMs);
  const spec = validateGhostSpec(specInput);
  validateNodeTestNamePattern(spec.test_pattern);
  assertPinnedRoot(realRoot, rootId);

  const started = Date.now();
  const deadline = started + validTimeoutMs; // one budget for the snapshot and both phases

  const makeResult = ({ status, phase, reason, executed, fatal_cleanup }) => ({
    id: spec.id, title: spec.title, file: spec.file, symbol: spec.symbol, test_file: spec.test_file,
    status, phase, reason, duration_ms: Date.now() - started, executed, sandbox: adapter.name, fatal_cleanup,
  });
  const failure = (status, phase, reason, executed = 0) => ({ status, phase, reason, executed, fatal_cleanup: false });
  const budgetExceeded = (phase, executed) => failure('TIMEOUT', phase, BUDGET_EXCEEDED, executed);

  const runNodeTest = (mat, phase) => {
    // Without a workDir, the re-broken code would run in the caller's own directory.
    if (!mat.workDir) return failure('ERROR', phase, 'ghost workspace has no working directory');
    const childEnv = buildGhostChildEnv(env, { tmpDir: adapter.name === 'none' ? mat.tmpSubdir : null });
    const args = ['--test-reporter=tap', `--test-name-pattern=${spec.test_pattern}`, '--', spec.test_file];
    // Read the clock last: materializing and building the env both spend budget, and a stale allowance would overrun it.
    const remMs = deadline - Date.now();
    if (remMs <= 0) return budgetExceeded(phase);
    const res = runSandboxed(adapter, process.execPath, args, { cwd: mat.workDir, env: childEnv, timeoutMs: remMs, preserveProxyEnv: false });
    return classifyGhostReplayOutcome({ phase, res, tap: parseNodeTapExecuted(res.stdout) });
  };

  const runPhase = (phase, snap, overrideFile) => {
    if (deadline - Date.now() <= 0) return budgetExceeded(phase);
    const mat = materializeGhostSnapshot(snap, { overrideFile });
    let out;
    try {
      out = runNodeTest(mat, phase);
    } catch (err) {
      const cleanupErr = cleanupWorkspace(mat);
      if (!cleanupErr) throw err;
      throw new AggregateError(
        [err, cleanupErr],
        `ghost ${phase} failed (${err?.message ?? err}) and workspace cleanup of ${mat.tmpRoot} also failed (${cleanupErr.message})`,
      );
    }
    const cleanupErr = cleanupWorkspace(mat);
    if (!cleanupErr) {
      // Checked after cleanup so that both the run and the removal count. ECLEANUP must reach the caller as itself,
      // never as a timeout.
      if (out.fatal_cleanup || out.status === 'TIMEOUT') return out;
      return Date.now() > deadline ? budgetExceeded(phase, out.executed) : out;
    }
    const cleanupReason = `workspace cleanup of ${mat.tmpRoot} failed: ${cleanupErr.message}`;
    return out.fatal_cleanup
      ? { ...out, reason: `${out.reason}; ${cleanupReason}` }
      : failure('ERROR', phase, cleanupReason, out.executed);
  };

  const remSnap = deadline - Date.now();
  if (remSnap <= 0) return makeResult(budgetExceeded('patch'));
  let snap;
  try {
    // Trusted host env, never the caller's: its PATH would choose which `git` runs, outside any sandbox.
    snap = captureGhostWorkspaceSnapshot(realRoot, rootId, spec, { env: process.env, timeoutMs: remSnap });
  } catch (err) {
    if (err?.code === 'ETIMEDOUT') return makeResult(failure('TIMEOUT', 'patch', err.message));
    throw err;
  }
  if (Date.now() > deadline) return makeResult(budgetExceeded('patch'));
  if (!snap.ok) return makeResult(failure('DRIFTED', 'patch', snap.reason));

  const baseline = runPhase('baseline', snap, null);
  if (baseline.status !== 'BASELINE_OK') return makeResult(baseline);
  return makeResult(runPhase('replay', snap, { rel: spec.file, bytes: snap.patchedBytes }));
}

// Replays one captured bug: the targeted tests must pass on current code, then fail once the bug is put back.
export function replayGhostSpec(realRoot, rootId, specInput, { sandbox = 'auto', timeoutMs = GHOST_DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  validateReplayTimeout(timeoutMs);
  assertPinnedRoot(realRoot, rootId);
  const adapter = resolveGhostSandbox(sandbox);
  return replayWithAdapter(realRoot, rootId, specInput, adapter, { timeoutMs, env });
}

// Replays specs in order; `timeoutMs` applies to each spec separately. Stops at the first unconfirmed process cleanup,
// because a surviving process could interfere with every later replay.
export function replayGhostSpecs(realRoot, rootId, specs, { sandbox = 'auto', timeoutMs = GHOST_DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  if (!Array.isArray(specs)) throw new Error('specs must be an array of ghost specs');
  validateReplayTimeout(timeoutMs);
  assertPinnedRoot(realRoot, rootId);
  const adapter = resolveGhostSandbox(sandbox);
  const results = [];
  for (const spec of specs) {
    const r = replayWithAdapter(realRoot, rootId, spec, adapter, { timeoutMs, env });
    results.push(r);
    if (r.fatal_cleanup === true) return { sandbox: adapter.name, aborted: true, abort_reason: r.reason, results };
  }
  return { sandbox: adapter.name, aborted: false, abort_reason: null, results };
}
