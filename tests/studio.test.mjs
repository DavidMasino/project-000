// Deterministic `project000 studio` tests: ephemeral 127.0.0.1:0 servers, temp projects in os.tmpdir(), local bare
// git remotes, fake gh/claude/codex/srt binaries. Zero network, zero real LLMs, every server closed in after().
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createStudioServer, projectId, weeklyReview, buildLaunchArgv } from '../lib/studio.mjs';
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
    // Legacy pre-rename spelling (NEEDS_DAVID → NEEDS_HUMAN): old logbook rows must keep parsing.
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
  assert.ok(html.includes('[hidden] { display: none !important; }'), '[hidden] beats .pill/.btn inline-flex (empty #osupd pill, idle Stop button)');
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

test('studio UI v2.3: matte charcoal, collapsible rail/inspector, Gear 1/2/3, Cycles & Weeks, 3-LLM crew, safe DOM only', () => {
  const html = renderStudioHtml();
  assert.match(html, /--bg: #131314/);
  assert.match(html, /--bg: #FFFFFF/);
  assert.match(html, /id="toggle-rail"/);
  assert.match(html, /id="toggle-insp"/);
  assert.match(html, /p000-rail/);
  assert.match(html, /p000-insp/);
  for (const s of ['Gear 1', 'Gear 2', 'Gear 3', 'Cycles & Weeks', 'Setup & Updates', 'Single-Pass Review', 'Max 2 Attempts', 'Antigravity Gemini']) {
    assert.ok(html.includes(s), `UI includes ${s}`);
  }
  assert.match(html, /createElementNS\(SVG_NS/);
  assert.doesNotMatch(html, /innerHTML/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=["']?https?:/i);
  assert.match(html, /r\.last_blockers \? h\('details', \{ class: 'dev-only' \}/, 'saved blockers stay behind Developer View');
  const title = html.match(/function humanTitle\(r\) \{[\s\S]*?\n\}/);
  assert.ok(title, 'humanTitle present in rendered script');
  assert.doesNotMatch(title[0], /r\.branch/, 'Plain-English titles never derive from raw Git branch slugs');
});

test('studio cycles: state has cycles + weeklyReview + osUpdate; PUT guarded, validated, saved to .handoff without dirtying Git', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');

  const list = await call('GET', '/api/projects');
  assert.equal(list.json.projects[0].osUpdate.updateAvailable, true, 'v2.2 repo is behind the CLI');

  const st = await call('GET', `/api/projects/${id}/state`);
  assert.equal(st.status, 200);
  assert.equal(st.json.project.hasBuilderBrief, false);
  assert.equal(st.json.project.osUpdate.repoVersion, '2.2');
  assert.equal(st.json.project.osUpdate.updateAvailable, true);
  assert.ok(st.json.project.osUpdate.pendingReleases.length >= 1);
  assert.equal(st.json.job, null);
  assert.deepEqual(st.json.cycles, {
    cycleTitle: 'Active Cycle',
    northStar: 'Alpha is humming. Next we ship beta.',
    weeks: [
      { id: 'w1', label: 'Week 1', items: [{ id: 't-1', title: 'Next Up · Build the beta bridge', done: false }] },
      { id: 'w2', label: 'Week 2', items: [] },
      { id: 'w3', label: 'Week 3', items: [] },
    ],
  });
  assert.deepEqual(st.json.weeklyReview, weeklyReview(st.json.runs), 'weekly review computed from real receipts');
  assert.equal(st.json.weeklyReview.windowDays, 7);
  assert.equal(fs.existsSync(file), false, 'default cycles never written to disk');

  const cycles = {
    cycleTitle: '  Launch Cycle  ',
    northStar: 'Ship the bridge',
    weeks: [
      { id: 'w1', label: 'Week 1', items: [{ id: 'a', title: 'Write brief', done: true }] },
      { id: 'w2', label: 'Week 2', items: [{ id: 'b', title: 'Run Gear 2', done: false }] },
    ],
  };
  assert.equal((await call('PUT', `/api/projects/${id}/cycles`, { body: cycles })).status, 403, 'CSRF header required');
  const evil = await call('PUT', `/api/projects/${id}/cycles`, { body: cycles, headers: { ...MUT, Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  for (const bad of [
    { ...cycles, cycleTitle: '   ' },
    { ...cycles, weeks: [] },
    { ...cycles, weeks: Array.from({ length: 7 }, (_, i) => ({ id: `w${i}`, label: `W${i}`, items: [] })) },
    { ...cycles, weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'a', title: 'x', done: 'yes' }] }] },
    { ...cycles, weeks: [{ id: 'w1', label: 'Week 1', items: Array.from({ length: 31 }, (_, i) => ({ id: `i${i}`, title: 't', done: false })) }] },
    { ...cycles, northStar: 'x'.repeat(301) },
  ]) {
    assert.equal((await call('PUT', `/api/projects/${id}/cycles`, { body: bad, headers: MUT })).status, 400);
  }
  assert.equal(fs.existsSync(file), false, 'nothing persisted by rejected requests');

  const ok = await call('PUT', `/api/projects/${id}/cycles`, { body: cycles, headers: MUT });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.cycles.cycleTitle, 'Launch Cycle');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(g(['status', '--porcelain']), '', 'Git working tree stays clean');
  const again = await call('GET', `/api/projects/${id}/state`);
  assert.deepEqual(again.json.cycles, ok.json.cycles, 'cycles persist across reloads');

  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, 'keep\n');
  fs.rmSync(file);
  fs.symlinkSync(outside, file);
  assert.equal((await call('PUT', `/api/projects/${id}/cycles`, { body: cycles, headers: MUT })).status, 400, 'symlinked cycles.json refused');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep\n');
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.cycles.cycleTitle, 'Active Cycle', 'symlink never followed on read');
});

test('studio cycles: PUT refuses to write when .handoff/ is not Git-ignored (never dirties Git)', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.*\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'track handoff, drop ignore rule']);
  assert.equal(g(['status', '--porcelain']), '');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const body = { cycleTitle: 'C', northStar: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] };
  const res = await call('PUT', `/api/projects/${id}/cycles`, { body, headers: MUT });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /not Git-ignored/);
  assert.equal(fs.existsSync(path.join(repo, '.handoff', 'cycles.json')), false, 'nothing written');
  assert.equal(g(['status', '--porcelain']), '', 'Git working tree stays clean');
});

