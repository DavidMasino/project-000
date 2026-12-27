// `project000 ghost` — Ghost specs: captured past bugs replayed against the test suite. Zero dependencies.
// This module never writes to the repository: schema v1 validation/serialization, a pure in-memory patch applicator, a
// fail-closed loader for <repo>/.handoff/ghosts/*.json, 1-hop ghost selection, and the `ghost list` / `ghost haunt` CLI.
// Replays run in throwaway workspaces owned by lib/ghost-replay.mjs. That module imports this one back, so neither may
// use the other's exports at module top level.
// Every git query uses the scrubbed offline env, so inherited GIT_* overrides cannot redirect it or make it write traces.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { git, isSecretOrHandoff, isSecretPath, lstatOrNull, validateHandoffPaths } from './runner.mjs';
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
  } catch (err) {
    return fail(err.message);
  }
  if (sub === 'capture') return fail('ghost capture is not yet implemented in this version (only "ghost list" and "ghost haunt" are available).');
  return fail(sub ? `unknown ghost subcommand: ${sub}. ${USAGE}` : `missing ghost subcommand. ${USAGE}`);
}
