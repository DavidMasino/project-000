// Read-only telemetry readers for Mission Studio v3.0 (docs/BLUEPRINT.md): attempts, plan reviews, ghosts, and the queue
// digest's PR facts. Zero dependencies, zero subprocesses, zero writes. Every reader returns a structured result and never
// throws, so one unsafe or corrupt logbook cannot take down the rest of the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { LIVE_PR_URL_RE, lstatOrNull, validateAttemptLogPath } from './runner.mjs';
import { isStrictIsoTimestamp, loadAllGhostSpecs } from './ghost.mjs';

export const MAX_RUNS_BYTES = 16 * 1024 * 1024;
export const MAX_ATTEMPTS_BYTES = 16 * 1024 * 1024;
export const MAX_PLAN_REVIEWS_BYTES = 2 * 1024 * 1024;
export const ROUND_HISTORY_MISSING_NOTE = 'Round-level history not recorded';
export const GHOST_REPLAY_DISCLAIMER = 'a selected test failed during replay';
export const GITHUB_PR_URL_RE = LIVE_PR_URL_RE;

// Station titles are verbatim from docs/BLUEPRINT.md Section 2.
export const BLUEPRINT_SPINE_NODES = Object.freeze([
  { id: '01', key: 'architect_context', title: 'Architect Context' },
  { id: '02', key: 'plan_audit', title: 'Pre-Build Plan Audit' },
  { id: '03', key: 'preflight', title: 'Preflight & Lock-In' },
  { id: '04', key: 'builder', title: 'Builder Workbench' },
  { id: '05', key: 'local_fence', title: 'Local Fence & Deterministic Gates' },
  { id: '06', key: 'diff_audit', title: 'Cross-Lab Diff Audit' },
  { id: '07', key: 'logbooks', title: 'Tamper-Locked Logbooks' },
  { id: '08', key: 'commit_pr', title: 'Verified Commit, Push Guard & 2-Layer PR' },
  { id: '09', key: 'boss_merge', title: 'Boss Final Merge GO & Sync' },
  { id: '10', key: 'compounding_memory', title: 'Compounding Memory (Kaizen + Ghosts)' },
].map((node) => Object.freeze(node)));

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const READ_CHUNK_BYTES = 64 * 1024;

const sameId = (st, id) => st.dev === id.dev && st.ino === id.ino;
const isRealDir = (st) => st !== null && !st.isSymbolicLink() && st.isDirectory();
const errorText = (err) => String(err?.message ?? err);

// The dev/ino from the very first lstat is the identity used for the whole read (same rule as resolveGhostRepoRoot), so a
// directory swapped in at any later point fails closed. Throws; callers turn that into status 'error'.
function pinRootDir(root, expectedRootId) {
  if (typeof root !== 'string' || !root || root.includes('\0')) throw new Error('root must be a non-empty path without NUL bytes');
  // The path goes to lstat exactly as supplied: path.resolve would turn an invalid "file/.." into a valid directory.
  const firstSt = fs.lstatSync(root);
  if (!isRealDir(firstSt)) throw new Error(`root is a symlink or not a directory: ${root}`);
  const rootId = { dev: firstSt.dev, ino: firstSt.ino };
  // A trailing "/" or "/." makes lstat follow a symlinked root, so the bare name is checked as well.
  const bare = root.replace(/(?:\/\.?)+$/, '') || '/';
  if (fs.lstatSync(bare).isSymbolicLink()) throw new Error(`root is a symlink: ${root}`);
  assertRootStillPinned(bare, rootId);
  const realRoot = fs.realpathSync(root);
  assertRootStillPinned(realRoot, rootId);
  if (expectedRootId != null && !sameId(expectedRootId, rootId)) throw new Error(`root is not the expected directory: ${realRoot}`);
  return { realRoot, rootId };
}

function assertRootStillPinned(realRoot, rootId) {
  const st = lstatOrNull(realRoot);
  if (!isRealDir(st) || !sameId(st, rootId)) throw new Error(`root changed during the read: ${realRoot}`);
}

// Reads at most maxBytes + 1 bytes, so a file that grows after fstat is still refused.
function readBounded(fd, maxBytes, label) {
  const chunks = [];
  let total = 0;
  while (total <= maxBytes) {
    const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, maxBytes + 1 - total));
    const n = fs.readSync(fd, chunk, 0, chunk.length, null);
    if (n === 0) break;
    total += n;
    chunks.push(chunk.subarray(0, n));
  }
  if (total > maxBytes) throw new Error(`refusing ${label}: exceeds ${maxBytes} bytes`);
  return Buffer.concat(chunks, total);
}

function parseJsonlObjects(text) {
  const entries = [];
  let malformed = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let v = null;
    try {
      v = JSON.parse(line);
    } catch {
      // counted below
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) entries.push(v);
    else malformed++;
  }
  return { entries, malformed };
}