test('studio weeklyReview: fixed-clock 7-day window, all-runs fallback, plain-English wins only', () => {
  const runs = [...RUNS].reverse(); // newest first, as served
  const both = { windowDays: 7, totalRuns: 2, passCount: 1, failCount: 1, attempt1PassRate: 50, recentWins: ['Added alpha'] };
  assert.deepEqual(weeklyReview(runs, Date.parse('2026-12-06T12:00:00Z')), both);
  assert.deepEqual(weeklyReview(runs, Date.parse('2026-12-12T12:00:00Z')), { windowDays: 7, totalRuns: 1, passCount: 0, failCount: 1, attempt1PassRate: 0, recentWins: [] });
  assert.deepEqual(weeklyReview(runs, Date.parse('2030-01-01T00:00:00Z')), both, 'no recent runs → all runs');
  assert.deepEqual(weeklyReview([]), { windowDays: 7, totalRuns: 0, passCount: 0, failCount: 0, attempt1PassRate: null, recentWins: [] });
  for (const w of weeklyReview(runs, Date.parse('2026-12-06T12:00:00Z')).recentWins) assert.doesNotMatch(w, /feat\//);
});

test('studio buildLaunchArgv: exact argv per gear, single-token free text, never a shell string', () => {
  const dir = tmp();
  const q = buildLaunchArgv(dir, { mode: 'queue', pr: true, testCmd: '-q npm test', modelReview: 'rev-1', branch: 'ignored' });
  assert.deepEqual(q.argv, ['queue', dir, '--on-fail', 'stash', '--test-cmd=-q npm test', '--model-review', 'rev-1', '--pr']);
  assert.equal(q.branch, null);
  const m = buildLaunchArgv(dir, { mode: 'mission', branch: 'feat/linked', onFail: 'stop', dryRun: true });
  assert.deepEqual(m.argv, ['queue', dir, '--mission-branch', 'feat/linked', '--dry-run']);
  assert.match(buildLaunchArgv(dir, { mode: 'mission' }).error, /branch is required/);
  assert.match(buildLaunchArgv(dir, { mode: 'single', branch: 'feat/x' }).error, /missing \.handoff\/builder\.md/);
  fs.mkdirSync(path.join(dir, '.handoff'));
  fs.writeFileSync(path.join(dir, '.handoff', 'builder.md'), '# Brief\n');
  const s = buildLaunchArgv(dir, { mode: 'single', branch: 'feat/x', title: '- fix it', allowDirty: true, pr: false });
  assert.deepEqual(s.argv, ['run', dir, '--brief', path.join(dir, '.handoff', 'builder.md'), '--branch', 'feat/x', '--title=- fix it', '--allow-dirty']);
  // Parity with `project000 run`: --allow-dirty is local-only, so allowDirty + pr is refused before anything is spawned.
  const dirtyPr = buildLaunchArgv(dir, { mode: 'single', branch: 'feat/x', title: '- fix it', allowDirty: true, pr: true });
  assert.equal(dirtyPr.error, 'allowDirty cannot be combined with pr (commit or stash pre-existing WIP first)');
  assert.equal(dirtyPr.argv, undefined);
  const cleanPr = buildLaunchArgv(dir, { mode: 'single', branch: 'feat/x', pr: true });
  assert.deepEqual(cleanPr.argv, ['run', dir, '--brief', path.join(dir, '.handoff', 'builder.md'), '--branch', 'feat/x', '--pr']);
  // Queue / mission gears never forward --allow-dirty, so the single-run refusal does not apply to them.
  assert.deepEqual(buildLaunchArgv(dir, { mode: 'queue', allowDirty: true, pr: true }).argv, ['queue', dir, '--on-fail', 'stash', '--pr']);
  assert.match(buildLaunchArgv(dir, { mode: 'single', branch: 'feat/x', modelBuild: 'a b' }).error, /invalid modelBuild/);
  for (const k of ['title', 'testCmd', 'modelBuild', 'modelReview']) {
    for (const v of [null, 42, true, {}, []]) {
      assert.ok(buildLaunchArgv(dir, { mode: 'single', branch: 'feat/x', [k]: v }).error, `${k}=${JSON.stringify(v)} rejected`);
    }
  }
});

const isPidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

test('studio safety: POST /sync is 409 while a run is live; Stop terminates the Builder + nested worker process group promptly', { skip: process.platform === 'win32' }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const builderPidFile = path.join(base, 'builder.pid');
  const workerPidFile = path.join(base, 'worker.pid');
  const workerSrc = `const fs = require('node:fs'); process.on('SIGTERM', () => {}); fs.writeFileSync(${JSON.stringify(workerPidFile)}, String(process.pid)); setTimeout(() => {}, 60000);`;
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-hang', `const fs = require('node:fs');
const { spawn } = require('node:child_process');
process.on('SIGTERM', () => {});
fs.writeFileSync(${JSON.stringify(builderPidFile)}, String(process.pid));
spawn(process.execPath, ['-e', ${JSON.stringify(workerSrc)}], { stdio: 'ignore' }).unref();
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '# Hang\nNever finishes.\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const started = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/studio-stop' }, headers: MUT });
  assert.equal(started.status, 202, JSON.stringify(started.json));

  let builderPid = null;
  let workerPid = null;
  try {
    const ready = Date.now() + 15000;
    while (Date.now() < ready && (!fs.existsSync(builderPidFile) || !fs.existsSync(workerPidFile))) await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(builderPidFile) && fs.existsSync(workerPidFile), 'builder + nested worker started');
    builderPid = Number(fs.readFileSync(builderPidFile, 'utf8'));
    workerPid = Number(fs.readFileSync(workerPidFile, 'utf8'));
    assert.equal(isPidAlive(builderPid) && isPidAlive(workerPid), true);

    const sync = await call('POST', `/api/projects/${id}/sync`, { headers: MUT });
    assert.equal(sync.status, 409);
    assert.equal(sync.json.error, 'cannot sync while a run is in progress for this project');
    assert.equal(g(['symbolic-ref', '--short', 'HEAD']), 'feat/studio-stop', 'sync never touched the live branch');

    const cancel = await call('POST', `/api/projects/${id}/job/cancel`, { headers: MUT });
    assert.equal(cancel.status, 200);
    const gone = Date.now() + 8000;
    let job = cancel.json.job;
    while (Date.now() < gone && (isPidAlive(builderPid) || isPidAlive(workerPid) || job.status === 'running')) {
      await new Promise((r) => setTimeout(r, 50));
      job = (await call('GET', `/api/projects/${id}/job`)).json.job;
    }
    assert.equal(isPidAlive(builderPid), false, 'Builder (ignores SIGTERM) killed via its process group');
    assert.equal(isPidAlive(workerPid), false, 'nested worker killed too');
    assert.notEqual(job.status, 'running');
    assert.equal(job.cancelled, true);
  } finally {
    for (const pid of [workerPid, builderPid]) {
      if (pid && isPidAlive(pid)) {
        try { process.kill(pid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
      }
    }
  }
});

