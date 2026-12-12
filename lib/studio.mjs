// `project000 studio` — Mission Studio v2.3: local visual founder cockpit. Zero dependencies (Node.js >= 22 built-ins).
// Serves strictly on 127.0.0.1. Views over STATUS.md / TASKS.md / .handoff/ + doctor, 1-click sync, in-memory Word
// (.docx) export, Cycles & Weeks (.handoff/cycles.json), and a Gear 1/2/3 launcher (argv-only spawn, shell: false).
// Every /api/projects/:id/* call resolves :id ONLY through the validated local registry.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isSecretPath, validateHandoffPaths, lstatOrNull, branchNameError } from './runner.mjs';
import { parseQueueBrief } from './queue.mjs';
import { runDoctorChecks } from './doctor.mjs';
import { checkOsUpdate, CLI_VERSION, readRepoOsVersion } from './updates.mjs';
import { sanitizedChildEnv } from './sandbox.mjs';
import { buildDocx, deriveSlug } from './workbook.mjs';
import { renderStudioHtml } from './studio-ui.mjs';
import { defaultConfigPath, validateProjectDir, readRegistry, writeRegistry } from './registry.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4310;
const MAX_BODY = 64 * 1024;
const MAX_CYCLES_FILE = 256 * 1024; // pretty-printed cycles.json can outgrow the 64 KB compact request body
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_RUNS = 50;
const HOST_RE = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const MUTATING = new Set(['POST', 'DELETE', 'PUT', 'PATCH']);
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_LOG_LINES = 300;
const MAX_LOG_LINE = 400;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_NORTH_STAR = 'Ship verified milestones with Single-Pass Review and Max 2 Attempts.';

export { defaultConfigPath, validateProjectDir };

export function projectId(realPath) {
  return crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 12);
}

// Reads <root>/<rel> as UTF-8 only if it is a real, non-secret regular file inside root (O_NOFOLLOW). null otherwise.
function readTextSafe(root, rel, max = MAX_TEXT) {
  const full = path.join(root, rel);
  if (isSecretPath(full)) return null;
  const st = lstatOrNull(full);
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size > max) return null;
  let realDir;
  try {
    realDir = fs.realpathSync(path.dirname(full));
  } catch {
    return null; // vanished between lstat and realpath
  }
  if (realDir !== root && !realDir.startsWith(root + path.sep)) return null;
  let fd;
  try {
    fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
    return fs.readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function gitInfo(root, env) {
  const g = (args) =>
    spawnSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
      shell: false,
    });
  const none = { branch: null, headSha: null, dirtyCount: 0 };
  const top = g(['rev-parse', '--show-toplevel']);
  if (top.error || top.status !== 0) return none;
  try {
    if (fs.realpathSync(top.stdout.trim()) !== root) return none; // never report a parent repository
  } catch {
    return none;
  }
  const br = g(['symbolic-ref', '--short', '-q', 'HEAD']);
  const sha = g(['rev-parse', '--short', 'HEAD']);
  const st = g(['status', '--porcelain']);
  return {
    branch: br.status === 0 ? br.stdout.trim() || null : sha.status === 0 ? 'HEAD (detached)' : null,
    headSha: sha.status === 0 ? sha.stdout.trim() || null : null,
    dirtyCount: st.status === 0 ? st.stdout.split('\n').filter((l) => l.trim()).length : 0,
  };
}

function readRuns(root) {
  let logFile;
  try {
    ({ logFile } = validateHandoffPaths(root));
  } catch {
    return [];
  }
  if (!lstatOrNull(logFile)) return [];
  let text;
  let fd;
  try {
    fd = fs.openSync(logFile, fs.constants.O_RDONLY | O_NOFOLLOW);
    text = fs.readFileSync(fd, 'utf8');
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const runs = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r === 'object' && !Array.isArray(r)) runs.push(r);
    } catch {
      // malformed line: skipped
    }
  }
  return runs.reverse(); // newest first
}

// Real (non-symlink) directory strictly inside root, or null.
function safeSubdir(root, rel) {
  const full = path.join(root, rel);
  const st = lstatOrNull(full);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
  let real;
  try {
    real = fs.realpathSync(full);
  } catch {
    return null; // vanished between lstat and realpath
  }
  return real.startsWith(root + path.sep) ? full : null;
}

