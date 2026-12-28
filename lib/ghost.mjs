// `project000 ghost` — Ghost specs: captured past bugs replayed against the test suite. Zero dependencies.
// captureGhostSpec writes .handoff/ghosts/<id>.json; everything else here is read-only: schema v1 validation/serialization,
// a pure in-memory patch applicator, a fail-closed loader for <repo>/.handoff/ghosts/*.json, the file helpers shared by
// capture and replay, capture preparation, 1-hop ghost selection, and the `ghost list|capture|haunt` CLI.
// Replays run in throwaway workspaces owned by lib/ghost-replay.mjs. That module imports this one back, so neither may
// use the other's exports at module top level.
// Every git query uses the scrubbed offline env, so inherited GIT_* overrides cannot redirect it or make it write traces.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { git, hardenedGitArgs, isSecretOrHandoff, isSecretPath, lstatOrNull, validateHandoffPaths } from './runner.mjs';
import { GHOST_DEFAULT_TIMEOUT_MS, GHOST_MAX_TIMEOUT_MS, GHOST_MIN_TIMEOUT_MS, replayGhostSpecs } from './ghost-replay.mjs';
import { buildRepoIndex, isProtectedPath } from './map.mjs';
import { readSafeRepoFile, scrubbedOfflineGitEnv } from './mcp.mjs';
import { isSensitivePath } from './registry.mjs';

export const GHOST_SCHEMA_VERSION = 1;
export const GHOST_MAX_SPEC_BYTES = 64 * 1024;
export const GHOST_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const MAX_SNIPPET_CHARS = 32 * 1024;
const MAX_MATCH_COUNT = 100;
const MAX_PAD = 48;
const CONTROL_RE = /[\x00-\x1f\x7f]/;
// Terminal-unsafe on display: C0/C1 controls, line/paragraph separators, and bidi overrides/isolates.
const UNPRINTABLE_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/;
// Compared lowercased: on case-insensitive filesystems `.SSH` IS `.ssh`.
const CRED_ROOT_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.docker', '.kube']);
// Same set as lib/map.mjs CODE_EXTS: the files whose import edges the index is expected to know.
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.jsx', '.py']);
const isCodeRel = (rel) => CODE_EXTS.has(path.posix.extname(rel).toLowerCase());
const SANDBOX_MODES = ['auto', 'srt', 'none'];
const USAGE = 'usage: project000 ghost <list|capture|haunt> [target-dir] [options]. See --help.';

const printable = (s) => String(s).replace(UNPRINTABLE_RE, ' ');

function fail(msg) {
  console.error(`ERROR  ${printable(msg)}`);
  return 1;
}

const isRefusedPath = (p) => isProtectedPath(p) || isSecretPath(p) || isSecretOrHandoff(p);

// ---------------------------------------------------------------------------------------------------------------
// Schema v1 (pure helpers).
export function isSafeGhostId(id) {
  return typeof id === 'string' && GHOST_ID_RE.test(id) && !isRefusedPath(`${id}.json`);
}

// Shape checks only (no secret or .git/.handoff policy). Returns the path's segments, or throws.
function canonicalSegments(raw) {
  if (typeof raw !== 'string' || !raw) throw new Error('path must be a non-empty string');
  const shown = JSON.stringify(raw);
  if (raw.includes('\0')) throw new Error(`path contains a NUL byte: ${shown}`);
  if (raw.includes('\\')) throw new Error(`path must use forward slashes: ${shown}`);
  if (raw.startsWith('-')) throw new Error(`path must not start with "-": ${shown}`);
  if (path.isAbsolute(raw) || path.win32.isAbsolute(raw)) throw new Error(`path must be repo-relative: ${shown}`);
  const segs = raw.split('/');
  if (segs.some((seg) => seg === '' || seg === '.' || seg === '..')) throw new Error(`path has an empty, "." or ".." segment: ${shown}`);
  return segs;
}

// Returns the POSIX repo-relative path, or throws. Non-canonical input is refused, never rewritten.
export function normalizeRepoRelPath(raw) {
  const segs = canonicalSegments(raw);
  const shown = JSON.stringify(raw);
  for (const seg of segs) {
    if (['.git', '.handoff'].includes(seg.toLowerCase())) throw new Error(`path must not enter .git or .handoff: ${shown}`);
  }
  if (isRefusedPath(raw)) throw new Error(`refusing a protected secret/credential path: ${shown}`);
  return raw;
}

export function isStrictIsoTimestamp(raw) {
  const m = typeof raw === 'string' ? ISO_RE.exec(raw) : null;
  if (!m) return false;
  const [y, mo, d, hour, minute, second] = m.slice(1, 7).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() + 1 !== mo || date.getUTCDate() !== d) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  return m[7] === undefined || (Number(m[8]) <= 23 && Number(m[9]) <= 59);
}

// Returns a fresh object holding only the canonical schema fields (unknown fields are dropped), or throws.
export function validateGhostSpec(obj, expectedId = null) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('ghost spec must be a JSON object');
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) throw new Error('ghost spec must be a JSON object');
  const own = (field) => (Object.hasOwn(obj, field) ? obj[field] : undefined);
  const bad = (field, why) => {
    throw new Error(`invalid ghost spec: ${field} ${why}`);
  };
  const line = (field, max) => {
    const v = own(field);
    if (typeof v !== 'string' || !v || v !== v.trim() || v.length > max || CONTROL_RE.test(v)) {
      bad(field, `must be a trimmed 1..${max} character string without control characters`);
    }
    return v;
  };
  const snippet = (field) => {
    const v = own(field);
    if (typeof v !== 'string' || !v || v.length > MAX_SNIPPET_CHARS) bad(field, `must be a non-empty string of at most ${MAX_SNIPPET_CHARS} characters`);
    if (v.includes('\0')) bad(field, 'must not contain NUL bytes');
    return v;
  };
  const relPath = (field) => {
    try {
      return normalizeRepoRelPath(own(field));
    } catch (e) {
      return bad(field, `is unsafe (${e.message})`);
    }
  };

  const schemaVersion = own('schema_version');
  if (schemaVersion !== GHOST_SCHEMA_VERSION) bad('schema_version', `must be ${GHOST_SCHEMA_VERSION}`);
  const id = own('id');
  if (!isSafeGhostId(id)) bad('id', `must match ${GHOST_ID_RE} and not be a protected name`);
  if (expectedId !== null && id !== expectedId) bad('id', `"${id}" does not match its filename (expected ${JSON.stringify(expectedId)})`);
  const title = line('title', 200);
  const file = relPath('file');
  const symbol = line('symbol', 128);
  const fixedSnippet = snippet('fixed_snippet');
  const bugSnippet = snippet('bug_snippet');
  if (bugSnippet === fixedSnippet) bad('bug_snippet', 'must differ from fixed_snippet');
  const testFile = relPath('test_file');
  const pattern = own('test_pattern');
  if (typeof pattern !== 'string' || !pattern || pattern.length > 512 || CONTROL_RE.test(pattern)) {
    bad('test_pattern', 'must be a 1..512 character string without control characters');
  }
  const runner = own('runner');
  if (runner !== 'node-test') bad('runner', 'must be "node-test"');
  const capturedAt = own('captured_at');
  if (!isStrictIsoTimestamp(capturedAt)) bad('captured_at', 'must be a valid ISO-8601 timestamp with Z or a UTC offset');
  const commit = own('captured_commit');
  if (commit !== null && !(typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit))) {
    bad('captured_commit', 'must be null or a 40-character lowercase hex SHA');
  }
  return {
    schema_version: schemaVersion,
    id,
    title,
    file,
    symbol,
    fixed_snippet: fixedSnippet,
    bug_snippet: bugSnippet,
    test_file: testFile,
    test_pattern: pattern,
    runner,
    captured_at: capturedAt,
    captured_commit: commit,
  };
}