test('studio launch: CSRF, strict validation, real Gear 1 dry run to done, 409 while running, job API never leaks the child', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const launch = (body, headers = MUT) => call('POST', `/api/projects/${id}/launch`, { body, headers });
  const good = { mode: 'single', branch: 'feat/studio-launch', dryRun: true };

  assert.equal((await launch(good, {})).status, 403, 'CSRF header required');
  assert.equal((await launch({ ...good, mode: 'turbo' })).status, 400);
  assert.equal((await launch({ ...good, branch: 'main' })).status, 400);
  assert.equal((await launch({ ...good, branch: '--upload-pack=x' })).status, 400);
  assert.equal((await launch({ ...good, branch: 'feat/bad\0name' })).status, 400, 'NUL byte returns 400, never 500');
  assert.equal((await launch({ ...good, branch: 'feat/bad\nname' })).status, 400);
  assert.equal((await launch({ ...good, pr: 'yes' })).status, 400);
  assert.equal((await launch({ ...good, modelBuild: '-x' })).status, 400);
  assert.equal((await launch({ ...good, title: 'a\nb' })).status, 400);
  assert.equal((await launch({ ...good, title: null })).status, 400, 'explicit null is not "omitted"');
  assert.equal((await launch({ mode: 'queue', testCmd: null })).status, 400);
  assert.equal((await launch({ mode: 'queue', onFail: 'explode' })).status, 400);
  const noBrief = await launch(good);
  assert.equal(noBrief.status, 400);
  assert.match(noBrief.json.error, /missing \.handoff\/builder\.md/);
  assert.deepEqual((await call('GET', `/api/projects/${id}/job`)).json, { job: null });
  assert.equal((await call('POST', `/api/projects/${id}/job/cancel`, { headers: MUT })).status, 404);

  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '# Studio launch\nDo the thing.\n');
  const started = await launch(good);
  assert.equal(started.status, 202);
  assert.equal(started.json.ok, true);
  assert.equal(started.json.job.status, 'running');
  assert.equal(started.json.job.mode, 'single');
  assert.equal(started.json.job.branch, 'feat/studio-launch');
  assert.equal(started.json.job.dryRun, true);
  assert.equal('child' in started.json.job || 'env' in started.json.job, false, 'no child handle or env leaked');
  assert.equal((await launch(good)).status, 409, 'second launch refused while running');

  let job = started.json.job;
  const deadline = Date.now() + 30000;
  while (job.status === 'running' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    job = (await call('GET', `/api/projects/${id}/job`)).json.job;
  }
  assert.equal(job.status, 'done', job.logTail.join('\n'));
  assert.equal(job.stage, 'done');
  assert.equal(job.exitCode, 0);
  assert.ok(job.finishedAt);
  assert.ok(job.logTail.some((l) => /^DRY-RUN\b/.test(l)), 'runner dry-run plan captured');
  assert.equal(g(['status', '--porcelain']), '', 'dry run leaves Git clean');
  assert.equal(g(['symbolic-ref', '--short', 'HEAD']), 'main');

  const st = await call('GET', `/api/projects/${id}/state`);
  assert.equal(st.json.project.hasBuilderBrief, true);
  assert.equal(st.json.job.jobId, job.jobId);
  assert.equal((await call('POST', `/api/projects/${id}/job/cancel`, { headers: MUT })).status, 404, 'nothing running to cancel');
});