const mdFiles = (dir) =>
  fs
    .readdirSync(dir)
    .filter((n) => n.toLowerCase().endsWith('.md') && !isSecretPath(n))
    .filter((n) => {
      const st = lstatOrNull(path.join(dir, n));
      return st && !st.isSymbolicLink() && st.isFile();
    })
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function readQueue(root) {
  const empty = { pending: [], doneCount: 0, failedCount: 0, lastDigest: null };
  try {
    validateHandoffPaths(root);
  } catch {
    return empty;
  }
  if (!safeSubdir(root, '.handoff')) return empty;
  const out = { ...empty, lastDigest: readTextSafe(root, path.join('.handoff', 'queue-last.md')) };
  const qDir = safeSubdir(root, path.join('.handoff', 'queue'));
  if (!qDir) return out;
  for (const file of mdFiles(qDir)) {
    const text = readTextSafe(root, path.join('.handoff', 'queue', file), 256 * 1024);
    if (text === null) continue;
    try {
      const b = parseQueueBrief(text, file);
      out.pending.push({ file, title: b.title, branch: b.branch });
    } catch {
      out.pending.push({ file, title: file, branch: null });
    }
  }
  for (const [sub, key] of [['done', 'doneCount'], ['failed', 'failedCount']]) {
    const d = safeSubdir(root, path.join('.handoff', 'queue', sub));
    if (d) out[key] = mdFiles(d).length;
  }
  return out;
}

function projectName(root) {
  for (const f of ['STATUS.md', 'README.md']) {
    const m = readTextSafe(root, f)?.match(/^#\s+(.+?)\s*$/m);
    if (m) return m[1].replace(/\s*[—–-]\s*(Current Status|Status)\s*$/i, '').trim() || path.basename(root);
  }
  return path.basename(root);
}

function coffeeBrief(statusMd) {
  if (!statusMd) return null;
  const sec = statusMd.match(/^##\s+2-Sentence Coffee Brief\s*\n([\s\S]*?)(?=^#{1,6}\s|$(?![\s\S]))/im);
  if (sec?.[1].trim()) return sec[1].trim();
  const para = statusMd.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#'));
  return para || null;
}

// True iff <root>/.handoff/builder.md is a real, non-symlink regular file inside root.
function hasBuilderBrief(root) {
  try {
    validateHandoffPaths(root);
  } catch {
    return false;
  }
  if (!safeSubdir(root, '.handoff')) return false;
  const st = lstatOrNull(path.join(root, '.handoff', 'builder.md'));
  return Boolean(st && !st.isSymbolicLink() && st.isFile());
}

const activeTaskOf = (root) => readTextSafe(root, 'TASKS.md')?.match(/^##\s+(.+?)\s*$/m)?.[1] ?? null;

const trimmedIn = (v, min, max) => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length >= min && t.length <= max ? t : null;
};

// Strict Cycles & Weeks shape → normalized copy, or null when invalid.
export function validateCycles(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const cycleTitle = trimmedIn(b.cycleTitle, 1, 120);
  const northStar = trimmedIn(b.northStar, 0, 300);
  if (cycleTitle === null || northStar === null) return null;
  if (!Array.isArray(b.weeks) || b.weeks.length < 1 || b.weeks.length > 6) return null;
  const weeks = [];
  for (const w of b.weeks) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
    const id = trimmedIn(w.id, 1, 40);
    const label = trimmedIn(w.label, 1, 60);
    if (!id || !label || !Array.isArray(w.items) || w.items.length > 30) return null;
    const items = [];
    for (const it of w.items) {
      if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
      const iid = trimmedIn(it.id, 1, 60);
      const title = trimmedIn(it.title, 1, 160);
      if (!iid || !title || typeof it.done !== 'boolean') return null;
      items.push({ id: iid, title, done: it.done });
    }
    weeks.push({ id, label, items });
  }
  return { cycleTitle, northStar, weeks };
}

function defaultCycles(root) {
  const task = activeTaskOf(root);
  return {
    cycleTitle: 'Active Cycle',
    northStar: (coffeeBrief(readTextSafe(root, 'STATUS.md')) || DEFAULT_NORTH_STAR).slice(0, 300),
    weeks: [
      { id: 'w1', label: 'Week 1', items: task ? [{ id: 't-1', title: task.slice(0, 160), done: false }] : [] },
      { id: 'w2', label: 'Week 2', items: [] },
      { id: 'w3', label: 'Week 3', items: [] },
    ],
  };
}

// Reads .handoff/cycles.json (O_NOFOLLOW, <= 256 KB); falls back to a default without ever writing to disk.
function readCycles(root) {
  try {
    validateHandoffPaths(root);
    if (safeSubdir(root, '.handoff')) {
      const text = readTextSafe(root, path.join('.handoff', 'cycles.json'), MAX_CYCLES_FILE);
      const parsed = text === null ? null : validateCycles(JSON.parse(text));
      if (parsed) return parsed;
    }
  } catch {
    // unreadable / malformed → default
  }
  return defaultCycles(root);
}

// Inside a Git work tree, writes are allowed only when .handoff/cycles.json is effectively ignored (and untracked),
// so saving Cycles & Weeks can never dirty the working tree. Outside any repository there is nothing to dirty.
function assertCyclesIgnored(root, env) {
  const g = (args) =>
    spawnSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
      shell: false,
    });
  const inside = g(['rev-parse', '--is-inside-work-tree']);
  if (inside.error || inside.status !== 0 || inside.stdout.trim() !== 'true') return;
  const rel = path.join('.handoff', 'cycles.json');
  const ignored = g(['check-ignore', '-q', '--', rel]);
  // check-ignore never reports tracked paths, so the tracked check must run before the not-ignored error.
  const tracked = g(['ls-files', '--error-unmatch', '--', rel]);
  if (!tracked.error && tracked.status === 0) {
    throw new Error('refusing to save: .handoff/cycles.json is tracked by Git — untrack it with "git rm --cached .handoff/cycles.json" first');
  }
  if (ignored.error || ignored.status !== 0) {
    throw new Error('refusing to save: .handoff/ is not Git-ignored in this project — add ".handoff/" to .gitignore first');
  }
}

