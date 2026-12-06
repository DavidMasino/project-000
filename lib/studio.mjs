// `project000 studio` — Mission Studio Brick 1: local visual founder cockpit. Zero dependencies (Node.js >= 22 built-ins).
// Serves strictly on 127.0.0.1. Read-only views over STATUS.md / TASKS.md / .handoff/ + doctor, plus 1-click sync and
// in-memory Word (.docx) export. Every /api/projects/:id/* call resolves :id ONLY through the validated local registry.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isSecretPath, validateHandoffPaths, lstatOrNull } from './runner.mjs';
import { parseQueueBrief } from './queue.mjs';
import { runDoctorChecks } from './doctor.mjs';
import { buildDocx, deriveSlug } from './workbook.mjs';
import { renderStudioHtml } from './studio-ui.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4310;
const MAX_BODY = 64 * 1024;
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_RUNS = 50;
const HOST_RE = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const MUTATING = new Set(['POST', 'DELETE', 'PUT', 'PATCH']);
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function defaultConfigPath(env = process.env) {
  return env.PROJECT000_STUDIO_CONFIG || path.join(os.homedir(), '.project000', 'studio-projects.json');
}

export function projectId(realPath) {
  return crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 12);
}

// Returns { realPath } for a safe project dir, or { error }. Never follows a symlinked project root.
export function validateProjectDir(dir) {
  if (typeof dir !== 'string' || !dir.trim()) return { error: 'path is required' };
  const abs = path.resolve(dir.trim());
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return { error: `path does not exist: ${abs}` };
  }
  if (st.isSymbolicLink()) return { error: `path is a symlink (refusing to follow): ${abs}` };
  if (!st.isDirectory()) return { error: `path is not a directory: ${abs}` };
  if (isSecretPath(abs)) return { error: `refusing a protected secret path: ${abs}` };
  const realPath = fs.realpathSync(abs);
  if (isSecretPath(realPath)) return { error: `refusing a protected secret path: ${abs}` };
  return { realPath };
}

function readRegistry(configPath) {
  const st = lstatOrNull(configPath);
  if (!st) return [];
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`studio registry is not a regular file: ${configPath}`);
  const fd = fs.openSync(configPath, fs.constants.O_RDONLY | O_NOFOLLOW);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(fd, 'utf8'));
  } catch (err) {
    throw new Error(`studio registry is not valid JSON: ${configPath} (${err.message})`);
  } finally {
    fs.closeSync(fd);
  }
  return Array.isArray(data?.projects) ? data.projects.filter((p) => typeof p === 'string') : [];
}

function writeRegistry(configPath, paths) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (lstatOrNull(dir)?.isSymbolicLink()) throw new Error(`refusing to write registry through symlinked dir: ${dir}`);
  const st = lstatOrNull(configPath);
  if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error(`studio registry is not a regular file: ${configPath}`);
  const fd = fs.openSync(configPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | O_NOFOLLOW, 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify({ projects: paths }, null, 2)}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

// Reads <root>/<rel> as UTF-8 only if it is a real, non-secret regular file inside root (O_NOFOLLOW). null otherwise.
function readTextSafe(root, rel, max = MAX_TEXT) {
  const full = path.join(root, rel);
  if (isSecretPath(full)) return null;
  const st = lstatOrNull(full);
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size > max) return null;
  const realDir = fs.realpathSync(path.dirname(full));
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
  const real = fs.realpathSync(full);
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

function summarize(root, env) {
  const runs = readRuns(root);
  const queue = readQueue(root);
  const agents = readTextSafe(root, 'AGENTS.md');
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
      osVersion: agents?.match(/^\*\*OS Version:\*\*\s*(v?\d+\.\d+(?:\.\d+)?)\b/m)?.[1]?.replace(/^(?!v)/, 'v') ?? null,
      hasWorkbook: Boolean(wb && !wb.isSymbolicLink() && wb.isFile()),
      runCount: runs.length,
      passCount: runs.filter((r) => r.verdict === 'PASS').length,
      failCount: runs.filter((r) => r.verdict !== 'PASS').length,
      lastVerdict: runs[0]?.verdict ?? null,
      lastTimestamp: runs[0]?.timestamp ?? null,
      queuedCount: queue.pending.length,
    },
    runs,
    queue,
  };
}

function listSummary(root, env) {
  const { headSha: _omit, ...project } = summarize(root, env).project;
  return project;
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
    if (host !== undefined && !HOST_RE.test(host)) return send(res, 403, { error: 'forbidden: invalid host' });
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

    const m = p.match(/^\/api\/projects\/([^/]+)(?:\/(state|sync|workbook))?$/);
    if (!m) return api(404, { error: 'not found' });
    const [, id, action] = m;
    const root = registry.get(id);
    if (!root) return api(404, { error: 'unknown project id' });
    if (!action && method === 'DELETE') {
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
        activeTask: readTextSafe(root, 'TASKS.md')?.match(/^##\s+(.+?)\s*$/m)?.[1] ?? null,
        runs: s.runs.slice(0, MAX_RUNS),
        queue: s.queue,
        doctor: runDoctorChecks({ targetDir: root, env }),
      });
    }
    if (action === 'sync' && method === 'POST') {
      const r = spawnSync(process.execPath, [CLI_PATH, 'sync', root], {
        encoding: 'utf8',
        env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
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
  console.log(`Mission Studio (v2.3) → ${url}\n${n} project${n === 1 ? '' : 's'} loaded · registry ${configPath}\nPress Ctrl+C to stop.`);
  if (!values['no-open'] && port !== 0 && process.stdout.isTTY) openBrowser(url);
  process.once('SIGINT', () => {
    studio.close().then(() => process.exit(0));
  });
  return 0;
}