// NODE_OPTIONS --require marker: any Node child that inherits it appends to `out` on startup.
function nodeOptionsMarker(base) {
  const out = path.join(base, 'preload-fired.txt');
  const marker = path.join(base, 'preload-marker.cjs');
  fs.writeFileSync(marker, `require('node:fs').appendFileSync(${JSON.stringify(out)}, String(process.pid) + '\\n');\n`);
  const nodeOptions = `--require "${marker}"`;
  const probe = spawnSync(NODE, ['-e', ''], { env: { ...process.env, NODE_OPTIONS: nodeOptions } });
  assert.equal(probe.status, 0);
  assert.equal(fs.existsSync(out), true, 'marker fires for a child that inherits NODE_OPTIONS');
  fs.rmSync(out);
  return { out, nodeOptions };
}

test('studio cycles: compact < 64 KB payload whose pretty file exceeds 64 KB saves atomically and reloads intact', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');
  const title = `${'€'.repeat(38)}${'t'.repeat(122)}`; // 160 chars, 236 UTF-8 bytes
  const cycles = {
    cycleTitle: 'Big Cycle',
    northStar: 'Fill every slot',
    weeks: Array.from({ length: 6 }, (_, w) => ({
      id: `w${w}`,
      label: `Week ${w + 1}`,
      items: Array.from({ length: 30 }, (_, i) => ({ id: `${w}-${i}-${'i'.repeat(50)}`.slice(0, 60), title, done: i % 2 === 0 })),
    })),
  };
  const compact = Buffer.byteLength(JSON.stringify(cycles));
  const pretty = Buffer.byteLength(`${JSON.stringify(cycles, null, 2)}\n`);
  assert.ok(compact < 64 * 1024, `compact body ${compact} fits MAX_BODY`);
  assert.ok(pretty > 64 * 1024, `pretty file ${pretty} exceeds 64 KB`);

  const ok = await call('PUT', `/api/projects/${id}/cycles`, { body: cycles, headers: MUT });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(fs.statSync(file).size, pretty);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.join(repo, '.handoff')).filter((n) => n.endsWith('.tmp')), [], 'no temp files left behind');
  const st = await call('GET', `/api/projects/${id}/state`);
  assert.deepEqual(st.json.cycles, cycles, 'reloaded intact, not reset to default');
  assert.equal(g(['status', '--porcelain']), '');
});