// Atomic save: unique O_EXCL temp file in .handoff, then rename — an existing cycles.json is never truncated.
function writeCycles(root, cycles, env) {
  const payload = `${JSON.stringify(cycles, null, 2)}\n`;
  if (Buffer.byteLength(payload, 'utf8') > MAX_CYCLES_FILE) {
    throw new Error(`cycles.json would exceed ${MAX_CYCLES_FILE} bytes — trim some items first`);
  }
  const { handoffDir } = validateHandoffPaths(root);
  assertCyclesIgnored(root, env);
  if (!lstatOrNull(handoffDir)) fs.mkdirSync(handoffDir, { mode: 0o700 });
  validateHandoffPaths(root); // re-check: refuses a symlinked / escaping .handoff
  if (!safeSubdir(root, '.handoff')) throw new Error('.handoff is not a real directory inside the project');
  const file = path.join(handoffDir, 'cycles.json');
  const st = lstatOrNull(file);
  if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error('cycles.json is not a regular file');
  const tmp = path.join(handoffDir, `.cycles.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  // Exclusive open stays outside the cleanup try: if it fails (e.g. EEXIST) we created nothing and must remove nothing.
  let fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, payload);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, file);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// Auto-built Weekly Review from real run receipts: last 7 days, or all runs when none are recent.
export function weeklyReview(runs, now = Date.now()) {
  const recent = runs.filter((r) => {
    const t = Date.parse(r.timestamp);
    return Number.isFinite(t) && now - t <= WEEK_MS && t <= now + 60000;
  });
  const pool = recent.length ? recent : runs;
  const passes = pool.filter((r) => r.verdict === 'PASS');
  const totalRuns = pool.length;
  return {
    windowDays: 7,
    totalRuns,
    passCount: passes.length,
    failCount: totalRuns - passes.length,
    attempt1PassRate: totalRuns ? Math.round((passes.filter((r) => r.rounds === 1).length / totalRuns) * 100) : null,
    recentWins: passes
      .map((r) => (typeof r.learning?.what === 'string' ? r.learning.what.trim() : ''))
      .filter(Boolean)
      .slice(0, 3),
  };
}

function summarize(root, env) {
  const runs = readRuns(root);
  const queue = readQueue(root);
  const osVersion = readRepoOsVersion(root); // prefers **OS Revision:**, falls back to **OS Version:**
  const wb = lstatOrNull(path.join(root, 'WORKBOOK.md'));
  const g = gitInfo(root, env);
  return {
    project: {
      id: projectId(root),
      name: projectName(root),
      path: root,
      branch: g.branch,
      headSha: g.headSha,
      dirtyCount: g.dirtyCount,
      osVersion: osVersion ? `v${osVersion.replace(/^v/, '')}` : null,
      hasWorkbook: Boolean(wb && !wb.isSymbolicLink() && wb.isFile()),
      runCount: runs.length,
      passCount: runs.filter((r) => r.verdict === 'PASS').length,
      failCount: runs.filter((r) => r.verdict !== 'PASS').length,
      lastVerdict: runs[0]?.verdict ?? null,
      lastTimestamp: runs[0]?.timestamp ?? null,
      queuedCount: queue.pending.length,
      hasBuilderBrief: hasBuilderBrief(root),
      osUpdate: checkOsUpdate(root),
    },
    runs,
    queue,
  };
}

function listSummary(root, env) {
  const { headSha: _omit, ...project } = summarize(root, env).project;
  return project;
}

// Public job view: never leaks the child handle or env.
export function sanitizeJob(j) {
  if (!j) return null;
  const { jobId, mode, branch, dryRun, pr, status, stage, exitCode, startedAt, finishedAt, cancelled } = j;
  return { jobId, mode, branch, dryRun, pr, status, stage, exitCode, startedAt, finishedAt, cancelled, logTail: j.logLines.slice() };
}

const LAUNCH_MODES = new Set(['single', 'queue', 'mission']);

// Strict launch body → { mode, branch, dryRun, pr, argv } or { error }. argv is passed to spawn as-is (never a shell).
export function buildLaunchArgv(root, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'JSON object body required' };
  const { mode } = body;
  if (!LAUNCH_MODES.has(mode)) return { error: "mode must be 'single', 'queue', or 'mission'" };
  const flag = (k, def = false) => (body[k] === undefined ? def : typeof body[k] === 'boolean' ? body[k] : null);
  const pr = flag('pr');
  const dryRun = flag('dryRun');
  const allowDirty = flag('allowDirty');
  if (pr === null || dryRun === null || allowDirty === null) return { error: 'pr, dryRun, and allowDirty must be booleans' };
  // Parity with `project000 run`: pre-existing WIP must never be published through a PR.
  if (mode === 'single' && allowDirty && pr) return { error: 'allowDirty cannot be combined with pr (commit or stash pre-existing WIP first)' };
  const onFail = body.onFail === undefined ? 'stash' : body.onFail;
  if (onFail !== 'stop' && onFail !== 'stash') return { error: "onFail must be 'stop' or 'stash'" };
  const line = (k, max) => {
    const v = body[k];
    if (v === undefined) return '';
    if (typeof v !== 'string' || /[\r\n\0]/.test(v) || v.trim().length > max) return null;
    return v.trim();
  };
  const title = line('title', 160);
  const testCmd = line('testCmd', 200);
  const modelBuild = line('modelBuild', 120);
  const modelReview = line('modelReview', 120);
  if (title === null) return { error: 'title must be a single line of at most 160 characters' };
  if (testCmd === null) return { error: 'testCmd must be a single line of at most 200 characters' };
  for (const [k, v] of [['modelBuild', modelBuild], ['modelReview', modelReview]]) {
    if (v === null || /\s/.test(v) || v.startsWith('-')) return { error: `invalid ${k}` };
  }
  let branch = null;
  if (mode !== 'queue') {
    branch = typeof body.branch === 'string' ? body.branch.trim() : '';
    if (!branch) return { error: 'branch is required for this gear' };
    if (/[\r\n\0]/.test(branch)) return { error: 'invalid branch name' };
    const err = branchNameError(root, branch, 'branch');
    if (err) return { error: err };
  }
  // Free-text values use the single-token `--flag=value` form so a leading '-' can never be read as an option.
  const shared = [
    ...(testCmd ? [`--test-cmd=${testCmd}`] : []),
    ...(modelBuild ? ['--model-build', modelBuild] : []),
    ...(modelReview ? ['--model-review', modelReview] : []),
  ];
  const tail = [...(pr ? ['--pr'] : []), ...(dryRun ? ['--dry-run'] : [])];
  let argv;
  if (mode === 'single') {
    if (!hasBuilderBrief(root)) return { error: 'missing .handoff/builder.md — ask your Architect to write an approved brief first' };
    argv = [
      'run', root, '--brief', path.join(root, '.handoff', 'builder.md'), '--branch', branch,
      ...(title ? [`--title=${title}`] : []), ...shared, ...(allowDirty ? ['--allow-dirty'] : []), ...tail,
    ];
  } else if (mode === 'queue') {
    argv = ['queue', root, '--on-fail', onFail, ...shared, ...tail];
  } else {
    argv = ['queue', root, '--mission-branch', branch, ...shared, ...tail];
  }
  return { mode, branch, dryRun, pr, argv };
}

export function createStudioServer({ projects = [], port = DEFAULT_PORT, configPath = defaultConfigPath(), env = process.env } = {}) {
  // Registry: saved paths that still validate, plus any given dirs; deduplicated by realpath.
  const registry = new Map(); // id -> realPath
  const addPath = (p) => {
    const v = validateProjectDir(p);
    if (v.error) return v;
    const id = projectId(v.realPath);
    const isNew = !registry.has(id);
    registry.set(id, v.realPath);
    return { id, realPath: v.realPath, isNew };
  };
  for (const p of readRegistry(configPath)) addPath(p);
  let changed = false;
  for (const p of projects) {
    const r = addPath(p);
    if (r.error) throw new Error(r.error);
    changed ||= r.isNew;
  }
  const save = () => writeRegistry(configPath, [...registry.values()]);
  if (changed) save();
  const listAll = () => [...registry.values()].map((root) => listSummary(root, env));
  const activeJobs = new Map(); // id -> job (latest launch per project)

  // Signals the job's whole process group (POSIX) / process tree (Windows) so the watchdog supervisor gets SIGTERM
  // immediately and tears down the active Builder/test group — never only the top-level CLI process.
  function terminateJob(job) {
    const pid = job.child.pid;
    if (!pid) return;
    if (process.platform === 'win32') {
      const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', shell: false });
      if (r.error || r.status !== 0) job.child.kill('SIGTERM');
      return;
    }
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      job.child.kill('SIGTERM');
    }
  }

  // Spawns the CLI with a fixed argv (shell: false) and tracks the live 5-step stage from its output lines.
  // detached (POSIX): the CLI leads its own process group so Stop/shutdown can signal the entire tree.
  function startJob(root, plan) {
    const child = spawn(process.execPath, [CLI_PATH, ...plan.argv], {
      cwd: root,
      env: { ...sanitizedChildEnv(env), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: process.platform !== 'win32',
    });
    const job = {
      jobId: crypto.randomBytes(6).toString('hex'),
      mode: plan.mode,
      branch: plan.branch,
      dryRun: plan.dryRun,
      pr: plan.pr,
      status: 'running',
      stage: 'sync',
      exitCode: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      cancelled: false,
      logLines: [],
      child,
    };
    const onLine = (raw) => {
      const line = raw.replace(/\r$/, '');
      if (!line.trim()) return;
      job.logLines.push(line.length > MAX_LOG_LINE ? line.slice(0, MAX_LOG_LINE) : line);
      if (job.logLines.length > MAX_LOG_LINES) job.logLines.splice(0, job.logLines.length - MAX_LOG_LINES);
      if (job.status !== 'running') return;
      if (/^SYNC\b/.test(line)) job.stage = 'sync';
      else if (/^BUILD\b/.test(line)) job.stage = 'build';
      else if (/^(?:PASS|FAIL)\s+(?:project000 check|test cmd)/.test(line)) job.stage = 'tests';
      else if (/^REVIEW\b/.test(line)) job.stage = 'review';
    };
    for (const stream of [child.stdout, child.stderr]) {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        buf += chunk;
        const parts = buf.split('\n');
        buf = parts.pop();
        for (const l of parts) onLine(l);
      });
      stream.on('end', () => {
        if (buf) onLine(buf);
        buf = '';
      });
    }
    const finish = (code) => {
      if (job.status !== 'running') return;
      job.status = code === 0 ? 'done' : 'failed';
      job.stage = code === 0 ? 'done' : 'failed';
      job.exitCode = code ?? 1;
      job.finishedAt = new Date().toISOString();
    };
    child.on('error', (err) => {
      onLine(`ERROR  ${err.message}`);
      finish(1);
    });
    child.on('close', (code) => finish(code));
    return job;
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) send(res, 500, { error: `internal error: ${err.message}` });
      else res.destroy();
    });
  });

  function send(res, status, body, headers = {}) {
    const isJson = !Buffer.isBuffer(body) && typeof body !== 'string';
    const payload = isJson ? JSON.stringify(body) : body;
    res.writeHead(status, {
      'X-Content-Type-Options': 'nosniff',
      ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      ...headers,
      'Content-Length': Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  function readJson(req) {
    return new Promise((resolve) => {
      // Over-cap bodies are drained (never buffered) so the 413 reaches the client cleanly.
      const chunks = [];
      let size = 0;
      let tooBig = Number(req.headers['content-length'] ?? 0) > MAX_BODY;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) tooBig = true;
        if (!tooBig) chunks.push(c);
      });
      req.on('end', () => {
        if (tooBig) return resolve({ status: 413 });
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw.trim()) return resolve({ body: {} });
        try {
          resolve({ body: JSON.parse(raw) });
        } catch {
          resolve({ status: 400 });
        }
      });
      req.on('error', () => resolve({ status: 400 }));
    });
  }

  async function handle(req, res) {
    const host = req.headers.host;
    if (typeof host !== 'string' || !HOST_RE.test(host)) return send(res, 403, { error: 'forbidden: invalid host' });
    const method = req.method ?? 'GET';
    if (MUTATING.has(method)) {
      const origin = req.headers.origin;
      if (req.headers['x-project000-studio'] !== '1' || (origin !== undefined && !ORIGIN_RE.test(origin))) {
        return send(res, 403, { error: 'forbidden: missing studio header or invalid origin' }, { 'Cache-Control': 'no-store' });
      }
    }
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    const p = url.pathname;

    if (p === '/' && method === 'GET') {
      return send(res, 200, renderStudioHtml(), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'not found' });

    const api = (status, body, headers = {}) => send(res, status, body, { 'Cache-Control': 'no-store', ...headers });

    if (p === '/api/projects') {
      if (method === 'GET') return api(200, { projects: listAll() });
      if (method === 'POST') {
        const { status, body } = await readJson(req);
        if (status === 413) return api(413, { error: `request body exceeds ${MAX_BODY} bytes` });
        if (status) return api(400, { error: 'invalid JSON body' });
        const r = addPath(body?.path);
        if (r.error) return api(400, { error: r.error });
        save();
        return api(201, { project: listSummary(r.realPath, env), projects: listAll() });
      }
      return api(405, { error: 'method not allowed' });
    }

    const m = p.match(/^\/api\/projects\/([^/]+)(?:\/(state|sync|workbook|cycles|launch|job|job\/cancel))?$/);
    if (!m) return api(404, { error: 'not found' });
    const [, id, action] = m;
    const root = registry.get(id);
    if (!root) return api(404, { error: 'unknown project id' });
    if (!action && method === 'DELETE') {
      if (activeJobs.get(id)?.status === 'running') {
        return api(409, { error: 'cannot remove project while a run is in progress — stop the active job first' });
      }
      activeJobs.delete(id);
      registry.delete(id); // registry entry only — never touches files on disk
      save();
      return api(200, { ok: true, projects: listAll() });
    }
    // Re-validate at use time: a registered dir swapped for a symlink (or deleted) is refused.
    const v = validateProjectDir(root);
    if (v.error || v.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });
    if (action === 'state' && method === 'GET') {
      const s = summarize(root, env);
      return api(200, {
        project: s.project,
        coffeeBrief: coffeeBrief(readTextSafe(root, 'STATUS.md')),
        activeTask: activeTaskOf(root),
        runs: s.runs.slice(0, MAX_RUNS),
        queue: s.queue,
        doctor: runDoctorChecks({ targetDir: root, env }),
        cycles: readCycles(root),
        weeklyReview: weeklyReview(s.runs),
        job: sanitizeJob(activeJobs.get(id)),
      });
    }
    if (action === 'cycles' && method === 'PUT') {
      const { status, body } = await readJson(req);
      if (status === 413) return api(413, { error: `request body exceeds ${MAX_BODY} bytes` });
      if (status) return api(400, { error: 'invalid JSON body' });
      const cycles = validateCycles(body);
      if (!cycles) return api(400, { error: 'invalid cycles shape' });
      try {
        writeCycles(root, cycles, env);
      } catch (err) {
        return api(400, { error: err.message });
      }
      return api(200, { ok: true, cycles });
    }
    if (action === 'launch' && method === 'POST') {
      if (activeJobs.get(id)?.status === 'running') return api(409, { error: 'a run is already in progress for this project' });
      const { status, body } = await readJson(req);
      if (status === 413) return api(413, { error: `request body exceeds ${MAX_BODY} bytes` });
      if (status) return api(400, { error: 'invalid JSON body' });
      const plan = buildLaunchArgv(root, body);
      if (plan.error) return api(400, { error: plan.error });
      if (activeJobs.get(id)?.status === 'running') return api(409, { error: 'a run is already in progress for this project' });
      const job = startJob(root, plan);
      activeJobs.set(id, job);
      return api(202, { ok: true, job: sanitizeJob(job) });
    }
    if (action === 'job' && method === 'GET') return api(200, { job: sanitizeJob(activeJobs.get(id)) });
    if (action === 'job/cancel' && method === 'POST') {
      const job = activeJobs.get(id);
      if (job?.status !== 'running') return api(404, { error: 'no active job to cancel' });
      job.cancelled = true;
      terminateJob(job);
      return api(200, { ok: true, job: sanitizeJob(job) });
    }
    if (action === 'sync' && method === 'POST') {
      // Sync checks out <base> and prunes branches — never under a live Builder/Reviewer run.
      if (activeJobs.get(id)?.status === 'running') return api(409, { error: 'cannot sync while a run is in progress for this project' });
      const r = spawnSync(process.execPath, [CLI_PATH, 'sync', root], {
        encoding: 'utf8',
        env: { ...sanitizedChildEnv(env), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
        timeout: 30000,
        shell: false,
      });
      const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() || r.error?.message || '';
      return api(200, { ok: r.status === 0, exitCode: r.status, output });
    }
    if (action === 'workbook' && method === 'GET') {
      const theme = url.searchParams.get('theme') ?? 'light';
      if (theme !== 'light' && theme !== 'dark') return api(400, { error: 'theme must be light or dark' });
      const md = readTextSafe(root, 'WORKBOOK.md', 16 * 1024 * 1024);
      if (md === null) return api(404, { error: 'WORKBOOK.md not found' });
      let buf;
      try {
        buf = buildDocx(md, { baseDir: root, theme });
      } catch (err) {
        return api(400, { error: err.message });
      }
      const name = `${deriveSlug(md, path.basename(root))}_Workbook${theme === 'dark' ? '_dark' : ''}.docx`;
      return api(200, buf, { 'Content-Type': DOCX_TYPE, 'Content-Disposition': `attachment; filename="${name}"` });
    }
    return api(405, { error: 'method not allowed' });
  }

  let boundPort = null;
  return {
    server,
    get port() {
      return boundPort;
    },
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
          server.off('error', reject);
          boundPort = server.address().port;
          resolve(boundPort);
        });
      });
    },
    close() {
      for (const job of activeJobs.values()) {
        if (job.status === 'running') terminateJob(job); // never leave orphan runs behind
      }
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
    projectCount: () => registry.size,
  };
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, shell: false });
    child.on('error', () => {});
    child.unref();
  } catch {
    // best effort only
  }
}

export async function runStudio(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { port: { type: 'string' }, 'no-open': { type: 'boolean' } } });
  } catch (err) {
    console.error(`ERROR  ${err.message}`);
    return 1;
  }
  const { values, positionals } = parsed;
  const portRaw = values.port ?? String(DEFAULT_PORT);
  if (!/^\d+$/.test(portRaw) || Number(portRaw) > 65535) {
    console.error('ERROR  --port must be an integer 0..65535');
    return 1;
  }
  const port = Number(portRaw);
  const configPath = defaultConfigPath();
  let studio;
  try {
    const saved = readRegistry(configPath);
    const dirs = positionals.length ? positionals : saved.length ? [] : ['.'];
    studio = createStudioServer({ projects: dirs, port, configPath });
    await studio.start();
  } catch (err) {
    console.error(`ERROR  ${err.code === 'EADDRINUSE' ? `port ${port} is already in use (try --port <n>)` : err.message}`);
    return 1;
  }
  const url = `http://${HOST}:${studio.port}`;
  const n = studio.projectCount();
  console.log(`Mission Studio (v${CLI_VERSION}) → ${url}\n${n} project${n === 1 ? '' : 's'} loaded · registry ${configPath}\nPress Ctrl+C to stop.`);
  if (!values['no-open'] && port !== 0 && process.stdout.isTTY) openBrowser(url);
  let stopping = false;
  const shutdown = () => {
    if (stopping) return; // a second SIGINT/SIGTERM never re-enters close()
    stopping = true;
    studio.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return 0;
}
