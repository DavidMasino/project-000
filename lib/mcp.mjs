// `project000 mcp` — Local MCP Bridge (v2.5 Brick B). Zero dependencies (Node.js >= 22 built-ins only).
// A stdio Model Context Protocol (2025-03-26) JSON-RPC 2.0 server exposing 5 strictly read-only, offline, zero-LLM tools
// over Project 000's local context & health engines — for the Antigravity Architect seat ONLY (Codex/Claude never use it).
// Invariants: zero disk writes, zero Git mutations, zero network, zero external tool subprocesses besides read-only `git`
// (scrubbed offline env: no inherited GIT_DIR/GIT_WORK_TREE/config injection, no partial-clone lazy fetch, no optional locks).
// In server mode stdout carries newline-delimited JSON-RPC frames ONLY; diagnostics go to stderr.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildRepoIndex, searchBm25, isProtectedPath, DEFAULT_TOP, MAX_TOP } from './map.mjs';
import { git, lstatOrNull, validateHandoffPaths } from './runner.mjs';
import { isSensitivePath } from './registry.mjs';
import { sanitizedChildEnv } from './sandbox.mjs';

export const MAX_FRAME_BYTES = 1024 * 1024;
export const MCP_PROTOCOL_VERSION = '2025-03-26';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const DEFAULT_READ_MAX = 2 * 1024 * 1024;
const LOG_READ_MAX = 8 * 1024 * 1024; // .handoff/*.jsonl ledgers grow over time; still bounded + fail-closed
const MAX_SEAM_PATHS = 25;
const MAX_QUERY_CHARS = 1000;
const DEFAULT_STATUS_LIMIT = 10;
const MAX_STATUS_LIMIT = 50;
const NODE_MIN_MAJOR = 22;
const LAYER1 = ['AGENTS.md', 'PROFILE.md', 'STATUS.md', 'TASKS.md', 'GEMINI.md', 'CLAUDE.md'];
const LAYER2 = ['SECURITY.md', 'DECISIONS.md'];
const LAYER1_MAX_LINES = 200;
const GITIGNORE_REQUIRED = ['.env', '.env.*', '.handoff/'];
const DOCTOR_BINS = [
  { id: 'node', required: true },
  { id: 'git', required: true },
  { id: 'gh', required: false },
  { id: 'claude', required: false },
  { id: 'codex', required: false },
  { id: 'srt', required: false },
];
const SUMMARY_STR_MAX = 240;

function readCliVersion() {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Scrubbed offline Git env (mirrors lib/studio.mjs sanitizedGitEnv): loader vars dropped, every inherited repository /
// index / object-store / config-injection override deleted, so read-only queries can never be redirected outside the
// pinned root, trigger a partial-clone lazy fetch, prompt for credentials, or take optional index locks.
const GIT_SCRUB_VARS = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM',
]);
export function scrubbedOfflineGitEnv(env = process.env) {
  const out = sanitizedChildEnv(env);
  // Superset of the named list: EVERY inherited GIT_* variable is dropped — including GIT_TRACE* / GIT_TRACE2* destinations
  // that would make a read-only query write trace files anywhere on disk.
  for (const k of Object.keys(out)) {
    const up = k.toUpperCase();
    if (GIT_SCRUB_VARS.has(up) || up.startsWith('GIT_')) delete out[k];
  }
  out.GIT_NO_LAZY_FETCH = '1';
  out.GIT_TERMINAL_PROMPT = '0';
  out.GIT_OPTIONAL_LOCKS = '0';
  // Trace2 explicitly off: the env value overrides any trace2.*Target set in a user's global gitconfig.
  out.GIT_TRACE2 = '0';
  out.GIT_TRACE2_EVENT = '0';
  out.GIT_TRACE2_PERF = '0';
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Containment.
// Fail-closed: if the home directory cannot be resolved to a real path, no target can be proven not to be it.
function realHomedir() {
  const home = os.homedir();
  try {
    return fs.realpathSync(home);
  } catch (e) {
    throw new Error(`cannot resolve the home directory (${e?.code ?? e?.message ?? e}); refusing all targets`);
  }
}

// Host credential directories that must never become a repository root: inside them, protected files such as
// .docker/config.json or .kube/config become repo-relative "config.json" / "config" and slip past isProtectedPath.
const CRED_ROOT_SEGMENTS = new Set(['.docker', '.kube']);

// Filesystem identity of a validated repository root (a real, non-symlink directory at its own real path).
function rootIdentity(realRoot) {
  let real = null;
  try {
    real = fs.realpathSync(realRoot);
  } catch {
    real = null;
  }
  const st = lstatOrNull(realRoot);
  if (real !== realRoot || !st || st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`repository root is not a real directory: ${realRoot}`);
  }
  return { dev: st.dev, ino: st.ino };
}
function assertRootIdentity(realRoot, id) {
  const now = rootIdentity(realRoot);
  if (now.dev !== id.dev || now.ino !== id.ino) throw new Error(`repository root changed during the request: ${realRoot}`);
}