function readSafeHandoffJsonl(root, relFile, maxBytes, { preValidate, expectedRootId } = {}) {
  let fd;
  try {
    const { realRoot, rootId } = pinRootDir(root, expectedRootId);
    const label = `.handoff/${relFile}`;
    // "missing" must describe the pinned root, not one swapped in meanwhile.
    const missing = () => {
      assertRootStillPinned(realRoot, rootId);
      return { status: 'missing', entries: [], malformed: 0, error: null };
    };

    const handoffDir = path.join(realRoot, '.handoff');
    const dirSt = lstatOrNull(handoffDir);
    if (!dirSt) return missing();
    if (!isRealDir(dirSt)) throw new Error('refusing .handoff: symlink or not a directory');
    if (fs.realpathSync(handoffDir) !== handoffDir) throw new Error('refusing .handoff: resolves outside the root');
    preValidate?.(realRoot);

    const file = path.join(handoffDir, relFile);
    const pre = lstatOrNull(file);
    if (!pre) return missing();
    if (pre.isSymbolicLink()) throw new Error(`refusing symlinked file: ${label}`);
    if (!pre.isFile()) throw new Error(`refusing non-regular file: ${label}`);
    if (pre.nlink !== 1) throw new Error(`refusing hard-linked file: ${label}`);
    if (pre.size > maxBytes) throw new Error(`refusing ${label}: exceeds ${maxBytes} bytes`);

    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > maxBytes || !sameId(st, pre)) throw new Error(`file changed while opening: ${label}`);
    assertRootStillPinned(realRoot, rootId);
    const dirNow = lstatOrNull(handoffDir);
    if (!isRealDir(dirNow) || !sameId(dirNow, dirSt)) throw new Error(`.handoff changed while opening: ${label}`);
    const fileNow = lstatOrNull(file);
    if (!fileNow || !fileNow.isFile() || !sameId(fileNow, pre)) throw new Error(`file changed while opening: ${label}`);

    const buf = readBounded(fd, maxBytes, label);
    assertRootStillPinned(realRoot, rootId);
    const { entries, malformed } = parseJsonlObjects(new TextDecoder('utf-8', { fatal: true }).decode(buf));
    return { status: 'ok', entries, malformed, error: null };
  } catch (err) {
    return { status: 'error', entries: [], malformed: 0, error: errorText(err) };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // a failed close of a read-only descriptor never changes the result
      }
    }
  }
}

// All three return { status: 'ok' | 'missing' | 'error', entries, malformed, error }. opts.expectedRootId ({ dev, ino })
// binds the read to a directory the caller already identified. Runs come newest first, the others in file order.
export function readRunsSafe(root, opts) {
  const res = readSafeHandoffJsonl(root, 'runs.jsonl', MAX_RUNS_BYTES, { expectedRootId: opts?.expectedRootId });
  if (res.status === 'ok') res.entries.reverse();
  return res;
}

export function readAttemptsSafe(root, opts) {
  return readSafeHandoffJsonl(root, 'attempts.jsonl', MAX_ATTEMPTS_BYTES, {
    preValidate: (r) => validateAttemptLogPath(r),
    expectedRootId: opts?.expectedRootId,
  });
}

export function readPlanReviewsSafe(root, opts) {
  return readSafeHandoffJsonl(root, 'plan-reviews.jsonl', MAX_PLAN_REVIEWS_BYTES, { expectedRootId: opts?.expectedRootId });
}

// Captured ghosts as display cards. Replay verdicts are never persisted, so last_verdict is always null. One bad spec
// fails the whole load (loadAllGhostSpecs contract). Deliberately avoids resolveGhostRepoRoot, which spawns git.
export function readGhostsSafe(root, opts) {
  try {
    const { realRoot, rootId } = pinRootDir(root, opts?.expectedRootId);
    const loaded = loadAllGhostSpecs(realRoot, rootId);
    assertRootStillPinned(realRoot, rootId);
    const specs = loaded.map((s) => ({
      id: s.id,
      title: s.title,
      file: s.file,
      symbol: s.symbol,
      test_file: s.test_file,
      test_pattern: s.test_pattern,
      runner: s.runner,
      captured_at: s.captured_at,
      captured_commit: s.captured_commit,
      status: 'captured',
      last_verdict: null,
      disclaimer: GHOST_REPLAY_DISCLAIMER,
    }));
    return { status: 'ok', count: specs.length, specs, error: null };
  } catch (err) {
    return { status: 'error', count: 0, specs: [], error: errorText(err) };
  }
}

// queue-last.md header facts: { finishedAt, queueId, mode, prUrl } or null. finishedAt/queueId/mode are named as in
// parseDigestMeta (lib/studio.mjs); prUrl is null unless the digest names a real github.com pull request.
export function parseDigestPrMeta(text) {
  if (typeof text !== 'string' || !text) return null;
  const lines = text.split('\n');
  const val = (label) => {
    const prefix = `- **${label}:**`;
    return lines.find((l) => l.startsWith(prefix))?.slice(prefix.length).trim() ?? null;
  };
  const finished = val('Finished');
  const mode = val('Mode');
  const pr = (val('Combined PR') ?? '').replace(/^`(.*)`$/, '$1').replace(/^<(.*)>$/, '$1').trim();
  return {
    finishedAt: isStrictIsoTimestamp(finished) ? finished : null,
    queueId: val('Queue ID')?.replace(/`/g, '').trim().slice(0, 120) || null,
    mode: mode ? (mode.startsWith('linked mission') ? 'mission' : mode.slice(0, 60)) : 'queue',
    prUrl: GITHUB_PR_URL_RE.test(pr) ? pr : null,
  };
}