export function serializeGhostSpec(specInput) {
  const spec = validateGhostSpec(specInput);
  const jsonText = `${JSON.stringify(spec, null, 2)}\n`;
  const bytes = Buffer.byteLength(jsonText, 'utf8');
  if (bytes > GHOST_MAX_SPEC_BYTES) throw new Error(`ghost spec "${spec.id}" is ${bytes} bytes (max ${GHOST_MAX_SPEC_BYTES})`);
  return { spec, jsonText, bytes };
}

// Swaps the one exact occurrence of fixed_snippet for bug_snippet, in memory only. A missing or ambiguous match is
// DRIFTED, never a guess; `symbol` is display metadata and plays no part in matching. Throws on invalid input.
export function applyGhostPatch(fileText, spec) {
  const validSpec = validateGhostSpec(spec);
  if (typeof fileText !== 'string' || fileText.includes('\0')) throw new Error('fileText must be a string without NUL bytes');
  const needle = validSpec.fixed_snippet;
  const drifted = (matchCount, reason) => ({ status: 'DRIFTED', patchedText: null, offset: null, line: null, matchCount, reason });

  const first = fileText.indexOf(needle);
  if (first === -1) return drifted(0, 'fixed_snippet not found in target file');
  // Advance by 1, not needle.length, so overlapping matches count as ambiguous too. Counting stops at MAX_MATCH_COUNT
  // to keep repetitive files cheap, so a reported count of MAX_MATCH_COUNT means "at least that many".
  let matchCount = 1;
  let pos = fileText.indexOf(needle, first + 1);
  while (pos !== -1 && matchCount < MAX_MATCH_COUNT) {
    matchCount++;
    pos = fileText.indexOf(needle, pos + 1);
  }
  if (matchCount > 1) return drifted(matchCount, `fixed_snippet matched ${matchCount} locations (ambiguous)`);

  // Slices only: String.prototype.replace would expand $&, $', $`, $$ and $1 inside bug_snippet.
  const patchedText = fileText.slice(0, first) + validSpec.bug_snippet + fileText.slice(first + needle.length);
  let line = 1;
  for (let i = 0; i < first; i++) if (fileText.charCodeAt(i) === 10) line++;
  return { status: 'APPLIED', patchedText, offset: first, line, matchCount: 1, reason: null };
}

// ---------------------------------------------------------------------------------------------------------------
// Root resolver + loader.
const sameId = (st, id) => st.dev === id.dev && st.ino === id.ino;

export function assertPinnedRoot(realRoot, rootId) {
  const now = lstatOrNull(realRoot);
  if (!now || now.isSymbolicLink() || !now.isDirectory() || fs.realpathSync(realRoot) !== realRoot || !sameId(now, rootId)) {
    throw new Error(`repository root changed or is not a real directory: ${realRoot}`);
  }
}

// Validates targetArg as a safe repository ROOT. The dev/ino captured on the very first lstat is the identity returned:
// it is never re-captured, so a directory swapped at any later point fails closed. All path refusals run before git.
export function resolveGhostRepoRoot(targetArg = '.', env = process.env) {
  if (typeof targetArg !== 'string' || !targetArg.trim()) throw new Error('target must be a non-empty string');
  if (targetArg.includes('\0')) throw new Error('target contains a NUL byte');
  const abs = path.resolve(targetArg);
  const pre = lstatOrNull(abs);
  if (!pre) throw new Error(`target does not exist: ${abs}`);
  if (pre.isSymbolicLink()) throw new Error(`target is a symlink (refusing to follow): ${abs}`);
  if (!pre.isDirectory()) throw new Error(`target is not a directory: ${abs}`);
  const rootId = { dev: pre.dev, ino: pre.ino };
  const realRoot = fs.realpathSync(abs);

  if (path.dirname(realRoot) === realRoot) throw new Error('refusing the filesystem root as a target');
  const home = path.resolve(os.homedir());
  let realHome;
  let homeSt;
  try {
    realHome = fs.realpathSync(home);
    homeSt = fs.statSync(realHome);
  } catch (e) {
    throw new Error(`cannot resolve the home directory (${e.code ?? e.message}); refusing all targets`);
  }
  // Identity too: a differently-cased spelling of home is the same directory on case-insensitive filesystems.
  if (abs === home || realRoot === realHome || sameId(homeSt, rootId)) throw new Error('refusing the home directory itself as a target');
  for (const p of [abs, realRoot]) {
    if (p.split(/[\\/]/).some((seg) => CRED_ROOT_SEGMENTS.has(seg.toLowerCase()))) throw new Error(`refusing a credential directory as a target: ${abs}`);
    if (isSensitivePath(p) || isRefusedPath(p)) throw new Error(`refusing a protected path as a target: ${abs}`);
  }

  const top = git(realRoot, ['rev-parse', '--show-toplevel'], { env: scrubbedOfflineGitEnv(env) });
  const gitTop = !top.error && top.status === 0 ? top.stdout.replace(/\r?\n$/, '') : '';
  if (!gitTop) throw new Error(`target is not a Git work tree: ${abs}`);
  if (fs.realpathSync(gitTop) !== realRoot) throw new Error(`target must be the repository root, not a subdirectory: ${abs}`);
  validateHandoffPaths(realRoot);
  assertPinnedRoot(realRoot, rootId);
  return { root: realRoot, realRoot, rootId };
}