// Returns the real path of a safe repository ROOT, or throws. Never follows a symlinked target; refuses the filesystem
// root, the home directory itself, secret/credential dirs, non-Git dirs, and subdirectories of a repo. With pinnedRoot,
// the target must BE the pinned root.
export function resolveSafeRepoTarget(targetArg, pinnedRoot = null, env = process.env) {
  return resolveSafeRepoTargetWithId(targetArg, pinnedRoot, env).root;
}

function resolveSafeRepoTargetWithId(targetArg, pinnedRoot = null, env = process.env) {
  if (typeof targetArg !== 'string' || !targetArg.trim()) throw new Error('target must be a non-empty string');
  if (targetArg.includes('\0')) throw new Error('target contains a NUL byte');
  const abs = path.resolve(targetArg);
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    throw new Error(`target does not exist: ${abs}`);
  }
  if (st.isSymbolicLink()) throw new Error(`target is a symlink (refusing to follow): ${abs}`);
  if (!st.isDirectory()) throw new Error(`target is not a directory: ${abs}`);
  const realTarget = fs.realpathSync(abs);
  if (realTarget.split(path.sep).some((seg) => CRED_ROOT_SEGMENTS.has(seg))) throw new Error(`refusing a credential directory as a target: ${abs}`);
  if (pinnedRoot && realTarget !== pinnedRoot) throw new Error(`target is outside the pinned --root: ${abs}`);
  if (path.dirname(realTarget) === realTarget) throw new Error('refusing the filesystem root as a target');
  if (realTarget === realHomedir() || abs === path.resolve(os.homedir())) throw new Error('refusing the home directory itself as a target');
  if (isSensitivePath(abs) || isSensitivePath(realTarget)) throw new Error(`refusing a protected secret path: ${abs}`);
  const top = git(realTarget, ['rev-parse', '--show-toplevel'], { env: scrubbedOfflineGitEnv(env) });
  const gitTop = top.status === 0 && !top.error ? top.stdout.trim() : '';
  if (!gitTop) throw new Error(`target is not a Git work tree: ${abs}`);
  let realTop;
  try {
    realTop = fs.realpathSync(gitTop);
  } catch {
    throw new Error(`cannot resolve the repository root of: ${abs}`);
  }
  if (realTop !== realTarget) throw new Error(`target must be the repository root, not a subdirectory: ${abs}`);
  const id = rootIdentity(realTarget);
  if (id.dev !== st.dev || id.ino !== st.ino) throw new Error(`target changed during validation: ${abs}`);
  return { root: realTarget, rootId: id };
}