test('studio cycles: failed exclusive temp open (EEXIST) preserves the pre-existing temp file and cycles.json', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const handoff = path.join(repo, '.handoff');
  fs.mkdirSync(handoff, { recursive: true });
  const file = path.join(handoff, 'cycles.json');
  const original = `${JSON.stringify({ cycleTitle: 'Keep', northStar: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] }, null, 2)}\n`;
  fs.writeFileSync(file, original);
  const fixed = Buffer.from('a1b2c3d4e5f6', 'hex');
  const collide = path.join(handoff, `.cycles.${process.pid}.${fixed.toString('hex')}.tmp`);
  fs.writeFileSync(collide, 'someone else owns this');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const realRandomBytes = crypto.randomBytes;
  crypto.randomBytes = (n, ...rest) => (n === 6 && rest.length === 0 ? Buffer.from(fixed) : realRandomBytes(n, ...rest));
  let res;
  try {
    const body = { cycleTitle: 'New', northStar: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] };
    res = await call('PUT', `/api/projects/${projectId(repo)}/cycles`, { body, headers: MUT });
  } finally {
    crypto.randomBytes = realRandomBytes;
  }
  assert.notEqual(res.status, 200, 'save fails on temp-name collision');
  assert.equal(fs.readFileSync(collide, 'utf8'), 'someone else owns this', 'pre-existing temp file is never deleted');
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'cycles.json untouched');
  assert.equal(g(['status', '--porcelain']), '');
});

