// Deterministic `project000 studio` tests: ephemeral 127.0.0.1:0 servers, temp projects in os.tmpdir(), local bare
// git remotes, fake gh/claude/codex/srt binaries. Zero network, zero real LLMs, every server closed in after().
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createStudioServer, projectId } from '../lib/studio.mjs';
import { renderStudioHtml } from '../lib/studio-ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
const servers = [];
after(async () => {
  for (const s of servers) await s.close();
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-studio-')));
  tmpDirs.push(d);
  return d;
}

function fake(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!${NODE}\nconst args = process.argv.slice(2);\n${body}\n`, { mode: 0o755 });
  return p;
}

// Isolated env: hermetic git config, fake gh/claude/codex/srt (no network), fixed model slugs.
function studioEnv(base) {
  const bins = path.join(base, 'bins');
  fs.mkdirSync(bins);
  const gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n');
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    PROJECT000_GH_BIN: fake(bins, 'gh', `if (args[0] === '--version') console.log('gh version 9.9.9-fake'); process.exit(0);`),
    PROJECT000_CLAUDE_BIN: fake(bins, 'claude', `console.log('1.0.0 (fake)');`),
    PROJECT000_CODEX_BIN: fake(bins, 'codex', `console.log('codex 0.0.0-fake');`),
    PROJECT000_SRT_BIN: fake(bins, 'srt', 'process.exit(0);'),
    PROJECT000_MODEL_BUILD: 'build-model-x',
    PROJECT000_MODEL_REVIEW: 'review-model-y',
  };
  return env;
}

function gitIn(cwd, env) {
  return (args, dir = cwd) => {
    const r = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
}

const RUNS = [
  {
    timestamp: '2026-12-05T08:00:00.000Z', branch: 'feat/alpha', verdict: 'PASS', rounds: 1, max_rounds: 2, sandbox: 'srt',
    duration_ms: 61000, pr_url: 'https://github.com/example/repo/pull/7', queue_id: 'q-123', brief: 'alpha.md',
    learning: { what: 'Added alpha', how: 'Via beta', why: 'Prevents gamma', watch: 'Delta edge' }, issue: null, last_blockers: null,
  },
  {
    timestamp: '2026-12-06T08:00:00.000Z', branch: 'feat/bravo', verdict: 'NEEDS_DAVID', rounds: 2, max_rounds: 2, sandbox: 'srt',
    duration_ms: 90000, pr_url: null, brief: 'bravo.md', learning: null,
    issue: 'Reviewer still FAIL after 2 rounds', last_blockers: 'BLOCKER: missing test for <script>alert(1)</script>',
  },
];

function makeProject(base, env) {
  const repo = path.join(base, 'alpha-project');
  fs.mkdirSync(path.join(repo, '.handoff', 'queue', 'done'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'STATUS.md'), '# Alpha Project — Current Status\n\n**Last Updated:** today\n\n## 2-Sentence Coffee Brief\nAlpha is humming. Next we ship beta.\n\n## Scope\n- x\n');
  fs.writeFileSync(path.join(repo, 'TASKS.md'), '# Tasks\n\n## Next Up · Build the beta bridge\n- todo\n');
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Rules\n\n**OS Version:** v2.2\n');
  fs.writeFileSync(path.join(repo, 'WORKBOOK.md'), '# Alpha Project — Project Workbook\n\n## Part One\nHello **world**.\n\n## Part Two\n- one\n- two\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.*\n.handoff/\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), `${JSON.stringify(RUNS[0])}\nnot json at all\n${JSON.stringify(RUNS[1])}\n`);
  fs.writeFileSync(path.join(repo, '.handoff', 'queue', '01-first.md'), '---\nbranch: feat/first-thing\n---\n# First Thing\nDo it.\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'queue', '02-second.md'), '# Second Thing\nThen this.\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'queue', 'done', '00-zero.md'), '# Zero\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'queue-last.md'), '# Morning Coffee Digest\nAll quiet.\n');
  const g = gitIn(repo, env);
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init']);
  return { repo, g };
}

// In-memory socket pair: lets the real HTTP server parse real requests when an OS sandbox (e.g. srt) forbids listen().
function memSocketPair() {
  const mk = () =>
    new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        peer(this).push(chunk);
        cb();
      },
      final(cb) {
        peer(this).push(null);
        cb();
      },
    });
  const a = mk();
  const b = mk();
  const peer = (s) => (s === a ? b : a);
  for (const s of [a, b]) {
    Object.assign(s, { remoteAddress: '127.0.0.1', remotePort: 0, encrypted: false });
    for (const fn of ['setTimeout', 'setNoDelay', 'setKeepAlive', 'ref', 'unref']) s[fn] = () => s;
  }
  return [a, b];
}

// Real 127.0.0.1:0 listener when allowed; in-memory transport to the same server when the sandbox returns EPERM/EACCES.
async function startStudio(opts) {
  const studio = createStudioServer({ port: 0, ...opts });
  servers.push(studio);
  let port;
  let listening = true;
  try {
    port = await studio.start();
  } catch (err) {
    if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
    listening = false;
    port = 4310;
  }
  const connect = () => {
    const [client, srv] = memSocketPair();
    studio.server.emit('connection', srv);
    return client;
  };
  const raw = (method, p, headers = {}, body) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, method, path: p, headers, ...(listening ? {} : { createConnection: connect }) },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ res, buf: Buffer.concat(chunks) }));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  const call = async (method, p, { body, headers = {} } = {}) => {
    const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const h = { ...(payload !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}), ...headers };
    const { res, buf } = await raw(method, p, h, payload);
    const hdrs = new Headers();
    for (const [k, v] of Object.entries(res.headers)) hdrs.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    let json = null;
    if ((hdrs.get('content-type') ?? '').includes('application/json')) json = JSON.parse(buf.toString('utf8'));
    return { status: res.statusCode, headers: hdrs, json, buf };
  };
  return { studio, port, listening, call, raw };
}

const MUT = { 'X-Project000-Studio': '1' };

test('studio UI: Day/Dark + Developer View toggles, zero external scripts, safe DOM only', () => {
  const html = renderStudioHtml();
  assert.match(html, /data-theme/);
  assert.match(html, /p000-theme/);
  assert.match(html, /p000-dev/);
  assert.match(html, /Developer View/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=["']?https?:/i);
  assert.doesNotMatch(html, /innerHTML/);
  assert.match(html, /X-Project000-Studio/);
  assert.match(html, /noopener noreferrer/);
  assert.match(html, /r\.last_blockers \? h\('details', \{ class: 'dev-only' \}/, 'saved blockers stay behind Developer View');
  const title = html.match(/function humanTitle\(r\) \{[\s\S]*?\n\}/);
  assert.ok(title, 'humanTitle present in rendered script');
  assert.doesNotMatch(title[0], /r\.branch/, 'Plain-English titles never derive from raw Git branch slugs');
});

test('studio server: 127.0.0.1 bind, HTML, project list, full state (runs, queue, brief, doctor), security headers', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const configPath = path.join(base, 'cfg', 'studio-projects.json');
  const { studio, listening, call } = await startStudio({ projects: [repo], configPath, env });
  if (listening) assert.equal(studio.server.address().address, '127.0.0.1');
  else assert.equal(studio.server.listening, false, 'sandbox forbids listen(); in-memory transport used');
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), { projects: [repo] });

  const home = await call('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /^text\/html; charset=utf-8/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.match(home.buf.toString(), /Mission Studio/);

  const list = await call('GET', '/api/projects');
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.equal(list.json.projects.length, 1);
  const p = list.json.projects[0];
  assert.equal(p.id, projectId(repo));
  assert.equal(p.name, 'Alpha Project');
  assert.equal(p.path, repo);
  assert.equal(p.branch, 'main');
  assert.equal(p.dirtyCount, 0);
  assert.equal(p.osVersion, 'v2.2');
  assert.equal(p.hasWorkbook, true);
  assert.equal(p.runCount, 2);
  assert.equal(p.passCount, 1);
  assert.equal(p.failCount, 1);
  assert.equal(p.lastVerdict, 'NEEDS_DAVID');
  assert.equal(p.lastTimestamp, RUNS[1].timestamp);
  assert.equal(p.queuedCount, 2);

  const st = await call('GET', `/api/projects/${p.id}/state`);
  assert.equal(st.status, 200);
  assert.equal(st.json.project.headSha, g(['rev-parse', '--short', 'HEAD']));
  assert.equal(st.json.coffeeBrief, 'Alpha is humming. Next we ship beta.');
  assert.equal(st.json.activeTask, 'Next Up · Build the beta bridge');
  assert.equal(st.json.runs.length, 2, 'malformed line skipped');
  assert.equal(st.json.runs[0].verdict, 'NEEDS_DAVID', 'newest first');
  assert.equal(st.json.runs[0].issue, RUNS[1].issue);
  assert.equal(st.json.runs[0].last_blockers, RUNS[1].last_blockers);
  assert.deepEqual(st.json.runs[1].learning, RUNS[0].learning);
  assert.deepEqual(st.json.queue.pending, [
    { file: '01-first.md', title: 'First Thing', branch: 'feat/first-thing' },
    { file: '02-second.md', title: 'Second Thing', branch: 'feat/queue-02-second' },
  ]);
  assert.equal(st.json.queue.doneCount, 1);
  assert.equal(st.json.queue.failedCount, 0);
  assert.match(st.json.queue.lastDigest, /Morning Coffee Digest/);
  assert.equal(typeof st.json.doctor.ok, 'boolean');
  assert.deepEqual(st.json.doctor.checks.map((c) => c.id), ['node', 'git', 'gh', 'claude', 'codex', 'srt', 'project']);
  assert.deepEqual(st.json.doctor.env, { model_build: 'build-model-x', model_review: 'review-model-y' });
  assert.doesNotMatch(st.buf.toString(), /GIT_CONFIG_GLOBAL|PROJECT000_GH_BIN/, 'raw process.env never exposed');

  const unknown = await call('GET', '/api/projects/deadbeef0000/state');
  assert.equal(unknown.status, 404);
  const traversal = await call('GET', `/api/projects/${encodeURIComponent('../../etc')}/state`);
  assert.equal(traversal.status, 404);
});

test('studio security: host check, CSRF header + origin, 400 on symlink/missing path, 413 cap, add + delete registry only', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const configPath = path.join(base, 'studio-projects.json');
  const { call, raw, port } = await startStudio({ configPath, env });

  const evilHost = await raw('GET', '/api/projects', { Host: 'evil.example' });
  assert.equal(evilHost.res.statusCode, 403);

  const plainDir = path.join(base, 'plain');
  fs.mkdirSync(plainDir);
  fs.writeFileSync(path.join(plainDir, 'keep.txt'), 'keep\n');

  const noHeader = await call('POST', '/api/projects', { body: { path: plainDir } });
  assert.equal(noHeader.status, 403);
  assert.equal(noHeader.json.error, 'forbidden: missing studio header or invalid origin');
  const evil = await call('POST', '/api/projects', { body: { path: plainDir }, headers: { ...MUT, Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal(fs.existsSync(configPath), false, 'nothing persisted by forbidden requests');

  const link = path.join(base, 'link');
  fs.symlinkSync(plainDir, link);
  const viaLink = await call('POST', '/api/projects', { body: { path: link }, headers: MUT });
  assert.equal(viaLink.status, 400);
  assert.match(viaLink.json.error, /symlink/);
  const missing = await call('POST', '/api/projects', { body: { path: path.join(base, 'nope') }, headers: MUT });
  assert.equal(missing.status, 400);
  const noPath = await call('POST', '/api/projects', { body: {}, headers: MUT });
  assert.equal(noPath.status, 400);
  const huge = await call('POST', '/api/projects', { body: JSON.stringify({ path: 'x'.repeat(70 * 1024) }), headers: MUT });
  assert.equal(huge.status, 413);

  const ok = await call('POST', '/api/projects', { body: { path: plainDir }, headers: { ...MUT, Origin: `http://127.0.0.1:${port}` } });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.project.name, 'plain');
  assert.equal(ok.json.project.branch, null);
  assert.equal(ok.json.projects.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), { projects: [plainDir] });

  const id = ok.json.project.id;
  const noWb = await call('GET', `/api/projects/${id}/workbook?theme=light`);
  assert.equal(noWb.status, 404);
  assert.equal(noWb.json.error, 'WORKBOOK.md not found');

  const delNoHeader = await call('DELETE', `/api/projects/${id}`);
  assert.equal(delNoHeader.status, 403);
  const del = await call('DELETE', `/api/projects/${id}`, { headers: MUT });
  assert.equal(del.status, 200);
  assert.deepEqual(del.json, { ok: true, projects: [] });
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), { projects: [] });
  assert.equal(fs.readFileSync(path.join(plainDir, 'keep.txt'), 'utf8'), 'keep\n', 'project files untouched');
  assert.equal((await call('DELETE', `/api/projects/${id}`, { headers: MUT })).status, 404);
});