// Single-open fail-closed reader: the ONLY path by which this module reads repo files (no downstream reopen). Every
// ancestor must be a real directory inside realRoot; the file a regular single-link file <= maxBytes, opened
// O_NOFOLLOW | O_NONBLOCK (a swapped-in FIFO never blocks); fd, file, and ancestors must keep the checked dev/ino.
// Missing → { exists: false, text: null }; symlink / hard link / FIFO / oversize / race → throws.
export function readSafeRepoFile(realRoot, rel, { maxBytes = DEFAULT_READ_MAX, rootId: expectedRootId = null } = {}) {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || path.win32.isAbsolute(rel) || rel.includes('\\') || rel.includes('\0')) {
    throw new Error(`refusing unsafe repo path: ${String(rel)}`);
  }
  const segs = rel.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`refusing unsafe repo path: ${rel}`);
  if (isProtectedPath(rel)) throw new Error(`refusing a protected secret/credential path: ${rel}`);
  const inside = (p) => p === realRoot || p.startsWith(realRoot + path.sep);
  // The root itself is ancestor #0: it must still be the real, non-symlink directory it resolved to and keep its dev/ino
  // through the read (and match expectedRootId when bound to a request), so a root swapped mid-request fails closed.
  let rootId;
  try {
    rootId = rootIdentity(realRoot);
    if (expectedRootId && (rootId.dev !== expectedRootId.dev || rootId.ino !== expectedRootId.ino)) {
      throw new Error('repository root changed during the request');
    }
  } catch (e) {
    throw new Error(`refusing ${rel}: ${e.message}`);
  }
  const ancestors = [{ dirPath: realRoot, ...(expectedRootId ?? rootId) }];
  let dir = realRoot;
  for (const s of segs.slice(0, -1)) {
    dir = path.join(dir, s);
    const st = lstatOrNull(dir);
    if (!st) return { exists: false, text: null };
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`refusing ${rel}: ancestor is a symlink or not a directory`);
    if (!inside(fs.realpathSync(dir))) throw new Error(`refusing ${rel}: ancestor resolves outside the repository`);
    ancestors.push({ dirPath: dir, dev: st.dev, ino: st.ino });
  }
  const full = path.join(realRoot, ...segs);
  const pre = lstatOrNull(full);
  if (!pre) return { exists: false, text: null };
  if (pre.isSymbolicLink()) throw new Error(`refusing symlinked file: ${rel}`);
  if (!pre.isFile()) throw new Error(`refusing non-regular file: ${rel}`);
  if (pre.nlink !== 1) throw new Error(`refusing hard-linked file: ${rel}`);
  if (pre.size > maxBytes) throw new Error(`refusing ${rel}: exceeds ${maxBytes} bytes`);
  let fd;
  try {
    try {
      fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    } catch (err) {
      throw new Error(`refusing ${rel}: open failed (${err.code ?? err.message})`);
    }
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > maxBytes || st.dev !== pre.dev || st.ino !== pre.ino) {
      throw new Error(`refusing ${rel}: file changed during read`);
    }
    for (const rec of ancestors) {
      const now = lstatOrNull(rec.dirPath);
      if (!now || now.isSymbolicLink() || !now.isDirectory() || now.dev !== rec.dev || now.ino !== rec.ino) {
        throw new Error(`refusing ${rel}: ancestor changed during read`);
      }
    }
    const fileNow = lstatOrNull(full);
    if (!fileNow || fileNow.isSymbolicLink() || !fileNow.isFile() || fileNow.dev !== st.dev || fileNow.ino !== st.ino) {
      throw new Error(`refusing ${rel}: file changed during read`);
    }
    const out = Buffer.alloc(maxBytes + 1);
    let len = 0;
    while (len < out.length) {
      const n = fs.readSync(fd, out, len, out.length - len, null);
      if (!n) break;
      len += n;
    }
    if (len > maxBytes) throw new Error(`refusing ${rel}: exceeds ${maxBytes} bytes`);
    return { exists: true, text: out.subarray(0, len).toString('utf8').replace(/^\uFEFF/, '') };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Tool definitions (every inputSchema is closed: additionalProperties false).