test('studio cycles: PUT refuses to overwrite a Git-tracked .handoff/cycles.json', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const file = path.join(repo, '.handoff', 'cycles.json');
  const original = '{"tracked":true}\n';
  fs.writeFileSync(file, original);
  g(['add', '-f', path.join('.handoff', 'cycles.json')]);
  g(['commit', '-q', '-m', 'track cycles by mistake']);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const body = { cycleTitle: 'C', northStar: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] };
  const res = await call('PUT', `/api/projects/${projectId(repo)}/cycles`, { body, headers: MUT });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /tracked by Git/);
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'tracked file untouched');
  assert.equal(g(['status', '--porcelain']), '', 'Git working tree stays clean');
});

test('studio safety: DELETE project is 409 while a run is live and 200 once stopped; launch env drops NODE_OPTIONS', { skip: process.platform === 'win32' }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { out, nodeOptions } = nodeOptionsMarker(base);
  env.NODE_OPTIONS = nodeOptions;
  const readyFile = path.join(base, 'builder.ready');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `require('node:fs').writeFileSync(${JSON.stringify(readyFile)}, String(process.pid));
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '# Wait\nNever finishes.\n');
  const configPath = path.join(base, 'cfg.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const id = projectId(repo);
  const started = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/studio-delete' }, headers: MUT });
  assert.equal(started.status, 202, JSON.stringify(started.json));
  let builderPid = null;
  try {
    const ready = Date.now() + 15000;
    while (Date.now() < ready && !fs.existsSync(readyFile)) await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(readyFile), 'builder started');
    builderPid = Number(fs.readFileSync(readyFile, 'utf8'));

    const blocked = await call('DELETE', `/api/projects/${id}`, { headers: MUT });
    assert.equal(blocked.status, 409);
    assert.match(blocked.json.error, /run is in progress/);
    assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), { projects: [repo] }, 'registry kept');

    assert.equal((await call('POST', `/api/projects/${id}/job/cancel`, { headers: MUT })).status, 200);
    const gone = Date.now() + 8000;
    let job = null;
    do {
      await new Promise((r) => setTimeout(r, 50));
      job = (await call('GET', `/api/projects/${id}/job`)).json.job;
    } while (Date.now() < gone && job.status === 'running');
    assert.notEqual(job.status, 'running');
    assert.equal(fs.existsSync(out), false, 'NODE_OPTIONS never reached the spawned CLI');

    const del = await call('DELETE', `/api/projects/${id}`, { headers: MUT });
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true, projects: [] });
  } finally {
    if (builderPid && isPidAlive(builderPid)) {
      try { process.kill(builderPid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
  }
});

test('studio sync: NODE_OPTIONS in the server env is stripped before spawning the CLI', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { out, nodeOptions } = nodeOptionsMarker(base);
  env.NODE_OPTIONS = nodeOptions;
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const r = await call('POST', `/api/projects/${projectId(repo)}/sync`, { headers: MUT });
  assert.equal(r.status, 200);
  assert.equal(typeof r.json.exitCode, 'number', 'CLI actually ran');
  assert.equal(fs.existsSync(out), false, 'preload never fired in the sync child');
});

test('studio osVersion: prefers **OS Revision:** and falls back to legacy **OS Version:**', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const revised = path.join(base, 'revised');
  const legacy = path.join(base, 'legacy');
  const bare = path.join(base, 'bare');
  for (const d of [revised, legacy, bare]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(revised, 'AGENTS.md'), '# Rules\n\n**OS Version:** v2.2\n**OS Revision:** 2.3.2\n');
  fs.writeFileSync(path.join(legacy, 'AGENTS.md'), '# Rules\n\n**OS Version:** v2.2\n');
  const { call } = await startStudio({ projects: [revised, legacy, bare], configPath: path.join(base, 'cfg.json'), env });
  const byPath = Object.fromEntries((await call('GET', '/api/projects')).json.projects.map((p) => [p.path, p.osVersion]));
  assert.deepEqual(byPath, { [revised]: 'v2.3.2', [legacy]: 'v2.2', [bare]: null });
});