// Loads and validates every .handoff/ghosts/*.json, sorted by filename. One bad spec fails the whole load: a silently
// skipped ghost would read as "this bug is still guarded".
export function loadAllGhostSpecs(realRoot, rootId) {
  if (typeof realRoot !== 'string' || !path.isAbsolute(realRoot)) throw new Error('realRoot must be an absolute path');
  if (!rootId || !Number.isInteger(rootId.dev) || !Number.isInteger(rootId.ino)) throw new Error('a valid rootId { dev, ino } is required');
  assertPinnedRoot(realRoot, rootId);

  let dir = realRoot;
  for (const seg of ['.handoff', 'ghosts']) {
    dir = path.join(dir, seg);
    let st;
    try {
      st = fs.lstatSync(dir);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      assertPinnedRoot(realRoot, rootId); // "no ghosts" must describe the pinned root, not a swapped one
      return [];
    }
    if (st.isSymbolicLink()) throw new Error(`refusing symlinked directory: ${dir}`);
    if (!st.isDirectory()) throw new Error(`not a directory: ${dir}`);
    if (!fs.realpathSync(dir).startsWith(realRoot + path.sep)) throw new Error(`directory resolves outside the repository: ${dir}`);
  }

  const names = fs.readdirSync(dir)
    .filter((n) => !n.startsWith('.') && n.endsWith('.json'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const specs = [];
  for (const name of names) {
    const rel = `.handoff/ghosts/${name}`;
    if (isRefusedPath(name)) throw new Error(`refusing a protected filename: ${rel}`);
    const res = readSafeRepoFile(realRoot, rel, { maxBytes: GHOST_MAX_SPEC_BYTES, rootId });
    if (!res.exists) throw new Error(`ghost spec vanished during the scan: ${rel}`);
    let parsed;
    try {
      parsed = JSON.parse(res.text);
    } catch {
      throw new Error(`ghost spec is not valid JSON: ${rel}`);
    }
    try {
      // Re-serializing proves the canonical form also fits the size cap.
      specs.push(serializeGhostSpec(validateGhostSpec(parsed, name.slice(0, -'.json'.length))).spec);
    } catch (e) {
      throw new Error(`${rel}: ${e.message}`);
    }
  }
  assertPinnedRoot(realRoot, rootId);
  return specs;
}

// ---------------------------------------------------------------------------------------------------------------
// Read-only helpers shared with lib/ghost-replay.mjs, so capture accepts exactly the files a replay can use.
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const READ_CHUNK_BYTES = 64 * 1024;
const GIT_LS_MAX_BUFFER = 64 * 1024 * 1024;
export const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const SNAPSHOT_CRED_DIRS = new Set(['.aws', '.ssh', '.gnupg']);
const SNAPSHOT_CRED_BASENAMES = new Set([
  'authorized_keys', '.npmrc', '.netrc', '.pypirc', '.git-credentials', 'cookies.txt', 'cookies.json', 'wallet.dat',
]);
const SNAPSHOT_KEY_EXTS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx'];

// Superset of lib/map.mjs isProtectedPath and lib/runner.mjs isHiddenProtectedPath, applied to EVERY path prefix: a dirty
// tree may have replaced a tracked directory with a credential file, so ancestors must be cleared before any lstat too.
// No .env.* exceptions (.env.example included): a replay never needs env templates.
export function isExcludedSnapshotPath(rel) {
  try {
    normalizeRepoRelPath(rel);
  } catch {
    return true;
  }
  if (isProtectedPath(rel) || isSecretPath(rel) || isSecretOrHandoff(rel)) return true;
  for (const p of new Set([rel, rel.replace(/\\/g, '/')])) {
    const segs = p.split('/').filter(Boolean).map((s) => s.toLowerCase());
    for (let i = 1; i <= segs.length; i++) {
      const base = segs[i - 1];
      const parent = i >= 2 ? segs[i - 2] : '';
      if (base === '.env' || base.startsWith('.env.')) return true;
      if (SNAPSHOT_CRED_DIRS.has(base)) return true;
      if ((parent === '.docker' && base === 'config.json') || (parent === '.kube' && base === 'config')) return true;
      if (SNAPSHOT_CRED_BASENAMES.has(base) || base.startsWith('credentials')) return true;
      if (/^id_(?:rsa|ed25519|ecdsa|dsa)/i.test(base)) return true;
      // endsWith, not extname: extname('.key') is '', which would let extension-only names through.
      if (SNAPSHOT_KEY_EXTS.some((ext) => base.endsWith(ext))) return true;
    }
  }
  return false;
}

// ignoreBOM: true means "do not strip a leading BOM", so every byte survives the round trip.
export const decodeUtf8Strict = (bytes) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

// Paths printed by `git ls-files -z`, deduplicated. Throws unless the output is complete and valid UTF-8.
function listGitPaths(realRoot, lsArgs, gitEnv, timeoutMs) {
  const res = spawnSync('git', hardenedGitArgs(['-c', 'core.quotePath=false', 'ls-files', '-z', ...lsArgs]), {
    cwd: realRoot, encoding: 'buffer', env: gitEnv, timeout: timeoutMs, maxBuffer: GIT_LS_MAX_BUFFER, shell: false,
  });
  if (res.error?.code === 'ETIMEDOUT') {
    throw Object.assign(new Error(`git ls-files timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' });
  }
  if (res.error || res.status !== 0) {
    const detail = res.error?.message || res.stderr?.toString('utf8').trim() || `exit ${res.status ?? res.signal}`;
    throw new Error(`git ls-files failed: ${detail}`);
  }
  const out = res.stdout;
  if (!Buffer.isBuffer(out) || (out.length > 0 && out[out.length - 1] !== 0)) {
    throw new Error('git ls-files output not NUL-terminated (truncated or malformed index listing)');
  }
  const rels = new Set();
  let start = 0;
  while (start < out.length) {
    const end = out.indexOf(0, start);
    if (end > start) {
      try {
        rels.add(decodeUtf8Strict(out.subarray(start, end)));
      } catch {
        throw new Error('git ls-files returned a path that is not valid UTF-8');
      }
    }
    start = end + 1;
  }
  return rels;
}

// Tracked + untracked-but-not-ignored paths, deduplicated (unmerged index entries repeat a path once per stage).
// `pathspecs` narrows the listing to those exact names; `:(literal)` keeps `[`, `*` and `?` from acting as globs.
export function listSnapshotCandidates(realRoot, env, timeoutMs, pathspecs = null) {
  const args = ['--cached', '--others', '--exclude-standard'];
  if (Array.isArray(pathspecs)) args.push('--', ...pathspecs.map((rel) => `:(literal)${rel}`));
  return listGitPaths(realRoot, args, scrubbedOfflineGitEnv(env), timeoutMs);
}

// Real, non-symlink directories from the root down to the file's parent; null when the file must be skipped
// (missing / symlinked / non-directory ancestor, or an ancestor that is its own Git repository).
export function collectSnapshotAncestors(realRoot, rootId, dirSegs) {
  const ancestors = [{ dirPath: realRoot, dev: rootId.dev, ino: rootId.ino }];
  let dir = realRoot;
  for (const seg of dirSegs) {
    dir = path.join(dir, seg);
    const st = lstatOrNull(dir);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
    if (!fs.realpathSync(dir).startsWith(realRoot + path.sep)) return null;
    if (lstatOrNull(path.join(dir, '.git')) !== null) return null;
    ancestors.push({ dirPath: dir, dev: st.dev, ino: st.ino });
  }
  return ancestors;
}

const isSameNode = (st, id) => st !== null && !st.isSymbolicLink() && st.dev === id.dev && st.ino === id.ino;

// TOCTOU-safe bounded read: identity is bound across lstat → open → fstat → lstat before any byte is read.
export function readSnapshotFile(full, rel, pre, ancestors, assertWithinCaps) {
  const fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.nlink !== 1 || !isSameNode(fst, pre)) throw new Error(`file changed while opening: ${rel}`);
    assertWithinCaps(rel, fst.size);
    for (const rec of ancestors) {
      const dirNow = lstatOrNull(rec.dirPath);
      if (!isSameNode(dirNow, rec) || !dirNow.isDirectory()) throw new Error(`parent directory changed while opening: ${rel}`);
    }
    const fileNow = lstatOrNull(full);
    if (!isSameNode(fileNow, fst) || !fileNow.isFile()) throw new Error(`file changed while opening: ${rel}`);

    const chunks = [];
    const chunk = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    let fileBytes = 0;
    let n;
    while ((n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      fileBytes += n;
      assertWithinCaps(rel, fileBytes); // the file may have grown since fstat
      chunks.push(Buffer.from(chunk.subarray(0, n)));
    }
    return {
      bytes: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, fileBytes),
      mode: (fst.mode & 0o111) !== 0 ? 0o755 : 0o644,
    };
  } finally {
    fs.closeSync(fd);
  }
}

// Mirrors Node 22's own --test-name-pattern parsing (convertStringToRegExp), so a pattern Node would reject throws here
// instead of failing inside the child and looking like a broken baseline. No `s` flag: Node has none, so a pattern
// containing U+2028/U+2029 is not read as /source/flags.
export function validateNodeTestNamePattern(pattern) {
  const m = /^\/(.*)\/([a-z]*)$/.exec(pattern);
  return m ? new RegExp(m[1], m[2]) : new RegExp(pattern);
}

// ---------------------------------------------------------------------------------------------------------------
// Capture preparation.
const CAPTURE_MAX_FILE_BYTES = 16 * 1024 * 1024; // same ceiling as one replay snapshot file

function resolveCapturedCommit(realRoot, env) {
  const headRes = git(realRoot, ['rev-parse', '--verify', 'HEAD'], { env: scrubbedOfflineGitEnv(env) });
  const sha = String(headRes.stdout ?? '').trim();
  return !headRes.error && headRes.status === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null; // null: no commit yet
}

function readCaptureFile(realRoot, rootId, rel, assertWithinCap) {
  const segs = rel.split('/');
  const ancestors = collectSnapshotAncestors(realRoot, rootId, segs.slice(0, -1));
  if (!ancestors) throw new Error(`cannot capture ghost: a parent directory is missing, symlinked, or its own Git repository: ${rel}`);
  const full = path.join(realRoot, ...segs);
  const pre = lstatOrNull(full);
  if (!pre) throw new Error(`cannot capture ghost: file does not exist: ${rel}`);
  if (pre.isSymbolicLink()) throw new Error(`cannot capture ghost: refusing a symlinked file: ${rel}`);
  if (!pre.isFile()) throw new Error(`cannot capture ghost: not a regular file: ${rel}`);
  if (pre.nlink !== 1) throw new Error(`cannot capture ghost: refusing a hard-linked file: ${rel}`);
  assertWithinCap(rel, pre.size);
  return readSnapshotFile(full, rel, pre, ancestors, assertWithinCap).bytes;
}

// Checks that a replay could find and patch this ghost's files right now, using replay's own helpers, and returns the
// canonical spec. Runs no tests. Throws on any refusal and never writes. Both paths are cleared (protected names, then
// Git eligibility) before either file is opened.
export function prepareGhostCapture(targetArg, specInput, { env = process.env, maxFileBytes = 1024 * 1024, timeoutMs = 15_000 } = {}) {
  if (!Number.isInteger(maxFileBytes) || maxFileBytes <= 0 || maxFileBytes > CAPTURE_MAX_FILE_BYTES) {
    throw new Error(`maxFileBytes must be an integer between 1 and ${CAPTURE_MAX_FILE_BYTES}`);
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs must be a positive integer');
  const { realRoot, rootId } = resolveGhostRepoRoot(targetArg, env);

  const input = { ...specInput };
  const { spec, jsonText, bytes } = serializeGhostSpec({
    ...input,
    schema_version: GHOST_SCHEMA_VERSION,
    runner: 'node-test',
    captured_at: input.captured_at ?? new Date().toISOString(),
    captured_commit: input.captured_commit === undefined ? resolveCapturedCommit(realRoot, env) : input.captured_commit,
  });
  if (!spec.fixed_snippet.isWellFormed() || !spec.bug_snippet.isWellFormed()) {
    throw new Error('ghost spec snippets must not contain unpaired UTF-16 surrogates');
  }
  validateNodeTestNamePattern(spec.test_pattern);

  const rels = [spec.file, spec.test_file];
  for (const rel of rels) {
    if (isExcludedSnapshotPath(rel)) throw new Error(`cannot capture ghost: refusing a protected path that replay excludes: ${rel}`);
  }
  const eligible = listSnapshotCandidates(realRoot, env, timeoutMs, rels);
  for (const rel of rels) {
    if (!eligible.has(rel)) throw new Error(`cannot capture ghost: file is missing or ignored by Git: ${rel}`);
  }

  const assertWithinCap = (rel, size) => {
    if (size > maxFileBytes) throw new Error(`cannot capture ghost: file exceeds ${maxFileBytes} bytes: ${rel}`);
  };
  const [rawTarget] = rels.map((rel) => readCaptureFile(realRoot, rootId, rel, assertWithinCap));

  if (rawTarget.includes(0x00)) throw new Error(`cannot capture ghost: target file contains NUL bytes (binary): ${spec.file}`);
  const hasBom = rawTarget.subarray(0, 3).equals(UTF8_BOM);
  let bodyText;
  try {
    bodyText = decodeUtf8Strict(hasBom ? rawTarget.subarray(3) : rawTarget);
  } catch {
    throw new Error(`cannot capture ghost: target file is not valid UTF-8: ${spec.file}`);
  }
  const patch = applyGhostPatch(bodyText, spec);
  if (patch.status !== 'APPLIED') throw new Error(`cannot capture ghost "${spec.id}": ${patch.reason}`);
  if (!patch.patchedText.isWellFormed()) throw new Error('patched target contains unpaired UTF-16 surrogates');
  const patchedBody = Buffer.from(patch.patchedText, 'utf8');
  if (decodeUtf8Strict(patchedBody) !== patch.patchedText) throw new Error('patched target does not round-trip through UTF-8');
  const patchedBytes = hasBom ? Buffer.concat([UTF8_BOM, patchedBody]) : patchedBody;
  if (patchedBytes.equals(rawTarget)) throw new Error('patched target is byte-identical to the original');

  assertPinnedRoot(realRoot, rootId);
  return { realRoot, rootId, spec, jsonText, bytes, patch };
}

// ---------------------------------------------------------------------------------------------------------------
// Capture store: the only code in this module that writes, and only inside .handoff/ghosts/.
// Trust boundary: Node has no rename-without-replace, so the per-ID lock serializes cooperating project000 writers only
// (same boundary as lib/registry.mjs and lib/studio.mjs). An unrelated process can still race the final rename.
const EXCL_FLAGS = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW;
const nodeId = (st) => ({ dev: st.dev, ino: st.ino });

// Every path must be ignored and untracked, or a capture could end up in a commit.
function assertPathsPrivate(realRoot, env, rels) {
  const gitEnv = scrubbedOfflineGitEnv(env);
  const detail = (res) => (res.stderr || res.error?.message || `exit ${res.status ?? res.signal}`).trim();
  for (const rel of rels) {
    const ignored = git(realRoot, ['check-ignore', '-q', '--no-index', '--', rel], { env: gitEnv });
    if (!ignored.error && ignored.status === 1) throw new Error(`refusing to capture: ${rel} is not Git-ignored (add ".handoff/" to .gitignore first)`);
    if (ignored.error || ignored.status !== 0) throw new Error(`refusing to capture: could not verify that ${rel} is Git-ignored (${detail(ignored)})`);
    const tracked = git(realRoot, ['ls-files', '--error-unmatch', '--', `:(literal)${rel}`], { env: gitEnv });
    if (!tracked.error && tracked.status === 0) throw new Error(`refusing to capture: ${rel} is tracked by Git (untrack it with "git rm --cached" first)`);
    if (tracked.error || tracked.status !== 1) throw new Error(`refusing to capture: could not verify that ${rel} is untracked (${detail(tracked)})`);
  }
  // On case-insensitive filesystems a tracked `MY-BUG.json` IS `my-bug.json`, but the lookup above is case-sensitive.
  const trackedLower = new Set([...listGitPaths(realRoot, [], gitEnv, 15_000)].map((p) => p.toLowerCase()));
  for (const rel of rels) {
    if (trackedLower.has(rel.toLowerCase())) throw new Error(`refusing to capture: a case-insensitive alias of ${rel} is tracked by Git`);
  }
}

function verifyHandoffSubdir(realRoot, rootId, dirPath, expectedId = null) {
  assertPinnedRoot(realRoot, rootId);
  const st = lstatOrNull(dirPath);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Error(`not a real directory (missing, symlinked, or a file): ${dirPath}`);
  if (!fs.realpathSync(dirPath).startsWith(realRoot + path.sep)) throw new Error(`directory resolves outside the repository: ${dirPath}`);
  if (lstatOrNull(path.join(dirPath, '.git')) !== null) throw new Error(`directory is its own Git repository: ${dirPath}`);
  if (expectedId && !isSameNode(st, expectedId)) throw new Error(`directory changed during capture: ${dirPath}`);
  return nodeId(st);
}

function verifyHandoffGhostsDir(realRoot, rootId, expectedIds = null) {
  const handoffDir = path.join(realRoot, '.handoff');
  const handoffId = verifyHandoffSubdir(realRoot, rootId, handoffDir, expectedIds?.handoffId);
  const ghostsId = verifyHandoffSubdir(realRoot, rootId, path.join(handoffDir, 'ghosts'), expectedIds?.ghostsId);
  return { handoffId, ghostsId };
}

function mkdirIfMissing(dir) {
  if (lstatOrNull(dir) !== null) return;
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e; // another capture created it first; the caller validates it either way
  }
}

// Each parent is fully validated before anything is created inside it.
function ensureGhostsDir(realRoot, rootId) {
  const handoffDir = path.join(realRoot, '.handoff');
  assertPinnedRoot(realRoot, rootId);
  mkdirIfMissing(handoffDir);
  const handoffId = verifyHandoffSubdir(realRoot, rootId, handoffDir);
  mkdirIfMissing(path.join(handoffDir, 'ghosts'));
  return verifyHandoffGhostsDir(realRoot, rootId, { handoffId });
}

// The file's bytes, or null when it is missing or is not the expected single-link regular file of at most maxBytes.
function readSmallRegularFile(filePath, expectedId, maxBytes) {
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ELOOP') return null; // ELOOP: replaced by a symlink
    throw e;
  }
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.nlink !== 1 || !isSameNode(fst, expectedId) || fst.size > maxBytes) return null;
    const buf = Buffer.alloc(maxBytes);
    let len = 0;
    let n;
    while (len < maxBytes && (n = fs.readSync(fd, buf, len, maxBytes - len, null)) > 0) len += n;
    return buf.subarray(0, len);
  } finally {
    fs.closeSync(fd);
  }
}

// The extra byte exposes a file that grew. Comparing bytes as well as the inode defeats inode reuse after a delete.
function ownsFile(filePath, expectedId, expectedBytes) {
  return readSmallRegularFile(filePath, expectedId, expectedBytes.length + 1)?.equals(expectedBytes) ?? false;
}

// Deletes filePath only while it is still the file this capture created. Never throws, and never moves or renames a
// foreign file. Exported for tests.
export function _unlinkOwnedGhostFile(realRoot, rootId, dirIds, filePath, expectedId, expectedBytes = null) {
  try {
    verifyHandoffGhostsDir(realRoot, rootId, dirIds);
  } catch {
    return 'dir_changed';
  }
  try {
    const cur = lstatOrNull(filePath);
    if (!cur) return 'missing';
    if (!cur.isFile() || !isSameNode(cur, expectedId)) return 'foreign';
    if (expectedBytes && !ownsFile(filePath, expectedId, expectedBytes)) return 'foreign';
    fs.unlinkSync(filePath);
    return 'removed';
  } catch (e) {
    return e.code === 'ENOENT' ? 'missing' : 'failed';
  }
}

const isCleanupSettled = (status) => ['removed', 'missing', 'foreign'].includes(status);

// Fills a file just created with EXCL_FLAGS. `created` records progress, so cleanup knows what it can prove it owns.
function writeCreatedFile(created, bytes, fstat, afterWrite) {
  const st = fstat(created.fd);
  created.id = nodeId(st);
  if (!st.isFile() || st.nlink !== 1) throw new Error('newly created file is not a single-link regular file');
  if (process.platform !== 'win32') fs.fchmodSync(created.fd, 0o600);
  fs.writeFileSync(created.fd, bytes);
  fs.fsyncSync(created.fd);
  created.written = true;
  afterWrite?.();
  fs.closeSync(created.fd);
  created.fd = undefined;
}

// Failure path: one more try at learning the file's identity, then release the descriptor.
function releaseCreatedFile(created, fstat) {
  if (created.fd === undefined) return;
  if (created.id === null) {
    try {
      created.id = nodeId(fstat(created.fd));
    } catch {
      // identity stays unknown: the caller must not delete the file
    }
  }
  try {
    fs.closeSync(created.fd);
  } catch {
    // already closed
  }
  created.fd = undefined;
}

// Runs while the caller holds the lock. The finished temp file is renamed into place, so readers only ever see complete
// single-link JSON.
function publishGhostSpec({ realRoot, rootId, dirIds, spec, bytes, expectedBytes, force, hooks, destRel, tempRel, lockPath, ownsLock }) {
  const destPath = path.join(realRoot, destRel);
  const tmpPath = path.join(realRoot, tempRel);
  const ghostsDir = path.dirname(destPath);
  const checkDest = () => {
    const st = lstatOrNull(destPath);
    if (st && !force) throw new Error(`ghost "${spec.id}" already exists at ${destRel} (pass --force to overwrite)`);
    if (st && (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1)) {
      throw new Error(`refusing to overwrite unsafe destination ${destRel} (symlink, hard link, or not a regular file)`);
    }
    return st;
  };
  checkDest();
  verifyHandoffGhostsDir(realRoot, rootId, dirIds);

  const fstat = hooks?.fstatTmp ?? fs.fstatSync;
  // Opened outside the cleanup try: if this fails we created nothing and must remove nothing.
  const tmp = { fd: fs.openSync(tmpPath, EXCL_FLAGS, 0o600), id: null, written: false };
  let publishedRenamed = false;
  try {
    writeCreatedFile(tmp, expectedBytes, fstat);
    hooks?.beforePublish?.({ destPath, tmpPath, lockPath, ghostsDir });

    verifyHandoffGhostsDir(realRoot, rootId, dirIds);
    if (!ownsLock()) throw new Error(`capture lock for ghost "${spec.id}" was lost before publication`);
    if (!ownsFile(tmpPath, tmp.id, expectedBytes)) throw new Error(`temp file for ghost "${spec.id}" changed before publication`);
    const destNow = checkDest();

    fs.renameSync(tmpPath, destPath);
    publishedRenamed = true;
    hooks?.afterPublish?.({ destPath, ghostsDir });
    if (!ownsFile(destPath, tmp.id, expectedBytes)) {
      throw new Error(`published ghost "${spec.id}" failed identity/content verification at ${destRel} (changed right after publication)`);
    }
    return { target: realRoot, path: destRel, spec, bytes, overwritten: Boolean(destNow) };
  } catch (err) {
    releaseCreatedFile(tmp, fstat);
    if (publishedRenamed) throw err; // the temp file no longer exists, so there is nothing to clean up or report
    if (tmp.id === null) {
      throw new Error(`${err.message} (additionally, temp file identity at ${tempRel} could not be verified; left in place without blind unlink)`, { cause: err });
    }
    hooks?.beforeTmpCleanup?.({ tmpPath, ghostsDir, tmpId: tmp.id });
    const status = _unlinkOwnedGhostFile(realRoot, rootId, dirIds, tmpPath, tmp.id, tmp.written ? expectedBytes : null);
    if (!isCleanupSettled(status)) {
      throw new Error(`${err.message} (additionally, temp cleanup for ${tempRel} did not complete: status=${status})`, { cause: err });
    }
    throw err;
  }
}

// Validates a ghost with prepareGhostCapture, then atomically saves it as .handoff/ghosts/<id>.json (0600). Throws on any
// refusal. `_hooks` are test-only seams.
export function captureGhostSpec(targetArg, specInput, { force = false, env = process.env, _hooks = null } = {}) {
  const { realRoot, rootId, spec, jsonText, bytes } = prepareGhostCapture(targetArg, specInput, { env });
  const expectedBytes = Buffer.from(jsonText, 'utf8');

  const destRel = `.handoff/ghosts/${spec.id}.json`;
  const tempRel = `.handoff/ghosts/.tmp-${spec.id}-${crypto.randomBytes(6).toString('hex')}.json`;
  const lockRel = `.handoff/ghosts/.tmp-lock-${spec.id}.lock`;
  assertPathsPrivate(realRoot, env, ['.handoff/probe.md', destRel, tempRel, lockRel]);
  const dirIds = ensureGhostsDir(realRoot, rootId);

  const lockPath = path.join(realRoot, lockRel);
  const lockTokenBytes = Buffer.from(`${crypto.randomBytes(16).toString('hex')}\n`, 'utf8');
  const fstat = _hooks?.fstatLock ?? fs.fstatSync;
  const lock = { fd: undefined, id: null, written: false };
  // Last step before the first file write: a directory swapped since it was validated must not receive the lock.
  verifyHandoffGhostsDir(realRoot, rootId, dirIds);
  try {
    lock.fd = fs.openSync(lockPath, EXCL_FLAGS, 0o600);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    throw new Error(`another capture for ghost "${spec.id}" is already in progress (lock ${lockRel} exists)`, { cause: e });
  }

  let captureResult = null;
  let primaryErr = null;
  let cleanupErr = null;
  try {
    writeCreatedFile(lock, lockTokenBytes, fstat, () => _hooks?.afterLockFstat?.({ lockFd: lock.fd, lockPath, lockId: lock.id }));
    captureResult = publishGhostSpec({
      realRoot, rootId, dirIds, spec, bytes, expectedBytes, force, hooks: _hooks, destRel, tempRel, lockPath,
      ownsLock: () => ownsFile(lockPath, lock.id, lockTokenBytes),
    });
  } catch (err) {
    primaryErr = err;
  } finally {
    releaseCreatedFile(lock, fstat);
    if (lock.id === null) {
      cleanupErr = new Error(`failed to verify newly created lock identity at ${lockRel} (left in place without blind unlink; inspect and remove manually): ${primaryErr?.message ?? 'unknown error'}`, { cause: primaryErr });
    } else {
      _hooks?.beforeLockCleanup?.({ lockPath, ghostsDir: path.dirname(lockPath), lockId: lock.id });
      const status = _unlinkOwnedGhostFile(realRoot, rootId, dirIds, lockPath, lock.id, lock.written ? lockTokenBytes : null);
      if (primaryErr === null && status !== 'removed') {
        cleanupErr = new Error(`capture published ${destRel} but failed to remove lock ${lockRel} (status=${status})`);
      } else if (primaryErr !== null && !isCleanupSettled(status)) {
        cleanupErr = new Error(`${primaryErr.message} (additionally, lock cleanup for ${lockRel} did not complete: status=${status})`, { cause: primaryErr });
      }
    }
  }
  if (cleanupErr) throw cleanupErr;
  if (primaryErr) throw primaryErr;
  return captureResult;
}

// ---------------------------------------------------------------------------------------------------------------
// Seam selection.

// Picks the ghosts whose target or test file is a changed path or its direct (1-hop) import neighbor. Whenever the import
// graph cannot vouch for a file, the ghosts it might affect are selected: a skipped ghost would read as "still guarded".
export function selectGhostsForChangedPaths(realRoot, rootId, ghosts, changedPaths, { env = process.env, indexBuilder = buildRepoIndex } = {}) {
  assertPinnedRoot(realRoot, rootId);
  if (!Array.isArray(ghosts)) throw new Error('ghosts must be an array');
  if (!Array.isArray(changedPaths)) throw new Error('changedPaths must be an array');

  const changed = new Set();
  for (const p of changedPaths) {
    if (p === '') continue;
    // Shape first, so `.handoff/../.env` is refused instead of being skipped as a .handoff path.
    if (canonicalSegments(p)[0].toLowerCase() === '.handoff') continue;
    changed.add(normalizeRepoRelPath(p));
  }
  if (changed.size === 0 || ghosts.length === 0) {
    return { selected: [], truncated: false, fallbackAll: false, fallbackReason: null, matchedBy: {} };
  }

  const index = indexBuilder(realRoot, { env: scrubbedOfflineGitEnv(env), rootId });
  if (!index || index.root !== realRoot) throw new Error(`repository root changed while indexing: ${realRoot}`);
  assertPinnedRoot(realRoot, rootId); // a root swapped mid-index would otherwise look like "nothing matched"

  const selectAll = (truncated, fallbackReason, label) => ({
    selected: [...ghosts], truncated, fallbackAll: true, fallbackReason, matchedBy: Object.fromEntries(ghosts.map((g) => [g.id, label])),
  });
  if (index.truncated) return selectAll(true, 'index_truncated', 'index_truncated_fallback');
  const isUnindexedCode = (rel) => isCodeRel(rel) && !index.graph.has(rel);
  // The graph has no JSON nodes, yet code can load JSON at runtime (config files, package.json).
  const isUnindexedChangedDep = (rel) => (isCodeRel(rel) || path.posix.extname(rel).toLowerCase() === '.json') && !index.graph.has(rel);
  if ([...changed].some(isUnindexedChangedDep)) return selectAll(false, 'unindexed_changed_code', 'unindexed_changed_fallback');

  const relevant = new Set(changed);
  for (const f of changed) {
    const node = index.graph.get(f);
    if (node) for (const neighbor of [...node.imports, ...node.imported_by]) relevant.add(neighbor);
  }
  const matchedBy = {};
  const selected = ghosts.filter((g) => {
    const files = [g.file, g.test_file];
    if (files.some((f) => changed.has(f))) matchedBy[g.id] = 'direct';
    else if (files.some((f) => relevant.has(f))) matchedBy[g.id] = '1-hop-seam';
    else if (files.some(isUnindexedCode)) matchedBy[g.id] = 'unindexed_ghost_fallback';
    else return false;
    return true;
  });
  return { selected, truncated: false, fallbackAll: false, fallbackReason: null, matchedBy };
}

// ---------------------------------------------------------------------------------------------------------------
// CLI.
function formatTable(ghosts) {
  const rows = [['ID', 'FILE', 'SYMBOL', 'TITLE'], ...ghosts.map((g) => [g.id, g.file, g.symbol, g.title].map(printable))];
  const widths = [0, 1, 2].map((i) => Math.min(MAX_PAD, Math.max(...rows.map((r) => r[i].length))));
  return rows.map((r) => r.map((c, i) => (i < 3 ? c.padEnd(widths[i]) : c)).join('  ')).join('\n');
}

function listGhosts(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' } } });
  if (positionals.length > 1) return fail('ghost list takes at most one [target-dir]. See --help.');
  const { realRoot, rootId } = resolveGhostRepoRoot(positionals[0]);
  const ghosts = loadAllGhostSpecs(realRoot, rootId);
  if (values.json) console.log(JSON.stringify({ target: realRoot, ghosts }, null, 2));
  else if (!ghosts.length) console.log(`No ghosts captured yet in ${printable(realRoot)}.`);
  else console.log(`${formatTable(ghosts)}\n\n${ghosts.length} ghost${ghosts.length === 1 ? '' : 's'} in ${printable(realRoot)}`);
  return 0;
}

const CAPTURE_OPTIONS = {
  id: { type: 'string' },
  title: { type: 'string' },
  file: { type: 'string' },
  symbol: { type: 'string' },
  fixed: { type: 'string' },
  bug: { type: 'string' },
  'test-file': { type: 'string' },
  'test-pattern': { type: 'string' },
  force: { type: 'boolean' },
  json: { type: 'boolean' },
};

// Missing or invalid fields are refused by captureGhostSpec's own schema validation.
function captureGhostCli(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: CAPTURE_OPTIONS });
  if (positionals.length > 1) return fail('ghost capture takes at most one [target-dir]. See --help.');
  const { id, title, file, symbol, fixed, bug } = values;
  const result = captureGhostSpec(positionals[0], {
    id, title, file, symbol, fixed_snippet: fixed, bug_snippet: bug, test_file: values['test-file'], test_pattern: values['test-pattern'],
  }, { force: Boolean(values.force) });
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else console.log(`CAPTURED  ${printable(result.spec.id)} → ${printable(result.path)} (${result.bytes} bytes)${result.overwritten ? ' [overwritten]' : ''}`);
  return 0;
}

const HAUNT_OPTIONS = {
  id: { type: 'string', multiple: true },
  changed: { type: 'string', multiple: true },
  all: { type: 'boolean' },
  sandbox: { type: 'string' },
  timeout: { type: 'string' },
  json: { type: 'boolean' },
};

// What each status means for the founder. Raw test results mislead here: a FAILING test is the good outcome.
const RED = 31;
const STATUS_UX = {
  PROTECTED: { color: 32, meaning: 'the bug was put back and your tests caught it' },
  UNPROTECTED: { color: RED, meaning: 'the bug was put back and no test noticed' },
  DRIFTED: { color: 33, meaning: 'the code or its test has changed since capture, so this ghost could not be checked' },
  BROKEN_BASELINE: { color: RED, meaning: 'the guarding test is already broken on the current code, before the bug is put back' },
  TIMEOUT: { color: RED, meaning: 'the replay ran out of time' },
  ERROR: { color: RED, meaning: 'the replay could not be completed' },
};
const STATUS_WIDTH = Math.max(...Object.keys(STATUS_UX).map((s) => s.length));

const FALLBACK_WARNINGS = {
  index_truncated: 'the repository is too large for a complete import graph',
  unindexed_changed_code: 'the import graph is incomplete for the changed file(s) (JSON, or code that is untracked, deleted, or too large to index)',
};

function parseHauntTimeout(raw) {
  if (raw === undefined) return GHOST_DEFAULT_TIMEOUT_MS;
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : NaN;
  if (!(ms >= GHOST_MIN_TIMEOUT_MS && ms <= GHOST_MAX_TIMEOUT_MS)) {
    throw new Error(`--timeout must be a whole number of seconds from ${GHOST_MIN_TIMEOUT_MS / 1000} to ${GHOST_MAX_TIMEOUT_MS / 1000} (got ${JSON.stringify(raw)}).`);
  }
  return ms;
}

function selectForHaunt(realRoot, rootId, ghosts, { id, changed }) {
  if (changed) return selectGhostsForChangedPaths(realRoot, rootId, ghosts, changed);
  if (!id) return { selected: ghosts, truncated: false, fallbackAll: false, fallbackReason: null };
  const wanted = new Set(id);
  const known = new Set(ghosts.map((g) => g.id));
  for (const want of wanted) {
    if (!isSafeGhostId(want)) throw new Error(`invalid ghost id: ${JSON.stringify(want)}`);
    if (!known.has(want)) throw new Error(`no ghost with id "${want}" in ${realRoot}. Run "project000 ghost list" to see them.`);
  }
  return { selected: ghosts.filter((g) => wanted.has(g.id)), truncated: false, fallbackAll: false, fallbackReason: null };
}

function printHauntReport(run, summary, { selectedCount, fallbackReason }) {
  const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
  if (fallbackReason) console.log(`WARN   selected ALL ghosts to be safe: ${FALLBACK_WARNINGS[fallbackReason]}.\n`);
  const indent = ' '.repeat(STATUS_WIDTH + 2);
  for (const r of run.results) {
    const { color, meaning } = STATUS_UX[r.status];
    const label = r.status.padEnd(STATUS_WIDTH);
    console.log(`${useColor ? `\x1b[${color}m${label}\x1b[0m` : label}  ${printable(r.id)}: ${printable(r.title)}`);
    console.log(`${indent}${meaning}`);
    console.log(`${indent}code: ${printable(r.file)} (${printable(r.symbol)}), guarded by: ${printable(r.test_file)}`);
    if (r.reason) console.log(`${indent}detail: ${printable(r.reason)}`);
  }
  if (run.aborted) {
    fail(`replay aborted after ${run.results.length} of ${selectedCount} ghost(s): a test process could not be confirmed stopped, so later results could not be trusted (${run.abort_reason})`);
  }
  const extra = ['BROKEN_BASELINE', 'TIMEOUT', 'ERROR'].filter((s) => summary[s.toLowerCase()] > 0);
  const counts = ['PROTECTED', 'UNPROTECTED', 'DRIFTED', ...extra].map((s) => `${summary[s.toLowerCase()]} ${s}`);
  console.log(`\nSummary: ${counts.join(' · ')}`);
}

function hauntGhosts(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: HAUNT_OPTIONS });
  if (positionals.length > 1) return fail('ghost haunt takes at most one [target-dir]. See --help.');
  const sandbox = values.sandbox ?? 'auto';
  if (!SANDBOX_MODES.includes(sandbox)) return fail(`--sandbox must be one of ${SANDBOX_MODES.join(', ')} (got ${JSON.stringify(sandbox)}).`);
  const timeoutMs = parseHauntTimeout(values.timeout);
  if ([values.all, values.id, values.changed].filter((v) => v !== undefined).length > 1) {
    return fail('--all, --id, and --changed cannot be combined; pick one.');
  }

  const { realRoot, rootId } = resolveGhostRepoRoot(positionals[0]);
  const ghosts = loadAllGhostSpecs(realRoot, rootId);
  const { selected, truncated, fallbackAll, fallbackReason } = selectForHaunt(realRoot, rootId, ghosts, values);
  // Nothing to replay needs no sandbox, so an unavailable one is not an error here.
  const run = selected.length
    ? replayGhostSpecs(realRoot, rootId, selected, { sandbox, timeoutMs })
    : { sandbox, aborted: false, abort_reason: null, results: [] };

  const summary = Object.fromEntries(Object.keys(STATUS_UX).map((s) => [s.toLowerCase(), 0]));
  for (const r of run.results) summary[r.status.toLowerCase()]++;
  if (values.json) {
    console.log(JSON.stringify({
      target: realRoot, sandbox: run.sandbox, truncated, fallback_all: fallbackAll,
      aborted: run.aborted, abort_reason: run.abort_reason, summary, results: run.results,
    }, null, 2));
  } else if (!selected.length) {
    console.log(`No matching ghosts to haunt in ${printable(realRoot)}.`);
  } else {
    printHauntReport(run, summary, { selectedCount: selected.length, fallbackReason });
  }
  // DRIFTED is reported but not a failure: ordinary refactoring must not block work.
  return !run.aborted && run.results.every((r) => r.status === 'PROTECTED' || r.status === 'DRIFTED') ? 0 : 1;
}

export function runGhost(argv) {
  const [sub, ...rest] = argv;
  try {
    if (sub === 'list') return listGhosts(rest);
    if (sub === 'haunt') return hauntGhosts(rest);
    if (sub === 'capture') return captureGhostCli(rest);
  } catch (err) {
    return fail(err.message);
  }
  return fail(sub ? `unknown ghost subcommand: ${sub}. ${USAGE}` : `missing ghost subcommand. ${USAGE}`);
}