const TARGET_PROP = { type: 'string', description: 'Absolute path to the Git repository ROOT (required when unpinned — always pass the active workspace root; optional only when the server is pinned with --root).' };
const READ_ONLY = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
export const TOOL_DEFINITIONS = Object.freeze([
  {
    name: 'project000_map_overview',
    description: 'Read-only overview of the repo import graph over Git-tracked files: file/chunk/edge counts and the top 10 most-imported hub files.',
    inputSchema: { type: 'object', properties: { target: TARGET_PROP }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'project000_map_seams',
    description: 'Read-only 1-hop seam map (imports, imported_by, exports) for 1..25 tracked JS/TS/Python files given as repo-relative paths.',
    inputSchema: {
      type: 'object',
      properties: {
        target: TARGET_PROP,
        paths: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, maxItems: MAX_SEAM_PATHS, description: 'Repo-relative tracked code file paths.' },
      },
      required: ['paths'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'project000_map_search',
    description: 'Read-only function-level Okapi BM25 lexical search over Git-tracked source chunks.',
    inputSchema: {
      type: 'object',
      properties: {
        target: TARGET_PROP,
        query: { type: 'string', minLength: 1, maxLength: MAX_QUERY_CHARS, description: 'Search text (identifiers or words).' },
        top: { type: 'integer', minimum: 1, maximum: MAX_TOP, description: `Max hits (default ${DEFAULT_TOP}).` },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'project000_doctor',
    description: 'Offline readiness check: node >= 22, local executables on PATH (never executed), and Project 000 repo hygiene (Layer 1/2 files, Layer 1 line budget, .gitignore rules, OS revision).',
    inputSchema: { type: 'object', properties: { target: TARGET_PROP }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'project000_status',
    description: 'Read-only Project 000 status: OS revision, the most recent Switchboard runs (summary fields only), the latest plan review, and the audit count.',
    inputSchema: {
      type: 'object',
      properties: {
        target: TARGET_PROP,
        limit: { type: 'integer', minimum: 1, maximum: MAX_STATUS_LIMIT, description: `Recent runs to return (default ${DEFAULT_STATUS_LIMIT}).` },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
].map((t) => Object.freeze(t)));

// ---------------------------------------------------------------------------------------------------------------
// Tool implementations.
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkArgs(args, allowed) {
  if (args === undefined) return {};
  if (!isPlainObject(args)) throw new Error('arguments must be an object');
  for (const k of Object.keys(args)) if (!allowed.includes(k)) throw new Error(`unknown argument: ${k}`);
  return args;
}

function optionalInt(args, key, min, max, dflt) {
  if (args[key] === undefined) return dflt;
  const v = args[key];
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${key} must be an integer ${min}..${max}`);
  return v;
}

function topHubs(index) {
  return [...index.graph]
    .filter(([, n]) => n.imported_by.length > 0)
    .sort((a, b) => b[1].imported_by.length - a[1].imported_by.length || (a[0] < b[0] ? -1 : 1))
    .slice(0, 10)
    .map(([file, n]) => ({ file, imported_by: n.imported_by.length }));
}

function normalizeSeamPath(raw) {
  if (typeof raw !== 'string' || !raw) throw new Error('paths entries must be non-empty strings');
  if (raw.includes('\0')) throw new Error('paths entry contains a NUL byte');
  if (path.isAbsolute(raw) || path.win32.isAbsolute(raw)) throw new Error(`paths must be repo-relative: ${raw}`);
  const slashed = raw.replace(/\\/g, '/');
  if (slashed.split('/').includes('..')) throw new Error(`path escapes the repository root: ${raw}`);
  let rel = path.posix.normalize(slashed);
  while (rel.startsWith('./')) rel = rel.slice(2);
  if (!rel || rel === '.' || rel === '..' || rel.startsWith('../')) throw new Error(`path escapes the repository root: ${raw}`);
  if (isProtectedPath(raw) || isProtectedPath(rel)) throw new Error(`refusing a protected secret/credential path: ${raw}`);
  return rel;
}

// PATH lookup purely via stat + access(X_OK): the candidate binaries are NEVER executed.
function findExecutable(name, envPath) {
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of String(envPath ?? '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue; // relative PATH entries would resolve against an arbitrary cwd
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      try {
        if (!fs.statSync(p).isFile()) continue;
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch {
        // not here
      }
    }
  }
  return null;
}

function gitignoreIssues(text) {
  const norm = (p) => p.replace(/^\*\*\//, '').replace(/^\//, '').replace(/\/$/, '');
  const active = new Map(GITIGNORE_REQUIRED.map((r) => [r, false]));
  const unignored = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const neg = line.startsWith('!');
    const pattern = norm(neg ? line.slice(1) : line);
    if (!pattern) continue;
    for (const rule of GITIGNORE_REQUIRED) if (norm(rule) === pattern) active.set(rule, !neg);
    if (neg) {
      const lower = pattern.toLowerCase();
      const base = path.posix.basename(lower);
      const negatesEnv = (base === '.env' || base.startsWith('.env.')) && base !== '.env.example';
      const negatesHandoff = lower === '.handoff' || lower.startsWith('.handoff/') || base === '.handoff';
      if (negatesEnv || negatesHandoff) unignored.push(line);
    }
  }
  return { missing: GITIGNORE_REQUIRED.filter((r) => !active.get(r)), unignored };
}

const parseOsRevision = (text) => text?.match(/^\*\*OS Revision:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m)?.[1] ?? null;
const parseOsVersion = (text) => text?.match(/^\*\*OS Version:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m)?.[1] ?? null;

function parseJsonl(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (isPlainObject(v)) out.push(v);
    } catch {
      // damaged line: skipped
    }
  }
  return out;
}

const safeStr = (v) => {
  const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ');
  return s.length > SUMMARY_STR_MAX ? `${s.slice(0, SUMMARY_STR_MAX - 1)}…` : s;
};
function pickSafe(entry, keys) {
  const out = {};
  for (const k of keys) {
    const v = entry[k];
    if (v === undefined) continue;
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (typeof v === 'string') out[k] = safeStr(v);
  }
  return out;
}
const RUN_FIELDS = ['run_id', 'timestamp', 'branch', 'verdict', 'rounds', 'max_rounds', 'check_passed', 'tests_passed', 'files_changed', 'duration_ms', 'pr_url', 'model_build', 'model_review', 'sandbox', 'queue_id'];
const PLAN_FIELDS = ['timestamp', 'branch', 'verdict', 'model_review', 'brief_sha256', 'duration_ms'];

export function createMcpDispatcher({ pinnedRoot = null, cliVersion = readCliVersion(), env = process.env } = {}) {
  const safeGitEnv = scrubbedOfflineGitEnv(env);
  const resolveTarget = (args) => resolveSafeRepoTargetWithId(args.target === undefined ? (pinnedRoot ?? process.cwd()) : args.target, pinnedRoot, env);
  // Index the validated root bound to its validated filesystem identity: map.mjs re-checks the root's dev/ino around
  // every file read (rootId), and the result is discarded unless the index resolved to the same root and it stays unchanged.
  const indexRoot = ({ root, rootId }) => {
    const index = buildRepoIndex(root, { env: safeGitEnv, rootId });
    if (index.root !== root) throw new Error(`repository root changed during the request: ${root}`);
    assertRootIdentity(root, rootId);
    return index;
  };

  const listedTools = pinnedRoot
    ? TOOL_DEFINITIONS
    : Object.freeze(TOOL_DEFINITIONS.map((t) => Object.freeze({
      ...t,
      inputSchema: {
        ...t.inputSchema,
        required: t.inputSchema.required?.includes('target')
          ? t.inputSchema.required
          : ['target', ...(t.inputSchema.required ?? [])],
      },
    })));
  const tools = {
    project000_map_overview(rawArgs) {
      const args = checkArgs(rawArgs, ['target']);
      const target = resolveTarget(args);
      const index = indexRoot(target);
      return {
        target: target.root, scanned_files: index.scanned_files, code_files: index.code_files, chunk_count: index.chunk_count,
        edge_count: index.edge_count, truncated: index.truncated, duration_ms: index.duration_ms, top_hubs: topHubs(index),
      };
    },
    project000_map_seams(rawArgs) {
      const args = checkArgs(rawArgs, ['target', 'paths']);
      if (!Array.isArray(args.paths) || args.paths.length < 1 || args.paths.length > MAX_SEAM_PATHS) {
        throw new Error(`paths must be an array of 1..${MAX_SEAM_PATHS} strings`);
      }
      const reqs = args.paths.map((raw) => ({ raw, rel: normalizeSeamPath(raw) }));
      const target = resolveTarget(args);
      const index = indexRoot(target);
      const seams = [];
      for (const { raw, rel } of reqs) {
        let st = null;
        try {
          st = lstatOrNull(path.join(index.root, rel));
        } catch {
          st = null;
        }
        if (st?.isSymbolicLink()) throw new Error(`refusing a symlink: ${raw}`);
        const node = index.graph.get(rel);
        if (!node) throw new Error(`not a tracked, readable code file: ${raw}`);
        if (!seams.some((s) => s.file === rel)) seams.push({ file: rel, imports: node.imports, imported_by: node.imported_by, exports: node.exports });
      }
      assertRootIdentity(target.root, target.rootId);
      return { target: target.root, duration_ms: index.duration_ms, seams };
    },
    project000_map_search(rawArgs) {
      const args = checkArgs(rawArgs, ['target', 'query', 'top']);
      if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('query must be a non-empty string');
      if ([...args.query].length > MAX_QUERY_CHARS) throw new Error(`query must be <= ${MAX_QUERY_CHARS} characters`);
      const top = optionalInt(args, 'top', 1, MAX_TOP, DEFAULT_TOP);
      const target = resolveTarget(args);
      const index = indexRoot(target);
      return { target: target.root, query: args.query, top, duration_ms: index.duration_ms, hits: searchBm25(index, args.query, { top }) };
    },
    project000_doctor(rawArgs) {
      const args = checkArgs(rawArgs, ['target']);
      const { root, rootId } = resolveTarget(args);
      const checks = [];
      const add = (id, status, required, detail) => checks.push({ id, status, required, detail });

      const nodeVersion = String(process.versions.node);
      const major = Number.parseInt(nodeVersion, 10);
      add('node_version', major >= NODE_MIN_MAJOR ? 'PASS' : 'FAIL', true, `v${nodeVersion}${major >= NODE_MIN_MAJOR ? '' : ` (need >= ${NODE_MIN_MAJOR})`}`);
      for (const { id, required } of DOCTOR_BINS) {
        const found = findExecutable(id, env.PATH);
        add(`bin_${id}`, found ? 'PASS' : required ? 'FAIL' : 'WARN', required, found ? `found on PATH (not executed)` : `not found on PATH`);
      }

      // Every hygiene file is read once bound to the validated rootId (swapped root or unsafe file → whole tool errors).
      const files = new Map();
      for (const rel of [...LAYER1, ...LAYER2, '.gitignore']) files.set(rel, readSafeRepoFile(root, rel, { rootId }));
      const missing1 = LAYER1.filter((f) => !files.get(f).exists);
      add('layer1_files', missing1.length ? 'FAIL' : 'PASS', true, missing1.length ? `missing: ${missing1.join(', ')}` : 'all present');
      const missing2 = LAYER2.filter((f) => !files.get(f).exists);
      add('layer2_files', missing2.length ? 'FAIL' : 'PASS', true, missing2.length ? `missing: ${missing2.join(', ')}` : 'all present');
      const total = LAYER1.reduce((sum, f) => sum + ((files.get(f).text ?? '').match(/\n/g) ?? []).length, 0);
      add('layer1_lines', total <= LAYER1_MAX_LINES ? 'PASS' : 'FAIL', true, `${total} lines (limit ${LAYER1_MAX_LINES})`);
      const gi = files.get('.gitignore');
      const { missing: giMissing, unignored: giUnignored } = gi.exists ? gitignoreIssues(gi.text) : { missing: GITIGNORE_REQUIRED, unignored: [] };
      const giBad = !gi.exists || giMissing.length > 0 || giUnignored.length > 0;
      const giDetail = !gi.exists
        ? '.gitignore missing'
        : giBad
          ? [giMissing.length ? `missing: ${giMissing.join(', ')}` : null, giUnignored.length ? `unignored: ${giUnignored.join(', ')}` : null].filter(Boolean).join('; ')
          : GITIGNORE_REQUIRED.join(', ');
      add('gitignore_rules', giBad ? 'FAIL' : 'PASS', true, giDetail);
      const agents = files.get('AGENTS.md').text;
      const osRevision = parseOsRevision(agents);
      const osVersion = parseOsVersion(agents);
      add('os_revision', osRevision ? 'PASS' : 'WARN', false, osRevision ? `OS Version v${osVersion ?? '?'} · OS Revision ${osRevision}` : 'AGENTS.md has no OS Revision stamp');

      return { ok: !checks.some((c) => c.status === 'FAIL'), offline: true, target: root, checks };
    },
    project000_status(rawArgs) {
      const args = checkArgs(rawArgs, ['target', 'limit']);
      const limit = optionalInt(args, 'limit', 1, MAX_STATUS_LIMIT, DEFAULT_STATUS_LIMIT);
      const { root, rootId } = resolveTarget(args);
      validateHandoffPaths(root);
      assertRootIdentity(root, rootId);
      const agents = readSafeRepoFile(root, 'AGENTS.md', { rootId });
      const runs = parseJsonl(readSafeRepoFile(root, '.handoff/runs.jsonl', { maxBytes: LOG_READ_MAX, rootId }).text);
      const plans = parseJsonl(readSafeRepoFile(root, '.handoff/plan-reviews.jsonl', { maxBytes: LOG_READ_MAX, rootId }).text);
      const audits = parseJsonl(readSafeRepoFile(root, '.handoff/audits.jsonl', { maxBytes: LOG_READ_MAX, rootId }).text);
      const recentRuns = runs.slice(-limit).reverse().map((r) => {
        const out = pickSafe(r, RUN_FIELDS);
        if (isPlainObject(r.learning)) {
          const learning = pickSafe(r.learning, ['what', 'how', 'why', 'watch']);
          if (Object.keys(learning).length) out.learning = learning;
        }
        return out;
      });
      const lastPlan = plans.at(-1);
      const latestPlanReview = lastPlan
        ? { ...pickSafe(lastPlan, PLAN_FIELDS), blockers_count: Array.isArray(lastPlan.blockers) ? lastPlan.blockers.length : 0 }
        : null;
      return { target: root, os_revision: parseOsRevision(agents.text), recent_runs: recentRuns, latest_plan_review: latestPlanReview, audits_count: audits.length };
    },
  };

  const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
  const err = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  const validId = (id) => id === null || typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));

  function callTool(name, args) {
    try {
      const result = tools[name](args);
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false };
    } catch (e) {
      return { content: [{ type: 'text', text: String(e?.message ?? e) }], isError: true };
    }
  }

  // One JSON-RPC message → response object, or null for a notification.
  function handleMessage(msg) {
    if (!isPlainObject(msg)) return err(null, -32600, 'Invalid Request');
    const hasId = Object.hasOwn(msg, 'id');
    if (hasId && !validId(msg.id)) return err(null, -32600, 'Invalid Request: id must be a string, number, or null');
    const id = hasId ? msg.id : null;
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(id, -32600, 'Invalid Request');
    if (msg.params !== undefined && msg.params !== null && typeof msg.params !== 'object') {
      return hasId ? err(id, -32602, 'Invalid params') : null;
    }
    const params = msg.params ?? {};
    let response;
    try {
      switch (msg.method) {
        case 'initialize':
          response = ok(id, { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'project000', version: cliVersion } });
          break;
        case 'ping':
          response = ok(id, {});
          break;
        case 'tools/list':
          response = ok(id, { tools: listedTools });
          break;
        case 'tools/call': {
          if (!isPlainObject(params) || typeof params.name !== 'string') {
            response = err(id, -32602, 'Invalid params: tools/call requires a string name');
          } else if (!Object.hasOwn(tools, params.name)) {
            response = err(id, -32602, `Unknown tool: ${params.name}`);
          } else if (!hasId) {
            return null; // a tool call sent as a notification has nobody to answer: never run it
          } else {
            response = ok(id, callTool(params.name, params.arguments));
          }
          break;
        }
        default:
          // Notifications (notifications/initialized, notifications/cancelled, ...) are accepted silently.
          response = err(id, -32601, `Method not found: ${msg.method}`);
      }
    } catch (e) {
      response = err(id, -32603, `Internal error: ${String(e?.message ?? e)}`);
    }
    return hasId ? response : null;
  }

  // One decoded line → response (object or array), or null when nothing must be sent.
  function handleLine(line) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return err(null, -32700, 'Parse error');
    }
    if (Array.isArray(parsed)) {
      if (!parsed.length) return err(null, -32600, 'Invalid Request: empty batch');
      const out = parsed.map(handleMessage).filter((r) => r !== null);
      return out.length ? out : null;
    }
    return handleMessage(parsed);
  }

  return { handleLine, handleMessage, callTool, oversizeResponse: () => err(null, -32600, `Invalid Request: frame exceeds ${MAX_FRAME_BYTES} bytes`) };
}

// ---------------------------------------------------------------------------------------------------------------
// CLI / stdio server.
function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

export function runMcp(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { root: { type: 'string' } } });
  } catch (e) {
    return fail(e.message);
  }
  if (parsed.positionals.length) return fail(`mcp takes no positional arguments (got: ${parsed.positionals[0]}). See --help.`);
  const env = process.env;
  let pinnedRoot = null;
  if (parsed.values.root !== undefined) {
    try {
      pinnedRoot = resolveSafeRepoTarget(parsed.values.root, null, env);
    } catch (e) {
      return fail(`--root rejected: ${e.message}`);
    }
  }
  const dispatcher = createMcpDispatcher({ pinnedRoot, cliVersion: readCliVersion(), env });
  console.error(`project000 mcp: serving MCP ${MCP_PROTOCOL_VERSION} on stdio (read-only${pinnedRoot ? `, pinned to ${pinnedRoot}` : ''})`);

  return new Promise((resolve) => {
    let chunks = [];
    let size = 0;
    let discarding = false;
    let finished = false;
    const send = (obj) => {
      if (obj !== null && obj !== undefined) process.stdout.write(`${JSON.stringify(obj)}\n`);
    };
    const processLine = (buf) => {
      let line = buf.toString('utf8');
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line.trim()) return;
      try {
        send(dispatcher.handleLine(line));
      } catch (e) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32603, message: `Internal error: ${String(e?.message ?? e)}` } });
      }
    };
    const endLine = () => {
      if (discarding) send(dispatcher.oversizeResponse());
      else if (size) processLine(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size));
      chunks = [];
      size = 0;
      discarding = false;
    };
    const append = (part) => {
      if (discarding || !part.length) return;
      if (size + part.length > MAX_FRAME_BYTES) {
        chunks = []; // drop the oversized frame immediately: bounded memory
        size = 0;
        discarding = true;
        return;
      }
      chunks.push(part);
      size += part.length;
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      if (size || discarding) endLine();
      resolve(0);
    };
    process.stdout.on('error', () => finish()); // client went away (EPIPE): stop quietly
    process.stdin.on('data', (data) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      let start = 0;
      for (let nl = buf.indexOf(0x0a, start); nl !== -1; nl = buf.indexOf(0x0a, start)) {
        append(buf.subarray(start, nl));
        endLine();
        start = nl + 1;
      }
      append(buf.subarray(start));
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}