test('studio workbook: light + dark .docx downloads, invalid theme 400', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  for (const [theme, suffix] of [['light', ''], ['dark', '_dark']]) {
    const r = await call('GET', `/api/projects/${id}/workbook?theme=${theme}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(r.headers.get('content-disposition'), `attachment; filename="Alpha_Project_Workbook${suffix}.docx"`);
    assert.deepEqual([...r.buf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  }
  const neon = await call('GET', `/api/projects/${id}/workbook?theme=neon`);
  assert.equal(neon.status, 400);
});

test('studio sync: POST fast-forwards main against a local bare origin and returns ok', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const remote = path.join(base, 'remote.git');
  g(['init', '-q', '--bare', '-b', 'main', remote], base);
  g(['remote', 'add', 'origin', remote]);
  g(['push', '-q', '-u', 'origin', 'main']);
  const other = path.join(base, 'other');
  g(['clone', '-q', remote, other], base);
  fs.writeFileSync(path.join(other, 'new.txt'), 'new\n');
  g(['add', '-A'], other);
  g(['commit', '-q', '-m', 'remote change'], other);
  g(['push', '-q', 'origin', 'main'], other);
  const remoteMain = g(['rev-parse', 'main'], other);
  assert.notEqual(g(['rev-parse', 'main']), remoteMain);

  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const r = await call('POST', `/api/projects/${projectId(repo)}/sync`, { headers: MUT });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true, r.json.output);
  assert.equal(r.json.exitCode, 0);
  assert.match(r.json.output, /SYNC {3}main at/);
  assert.equal(g(['rev-parse', 'main']), remoteMain);
  assert.equal((await call('POST', `/api/projects/${projectId(repo)}/sync`)).status, 403, 'sync requires studio header');
});

test('studio CLI: invalid --port exits 1 with a clean ERROR line', () => {
  const base = tmp();
  for (const bad of ['nope', '70000', '-1']) {
    const r = spawnSync(NODE, [CLI, 'studio', '--port', bad, '--no-open'], {
      encoding: 'utf8',
      env: { ...process.env, PROJECT000_STUDIO_CONFIG: path.join(base, 'cfg.json') },
      timeout: 10000,
    });
    assert.equal(r.status, 1, `${bad}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^ERROR {2}/);
  }
  assert.equal(fs.existsSync(path.join(base, 'cfg.json')), false);
  const help = spawnSync(NODE, [CLI, '--help'], { encoding: 'utf8' });
  assert.match(help.stdout, /project000 studio \[project-dir\.\.\.\] \[--port <n>\] \[--no-open\]/);
});
