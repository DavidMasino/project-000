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
import {
  createStudioServer, projectId, weeklyReview, buildReviews, validateCycles, isLegacyV1Cycles, buildLaunchArgv, readCyclesWithVersion, noteJobLine, closeJob, sanitizeJob, confirmedPrUrl, stopJobWindows,
  classifyBoardRuns, serializeCycles, MAX_CYCLES_FILE, initialStepStatus, parseDigestMeta, isVerifiedMerge, resolveBriefClosedReason,
  runFolderPickerChild, normalizePickedPath, plainSyncReason, sanitizedGitEnv, readLiveState, MAX_LIVE_STATE_BYTES,
  activeCardsOf, boardRunKey, STALE_RUN_AGE_MS, localChangeFingerprint, parseScopeFence, findMatchingRunForPr,
} from '../lib/studio.mjs';
import { analyzeKaizen } from '../lib/kaizen.mjs';
import { loadMatchingAcceptanceRubric, writeLiveState } from '../lib/runner.mjs';
import { mutateRegistry } from '../lib/registry.mjs';
import { isValidRunKey } from '../lib/studio-settings.mjs';
import {
  GH_CLOSED_PR_FIELDS, GH_OPEN_PR_FIELDS, MAX_PR_VIEW_CACHE, MAX_PR_VIEW_LOOKUPS, PR_VIEW_FIELDS, evaluateMergeReadiness, resolveGithubOriginSlugAsync,
} from '../lib/studio-gh.mjs';
import { resolveMissionContexts } from '../lib/studio-telemetry.mjs';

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
  // Most fixtures use a local bare repository as origin; production refuses `gh` for those.
  const studio = createStudioServer({ port: 0, allowNonGithubOriginGh: true, ...opts });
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
  // Opens a request whose headers are sent now and whose body the caller finishes later (req.end(body)).
  const open = (method, p, headers = {}) => {
    let req;
    const done = new Promise((resolve, reject) => {
      req = http.request(
        { host: '127.0.0.1', port, method, path: p, headers: { 'Content-Type': 'application/json', ...headers }, ...(listening ? {} : { createConnection: connect }) },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.flushHeaders();
    });
    return { req, done };
  };
  return { studio, port, listening, call, raw, open };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitJob(call, id, { timeoutMs = 30000 } = {}) {
  let job = (await call('GET', `/api/projects/${id}/job`)).json.job;
  for (const deadline = Date.now() + timeoutMs; job?.status === 'running' && Date.now() < deadline; ) {
    await sleep(50);
    job = (await call('GET', `/api/projects/${id}/job`)).json.job;
  }
  return job;
}

const MUT = { 'X-Project000-Studio': '1' };
// The founder's local calendar date (what a new cycle's startedAt uses), as YYYY-MM-DD.
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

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
    { file: '01-first.md', title: 'First Thing', branch: 'feat/first-thing', eligible: true, previewed: true, modelBuild: null, modelReview: null },
    { file: '02-second.md', title: 'Second Thing', branch: 'feat/queue-02-second', eligible: true, previewed: true, modelBuild: null, modelReview: null },
  ]);
  assert.deepEqual(st.json.queue.warnings, []);
  assert.equal(st.json.queue.maxItems, 5);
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
    schemaVersion: 2,
    activeCycleId: 'c-1',
    cycles: [{
      id: 'c-1',
      cycleTitle: 'Cycle 1',
      northStar: 'Alpha is humming. Next we ship beta.',
      status: 'active',
      startedAt: localToday(),
      endedAt: null,
      reflection: '',
      weeks: [
        { id: 'w1', label: 'Week 1', items: [{ id: 't-1', title: 'Next Up · Build the beta bridge', done: false }] },
        { id: 'w2', label: 'Week 2', items: [] },
        { id: 'w3', label: 'Week 3', items: [] },
        { id: 'w4', label: 'Week 4', items: [] },
      ],
    }],
  }, 'a new repo gets ONE active 4-week cycle');
  assert.deepEqual([st.json.reviews.weekly.length, st.json.reviews.monthly.length], [8, 6], 'reviews are exposed next to weeklyReview');
  assert.deepEqual(st.json.reviews.weekly.map((b) => b.offset), [0, 1, 2, 3, 4, 5, 6, 7]);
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
  assert.equal(ok.json.cycles.cycles[0].cycleTitle, 'Launch Cycle', 'a legacy v1 body is saved as normalized v2');
  assert.equal(ok.json.cycles.schemaVersion, 2);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(g(['status', '--porcelain']), '', 'Git working tree stays clean');
  const again = await call('GET', `/api/projects/${id}/state`);
  assert.deepEqual(again.json.cycles, ok.json.cycles, 'cycles persist across reloads');

  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, 'keep\n');
  fs.rmSync(file);
  fs.symlinkSync(outside, file);
  const viaLink = await call('PUT', `/api/projects/${id}/cycles`, { body: cycles, headers: MUT });
  assert.equal(viaLink.status, 409, 'symlinked cycles.json is "unreadable": refused, never replaced');
  assert.equal(viaLink.json.cyclesStatus, 'unreadable');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep\n');
  assert.equal(fs.lstatSync(file).isSymbolicLink(), true, 'the symlink itself is left in place');
  const linked = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(linked.cycles.cycles[0].cycleTitle, 'Cycle 1', 'symlink never followed on read');
  assert.equal(linked.cyclesStatus, 'unreadable');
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
  const both = { windowDays: 7, scope: 'last_7_days', totalRuns: 2, passCount: 1, failCount: 1, attempt1PassRate: 50, recentWins: ['Added alpha'] };
  assert.deepEqual(weeklyReview(runs, Date.parse('2026-12-06T12:00:00Z')), both);
  assert.deepEqual(weeklyReview(runs, Date.parse('2026-12-12T12:00:00Z')), { windowDays: 7, scope: 'last_7_days', totalRuns: 1, passCount: 0, failCount: 1, attempt1PassRate: 0, recentWins: [] });
  // A12-3: when nothing ran in the last 7 days the numbers are all-time, and the scope says so (never "last 7 days").
  assert.deepEqual(weeklyReview(runs, Date.parse('2030-01-01T00:00:00Z')), { ...both, scope: 'all_time' }, 'no recent runs → all runs, labelled all_time');
  assert.deepEqual(weeklyReview([]), { windowDays: 7, scope: 'last_7_days', totalRuns: 0, passCount: 0, failCount: 0, attempt1PassRate: null, recentWins: [] });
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
    // Honest "Stopped cleanly": the watchdog confirmed the worker group within the grace window — no forced kill, no warning.
    assert.deepEqual([job.stopping, job.forcedKill, job.cleanupWarning], [false, false, null]);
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
  // The legacy body is stored as the normalized v2 document, so that is what lands on disk (pretty-printed).
  const stored = validateCycles(cycles);
  assert.deepEqual(stored.cycles[0].weeks, cycles.weeks);
  const pretty = Buffer.byteLength(`${JSON.stringify(stored, null, 2)}\n`);
  assert.ok(compact < 64 * 1024, `compact body ${compact} fits MAX_BODY`);
  assert.ok(pretty > 64 * 1024, `pretty file ${pretty} exceeds 64 KB`);

  const ok = await call('PUT', `/api/projects/${id}/cycles`, { body: cycles, headers: MUT });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(fs.statSync(file).size, pretty);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.join(repo, '.handoff')).filter((n) => n.endsWith('.tmp')), [], 'no temp files left behind');
  const st = await call('GET', `/api/projects/${id}/state`);
  assert.deepEqual(st.json.cycles, stored, 'reloaded intact, not reset to default');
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

// ───────────────────────── PR-B2 seam proofs ─────────────────────────

const POSIX = process.platform !== 'win32';
const REAL_GIT = POSIX ? spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim() : 'git';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const registryOf = (configPath) => JSON.parse(fs.readFileSync(configPath, 'utf8')).projects;

function markerRepo(base, name) {
  const d = path.join(base, name);
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'AGENTS.md'), '# Rules\n\n**OS Version:** v2.2\n');
  return d;
}

test('studio registry: shared with the CLI — unrelated entries survive POST/DELETE, CLI changes appear live, malformed registry fails closed', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo: a } = makeProject(base, env);
  const b = path.join(base, 'plain-b');
  fs.mkdirSync(b);
  const c = markerRepo(base, 'cli-c');
  const ghost = path.join(base, 'not-mounted-right-now'); // registered elsewhere, missing today: must never be dropped
  const cfgDir = path.join(base, 'cfg');
  const configPath = path.join(cfgDir, 'studio-projects.json');
  fs.mkdirSync(cfgDir);
  fs.writeFileSync(configPath, `${JSON.stringify({ projects: [ghost] })}\n`);
  const cliEnv = { ...env, PROJECT000_STUDIO_CONFIG: configPath };
  const cli = (...args) => spawnSync(NODE, [CLI, 'register', ...args], { encoding: 'utf8', env: cliEnv });

  const { call } = await startStudio({ projects: [a], configPath, env });
  assert.deepEqual(registryOf(configPath), [ghost, a], 'startup merges under the lock; the unloadable entry is kept');
  assert.deepEqual((await call('GET', '/api/projects')).json.projects.map((p) => p.path), [a]);

  const added = await call('POST', '/api/projects', { body: { path: b }, headers: MUT });
  assert.equal(added.status, 201);
  assert.deepEqual(registryOf(configPath), [ghost, a, b]);
  assert.equal((await call('POST', '/api/projects', { body: { path: b }, headers: MUT })).status, 201, 'adding twice is idempotent');
  assert.deepEqual(registryOf(configPath), [ghost, a, b]);

  // The CLI registers a project while Studio is running: Studio sees it on the next request, no restart.
  const reg = cli(c);
  assert.equal(reg.status, 0, reg.stderr);
  assert.deepEqual(registryOf(configPath), [ghost, a, b, c]);
  assert.deepEqual((await call('GET', '/api/projects')).json.projects.map((p) => p.path), [a, b, c]);
  const d = markerRepo(base, 'cli-d');
  assert.equal(cli(d).status, 0);
  assert.equal((await call('GET', `/api/projects/${projectId(d)}/job`)).status, 200, 'unknown id triggers a registry re-read before 404');

  // Studio DELETE removes ONLY its own entry — everything the CLI wrote (and the ghost) survives.
  const del = await call('DELETE', `/api/projects/${projectId(a)}`, { headers: MUT });
  assert.equal(del.status, 200);
  assert.deepEqual(registryOf(configPath), [ghost, b, c, d]);
  assert.equal(cli('--remove', b).status, 0);
  assert.deepEqual((await call('GET', '/api/projects')).json.projects.map((p) => p.path), [c, d]);
  assert.equal((await call('GET', `/api/projects/${projectId(b)}/job`)).status, 404, 'CLI removal is honored live');

  // Malformed registry: reads keep the last good view and say so; writes fail closed and never overwrite the file.
  fs.writeFileSync(configPath, '{nope');
  const list = await call('GET', '/api/projects');
  assert.equal(list.status, 200);
  assert.match(list.json.registryError, /not valid JSON/);
  assert.deepEqual(list.json.projects.map((p) => p.path), [c, d]);
  const e = path.join(base, 'plain-e');
  fs.mkdirSync(e);
  const refusedAdd = await call('POST', '/api/projects', { body: { path: e }, headers: MUT });
  assert.equal(refusedAdd.status, 500);
  assert.match(refusedAdd.json.error, /not valid JSON/);
  const refusedDel = await call('DELETE', `/api/projects/${projectId(c)}`, { headers: MUT });
  assert.equal(refusedDel.status, 500);
  assert.equal(fs.readFileSync(configPath, 'utf8'), '{nope', 'a broken registry is never "repaired" into an empty one');
  assert.throws(() => createStudioServer({ projects: [e], port: 0, configPath, env }), /not valid JSON/, 'startup fails closed too');
  assert.equal(fs.readFileSync(configPath, 'utf8'), '{nope');
  assert.deepEqual(fs.readdirSync(cfgDir), ['studio-projects.json'], 'no lock or temp files left behind');
});

test('studio cycles concurrency: missing / ok / unreadable versions; an unreadable file is never overwritten; two-tab conflict → 409 with the fresh copy', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');
  const put = (body, headers = {}) => call('PUT', `/api/projects/${id}/cycles`, { body, headers: { ...MUT, ...headers } });
  const mk = (title) => ({ cycleTitle: title, northStar: 'N', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] });
  const state = async () => (await call('GET', `/api/projects/${id}/state`)).json;

  const s0 = await state();
  assert.deepEqual([s0.cyclesStatus, s0.cyclesVersion, s0.cyclesError], ['missing', 'missing', null]);
  assert.equal(fs.existsSync(file), false);

  // Tab A and Tab B both loaded "missing". A saves first.
  const a1 = await put({ ...mk('Tab A'), expectedVersion: 'missing' });
  assert.equal(a1.status, 200, JSON.stringify(a1.json));
  const v1 = sha256(fs.readFileSync(file));
  assert.deepEqual([a1.json.cyclesVersion, a1.json.cyclesStatus], [v1, 'ok'], 'version = sha256 of the exact bytes on disk');
  assert.equal((await state()).cyclesVersion, v1);
  // B is stale: refused, handed the fresh copy, nothing written.
  const b1 = await put({ ...mk('Tab B'), expectedVersion: 'missing' });
  assert.equal(b1.status, 409);
  assert.equal(b1.json.error, 'Cycles were updated in another tab — reloaded the latest version');
  assert.deepEqual([b1.json.cycles.cycles[0].cycleTitle, b1.json.cyclesVersion, b1.json.cyclesStatus], ['Tab A', v1, 'ok']);
  assert.equal(sha256(fs.readFileSync(file)), v1, 'the conflicting save wrote nothing');
  // B retries on top of the fresh version and wins; If-Match works the same way (quotes stripped).
  const b2 = await put({ ...mk('Tab B'), expectedVersion: v1 });
  assert.equal(b2.status, 200);
  const v2 = b2.json.cyclesVersion;
  assert.notEqual(v2, v1);
  assert.equal((await put(mk('Stale header'), { 'If-Match': `"${v1}"` })).status, 409);
  const viaHeader = await put(mk('Fresh header'), { 'If-Match': `"${v2}"` });
  assert.equal(viaHeader.status, 200);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).cycles[0].cycleTitle, 'Fresh header');
  for (const bad of [42, '', null, 'x'.repeat(200)]) assert.equal((await put({ ...mk('Bad'), expectedVersion: bad })).status, 400, `expectedVersion ${JSON.stringify(bad)}`);
  assert.equal((await put(mk('No version sent'))).status, 200, 'a client that sends no version still saves over a READABLE file');

  // Anything that EXISTS but cannot be loaded safely is "unreadable": reported, and never replaced by a save.
  const big = JSON.stringify({ ...mk('Big'), northStar: 'x'.repeat(300), pad: 'y'.repeat(300 * 1024) });
  for (const [label, corrupt] of [['malformed JSON', '{nope'], ['wrong shape', '{"tracked":true}\n'], ['oversized', big], ['empty', '']]) {
    fs.writeFileSync(file, corrupt);
    const s = await state();
    assert.deepEqual([s.cyclesStatus, s.cyclesVersion], ['unreadable', null], label);
    assert.match(s.cyclesError, /could not be loaded safely — inspect or fix it before saving/, label);
    assert.equal(s.cycles.cycles[0].cycleTitle, 'Cycle 1', `${label}: the UI still gets a default to show`);
    for (const body of [mk('Overwrite'), { ...mk('Overwrite'), expectedVersion: 'missing' }, { ...mk('Overwrite'), expectedVersion: v2 }]) {
      const r = await put(body);
      assert.equal(r.status, 409, label);
      assert.deepEqual([r.json.cyclesStatus, r.json.cyclesVersion], ['unreadable', null], label);
    }
    assert.equal(fs.readFileSync(file, 'utf8'), corrupt, `${label}: bytes untouched`);
  }
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.equal((await state()).cyclesStatus, 'unreadable', 'a directory in its place');
  assert.equal((await put(mk('Overwrite'))).status, 409);
  fs.rmdirSync(file);

  // Genuinely absent again → 'missing' → a save is allowed.
  assert.equal(readCyclesWithVersion(repo).status, 'missing');
  assert.equal((await put({ ...mk('Fresh start'), expectedVersion: 'missing' })).status, 200);
  assert.equal(readCyclesWithVersion(repo).version, sha256(fs.readFileSync(file)));
  assert.equal(readCyclesWithVersion(path.join(base, 'bins')).status, 'missing', 'no .handoff/ at all is "missing", not an error');
  assert.equal(g(['status', '--porcelain']), '', 'Git working tree stays clean throughout');
});

test('studio Stop truth: a stop that needs a forced kill is reported as unconfirmed, never as "Stopped cleanly"', { skip: !POSIX }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const readyFile = path.join(base, 'builder.ready');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `process.on('SIGTERM', () => {});
require('node:fs').writeFileSync(${JSON.stringify(readyFile)}, String(process.pid));
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '# Wait\nNever finishes.\n');
  // Zero grace: the CLI cannot finish its own confirmed shutdown in time, so Studio must escalate to SIGKILL.
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env, cancelGraceMs: 0 });
  const id = projectId(repo);
  const started = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/forced-stop' }, headers: MUT });
  assert.equal(started.status, 202, JSON.stringify(started.json));
  assert.deepEqual([started.json.job.stopping, started.json.job.forcedKill, started.json.job.cleanupWarning], [false, false, null]);
  let builderPid = null;
  try {
    for (const deadline = Date.now() + 15000; Date.now() < deadline && !fs.existsSync(readyFile); ) await sleep(50);
    builderPid = Number(fs.readFileSync(readyFile, 'utf8'));
    const cancel = await call('POST', `/api/projects/${id}/job/cancel`, { headers: MUT });
    assert.equal(cancel.status, 200);
    assert.deepEqual([cancel.json.job.cancelled, cancel.json.job.stopping, cancel.json.job.status], [true, true, 'running'], 'UI shows "Stopping…" first');
    const job = await waitJob(call, id);
    assert.equal(job.status, 'failed');
    assert.equal(job.forcedKill, true);
    assert.equal(job.stopping, false);
    assert.equal(job.cleanupWarning, 'Stop required forced kill — worker cleanup could not be verified; check active processes before retrying.');
    assert.equal((await call('GET', `/api/projects/${id}/state`)).json.job.forcedKill, true, 'the warning survives a full reload');
  } finally {
    if (builderPid && isPidAlive(builderPid)) {
      try { process.kill(builderPid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
  }
});

test('studio job evidence: cleanup warnings, plan verdict vs saved card, and the PR link come only from what the CLI printed', () => {
  const mk = (over = {}) => ({ jobId: 'j', mode: 'single', branch: 'feat/x', dryRun: false, pr: true, status: 'running', stage: 'sync', exitCode: null, startedAt: 't', finishedAt: null, cancelled: false, logLines: [], killTimer: null, child: { pid: 1 }, ...over });
  const feed = (job, ...lines) => { for (const l of lines) noteJobLine(job, l); return job; };

  for (const line of [
    'STOP    verdict WATCHDOG_CLEANUP_FAILED',
    'watchdog cancel could not confirm process group termination (group still alive)',
    'builder watchdog cleanup failed — process group still alive; check for stray processes',
    'Check for stray background processes on feat/x before retrying; nothing was committed or stashed.',
  ]) {
    const job = feed(mk({ cancelled: true }), 'BUILD   claude -p', line);
    assert.match(job.cleanupWarning, /cleanup could not be confirmed/i, line);
    closeJob(job, 143);
    assert.equal(sanitizeJob(job).cleanupWarning, job.cleanupWarning);
  }
  const clean = feed(mk({ cancelled: true }), 'SYNC    main', 'BUILD   claude -p');
  closeJob(clean, 143);
  assert.deepEqual([clean.cleanupWarning ?? null, clean.status, clean.exitCode], [null, 'failed', 143], 'a normal cancel exit raises no warning');
  const exit70 = mk({ cancelled: true });
  closeJob(exit70, 70);
  assert.match(exit70.cleanupWarning, /cleanup could not be confirmed/i, 'watchdog exit code 70 = unconfirmed worker cleanup');
  closeJob(exit70, 0);
  assert.equal(exit70.status, 'failed', 'a finished job is never re-closed');

  // `pr: true` is only a request. Without a printed PR link the job never claims one.
  const noPr = feed(mk({ pr: true }), 'SYNC    main', 'REVIEW  codex exec', 'PASS    reviewer approved', 'NEXT    Push the branch and open a PR manually.');
  closeJob(noPr, 0);
  assert.deepEqual([sanitizeJob(noPr).pr, sanitizeJob(noPr).prUrl, noPr.status], [true, null, 'done']);
  // A link that merely APPEARS in the output is never a PR claim — not in a goal, a NEXT hint, or a "PR" line.
  const mentioned = feed(mk({ pr: false }), 'GOAL   Follow up on https://github.com/acme/app/pull/12', 'PR      https://github.com/acme/app/pull/12', 'NEXT    Review PR https://github.com/acme/app/pull/12 and give merge GO.');
  closeJob(mentioned, 0);
  assert.deepEqual([mentioned.prUrl ?? null, mentioned.prLine ?? null, sanitizeJob(mentioned).prUrl], [null, null, null]);
  const started = new Date(Date.now() - 60_000).toISOString();
  const at = (ms) => new Date(Date.parse(started) + ms).toISOString();
  const receipt = (over = {}) => ({ timestamp: at(30_000), branch: 'feat/x', verdict: 'PASS', pr_url: 'https://github.com/acme/app/pull/40', ...over });
  const single = (over = {}) => mk({ startedAt: started, ...over });
  // Gear 1: only a PASS receipt written after the job started, on the job's branch, that carries the link.
  assert.equal(confirmedPrUrl('/nowhere', single(), { runs: [receipt()] }), 'https://github.com/acme/app/pull/40');
  assert.equal(confirmedPrUrl('/nowhere', single({ pr: false }), { runs: [receipt()] }), null, 'a local (no-PR) run never claims a PR');
  assert.equal(confirmedPrUrl('/nowhere', single({ dryRun: true }), { runs: [receipt()] }), null, 'a dry run never has a PR');
  assert.equal(confirmedPrUrl('/nowhere', single({ mode: 'plan-review' }), { runs: [receipt()] }), null);
  assert.equal(confirmedPrUrl('/nowhere', single(), { runs: [receipt({ timestamp: at(-5000) })] }), null, 'an older receipt is someone else’s PR');
  assert.equal(confirmedPrUrl('/nowhere', single(), { runs: [receipt({ branch: 'feat/other' })] }), null, 'another branch’s PR is unrelated');
  assert.equal(confirmedPrUrl('/nowhere', single(), { runs: [receipt({ verdict: 'PR_ERROR' })] }), null);
  assert.equal(confirmedPrUrl('/nowhere', single(), { runs: [receipt({ pr_url: null })] }), null);
  assert.equal(confirmedPrUrl('/nowhere', single(), { runs: [receipt({ pr_url: 'javascript:alert(1)' })] }), null);
  assert.equal(confirmedPrUrl('/nowhere', single({ mode: 'queue', branch: null }), { runs: [receipt({ branch: 'feat/q2' })] }), 'https://github.com/acme/app/pull/40', 'Gear 2: any PASS receipt from this queue run');
  // Gear 3: the CLI's own "PR <url>" creation line AND the same link as the digest's Combined PR.
  const mission = feed(single({ mode: 'mission' }), 'GOAL   see https://github.com/acme/app/pull/12', 'PR      https://github.com/acme/app/pull/77');
  assert.equal(mission.prUrl ?? null, null, 'still only a candidate while running');
  assert.equal(confirmedPrUrl('/nowhere', mission, { digest: '# Digest\n- **Combined PR:** https://github.com/acme/app/pull/77\n' }), 'https://github.com/acme/app/pull/77');
  assert.equal(confirmedPrUrl('/nowhere', mission, { digest: '# Digest\n- **Combined PR:** FAILED — gh pr create failed\n' }), null);
  assert.equal(confirmedPrUrl('/nowhere', mission, { digest: '- **Combined PR:** https://github.com/acme/app/pull/12\n' }), null, 'a different link than the one just created');
  assert.equal(confirmedPrUrl('/nowhere', mission, { digest: null }), null);
  assert.equal(confirmedPrUrl('/nowhere', single({ mode: 'mission' }), { digest: '- **Combined PR:** https://github.com/acme/app/pull/77\n' }), null, 'no creation line → no claim');

  // Windows Stop (simulated): a forced tree kill is never "clean"; a failed tree kill says workers may survive.
  const fakeTaskkill = () => {
    const handlers = {};
    const proc = { on: (ev, fn) => { handlers[ev] = fn; return proc; } };
    const calls = [];
    return { handlers, calls, spawnFn: (bin, args, opts) => { calls.push([bin, args, opts.shell]); return proc; } };
  };
  const winJob = () => { const kills = []; return { job: mk({ cancelled: true, child: { pid: 4242, kill: (s) => kills.push(s) } }), kills }; };
  const okKill = fakeTaskkill();
  const w1 = winJob();
  stopJobWindows(w1.job, { spawnFn: okKill.spawnFn });
  assert.deepEqual(okKill.calls, [['taskkill', ['/PID', '4242', '/T', '/F'], false]]);
  okKill.handlers.close(0);
  closeJob(w1.job, 1);
  assert.deepEqual([w1.job.forcedKill, w1.kills.length], [true, 0]);
  assert.match(sanitizeJob(w1.job).cleanupWarning, /forced kill — worker cleanup could not be verified/, 'a successful forced tree kill is still not a confirmed clean stop');
  for (const failWith of [(k) => k.handlers.close(1), (k) => k.handlers.close(128), (k) => k.handlers.error(new Error('ENOENT'))]) {
    const bad = fakeTaskkill();
    const w = winJob();
    stopJobWindows(w.job, { spawnFn: bad.spawnFn });
    failWith(bad);
    closeJob(w.job, 0); // even a "successful" close of the CLI parent stays unconfirmed
    assert.deepEqual(w.kills, ['SIGTERM'], 'falls back to stopping the parent only');
    assert.equal(w.job.forcedKill, true);
    assert.match(sanitizeJob(w.job).cleanupWarning, /could not end the whole process tree .* background workers may still be running/);
  }
  const w3 = winJob();
  stopJobWindows(w3.job, { spawnFn: () => { throw new Error('spawn failed'); } });
  assert.match(w3.job.cleanupWarning, /could not end the whole process tree/);

  // Plan review: the verdict and "card saved" are tracked separately.
  const approveUnsaved = feed(mk({ mode: 'plan-review', pr: false }), 'REVIEW  codex exec -s read-only (plan review)', '15-Second Plan Check Card', '  Verdict      APPROVE', '  Core idea    Fine');
  assert.equal(approveUnsaved.stage, 'review');
  closeJob(approveUnsaved, 0);
  assert.deepEqual([sanitizeJob(approveUnsaved).planVerdict, sanitizeJob(approveUnsaved).planSaved], ['APPROVE', false]);
  const reviseSaved = feed(mk({ mode: 'plan-review', pr: false }), '  Verdict      REVISE', 'Saved: .handoff/plan-review.md');
  assert.deepEqual([reviseSaved.planVerdict, reviseSaved.planSaved, reviseSaved.prUrl ?? null], ['REVISE', true, null]);
  assert.equal(feed(mk({ mode: 'plan-review' }), '  Verdict      PLAN_REVIEW_ERROR').planVerdict, 'PLAN_REVIEW_ERROR');
  assert.equal(feed(mk({ mode: 'plan-review' }), 'Saved: somewhere/else.md', 'the brief says Verdict APPROVE somewhere').planSaved ?? false, false);
  assert.equal(feed(mk({ mode: 'single' }), '  Verdict      APPROVE').planVerdict ?? null, null, 'only plan-review jobs carry a plan verdict');

  const pub = sanitizeJob(approveUnsaved);
  assert.deepEqual(Object.keys(pub).sort(), ['branch', 'cancelled', 'cleanupWarning', 'dryRun', 'exitCode', 'finishedAt', 'forcedKill', 'jobId', 'logTail', 'mode', 'planSaved', 'planVerdict', 'pr', 'prUrl', 'stage', 'startedAt', 'status', 'stepStatus', 'stopping']);
});

function initLegacyProject(base, env, name = 'legacy-app') {
  const dir = path.join(base, name);
  const init = spawnSync(NODE, [CLI, 'init', dir, '--name', name], { encoding: 'utf8', env });
  assert.equal(init.status, 0, init.stderr);
  const agents = path.join(dir, 'AGENTS.md');
  fs.writeFileSync(agents, fs.readFileSync(agents, 'utf8').replace(/^\*\*OS Revision:\*\*.*\n/m, '')); // behind the CLI
  const g = gitIn(dir, env);
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init']);
  return { dir: fs.realpathSync(dir), g };
}

test('studio upgrade: preview writes nothing; apply touches only the 5 Zone 1 rule files, never commits, never forces', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { dir, g } = initLegacyProject(base, env);
  const { call } = await startStudio({ projects: [dir], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(dir);
  const upgrade = (body, headers = MUT) => call('POST', `/api/projects/${id}/upgrade`, { body, headers });
  const ZONE1 = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md'];
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.project.osUpdate.updateAvailable, true);

  assert.equal((await upgrade({ dryRun: true }, {})).status, 403, 'CSRF header required');
  for (const bad of [{ force: true }, { force: false }, { dryRun: true, force: true }, { dryRun: 'yes' }, { dryRun: 1 }]) {
    const r = await upgrade(bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.match((await upgrade({ force: true })).json.error, /force is never allowed/);
  assert.equal(g(['status', '--porcelain']), '', 'rejected requests change nothing');

  const head = g(['rev-parse', 'HEAD']);
  const preview = await upgrade({ dryRun: true });
  assert.equal(preview.status, 200);
  assert.deepEqual([preview.json.ok, preview.json.dryRun, preview.json.exitCode], [true, true, 0], preview.json.output);
  assert.deepEqual(preview.json.result.files.map((f) => f.rel).sort(), [...ZONE1].sort(), 'the preview names exactly the 5 Zone 1 files');
  assert.ok(preview.json.result.files.some((f) => f.action === 'update'));
  assert.equal(g(['status', '--porcelain']), '', 'preview writes nothing');

  // Uncommitted edits in a rule file: the CLI refuses and Studio never passes --force.
  const agents = path.join(dir, 'AGENTS.md');
  const committed = fs.readFileSync(agents, 'utf8');
  fs.writeFileSync(agents, `${committed}\nlocal edit\n`);
  const refused = await upgrade({});
  assert.equal(refused.status, 200);
  assert.deepEqual([refused.json.ok, refused.json.dryRun], [false, false]);
  assert.equal(refused.json.result.status, 'error');
  assert.equal(fs.readFileSync(agents, 'utf8'), `${committed}\nlocal edit\n`, 'dirty rule file untouched');
  fs.writeFileSync(agents, committed);

  const applied = await upgrade({});
  assert.equal(applied.status, 200);
  assert.deepEqual([applied.json.ok, applied.json.dryRun, applied.json.result.status], [true, false, 'upgraded'], applied.json.output);
  const changed = g(['status', '--porcelain']).split('\n').map((l) => l.trim().replace(/^\S+\s+/, '')).filter(Boolean);
  assert.ok(changed.length >= 1 && changed.every((f) => ZONE1.includes(f) || f === '.github/'), `only Zone 1 files changed: ${changed.join(', ')}`);
  assert.equal(g(['rev-parse', 'HEAD']), head, 'nothing was committed');
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.project.osUpdate.updateAvailable, false);
  const again = await upgrade({});
  assert.deepEqual([again.json.ok, again.json.result.status], [false, 'error'], 'now-dirty rule files are refused again (still no --force)');

  // What changed is measured from the files themselves, never assumed from the CLI's exit code.
  assert.deepEqual(preview.json.changedFiles, [], 'preview: verified zero writes');
  assert.deepEqual(refused.json.changedFiles, [], 'refused before writing: verified zero writes');
  assert.deepEqual(again.json.changedFiles, []);
  assert.ok(applied.json.changedFiles.length >= 1 && applied.json.changedFiles.every((f) => ZONE1.includes(f)));
  assert.ok(applied.json.changedFiles.includes('AGENTS.md'));
});

test('studio upgrade: a failure partway through reports the files that were ALREADY changed — never "nothing changed"', { skip: !POSIX || process.getuid?.() === 0 }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { dir, g } = initLegacyProject(base, env);
  // Two committed rule files are behind the template; the second one's folder is read-only, so the CLI writes the
  // first file and then fails on the second (AGENTS.md, written last, is never reached).
  const gemini = path.join(dir, 'GEMINI.md');
  const tpl = path.join(dir, '.github', 'pull_request_template.md');
  fs.writeFileSync(gemini, `${fs.readFileSync(gemini, 'utf8')}\nolder wording\n`);
  fs.writeFileSync(tpl, `${fs.readFileSync(tpl, 'utf8')}\nolder wording\n`);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'older rule files']);
  const agentsBefore = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  const { call } = await startStudio({ projects: [dir], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(dir);
  fs.chmodSync(path.join(dir, '.github'), 0o555);
  let r;
  try {
    r = await call('POST', `/api/projects/${id}/upgrade`, { body: {}, headers: MUT });
  } finally {
    fs.chmodSync(path.join(dir, '.github'), 0o755);
  }
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.ok, r.json.dryRun, r.json.result?.status], [false, false, 'error'], JSON.stringify(r.json));
  assert.deepEqual(r.json.changedFiles, ['GEMINI.md'], 'the reply names the file the failed upgrade had already rewritten');
  assert.doesNotMatch(fs.readFileSync(gemini, 'utf8'), /older wording/);
  assert.match(fs.readFileSync(tpl, 'utf8'), /older wording/);
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), agentsBefore);
});

test('studio sync + delete: the request body is consumed first — 413 over the cap, and a stalled body is re-checked after it arrives', { skip: !POSIX }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const other = path.join(base, 'other');
  fs.mkdirSync(other);
  const configPath = path.join(base, 'cfg.json');
  const { call, open } = await startStudio({ projects: [repo, other], configPath, env });
  const id = projectId(repo);
  const otherId = projectId(fs.realpathSync(other));
  const url = (action) => `/api/projects/${id}/${action}`;
  const huge = JSON.stringify({ pad: 'x'.repeat(70 * 1024) });
  const CHUNKED = { ...MUT, 'Transfer-Encoding': 'chunked' }; // a DELETE has no body framing by default: force a real stalled body

  // Oversized bodies are refused with 413 and nothing happens.
  const bigSync = await call('POST', url('sync'), { body: huge, headers: MUT });
  assert.equal(bigSync.status, 413);
  const bigDel = await call('DELETE', `/api/projects/${id}`, { body: huge, headers: MUT });
  assert.equal(bigDel.status, 413);
  for (const bad of ['{not json', '[1]']) {
    assert.equal((await call('POST', url('sync'), { body: bad, headers: MUT })).status, 400);
    assert.equal((await call('DELETE', `/api/projects/${id}`, { body: bad, headers: MUT })).status, 400);
  }
  assert.deepEqual(registryOf(configPath).sort(), [repo, fs.realpathSync(other)].sort(), 'refused deletes changed nothing');

  // A sync whose body stalls loses to an upgrade that claimed the project meanwhile (checked AFTER the body).
  slowTools(base, env, 300);
  const stalledSync = open('POST', url('sync'), MUT);
  await sleep(60);
  const upgrading = call('POST', url('upgrade'), { body: { dryRun: true }, headers: MUT });
  await sleep(80);
  stalledSync.req.end('{}');
  const rs = await stalledSync.done;
  assert.equal(rs.status, 409);
  assert.equal(rs.json.error, 'a upgrade is already in progress for this project');

  // A delete whose body stalls is also re-checked after the body: the upgrade still holds the project → 409.
  const stalledDel = open('DELETE', `/api/projects/${id}`, CHUNKED);
  await sleep(40);
  stalledDel.req.end();
  const rd = await stalledDel.done;
  assert.equal(rd.status, 409);
  assert.match(rd.json.error, /upgrade is in progress/);
  assert.equal((await upgrading).status, 200);
  assert.ok(registryOf(configPath).includes(repo), 'the refused delete changed nothing');

  // Delete re-validates the directory after the body: a folder swapped for a symlink mid-request is refused (404)
  // and the registry entry is left for the CLI to remove.
  const stalledDel2 = open('DELETE', `/api/projects/${otherId}`, CHUNKED);
  await sleep(60);
  fs.rmdirSync(other);
  fs.symlinkSync(repo, other);
  stalledDel2.req.end('{}');
  const rd2 = await stalledDel2.done;
  assert.equal(rd2.status, 404);
  assert.equal(rd2.json.error, 'project path is no longer a valid directory');
  assert.equal(registryOf(configPath).length, 2, 'registry untouched');

  // A stalled sync for a project deleted meanwhile is refused after the body: nothing is spawned.
  const lateSync = open('POST', url('sync'), MUT);
  await sleep(60);
  assert.equal((await call('DELETE', `/api/projects/${id}`, { headers: MUT })).status, 200);
  lateSync.req.end();
  assert.equal((await lateSync.done).status, 404);
});

// Fake codex: answers `--version` (Doctor probe) and writes <base>/FAKE_REVIEW only to an explicit `-o <file>`. Disk-backed
// on purpose: the Reviewer env is a strict allowlist, so a FAKE_REVIEW env var never reaches it.
const CODEX_FAKE = `const fs = require('node:fs');
const o = args.indexOf('-o');
if (o === -1) { console.log('codex 0.0.0-fake'); process.exit(0); }
const reviewFile = require('node:path').join(__dirname, '..', 'FAKE_REVIEW');
fs.writeFileSync(args[o + 1], fs.existsSync(reviewFile) ? fs.readFileSync(reviewFile, 'utf8') : '');`;
const PLAN_APPROVE = 'VERDICT: APPROVE\nPLAN_CORE_IDEA: The plan is sound.\nPLAN_BLIND_SPOTS: None\nPLAN_SCOPE_GAPS: None\nACCEPTANCE_CRITERIA:\n- First check\n- Second check\n- Third adversarial check\n';
const PLAN_REVISE = 'VERDICT: REVISE\nPLAN_CORE_IDEA: Right idea, wrong seam.\nPLAN_BLIND_SPOTS: Dirty repo.\nPLAN_SCOPE_GAPS: Missing test.\nACCEPTANCE_CRITERIA:\n- First check\n- Second check\n- Third check\nBLOCKERS:\n1. [S1] The caller contract breaks.\n2. [S0] A write goes through a symlink.\n';

test('studio plan review: verdict and saved card are tracked separately; the summary is eligible exactly when the runner would load the rubric', { skip: !POSIX }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  env.PROJECT000_CODEX_BIN = fake(path.join(base, 'bins'), 'codex-plan', CODEX_FAKE);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const review = (body = {}, headers = MUT) => call('POST', `/api/projects/${id}/plan-review`, { body, headers });
  const state = async () => (await call('GET', `/api/projects/${id}/state`)).json;
  const briefFile = path.join(repo, '.handoff', 'builder.md');
  const cardFile = path.join(repo, '.handoff', 'plan-review.md');

  assert.equal((await review({}, {})).status, 403, 'CSRF header required');
  assert.equal((await review({ dryRun: 'yes' })).status, 400);
  for (const bad of ['-x', 'a b', 42, null]) assert.equal((await review({ modelReview: bad })).status, 400, `modelReview ${JSON.stringify(bad)}`);
  const noBrief = await review();
  assert.equal(noBrief.status, 400);
  assert.match(noBrief.json.error, /missing \.handoff\/builder\.md/);
  const s0 = await state();
  assert.deepEqual([s0.project.hasBuilderBrief, s0.project.builderBriefBranch, s0.project.builderBriefTitle, s0.planReview], [false, null, null, null]);

  // Raw bytes on purpose (CRLF + an invalid UTF-8 byte): the hash must cover the bytes, not a decoded string.
  const briefBytes = Buffer.concat([Buffer.from('---\r\nbranch: feat/plan\r\ntitle: Ship the plan\r\n---\r\n# Plan\r\nDo it.\r\n'), Buffer.from([0xff, 0x0a])]);
  fs.writeFileSync(briefFile, briefBytes);
  const hash = sha256(briefBytes);
  const s1 = await state();
  assert.deepEqual([s1.project.hasBuilderBrief, s1.project.builderBriefBranch, s1.project.builderBriefTitle], [true, 'feat/plan', 'Ship the plan']);

  // 1) REVISE, saved: the job fails (exit 1) but the card IS saved.
  fs.writeFileSync(path.join(base, 'FAKE_REVIEW'), PLAN_REVISE);
  const r1 = await review();
  assert.equal(r1.status, 202, JSON.stringify(r1.json));
  assert.deepEqual([r1.json.job.mode, r1.json.job.branch, r1.json.job.pr], ['plan-review', 'feat/plan', false]);
  assert.equal((await review()).status, 409, 'one plan review at a time');
  const j1 = await waitJob(call, id);
  assert.deepEqual([j1.status, j1.planVerdict, j1.planSaved], ['failed', 'REVISE', true], j1.logTail.join('\n'));
  const p1 = (await state()).planReview;
  assert.deepEqual([p1.verdict, p1.branch, p1.briefSha256, p1.briefHashMatches, p1.criteriaCount, p1.blockerCount, p1.rubricEligibleBase], ['REVISE', 'feat/plan', hash, true, 3, 2, false]);
  assert.deepEqual(loadMatchingAcceptanceRubric(repo, 'feat/plan', hash), [], 'runner agrees: a REVISE card yields no rubric');

  // 2) APPROVE, saved: eligible, and the runner loads exactly that rubric for the same branch + bytes.
  fs.writeFileSync(path.join(base, 'FAKE_REVIEW'), PLAN_APPROVE);
  assert.equal((await review()).status, 202);
  const j2 = await waitJob(call, id);
  assert.deepEqual([j2.status, j2.planVerdict, j2.planSaved], ['done', 'APPROVE', true], j2.logTail.join('\n'));
  const p2 = (await state()).planReview;
  assert.deepEqual([p2.verdict, p2.branch, p2.briefHashMatches, p2.criteriaCount, p2.blockerCount, p2.rubricEligibleBase], ['APPROVE', 'feat/plan', true, 3, 0, true]);
  assert.equal(p2.coreIdea, 'The plan is sound.');
  assert.deepEqual(loadMatchingAcceptanceRubric(repo, 'feat/plan', hash), ['First check', 'Second check', 'Third adversarial check']);
  assert.deepEqual(loadMatchingAcceptanceRubric(repo, 'feat/other', hash), [], 'a different branch gets no rubric — the UI compares pr.branch to the effective branch');

  // 3) The brief changes by a single byte: same card, no longer eligible — exactly like the runner.
  fs.writeFileSync(briefFile, Buffer.concat([briefBytes, Buffer.from('\n')]));
  const p3 = (await state()).planReview;
  assert.deepEqual([p3.verdict, p3.briefHashMatches, p3.rubricEligibleBase], ['APPROVE', false, false]);
  assert.deepEqual(loadMatchingAcceptanceRubric(repo, 'feat/plan', sha256(fs.readFileSync(briefFile))), []);
  fs.writeFileSync(briefFile, briefBytes);

  // 4) Hand-written cards: only the card ABOVE `## Full Codex Review` counts, metadata only above the first `## `.
  const card = (meta, body) => `# 15-Second Plan Check Card\n\n${meta}\n${body}`;
  const transcriptTrap = card(`- **Verdict:** REVISE\n- **Brief SHA-256:** ${hash}\n- **Branch:** feat/plan\n`,
    `\n## Blockers\n1. [S1] Real blocker.\n\n## Full Codex Review\n\n- **Verdict:** APPROVE\n## Acceptance Rubric (Fail-Closed)\n- echoed criterion\n`);
  fs.writeFileSync(cardFile, transcriptTrap);
  const p4 = (await state()).planReview;
  assert.deepEqual([p4.verdict, p4.criteriaCount, p4.blockerCount, p4.rubricEligibleBase], ['REVISE', 0, 1, false], 'an APPROVE echoed inside the transcript never counts');
  fs.writeFileSync(cardFile, card('- **Branch:** feat/plan\n', `\n## Notes\n- **Verdict:** APPROVE\n- **Brief SHA-256:** ${hash}\n\n## Acceptance Rubric (Fail-Closed)\n- a\n`));
  const p5 = (await state()).planReview;
  assert.deepEqual([p5.verdict, p5.briefSha256, p5.rubricEligibleBase], [null, null, false], 'metadata below the first heading is ignored');
  assert.deepEqual(loadMatchingAcceptanceRubric(repo, 'feat/plan', hash), []);
  const many = Array.from({ length: 11 }, (_, i) => `- criterion ${i + 1}`).join('\n');
  fs.writeFileSync(cardFile, card(`- **Verdict:** approve\n- **Brief SHA-256:** ${hash.toUpperCase()}\n- **Branch:** feat/plan\n`, `\n## Acceptance Rubric (Fail-Closed)\n${many}\n`));
  const p6 = (await state()).planReview;
  assert.deepEqual([p6.criteriaCount, p6.rubricEligibleBase], [8, true], 'case-insensitive verdict + hash, capped at 8 like the runner');
  assert.equal(loadMatchingAcceptanceRubric(repo, 'feat/plan', hash).length, 8);
  const outside = path.join(base, 'outside-card.md');
  fs.writeFileSync(outside, fs.readFileSync(cardFile));
  fs.rmSync(cardFile);
  fs.symlinkSync(outside, cardFile);
  assert.equal((await state()).planReview, null, 'a symlinked card is never read');
  fs.rmSync(cardFile);

  // 5) Dry run: argv carries --dry-run, nothing is reviewed or saved.
  assert.equal((await review({ dryRun: true, modelReview: 'review-model-z' })).status, 202);
  const j5 = await waitJob(call, id);
  assert.deepEqual([j5.status, j5.dryRun, j5.planVerdict, j5.planSaved], ['done', true, null, false], j5.logTail.join('\n'));
  assert.equal(fs.existsSync(cardFile), false);
});

test('studio plan review: an APPROVE that could not be saved is reported as "not saved" (verdict ≠ persistence)', { skip: !POSIX }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  env.PROJECT000_CODEX_BIN = fake(path.join(base, 'bins'), 'codex-plan', CODEX_FAKE);
  fs.writeFileSync(path.join(base, 'FAKE_REVIEW'), PLAN_APPROVE);
  const { repo, g } = makeProject(base, env);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '---\nbranch: feat/unsaved\n---\n# Plan\nDo it.\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.*\n'); // .handoff/ is no longer ignored → the CLI refuses to save
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'handoff not ignored']);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  assert.equal((await call('POST', `/api/projects/${id}/plan-review`, { body: {}, headers: MUT })).status, 202);
  const job = await waitJob(call, id);
  assert.equal(job.planVerdict, 'APPROVE', job.logTail.join('\n'));
  assert.equal(job.planSaved, false, 'approved, but the card was not written');
  assert.equal(fs.existsSync(path.join(repo, '.handoff', 'plan-review.md')), false);
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.planReview, null, 'no saved card → no rubric badge');
});

async function until(pred, label, timeoutMs = 20000) {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; ) {
    const v = await pred(); // sync or async predicates
    if (v) return v;
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${label}`);
}
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

// A `git` on PATH (plus gh / claude probes) that takes ~350 ms per call, then behaves like the real thing.
function slowTools(base, env, ms = 350) {
  const dir = path.join(base, 'slow');
  fs.mkdirSync(dir);
  fake(dir, 'git', `setTimeout(() => { const r = require('node:child_process').spawnSync(${JSON.stringify(REAL_GIT)}, args, { stdio: 'inherit' }); process.exit(r.status ?? 1); }, ${ms});`);
  env.PATH = `${dir}${path.delimiter}${env.PATH ?? ''}`;
  env.PROJECT000_GH_BIN = fake(dir, 'gh', `setTimeout(() => { if (args[0] === '--version') console.log('gh version 9.9.9-slow'); process.exit(0); }, ${ms});`);
  env.PROJECT000_CLAUDE_BIN = fake(dir, 'claude', `setTimeout(() => console.log('1.0.0 (slow)'), ${ms});`);
}

// While `pending` is in flight, GET /job must keep answering fast (median of the samples < 150 ms).
async function assertResponsiveWhile(label, pending, call, id) {
  let settled = false;
  const tracked = pending.finally(() => { settled = true; });
  const samples = [];
  await sleep(40);
  while (!settled && samples.length < 6) {
    const t = performance.now();
    const r = await call('GET', `/api/projects/${id}/job`);
    assert.equal(r.status, 200);
    samples.push(performance.now() - t);
    await sleep(15);
  }
  assert.ok(samples.length >= 3, `${label}: the slow operation was in flight long enough to sample (${samples.length})`);
  samples.sort((x, y) => x - y);
  const median = samples[Math.floor(samples.length / 2)];
  assert.ok(median < 150, `${label}: GET /job median ${median.toFixed(1)} ms while it runs (samples ${samples.map((s) => s.toFixed(0)).join(', ')})`);
  return tracked;
}

test('studio event loop: slow git, Doctor (gh/claude), Kaizen, sync, and upgrade never block a concurrent GET /job', { skip: !POSIX }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  slowTools(base, env); // after the fixture repo is built
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const timed = async (label, start) => {
    const t = performance.now();
    const r = await assertResponsiveWhile(label, start(), call, id);
    assert.ok(performance.now() - t >= 300, `${label}: really went through the slow tool`);
    return r;
  };
  const st = await timed('GET /state (git + Doctor + Kaizen)', () => call('GET', `/api/projects/${id}/state`));
  assert.equal(st.status, 200);
  assert.equal(st.json.project.branch, 'main', 'slow git still answered');
  // The slow gh probe never holds the state request: the first answer says it is still checking, a later one has it.
  const ghRow = st.json.doctor.checks.find((c) => c.id === 'gh');
  assert.deepEqual([ghRow.status, ghRow.pending, ghRow.required], ['WARN', true, false]);
  await until(async () => (await call('GET', `/api/projects/${id}/state`)).json.doctor.checks.find((c) => c.id === 'gh').status === 'PASS', 'background gh doctor check');
  assert.equal(st.json.kaizen.window, '7d');
  assert.equal(st.json.kaizen.total_runs, 2);
  const list = await timed('GET /api/projects', () => call('GET', '/api/projects'));
  assert.equal(list.json.projects[0].branch, 'main');
  const kz = await timed('GET /kaizen', () => call('GET', `/api/projects/${id}/kaizen?window=all`));
  assert.equal(kz.status, 200);
  assert.deepEqual([kz.json.ok, kz.json.kaizen.window, kz.json.kaizen.window_runs], [true, 'all', 2]);
  assert.equal(typeof kz.json.kaizen.milestone_audit.commits, 'number');
  assert.equal((await call('GET', `/api/projects/${id}/kaizen?window=90d`)).status, 400);
  assert.equal((await call('GET', `/api/projects/${id}/kaizen?window=30d`)).json.kaizen.window, '30d');
  const sync = await timed('POST /sync', () => call('POST', `/api/projects/${id}/sync`, { headers: MUT }));
  assert.equal(sync.status, 200);
  assert.equal(typeof sync.json.exitCode, 'number');
  const up = await timed('POST /upgrade', () => call('POST', `/api/projects/${id}/upgrade`, { body: { dryRun: true }, headers: MUT }));
  assert.equal(up.status, 200);
  assert.equal(up.json.dryRun, true);
});

test('studio exclusion: the busy check happens AFTER the body arrives — overlapping launch / plan-review / sync / upgrade / delete have exactly one winner', { skip: !POSIX }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const readyFile = path.join(base, 'builder.ready');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `require('node:fs').writeFileSync(${JSON.stringify(readyFile)}, String(process.pid));
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '# Wait\nNever finishes.\n');
  const configPath = path.join(base, 'cfg.json');
  const { call, open } = await startStudio({ projects: [repo], configPath, env, cancelGraceMs: 3000 });
  const id = projectId(repo);
  const url = (action) => `/api/projects/${id}/${action}`;
  const launchBody = JSON.stringify({ mode: 'single', branch: 'feat/overlap' });

  // Request A sends its headers and stalls; nothing is running yet, so a pre-body check would wave it through.
  const a = open('POST', url('launch'), MUT);
  const planA = open('POST', url('plan-review'), MUT);
  const upA = open('POST', url('upgrade'), MUT);
  await sleep(60);
  const b = await call('POST', url('launch'), { body: launchBody, headers: MUT });
  assert.equal(b.status, 202, JSON.stringify(b.json));
  a.req.end(launchBody);
  planA.req.end('{}');
  upA.req.end('{"dryRun":true}');
  const [ra, rp, ru] = await Promise.all([a.done, planA.done, upA.done]);
  assert.equal(ra.status, 409, 'the stalled launch lost: exactly one job was started');
  assert.equal(ra.json.error, 'a run is already in progress for this project');
  assert.equal(rp.status, 409);
  assert.equal(ru.status, 409);
  assert.equal(ru.json.error, 'cannot upgrade while a run is in progress for this project');
  assert.equal((await call('POST', url('sync'), { headers: MUT })).status, 409);
  assert.equal((await call('GET', url('job'))).json.job.jobId, b.json.job.jobId);

  let builderPid = null;
  try {
    for (const deadline = Date.now() + 15000; Date.now() < deadline && !fs.existsSync(readyFile); ) await sleep(50);
    builderPid = Number(fs.readFileSync(readyFile, 'utf8'));
    assert.equal((await call('POST', url('job/cancel'), { headers: MUT })).status, 200);
    const job = await waitJob(call, id);
    assert.notEqual(job.status, 'running');

    // Sync holds the project: upgrade / launch / plan-review / delete are all refused until it finishes.
    slowTools(base, env, 300);
    const syncing = call('POST', url('sync'), { headers: MUT });
    await sleep(80);
    const during = await Promise.all([
      call('POST', url('upgrade'), { body: { dryRun: true }, headers: MUT }),
      call('POST', url('launch'), { body: launchBody, headers: MUT }),
      call('POST', url('plan-review'), { body: {}, headers: MUT }),
      call('POST', url('sync'), { headers: MUT }),
      call('DELETE', `/api/projects/${id}`, { headers: MUT }),
    ]);
    assert.deepEqual(during.map((r) => r.status), [409, 409, 409, 409, 409]);
    assert.equal(during[0].json.error, 'a sync is already in progress for this project');
    assert.match(during[4].json.error, /sync is in progress/);
    assert.equal((await syncing).status, 200);
    assert.deepEqual(registryOf(configPath), [repo], 'the refused delete changed nothing');

    // A project removed while a request body is still in flight is refused after the body: nothing is spawned.
    const late = open('POST', url('launch'), MUT);
    await sleep(60);
    assert.equal((await call('DELETE', `/api/projects/${id}`, { headers: MUT })).status, 200, 'busy flag released after sync');
    late.req.end(launchBody);
    const rl = await late.done;
    assert.equal(rl.status, 404);
    assert.equal((await call('GET', url('job'))).status, 404);
  } finally {
    if (builderPid && isPidAlive(builderPid)) {
      try { process.kill(builderPid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
  }
});

test('studio cycles: invalid UTF-8 bytes are unreadable (409) and preserved byte-for-byte; Git failure fails closed', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const file = path.join(repo, '.handoff', 'cycles.json');
  // Valid JSON structure except an invalid UTF-8 byte (0xFF) inside northStar.
  const badBytes = Buffer.concat([
    Buffer.from('{"cycleTitle":"Keep","northStar":"hi ', 'utf8'),
    Buffer.from([0xff]),
    Buffer.from('","weeks":[{"id":"w1","label":"Week 1","items":[]}]}', 'utf8'),
  ]);
  fs.writeFileSync(file, badBytes);

  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const st = await call('GET', `/api/projects/${id}/state`);
  assert.equal(st.status, 200);
  assert.equal(st.json.cyclesStatus, 'unreadable');
  assert.equal(st.json.cyclesVersion, null);

  const body = { cycleTitle: 'Overwrite', northStar: 'nope', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] };
  const put = await call('PUT', `/api/projects/${id}/cycles`, { body, headers: MUT });
  assert.equal(put.status, 409);
  assert.equal(put.json.cyclesStatus, 'unreadable');
  assert.equal(Buffer.compare(fs.readFileSync(file), badBytes), 0, 'invalid UTF-8 file preserved byte-for-byte');

  // Fail-closed Git ignore check: when git is missing (ENOENT) in a repo with .git, PUT /cycles refuses to write.
  fs.rmSync(file);
  const emptyBin = path.join(base, 'empty-bin');
  fs.mkdirSync(emptyBin);
  const noGitEnv = { ...env, PATH: emptyBin };
  const s2 = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg2.json'), env: noGitEnv });
  const blocked = await s2.call('PUT', `/api/projects/${id}/cycles`, { body, headers: MUT });
  assert.equal(blocked.status, 400);
  assert.match(blocked.json.error, /could not verify Git ignore state/);
  assert.equal(fs.existsSync(file), false, 'cycles.json never written when Git check fails');
});

test('studio safety: launch reserves exclusion before slow branch check, refuses spawn during close(), and CLI removal revokes membership immediately', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '# Brief\nDo it.\n');
  const slowBin = path.join(base, 'slow-git-bin');
  fs.mkdirSync(slowBin);
  const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim() || '/usr/bin/git';
  fake(slowBin, 'git', `const { spawnSync } = require('node:child_process');
if (args.includes('check-ref-format')) {
  const cell = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(cell, 0, 0, 260);
}
const r = spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);`);
  env.PATH = `${slowBin}${path.delimiter}${env.PATH ?? ''}`;

  const configPath = path.join(base, 'cfg.json');
  const { studio, call } = await startStudio({ projects: [repo], configPath, env });
  const id = projectId(repo);

  // Overlapping POST /sync while POST /launch is awaiting slow branchNameErrorAsync must be rejected with 409.
  const launchP = call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/slow-branch', dryRun: true }, headers: MUT });
  await new Promise((r) => setTimeout(r, 70));
  const syncDuring = await call('POST', `/api/projects/${id}/sync`, { headers: MUT });
  assert.equal(syncDuring.status, 409, `expected 409 during launch branch validation, got ${syncDuring.status}: ${JSON.stringify(syncDuring.json)}`);
  assert.match(syncDuring.json.error, /launch is already in progress/);
  const launchRes = await launchP;
  assert.equal(launchRes.status, 202);
  let job = launchRes.json.job;
  for (const deadline = Date.now() + 15000; job.status === 'running' && Date.now() < deadline; ) {
    await new Promise((r) => setTimeout(r, 50));
    job = (await call('GET', `/api/projects/${id}/job`)).json.job;
  }
  assert.equal(job.status, 'done');

  // CLI removal (via shared mutateRegistry) immediately revokes Studio membership without an intervening GET /api/projects.
  mutateRegistry(configPath, () => []);
  const revoked = await call('POST', `/api/projects/${id}/plan-review`, { body: { dryRun: true }, headers: MUT });
  assert.equal(revoked.status, 404);
  assert.equal(revoked.json.error, 'unknown project id');

  // Re-register, start a slow-branch launch, and call studio.close() mid-validation: launch returns 503 and never spawns a job.
  mutateRegistry(configPath, () => [repo]);
  const launchClosingP = call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/during-close', dryRun: true }, headers: MUT });
  await new Promise((r) => setTimeout(r, 60));
  await studio.close();
  const launchClosing = await launchClosingP;
  assert.equal(launchClosing.status, 503, `expected 503 during shutdown, got ${launchClosing.status}: ${JSON.stringify(launchClosing.json)}`);
});

// ───────── v2.5 Reality Polish: the Board, Launch Engine, crew, and Kaizen follow real Git + repo state ─────────
test('studio v2.5 (real git): merged / pruned branches leave the Board; a stashed FAIL at base HEAD stays Active', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['checkout', '-q', '-b', 'feat/merged']);
  fs.writeFileSync(path.join(repo, 'merged.txt'), 'm\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'merged work']);
  g(['checkout', '-q', 'main']);
  g(['merge', '-q', '--no-ff', 'feat/merged', '-m', 'Merge pull request #1']);
  const mergedSha = g(['rev-parse', 'feat/merged']);
  // Merged by Git too, but its PASS receipt never recorded the commit it made (legacy): no merge PROOF.
  g(['checkout', '-q', '-b', 'feat/unproven']);
  fs.writeFileSync(path.join(repo, 'unproven.txt'), 'u\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'unproven work']);
  g(['checkout', '-q', 'main']);
  g(['merge', '-q', '--no-ff', 'feat/unproven', '-m', 'Merge feat/unproven']);
  g(['branch', '-q', 'feat/stashed', 'main']); // failed run whose work was stashed: tip == base HEAD, never merged work
  g(['tag', 'feat/stashed']); // a tag sharing a branch name must never turn it into `heads/feat/stashed`
  const runs = [
    { timestamp: hoursAgo(9), branch: 'feat/pruned', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Pruned failure', issue: 'reviewer FAIL: RAW_PRUNED trace' },
    { timestamp: hoursAgo(8), branch: 'feat/local-pass', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Local pass then deleted', pr_url: null },
    { timestamp: hoursAgo(7), branch: 'feat/merged', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Merged feature', pr_url: 'https://github.com/example/repo/pull/1', commit_sha: mergedSha },
    { timestamp: hoursAgo(7), branch: 'feat/unproven', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Unproven merge', pr_url: 'https://github.com/example/repo/pull/5' },
    { timestamp: hoursAgo(6), branch: 'feat/stashed', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Stashed failure', issue: 'reviewer FAIL: RAW_STASHED trace' },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);

  // The state API carries the exact Git facts the Board uses; existing project fields are unchanged.
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.project.branch, 'main');
  assert.equal(st.git.branch, 'main');
  assert.equal(st.git.baseBranch, 'main');
  assert.deepEqual([...st.git.localBranches].sort(), ['feat/merged', 'feat/stashed', 'feat/unproven', 'main']);
  assert.deepEqual([...st.git.mergedBranches].sort(), ['feat/merged', 'feat/stashed', 'feat/unproven']);
  assert.deepEqual(st.git.atBaseBranches, ['feat/stashed']);
  for (const k of ['id', 'name', 'path', 'branch', 'headSha', 'dirtyCount', 'runCount', 'hasBuilderBrief']) assert.ok(k in st.project, k);
  const merged = st.historyRuns.find((r) => r.branch === 'feat/merged');
  const unproven = st.historyRuns.find((r) => r.branch === 'feat/unproven');
  assert.deepEqual([merged.board.closedReason, merged.board.verifiedMerge], ['merged', true], 'its own commit is on main: proof');
  assert.deepEqual([unproven.board.closedReason, unproven.board.verifiedMerge], ['merged', false], 'PASS + PR link + merged branch without commit proof is not a verified merge');
  assert.equal(st.reviews.weekly[0].verifiedMerges, 1);
  assert.equal(st.reviews.weekly[0].uniqueBranchesPassed, 3);

  assert.deepEqual(st.activeRuns.map((r) => [r.branch, r.board.status]), [['feat/stashed', 'needs_eye']]);
  assert.deepEqual(st.historyRuns.map((r) => r.branch).sort(), ['feat/local-pass', 'feat/merged', 'feat/pruned', 'feat/unproven']);
  assert.equal(st.historyRuns.find((r) => r.branch === 'feat/pruned').board.resolved, true);
  assert.equal(st.historyRuns.find((r) => r.branch === 'feat/local-pass').board.verifiedMerge, false, 'absence alone never claims a merge');

  // Once the stashed branch is resolved (deleted), the Board is genuinely clear.
  g(['tag', '-d', 'feat/stashed']);
  g(['branch', '-q', '-D', 'feat/stashed']);
  const clear = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.deepEqual([clear.activeRuns.length, clear.boardSummary.needsEyeCount], [0, 0]);
});

test('studio v2.5 (real git): a closed prior brief is reported closed; a fresh unrun brief keeps its real REVISE blockers; an edited brief no longer matches its review', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const briefFile = path.join(repo, '.handoff', 'builder.md');
  const writeCard = (branch, hash) => fs.writeFileSync(path.join(repo, '.handoff', 'plan-review.md'),
    `# 15-Second Plan Check Card\n\n- **Verdict:** REVISE\n- **Branch:** ${branch}\n- **Brief SHA-256:** ${hash}\n\n## Blockers\n1. Missing seam check\n2. Missing guard\n`);
  // feat/alpha already ran THIS exact brief (receipt carries its SHA-256) and its branch is gone locally → closed prior brief.
  fs.writeFileSync(briefFile, '---\nbranch: feat/alpha\nmodel_build: fable\n---\n# Alpha Brief\nDo it.\n');
  writeCard('feat/alpha', sha(briefFile));
  const logFile = path.join(repo, '.handoff', 'runs.jsonl');
  const logBefore = fs.readFileSync(logFile, 'utf8');
  // [S1-01] First: the only receipt on feat/alpha (RUNS[0]) ran a DIFFERENT brief file → a re-used branch name is never closed.
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.project.briefClosedReason, null, 'branch-name reuse is not closure evidence');
  fs.writeFileSync(logFile, `${logBefore}${JSON.stringify({ ...RUNS[0], timestamp: new Date().toISOString(), brief: 'builder.md', brief_sha256: sha(briefFile) })}\n`);
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.project.briefClosedReason, 'closed_local');
  // Crew: brief frontmatter beats env for the Builder; the Reviewer follows env (studioEnv sets both).
  assert.deepEqual(st.crew, { builderSlug: 'fable', builderLabel: 'Claude Fable 5.2', builderSource: 'brief', reviewerSlug: 'review-model-y', reviewerLabel: 'review-model-y', reviewerSource: 'env' });
  assert.deepEqual(st.doctor.env, { model_build: 'build-model-x', model_review: 'review-model-y' }, 'doctor env is untouched');

  // A fresh, never-run brief (its branch does not exist yet) is NEVER treated as closed: its real blockers stay visible.
  fs.writeFileSync(briefFile, '---\nbranch: feat/fresh-idea\nmodel_build: auto\n---\n# Fresh Brief\nDo it.\n');
  writeCard('feat/fresh-idea', sha(briefFile));
  const fresh = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(fresh.project.briefClosedReason, null);
  assert.deepEqual([fresh.planReview.verdict, fresh.planReview.blockerCount, fresh.planReview.briefHashMatches], ['REVISE', 2, true]);
  assert.equal(fresh.crew.builderLabel, 'Claude (auto)', 'a Builder `auto` is never labelled Codex');

  // Edited after its review: the old verdict (even REVISE) no longer applies.
  fs.appendFileSync(briefFile, '\nOne more line.\n');
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.planReview.briefHashMatches, false);
  assert.equal(g(['status', '--porcelain']), '', 'nothing above dirtied Git');
});

test('studio v2.5 gitInfoAsync (real git + one simulated failure): an unreadable base tip leaves merged/at-base unknown, so a stashed FAIL stays Active', async () => {
  const { gitInfoAsync, branchClosedReason } = await import('../lib/studio.mjs');
  const { gitAsync } = await import('../lib/runner.mjs');
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['branch', '-q', 'feat/stashed', 'main']);
  const root = fs.realpathSync(repo);
  const real = await gitInfoAsync(root, env);
  assert.deepEqual(real.atBaseBranches, ['feat/stashed']);
  const failTip = (cwd, args, opts) => (args[0] === 'rev-parse' && args.includes('--verify')
    ? Promise.resolve({ status: 128, stdout: '', stderr: 'fatal: simulated' })
    : gitAsync(cwd, args, opts));
  const info = await gitInfoAsync(root, env, failTip);
  assert.deepEqual(info.localBranches.sort(), ['feat/stashed', 'main']);
  assert.equal(info.baseHeadSha, null);
  assert.equal(info.mergedBranches, null, 'merged list withheld without the base tip to compare against');
  assert.equal(info.atBaseBranches, null);
  const failed = { branch: 'feat/stashed', verdict: 'NEEDS_HUMAN' };
  assert.equal(branchClosedReason(failed, info), null, 'unknown comparison: stays Active');
  // Even if a caller had a merged list but no at-base list, the server helper fails open.
  assert.equal(branchClosedReason(failed, { ...info, mergedBranches: ['feat/stashed'], atBaseBranches: null }), null);
  assert.equal(branchClosedReason(failed, real), null, 'real comparison: at base HEAD + non-PASS is unresolved');
});

test('studio v2.5 (real git): a checked-out merged feature branch that shares its name with a tag is the current branch — never closed', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['checkout', '-q', '-b', 'feat/example']);
  fs.writeFileSync(path.join(repo, 'ex.txt'), 'x\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'example work']);
  g(['checkout', '-q', 'main']);
  g(['merge', '-q', '--no-ff', 'feat/example', '-m', 'Merge feat/example']);
  g(['tag', 'feat/example']); // `symbolic-ref --short` would now print heads/feat/example
  g(['checkout', '-q', 'feat/example']);
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), `${JSON.stringify({ timestamp: hoursAgo(1), branch: 'feat/example', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Example failure' })}\n`);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state`)).json;
  assert.equal(st.git.branch, 'feat/example', 'exact branch name, never heads/feat/example');
  assert.ok(st.git.mergedBranches.includes('feat/example'));
  assert.deepEqual(st.activeRuns.map((r) => r.branch), ['feat/example'], 'the checked-out branch stays Active even though it is merged');
});

test('studio v2.5 (real git): Sync keeps an unresolved stashed branch at base HEAD, and the refreshed Board still shows it Active', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['checkout', '-q', '-b', 'feat/done']);
  fs.writeFileSync(path.join(repo, 'done.txt'), 'd\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'done work']);
  g(['checkout', '-q', 'main']);
  g(['merge', '-q', '--no-ff', 'feat/done', '-m', 'Merge feat/done']);
  g(['branch', '-q', 'feat/stashed', 'main']); // `queue --on-fail stash` left the tip at base HEAD
  const runs = [
    { timestamp: hoursAgo(3), branch: 'feat/done', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Done feature', pr_url: 'https://github.com/example/repo/pull/2' },
    { timestamp: hoursAgo(2), branch: 'feat/stashed', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Stashed failure', issue: 'reviewer FAIL: RAW_TRACE (work stashed)' },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '---\nbranch: feat/stashed\n---\n# Stashed Brief\nDo it.\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const sync = await call('POST', `/api/projects/${id}/sync`, { headers: MUT });
  assert.equal(sync.status, 200);
  assert.equal(sync.json.exitCode, 0, JSON.stringify(sync.json));
  const branches = g(['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/']).split('\n').sort();
  assert.deepEqual(branches, ['feat/stashed', 'main'], 'merged feat/done pruned; unresolved feat/stashed kept');
  assert.ok(fs.existsSync(path.join(repo, '.handoff', 'builder.md')), 'the unresolved brief is not archived');
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.project.briefClosedReason, null);
  assert.deepEqual(st.activeRuns.map((r) => r.title), ['Stashed failure']);
  assert.equal(g(['status', '--porcelain']), '');
});

test('studio v2.5 crewModels: brief > env > default precedence, separate Builder / Reviewer labels', async () => {
  const { crewModels, formatBuilderModel, formatReviewerModel } = await import('../lib/studio.mjs');
  assert.deepEqual(crewModels({}, {}), { builderSlug: 'opus', builderLabel: 'Claude Opus 5.5', builderSource: 'default', reviewerSlug: 'gpt-6.3-astra', reviewerLabel: 'GPT-6.3 Astra (High)', reviewerSource: 'default' });
  const env = { PROJECT000_MODEL_BUILD: 'sonnet', PROJECT000_MODEL_REVIEW: 'gpt-6.2-astra' };
  assert.deepEqual(crewModels({}, env), { builderSlug: 'sonnet', builderLabel: 'Claude Sonnet', builderSource: 'env', reviewerSlug: 'gpt-6.2-astra', reviewerLabel: 'GPT-6.2 Astra', reviewerSource: 'env' });
  assert.deepEqual(crewModels({ modelBuild: 'opus' }, env).builderSource, 'brief');
  const auto = crewModels({ modelBuild: 'auto', modelReview: 'AUTO' }, env);
  assert.deepEqual([auto.builderLabel, auto.builderSource, auto.reviewerLabel, auto.reviewerSource], ['Claude (auto)', 'auto', 'Codex (auto)', 'auto']);
  assert.equal(formatBuilderModel(null), 'Claude (auto)');
  assert.equal(formatReviewerModel(null), 'Codex (auto)');
  assert.equal(formatBuilderModel('claude-opus-5-6'), 'Claude Opus 5.6');
  assert.equal(formatBuilderModel('claude-sonnet-5-6'), 'Claude Sonnet 5.6');
  assert.equal(formatBuilderModel('claude-opus-5-5-20261101'), 'Claude Opus 5.5');
  assert.equal(formatBuilderModel('constructor'), 'constructor');
  assert.equal(formatBuilderModel('custom-x'), 'custom-x');
});

// ───────── v2.5 Multi-Cycle Manager (4-week cycles) + Weekly | Monthly reviews ─────────

const v1File = (weeks) => ({
  cycleTitle: `Legacy ${weeks}-week`,
  northStar: 'Keep every outcome',
  weeks: Array.from({ length: weeks }, (_, w) => ({ id: `w${w + 1}`, label: `Week ${w + 1}`, items: [{ id: `i${w}`, title: `Outcome ${w + 1}`, done: w % 2 === 0 }] })),
});
const v2History = () => ({
  schemaVersion: 2,
  activeCycleId: 'c-2',
  cycles: [
    { id: 'c-1', cycleTitle: 'Cycle 1', northStar: 'Old star', status: 'archived', startedAt: '2026-10-18', endedAt: '2026-11-14', reflection: 'Old lessons learned', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'a', title: 'Archived win', done: true }] }] },
    { id: 'c-2', cycleTitle: 'Cycle 2', northStar: 'Now star', status: 'active', startedAt: '2026-11-15', endedAt: null, reflection: 'Current notes', weeks: [{ id: 'w1', label: 'Week 1', items: [] }, { id: 'w2', label: 'Week 2', items: [] }] },
    { id: 'c-3', cycleTitle: 'Side cycle', northStar: '', status: 'archived', startedAt: null, endedAt: null, reflection: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] },
  ],
});

test('v2.5 cycles: legacy 1-, 3-, and 6-week v1 files load as ok without touching disk bytes or their sha256 version, and keep every outcome after editing', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');
  for (const n of [1, 3, 6]) {
    const legacy = v1File(n);
    const raw = `${JSON.stringify(legacy, null, 2)}\n`;
    fs.writeFileSync(file, raw);
    const mtime = fs.statSync(file).mtimeMs;
    const direct = readCyclesWithVersion(repo);
    assert.deepEqual([direct.status, direct.version], ['ok', sha256(Buffer.from(raw))], `${n} weeks`);
    assert.equal(isLegacyV1Cycles(legacy), true);
    const st = (await call('GET', `/api/projects/${id}/state`)).json;
    assert.deepEqual([st.cyclesStatus, st.cyclesVersion], ['ok', sha256(Buffer.from(raw))]);
    assert.equal(fs.readFileSync(file, 'utf8'), raw, `${n} weeks: reading never rewrites the file`);
    assert.equal(fs.statSync(file).mtimeMs, mtime);
    assert.deepEqual(st.cycles, { schemaVersion: 2, activeCycleId: 'c-1', cycles: [{ id: 'c-1', cycleTitle: legacy.cycleTitle, northStar: legacy.northStar, status: 'active', startedAt: null, endedAt: null, weeks: legacy.weeks }] });
    // Edit as the new UI does (v2 document + version): every existing outcome survives, even with 6 weeks.
    const edited = structuredClone(st.cycles);
    edited.cycles[0].weeks[0].items.push({ id: 'new', title: 'New outcome', done: false });
    edited.cycles[0].reflection = 'Migrated cleanly';
    const put = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...edited, expectedVersion: st.cyclesVersion }, headers: MUT });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    const again = (await call('GET', `/api/projects/${id}/state`)).json.cycles;
    assert.equal(again.cycles[0].weeks.length, n);
    const want = [legacy.weeks[0].items[0].title, 'New outcome', ...legacy.weeks.slice(1).flatMap((w) => w.items.map((i) => i.title))];
    assert.deepEqual(again.cycles[0].weeks.flatMap((w) => w.items.map((i) => i.title)), want, 'every legacy outcome kept, plus the new one');
    assert.equal(again.cycles[0].reflection, 'Migrated cleanly');
  }
  assert.equal(g(['status', '--porcelain']), '');
});

test('v2.5 cycles [S0]: a legacy v1 PUT (with AND without expectedVersion) edits only the active cycle and never erases archived cycles or reflections', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');
  const history = v2History();
  fs.writeFileSync(file, `${JSON.stringify(history, null, 2)}\n`);
  const legacyBody = (title) => ({ cycleTitle: title, northStar: 'Legacy star', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'l', title: 'From an old client', done: false }] }] });
  const expectAfter = (title) => {
    const want = v2History();
    want.cycles[1] = { ...want.cycles[1], cycleTitle: title, northStar: 'Legacy star', weeks: legacyBody(title).weeks };
    return want;
  };

  const noVersion = await call('PUT', `/api/projects/${id}/cycles`, { body: legacyBody('Old client, no version'), headers: MUT });
  assert.equal(noVersion.status, 200, JSON.stringify(noVersion.json));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), expectAfter('Old client, no version'), 'archived cycles, ids, dates and reflections all kept');
  assert.deepEqual(noVersion.json.cycles, expectAfter('Old client, no version'));

  const v = (await call('GET', `/api/projects/${id}/state`)).json.cyclesVersion;
  const withVersion = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...legacyBody('Old client, versioned'), expectedVersion: v }, headers: MUT });
  assert.equal(withVersion.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), expectAfter('Old client, versioned'));
  // A stale legacy save is still a 409 and writes nothing.
  const before = fs.readFileSync(file, 'utf8');
  assert.equal((await call('PUT', `/api/projects/${id}/cycles`, { body: { ...legacyBody('Stale'), expectedVersion: v }, headers: MUT })).status, 409);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  // The active cycle pointer is what a legacy body edits — never an archived one.
  const disk = JSON.parse(before);
  assert.equal(disk.cycles[0].cycleTitle, 'Cycle 1');
  assert.equal(disk.cycles[0].reflection, 'Old lessons learned');
  assert.equal(disk.cycles[1].reflection, 'Current notes');
  assert.equal(disk.cycles[1].startedAt, '2026-11-15');
  // The active cycle was archived (no new cycle started): a legacy body must be refused, never overwrite its history —
  // both with and without expectedVersion.
  const archivedAll = v2History();
  archivedAll.cycles[1] = { ...archivedAll.cycles[1], status: 'archived', endedAt: '2026-12-13', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'kept', title: 'Shipped and done', done: true }] }] };
  assert.ok(validateCycles(archivedAll));
  const archivedRaw = `${JSON.stringify(archivedAll, null, 2)}\n`;
  fs.writeFileSync(file, archivedRaw);
  const refusedNoVersion = await call('PUT', `/api/projects/${id}/cycles`, { body: legacyBody('Old client over archive'), headers: MUT });
  assert.equal(refusedNoVersion.status, 409, JSON.stringify(refusedNoVersion.json));
  assert.deepEqual(refusedNoVersion.json.cycles, archivedAll);
  assert.equal(fs.readFileSync(file, 'utf8'), archivedRaw, 'archived outcomes untouched (no expectedVersion)');
  const av = (await call('GET', `/api/projects/${id}/state`)).json.cyclesVersion;
  const refusedVersioned = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...legacyBody('Old client over archive'), expectedVersion: av }, headers: MUT });
  assert.equal(refusedVersioned.status, 409);
  assert.equal(fs.readFileSync(file, 'utf8'), archivedRaw, 'archived outcomes untouched (with expectedVersion)');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).cycles[1].weeks[0].items[0].title, 'Shipped and done');
});

test('v2.5 cycles [S1]: a valid multi-cycle PUT over 64 KB saves and reloads intact; over 280 KiB is 413; other routes keep the 64 KB cap', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');
  const title = 't'.repeat(100);
  const doc = {
    schemaVersion: 2,
    activeCycleId: 'c-6',
    cycles: Array.from({ length: 6 }, (_, c) => ({
      id: `c-${c + 1}`, cycleTitle: `Cycle ${c + 1}`, northStar: 'Big history', status: c === 5 ? 'active' : 'archived',
      startedAt: '2026-01-01', endedAt: c === 5 ? null : '2026-01-28', reflection: 'r'.repeat(400),
      weeks: Array.from({ length: 4 }, (_, w) => ({ id: `w${w + 1}`, label: `Week ${w + 1}`, items: Array.from({ length: 30 }, (_, i) => ({ id: `${c}-${w}-${i}`, title, done: i % 2 === 0 })) })),
    })),
  };
  const compact = Buffer.byteLength(JSON.stringify(doc));
  const pretty = Buffer.byteLength(`${JSON.stringify(doc, null, 2)}\n`);
  assert.ok(compact > 80 * 1024 && compact < 200 * 1024, `compact body ${compact} is between 80 KB and MAX_CYCLES_BODY`);
  assert.ok(pretty <= 256 * 1024, `pretty file ${pretty} fits MAX_CYCLES_FILE`);
  const ok = await call('PUT', `/api/projects/${id}/cycles`, { body: doc, headers: MUT });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(fs.statSync(file).size, pretty);
  assert.deepEqual((await call('GET', `/api/projects/${id}/state`)).json.cycles, doc, 'reloaded intact');

  // Compact-fallback regression: a schema-valid 18-cycle document whose compact JSON fits MAX_CYCLES_BODY (< 200 KB)
  // but whose pretty-printed form exceeds MAX_CYCLES_FILE (> 256 KB) falls back to compact serialization on disk.
  const dense = {
    schemaVersion: 2,
    activeCycleId: 'c-18',
    cycles: Array.from({ length: 18 }, (_, c) => ({
      id: `c-${c + 1}`, cycleTitle: `Cycle ${c + 1}`, northStar: 'Dense multi-cycle history', status: c === 17 ? 'active' : 'archived',
      startedAt: '2026-01-01', endedAt: c === 17 ? null : '2026-01-28', reflection: 'r'.repeat(60),
      weeks: Array.from({ length: 4 }, (_, w) => ({ id: `w${w + 1}`, label: `Week ${w + 1}`, items: Array.from({ length: 28 }, (_, i) => ({ id: `i${i}`, title: 'k'.repeat(24), done: i % 2 === 0 })) })),
    })),
  };
  const denseCompact = Buffer.byteLength(`${JSON.stringify(dense)}\n`);
  const densePretty = Buffer.byteLength(`${JSON.stringify(dense, null, 2)}\n`);
  assert.ok(denseCompact < 256 * 1024, `compact dense body ${denseCompact} fits MAX_CYCLES_FILE`);
  assert.ok(densePretty > 256 * 1024, `pretty dense body ${densePretty} exceeds MAX_CYCLES_FILE`);
  const v1 = (await call('GET', `/api/projects/${id}/state`)).json.cyclesVersion;
  const denseRes = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...dense, expectedVersion: v1 }, headers: MUT });
  assert.equal(denseRes.status, 200, JSON.stringify(denseRes.json));
  assert.equal(fs.statSync(file).size, denseCompact, 'saved compact within the 256 KB disk cap');
  assert.ok(fs.statSync(file).size <= 256 * 1024);
  assert.deepEqual((await call('GET', `/api/projects/${id}/state`)).json.cycles, dense, 'dense 18-cycle history reloads intact');
  const savedBytes = fs.readFileSync(file);

  // The cycles route accepts up to 280 KiB (strictly above the 256 KiB file cap); one byte more is a 413.
  const tooBig = await call('PUT', `/api/projects/${id}/cycles`, { body: JSON.stringify({ ...doc, pad: 'y'.repeat(281 * 1024) }), headers: MUT });
  assert.equal(tooBig.status, 413);
  assert.match(tooBig.json.error, /exceeds 286720 bytes/);
  assert.deepEqual(fs.readFileSync(file), savedBytes, 'a 413 writes nothing');
  const underBody = JSON.stringify({ ...doc, pad: 'y'.repeat(270 * 1024 - Buffer.byteLength(JSON.stringify(doc))) });
  assert.ok(Buffer.byteLength(underBody) > 262144 && Buffer.byteLength(underBody) < 280 * 1024);
  const under = await call('PUT', `/api/projects/${id}/cycles`, { body: underBody, headers: MUT });
  assert.notEqual(under.status, 413, 'a ~270 KiB request fits the 280 KiB cycles cap');
  assert.equal(under.status, 409, 'and is then refused for lacking expectedVersion');
  assert.deepEqual(fs.readFileSync(file), savedBytes);
  // Every other route keeps MAX_BODY = 64 KB.
  const other = await call('POST', '/api/projects', { body: JSON.stringify({ path: 'x'.repeat(70 * 1024) }), headers: MUT });
  assert.equal(other.status, 413);
  assert.match(other.json.error, /exceeds 65536 bytes/);
  assert.equal((await call('POST', `/api/projects/${id}/sync`, { body: JSON.stringify({ pad: 'x'.repeat(70 * 1024) }), headers: MUT })).status, 413);
  assert.equal(g(['status', '--porcelain']), '');
});

test('[S0-02] cycles: an unversioned or stale v2 PUT, or one that drops a cycle, leaves a 2-cycle history byte-for-byte unchanged; allowDelete removes on purpose', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'cycles.json');
  const two = v2History();
  two.cycles = two.cycles.slice(0, 2);
  const raw = `${JSON.stringify(two, null, 2)}\n`;
  fs.writeFileSync(file, raw);
  // An older / incomplete client resubmits only ONE cycle.
  const one = { schemaVersion: 2, activeCycleId: 'c-2', cycles: [two.cycles[1]] };

  const unversioned = await call('PUT', `/api/projects/${id}/cycles`, { body: one, headers: MUT });
  assert.equal(unversioned.status, 409);
  assert.match(unversioned.json.error, /expectedVersion is required when updating existing cycle history/);
  assert.deepEqual(unversioned.json.cycles, two, 'the reply carries the live history for reload');
  assert.equal(fs.readFileSync(file, 'utf8'), raw, 'unversioned: byte-for-byte unchanged');

  const stale = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...one, expectedVersion: 'f'.repeat(64) }, headers: MUT });
  assert.equal(stale.status, 409);
  assert.equal(fs.readFileSync(file, 'utf8'), raw, 'stale: byte-for-byte unchanged');

  const v = (await call('GET', `/api/projects/${id}/state`)).json.cyclesVersion;
  const dropping = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...one, expectedVersion: v }, headers: MUT });
  assert.equal(dropping.status, 409, 'a current version alone never authorizes erasing a cycle');
  assert.match(dropping.json.error, /refusing to remove existing cycle\(s\) c-1 — send allowDelete: true/);
  assert.equal(fs.readFileSync(file, 'utf8'), raw, 'dropping: byte-for-byte unchanged');
  assert.equal((await call('PUT', `/api/projects/${id}/cycles`, { body: { ...one, expectedVersion: v, allowDelete: 'yes' }, headers: MUT })).status, 400);

  // Ordinary saves can still add, edit, and archive.
  const added = structuredClone(two);
  added.cycles[1].status = 'archived';
  added.cycles.push({ id: 'c-3', cycleTitle: 'Cycle 3', northStar: '', status: 'active', startedAt: '2026-12-13', endedAt: null, reflection: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] });
  added.activeCycleId = 'c-3';
  const ok = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...added, expectedVersion: v }, headers: MUT });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).cycles.map((c) => c.id), ['c-1', 'c-2', 'c-3']);

  // Explicit, intentional removal.
  const v2 = ok.json.cyclesVersion;
  const removed = await call('PUT', `/api/projects/${id}/cycles`, { body: { ...added, cycles: added.cycles.slice(1), expectedVersion: v2, allowDelete: true }, headers: MUT });
  assert.equal(removed.status, 200, JSON.stringify(removed.json));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).cycles.map((c) => c.id), ['c-2', 'c-3']);
  assert.equal(g(['status', '--porcelain']), '');
});

test('[S0-02] validateCycles enforces a single active cycle that activeCycleId must name', () => {
  const good = v2History();
  assert.ok(validateCycles(good));
  const twoActive = structuredClone(good);
  twoActive.cycles[0].status = 'active';
  assert.equal(validateCycles(twoActive), null, 'two active cycles');
  const dangling = { ...structuredClone(good), activeCycleId: 'c-1' }; // c-1 archived while c-2 is active
  assert.equal(validateCycles(dangling), null, 'pointer at an archived cycle while another is active');
  const noneActive = structuredClone(good);
  noneActive.cycles[1].status = 'archived';
  assert.ok(validateCycles(noneActive), 'every cycle archived: the pointer may rest on the last one');
});

// Schema-valid 24-cycle document whose compact JSON is EXACTLY `target` bytes (reflections pad the remainder).
// omitFrom: cycles at index >= omitFrom have NO `reflection` field at all (it is optional).
function exactCompactCycles(target, { omitFrom = 24 } = {}) {
  for (let t = 160; t >= 1; t--) {
    const doc = {
      schemaVersion: 2,
      activeCycleId: 'c-24',
      cycles: Array.from({ length: 24 }, (_, c) => ({
        id: `c-${c + 1}`, cycleTitle: `Cycle ${c + 1}`, northStar: 'n', status: c === 23 ? 'active' : 'archived',
        startedAt: '2026-01-01', endedAt: c === 23 ? null : '2026-01-28', ...(c < omitFrom ? { reflection: '' } : {}),
        weeks: Array.from({ length: 4 }, (_, w) => ({ id: `w${w + 1}`, label: `Week ${w + 1}`, items: Array.from({ length: 30 }, (_, i) => ({ id: `i${i}`, title: 'k'.repeat(t), done: false })) })),
      })),
    };
    let gap = target - Buffer.byteLength(JSON.stringify(doc));
    if (gap < 0 || gap > omitFrom * 500) continue;
    for (const c of doc.cycles.slice(0, omitFrom)) {
      const n = Math.min(500, gap);
      c.reflection = 'r'.repeat(n);
      gap -= n;
    }
    return doc;
  }
  throw new Error('no fit');
}

test('[S1-04] an exact 262,144-byte compact cycles.json loads, edits, saves back at ≤ 262,144 bytes, and reloads intact', async () => {
  const doc = exactCompactCycles(MAX_CYCLES_FILE);
  assert.equal(Buffer.byteLength(JSON.stringify(doc)), 262144);
  assert.ok(validateCycles(doc));
  assert.equal(serializeCycles(doc), JSON.stringify(doc), 'compact + "\\n" would be 262,145 bytes → the newline is omitted');
  const over = exactCompactCycles(MAX_CYCLES_FILE + 1);
  assert.throws(() => serializeCycles(over), /cycles\.json would exceed 262144 bytes/);

  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const file = path.join(repo, '.handoff', 'cycles.json');
  fs.writeFileSync(file, JSON.stringify(doc));
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.cyclesStatus, 'ok');
  assert.deepEqual(st.cycles, doc);
  const edited = structuredClone(st.cycles);
  edited.cycles[0].reflection = `s${edited.cycles[0].reflection.slice(1)}`; // same size edit
  edited.cycles[23].weeks[0].items[0].title = `x${edited.cycles[23].weeks[0].items[0].title.slice(1)}`;
  const body = JSON.stringify({ ...edited, expectedVersion: st.cyclesVersion });
  assert.ok(Buffer.byteLength(body) > 262144 && Buffer.byteLength(body) <= 280 * 1024, 'the save request itself exceeds the file cap but fits the 280 KiB route cap');
  const put = await call('PUT', `/api/projects/${id}/cycles`, { body, headers: MUT });
  assert.equal(put.status, 200, JSON.stringify(put.json)?.slice(0, 300));
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.length, 262144, 'saved at exactly the boundary');
  assert.notEqual(bytes[bytes.length - 1], 0x0a, 'no trailing newline at the boundary');
  const again = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(again.cyclesStatus, 'ok');
  assert.deepEqual(again.cycles, edited, 'reloads intact');
  assert.equal(g(['status', '--porcelain']), '');
});

test('[S1-04] a valid exact-262,144-byte document that OMITS optional reflections loads and saves back without growing', async () => {
  const doc = exactCompactCycles(MAX_CYCLES_FILE, { omitFrom: 12 });
  assert.equal(Buffer.byteLength(JSON.stringify(doc)), 262144);
  assert.equal('reflection' in doc.cycles[20], false);
  const norm = validateCycles(doc);
  assert.deepEqual(norm, doc, 'normalization inserts nothing');
  assert.equal(serializeCycles(norm), JSON.stringify(doc));

  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const file = path.join(repo, '.handoff', 'cycles.json');
  fs.writeFileSync(file, JSON.stringify(doc));
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.cyclesStatus, 'ok');
  const put = await call('PUT', `/api/projects/${id}/cycles`, { body: JSON.stringify({ ...st.cycles, expectedVersion: st.cyclesVersion }), headers: MUT });
  assert.equal(put.status, 200, JSON.stringify(put.json)?.slice(0, 300));
  assert.equal(fs.readFileSync(file).length, 262144);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), doc);
});

test('v2.5 cycles: new repo default is one active 4-week cycle with a backtick-free North Star and Week 1 task', () => {
  const base = tmp();
  const { repo } = makeProject(base, studioEnv(base));
  fs.writeFileSync(path.join(repo, 'TASKS.md'), '# Tasks\n\n## Ship `lib/studio.mjs` **cycles**\n- todo\n');
  fs.writeFileSync(path.join(repo, 'STATUS.md'), '# A\n\n## 2-Sentence Coffee Brief\nWe ship `v2.5` with **calm** cycles.\n');
  const { cycles, status, version } = readCyclesWithVersion(repo);
  assert.deepEqual([status, version], ['missing', 'missing']);
  assert.equal(fs.existsSync(path.join(repo, '.handoff', 'cycles.json')), false, 'never written on read');
  const c = cycles.cycles[0];
  assert.deepEqual([cycles.schemaVersion, cycles.activeCycleId, c.id, c.cycleTitle, c.status, c.endedAt, c.reflection], [2, 'c-1', 'c-1', 'Cycle 1', 'active', null, '']);
  assert.equal(c.startedAt, localToday());
  assert.deepEqual(c.weeks.map((w) => [w.id, w.label]), [['w1', 'Week 1'], ['w2', 'Week 2'], ['w3', 'Week 3'], ['w4', 'Week 4']]);
  assert.deepEqual(c.weeks[0].items, [{ id: 't-1', title: 'Ship lib/studio.mjs cycles', done: false }]);
  assert.equal(c.northStar, 'We ship v2.5 with calm cycles.');
  assert.deepEqual(validateCycles(cycles), cycles, 'the default is itself a valid v2 document');
});

test('v2.5 cycles: validation rejects invalid v2 documents (and the server answers 400)', async () => {
  const good = v2History();
  assert.deepEqual(validateCycles(good), good);
  const noReflection = validateCycles({ ...good, cycles: [{ ...good.cycles[0], reflection: undefined }], activeCycleId: 'c-1' }).cycles[0];
  assert.equal('reflection' in noReflection, false, 'an omitted optional reflection stays omitted (never inserted)');
  const cyc = (over) => ({ ...good, cycles: [{ ...good.cycles[1], ...over }], activeCycleId: 'c-2' });
  const bad = {
    'cycles: []': { ...good, cycles: [] },
    'cycles > 24': { ...good, cycles: Array.from({ length: 25 }, (_, i) => ({ ...good.cycles[1], id: `c-${i}` })), activeCycleId: 'c-1' },
    'duplicate ids': { ...good, cycles: [good.cycles[1], good.cycles[1]] },
    'dangling activeCycleId': { ...good, activeCycleId: 'c-99' },
    'missing activeCycleId': { ...good, activeCycleId: undefined },
    'invalid status': cyc({ status: 'paused' }),
    'northStar > 300': cyc({ northStar: 'x'.repeat(301) }),
    'reflection > 500': cyc({ reflection: 'x'.repeat(501) }),
    'weeks: []': cyc({ weeks: [] }),
    'weeks > 6': cyc({ weeks: Array.from({ length: 7 }, (_, i) => ({ id: `w${i}`, label: `W${i}`, items: [] })) }),
    'bad startedAt': cyc({ startedAt: '2026-13-40' }),
    'bad endedAt': cyc({ endedAt: 'yesterday' }),
    'missing startedAt': (() => { const d = cyc({}); delete d.cycles[0].startedAt; return d; })(),
    'missing endedAt': (() => { const d = cyc({}); delete d.cycles[0].endedAt; return d; })(),
    'empty cycle id': cyc({ id: ' ' }),
    'wrong schemaVersion': { ...good, schemaVersion: 3 },
    'cycleTitle too long': cyc({ cycleTitle: 'x'.repeat(121) }),
  };
  for (const [label, b] of Object.entries(bad)) assert.equal(validateCycles(b), null, label);
  assert.equal(isLegacyV1Cycles(good), false);
  assert.equal(isLegacyV1Cycles({ cycleTitle: 'C', northStar: '', weeks: [] }), true);

  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  for (const [label, b] of Object.entries(bad)) assert.equal((await call('PUT', `/api/projects/${id}/cycles`, { body: b, headers: MUT })).status, 400, label);
  assert.equal(fs.existsSync(path.join(repo, '.handoff', 'cycles.json')), false, 'nothing persisted by rejected requests');
});

// 60 receipts, one per day (newest first), 1 h before each day mark: k = 0..59.
const NOW_FIXED = Date.parse('2026-12-13T12:00:00Z');
const dailyRuns = (now, n = 60) => Array.from({ length: n }, (_, k) => ({
  timestamp: new Date(now - k * 86400000 - 3600000).toISOString(),
  branch: `feat/b${k % 3}`,
  verdict: k % 2 === 0 ? 'PASS' : 'NEEDS_HUMAN',
  rounds: k % 4 === 0 ? 1 : 2,
  ...(k % 2 === 0 ? { learning: { what: `Win ${Math.floor(k / 4)}` } } : {}),
}));

test('v2.5 buildReviews: fixed clock — 8 weekly + 6 monthly non-overlapping buckets from the FULL (> 50) receipt history, distinct branches, deduped wins, honest all-time labels', () => {
  const runs = dailyRuns(NOW_FIXED);
  assert.ok(runs.length > 50);
  const { weekly, monthly } = buildReviews(runs, NOW_FIXED);
  assert.equal(weekly.length, 8);
  assert.equal(monthly.length, 6);
  assert.deepEqual(weekly.map((b) => b.totalRuns), [7, 7, 7, 7, 7, 7, 7, 7], 'each 7-day bucket holds exactly its 7 daily runs');
  assert.deepEqual(monthly.map((b) => b.totalRuns), [28, 28, 4, 0, 0, 0], 'runs 56–59 land in the third 28-day bucket — the full history is read');
  assert.deepEqual(weekly.map((b) => b.label), ['Last 7 days', 'Nov 30 – Dec 6', 'Nov 23 – Nov 29', 'Nov 16 – Nov 22', 'Nov 9 – Nov 15', 'Nov 2 – Nov 8', 'Oct 26 – Nov 1', 'Oct 19 – Oct 25']);
  assert.deepEqual(monthly.map((b) => b.label), ['Last 4 Weeks (28d)', 'Oct 19 – Nov 15', 'Sep 21 – Oct 18', 'Aug 24 – Sep 20', 'Jul 27 – Aug 23', 'Jun 29 – Jul 26']);
  assert.equal(weekly[0].rangeLabel, 'Dec 7 – Dec 13');
  assert.equal(monthly[0].rangeLabel, 'Nov 16 – Dec 13');
  assert.deepEqual(weekly[0], {
    offset: 0, label: 'Last 7 days', rangeLabel: 'Dec 7 – Dec 13', windowDays: 7, scope: 'window', totalRuns: 7,
    // Local PASS receipts with no merge proof: 3 branches passed, 0 verified merges (never "shipped").
    passCount: 4, uniqueBranchesPassed: 3, verifiedMerges: 0, failCount: 3, attempt1PassRate: 29, recentWins: ['Win 0', 'Win 1'],
    // Kaizen-aligned funnel: the 3 NEEDS_HUMAN receipts carry no reviewer evidence, so they stopped before review.
    reviewedCount: 4, approvedTry1: 2, firstTryPassRate: 50, caughtByReviewer: 0, stoppedBeforeReview: 3,
  });
  assert.deepEqual(monthly[0].recentWins, ['Win 0', 'Win 1', 'Win 2', 'Win 3', 'Win 4'], 'deduped, capped at 5, receipt order');
  assert.equal(monthly[0].uniqueBranchesPassed, 3);
  assert.equal(monthly[0].verifiedMerges, 0);
  assert.ok(weekly.every((b) => b.scope === 'window') && monthly.every((b) => b.scope === 'window'));
  assert.deepEqual(monthly[3], { offset: 3, label: 'Aug 24 – Sep 20', rangeLabel: 'Aug 24 – Sep 20', windowDays: 28, scope: 'window', totalRuns: 0, passCount: 0, uniqueBranchesPassed: 0, verifiedMerges: 0, failCount: 0, attempt1PassRate: null, recentWins: [], reviewedCount: 0, approvedTry1: 0, firstTryPassRate: null, caughtByReviewer: 0, stoppedBeforeReview: 0 });

  // Half-open (start, end]: a run exactly on a boundary is counted once, in the OLDER bucket; skew only on the newest.
  const at = (ms, verdict = 'PASS') => ({ timestamp: new Date(ms).toISOString(), verdict, rounds: 1, branch: 'feat/edge' });
  const edge = buildReviews([at(NOW_FIXED + 30000), at(NOW_FIXED + 120000), at(NOW_FIXED - 7 * 86400000), at(NOW_FIXED - 28 * 86400000)], NOW_FIXED);
  assert.deepEqual(edge.weekly.slice(0, 5).map((b) => b.totalRuns), [1, 1, 0, 0, 1], 'now+30s → newest; now+2min → nowhere; exact 7d mark → week 2 only');
  assert.equal(edge.weekly.reduce((n, b) => n + b.totalRuns, 0), 3);
  assert.deepEqual(edge.monthly.slice(0, 2).map((b) => b.totalRuns), [2, 1], 'the exact 28d mark belongs to the older month only');

  // Honest empty windows: an empty newest week/month shows 0 runs (never all-time substituted into a consecutive
  // bucket, which would count the same run twice); all-time is its own separate bucket.
  const later = buildReviews(runs, NOW_FIXED + 400 * 86400000);
  assert.deepEqual([later.weekly[0].scope, later.weekly[0].label, later.weekly[0].totalRuns], ['window', 'Last 7 days', 0]);
  assert.deepEqual([later.monthly[0].scope, later.monthly[0].label, later.monthly[0].totalRuns], ['window', 'Last 4 Weeks (28d)', 0]);
  assert.ok(later.weekly.every((b) => b.scope === 'window' && b.totalRuns === 0));
  assert.deepEqual([later.allTime.scope, later.allTime.label, later.allTime.totalRuns, later.allTime.passCount], ['all_time', 'All time', 60, 30]);
  // The audit's case: one run 8 days ago lands in exactly ONE consecutive bucket.
  const eight = buildReviews([at(NOW_FIXED - 8 * 86400000)], NOW_FIXED);
  assert.deepEqual(eight.weekly.slice(0, 3).map((b) => b.totalRuns), [0, 1, 0]);
  // Calendar alignment (audit 5.5): at noon Dec 14 a receipt 167 h old falls on Dec 7, so it belongs to the bucket whose
  // printed range includes Dec 7 — never to a "Dec 8 – Dec 14" week.
  const noon14 = Date.parse('2026-12-14T12:00:00Z');
  const r167 = buildReviews([at(noon14 - 167 * 3600000)], noon14);
  assert.equal(r167.weekly[0].rangeLabel, 'Dec 8 – Dec 14');
  assert.deepEqual(r167.weekly.slice(0, 2).map((b) => [b.rangeLabel, b.totalRuns]), [['Dec 8 – Dec 14', 0], ['Dec 1 – Dec 7', 1]]);
  // weeklyReview counts the same window as weekly[0] (no boundary disagreement).
  const boundary = [at(NOW_FIXED - 1000), at(NOW_FIXED - 7 * 86400000)];
  assert.equal(weeklyReview(boundary, NOW_FIXED).totalRuns, buildReviews(boundary, NOW_FIXED).weekly[0].totalRuns);
  // A numeric timestamp is never coerced into a date (Date.parse(2027) falls inside this window): both ignore it.
  const jan2 = Date.parse('2027-01-02T12:00:00Z');
  const mixed = [{ ...at(0), timestamp: '2027-01-01T12:00:00Z' }, { ...at(0), timestamp: 2027 }];
  assert.ok(jan2 - Date.parse(2027) < 3 * 86400000, 'the coerced date would be inside the window');
  assert.deepEqual([weeklyReview(mixed, jan2).totalRuns, buildReviews(mixed, jan2).weekly[0].totalRuns], [1, 1]);

  // verifiedMerges needs PROOF: a PASS whose commit reached base, or a MERGED PR merged after the run.
  const mk = (branch, extra = {}) => ({ timestamp: new Date(NOW_FIXED - 3600000).toISOString(), verdict: 'PASS', rounds: 1, branch, ...extra });
  const proofRuns = [mk('feat/on-main', { commit_sha: 'a'.repeat(40) }), mk('feat/pr-merged'), mk('feat/local-only', { commit_sha: 'c'.repeat(40) })];
  const proof = buildReviews(proofRuns, NOW_FIXED, {
    git: { baseCommits: new Set(['a'.repeat(40)]) },
    github: { status: 'ok', openPrs: [], closedPrs: [{ headRefName: 'feat/pr-merged', state: 'MERGED', mergedAt: new Date(NOW_FIXED - 60000).toISOString() }] },
  });
  assert.deepEqual([proof.weekly[0].uniqueBranchesPassed, proof.weekly[0].verifiedMerges, proof.allTime.verifiedMerges], [3, 2, 2]);

  // byCycle: each dated cycle's own window; an undated legacy cycle gets null (never invented numbers).
  const cyc = buildReviews(runs, NOW_FIXED, { cycles: { cycles: [
    { id: 'c-1', cycleTitle: 'C1', startedAt: '2026-12-01', endedAt: '2026-12-07' },
    { id: 'c-2', cycleTitle: 'C2', startedAt: '2026-11-16', endedAt: null },
    { id: 'c-3', cycleTitle: 'Legacy', startedAt: null, endedAt: null },
  ] } });
  assert.deepEqual([cyc.byCycle['c-1'].totalRuns, cyc.byCycle['c-1'].rangeLabel, cyc.byCycle['c-1'].scope], [7, 'Dec 1 – Dec 7', 'cycle']);
  assert.deepEqual([cyc.byCycle['c-2'].totalRuns, cyc.byCycle['c-2'].rangeLabel], [28, 'Nov 16 – Dec 13']);
  assert.equal(cyc.byCycle['c-3'], null);
  const empty = buildReviews([], NOW_FIXED);
  assert.deepEqual([empty.weekly[0].scope, empty.weekly[0].totalRuns, empty.weekly[0].attempt1PassRate, empty.monthly[0].label], ['window', 0, null, 'Last 4 Weeks (28d)']);

  // weeklyReview keeps its exact shape and now dedupes wins too.
  const dup = [at(NOW_FIXED - 1000), at(NOW_FIXED - 2000), at(NOW_FIXED - 3000)].map((r, i) => ({ ...r, learning: { what: i < 2 ? 'Same win' : 'Other win' } }));
  assert.deepEqual(weeklyReview(dup, NOW_FIXED), { windowDays: 7, scope: 'last_7_days', totalRuns: 3, passCount: 3, failCount: 0, attempt1PassRate: 100, recentWins: ['Same win', 'Other win'] });
});

test('v2.5 state: reviews come from the full receipt log, not the 50 runs sent for the cards', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  // Anchor to the current UTC day (newest receipt = today 00:00:01Z) so the count never depends on the
  // wall-clock hour: `now - 1h` would land on yesterday during 00:00–00:59 UTC and push one receipt out of 8 weeks.
  const anchor = Math.floor(Date.now() / 86400000) * 86400000 + 3600000 + 1000;
  const runs = dailyRuns(anchor, 60).reverse(); // runs.jsonl is oldest first
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state`)).json;
  assert.equal(st.runs.length, 50, 'cards still get the MAX_RUNS slice');
  assert.equal(st.reviews.monthly.reduce((n, b) => n + b.totalRuns, 0), 60, 'all 60 receipts are counted, each exactly once');
  assert.equal(st.reviews.weekly.reduce((n, b) => n + b.totalRuns, 0), 56);
  assert.equal(st.weeklyReview.windowDays, 7);
});

// ───────── PR #55 Brick A: truthful full-history Board, GitHub reconciliation, queue crew parity, scoped Stop ─────────
const commitOn = (repo, env, branch, iso, file) => {
  const g = gitIn(repo, env);
  g(['checkout', '-q', '-B', branch, 'main']);
  fs.writeFileSync(path.join(repo, file), `${branch}\n`);
  g(['add', '-A']);
  const r = spawnSync('git', ['commit', '-q', '-m', `work on ${branch}`], { cwd: repo, encoding: 'utf8', env: { ...env, GIT_COMMITTER_DATE: iso, GIT_AUTHOR_DATE: iso } });
  assert.equal(r.status, 0, r.stderr);
  const sha = g(['rev-parse', 'HEAD']);
  g(['checkout', '-q', 'main']);
  return sha;
};

test('[S1] an unresolved branch beyond receipt #50 stays Active on the Board and in BOTH project summaries', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['branch', '-q', 'feat/old-failure', 'main']);
  g(['checkout', '-q', 'feat/old-failure']);
  g(['commit', '-q', '--allow-empty', '-m', 'unfinished']);
  g(['checkout', '-q', 'main']);
  // Oldest receipt: an unresolved failure on a branch that still exists. Then 60 newer PASS receipts on other,
  // long-gone branches — the failure is receipt #61 counting from the newest.
  const runs = [{ timestamp: hoursAgo(100), branch: 'feat/old-failure', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Old failure' }];
  for (let i = 0; i < 60; i++) runs.push({ timestamp: hoursAgo(90 - i), branch: `feat/gone-${i}`, verdict: 'PASS', rounds: 1, max_rounds: 2, title: `Gone ${i}` });
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.runs.length, 50, 'cards slice unchanged');
  assert.ok(!st.runs.some((r) => r.branch === 'feat/old-failure'), 'the failure is outside the 50-run slice');
  assert.deepEqual(st.activeRuns.map((r) => [r.branch, r.board.status]), [['feat/old-failure', 'needs_eye']]);
  assert.equal(st.historyRuns.length, 50, 'history is capped for display');
  assert.deepEqual({ ...st.boardSummary }, { activeCount: 1, needsEyeCount: 1, readyCount: 0, openPrCount: 0, historyCount: 60 });
  assert.deepEqual([st.project.activeCount, st.project.needsEyeCount], [1, 1]);
  const list = (await call('GET', '/api/projects')).json.projects.find((p) => p.id === id);
  assert.deepEqual([list.activeCount, list.needsEyeCount, list.readyCount, list.openPrCount, list.runningJobId, list.runningMode], [1, 1, 0, 0, null, null]);
});

test('[S1-03] a failed and a parked (queue-stashed) branch stay Active after main advances; a local PASS with no merged commit is never a merge', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['branch', '-q', 'feat/failed', 'main']);
  g(['branch', '-q', 'feat/local-pass', 'main']);
  g(['checkout', '-q', '-b', 'feat/parked']);
  fs.writeFileSync(path.join(repo, 'wip.txt'), 'parked\n');
  g(['stash', 'push', '-u', '-q', '-m', 'project000-queue:feat/parked:run-1']);
  g(['checkout', '-q', 'main']);
  const runs = [
    { timestamp: hoursAgo(5), branch: 'feat/failed', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Failed task' },
    { timestamp: hoursAgo(4), branch: 'feat/parked', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Parked task' },
    { timestamp: hoursAgo(3), branch: 'feat/local-pass', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Local pass', commit_sha: null },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  // Another task merges: every branch above is now a strict ancestor of main ("merged" only vacuously).
  commitOn(repo, env, 'feat/other', hoursAgo(2), 'other.txt');
  g(['merge', '-q', '--no-ff', 'feat/other', '-m', 'Merge feat/other']);
  g(['branch', '-q', '-D', 'feat/other']);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state`)).json;
  assert.deepEqual([...st.git.mergedBranches].sort(), ['feat/failed', 'feat/local-pass', 'feat/parked']);
  assert.deepEqual(st.git.atBaseBranches, [], 'main advanced past all of them');
  assert.deepEqual(st.git.stashedBranches, ['feat/parked']);
  const status = Object.fromEntries(st.activeRuns.map((r) => [r.branch, r.board.status]));
  assert.deepEqual(status, { 'feat/failed': 'needs_eye', 'feat/parked': 'parked', 'feat/local-pass': 'passed_local' });
  assert.equal(st.activeRuns.find((r) => r.branch === 'feat/local-pass').board.verifiedMerge, false);
  assert.equal(st.reviews.weekly[0].verifiedMerges, 0);
  assert.equal(st.boardSummary.needsEyeCount, 2);
  assert.equal(g(['status', '--porcelain']), '');
});

test('[S1] GitHub PRs: open PRs found past 40 closed ones, an older MERGED PR never closes a newer failure, code vs title-only edits, merged-after-run is verified', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const bare = path.join(base, 'origin.git');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', bare], { encoding: 'utf8' }).status, 0);
  g(['remote', 'add', 'origin', bare]);
  const ghDir = path.join(base, 'gh-data');
  fs.mkdirSync(ghDir);
  // Every gh command is slow while `delay` says so — the PR lists AND Doctor's `gh --version` / `gh auth status`.
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-prs', `const fs = require('node:fs');
const dir = ${JSON.stringify(ghDir)};
const delay = fs.existsSync(dir + '/delay') ? Number(fs.readFileSync(dir + '/delay', 'utf8')) : 0;
if (args[0] !== 'pr') {
  setTimeout(() => { console.log('gh version 9.9.9-fake'); process.exit(0); }, delay);
} else {
  const state = args[args.indexOf('--state') + 1];
  const limit = Number(args[args.indexOf('--limit') + 1]);
  fs.appendFileSync(dir + '/calls.log', state + ':' + limit + '\\n');
  fs.appendFileSync(dir + '/fields.log', state + ':' + args[args.indexOf('--json') + 1] + '\\n');
  // Like the real gh: never return more than --limit PRs.
  setTimeout(() => process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(dir + '/' + state + '.json', 'utf8')).slice(0, limit))), delay);
}`);
  const titledSha = commitOn(repo, env, 'feat/titled', hoursAgo(5), 'titled.txt');
  const pushedSha = commitOn(repo, env, 'feat/pushed', hoursAgo(5), 'pushed.txt');
  commitOn(repo, env, 'feat/reused', hoursAgo(6), 'reused.txt');
  const runs = [
    { timestamp: hoursAgo(6), branch: 'feat/merged-later', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Merged on GitHub later', pr_url: 'https://github.com/example/repo/pull/60' },
    { timestamp: hoursAgo(5), branch: 'feat/reused', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, title: 'Newer failure on a reused branch' },
    { timestamp: hoursAgo(4), branch: 'feat/titled', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Title edited only', pr_url: 'https://github.com/example/repo/pull/61', commit_sha: titledSha },
    { timestamp: hoursAgo(4), branch: 'feat/pushed', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'New commits pushed', pr_url: 'https://github.com/example/repo/pull/62', commit_sha: pushedSha },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const pr = (number, headRefName, extra) => ({ number, headRefName, title: `PR ${number}`, url: `https://github.com/example/repo/pull/${number}`, ...extra });
  const open = [
    pr(61, 'feat/titled', { state: 'OPEN', isDraft: false, headRefOid: titledSha, updatedAt: hoursAgo(1) }),
    pr(62, 'feat/pushed', { state: 'OPEN', isDraft: false, headRefOid: 'f'.repeat(40), updatedAt: hoursAgo(1) }),
    pr(99, 'feat/no-receipt', { state: 'OPEN', isDraft: true, headRefOid: 'e'.repeat(40), updatedAt: hoursAgo(2) }),
  ];
  const oldMerged = (from, count) => Array.from({ length: count }, (_, i) => pr(from + i, `feat/old-${from + i}`, { state: 'MERGED', headRefOid: 'a'.repeat(40), mergedAt: hoursAgo(50 + i), updatedAt: hoursAgo(50 + i) }));
  // 199 closed PRs (one under the cap); the PR that proves a merge sits at index 75, unreachable with a 50-PR page.
  const closed = [
    ...oldMerged(1000, 40),
    pr(50, 'feat/reused', { state: 'MERGED', headRefOid: 'b'.repeat(40), mergedAt: hoursAgo(10), updatedAt: hoursAgo(10) }),
    ...oldMerged(1040, 34),
    pr(60, 'feat/merged-later', { state: 'MERGED', headRefOid: 'c'.repeat(40), mergedAt: hoursAgo(3), updatedAt: hoursAgo(3) }),
    ...oldMerged(1074, 123),
  ];
  assert.deepEqual([closed.length, closed.findIndex((p) => p.number === 60)], [199, 75]);
  fs.writeFileSync(path.join(ghDir, 'open.json'), JSON.stringify(open));
  fs.writeFileSync(path.join(ghDir, 'closed.json'), JSON.stringify(closed));
  fs.writeFileSync(path.join(ghDir, 'delay'), '2500'); // a slow gh must never block startup

  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  let t0 = Date.now();
  const list = (await call('GET', '/api/projects')).json.projects.find((p) => p.id === id);
  assert.ok(Date.now() - t0 < 2000, `GET /api/projects returned in ${Date.now() - t0} ms while gh sleeps 2.5 s`);
  assert.equal(list.githubStatus, 'loading');
  t0 = Date.now();
  const cold = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.ok(Date.now() - t0 < 2000, `cold GET /state returned in ${Date.now() - t0} ms while every gh command (incl. Doctor's auth probe) sleeps 2.5 s`);
  assert.equal(cold.github.status, 'loading', 'cold state answered before gh finished (never awaited)');
  assert.equal(cold.github.incompleteClosed, false, 'a cold cache never claims the closed list was capped');
  assert.ok(Array.isArray(list.activeCards) && list.activeCards.length === cold.activeRuns.length, 'GET /api/projects exposes activeCards matching cold activeRuns');
  assert.equal(cold.doctor.checks.find((c) => c.id === 'gh').pending, true, "Doctor's gh probe runs in the background too");
  assert.deepEqual(cold.activeRuns.map((r) => r.branch).sort(), ['feat/pushed', 'feat/reused', 'feat/titled'], 'without GitHub: local evidence only');

  fs.writeFileSync(path.join(ghDir, 'delay'), '0');
  const st = (await call('GET', `/api/projects/${id}/state?awaitGh=1`)).json;
  assert.equal(st.github.status, 'ok', JSON.stringify(st.github.error));
  assert.equal(st.github.openPrs.length, 3);
  assert.equal(st.github.closedPrs.length, 199);
  assert.equal(st.github.incompleteClosed, false, '199 closed PRs stay under the 200-PR cap');
  assert.ok(st.historyRuns.some((r) => r.branch === 'feat/merged-later' && r.board.verifiedMerge === true), 'a merged PR past position 50 verifies its run into history');
  const by = Object.fromEntries([...st.activeRuns, ...st.historyRuns].map((r) => [r.branch, r]));
  assert.equal(by['feat/no-receipt'].board.status, 'pr_draft', 'an open PR with no receipt is live work (found despite 40+ closed PRs)');
  assert.equal(by['feat/no-receipt'].board.kind, 'pr');
  assert.deepEqual([by['feat/reused'].board.mode, by['feat/reused'].board.status, by['feat/reused'].board.verifiedMerge], ['active', 'needs_eye', false], 'older MERGED PR never closes a newer failure');
  assert.deepEqual([by['feat/titled'].board.status, by['feat/titled'].board.codeUpdatedSinceRun, by['feat/titled'].board.metadataUpdatedSinceRun], ['ready', false, true]);
  assert.deepEqual([by['feat/pushed'].board.status, by['feat/pushed'].board.codeUpdatedSinceRun], ['changes_since_review', true]);
  assert.deepEqual([by['feat/merged-later'].board.mode, by['feat/merged-later'].board.closedReason, by['feat/merged-later'].board.verifiedMerge], ['closed', 'merged', true]);
  assert.deepEqual({ ...st.boardSummary }, { activeCount: 4, needsEyeCount: 1, readyCount: 1, openPrCount: 3, historyCount: 1 });
  const calls = () => fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').trim().split('\n');
  assert.deepEqual([...new Set(calls())].sort(), ['closed:200', 'open:100'], 'open and closed PRs are separate queries, each with its own --limit');
  const fields = fs.readFileSync(path.join(ghDir, 'fields.log'), 'utf8').trim().split('\n');
  assert.deepEqual([...new Set(fields)].sort(), [`closed:${GH_CLOSED_PR_FIELDS}`, `open:${GH_OPEN_PR_FIELDS}`], 'each query asks for exactly its own field list');

  // Cached for 60 s: a new PR is not seen until a forced refresh (?refresh=1, which the Refresh button sends).
  const n = calls().length;
  fs.writeFileSync(path.join(ghDir, 'open.json'), JSON.stringify([...open, pr(100, 'feat/brand-new', { state: 'OPEN', isDraft: false, headRefOid: 'd'.repeat(40), updatedAt: hoursAgo(0) })]));
  const cached = (await call('GET', `/api/projects/${id}/state?awaitGh=1`)).json;
  assert.equal(cached.github.openPrs.length, 3);
  assert.equal(calls().length, n, 'no gh call inside the cache window');
  // [Brick C1] A full 200-PR closed page is flagged as possibly incomplete (older merges may be past the cap).
  fs.writeFileSync(path.join(ghDir, 'closed.json'), JSON.stringify([...closed, ...oldMerged(1197, 6)])); // 205 exist; --limit returns 200
  const fresh = (await call('GET', `/api/projects/${id}/state?refresh=1&awaitGh=1`)).json;
  assert.equal(fresh.github.openPrs.length, 4);
  assert.equal(fresh.github.closedPrs.length, 200);
  assert.equal(fresh.github.incompleteClosed, true, 'closed list hit GH_CLOSED_LIMIT');
  assert.ok(fresh.activeRuns.some((r) => r.branch === 'feat/brand-new' && r.board.status === 'pr_open'));
});

test('ambient GH_REPO / GH_HOST (any case) never reach the gh PR queries', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const bare = path.join(base, 'origin.git');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', bare], { encoding: 'utf8' }).status, 0);
  g(['remote', 'add', 'origin', bare]);
  const log = path.join(base, 'gh-env.log');
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-env', `if (args[0] === 'pr') {
  const leaked = Object.keys(process.env).filter((k) => /^gh_(repo|host)$/i.test(k));
  const seen = { state: args[args.indexOf('--state') + 1], leaked, marker: process.env.GH_ENV_MARKER };
  require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(seen) + '\\n');
  process.stdout.write('[]');
}`);
  const studioProcessEnv = { ...env, GH_REPO: 'evil/other', gh_repo: 'evil/lower', GH_HOST: 'evil.example', gh_host: 'evil.lower', GH_ENV_MARKER: 'kept' };
  const before = { ...studioProcessEnv };
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env: studioProcessEnv });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state?awaitGh=1`)).json;
  assert.equal(st.github.status, 'ok', JSON.stringify(st.github.error));
  const seen = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([...new Set(seen.map((s) => s.state))].sort(), ['closed', 'open']);
  // The marker proves the ambient env is forwarded, so an empty `leaked` list means the overrides were stripped.
  for (const s of seen) assert.deepEqual([s.leaked, s.marker], [[], 'kept'], `gh pr list --state ${s.state}`);
  assert.deepEqual(studioProcessEnv, before, 'the caller env is never mutated');
});

test('[S1-06] crewByGear: Gear 1 reads builder.md; Gears 2/3 resolve ONLY the selected 5-brief batch with the queue rules; queue parity warnings', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const q = path.join(repo, '.handoff', 'queue');
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '---\nbranch: feat/single\nmodel_build: fable\nmodel_review: gpt-6.2-astra\n---\n# Single\n');
  fs.writeFileSync(path.join(q, '01-first.md'), '---\nbranch: feat/first-thing\nmodel_build: sonnet\n---\n# First Thing\n');
  for (const n of ['03', '04', '05']) fs.writeFileSync(path.join(q, `${n}-x.md`), `# Brief ${n}\n`);
  fs.writeFileSync(path.join(q, '06-beyond.md'), '---\nmodel_review: never-used\n---\n# Beyond the batch\n');
  fs.writeFileSync(path.join(q, '.hidden.md'), '---\nmodel_build: hidden-model\n---\n# Hidden\n');
  fs.writeFileSync(path.join(base, 'outside.md'), '# Outside\n');
  fs.symlinkSync(path.join(base, 'outside.md'), path.join(q, '07-link.md'));
  fs.writeFileSync(path.join(q, '08-bad.md'), '---\nthis line has no colon\n---\n# Bad\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'queue-last.md'), '# Morning Coffee Digest\n\n- **Queue ID:** `q-77`\n- **Finished:** 2026-12-13T23:42:00.000Z\n- **Counts:** PASS 4 · FAIL/NEEDS_HUMAN 1 · SKIPPED 0 · remaining unqueued 3\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state`)).json;
  assert.deepEqual([st.crewByGear.single.builderSlug, st.crewByGear.single.builderSource, st.crewByGear.single.reviewerSlug], ['fable', 'brief', 'gpt-6.2-astra']);
  const qc = st.crewByGear.queue;
  assert.deepEqual(qc.items.map((i) => i.file), ['01-first.md', '02-second.md', '03-x.md', '04-x.md', '05-x.md'], 'first 5 eligible, never the hidden file');
  assert.deepEqual(qc.items.map((i) => `${i.builderSlug}:${i.builderSource}`), ['sonnet:brief', 'build-model-x:env', 'build-model-x:env', 'build-model-x:env', 'build-model-x:env']);
  assert.deepEqual([qc.mixed, qc.builderLabel, qc.reviewerSlug, qc.reviewerSource, qc.batchSize, qc.maxItems], [true, 'Varies per brief', 'review-model-y', 'env', 5, 5]);
  assert.ok(!qc.items.some((i) => i.reviewerSlug === 'never-used' || i.builderSlug === 'hidden-model' || i.builderSlug === 'fable'), 'builder.md and out-of-batch briefs never leak into Gear 2/3');
  assert.deepEqual(st.crewByGear.mission, qc);
  assert.ok(st.queue.warnings.some((w) => /^07-link\.md: symlinked brief — the queue will refuse to start$/.test(w)), JSON.stringify(st.queue.warnings));
  assert.ok(st.queue.warnings.some((w) => /^08-bad\.md: .*the queue preflight will fail$/.test(w)));
  assert.ok(!st.queue.pending.some((p) => p.file.startsWith('.') || p.file === '07-link.md'));
  assert.deepEqual({ ...st.queue.lastDigestMeta }, { finishedAt: '2026-12-13T23:42:00.000Z', queueId: 'q-77', mode: 'queue', remainingUnqueued: 3 });
  assert.equal(parseDigestMeta('- **Mode:** linked mission (`feat/m`)\n').mode, 'mission');
});

test('job-scoped Stop: a mismatched jobId is a 409 that stops nothing; the matching jobId stops it. Gear 1 carries expectedBriefSha256 and fails closed on an edited brief', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const pidFile = path.join(base, 'builder.pid');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.on('SIGTERM', () => process.exit(143));
setTimeout(() => {}, 60000);`);
  const briefFile = path.join(repo, '.handoff', 'builder.md');
  fs.writeFileSync(briefFile, '---\nbranch: feat/scoped-stop\n---\n# Scoped Stop\nWait.\n');
  const shown = crypto.createHash('sha256').update(fs.readFileSync(briefFile)).digest('hex');
  const plan = buildLaunchArgv(repo, { mode: 'single', branch: 'feat/x', expectedBriefSha256: shown.toUpperCase() }, { branchError: () => null });
  assert.deepEqual(plan.argv.slice(plan.argv.indexOf('--expected-brief-sha256'), plan.argv.indexOf('--expected-brief-sha256') + 2), ['--expected-brief-sha256', shown]);
  assert.match(buildLaunchArgv(repo, { mode: 'single', branch: 'feat/x', expectedBriefSha256: 'nope' }, { branchError: () => null }).error, /expectedBriefSha256 must be a 64-character hex/);

  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.project.builderBriefSha256, shown);
  const started = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/scoped-stop', expectedBriefSha256: shown }, headers: MUT });
  assert.equal(started.status, 202, JSON.stringify(started.json));
  const jobId = started.json.job.jobId;
  const ready = Date.now() + 15000;
  while (Date.now() < ready && !fs.existsSync(pidFile)) await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(pidFile), 'the matching fingerprint let the Builder start');
  const wrong = await call('POST', `/api/projects/${id}/job/cancel`, { body: { jobId: 'not-this-job' }, headers: MUT });
  assert.equal(wrong.status, 409);
  assert.match(wrong.json.error, /a different job is running now — nothing was stopped/);
  assert.equal((await call('GET', `/api/projects/${id}/job`)).json.job.status, 'running');
  assert.equal((await call('GET', `/api/projects/${id}/job`)).json.job.cancelled, false);
  assert.equal((await call('POST', `/api/projects/${id}/job/cancel`, { body: { jobId: 42 }, headers: MUT })).status, 400);
  const right = await call('POST', `/api/projects/${id}/job/cancel`, { body: { jobId }, headers: MUT });
  assert.equal(right.status, 200);
  let job = right.json.job;
  const gone = Date.now() + 15000;
  while (Date.now() < gone && job.status === 'running') {
    await new Promise((r) => setTimeout(r, 50));
    job = (await call('GET', `/api/projects/${id}/job`)).json.job;
  }
  assert.notEqual(job.status, 'running');
  assert.equal(job.cancelled, true);
  assert.ok(job.stepStatus && typeof job.stepStatus === 'object', 'per-step evidence is exposed');

  // The brief changes after it was shown: the Gear 1 launch fails closed before anything is built.
  spawnSync('git', ['checkout', '-q', 'main'], { cwd: repo, env });
  spawnSync('git', ['branch', '-q', '-D', 'feat/scoped-stop'], { cwd: repo, env });
  fs.appendFileSync(briefFile, 'Edited after it was displayed.\n');
  fs.rmSync(pidFile, { force: true });
  const again = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/scoped-stop', expectedBriefSha256: shown }, headers: MUT });
  assert.equal(again.status, 202, JSON.stringify(again.json));
  job = again.json.job;
  const done = Date.now() + 15000;
  while (Date.now() < done && job.status === 'running') {
    await new Promise((r) => setTimeout(r, 50));
    job = (await call('GET', `/api/projects/${id}/job`)).json.job;
  }
  assert.equal(job.status, 'failed');
  assert.ok(job.logTail.some((l) => /brief changed since it was shown for launch \(SHA-256 mismatch\)/.test(l)), job.logTail.join('\n'));
  assert.equal(fs.existsSync(pidFile), false, 'the Builder never started');
  const last = fs.readFileSync(path.join(repo, '.handoff', 'runs.jsonl'), 'utf8').trim().split('\n').pop();
  assert.equal(JSON.parse(last).verdict, 'QUEUE_BRIEF_CHANGED');
});

test('per-step job evidence: steps become done only when the CLI prints them; unseen steps are skipped, never ticked', () => {
  const job = { mode: 'single', pr: true, dryRun: false, status: 'running', logLines: [], stepStatus: initialStepStatus({ mode: 'single', pr: true, dryRun: false }) };
  for (const l of ['BUILD   claude -p (round 1)', 'PASS    project000 check (none)', 'REVIEW  codex exec -s read-only (round 1)', 'PASS    VERDICT: PASS']) noteJobLine(job, l);
  assert.deepEqual({ ...job.stepStatus }, { sync: 'skipped', check: 'done', build: 'done', test: 'skipped', review: 'done', pr: 'pending' });
  closeJob(job, 0);
  assert.equal(job.stepStatus.pr, 'unknown', 'a PR is "done" only with a confirmed link');
  const fail = { mode: 'single', pr: false, dryRun: false, status: 'running', logLines: [], stepStatus: initialStepStatus({ mode: 'single', pr: false, dryRun: false }) };
  for (const l of ['SYNC    fast-forwarded main from origin/main', 'BUILD   claude -p (round 1)', 'FAIL    project000 check (none)', 'NOW    NEEDS_HUMAN after 1/2 round(s) · sandbox none · 1 file(s) changed']) noteJobLine(fail, l);
  closeJob(fail, 1);
  assert.deepEqual({ ...fail.stepStatus }, { sync: 'done', check: 'failed', build: 'done', test: 'skipped', review: 'skipped', pr: 'skipped' });
  assert.equal(initialStepStatus({ mode: 'plan-review' }), null);
  assert.equal(sanitizeJob(fail).stepStatus.check, 'failed');
});

test('classifyBoardRuns (pure): unknown Git fails open; GitHub-closed-unmerged after the run is closed, never merged', () => {
  const runs = [{ timestamp: '2026-12-10T10:00:00Z', branch: 'feat/a', verdict: 'PASS', pr_url: 'https://github.com/x/y/pull/1' }];
  assert.equal(classifyBoardRuns(runs, {}, {}).activeRuns[0].board.status, 'pr_unverified');
  const gh = { status: 'ok', openPrs: [], closedPrs: [{ headRefName: 'feat/a', url: 'https://github.com/x/y/pull/1', state: 'CLOSED', updatedAt: '2026-12-11T10:00:00Z' }] };
  const r = classifyBoardRuns(runs, { localBranches: ['main'], baseBranch: 'main', branch: 'main', stashedBranches: [] }, gh);
  assert.deepEqual([r.historyRuns[0].board.closedReason, r.historyRuns[0].board.verifiedMerge], ['pr_closed', false]);
  // Stash list unknown: a failure whose branch is gone may still be parked → stays Active.
  const unknown = classifyBoardRuns([{ ...runs[0], verdict: 'NEEDS_HUMAN' }], { localBranches: ['main'], baseBranch: 'main', branch: 'main', stashedBranches: null }, {});
  assert.equal(unknown.activeRuns.length, 1);
});

test('S2h classifyBoardRuns: a PASS never makes a different commit on its PR "ready", whatever the clocks say', () => {
  const url = 'https://github.com/x/y/pull/115';
  const at = '2026-12-10T10:00:00Z';
  const board = (run, pr) => classifyBoardRuns(
    [{ timestamp: at, branch: 'feat/a', verdict: 'PASS', pr_url: url, commit_sha: 'a'.repeat(40), ...run }], {},
    { status: 'ok', closedPrs: [], openPrs: [{ number: 115, headRefName: 'feat/a', url, state: 'OPEN', isDraft: false, headRefOid: 'b'.repeat(40), updatedAt: at, ...pr }] },
  ).activeRuns[0].board;
  for (const [name, run, pr] of [
    ['same second', {}, {}], ['pull request clock behind', {}, { updatedAt: '2026-12-10T09:00:00Z' }], ['unreadable receipt time', { timestamp: 'soon' }, {}],
  ]) {
    const b = board(run, pr);
    assert.deepEqual([b.status, b.codeUpdatedSinceRun, b.metadataUpdatedSinceRun], ['changes_since_review', true, false], name);
  }
  assert.equal(board({}, { headRefOid: 'A'.repeat(40) }).status, 'ready', 'the reviewed commit itself');
  assert.equal(board({ commit_sha: 'a'.repeat(7) }, { headRefOid: 'a'.repeat(40) }).status, 'ready', 'a short sha of it');
  for (const verdict of ['NEEDS_HUMAN', 'PR_ERROR']) assert.equal(board({ verdict }, {}).codeUpdatedSinceRun, false, verdict);
});

test('[S1] GitHub results arrive in the background after a cold load and after a forced refresh; a replacement PR never inherits an old PASS or its link', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const bare = path.join(base, 'origin.git');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', bare], { encoding: 'utf8' }).status, 0);
  g(['remote', 'add', 'origin', bare]);
  const ghDir = path.join(base, 'gh-data');
  fs.mkdirSync(ghDir);
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-slow', `const fs = require('node:fs');
const dir = ${JSON.stringify(ghDir)};
if (args[0] !== 'pr') {
  setTimeout(() => { console.log('gh version 9.9.9-fake'); process.exit(0); }, 600);
} else {
  const state = args[args.indexOf('--state') + 1];
  setTimeout(() => process.stdout.write(fs.readFileSync(dir + '/' + state + '.json', 'utf8')), 600);
}`);
  // The receipt reviewed PR #1 (nothing committed); PR #2 replaced it on the same branch.
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), `${JSON.stringify({ timestamp: hoursAgo(3), branch: 'feat/a', verdict: 'PASS', rounds: 1, max_rounds: 2, title: 'Reviewed once', pr_url: 'https://github.com/example/repo/pull/1', commit_sha: null })}\n`);
  const pr = (number, headRefName, extra) => ({ number, headRefName, title: `PR ${number}`, url: `https://github.com/example/repo/pull/${number}`, state: 'OPEN', isDraft: false, headRefOid: 'e'.repeat(40), updatedAt: hoursAgo(1), ...extra });
  fs.writeFileSync(path.join(ghDir, 'open.json'), JSON.stringify([pr(2, 'feat/a')]));
  fs.writeFileSync(path.join(ghDir, 'closed.json'), JSON.stringify([pr(1, 'feat/a', { state: 'CLOSED', updatedAt: hoursAgo(2) })]));
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const at = `/api/projects/${projectId(repo)}/state`;
  assert.equal((await call('GET', at)).json.github.status, 'loading', 'the first reply does not wait for gh');
  const st = await until(async () => {
    const s = (await call('GET', at)).json;
    return s.github.status === 'ok' && s;
  }, 'background result after a cold load');
  const a = st.activeRuns.find((r) => r.branch === 'feat/a');
  assert.deepEqual([a.board.status, a.board.reviewMatchesPr, a.board.pr.number], ['pr_unreviewed', false, 2], 'replacement PR is never "Ready" on old evidence');
  assert.equal(a.board.pr.url, 'https://github.com/example/repo/pull/2', 'the reconciled PR, never the stale receipt link');
  await until(async () => !(await call('GET', at)).json.doctor.checks.find((c) => c.id === 'gh').pending, 'background gh doctor check');

  // A new PR appears: one forced refresh starts the check, and plain polling picks the result up.
  fs.writeFileSync(path.join(ghDir, 'open.json'), JSON.stringify([pr(2, 'feat/a'), pr(3, 'feat/new')]));
  await call('GET', `${at}?refresh=1`);
  await until(async () => (await call('GET', at)).json.activeRuns.some((r) => r.branch === 'feat/new'), 'refresh result');
});

test('[S1] unresolved work never disappears: a stash-only branch is Active, and a closed PR edit never resolves a failure', () => {
  const git = { localBranches: ['main', 'feat/s', 'feat/f'], baseBranch: 'main', branch: 'main', stashedBranches: ['feat/s'], mergedBranches: [], atBaseBranches: [] };
  const fail = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/f', verdict: 'NEEDS_HUMAN', pr_url: 'https://github.com/x/y/pull/7' };
  const gh = { status: 'ok', openPrs: [], closedPrs: [{ headRefName: 'feat/f', url: 'https://github.com/x/y/pull/7', state: 'CLOSED', updatedAt: '2026-12-12T10:00:00Z' }] };
  const r = classifyBoardRuns([fail], git, gh);
  const by = Object.fromEntries(r.activeRuns.map((x) => [x.branch, x.board]));
  assert.deepEqual([by['feat/s']?.status, by['feat/s']?.kind, by['feat/s']?.stashed], ['parked', 'stash', true], 'no receipt, still unresolved');
  assert.equal(by['feat/f']?.status, 'needs_eye', 'a closed PR (even its own) never resolves a failure');
  assert.equal(r.historyRuns.length, 0);
  assert.equal(r.boardSummary.needsEyeCount, 2);
  // An unrelated closed PR on the branch never closes a PASS either.
  const pass = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/f', verdict: 'PASS', pr_url: 'https://github.com/x/y/pull/8', commit_sha: null };
  assert.equal(classifyBoardRuns([pass], git, gh).activeRuns.find((x) => x.branch === 'feat/f').board.status, 'pr_not_open');
});

test('[S1] Board and reviews share ONE merge-proof rule: a parked branch is never a verified merge in either; chronology bounds each run', () => {
  const sha = 'a'.repeat(40);
  const run = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/p', verdict: 'PASS', rounds: 1, commit_sha: sha };
  const now = Date.parse('2026-12-14T12:00:00Z');
  const git = { localBranches: ['main', 'feat/p'], baseBranch: 'main', branch: 'main', baseCommits: new Set([sha]), stashedBranches: ['feat/p'], mergedBranches: [], atBaseBranches: [] };
  const parked = classifyBoardRuns([run], git, {});
  assert.equal(parked.activeRuns[0].board.verifiedMerge, false);
  assert.equal(buildReviews([run], now, { git }).allTime.verifiedMerges, 0, 'reviews agree with the Board');
  const free = { ...git, stashedBranches: [] };
  assert.equal(classifyBoardRuns([run], free, {}).historyRuns[0].board.verifiedMerge, true);
  assert.equal(buildReviews([run], now, { git: free }).allTime.verifiedMerges, 1);

  // GitHub path: a PASS merged in its own window counts; a later failure on the re-used branch stays unresolved.
  const p1 = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/r', verdict: 'PASS', rounds: 1, pr_url: 'https://github.com/x/y/pull/1' };
  const f2 = { timestamp: '2026-12-12T10:00:00Z', branch: 'feat/r', verdict: 'NEEDS_HUMAN', rounds: 2 };
  const gh = { status: 'ok', openPrs: [], closedPrs: [{ headRefName: 'feat/r', url: 'https://github.com/x/y/pull/1', state: 'MERGED', mergedAt: '2026-12-11T10:00:00Z', headRefOid: 'b'.repeat(40) }] };
  const g2 = { localBranches: ['main', 'feat/r'], baseBranch: 'main', branch: 'main', stashedBranches: [], mergedBranches: [], atBaseBranches: [] };
  const runs = [f2, p1]; // newest first
  assert.equal(isVerifiedMerge(f2, g2, gh), false);
  assert.equal(isVerifiedMerge(p1, g2, gh, { nextRunTs: Date.parse(f2.timestamp) }), true);
  assert.equal(classifyBoardRuns(runs, g2, gh).activeRuns[0].board.status, 'needs_eye');
  assert.equal(buildReviews(runs, now, { git: g2, github: gh }).allTime.verifiedMerges, 1);
  // A merge that happened only AFTER the newer failure belongs to that newer attempt, never to the old PASS.
  const late = { ...gh, closedPrs: [{ ...gh.closedPrs[0], mergedAt: '2026-12-13T10:00:00Z' }] };
  assert.equal(buildReviews(runs, now, { git: g2, github: late }).allTime.verifiedMerges, 0);
  assert.equal(classifyBoardRuns(runs, g2, late).historyRuns.find((x) => x.board.mode === 'closed').board.verifiedMerge, true);
});

test('[S1] calendar windows never include a receipt stamped after their last displayed day (clock-skew allowance included)', () => {
  const now = Date.parse('2026-12-14T23:59:50Z');
  const nextDay = { timestamp: '2026-12-15T00:00:30Z', branch: 'feat/skew', verdict: 'PASS', rounds: 1 };
  const today = { timestamp: '2026-12-14T23:59:40Z', branch: 'feat/today', verdict: 'PASS', rounds: 1 };
  const r = buildReviews([nextDay, today], now);
  assert.equal(r.weekly[0].rangeLabel, 'Dec 8 – Dec 14');
  assert.equal(r.weekly[0].totalRuns, 1, 'only the Dec 14 receipt');
  assert.equal(r.monthly[0].totalRuns, 1);
  assert.equal(weeklyReview([nextDay, today], now).totalRuns, 1, 'weeklyReview agrees');
});

test('[S1] briefs too large for Studio to verify are never launched unbound or shown with guessed models', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const big = `---\nbranch: feat/big\nmodel_build: fable\n---\n# Big\n${'x'.repeat(2 * 1024 * 1024)}\n`;
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), big);
  const q = path.join(repo, '.handoff', 'queue');
  fs.writeFileSync(path.join(q, '00-big.md'), `---\nbranch: feat/qbig\nmodel_review: special-reviewer\n---\n# Q big\n${'y'.repeat(2 * 1024 * 1024)}\n`);
  // Larger than the old 256 KB preview cap but verifiable now: its real models are shown.
  fs.writeFileSync(path.join(q, '00-mid.md'), `---\nbranch: feat/mid\nmodel_build: sonnet\n---\n# Mid\n${'z'.repeat(300 * 1024)}\n`);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.deepEqual([st.project.hasBuilderBrief, st.project.builderBriefUnverifiable, st.project.builderBriefSha256], [true, true, null]);
  const qc = st.crewByGear.queue;
  assert.deepEqual([qc.unverified, qc.builderSlug, qc.builderSource, qc.reviewerSource], [true, null, 'unverified', 'unverified']);
  assert.deepEqual(qc.items.map((i) => [i.file, i.verified, i.builderSlug]).slice(0, 2), [['00-big.md', false, null], ['00-mid.md', true, 'sonnet']]);
  assert.ok(st.queue.warnings.some((w) => /^00-big\.md: larger than 2 MB/.test(w)));

  const single = await call('POST', `/api/projects/${id}/launch`, { body: JSON.stringify({ mode: 'single', branch: 'feat/big' }), headers: MUT });
  assert.equal(single.status, 400);
  assert.match(single.json.error, /too large .* for Studio to verify/);
  const queue = await call('POST', `/api/projects/${id}/launch`, { body: JSON.stringify({ mode: 'queue' }), headers: MUT });
  assert.equal(queue.status, 400);
  assert.match(queue.json.error, /too large .* to verify its models/);
  assert.equal(buildLaunchArgv(repo, { mode: 'queue', modelBuild: 'opus', modelReview: 'gpt-6.3-astra' }).error, undefined, 'both models named: nothing is guessed');
});

test('[S1] Brick A Round-2 closes: QUEUE_BRIEF_CHANGED never merges, mismatched pr_url never credits replacement PR, briefClosedReason matches baseCommits merge, and open PRs never hide parked stashes or sibling PRs', async () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const git = { localBranches: ['main', 'feat/q', 'feat/m'], baseBranch: 'main', branch: 'main', stashedBranches: ['feat/parked-pr'], mergedBranches: [], atBaseBranches: [] };
  const gh = {
    status: 'ok',
    openPrs: [
      { number: 20, headRefName: 'feat/parked-pr', title: 'PR 20', url: 'https://github.com/x/y/pull/20', state: 'OPEN', isDraft: false, headRefOid: 'c'.repeat(40), updatedAt: '2026-12-14T10:00:00Z' },
      { number: 21, headRefName: 'feat/parked-pr', title: 'PR 21 (2nd base)', url: 'https://github.com/x/y/pull/21', state: 'OPEN', isDraft: false, headRefOid: 'c'.repeat(40), updatedAt: '2026-12-14T11:00:00Z' },
    ],
    closedPrs: [
      { number: 10, headRefName: 'feat/q', url: 'https://github.com/x/y/pull/10', state: 'MERGED', mergedAt: '2026-12-12T10:00:00Z', headRefOid: 'a'.repeat(40) },
      { number: 2, headRefName: 'feat/m', url: 'https://github.com/x/y/pull/2', state: 'MERGED', mergedAt: '2026-12-12T10:00:00Z', headRefOid: 'b'.repeat(40) },
    ],
  };
  // 1. QUEUE_BRIEF_CHANGED is never a verified merge and cannot close via GitHub merge evidence.
  const qReject = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/q', verdict: 'QUEUE_BRIEF_CHANGED', commit_sha: null };
  assert.equal(isVerifiedMerge(qReject, git, gh), false);
  // 2. Receipt explicitly linked to PR #1 cannot receive merge credit when unrelated PR #2 merges on the same branch.
  const pr1Pass = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/m', verdict: 'PASS', rounds: 1, pr_url: 'https://github.com/x/y/pull/1', commit_sha: null };
  assert.equal(isVerifiedMerge(pr1Pass, git, gh), false);
  assert.equal(buildReviews([pr1Pass, qReject], now, { git, github: gh }).allTime.verifiedMerges, 0);
  // 3. Receipt-free open PR on a stashed branch preserves parked status, and sibling open PRs on the same head branch are both shown.
  const res = classifyBoardRuns([qReject, pr1Pass], git, gh);
  assert.equal(res.activeRuns.find((r) => r.branch === 'feat/q')?.board.status, 'needs_eye');
  const openCards = res.activeRuns.filter((r) => r.branch === 'feat/parked-pr');
  assert.equal(openCards.length, 2, 'both sibling open PRs on the same head branch appear');
  assert.ok(openCards.every((r) => r.board.stashed === true && r.board.status === 'parked'), 'parked stash is never hidden by an open PR');

  // 4. Studio briefClosedReason agrees with baseCommits verified merge on an existing local branch when commit_sha is present.
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['checkout', '-q', '-b', 'feat/merged-local']);
  fs.writeFileSync(path.join(repo, 'shipped.txt'), 'done\n');
  g(['add', 'shipped.txt']);
  g(['commit', '-q', '-m', 'ship feat']);
  const commitSha = g(['rev-parse', 'HEAD']).trim();
  g(['checkout', '-q', 'main']);
  g(['merge', '-q', '--no-ff', 'feat/merged-local', '-m', 'Merge feat/merged-local']);
  const briefText = '---\nbranch: feat/merged-local\n---\n# Shipped\n';
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), briefText);
  const briefSha = crypto.createHash('sha256').update(briefText).digest('hex');
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), `${JSON.stringify({ timestamp: new Date().toISOString(), branch: 'feat/merged-local', verdict: 'PASS', rounds: 1, commit_sha: commitSha, brief_sha256: briefSha })}\n`);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const st = (await call('GET', `/api/projects/${id}/state`)).json;
  assert.equal(st.project.briefClosedReason, 'merged', 'briefClosedReason matches Board verified merge on existing local branch');
  assert.equal(st.activeRuns.length, 0);
  assert.equal(st.historyRuns[0].board.verifiedMerge, true);

  // 5. Sibling PRs sharing a head commit match the receipt's own pr_url first (PR #1 gets PASS, PR #2 stays pr_open).
  const sibSha = 'd'.repeat(40);
  const sibPass = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/sib', verdict: 'PASS', rounds: 1, pr_url: 'https://github.com/x/y/pull/1', commit_sha: sibSha };
  const sibGh = {
    status: 'ok',
    openPrs: [
      { number: 1, headRefName: 'feat/sib', title: 'PR 1', url: 'https://github.com/x/y/pull/1', state: 'OPEN', isDraft: false, headRefOid: sibSha, updatedAt: '2026-12-10T11:00:00Z' },
      { number: 2, headRefName: 'feat/sib', title: 'PR 2', url: 'https://github.com/x/y/pull/2', state: 'OPEN', isDraft: false, headRefOid: sibSha, updatedAt: '2026-12-12T11:00:00Z' },
    ],
    closedPrs: [],
  };
  const sibRes = classifyBoardRuns([sibPass], { localBranches: ['main', 'feat/sib'], baseBranch: 'main', branch: 'main', stashedBranches: [], mergedBranches: [], atBaseBranches: [] }, sibGh);
  const byPr = Object.fromEntries(sibRes.activeRuns.map((x) => [x.board.pr.number, x.board.status]));
  assert.deepEqual(byPr, { 1: 'ready', 2: 'pr_open' }, 'PR #1 binds its own PASS; newer sibling PR #2 does not steal it');
});

// ───────── PR #55 Brick B: decision-first Mission Studio UI, icons, accessibility & built-in Guide ─────────
test('[Brick B] server: an open PR whose code moved after a failed run is not counted as needing the founder (rail and Board agree)', () => {
  const runTs = '2026-12-10T10:00:00Z';
  const git = { localBranches: ['main', 'feat/fix'], baseBranch: 'main', branch: 'main', stashedBranches: [], mergedBranches: [], atBaseBranches: [], branchShas: { 'feat/fix': { sha: 'b'.repeat(40), committedAtMs: Date.parse(runTs) + 3600000 } } };
  const fail = { timestamp: runTs, branch: 'feat/fix', verdict: 'NEEDS_HUMAN', commit_sha: 'a'.repeat(40) };
  const gh = { status: 'ok', openPrs: [{ number: 55, headRefName: 'feat/fix', url: 'https://github.com/x/y/pull/55', state: 'OPEN', isDraft: false, headRefOid: 'b'.repeat(40), updatedAt: '2026-12-10T11:00:00Z' }], closedPrs: [] };
  const r = classifyBoardRuns([fail], git, gh);
  assert.deepEqual([r.activeRuns[0].board.status, r.activeRuns[0].board.codeUpdatedSinceRun], ['needs_eye', true]);
  assert.equal(r.boardSummary.needsEyeCount, 0, 'the pushed fix is calm "Updated Since Last Run"');
  const stale = classifyBoardRuns([fail], { ...git, branchShas: {} }, { ...gh, openPrs: [{ ...gh.openPrs[0], headRefOid: 'a'.repeat(40) }] });
  assert.equal(stale.boardSummary.needsEyeCount, 1, 'no newer commits: still needs the founder');
});

// ───────── Brick B round 2: reviewer blockers ─────────
test('[Brick B r2] server: an unpushed local commit never makes an unchanged PR look "Updated Since Last Run"', () => {
  const runTs = '2026-12-10T10:00:00Z';
  const sha = 'a'.repeat(40);
  const fail = { timestamp: runTs, branch: 'feat/fix', verdict: 'NEEDS_HUMAN', commit_sha: sha };
  const git = { localBranches: ['main', 'feat/fix'], baseBranch: 'main', branch: 'main', stashedBranches: [], mergedBranches: [], atBaseBranches: [],
    branchShas: { 'feat/fix': { sha: 'c'.repeat(40), committedAtMs: Date.parse(runTs) + 3600000 } } }; // newer LOCAL commit, never pushed
  const gh = { status: 'ok', openPrs: [{ number: 55, headRefName: 'feat/fix', url: 'https://github.com/x/y/pull/55', state: 'OPEN', isDraft: false, headRefOid: sha, updatedAt: '2026-12-10T11:00:00Z' }], closedPrs: [] };
  const r = classifyBoardRuns([fail], git, gh);
  assert.deepEqual([r.activeRuns[0].board.status, r.activeRuns[0].board.codeUpdatedSinceRun], ['needs_eye', false]);
  assert.equal(r.boardSummary.needsEyeCount, 1, 'GitHub head unchanged: still needs the founder');
  // A receipt without a commit sha: only a newer local tip that IS the PR's GitHub head counts.
  const noSha = { ...fail, commit_sha: undefined };
  const pushed = classifyBoardRuns([noSha], git, { ...gh, openPrs: [{ ...gh.openPrs[0], headRefOid: 'c'.repeat(40) }] });
  assert.equal(pushed.activeRuns[0].board.codeUpdatedSinceRun, true);
  assert.equal(classifyBoardRuns([noSha], git, gh).activeRuns[0].board.codeUpdatedSinceRun, false, 'local tip not on GitHub');
});

// ───────── Brick 2: native macOS folder picker (POST /api/browse-folder) — zero real Finder dialogs ─────────
// A deferred picker the test releases by hand; records every ctx it was started with.
function deferredPicker() {
  const calls = [];
  const pick = (ctx) => new Promise((resolve) => calls.push({ ctx, resolve }));
  return { calls, pick };
}
// A stand-in picker CHILD (node, not osascript) run through the real child runner the macOS picker uses.
const nodePicker = (script) => (ctx) => runFolderPickerChild({ ...ctx, command: NODE, args: ['-e', script] });

test('studio browse-folder: CSRF / Host / Origin gates, no-store, path normalization, and pickerSupported capability flag', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const configPath = path.join(base, 'studio-projects.json');
  let started = 0;
  const { call, raw, port } = await startStudio({ configPath, env, pickFolder: async () => { started++; return { path: '  /Users/me/code/app/\n' }; } });

  const noHeader = await call('POST', '/api/browse-folder', { body: {} });
  assert.equal(noHeader.status, 403);
  assert.equal(noHeader.headers.get('cache-control'), 'no-store');
  const evilOrigin = await call('POST', '/api/browse-folder', { body: {}, headers: { ...MUT, Origin: 'https://evil.example' } });
  assert.equal(evilOrigin.status, 403);
  const evilHost = await raw('POST', '/api/browse-folder', { ...MUT, Host: 'evil.example' });
  assert.equal(evilHost.res.statusCode, 403);
  assert.equal(started, 0, 'a forbidden request never opens a picker');
  assert.equal((await call('GET', '/api/browse-folder')).status, 405);
  assert.equal((await call('POST', '/api/browse-folder', { body: JSON.stringify({ x: 'y'.repeat(70 * 1024) }), headers: MUT })).status, 413);
  assert.equal(started, 0);

  const ok = await call('POST', '/api/browse-folder', { body: {}, headers: { ...MUT, Origin: `http://127.0.0.1:${port}` } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { path: '/Users/me/code/app' });
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(fs.existsSync(configPath), false, 'picking a folder never touches the registry on its own');

  const list = await call('GET', '/api/projects');
  assert.equal(list.json.pickerSupported, true);
  assert.ok(Array.isArray(list.json.projects), 'existing projects consumers keep working');

  assert.equal(normalizePickedPath('/'), '/');
  assert.equal(normalizePickedPath('///'), '/');
  assert.equal(normalizePickedPath('/a/b//\n'), '/a/b');
  assert.equal(normalizePickedPath(''), '');
});

test('studio browse-folder: pickFolder null → 501 + pickerSupported false; cancel → 200 cancelled; timeout → 504; error → 500', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const none = await startStudio({ configPath: path.join(base, 'a.json'), env, pickFolder: null });
  const r501 = await none.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.equal(r501.status, 501);
  assert.equal(r501.json.error, 'Native folder picker is only available on macOS.');
  assert.equal((await none.call('GET', '/api/projects')).json.pickerSupported, false);

  const results = [{ cancelled: true }, { timedOut: true }, { error: 'boom' }, { path: '' }];
  const s = await startStudio({ configPath: path.join(base, 'b.json'), env, pickFolder: async () => results.shift() });
  const cancel = await s.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.deepEqual([cancel.status, cancel.json], [200, { cancelled: true }]);
  const timeout = await s.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.deepEqual([timeout.status, timeout.json], [504, { error: 'Folder picker timed out.' }]);
  const err = await s.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.equal(err.status, 500);
  assert.match(err.json.error, /boom/);
  const empty = await s.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.equal(empty.status, 500);

  const thrower = await startStudio({ configPath: path.join(base, 'c.json'), env, pickFolder: async () => { throw new Error('kaboom'); } });
  const thrown = await thrower.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.equal(thrown.status, 500);
  assert.match(thrown.json.error, /kaboom/);

  // The real child runner: osascript's cancel shape (exit 1 + -128), a hung dialog (timeout), and a genuine failure.
  const viaChild = async (script, extra = {}) => {
    const st = await startStudio({ configPath: path.join(base, `${crypto.randomUUID()}.json`), env, pickFolder: nodePicker(script), ...extra });
    return st.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  };
  const childCancel = await viaChild('process.stderr.write("execution error: User canceled. (-128)\\n"); process.exit(1);');
  assert.deepEqual([childCancel.status, childCancel.json], [200, { cancelled: true }]);
  const childHang = await viaChild('setTimeout(() => {}, 60000);', { pickerTimeoutMs: 200 });
  assert.equal(childHang.status, 504);
  const childFail = await viaChild('process.stderr.write("execution error: something else (-1700)\\n"); process.exit(1);');
  assert.equal(childFail.status, 500);
  assert.match(childFail.json.error, /-1700/);
  const childOk = await viaChild('process.stdout.write("/tmp/picked/\\n");');
  assert.deepEqual([childOk.status, childOk.json], [200, { path: '/tmp/picked' }]);
});

test('studio browse-folder: single-flight — a second picker while one is open is 409, and works again once it resolves', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const d = deferredPicker();
  const { call } = await startStudio({ configPath: path.join(base, 'p.json'), env, pickFolder: d.pick });
  const first = call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  await until(() => d.calls.length === 1, 'first picker started');
  const second = await call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.deepEqual([second.status, second.json], [409, { error: 'A folder picker is already open.' }]);
  assert.equal(d.calls.length, 1, 'the rejected request never opened a second picker');
  d.calls[0].resolve({ path: '/x/one/' });
  assert.deepEqual((await first).json, { path: '/x/one' });
  const third = call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  await until(() => d.calls.length === 2, 'picker reopens after the first resolved');
  d.calls[1].resolve({ cancelled: true });
  assert.deepEqual((await third).json, { cancelled: true });
});

test('studio browse-folder: the picker gets the server childEnv() (injected env, loader vars scrubbed) — never the host process.env', async () => {
  const base = tmp();
  const hostOnly = `P000_HOST_ONLY_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  process.env[hostOnly] = 'leak';
  try {
    const env = { ...studioEnv(base), P000_INJECTED: 'kept', NODE_OPTIONS: '--no-warnings' };
    delete env[hostOnly];
    let seen;
    const { call } = await startStudio({ configPath: path.join(base, 'p.json'), env, pickFolder: async (ctx) => { seen = ctx.env; return { cancelled: true }; } });
    await call('POST', '/api/browse-folder', { body: {}, headers: MUT });
    assert.equal(seen.P000_INJECTED, 'kept');
    assert.equal(seen[hostOnly], undefined, 'host-only variables stay excluded');
    assert.equal(seen.NODE_OPTIONS, undefined, 'loader variables are scrubbed');

    // End to end through the real child runner: the spawned child sees exactly that env.
    const script = `process.stdout.write('/' + [process.env.P000_INJECTED, process.env.${hostOnly} || 'none', process.env.NODE_OPTIONS || 'none'].join('/'))`;
    const s = await startStudio({ configPath: path.join(base, 'q.json'), env, pickFolder: nodePicker(script) });
    const r = await s.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
    assert.deepEqual(r.json, { path: '/kept/none/none' });
  } finally {
    delete process.env[hostOnly];
  }
});

// A picker stand-in that spawns a long-lived grandchild sharing its stdout/stderr pipes, then records both pids.
const pickerWithGrandchild = (pidFile) => `const { spawn } = require('child_process');
const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
require('fs').writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + g.pid);
setTimeout(() => {}, 60000);`;
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code !== 'ESRCH'; } };
async function readPickerPids(pidFile) {
  await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').includes(' '), 'picker child + descendant started');
  return fs.readFileSync(pidFile, 'utf8').trim().split(' ').map(Number);
}

test('studio browse-folder: a picker timeout kills the whole process group (descendants too) and returns promptly', { skip: process.platform === 'win32' }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const pidFile = path.join(base, 'picker.pid');
  const { call } = await startStudio({ configPath: path.join(base, 'p.json'), env, pickFolder: nodePicker(pickerWithGrandchild(pidFile)), pickerTimeoutMs: 1500 });
  const t0 = Date.now();
  const pending = call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  const [pid, grandPid] = await readPickerPids(pidFile);
  const res = await pending;
  const elapsed = Date.now() - t0;
  assert.deepEqual([res.status, res.json], [504, { error: 'Folder picker timed out.' }]);
  assert.ok(elapsed < 1500 + 700, `timeout response is not held open by a descendant's pipes (took ${elapsed} ms)`);
  await until(() => !pidAlive(pid), 'picker child gone', 3000);
  await until(() => !pidAlive(grandPid), 'picker descendant gone after timeout', 3000);
});

test('studio browse-folder: close() kills an open picker child (no orphan) and refuses new pickers with 503 while shutting down', { skip: process.platform === 'win32' }, async () => {
  const base = tmp();
  const env = studioEnv(base);
  const pidFile = path.join(base, 'picker.pid');
  const a = await startStudio({ configPath: path.join(base, 'a.json'), env, pickFolder: nodePicker(pickerWithGrandchild(pidFile)) });
  const pending = a.call('POST', '/api/browse-folder', { body: {}, headers: MUT }).catch((err) => ({ error: err }));
  const [pid, grandPid] = await readPickerPids(pidFile);
  const t0 = Date.now();
  await a.studio.close();
  assert.ok(Date.now() - t0 < 5000, 'close() does not wait out the 60 s picker timeout');
  await until(() => !pidAlive(pid), 'picker child gone', 3000);
  await until(() => !pidAlive(grandPid), 'picker descendant gone (whole process group killed)', 3000);
  const res = await pending;
  if (!res.error) assert.equal(res.status, 503);

  // An injected picker that only finishes when released: close() aborts it and waits; a request arriving meanwhile is
  // 503 and never starts another picker.
  const d = deferredPicker();
  const b = await startStudio({ configPath: path.join(base, 'b.json'), env, pickFolder: d.pick });
  const inFlight = b.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  await until(() => d.calls.length === 1, 'picker started');
  const closing = b.studio.close();
  assert.equal(d.calls[0].ctx.signal.aborted, true, 'close() signals the open picker');
  const late = await b.call('POST', '/api/browse-folder', { body: {}, headers: MUT });
  assert.deepEqual([late.status, late.json], [503, { error: 'Studio is shutting down.' }]);
  assert.equal(d.calls.length, 1, 'no new picker once closed');
  d.calls[0].resolve({ path: '/too/late' });
  assert.equal((await inFlight).status, 503, 'a pick that lands during shutdown is not reported as a success');
  await closing;
});

// ───────── Brick 3: Calm Mirror — split-screen Kaizen, Cycles, Queue & Guide ─────────

test('[Brick 3] real server: Kaizen counts post-approval failures and pre-review stops honestly; the queue counts a no-stash archived brief', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const m = { model_build: 'claude-opus-5-5', model_review: 'gpt-6.3-astra' };
  const runs = [
    { timestamp: hoursAgo(9), branch: 'feat/a', verdict: 'PASS', rounds: 1, max_rounds: 2, ...m },
    { timestamp: hoursAgo(8), branch: 'feat/b', verdict: 'PR_ERROR', rounds: 1, max_rounds: 2, issue: 'gh pr create failed', ...m },
    { timestamp: hoursAgo(7), branch: 'feat/c', verdict: 'BUILDER_ERROR', rounds: 1, max_rounds: 2, issue: 'builder exited 1', ...m },
    { timestamp: hoursAgo(6), branch: 'feat/d', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: missing guard', ...m },
    { timestamp: hoursAgo(5), branch: 'feat/e', verdict: 'NEEDS_HUMAN', rounds: 1, max_rounds: 2, issue: 'reviewer policy refusal: no verdict', ...m },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  // A stopped brief archived in queue/failed/ with NO stash behind it (the queue archives briefs even with nothing to stash).
  fs.mkdirSync(path.join(repo, '.handoff', 'queue', 'failed'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.handoff', 'queue', 'failed', '03-stopped.md'), '# Stopped brief\n');
  assert.equal(g(['stash', 'list']), '', 'no stash exists');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state`)).json;
  // 5 runs = 1 approved + 1 failed after approval + 1 stopped before review + 1 caught + 1 declined: never conflated.
  const f = st.kaizen.funnel;
  assert.deepEqual([f.started, f.approved, f.post_review_failed, f.stopped_before_review, f.caught_by_reviewer, f.refused_by_reviewer], [5, 1, 1, 1, 1, 1]);
  assert.deepEqual([st.queue.pending.length, st.queue.failedCount], [2, 1]);
});

// ── v2.6 Brick 1: honest allowlisted Sync reasons + Kaizen-aligned cycle metrics ──

test('v2.6 sanitizedGitEnv: strips repo/index/config-injection overrides (case-insensitively), keeps hermetic config isolation', () => {
  const out = sanitizedGitEnv({
    PATH: '/usr/bin', GIT_CONFIG: '/x/other-config', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/idx', GIT_OBJECT_DIRECTORY: '/o',
    GIT_CONFIG_PARAMETERS: "'core.pager=evil'", GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.pager', git_config_value_0: 'evil',
    GIT_CONFIG_GLOBAL: '/hermetic/gitconfig', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test',
  });
  for (const k of ['GIT_CONFIG', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'git_config_value_0']) {
    assert.equal(k in out, false, k);
  }
  assert.equal(out.GIT_CONFIG_GLOBAL, '/hermetic/gitconfig');
  assert.equal(out.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(out.GIT_AUTHOR_NAME, 'Test');
  assert.equal(out.PATH, '/usr/bin');
});

test('v2.6 plainSyncReason: curated, allowlisted plain-English reasons — never raw Git text or arbitrary branch names', () => {
  const dirty = 'ERROR: uncommitted changes exist in /Users/alice/repo. Commit/stash them before sync.';
  assert.equal(plainSyncReason(dirty, { dirtyFileCount: 1, branch: 'main' }), '1 unsaved file on main — commit or stash it first.');
  assert.equal(plainSyncReason(dirty, { dirtyFileCount: 2, branch: 'master' }), '2 unsaved files on master — commit or stash them first.');
  assert.equal(plainSyncReason(dirty, { dirtyFileCount: 2, branch: 'Main' }), '2 unsaved files on your current branch — commit or stash them first.');
  assert.equal(plainSyncReason(dirty, { dirtyFileCount: 1, branch: 'MASTER' }), '1 unsaved file on your current branch — commit or stash it first.');
  const secret = plainSyncReason(dirty, { dirtyFileCount: 2, branch: 'feat/secret-token-xyz' });
  assert.equal(secret, '2 unsaved files on your current branch — commit or stash them first.');
  assert.doesNotMatch(secret, /secret|token|xyz|alice/);
  assert.equal(plainSyncReason(dirty), 'You have unsaved changes — commit or stash them first.');
  assert.equal(plainSyncReason(dirty, { dirtyFileCount: 0 }), 'You have unsaved changes — commit or stash them first.');
  assert.equal(plainSyncReason(dirty, { dirtyFileCount: 1.5, branch: 'main' }), 'You have unsaved changes — commit or stash them first.');

  assert.equal(plainSyncReason('ERROR: no local main or master branch found in /r.'), 'No local main or master branch was found in this repository.');
  assert.equal(plainSyncReason('ERROR: git fetch --prune origin failed: fatal: unable to access'), 'Could not fetch updates from origin — check your internet connection or remote sign-in.');

  assert.equal(plainSyncReason('ERROR: git checkout main failed: error: x'), 'Could not switch to main safely — check for conflicting local edits.');
  assert.equal(plainSyncReason('ERROR: git checkout master failed: error: x'), 'Could not switch to master safely — check for conflicting local edits.');
  assert.equal(plainSyncReason('ERROR: git checkout failed: error: x'), 'Could not switch to your base branch safely — check for conflicting local edits.');
  assert.equal(plainSyncReason('ERROR: git checkout feat/foo failed: error: x'), 'Could not switch to your base branch safely — check for conflicting local edits.');

  const pull = (b, msg) => `ERROR: git pull --ff-only origin${b ? ` ${b}` : ''} failed (diverged? nothing was reset or merged): ${msg}`;
  const ffMain = 'Could not fast-forward main from origin — check your connection, sign-in, or Git history.';
  assert.equal(plainSyncReason(pull('main', 'fatal: unable to access')), ffMain);
  assert.equal(plainSyncReason(pull('master', 'fatal: unable to access')), 'Could not fast-forward master from origin — check your connection, sign-in, or Git history.');
  assert.equal(plainSyncReason(pull('', 'fatal: unable to access')), 'Could not fast-forward your base branch from origin — check your connection, sign-in, or Git history.');
  assert.equal(plainSyncReason(pull('main', "fatal: Authentication failed for 'https://example.com/r.git/'")), ffMain);
  assert.equal(plainSyncReason(pull('main', 'From /projects/non-fast-forward')), ffMain, 'a remote-info first line is inconclusive — never divergence');
  assert.equal(plainSyncReason(pull('main', '')), ffMain, 'the runner wrapper "(diverged? …)" alone never means divergence');
  assert.equal(plainSyncReason(pull('main', 'fatal: Not possible to fast-forward, aborting.')), 'Your local main branch has diverged from origin — resolve it in Git before syncing.');
  assert.equal(plainSyncReason(pull('', 'fatal: Not possible to fast-forward, aborting.')), 'Your local base branch has diverged from origin — resolve it in Git before syncing.');

  assert.equal(plainSyncReason('ERROR: target is not inside a Git work tree: /x'), 'This folder is not a Git repository root, so Sync could not run.');
  assert.equal(plainSyncReason('ERROR: sync requires the repository root, not a subdirectory: /x'), 'This folder is not a Git repository root, so Sync could not run.');
  assert.equal(plainSyncReason('ERROR: target is a symlink (refusing to follow): /x'), 'This project folder is missing or is a symbolic link, so Sync did not run.');

  // Timeout precedence: partial output never hides a timeout.
  assert.equal(plainSyncReason('ERROR: uncommitted changes exist in /r', { dirtyFileCount: 1, branch: 'main' }, { error: 'timed out after 30s' }),
    'Sync timed out before finishing — check your repository status or try again in a moment.');
  assert.equal(plainSyncReason('', null, { error: 'spawn ENOENT' }), 'Sync could not start on this machine — open Developer View for details.');

  const leaky = 'ERROR: something odd https://ghp_secret123@example.com/org/repo.git at /Users/alice/My Private Repo/file.txt';
  const fb = plainSyncReason(leaky);
  assert.equal(fb, 'Sync stopped before finishing — open Developer View for the full Git message.');
  for (const s of ['ghp_secret123', 'example.com', 'alice', 'Private', 'file.txt']) assert.equal(fb.includes(s), false, s);
});

test('v2.6 studio sync (real git): honest reason for clean, dirty (distinct files), same-path delete+recreate, and a poisoned inherited GIT_INDEX_FILE', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  fs.writeFileSync(path.join(repo, 'f.txt'), 'f\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'add f']);
  const poisonedEnv = { ...env, GIT_INDEX_FILE: path.join(base, 'poisoned-index') };
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env: poisonedEnv });
  const id = projectId(repo);
  const sync = async () => {
    const r = await call('POST', `/api/projects/${id}/sync`, { headers: MUT });
    assert.equal(r.status, 200);
    return r.json;
  };

  const clean = await sync();
  assert.equal(clean.ok, true, clean.output);
  assert.equal(clean.reason, null);
  assert.equal(fs.existsSync(poisonedEnv.GIT_INDEX_FILE), false, 'the inherited index override is never used');

  fs.mkdirSync(path.join(repo, 'sub'));
  fs.writeFileSync(path.join(repo, 'sub', 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(repo, 'sub', 'b.txt'), 'b\n');
  const two = await sync();
  assert.equal(two.ok, false);
  assert.equal(two.reason, '2 unsaved files on main — commit or stash them first.');
  fs.rmSync(path.join(repo, 'sub'), { recursive: true });

  g(['rm', '-q', 'f.txt']);
  fs.writeFileSync(path.join(repo, 'f.txt'), 'recreated\n');
  const same = await sync();
  assert.equal(same.ok, false);
  assert.equal(same.reason, '1 unsaved file on main — commit or stash it first.', 'staged deletion + untracked re-creation is 1 file');
  assert.equal(fs.existsSync(poisonedEnv.GIT_INDEX_FILE), false);

  // Distinct branch with trailing Unicode NBSP (`main\u00A0`) must NEVER be trimmed into `main`.
  g(['reset', '-q', '--hard', 'HEAD']);
  g(['checkout', '-q', '-b', 'main\u00A0']);
  fs.writeFileSync(path.join(repo, 'nbsp.txt'), 'x\n');
  const nbsp = await sync();
  assert.equal(nbsp.ok, false);
  assert.equal(nbsp.reason, '1 unsaved file on your current branch — commit or stash it first.');
});

test('v2.6 studio sync: close() during failed-Sync diagnostics reaps the tracked git child', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'd\n');
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8', env }).stdout.trim();
  assert.ok(realGit, 'git on PATH');
  const shim = path.join(base, 'shim');
  fs.mkdirSync(shim);
  const marker = path.join(base, 'diag-pid');
  // Delegates to real git, except the diagnostic `status --porcelain=v1` which records its pid and hangs.
  fake(shim, 'git', [
    `if (args.includes('--porcelain=v1')) { require('node:fs').writeFileSync(${JSON.stringify(marker)}, String(process.pid)); setInterval(() => {}, 1000); }`,
    `else { const r = require('node:child_process').spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' }); process.exit(r.status ?? 1); }`,
  ].join('\n'));
  const shimEnv = { ...env, PATH: `${shim}${path.delimiter}${env.PATH}` };
  const { studio, call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env: shimEnv });
  const pending = call('POST', `/api/projects/${projectId(repo)}/sync`, { headers: MUT }).catch((err) => ({ error: err }));
  let pid = 0;
  for (const deadline = Date.now() + 20000; !pid && Date.now() < deadline; ) {
    pid = fs.existsSync(marker) ? Number(fs.readFileSync(marker, 'utf8')) : 0;
    if (!pid) await sleep(25);
  }
  assert.ok(pid > 0, 'the diagnostic git child started');
  const t0 = Date.now();
  await studio.close();
  assert.ok(Date.now() - t0 < 4000, 'close() kills the diagnostic child instead of waiting for its 5 s timeout');
  const alive = (() => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  })();
  assert.equal(alive, false, 'the diagnostic child is gone after close()');
  const r = await pending;
  if (!r.error && r.json) {
    assert.equal(r.json.ok, false);
    assert.equal(r.json.reason, 'You have unsaved changes — commit or stash them first.', 'an interrupted status run never yields a count');
  }
});

test('v2.6 buildReviews: real NEEDS_HUMAN receipts — Studio all-time funnel matches Weekly Kaizen exactly', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const ts = (h) => new Date(Date.now() - h * 3600000).toISOString();
  const runs = [
    { timestamp: ts(6), branch: 'feat/a', verdict: 'PASS', rounds: 1, max_rounds: 2 },
    { timestamp: ts(5), branch: 'feat/b', verdict: 'PASS', rounds: 2, max_rounds: 2 },
    { timestamp: ts(4), branch: 'feat/c', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: missing input guard' },
    { timestamp: ts(3), branch: 'feat/d', verdict: 'BUILDER_ERROR', rounds: 1, max_rounds: 2, issue: 'builder crashed' },
    { timestamp: ts(2), branch: 'feat/e', verdict: 'PR_ERROR', rounds: 1, max_rounds: 2, issue: 'gh pr create failed' },
    { timestamp: ts(1), branch: 'feat/f', verdict: 'NEEDS_HUMAN', rounds: 1, max_rounds: 2, issue: 'reviewer policy refusal (exit 0 without VERDICT)' },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const st = (await call('GET', `/api/projects/${projectId(repo)}/state`)).json;
  const allTime = st.reviews.allTime;
  assert.equal(allTime.totalRuns, 6);
  assert.equal(allTime.passCount, 2);
  assert.equal(allTime.reviewedCount, 5);
  assert.equal(allTime.approvedTry1, 1);
  assert.equal(allTime.firstTryPassRate, 20);
  assert.equal(allTime.caughtByReviewer, 1);
  assert.equal(allTime.stoppedBeforeReview, 1);
  const { funnel } = analyzeKaizen(repo, { all: true, env });
  assert.equal(allTime.reviewedCount, funnel.reached_reviewer);
  assert.equal(allTime.approvedTry1, funnel.approved_try1);
  assert.equal(allTime.caughtByReviewer, funnel.caught_by_reviewer);
  assert.equal(allTime.stoppedBeforeReview, funnel.stopped_before_review);
});

// ── Mission Studio v2.7 backend data (Brick 1): logo, future tasks, statusOk, resolved history ──────────────────────

test('[S0] v2.7 logo API: 200 inert SVG with CSP sandbox / nosniff / no-store, hasLogo on list + state', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>\n';
  fs.mkdirSync(path.join(repo, 'assets'));
  fs.writeFileSync(path.join(repo, 'assets', 'logo.svg'), svg);
  const configPath = path.join(base, 'cfg', 'studio-projects.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const id = projectId(repo);

  const logo = await call('GET', `/api/projects/${id}/logo`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal(logo.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(logo.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(logo.headers.get('cache-control'), 'no-store');
  assert.equal(logo.buf.toString('utf8'), svg, 'raw bytes, unmodified');

  const list = await call('GET', '/api/projects');
  assert.equal(list.json.projects[0].hasLogo, true);
  const st = await call('GET', `/api/projects/${id}/state`);
  assert.equal(st.json.project.hasLogo, true);
  assert.equal((await call('GET', '/api/projects/ffffffffffff/logo')).status, 404, 'unknown project id');
});

test('[S0] v2.7 logo API fails closed: missing, symlinked dir/file, hard link, FIFO, oversized, swap races → 404 + hasLogo false', async (t) => {
  const { safeRepoLogo, MAX_LOGO_BYTES } = await import('../lib/studio.mjs');
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const assets = path.join(repo, 'assets');
  const logoPath = path.join(assets, 'logo.svg');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const configPath = path.join(base, 'cfg', 'studio-projects.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const id = projectId(repo);
  const expect404 = async (why) => {
    const r = await call('GET', `/api/projects/${id}/logo`);
    assert.equal(r.status, 404, why);
    assert.match(r.headers.get('content-type'), /^application\/json/, why);
    assert.equal(r.json.error, 'logo not found', why);
    assert.equal(r.headers.get('content-security-policy'), null, `${why}: no SVG headers on 404`);
    assert.equal((await call('GET', '/api/projects')).json.projects[0].hasLogo, false, why);
    assert.equal((await call('GET', `/api/projects/${id}/state`)).json.project.hasLogo, false, why);
  };
  const reset = () => fs.rmSync(assets, { recursive: true, force: true });

  await expect404('no assets/ directory');
  fs.mkdirSync(assets);
  await expect404('assets/ without logo.svg');

  // Symlinked assets/ pointing outside the repo.
  reset();
  const outside = path.join(base, 'outside-assets');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'logo.svg'), svg);
  fs.symlinkSync(outside, assets);
  await expect404('symlinked assets/ directory');

  // Symlinked logo.svg (even to a file inside the repo).
  reset();
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'real.svg'), svg);
  fs.symlinkSync(path.join(assets, 'real.svg'), logoPath);
  await expect404('symlinked logo.svg');

  // Hard link (nlink > 1): the bytes could be another file anywhere on the same volume.
  reset();
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(base, 'secret.svg'), svg);
  fs.linkSync(path.join(base, 'secret.svg'), logoPath);
  assert.ok(fs.statSync(logoPath).nlink > 1);
  await expect404('hard-linked logo.svg');

  // logo.svg is a directory (non-regular).
  reset();
  fs.mkdirSync(logoPath, { recursive: true });
  await expect404('logo.svg is a directory');

  // FIFO: never blocks the server (pre-open lstat rejects it; O_NONBLOCK is the second line of defence).
  reset();
  fs.mkdirSync(assets);
  const fifo = spawnSync('mkfifo', [logoPath]);
  if (fifo.status === 0) {
    const started = Date.now();
    await expect404('FIFO logo.svg');
    assert.ok(Date.now() - started < 5000, 'FIFO never blocks the request');
  } else t.diagnostic('mkfifo unavailable: FIFO case skipped');

  // Size cap: exactly 64 KiB is served, 64 KiB + 1 is refused.
  reset();
  fs.mkdirSync(assets);
  const fill = (n) => Buffer.concat([Buffer.from('<svg>'), Buffer.alloc(n - 11, 0x20), Buffer.from('</svg>')]);
  fs.writeFileSync(logoPath, fill(MAX_LOGO_BYTES));
  assert.equal(fs.statSync(logoPath).size, 64 * 1024);
  assert.equal((await call('GET', `/api/projects/${id}/logo`)).status, 200, 'exactly 64 KiB is allowed');
  fs.writeFileSync(logoPath, fill(MAX_LOGO_BYTES + 1));
  await expect404('64 KiB + 1 byte');

  // Replacement races: each safeRepoLogo call lstat's assets/ and logo.svg exactly twice (pre-open check, then the
  // post-open re-check). Reporting a different dev/ino on one of those calls simulates a swap at that moment ⇒ null,
  // never bytes, and the HTTP surface stays fail-closed (logo 404 + hasLogo false on BOTH the list and state).
  fs.writeFileSync(logoPath, svg);
  assert.equal(safeRepoLogo(repo)?.toString(), svg, 'baseline: readable');
  const ok = await call('GET', `/api/projects/${id}/logo`);
  assert.deepEqual([ok.status, ok.buf.toString('utf8')], [200, svg], 'baseline: served');
  assert.equal((await call('GET', '/api/projects')).json.projects[0].hasLogo, true, 'baseline: list hasLogo');
  assert.equal((await call('GET', `/api/projects/${id}/state`)).json.project.hasLogo, true, 'baseline: state hasLogo');
  const realLstat = fs.lstatSync;
  // phase 1 swaps the pre-open lstat (odd calls); phase 0 swaps the post-open re-check (even calls) of `target`.
  const swapAt = (target, phase) => {
    let n = 0;
    return (p, ...rest) => {
      const st = realLstat(p, ...rest);
      if (path.resolve(String(p)) !== target || ++n % 2 !== phase) return st;
      return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ino: st.ino + 1 });
    };
  };
  const races = [
    [assets, 0, 'assets/ directory replaced after open'],
    [logoPath, 0, 'logo.svg replaced after open'],
    [logoPath, 1, 'logo.svg replaced between the pre-open check and open (opened fd ≠ checked file)'],
  ];
  for (const [target, phase, why] of races) {
    const m = t.mock.method(fs, 'lstatSync', swapAt(target, phase));
    try {
      assert.equal(safeRepoLogo(repo), null, why);
      await expect404(why);
    } finally {
      m.mock.restore();
    }
  }
  assert.equal(safeRepoLogo(repo)?.toString(), svg, 'restored: readable again');
  assert.equal((await call('GET', `/api/projects/${id}/logo`)).status, 200, 'restored: served again');
  assert.equal(safeRepoLogo(path.join(base, 'does-not-exist')), null);
  assert.equal(safeRepoLogo(''), null);
});

test('v2.7 parseFutureTasks: active section only, indented items, Markdown stripped, 8 / 4 / 160-char caps, missing file', async () => {
  const { parseFutureTasks } = await import('../lib/studio.mjs');
  const repo = tmp();
  assert.deepEqual(parseFutureTasks(repo), { open: [], done: [] }, 'missing TASKS.md');
  const long = 'x'.repeat(300);
  fs.writeFileSync(path.join(repo, 'TASKS.md'), [
    '# Tasks',
    '- [ ] preamble item is not in a section',
    '',
    '## Active · v2.7 Calm Cockpit',
    '- [ ] Ship the `logo` endpoint',
    '  - [ ] Indented template item with [a link](https://example.com/x)',
    '    - [x] Deeply indented **done** item',
    '- [X] Upper-case done',
    '- not a checkbox',
    `- [ ] ${long}`,
    ...Array.from({ length: 10 }, (_, i) => `- [ ] open ${i}`),
    ...Array.from({ length: 6 }, (_, i) => `- [x] done ${i}`),
    '## Backlog',
    '- [ ] backlog item must never appear',
    '- [x] backlog done must never appear',
  ].join('\n'));
  const ft = parseFutureTasks(repo);
  assert.equal(ft.open.length, 8, 'capped at 8 open');
  assert.equal(ft.done.length, 4, 'capped at 4 done');
  assert.equal(ft.open[0], 'Ship the logo endpoint', 'backticks stripped');
  assert.equal(ft.open[1], 'Indented template item with a link', '[text](url) → text');
  assert.equal(ft.done[0], 'Deeply indented **done** item');
  assert.equal(ft.done[1], 'Upper-case done');
  assert.ok(ft.open[2].length <= 160 && ft.open[2].startsWith('xxx'), '160-char cap');
  assert.ok([...ft.open, ...ft.done].every((s) => !/\n|`|\]\(|backlog|preamble/.test(s)));

  fs.writeFileSync(path.join(repo, 'TASKS.md'), '# Tasks\n\n## Next Up\n\n## Later\n- [ ] later\n');
  assert.deepEqual(parseFutureTasks(repo), { open: ['later'], done: [] }, 'a blank first section never hides a later open task');
  fs.writeFileSync(path.join(repo, 'TASKS.md'), '# Tasks\n\n## Next Up\n\n## Done\n- [x] old\n');
  assert.deepEqual(parseFutureTasks(repo), { open: [], done: [] }, 'nothing open anywhere: Done items are never borrowed');

  const elsewhere = tmp();
  fs.writeFileSync(path.join(elsewhere, 'TASKS.md'), '## Leak\n- [ ] outside item\n');
  fs.rmSync(path.join(repo, 'TASKS.md'));
  fs.symlinkSync(path.join(elsewhere, 'TASKS.md'), path.join(repo, 'TASKS.md'));
  assert.deepEqual(parseFutureTasks(repo), { open: [], done: [] }, 'a symlinked TASKS.md is never followed');

  // ReDoS regression: pathological unmatched `[` and `[a](` 64 KiB checklist lines stay linear O(n) and never freeze Studio.
  fs.rmSync(path.join(repo, 'TASKS.md'));
  fs.writeFileSync(path.join(repo, 'TASKS.md'), [
    '## Active',
    `- [ ] ${'['.repeat(64 * 1024)}`,
    `- [ ] ${'[x]('.repeat(16 * 1024)}`,
    `- [ ] Keep [Link A](https://a.test) and [Link B](https://b.test) clean`,
  ].join('\n'));
  const t0 = performance.now();
  const fast = parseFutureTasks(repo);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 150, `64 KiB pathological checklist must parse linearly (took ${elapsedMs.toFixed(1)}ms)`);
  assert.equal(fast.open.length, 3);
  assert.equal(fast.open[0].length, 160);
  assert.equal(fast.open[1].length, 160);
  assert.equal(fast.open[2], 'Keep Link A and Link B clean');
});

test('S2h active section: finished and Done sections are passed over by both activeTask and futureTasks', async () => {
  const { parseFutureTasks } = await import('../lib/studio.mjs');
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const read = async (...lines) => {
    fs.writeFileSync(path.join(repo, 'TASKS.md'), ['# Tasks', '', ...lines, ''].join('\n'));
    const { json } = await call('GET', `/api/projects/${projectId(repo)}/state`);
    assert.deepEqual(json.futureTasks, parseFutureTasks(repo));
    return [json.activeTask, json.futureTasks.open, json.futureTasks.done];
  };
  const wave = ['## v2.5 Wave', '- [x] shipped'];
  const queue = ['## Active Queue', '- [x] started', '- [ ] next brick'];
  assert.deepEqual(await read(...wave, ...queue, '## Done', '- [x] old'), ['Active Queue', ['next brick'], ['started']]);
  assert.deepEqual(await read('## DONE', '- [ ] never picked', ...queue), ['Active Queue', ['next brick'], ['started']]);
  assert.deepEqual(await read('## Done', '- [x] old', ...wave, '## Later', '- [x] also shipped'), ['v2.5 Wave', [], ['shipped']], 'nothing open: first section that is not Done');
  for (const body of ['- plain bullet', 'Some prose.', '### Notes']) {
    assert.deepEqual(await read('## Now', body, ...queue), ['Active Queue', ['next brick'], ['started']], `"${body}" never hides a later open task`);
  }
  assert.deepEqual(await read('## Now', '- plain bullet', ...wave), ['Now', [], []], 'nothing open anywhere: the first section stands');
  assert.deepEqual(await read('## Now', '', ...queue), ['Active Queue', ['next brick'], ['started']], 'a blank first section never hides a later open task');
  assert.deepEqual(await read('## Done', '- [x] old'), [null, [], []]);
});

test('v2.7 state API: futureTasks from the live TASKS.md and a truthful git.statusOk', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  fs.writeFileSync(path.join(repo, 'TASKS.md'), '# Tasks\n\n## Now\n- [ ] first `thing`\n- [x] shipped\n\n## Later\n- [ ] nope\n');
  const configPath = path.join(base, 'cfg', 'studio-projects.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const st = await call('GET', `/api/projects/${projectId(repo)}/state`);
  assert.deepEqual(st.json.futureTasks, { open: ['first thing'], done: ['shipped'] });
  assert.equal(st.json.git.statusOk, true);
  assert.equal(st.json.project.statusOk, true);
  assert.equal(st.json.activeTask, 'Now', 'existing activeTask unchanged');
  assert.equal((await call('GET', '/api/projects')).json.projects[0].statusOk, true);
});

test('v2.7 gitInfoAsync.statusOk: true on a real repo, false when git status fails or the repo is never validated', async () => {
  const { gitInfoAsync } = await import('../lib/studio.mjs');
  const { gitAsync } = await import('../lib/runner.mjs');
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const root = fs.realpathSync(repo);
  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'x');
  const real = await gitInfoAsync(root, env);
  assert.equal(real.statusOk, true);
  assert.equal(real.dirtyCount, 1);
  const failStatus = (cwd, args, opts) => (args[0] === 'status'
    ? Promise.resolve({ status: 128, stdout: '', stderr: 'fatal: simulated' })
    : gitAsync(cwd, args, opts));
  const failed = await gitInfoAsync(root, env, failStatus);
  assert.equal(failed.statusOk, false, 'a failed status is never a clean tree');
  assert.equal(failed.dirtyCount, 0);
  const errored = await gitInfoAsync(root, env, (cwd, args, opts) => (args[0] === 'status'
    ? Promise.resolve({ error: new Error('spawn timeout'), status: null, stdout: '', stderr: '' })
    : gitAsync(cwd, args, opts)));
  assert.equal(errored.statusOk, false);
  const notRepo = await gitInfoAsync(tmp(), env);
  assert.equal(notRepo.statusOk, false, 'early validation return');
  assert.equal(notRepo.branch, null);
});

test('[S1] v2.7 classifyBoardRuns: additive board.resolved on archived failures; routing + boardSummary keys unchanged', () => {
  const sha = 'abc1234def';
  const head = `${sha}${'0'.repeat(30)}`;
  const gh = {
    status: 'ok',
    openPrs: [],
    closedPrs: [
      { number: 5, headRefName: 'feat/merged-fail', url: 'https://github.com/x/y/pull/5', state: 'MERGED', mergedAt: '2026-12-11T10:00:00Z', updatedAt: '2026-12-11T10:00:00Z', headRefOid: head },
      // Newer closed-but-unmerged PR sharing the head commit: board.pr points here, the label must NOT.
      { number: 9, headRefName: 'feat/merged-fail', url: 'https://github.com/x/y/pull/9', state: 'CLOSED', mergedAt: null, updatedAt: '2026-12-15T10:00:00Z', headRefOid: head },
    ],
  };
  const git = {
    localBranches: ['main', 'feat/merged-fail', 'feat/red', 'feat/still-red'], baseBranch: 'main', branch: 'main',
    stashedBranches: [], mergedBranches: [], atBaseBranches: [], baseCommits: new Set(),
  };
  const runs = [
    { timestamp: '2026-12-14T10:00:00Z', branch: 'feat/red', verdict: 'PASS', title: 'Red then green' },
    { timestamp: '2026-12-13T10:00:00Z', branch: 'feat/still-red', verdict: 'NEEDS_HUMAN', title: 'Still red' },
    { timestamp: '2026-12-12T10:00:00Z', branch: 'feat/gone-fail', verdict: 'REVIEW_FAIL', title: 'Pruned failure' },
    { timestamp: '2026-12-12T09:00:00Z', branch: 'feat/brief-changed', verdict: 'QUEUE_BRIEF_CHANGED', title: 'Brief changed' },
    { timestamp: '2026-12-12T08:00:00Z', branch: 'feat/stopped', verdict: 'STOPPED', title: 'Stopped' },
    { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/merged-fail', verdict: 'NEEDS_HUMAN', commit_sha: sha, title: 'Merged after failure' },
    { timestamp: '2026-12-09T10:00:00Z', branch: 'feat/red', verdict: 'REVIEW_FAIL', title: 'Old red' },
    { timestamp: '2026-12-08T10:00:00Z', branch: 'feat/still-red', verdict: 'REVIEW_FAIL', title: 'Old still red' },
    { timestamp: '2026-12-07T10:00:00Z', branch: 'feat/red', verdict: 'STOPPED', title: 'Old stopped' },
  ];
  const out = classifyBoardRuns(runs, git, gh);
  const h = Object.fromEntries(out.historyRuns.map((r) => [r.title, r]));
  const a = Object.fromEntries(out.activeRuns.map((r) => [r.title, r]));

  // Routing unchanged.
  assert.deepEqual(Object.keys(a).sort(), ['Red then green', 'Still red']);
  assert.deepEqual(Object.keys(h).sort(), ['Brief changed', 'Merged after failure', 'Old red', 'Old still red', 'Old stopped', 'Pruned failure', 'Stopped']);
  assert.deepEqual(Object.keys(out.boardSummary), ['activeCount', 'needsEyeCount', 'readyCount', 'openPrCount', 'historyCount']);
  assert.deepEqual({ ...out.boardSummary }, { activeCount: 2, needsEyeCount: 1, readyCount: 0, openPrCount: 0, historyCount: 7 });

  const m = h['Merged after failure'].board;
  assert.deepEqual([m.closedReason, m.verifiedMerge, m.pr.number], ['merged', true, 9], 'board.pr is the newer closed PR');
  assert.deepEqual([m.resolved, m.resolvedLabel], [true, 'Resolved · PR #5'], 'label binds only to the MERGED PR that proved the merge');
  const pruned = h['Pruned failure'].board;
  assert.deepEqual([pruned.closedReason, pruned.resolved, pruned.resolvedLabel], ['closed_local', true, 'Resolved']);
  const brief = h['Brief changed'].board;
  assert.deepEqual([brief.closedReason, brief.resolved, brief.resolvedLabel], ['closed_local', false, null], 'a preflight rejection on an absent branch is never resolved');
  assert.deepEqual([h.Stopped.board.status, h.Stopped.board.resolved], ['paused', false]);
  assert.deepEqual([h['Old red'].board.mode, h['Old red'].board.resolved, h['Old red'].board.resolvedLabel], ['superseded', true, 'Resolved'], 'superseded by a PASS');
  assert.deepEqual([h['Old still red'].board.mode, h['Old still red'].board.resolved, h['Old still red'].board.resolvedLabel], ['superseded', false, null], 'newest run still failing');
  assert.equal(h['Old stopped'].board.resolved, false, 'paused verdicts are never "resolved"');
  for (const r of out.activeRuns) assert.equal('resolved' in r.board, false, 'Active items are untouched');

  // A merged PASS (proven locally, commit on base) is not a red → green story.
  const localGit = { ...git, baseCommits: new Set([head]) };
  const pass = { timestamp: '2026-12-10T10:00:00Z', branch: 'feat/merged-fail', verdict: 'PASS', commit_sha: sha };
  const passOut = classifyBoardRuns([pass], localGit, {}).historyRuns[0].board;
  assert.deepEqual([passOut.closedReason, passOut.resolved, passOut.resolvedLabel], ['merged', false, null]);
  // Without GitHub the merged failure is unprovable: it stays Active (routing unchanged, nothing marked resolved).
  assert.equal(classifyBoardRuns([runs[5]], git, { status: 'unavailable' }).activeRuns[0].board.status, 'needs_eye');

  // A superseded QUEUE_BRIEF_CHANGED preflight rejection is never "resolved", even when a later run on the same (now
  // absent) branch PASSed; an ordinary superseded failure in the same situation still is.
  const superseded = classifyBoardRuns([
    { timestamp: '2026-12-16T10:00:00Z', branch: 'feat/brief-later', verdict: 'PASS', title: 'Later green' },
    { timestamp: '2026-12-15T10:00:00Z', branch: 'feat/brief-later', verdict: 'QUEUE_BRIEF_CHANGED', title: 'Old brief reject' },
    { timestamp: '2026-12-14T10:00:00Z', branch: 'feat/brief-later', verdict: 'REVIEW_FAIL', title: 'Old review fail' },
  ], git, gh);
  const sh = Object.fromEntries(superseded.historyRuns.map((r) => [r.title, r.board]));
  assert.deepEqual([sh['Old brief reject'].mode, sh['Old brief reject'].resolved, sh['Old brief reject'].resolvedLabel], ['superseded', false, null], 'brief rejection never resolved');
  assert.deepEqual([sh['Old review fail'].mode, sh['Old review fail'].resolved, sh['Old review fail'].resolvedLabel], ['superseded', true, 'Resolved']);
  assert.deepEqual(Object.keys(superseded.boardSummary), ['activeCount', 'needsEyeCount', 'readyCount', 'openPrCount', 'historyCount']);
});

// ───────── v2.7 Live Engine: fail-closed reader, loopback SSE, safe-DOM tab ─────────
const livePulse = (over = {}) => ({
  schema: 1, active: true, phase: 'sandbox_verify', branch: 'feat/live', brief: 'Live Brick', brief_lines: 12, round: 2, max_rounds: 2,
  model_build: 'opus', model_review: 'gpt-6.3-astra', sandbox: 'srt', sandbox_checks: { check: true, tests: null },
  started_at: new Date(Date.now() - 65_000).toISOString(), updated_at: new Date().toISOString(), verdict: null, pr_url: null,
  queue: { index: 2, total: 3, items: [{ name: 'One', status: 'done' }, { name: 'Two', status: 'running' }, { name: 'Three', status: 'pending' }] },
  stream: ['BUILD   claude -p (round 2/2)', 'leaked OPENAI_API_KEY=sk-abcdefghijklmnop and ghp_ABCDEFGHIJKLMNOP1234'],
  ...over,
});
const writePulse = (repo, obj) => fs.writeFileSync(path.join(repo, '.handoff', 'live-state.json'), typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj));

test('v2.7 readLiveState: normalized + re-scrubbed, fail-closed on symlink / > 128 KB / invalid UTF-8 / bad JSON, stale after 65 min', () => {
  const base = tmp();
  const repo = path.join(base, 'r');
  fs.mkdirSync(path.join(repo, '.handoff'), { recursive: true });
  assert.equal(readLiveState(repo), null, 'absent file → null');
  writePulse(repo, livePulse());
  const ok = readLiveState(repo);
  assert.equal(ok.active, true);
  assert.equal(ok.phase, 'sandbox_verify');
  assert.equal(ok.stale, false);
  assert.deepEqual(ok.queue.items.map((i) => i.status), ['done', 'running', 'pending']);
  const text = ok.stream.join('\n');
  assert.doesNotMatch(text, /sk-abcdefghijklmnop|ghp_ABCDEFGHIJKLMNOP1234/, 'a hand-edited file can never leak a token to the UI');
  assert.match(text, /OPENAI_API_KEY=\*\*\*/);

  // Stale: an active pulse not refreshed for > 65 minutes is reported inactive.
  writePulse(repo, livePulse({ updated_at: new Date(Date.now() - 66 * 60_000).toISOString() }));
  const stale = readLiveState(repo);
  assert.equal(stale.active, false);
  assert.equal(stale.stale, true);
  writePulse(repo, livePulse({ updated_at: new Date(Date.now() - 64 * 60_000).toISOString() }));
  assert.equal(readLiveState(repo).active, true, '64 minutes is still live');

  // > 128 KB, invalid UTF-8, malformed JSON, wrong schema, non-object → null.
  writePulse(repo, JSON.stringify(livePulse({ stream: ['x'.repeat(MAX_LIVE_STATE_BYTES)] })));
  assert.equal(readLiveState(repo), null, '> 128 KB');
  writePulse(repo, Buffer.concat([Buffer.from('{"schema":1,"brief":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')]));
  assert.equal(readLiveState(repo), null, 'invalid UTF-8');
  writePulse(repo, '{"schema":1,');
  assert.equal(readLiveState(repo), null, 'malformed JSON');
  writePulse(repo, JSON.stringify({ ...livePulse(), schema: 2 }));
  assert.equal(readLiveState(repo), null, 'unknown schema');
  writePulse(repo, '[1,2]');
  assert.equal(readLiveState(repo), null, 'non-object');

  // Symlinked file, then a symlinked .handoff/ directory.
  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, JSON.stringify(livePulse()));
  fs.rmSync(path.join(repo, '.handoff', 'live-state.json'));
  fs.symlinkSync(outside, path.join(repo, '.handoff', 'live-state.json'));
  assert.equal(readLiveState(repo), null, 'symlinked live-state.json');
  const repo2 = path.join(base, 'r2');
  fs.mkdirSync(repo2);
  const realHandoff = path.join(base, 'real-handoff');
  fs.mkdirSync(realHandoff);
  fs.writeFileSync(path.join(realHandoff, 'live-state.json'), JSON.stringify(livePulse()));
  fs.symlinkSync(realHandoff, path.join(repo2, '.handoff'));
  assert.equal(readLiveState(repo2), null, 'symlinked .handoff/');
});

test('S2.3-B1 readLiveState: allowlisted standby_triggered passes through, unknown / prototype keys are stripped, and staleness is unaffected', () => {
  const repo = path.join(tmp(), 'r');
  fs.mkdirSync(path.join(repo, '.handoff'), { recursive: true });
  const standby_triggered = ['round2_retry', '__proto__', 'constructor', 'sk-abcdefghijklmnop', 42, 'watchdog', 'watchdog'];
  writePulse(repo, livePulse({ standby_triggered }));
  const live = readLiveState(repo);
  assert.deepEqual([live.active, live.stale, live.standby_triggered], [true, false, ['round2_retry', 'watchdog']]);
  writePulse(repo, livePulse({ standby_triggered, updated_at: new Date(Date.now() - 66 * 60_000).toISOString() }));
  const stale = readLiveState(repo);
  assert.deepEqual([stale.active, stale.stale, stale.standby_triggered], [false, true, ['round2_retry', 'watchdog']]);
  writePulse(repo, livePulse());
  assert.deepEqual(readLiveState(repo).standby_triggered, [], 'a file written before this field existed reads as []');
});

test('S2.3-B3a readLiveState: allowlisted gear / lane pass through; unknown, prototype, non-string, or absent values read as null', () => {
  const repo = path.join(tmp(), 'r');
  fs.mkdirSync(path.join(repo, '.handoff'), { recursive: true });
  const read = (over) => {
    writePulse(repo, livePulse(over));
    const { gear, lane } = readLiveState(repo);
    return [gear, lane];
  };
  assert.deepEqual(read({ gear: 'gear3', lane: 'red' }), ['gear3', 'red']);
  assert.deepEqual(read({ gear: 'gear1', lane: 'heavy' }), ['gear1', null], 'each field is checked on its own');
  for (const bad of ['__proto__', 'constructor', 'sk-abcdefghijklmnop', 'GEAR1', 'RED', 1, ['gear1'], { red: true }, null]) {
    assert.deepEqual(read({ gear: bad, lane: bad }), [null, null], JSON.stringify(bad));
  }
  assert.deepEqual(read({}), [null, null], 'a file written before these fields existed');
});

test('v2.7 GET /api/projects/:id/live: text/event-stream, initial + on-change events, state carries liveState, clean close on shutdown', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  writePulse(repo, livePulse());
  const configPath = path.join(base, 'cfg', 'studio-projects.json');
  const { studio, port, listening, call } = await startStudio({ projects: [repo], configPath, env });
  const id = projectId(repo);

  const st = await call('GET', `/api/projects/${id}/state`);
  assert.equal(st.json.liveState.phase, 'sandbox_verify');
  assert.doesNotMatch(JSON.stringify(st.json.liveState), /sk-abcdefghijklmnop/);

  const connect = () => {
    const [client, srv] = memSocketPair();
    studio.server.emit('connection', srv);
    return client;
  };
  let body = '';
  let ended = false;
  const res = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: `/api/projects/${id}/live`, ...(listening ? {} : { createConnection: connect }) }, resolve);
    req.on('error', reject);
    req.end();
  });
  res.setEncoding('utf8');
  res.on('data', (c) => { body += c; });
  res.on('end', () => { ended = true; });
  res.on('close', () => { ended = true; });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  assert.equal(res.headers['cache-control'], 'no-store');
  await until(() => /event: live\ndata: \{/.test(body), 'initial live event');
  const first = JSON.parse(body.match(/data: (.*)\n\n/)[1]);
  assert.equal(first.phase, 'sandbox_verify');
  assert.doesNotMatch(body, /ghp_ABCDEFGHIJKLMNOP1234/);
  assert.equal(studio.liveStreamCount(), 1);

  writePulse(repo, livePulse({ active: false, phase: 'passed', verdict: 'PASS', pr_url: 'https://github.com/example/repo/pull/9' }));
  await until(() => (body.match(/event: live/g) ?? []).length >= 2, 'on-change live event', 5000);
  assert.match(body, /"phase":"passed"/);
  const count = (body.match(/event: live/g) ?? []).length;
  await sleep(1300);
  assert.equal((body.match(/event: live/g) ?? []).length, count, 'an unchanged pulse is never re-sent');

  await studio.close();
  await until(() => ended, 'SSE response ended by server close()', 5000);
  assert.equal(studio.liveStreamCount(), 0, 'every stream (and its timers) is released on shutdown');
});

test('v2.7 live SSE re-authorizes every poll: project removal or a root swapped for a symlink ends the stream before another read', async () => {
  for (const mode of ['remove', 'symlink']) {
    const base = tmp();
    const env = studioEnv(base);
    const { repo } = makeProject(base, env);
    writePulse(repo, livePulse());
    const configPath = path.join(base, 'cfg', 'studio-projects.json');
    const { studio, port, listening, call } = await startStudio({ projects: [repo], configPath, env });
    const id = projectId(repo);
    const connect = () => {
      const [client, srv] = memSocketPair();
      studio.server.emit('connection', srv);
      return client;
    };
    let body = '';
    let ended = false;
    const res = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: `/api/projects/${id}/live`, ...(listening ? {} : { createConnection: connect }) }, resolve);
      req.on('error', reject);
      req.end();
    });
    res.setEncoding('utf8');
    res.on('data', (c) => { body += c; });
    res.on('end', () => { ended = true; });
    res.on('close', () => { ended = true; });
    await until(() => /event: live/.test(body), 'initial live event');
    if (mode === 'remove') {
      assert.equal((await call('DELETE', `/api/projects/${id}`, { headers: MUT })).status, 200);
    } else {
      // Swap the registered root for a symlink to another directory carrying its own (foreign) pulse.
      const other = path.join(base, 'other');
      fs.mkdirSync(path.join(other, '.handoff'), { recursive: true });
      writePulse(other, livePulse({ brief: 'FOREIGN DIRECTORY DATA' }));
      fs.renameSync(repo, path.join(base, 'moved-away'));
      fs.symlinkSync(other, repo);
    }
    await until(() => ended, `${mode}: stream ended on the next poll`, 5000);
    assert.doesNotMatch(body, /FOREIGN DIRECTORY DATA/);
    assert.equal(studio.liveStreamCount(), 0);
    await studio.close();
  }
});

// A minimal repo layout for localChangeFingerprint (no real git needed: only metadata is probed).
function probeRepo(base, name = 'r', { handoff = true } = {}) {
  const repo = path.join(base, name);
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'STATUS.md'), 'status\n');
  fs.writeFileSync(path.join(repo, 'TASKS.md'), 'tasks\n');
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  if (handoff) fs.mkdirSync(path.join(repo, '.handoff'));
  return repo;
}

// Runs fn with fs.lstatSync observed (hook(path) runs before each call) and content / listing / watch APIs forbidden.
function withProbeSpy(fn, hook = () => {}) {
  const real = { lstatSync: fs.lstatSync };
  const forbidden = [];
  const seen = [];
  for (const k of ['openSync', 'readFileSync', 'readSync', 'readdirSync', 'opendirSync', 'watch', 'watchFile']) {
    real[k] = fs[k];
    fs[k] = () => {
      forbidden.push(k);
      throw new Error(`forbidden fs.${k}`);
    };
  }
  fs.lstatSync = (p, ...rest) => {
    seen.push(String(p));
    hook(String(p));
    return real.lstatSync(p, ...rest);
  };
  try {
    return { value: fn(), seen, forbidden };
  } finally {
    Object.assign(fs, real);
  }
}

test('[S2.2-A1] localChangeFingerprint: every watched file changes the digest; metadata-only, 9 fixed child paths', () => {
  const repo = probeRepo(tmp());
  let prev = localChangeFingerprint(repo);
  assert.match(prev, /^[0-9a-f]{64}$/);
  assert.equal(localChangeFingerprint(repo), prev, 'stable while nothing changes');
  const watched = [
    'STATUS.md', 'TASKS.md', '.handoff/runs.jsonl', '.handoff/builder.md', '.handoff/plan-review.md', '.handoff/cycles.json',
    '.handoff/queue-last.md', '.git/HEAD', '.git/packed-refs',
  ];
  for (const rel of watched) {
    const file = path.join(repo, rel);
    const steps = { write: () => fs.appendFileSync(file, 'first\n'), edit: () => fs.appendFileSync(file, 'x\n'), delete: () => fs.rmSync(file) };
    for (const [what, act] of Object.entries(steps)) {
      act();
      const next = localChangeFingerprint(repo);
      assert.notEqual(next, prev, `${what} ${rel}`);
      assert.equal(localChangeFingerprint(repo), next, `${what} ${rel} is reported once`);
      prev = next;
    }
  }
  const spy = withProbeSpy(() => localChangeFingerprint(repo));
  assert.equal(spy.value, prev);
  assert.deepEqual(spy.forbidden, []);
  const dirs = [repo, path.join(repo, '.handoff'), path.join(repo, '.git')];
  const children = [...new Set(spy.seen)].filter((p) => p.startsWith(repo + path.sep) && !dirs.includes(p)).sort();
  assert.deepEqual(children, watched.map((rel) => path.join(repo, rel)).sort());
});

test('[S2.2-A1] localChangeFingerprint: first .handoff/ creation, atomic live-state.json replacement, and unwatched edits keep the same digest', () => {
  const repo = probeRepo(tmp(), 'r', { handoff: false });
  const before = localChangeFingerprint(repo);
  const same = (label) => assert.equal(localChangeFingerprint(repo), before, label);
  const dir = path.join(repo, '.handoff');
  fs.mkdirSync(dir);
  same('empty .handoff/');
  fs.writeFileSync(path.join(dir, 'live-state.json'), JSON.stringify(livePulse()));
  same('first live-state.json');
  const tmpFile = path.join(dir, '.live-state.1.abc.tmp');
  fs.writeFileSync(tmpFile, JSON.stringify(livePulse({ phase: 'passed' })));
  same('tmp file present');
  fs.renameSync(tmpFile, path.join(dir, 'live-state.json'));
  same('atomic replacement');
  fs.writeFileSync(path.join(repo, 'README.md'), 'unwatched\n');
  fs.writeFileSync(path.join(dir, 'other.md'), 'unwatched\n');
  fs.writeFileSync(path.join(repo, '.git', 'index'), 'unwatched');
  same('unwatched files');
});

test('[S2.2-A1] localChangeFingerprint: bad roots and symlinks never throw and never reach outside files', () => {
  const base = tmp();
  const pinErr = localChangeFingerprint('');
  const repo = probeRepo(base);
  const good = localChangeFingerprint(repo);
  assert.notEqual(good, pinErr);
  assert.equal(localChangeFingerprint(`${repo}/`), good, 'a trailing slash on a real directory is fine');
  const link = path.join(base, 'link');
  fs.symlinkSync(repo, link);
  const badRoots = [undefined, null, 42, {}, 'a\0b', path.join(base, 'missing'), path.join(repo, 'TASKS.md'), link, `${link}/`, `${link}//`, `${link}/.`, `${link}/./`];
  for (const bad of badRoots) assert.equal(localChangeFingerprint(bad), pinErr, String(JSON.stringify(bad)));

  // Each symlinked path: later edits of the outside target are invisible, and nothing outside is even stat'ed.
  for (const [i, rel] of ['STATUS.md', '.handoff', '.git', '.git/HEAD'].entries()) {
    const r = probeRepo(base, `s${i}`);
    const plain = localChangeFingerprint(r);
    const outside = path.join(base, `outside${i}`);
    const isDir = rel === '.handoff' || rel === '.git';
    if (isDir) fs.mkdirSync(outside);
    const target = isDir ? path.join(outside, rel === '.git' ? 'HEAD' : 'runs.jsonl') : outside;
    fs.writeFileSync(target, 'outside secret\n');
    fs.rmSync(path.join(r, rel), { recursive: true });
    fs.symlinkSync(outside, path.join(r, rel));
    const spy = withProbeSpy(() => localChangeFingerprint(r));
    assert.deepEqual(spy.forbidden, [], rel);
    assert.ok(!spy.seen.some((p) => p.startsWith(outside)), `${rel}: outside path probed`);
    if (isDir) assert.ok(!spy.seen.some((p) => p.startsWith(path.join(r, rel) + path.sep)), `${rel}: traversed through the link`);
    assert.notEqual(spy.value, plain, rel);
    assert.notEqual(spy.value, pinErr, rel);
    fs.appendFileSync(target, 'more\n');
    assert.equal(localChangeFingerprint(r), spy.value, `${rel}: outside edits are invisible`);
  }

  // A linked worktree: .git is a regular pointer file, stamped itself and never followed.
  const wt = probeRepo(base, 'wt');
  const gitdir = path.join(base, 'main-gitdir');
  fs.mkdirSync(gitdir);
  fs.writeFileSync(path.join(gitdir, 'HEAD'), 'ref: refs/heads/a\n');
  fs.rmSync(path.join(wt, '.git'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gitdir}\n`);
  const spy = withProbeSpy(() => localChangeFingerprint(wt));
  assert.deepEqual(spy.forbidden, []);
  assert.ok(!spy.seen.some((p) => p.startsWith(gitdir)));
  fs.writeFileSync(path.join(gitdir, 'HEAD'), 'ref: refs/heads/other\n');
  assert.equal(localChangeFingerprint(wt), spy.value, 'the external HEAD is not followed');
  fs.appendFileSync(path.join(wt, '.git'), '\n');
  assert.notEqual(localChangeFingerprint(wt), spy.value, 'the pointer file itself is watched');
});

test('[S2.2-A1] localChangeFingerprint: a root, .handoff, or .git swapped mid-probe invalidates the probe', () => {
  const base = tmp();
  const pinErr = localChangeFingerprint('');
  // [directory swapped, the path whose lstat it is swapped just before]
  const cases = [['', 'TASKS.md'], ['', '.handoff'], ['', '.git'], ['', '.git/HEAD'], ['.handoff', '.handoff/builder.md'], ['.git', '.git/HEAD']];
  for (const kind of ['symlink', 'directory']) {
    for (const [i, [swapRel, atRel]] of cases.entries()) {
      const repo = probeRepo(base, `${kind}${i}`);
      const foreign = probeRepo(base, `${kind}${i}-foreign`);
      const victim = path.join(repo, swapRel);
      let swapped = false;
      const { value, forbidden } = withProbeSpy(() => localChangeFingerprint(repo), (p) => {
        if (swapped || p !== path.join(repo, atRel)) return;
        swapped = true;
        fs.renameSync(victim, path.join(base, `${kind}${i}-moved`));
        if (kind === 'symlink') fs.symlinkSync(path.join(foreign, swapRel), victim);
        else fs.renameSync(path.join(foreign, swapRel), victim);
      });
      assert.ok(swapped);
      assert.equal(value, pinErr, `${kind}: ${swapRel || 'root'} swapped at ${atRel}`);
      assert.deepEqual(forbidden, []);
    }
  }
});

// Opens GET /live and collects the raw SSE text; events(name) returns the data payloads received so far.
async function openLive({ studio, port, listening }, id) {
  const connect = () => {
    const [client, srv] = memSocketPair();
    studio.server.emit('connection', srv);
    return client;
  };
  const res = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: `/api/projects/${id}/live`, ...(listening ? {} : { createConnection: connect }) }, resolve);
    req.on('error', reject);
    req.end();
  });
  const live = { body: '', ended: false };
  res.setEncoding('utf8');
  res.on('data', (c) => { live.body += c; });
  res.on('end', () => { live.ended = true; });
  res.on('close', () => { live.ended = true; });
  live.events = (name) => [...live.body.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].filter((m) => m[1] === name).map((m) => m[2]);
  await until(() => live.events('live').length === 1, 'initial live event');
  return live;
}

test('[S2.2-A1] live SSE: no changed event on connect, exactly one per local edit while the pulse is idle, timestamp-only payload', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  writePulse(repo, livePulse({ active: false, phase: 'passed' }));
  const ctx = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg', 'studio-projects.json'), env });
  const live = await openLive(ctx, projectId(repo));
  await sleep(1300);
  assert.deepEqual(live.events('changed'), [], 'the baseline is set silently');

  for (const n of [1, 2]) {
    fs.appendFileSync(path.join(repo, 'TASKS.md'), '- another\n');
    await until(() => live.events('changed').length >= n, `changed event ${n}`, 5000);
    await sleep(1300);
    assert.equal(live.events('changed').length, n, 'an unchanged tree is never re-announced');
  }
  for (const data of live.events('changed')) {
    const parsed = JSON.parse(data);
    assert.deepEqual(Object.keys(parsed), ['at']);
    assert.equal(new Date(parsed.at).toISOString(), parsed.at);
  }
  assert.equal(live.events('live').length, 1, 'the idle pulse was not re-sent');
  await ctx.studio.close();
});

test('[S2.2-A1] live SSE: a pulse that creates .handoff/ and later atomic replacements emit live, never changed', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  fs.rmSync(path.join(repo, '.handoff'), { recursive: true });
  const ctx = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg', 'studio-projects.json'), env });
  const live = await openLive(ctx, projectId(repo));
  assert.deepEqual(live.events('live'), ['null']);
  for (const [n, phase] of [[2, 'sandbox_verify'], [3, 'passed']]) {
    assert.equal(writeLiveState(repo, livePulse({ phase })), true, 'the real runner writer');
    await until(() => live.events('live').length >= n, `live event ${n}`, 5000);
    assert.equal(JSON.parse(live.events('live').at(-1)).phase, phase);
  }
  await sleep(1300);
  assert.deepEqual(live.events('changed'), []);
  await ctx.studio.close();
});

test('[S2.2-A1] live SSE: removing a busy project ends its stream before another event, while its job stays reachable', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const pidFile = path.join(base, 'builder.pid');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.on('SIGTERM', () => process.exit(143));
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '---\nbranch: feat/busy\n---\n# Busy\nWait.\n');
  const configPath = path.join(base, 'studio-projects.json');
  const ctx = await startStudio({ projects: [repo], configPath, env });
  const { studio, call } = ctx;
  const id = projectId(repo);
  const started = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/busy' }, headers: MUT });
  assert.equal(started.status, 202, JSON.stringify(started.json));
  await until(() => fs.existsSync(pidFile), 'the Builder is running');
  const live = await openLive(ctx, id);
  await sleep(1300);
  assert.equal(live.ended, false, 'a registered busy project keeps streaming');

  // No poll can run between these synchronous steps, so the next one must see the removal first.
  mutateRegistry(configPath, () => []);
  writePulse(repo, livePulse({ brief: 'WRITTEN AFTER REMOVAL' }));
  fs.appendFileSync(path.join(repo, 'TASKS.md'), '- after removal\n');
  await until(() => live.ended, 'stream ended on the next poll', 5000);
  assert.doesNotMatch(live.body, /WRITTEN AFTER REMOVAL/);
  assert.deepEqual(live.events('changed'), []);
  assert.equal(studio.liveStreamCount(), 0);
  const job = await call('GET', `/api/projects/${id}/job`);
  assert.deepEqual([job.status, job.json.job?.status], [200, 'running'], 'the running job is still reachable');

  assert.equal((await call('POST', `/api/projects/${id}/job/cancel`, { body: { jobId: started.json.job.jobId }, headers: MUT })).status, 200);
  await until(async () => (await call('GET', `/api/projects/${id}/job`)).status === 404, 'the stopped job is gone with its project');
  await studio.close();
});

test('studio plan-review job: Reviewer blocker prose mentioning WATCHDOG_CLEANUP_FAILED never raises a cleanup warning; real cleanup lines still do', () => {
  const mk = () => ({ jobId: 'p', mode: 'plan-review', branch: 'feat/x', dryRun: false, pr: false, status: 'running', stage: 'sync', exitCode: null, startedAt: 't', finishedAt: null, cancelled: false, logLines: [], killTimer: null, child: { pid: 1 }, cleanupWarning: null });
  const feed = (job, ...lines) => { for (const l of lines) noteJobLine(job, l); return job; };
  const card = [
    '15-Second Plan Check Card',
    '  Verdict      REVISE',
    '  Core idea    Guard WATCHDOG_CLEANUP_FAILED handling in the runner.',
    '  Blind spots  A stray worker process could survive.',
    '  Scope gaps   None',
    'Acceptance Rubric (Fail-Closed)',
    '  - Exit 70 maps to WATCHDOG_CLEANUP_FAILED.',
    'Blockers',
    `  1. [S1] ${'x'.repeat(450)} then the runner must print WATCHDOG_CLEANUP_FAILED when the process group still alive.`,
    'Saved: .handoff/plan-review.md',
  ];
  const job = feed(mk(), ...card);
  assert.equal(job.planVerdict, 'REVISE');
  assert.equal(job.planSaved, true);
  assert.equal(job.cleanupWarning, null);
  for (const line of ['  Verdict      WATCHDOG_CLEANUP_FAILED', 'ISSUE  watchdog cancel could not confirm process group termination', 'WARN   process group still alive', 'ERROR  WATCHDOG_CLEANUP_FAILED']) {
    const j = feed(mk(), line);
    assert.match(j.cleanupWarning ?? '', /cleanup could not be confirmed/i, line);
  }
  // Other modes are unchanged: an indented line still counts outside plan-review.
  const single = feed({ ...mk(), mode: 'single' }, '  1. WATCHDOG_CLEANUP_FAILED');
  assert.match(single.cleanupWarning ?? '', /cleanup could not be confirmed/i);
});

// ───────── Brick C1: data-grain fixes (open-PR grain, Wilson CI, UTC review ranges, merge cap, dismissal sync) ─────────
test('[Brick C1] classifyBoardRuns: boardSummary.openPrCount counts only open PRs with a renderable headRefName; keys unchanged', () => {
  const pr = (number, extra) => ({ number, title: `PR ${number}`, url: `https://github.com/acme/app/pull/${number}`, state: 'OPEN', isDraft: false, updatedAt: hoursAgo(1), ...extra });
  const out = classifyBoardRuns([], { localBranches: ['main'], baseBranch: 'main', branch: 'main', stashedBranches: [] },
    { status: 'ok', openPrs: [pr(1, { headRefName: 'feat/a' }), pr(2, { headRefName: '' }), pr(3, {}), pr(4, { headRefName: 42 }), null], closedPrs: [] });
  assert.deepEqual(Object.keys(out.boardSummary), ['activeCount', 'needsEyeCount', 'readyCount', 'openPrCount', 'historyCount']);
  assert.equal(out.boardSummary.openPrCount, 1, 'only feat/a has a card, so only it is counted');
  assert.equal(out.activeRuns.filter((r) => r.board.kind === 'pr').length, 1);
});

// ───────── Studio v3 S1b: playback, ghosts, project model picker, and OS-wide wraps over HTTP ─────────

const S1B_HASH = 'b'.repeat(64);
const S1B_PR = 'https://github.com/example/repo/pull/';
const writeJsonl = (repo, name, rows) => fs.writeFileSync(path.join(repo, '.handoff', name), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
const s1bRun = (h, over = {}) => ({
  run_id: `run-${h}`, timestamp: hoursAgo(h), branch: 'feat/a', verdict: 'PASS', rounds: 1, max_rounds: 2, duration_ms: 60000, pr_url: null,
  commit_sha: null, queue_id: null, brief: 'a.md', brief_sha256: S1B_HASH, issue: null, last_blockers: null, ...over,
});
const s1bGhost = {
  schema_version: 1, id: 'off-by-one', title: 'Off by one in sum', file: 'lib/sum.mjs', symbol: 'sum', fixed_snippet: 'i < n', bug_snippet: 'i <= n',
  test_file: 'tests/sum.test.mjs', test_pattern: 'sum adds', runner: 'node-test', captured_at: '2026-12-01T10:00:00.000Z', captured_commit: null,
};

// Adds an origin and a fake gh whose PR lists, delay, and call log live in the returned directory.
function s1bGithub(base, env, repo, g, { open = [], closed = [], delay = 0 } = {}) {
  const bare = path.join(base, 'origin.git');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', bare], { encoding: 'utf8' }).status, 0);
  g(['remote', 'add', 'origin', bare]);
  const dir = path.join(base, 'gh-data');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'open.json'), JSON.stringify(open));
  fs.writeFileSync(path.join(dir, 'closed.json'), JSON.stringify(closed));
  fs.writeFileSync(path.join(dir, 'delay'), String(delay));
  fs.writeFileSync(path.join(dir, 'calls.log'), '');
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-s1b', `const fs = require('node:fs');
const dir = ${JSON.stringify(dir)};
const delay = Number(fs.readFileSync(dir + '/delay', 'utf8'));
if (args[0] !== 'pr') {
  setTimeout(() => { console.log('gh version 9.9.9-fake'); process.exit(0); }, delay);
} else {
  const state = args[args.indexOf('--state') + 1];
  fs.appendFileSync(dir + '/calls.log', state + '\\n');
  setTimeout(() => process.stdout.write(fs.readFileSync(dir + '/' + state + '.json', 'utf8')), delay);
}`);
  return { setDelay: (ms) => fs.writeFileSync(path.join(dir, 'delay'), String(ms)), calls: () => fs.readFileSync(path.join(dir, 'calls.log'), 'utf8') };
}

// Every path below dir with its bytes and mtime, so any write at all shows up.
function treeOf(dir) {
  return fs.readdirSync(dir, { recursive: true }).sort().map((rel) => {
    const st = fs.statSync(path.join(dir, rel));
    return [rel, st.mtimeMs, st.isFile() ? sha256(fs.readFileSync(path.join(dir, rel))) : null];
  });
}

test('[S1b] formatBuilderModel: versioned short aliases; bare opus keeps its historical label; default crew unchanged', async () => {
  const { formatBuilderModel, crewModels } = await import('../lib/studio.mjs');
  for (const [family, version] of [['opus', '5.6'], ['sonnet', '5.6'], ['opus', '5.5'], ['sonnet', '5.5'], ['fable', '5.2']]) {
    const label = `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version}`;
    for (const slug of [`${family}-${version}`, `${family}-${version.replace('.', '-')}`]) assert.equal(formatBuilderModel(slug), label, slug);
  }
  assert.deepEqual(['opus', 'fable', 'sonnet'].map(formatBuilderModel), ['Claude Opus 5.5', 'Claude Fable 5.2', 'Claude Sonnet']);
  assert.deepEqual(crewModels({}, {}), { builderSlug: 'opus', builderLabel: 'Claude Opus 5.5', builderSource: 'default', reviewerSlug: 'gpt-6.3-astra', reviewerLabel: 'GPT-6.3 Astra (High)', reviewerSource: 'default' });
});

test('[S1b] GET /state: additive playback, ghosts, modelSettings, kaizenAdvisory; locked shapes unchanged; a slow gh never delays it', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  s1bGithub(base, env, repo, g, { delay: 2500 });
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const t0 = Date.now();
  const res = await call('GET', `/api/projects/${projectId(repo)}/state`);
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `cold GET /state took ${ms} ms`);
  const st = res.json;
  assert.equal(st.github.status, 'loading');
  assert.equal(st.playback.items.length, 2);
  assert.equal(st.playback.counts.totalRuns, 2);
  assert.deepEqual([st.playback.attemptsStatus, st.playback.attemptsError, st.playback.planReviewsStatus, st.playback.planReviewsError], ['missing', null, 'missing', null]);
  assert.deepEqual(st.ghosts, { status: 'ok', count: 0, specs: [], error: null });
  assert.deepEqual([st.modelSettings.status, st.modelSettings.error, st.modelSettings.settings.modelBuild], ['missing', null, null]);
  assert.deepEqual(st.modelSettings.settings, st.modelSettings.defaults);
  assert.deepEqual(st.modelSettings.presets.map((x) => x.slug), ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2']);
  assert.deepEqual(st.kaizenAdvisory, { cusumAdvisory: true, minSupportedRuns: 10 });

  assert.deepEqual(Object.keys(st.boardSummary).sort(), ['activeCount', 'historyCount', 'needsEyeCount', 'openPrCount', 'readyCount']);
  assert.deepEqual(Object.keys(st.weeklyReview), Object.keys(weeklyReview(st.runs)));
  assert.equal(st.job, null);
  assert.deepEqual(Object.keys(sanitizeJob({ logLines: [] })).sort(), [
    'branch', 'cancelled', 'cleanupWarning', 'dryRun', 'exitCode', 'finishedAt', 'forcedKill', 'jobId', 'logTail', 'mode', 'planSaved', 'planVerdict', 'pr', 'prUrl',
    'stage', 'startedAt', 'status', 'stepStatus', 'stopping',
  ]);
  // Nothing saved: the crew is exactly what brief > env > default resolves to.
  assert.deepEqual([st.crew.builderSlug, st.crew.builderSource, st.crewByGear.queue.builderSource], ['build-model-x', 'env', 'env']);
});

test('[S1b] GET /playback: strict limit, matched rounds and plan reviews, missing-history note, cached GitHub PRs only while origin exists', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const head = 'a'.repeat(40);
  const pr = { number: 5, url: `${S1B_PR}5`, title: 'A', state: 'OPEN', isDraft: false, headRefName: 'feat/a', headRefOid: head, updatedAt: hoursAgo(1) };
  const github = s1bGithub(base, env, repo, g, { open: [pr] });
  const run = s1bRun(2, { commit_sha: head });
  const startIso = new Date(Date.parse(run.timestamp) - run.duration_ms).toISOString();
  writeJsonl(repo, 'runs.jsonl', [s1bRun(30, { branch: 'feat/old' }), s1bRun(20, { branch: 'feat/mid' }), run]);
  writeJsonl(repo, 'attempts.jsonl', [{
    attempt_run_id: `${startIso}-feat-a-0badcafe`, attempt: 1, timestamp: run.timestamp, branch: 'feat/a', queue_id: null, brief_sha256: S1B_HASH,
    stage: 'reviewer', outcome: 'PASS', reason_code: 'REVIEWER_PASS', reviewed_hash: null, issue: null,
  }]);
  writeJsonl(repo, 'plan-reviews.jsonl', [{ timestamp: hoursAgo(3), branch: 'feat/a', brief_sha256: S1B_HASH, verdict: 'APPROVE', acceptance_criteria: ['x'], blockers: [] }]);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const at = `/api/projects/${projectId(repo)}`;

  const cold = await call('GET', `${at}/playback`);
  assert.equal(cold.status, 200);
  assert.equal(cold.headers.get('cache-control'), 'no-store');
  assert.equal(cold.json.items[0].linked_pr.pr_url, null, 'nothing is cached yet');
  assert.equal(github.calls(), '', 'playback never starts gh');

  const st = (await call('GET', `${at}/state?awaitGh=1`)).json;
  assert.equal(st.github.status, 'ok');
  const { ok, ...pb } = (await call('GET', `${at}/playback`)).json;
  assert.equal(ok, true);
  assert.deepEqual(pb, st.playback, 'both routes tell the same story');
  assert.deepEqual([pb.items[0].linked_pr.pr_url, pb.items[0].linked_pr.pr_state], [pr.url, 'OPEN']);
  assert.deepEqual([pb.items[0].attempts.length, pb.items[0].round_history_note, pb.items[0].plan_reviews.length], [1, null, 1]);
  assert.deepEqual([pb.items[1].has_round_history, pb.items[1].round_history_note], [false, 'Round-level history not recorded']);
  assert.deepEqual([pb.runsStatus, pb.runsError, pb.attemptsStatus, pb.planReviewsStatus], ['ok', null, 'ok', 'ok']);

  const two = (await call('GET', `${at}/playback?limit=2`)).json;
  assert.deepEqual([two.items.length, two.counts.totalRuns], [2, 3]);
  assert.equal((await call('GET', `${at}/playback?limit=9999`)).json.items.length, 3);
  for (const bad of ['0', '-1', '1.5', '2x', '', '%202']) assert.equal((await call('GET', `${at}/playback?limit=${bad}`)).status, 400, `limit=${bad}`);
  writeJsonl(repo, 'runs.jsonl', Array.from({ length: 120 }, (_, i) => s1bRun(150 - i, { branch: `feat/n${i}` })));
  assert.equal((await call('GET', `${at}/playback`)).json.items.length, 50, 'default');
  assert.equal((await call('GET', `${at}/playback?limit=9999`)).json.items.length, 100, 'clamped');

  writeJsonl(repo, 'runs.jsonl', [run]);
  assert.equal((await call('GET', `${at}/playback`)).json.items[0].linked_pr.pr_url, pr.url, 'control: still cached');
  env.PROJECT000_STUDIO_NO_GH = '1';
  assert.equal((await call('GET', `${at}/playback`)).json.items[0].linked_pr.pr_url, null, 'GitHub checks disabled');
  delete env.PROJECT000_STUDIO_NO_GH;
  g(['remote', 'remove', 'origin']);
  assert.equal((await call('GET', `${at}/playback`)).json.items[0].linked_pr.pr_url, null, 'no origin: the cached PRs are no longer evidence');
  assert.equal((await call('POST', `${at}/playback`, { body: {}, headers: MUT })).status, 405);
});

test('[S1b] GET /ghosts: empty, a captured card without a verdict, and a corrupt ghost that never breaks /state', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const at = `/api/projects/${projectId(repo)}`;
  assert.deepEqual((await call('GET', `${at}/ghosts`)).json, { ok: true, status: 'ok', count: 0, specs: [], error: null });

  const dir = path.join(repo, '.handoff', 'ghosts');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'off-by-one.json'), JSON.stringify(s1bGhost));
  const one = (await call('GET', `${at}/ghosts`)).json;
  assert.deepEqual([one.status, one.count, one.specs[0]?.id, one.specs[0]?.status, one.specs[0]?.last_verdict], ['ok', 1, 'off-by-one', 'captured', null], JSON.stringify(one));

  fs.writeFileSync(path.join(dir, 'zz-broken.json'), '{nope');
  const broken = await call('GET', `${at}/ghosts`);
  assert.deepEqual([broken.status, broken.json.status, broken.json.count], [200, 'error', 0]);
  assert.match(broken.json.error, /not valid JSON/);
  const st = await call('GET', `${at}/state`);
  assert.deepEqual([st.status, st.json.ghosts.status, st.json.playback.items.length], [200, 'error', 2]);
});

test('[S1b] GET/PUT /settings: gated, validated, and saved only beside the registry', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const configPath = path.join(base, 'studio-projects.json');
  const settingsFile = path.join(base, 'studio-settings.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const at = `/api/projects/${projectId(repo)}/settings`;
  const handoff = treeOf(path.join(repo, '.handoff'));
  const registry = fs.readFileSync(configPath);

  const first = (await call('GET', at)).json;
  assert.deepEqual([first.ok, first.status, first.error, first.settings.modelBuild], [true, 'missing', null, null]);
  assert.deepEqual(first.effective, {
    model: 'build-model-x', source: 'env', builderLabel: 'build-model-x', reviewerModel: 'gpt-6.3-astra', reviewerLabel: 'GPT-6.3 Astra (High)', reviewerFixed: true,
  });

  const body = { modelBuild: 'claude-opus-5-6' };
  assert.equal((await call('PUT', at, { body })).status, 403, 'no studio header');
  assert.equal((await call('PUT', at, { body, headers: { ...MUT, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call('PUT', at, { body, headers: { ...MUT, Host: 'evil.example' } })).status, 403);
  for (const bad of [{ modelReview: 'gpt-6.2-astra' }, { modelBuild: '--flag' }, { modelBuild: '' }, { other: 1 }, { laneRouting: { blue: 'x' } }]) {
    assert.equal((await call('PUT', at, { body: bad, headers: MUT })).status, 400, JSON.stringify(bad));
  }
  assert.equal(fs.existsSync(settingsFile), false, 'refused requests write nothing');

  const saved = await call('PUT', at, { body, headers: MUT });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual([saved.json.ok, saved.json.status, saved.json.settings.modelBuild, saved.json.presets.length], [true, 'ok', 'claude-opus-5-6', 3]);
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).projects[repo].modelBuild, 'claude-opus-5-6');
  const now = (await call('GET', at)).json;
  assert.deepEqual([now.status, now.effective.model, now.effective.source, now.effective.builderLabel], ['ok', 'claude-opus-5-6', 'project_picker', 'Claude Opus 5.6']);
  assert.deepEqual(treeOf(path.join(repo, '.handoff')), handoff, 'zero writes inside the project');
  assert.deepEqual(fs.readFileSync(configPath), registry, 'the project registry is unchanged');

  fs.writeFileSync(settingsFile, '{broken');
  assert.equal((await call('PUT', at, { body, headers: MUT })).status, 500);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), '{broken', 'a damaged file is never overwritten');
  assert.equal((await call('GET', at)).json.status, 'error');
});

test('[S1b] saved project model: the displayed crew equals what each gear launches; overrides, brief pins, and guards still win', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const builder = path.join(repo, '.handoff', 'builder.md');
  const queueDir = path.join(repo, '.handoff', 'queue');
  fs.writeFileSync(builder, '---\nbranch: feat/one\n---\n# One\nDo it.\n');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const at = `/api/projects/${id}`;
  const post = (body) => call('POST', `${at}/launch`, { body: { dryRun: true, ...body }, headers: MUT });
  // Builder models printed by the real CLI's dry-run plan, e.g. ['sonnet (flag)'].
  const launched = async (body) => {
    const res = await post(body);
    assert.equal(res.status, 202, JSON.stringify(res.json));
    const job = await waitJob(call, id);
    const log = job.logTail.join('\n');
    assert.equal(job.status, 'done', log);
    return [...log.matchAll(/(?:model build|models\s+build) (\S+ \([^)]*\))/g)].map((x) => x[1]);
  };
  const crewOf = async () => {
    const { crew, crewByGear } = (await call('GET', `${at}/state`)).json;
    return { crew, ...crewByGear };
  };
  const tag = (c) => `${c.builderSlug}:${c.builderSource}`;
  const single = { mode: 'single', branch: 'feat/one' };
  const mission = { mode: 'mission', branch: 'feat/mission' };

  assert.deepEqual(await launched(single), ['build-model-x (env)'], 'control: nothing saved');
  assert.equal((await call('PUT', `${at}/settings`, { body: { modelBuild: 'claude-opus-5-6' }, headers: MUT })).status, 200);
  const c = await crewOf();
  for (const k of ['crew', 'single', 'queue', 'mission']) {
    assert.deepEqual([tag(c[k]), c[k].builderLabel, c[k].reviewerSource], ['claude-opus-5-6:project picker', 'Claude Opus 5.6', 'env'], k);
  }
  assert.deepEqual(c.queue.items.map(tag), Array(2).fill('claude-opus-5-6:project picker'));
  assert.deepEqual(c.mission.items.map(tag), Array(2).fill('claude-opus-5-6:project picker'));

  const PICKED = 'claude-opus-5-6 (env)';
  for (const extra of [{}, { modelBuild: '' }, { modelBuild: '   ' }]) {
    assert.deepEqual(await launched({ ...single, ...extra }), [PICKED], `single ${JSON.stringify(extra)}`);
    assert.deepEqual(await launched({ mode: 'queue', ...extra }), [PICKED, PICKED], `queue ${JSON.stringify(extra)}`);
    assert.deepEqual(await launched({ ...mission, ...extra }), [PICKED, PICKED], `mission ${JSON.stringify(extra)}`);
  }
  assert.deepEqual(await launched({ ...single, modelBuild: 'sonnet' }), ['sonnet (flag)'], 'an explicit override wins');
  assert.deepEqual(await launched({ mode: 'queue', modelBuild: 'sonnet' }), ['sonnet (flag)', 'sonnet (flag)']);

  // A brief's own model wins over the saved choice, on screen and at launch.
  fs.writeFileSync(builder, '---\nbranch: feat/one\nmodel_build: fable\n---\n# One\nDo it.\n');
  fs.writeFileSync(path.join(queueDir, '01-first.md'), '---\nbranch: feat/first-thing\nmodel_build: sonnet\n---\n# First Thing\nDo it.\n');
  const pinned = await crewOf();
  assert.deepEqual([tag(pinned.crew), tag(pinned.single)], ['fable:brief', 'fable:brief']);
  for (const k of ['queue', 'mission']) {
    assert.deepEqual([tag(pinned[k]), ...pinned[k].items.map(tag)], ['null:per brief', 'sonnet:brief', 'claude-opus-5-6:project picker'], k);
  }
  assert.deepEqual(await launched(single), ['fable (brief)']);
  assert.deepEqual(await launched({ mode: 'queue' }), ['sonnet (brief)', PICKED]);
  assert.deepEqual(await launched(mission), ['sonnet (brief)', PICKED]);

  // The saved choice never unlocks an unverifiable batch, and mode stays required.
  const big = path.join(queueDir, '00-big.md');
  fs.writeFileSync(big, `---\nbranch: feat/big\n---\n# Big\n${'y'.repeat(2 * 1024 * 1024)}\n`);
  const guarded = await crewOf();
  assert.deepEqual([tag(guarded.queue), tag(guarded.queue.items[0]), tag(guarded.queue.items[2])], ['null:unverified', 'null:unverified', 'claude-opus-5-6:project picker']);
  assert.equal((await post({ mode: 'queue' })).status, 400);
  fs.rmSync(big);
  for (const body of [{ branch: 'feat/one' }, { mode: 'auto', branch: 'feat/one' }]) assert.equal((await post(body)).status, 400);

  assert.equal((await call('PUT', `${at}/settings`, { body: { modelBuild: null }, headers: MUT })).status, 200);
  assert.equal(tag((await crewOf()).queue.items[1]), 'build-model-x:env', 'cleared: back to the environment');
});

test('[S1b] GET /api/wraps and POST /api/wraps/ack: every project, cached PRs only, and an ack never hides an unseen run', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const { repo: repoB } = makeProject(path.join(base, 'second'), env);
  const head = 'a'.repeat(40);
  const pr = { number: 5, url: `${S1B_PR}5`, title: 'A', state: 'OPEN', isDraft: false, headRefName: 'feat/a', headRefOid: head, updatedAt: hoursAgo(1) };
  const github = s1bGithub(base, env, repo, g, { open: [pr], delay: 2500 });
  writeJsonl(repo, 'runs.jsonl', [s1bRun(2, { commit_sha: head, learning: { what: 'RAW_LEARNING lib/x.mjs' } })]);
  writeJsonl(repoB, 'runs.jsonl', [s1bRun(3, { branch: 'feat/b' })]);

  // Once armed, the next git call appends a run to project B: exactly the "finished while the wrap was collected" case.
  const armed = path.join(base, 'armed');
  const lateId = 'late-run';
  const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim() || 'git';
  const gitBin = path.join(base, 'git-bin');
  fs.mkdirSync(gitBin);
  fake(gitBin, 'git', `const fs = require('node:fs');
let mine = false;
try { fs.unlinkSync(${JSON.stringify(armed)}); mine = true; } catch {}
if (mine) {
  const until = Date.now() + 20;
  while (Date.now() < until);
  const run = { ...${JSON.stringify(s1bRun(0, { run_id: lateId, branch: 'feat/late' }))}, timestamp: new Date().toISOString() };
  fs.appendFileSync(${JSON.stringify(path.join(repoB, '.handoff', 'runs.jsonl'))}, JSON.stringify(run) + '\\n');
}
const r = require('node:child_process').spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);`);
  env.PATH = `${gitBin}${path.delimiter}${env.PATH ?? ''}`;

  const { call } = await startStudio({ projects: [repo, repoB], configPath: path.join(base, 'cfg.json'), env });
  const wraps = async () => (await call('GET', '/api/wraps')).json;
  const ack = (body, headers = MUT) => call('POST', '/api/wraps/ack', { body, headers });
  const idsIn = (win) => win.projects.flatMap((x) => x.technical_receipts.run_ids).sort();

  const t0 = Date.now();
  const res = await call('GET', '/api/wraps');
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `cold GET /api/wraps took ${ms} ms`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual([res.json.ok, res.json.settingsStatus, res.json.settingsError, res.json.watermark.initialized], [true, 'missing', null, false]);
  assert.deepEqual(res.json.fullDay.projects.map((x) => x.id).sort(), [projectId(repo), projectId(repoB)].sort());
  assert.deepEqual([res.json.delta.runs, res.json.delta.prs_linked], [2, 0]);
  assert.equal(github.calls(), '', 'wraps never start gh');
  assert.equal((await call('GET', '/api/wraps', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await call('DELETE', '/api/wraps', { headers: MUT })).status, 405);

  github.setDelay(0);
  assert.equal((await call('GET', `/api/projects/${projectId(repo)}/state?awaitGh=1`)).json.github.status, 'ok');
  const calls = github.calls();
  const linked = await wraps();
  assert.deepEqual(linked.fullDay.projects.find((x) => x.id === projectId(repo)).technical_receipts.pr_urls, [pr.url]);
  assert.equal(github.calls(), calls, 'the cached PRs were reused');
  const summary = linked.delta.plain_english_summary.join(' ');
  assert.match(summary, /2 builds ran across 2 projects, and 2 passed\./);
  assert.doesNotMatch(summary, /RAW_|\.mjs|feat\/|https?:|[0-9a-f]{7,}/);

  const seen = linked.generated_at;
  assert.equal((await ack({ timestamp: seen }, {})).status, 403, 'no studio header');
  assert.equal((await ack({ timestamp: seen }, { ...MUT, Origin: 'https://evil.example' })).status, 403);
  const future = new Date(Date.now() + 60000).toISOString();
  for (const timestamp of [undefined, null, 5, '', 'yesterday', '2026-12-01', '2026-02-30T10:00:00.000Z', future]) {
    const bad = await ack({ timestamp });
    assert.equal(bad.status, 400, String(timestamp));
    assert.match(bad.json.error, timestamp === future ? /future/ : /ISO-8601/);
  }
  assert.equal(linked.latest_observed_at, linked.ack_timestamp);
  for (const timestamp of [seen, new Date(Date.parse(linked.latest_observed_at) + 1).toISOString()]) {
    const early = await ack({ timestamp });
    assert.deepEqual([early.status, early.json], [409, { error: 'cannot advance watermark past the latest recorded event' }], timestamp);
  }
  assert.equal((await wraps()).watermark.initialized, false, 'refused acks change nothing');

  fs.writeFileSync(armed, '');
  const during = await wraps();
  assert.equal(fs.existsSync(armed), false, 'the late run really landed during collection');
  assert.deepEqual(idsIn(during.delta), ['run-2', 'run-3'], 'the late run is newer than generated_at');
  assert.ok(during.ack_timestamp < during.generated_at);
  const acked = await ack({ timestamp: during.ack_timestamp });
  assert.deepEqual([acked.status, acked.json], [200, { ok: true, watermark: { lastSeenAt: during.ack_timestamp } }]);
  // Stamped before the wrap was generated, but its log line only lands now.
  const delayed = s1bRun(0, { run_id: 'delayed-run', branch: 'feat/delayed', timestamp: new Date(Date.parse(during.generated_at) - 50).toISOString() });
  fs.appendFileSync(path.join(repo, '.handoff', 'runs.jsonl'), `${JSON.stringify(delayed)}\n`);

  const next = await wraps();
  assert.deepEqual([next.settingsStatus, next.watermark.initialized, next.watermark.lastSeenAt], ['ok', true, during.ack_timestamp]);
  assert.deepEqual(idsIn(next.delta), ['delayed-run', lateId], 'seen runs are gone, the unseen ones are not');
  assert.deepEqual(idsIn(next.fullDay), ['delayed-run', lateId, 'run-2', 'run-3']);
});

test('[S1b] unreadable telemetry: playback fails closed, wraps say they are incomplete, and nothing can be acknowledged', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { repo: repoB } = makeProject(path.join(base, 'second'), env);
  const { call } = await startStudio({ projects: [repo, repoB], configPath: path.join(base, 'cfg.json'), env });
  const ack = (timestamp) => call('POST', '/api/wraps/ack', { body: { timestamp }, headers: MUT });
  const wraps = async () => (await call('GET', '/api/wraps')).json;
  const outside = path.join(base, 'outside.jsonl');
  fs.writeFileSync(outside, `${JSON.stringify(s1bRun(1))}\n`);
  const files = ['runs', 'attempts', 'plan-reviews'].map((n) => path.join(repo, '.handoff', `${n}.jsonl`));
  const [runs, attempts, plans] = files;
  const seen = s1bRun(2);
  writeJsonl(repoB, 'runs.jsonl', [seen]);

  const cases = [
    ['runs', 'oversize', /exceeds/, () => fs.writeFileSync(runs, Buffer.alloc(16 * 1024 * 1024 + 1, 0x20))],
    ['runs', 'symlink', /symlink/, () => fs.symlinkSync(outside, runs)],
    ['attempts', 'symlink', /symlink/, () => fs.symlinkSync(outside, attempts)],
    ['plan_reviews', 'symlink', /symlink/, () => fs.symlinkSync(outside, plans)],
    ['plan_reviews', 'invalid UTF-8', /not valid/, () => fs.writeFileSync(plans, Buffer.from([0x7b, 0xc3, 0x28]))],
  ];
  for (const [source, how, re, breakIt] of cases) {
    const label = `${source}: ${how}`;
    for (const file of files) fs.rmSync(file, { force: true });
    breakIt();
    if (source === 'runs') {
      const pb = await call('GET', `/api/projects/${projectId(repo)}/playback`);
      assert.deepEqual([pb.status, pb.json.runsStatus, pb.json.items], [200, 'error', []], label);
      assert.match(pb.json.runsError, re, label);
    }
    const w = await wraps();
    assert.deepEqual([w.ok, w.incomplete, w.read_errors_count, w.ack_timestamp, w.latest_observed_at], [true, true, 1, null, seen.timestamp], label);
    const { read_errors: errors } = w.delta.projects.find((x) => x.id === projectId(repo));
    assert.deepEqual(errors.map((e) => e.source), [source], label);
    assert.match(errors[0].error, re, label);
    for (const win of [w.delta, w.fullDay]) {
      assert.match(win.plain_english_summary[0], /could not be read cleanly/, label);
      assert.doesNotMatch(win.plain_english_summary.join(' '), /quiet/i, label);
    }
    const refused = await ack(seen.timestamp);
    assert.deepEqual([refused.status, refused.json], [409, { error: 'cannot acknowledge wrap while project telemetry has read errors', incomplete: true }], label);
    assert.equal((await wraps()).watermark.initialized, false, label);
  }

  for (const file of [...files, path.join(repoB, '.handoff', 'runs.jsonl')]) fs.rmSync(file, { force: true });
  const empty = await wraps();
  assert.deepEqual([empty.incomplete, empty.ack_timestamp, empty.latest_observed_at], [false, null, null]);
  assert.match(empty.delta.plain_english_summary[0], /All quiet/);
  const nothing = await ack(seen.timestamp);
  assert.deepEqual([nothing.status, nothing.json], [409, { error: 'cannot advance watermark past the latest recorded event' }]);
  assert.equal((await wraps()).watermark.initialized, false);

  writeJsonl(repoB, 'runs.jsonl', [seen]);
  assert.equal((await ack((await wraps()).ack_timestamp)).status, 200, 'readable again: the ack works');
});

test('[S1b] an ack is refused while the newest event is fresh, the project list is unverified, or a project folder is locked', async (t) => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { repo: repoB } = makeProject(path.join(base, 'second'), env);
  const configPath = path.join(base, 'cfg.json');
  const { call } = await startStudio({ projects: [repo, repoB], configPath, env });
  const ack = (timestamp) => call('POST', '/api/wraps/ack', { body: { timestamp }, headers: MUT });
  const wraps = async () => {
    const res = await call('GET', '/api/wraps');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return res.json;
  };
  const seen = s1bRun(2);
  const fresh = s1bRun(0, { run_id: 'fresh-run', branch: 'feat/b', timestamp: new Date(Date.now() - 20).toISOString() });
  writeJsonl(repo, 'runs.jsonl', [seen]);
  writeJsonl(repoB, 'runs.jsonl', [fresh]);

  const w = await wraps();
  assert.deepEqual([w.latest_observed_at, w.ack_timestamp, w.incomplete, w.registryErrors], [fresh.timestamp, seen.timestamp, false, []]);
  const early = await ack(fresh.timestamp);
  assert.deepEqual([early.status, early.json], [409, { error: 'cannot acknowledge events from the last minute yet' }]);

  // Every lstat at or below `locked` fails the way it does inside a folder without access permission.
  const whileLocked = async (locked, fn) => {
    const real = fs.lstatSync;
    const m = t.mock.method(fs, 'lstatSync', (p, ...rest) => {
      if (p === locked || String(p).startsWith(locked + path.sep)) throw Object.assign(new Error(`EACCES: permission denied, lstat '${p}'`), { code: 'EACCES' });
      return real.call(fs, p, ...rest);
    });
    try {
      await fn();
    } finally {
      m.mock.restore();
    }
  };
  const assertRefused = async (label, sources) => {
    const bad = await wraps();
    assert.deepEqual([bad.incomplete, bad.ack_timestamp, bad.registryErrors.map((e) => e.source)], [true, null, sources], label);
    for (const win of [bad.delta, bad.fullDay]) {
      assert.equal(win.incomplete, true, label);
      assert.match(win.plain_english_summary[0], /could not be read cleanly/, label);
    }
    const refused = await ack(seen.timestamp);
    assert.deepEqual([refused.status, refused.json], [409, { error: 'cannot acknowledge wrap while project telemetry has read errors', incomplete: true }], label);
    return bad;
  };

  await whileLocked(configPath, () => assertRefused('registry without access', ['registry']));
  const good = fs.readFileSync(configPath);
  fs.writeFileSync(configPath, 'not json');
  await assertRefused('damaged registry', ['registry']);
  fs.writeFileSync(configPath, good);
  await whileLocked(repoB, () => assertRefused('project folder without access', ['project']));

  await whileLocked(path.join(repoB, '.handoff'), async () => {
    const bad = await assertRefused('history without access', []);
    assert.deepEqual(bad.delta.projects.find((x) => x.id === projectId(repoB)).read_errors.map((e) => e.source), ['runs', 'attempts', 'plan_reviews']);
    const pb = await call('GET', `/api/projects/${projectId(repoB)}/playback`);
    assert.deepEqual([pb.status, pb.json.runsStatus, pb.json.attemptsStatus, pb.json.planReviewsStatus, pb.json.items], [200, 'error', 'error', 'error', []]);
    assert.match(pb.json.runsError, /EACCES/);
  });

  assert.equal((await wraps()).watermark.initialized, false, 'refused acks change nothing');
  fs.rmSync(repoB, { recursive: true, force: true });
  const gone = await wraps();
  assert.deepEqual([gone.incomplete, gone.ack_timestamp], [false, seen.timestamp], 'a deleted project never blocks the ack for good');
  assert.equal((await ack(gone.ack_timestamp)).status, 200);
});

test('[S1b] GET /api/wraps drops a project removed while its job still runs; the job itself stays reachable', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { repo: repoB } = makeProject(path.join(base, 'second'), env);
  const pidFile = path.join(base, 'builder.pid');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.on('SIGTERM', () => process.exit(143));
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '---\nbranch: feat/busy\n---\n# Busy\nWait.\n');
  writeJsonl(repo, 'runs.jsonl', [s1bRun(2)]);
  writeJsonl(repoB, 'runs.jsonl', [s1bRun(3, { branch: 'feat/b' })]);
  const configPath = path.join(base, 'cfg.json');
  const { call } = await startStudio({ projects: [repo, repoB], configPath, env });
  const [id, idB] = [projectId(repo), projectId(repoB)];
  const jobStatus = async () => (await call('GET', `/api/projects/${id}/job`)).json.job?.status;
  const wrapped = async () => {
    const { delta, fullDay } = (await call('GET', '/api/wraps')).json;
    return [delta, fullDay].map((win) => win.projects.map((x) => x.id).sort());
  };
  const both = [id, idB].sort();

  const started = await call('POST', `/api/projects/${id}/launch`, { body: { mode: 'single', branch: 'feat/busy' }, headers: MUT });
  assert.equal(started.status, 202, JSON.stringify(started.json));
  for (const ready = Date.now() + 15000; Date.now() < ready && !fs.existsSync(pidFile); ) await sleep(50);
  assert.ok(fs.existsSync(pidFile), 'the Builder is running');
  assert.deepEqual(await wrapped(), [both, both], 'control: a busy registered project is included');

  mutateRegistry(configPath, (list) => list.filter((p) => p !== repo)); // as another process would
  assert.deepEqual(await wrapped(), [[idB], [idB]], 'removed: out of both windows');
  assert.equal(await jobStatus(), 'running', 'the job is still reachable');
  assert.deepEqual(await wrapped(), [[idB], [idB]], 'still out after another refresh');

  const good = fs.readFileSync(configPath);
  fs.writeFileSync(configPath, 'not json');
  assert.deepEqual(await wrapped(), [[idB], [idB]], 'a damaged registry keeps the last good membership');
  fs.writeFileSync(configPath, good);

  mutateRegistry(configPath, () => []);
  assert.deepEqual(await wrapped(), [[], []], 'nothing registered: nothing reported');

  mutateRegistry(configPath, () => [repo, repoB]);
  assert.deepEqual(await wrapped(), [both, both], 'registered again: back at once');
  assert.equal(await jobStatus(), 'running', 'the job ran through every check above');
  assert.equal((await call('POST', `/api/projects/${id}/job/cancel`, { body: { jobId: started.json.job.jobId }, headers: MUT })).status, 200);
  assert.notEqual((await waitJob(call, id)).status, 'running');
});

// ───────── Studio v3 S2.1-D2: server-side dismiss / restore, >14d stale, orphaned dismissals ─────────

const D2_NOW = Date.parse('2026-12-20T12:00:00.000Z');
const D2_AT = '2026-12-19T10:00:00.000Z';
const D2_PR = 'https://github.com/x/y/pull/';
const daysAgo = (d) => new Date(D2_NOW - d * 86400000).toISOString();
const d2Git = (branches = [], over = {}) => ({
  localBranches: ['main', ...branches], baseBranch: 'main', branch: 'main', stashedBranches: [], mergedBranches: [], atBaseBranches: [], baseCommits: new Set(), ...over,
});
const d2Pr = (number, headRefName, over = {}) => ({ number, headRefName, title: `PR ${number}`, url: `${D2_PR}${number}`, state: 'OPEN', isDraft: false, updatedAt: daysAgo(1), ...over });
const d2Fail = (branch, d, over = {}) => ({ branch, timestamp: daysAgo(d), verdict: 'NEEDS_HUMAN', title: `T ${branch}`, ...over });
const SUMMARY_KEYS = ['activeCount', 'needsEyeCount', 'readyCount', 'openPrCount', 'historyCount'];

// ───────── Studio v3 S2.2-E1b1: PR checks and merge readiness on open Board cards ─────────
const E1_SHA = 'a'.repeat(40);
const E1_RUN = { branch: 'feat/a', timestamp: daysAgo(2), verdict: 'PASS', title: 'T', pr_url: `${D2_PR}1`, commit_sha: E1_SHA };
const E1_CHECK_RUN = { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://ci.example/1', workflowName: 'CI' };
const E1_CONTEXT = { __typename: 'StatusContext', context: 'deploy', state: 'SUCCESS', targetUrl: 'https://ci.example/2' };
const e1Pr = (over = {}) => d2Pr(1, 'feat/a', {
  baseRefName: 'main', isCrossRepository: false, headRefOid: E1_SHA, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED',
  statusCheckRollup: [E1_CHECK_RUN, E1_CONTEXT], ...over,
});
const e1Board = (runs, pr, git = {}) => {
  const out = classifyBoardRuns(runs, d2Git(['feat/a'], git), { status: 'ok', openPrs: [pr], closedPrs: [] });
  assert.equal(out.activeRuns.length, 1);
  return out.activeRuns[0].board;
};

test('[S2.2-E1b1] receipt-backed open PR: a fully proven PR is eligible, with sanitized checks and merge metadata', () => {
  const b = e1Board([E1_RUN], e1Pr());
  assert.equal(b.status, 'ready');
  assert.deepEqual([b.mergeReadiness.eligible, b.mergeReadiness.reasonCode], [true, 'ready']);
  assert.deepEqual(b.pr.checks, {
    status: 'passing', truncated: false, total: 2, passed: 2, failed: 0, pending: 0, neutral: 0, unknown: 0,
    items: [
      { name: 'test', bucket: 'passed', state: 'SUCCESS', url: 'https://ci.example/1' },
      { name: 'deploy', bucket: 'passed', state: 'SUCCESS', url: 'https://ci.example/2' },
    ],
  });
  assert.deepEqual([b.pr.baseRefName, b.pr.isCrossRepository, b.pr.mergeable, b.pr.mergeStateStatus, b.pr.reviewDecision], ['main', false, 'MERGEABLE', 'CLEAN', 'APPROVED']);
});

test('[S2.2-E1b1] receipt-backed open PR: every unproven gate is ineligible with its exact reason, and the card status is unchanged', () => {
  const failing = { ...E1_CHECK_RUN, conclusion: 'FAILURE' };
  const running = { ...E1_CHECK_RUN, status: 'IN_PROGRESS', conclusion: '' };
  for (const [reasonCode, status, checks, pr, run = {}, git = {}] of [
    ['ci_failing', 'ready', 'failing', { statusCheckRollup: [failing, E1_CONTEXT] }],
    ['ci_pending', 'ready', 'pending', { statusCheckRollup: [running, E1_CONTEXT] }],
    ['ci_none', 'ready', 'none', { statusCheckRollup: [] }],
    ['ci_unknown', 'ready', 'unknown', { statusCheckRollup: undefined }],
    ['changes_since_review', 'changes_since_review', 'passing', { headRefOid: 'b'.repeat(40) }],
    ['pr_draft', 'pr_draft', 'passing', { isDraft: true }],
    ['branch_parked', 'parked', 'passing', {}, {}, { stashedBranches: ['feat/a'] }],
    ['merge_conflict', 'ready', 'passing', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
    ['pr_fork_or_unknown', 'ready', 'passing', { isCrossRepository: true }],
    ['run_not_passed', 'needs_eye', 'passing', {}, { verdict: 'NEEDS_HUMAN' }],
    ['pr_unreviewed', 'pr_unreviewed', 'passing', { headRefOid: 'b'.repeat(40) }, { pr_url: `${D2_PR}7` }],
  ]) {
    const b = e1Board([{ ...E1_RUN, ...run }], e1Pr(pr), git);
    assert.deepEqual([b.mergeReadiness.eligible, b.mergeReadiness.reasonCode, b.status, b.pr.checks.status], [false, reasonCode, status, checks], reasonCode);
    assert.deepEqual([b.mode, b.closedReason], ['active', null], reasonCode);
    for (const item of b.pr.checks.items) assert.deepEqual(Object.keys(item), ['name', 'bucket', 'state', 'url'], 'only the sanitized check fields are kept');
  }
});

test('[S2.2-E1b1] standalone open PR: checks are shown, the status order is kept, and it is never eligible without a Studio run', () => {
  const parked = { stashedBranches: ['feat/a'] };
  for (const [name, status, reasonCode, pr, git] of [
    ['parked draft', 'parked', 'branch_parked', { isDraft: true }, parked],
    ['parked', 'parked', 'branch_parked', {}, parked],
    ['draft', 'pr_draft', 'pr_draft', { isDraft: true }, {}],
    ['fork', 'pr_open', 'pr_fork_or_unknown', { isCrossRepository: true }, {}],
    ['open', 'pr_open', 'no_studio_run', {}, {}],
  ]) {
    const b = e1Board([], e1Pr(pr), git);
    assert.deepEqual([b.kind, b.status, b.mergeReadiness.eligible, b.mergeReadiness.reasonCode], ['pr', status, false, reasonCode], name);
    assert.deepEqual([b.pr.checks.status, b.pr.checks.passed, b.pr.checks.total], ['passing', 2, 2], name);
  }
});

test('[S2.2-E1b1] closed and merged PRs have null checks and no merge readiness; malformed metadata reads as null', () => {
  for (const [state, extra] of [['MERGED', { mergedAt: daysAgo(1) }], ['CLOSED', {}]]) {
    const closed = { number: 1, headRefName: 'feat/a', title: 'PR 1', url: `${D2_PR}1`, state, headRefOid: E1_SHA, updatedAt: daysAgo(1), ...extra };
    const { board } = classifyBoardRuns([E1_RUN], d2Git(['feat/a']), { status: 'ok', openPrs: [], closedPrs: [closed] }).historyRuns[0];
    assert.deepEqual([board.pr.state, board.pr.checks, board.mergeReadiness ?? null], [state, null, null]);
  }
  const { pr } = e1Board([E1_RUN], e1Pr({ baseRefName: 7, isCrossRepository: 'false', mergeable: 'yes', mergeStateStatus: {}, reviewDecision: null }));
  assert.deepEqual([pr.baseRefName, pr.isCrossRepository, pr.mergeable, pr.mergeStateStatus, pr.reviewDecision], [null, null, null, null, null]);
  const long = e1Board([E1_RUN], e1Pr({ baseRefName: 'x'.repeat(300), mergeStateStatus: 'x'.repeat(300), reviewDecision: 'x'.repeat(300) })).pr;
  assert.deepEqual([long.baseRefName.length, long.mergeStateStatus.length, long.reviewDecision.length], [200, 40, 40]);
});

test('[S2.1-D2] boardRunKey: separate per open PR, stable when a closed PR is attached, always a valid run key', () => {
  const t = daysAgo(1);
  const r = { branch: 'feat/a', timestamp: t };
  const withPr = (state, n) => ({ ...r, board: { pr: { state, url: `${D2_PR}${n}` } } });
  assert.equal(boardRunKey(r), `feat/a|${t}`);
  assert.equal(boardRunKey(withPr('OPEN', 1)), `feat/a|${t}|${D2_PR}1`);
  assert.equal(boardRunKey(withPr('OPEN', 2)), `feat/a|${t}|${D2_PR}2`, 'a replacement PR is a new card');
  assert.equal(boardRunKey({ ...r, pr_url: `${D2_PR}1` }), `feat/a|${t}|${D2_PR}1`);
  assert.equal(boardRunKey({ ...withPr('OPEN', 2), pr_url: `${D2_PR}1` }), `feat/a|${t}|${D2_PR}2`);
  for (const state of ['CLOSED', 'MERGED']) {
    assert.equal(boardRunKey(withPr(state, 3)), boardRunKey(r), state);
    assert.equal(boardRunKey({ ...withPr(state, 3), pr_url: `${D2_PR}1` }), `feat/a|${t}|${D2_PR}1`, state);
  }
  assert.equal(boardRunKey({ branch: 'feat/a', board: { kind: 'pr', pr: { url: `${D2_PR}4` } } }), `pr|${D2_PR}4`);

  // The same receipt before and after GitHub finishes loading.
  const fail = d2Fail('feat/a', 1, { commit_sha: 'abc1234' });
  const cardWith = (gh) => classifyBoardRuns([fail], d2Git(['feat/a']), gh).activeRuns[0];
  const loaded = cardWith({ status: 'ok', openPrs: [], closedPrs: [d2Pr(5, 'feat/a', { state: 'CLOSED', headRefOid: 'abc1234f' })] });
  assert.equal(loaded.board.pr.state, 'CLOSED', 'the closed PR really is attached');
  assert.equal(loaded.board.runKey, cardWith({ status: 'loading' }).board.runKey);

  const hashed = ['x'.repeat(300), 'feat/\x07bell'].map((branch) => boardRunKey({ branch, timestamp: t }));
  for (const k of hashed) assert.match(k, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(hashed[0], hashed[1]);
  const proto = boardRunKey({ branch: '__proto__', timestamp: t });
  assert.equal(proto, `__proto__|${t}`);
  for (const k of [...hashed, proto]) assert.equal(isValidRunKey(k), true, k);

  const board = classifyBoardRuns([fail, d2Fail('feat/old', 20)], d2Git(['feat/a', 'feat/old']), { status: 'ok', openPrs: [d2Pr(6, 'feat/a')], closedPrs: [] }, { nowMs: D2_NOW });
  assert.deepEqual(activeCardsOf(board).map((c) => [c.key, c.runKey, c.stale, c.dismissable, c.needsEye]), [
    [`feat/a|${t}`, `feat/a|${t}|${D2_PR}6`, false, false, true],
    [`feat/old|${daysAgo(20)}`, `feat/old|${daysAgo(20)}`, true, true, false],
  ]);
  assert.deepEqual(activeCardsOf({ activeRuns: [r] }).map((c) => [c.runKey, c.stale, c.dismissable]), [[`feat/a|${t}`, false, true]], 'works without board fields');
});

test('[S2.1-D2] classifyBoardRuns: only a dated failure over 14 days old with no stash or open PR is stale, and only when the time is known', () => {
  const runs = [
    d2Fail('feat/13d', 13), d2Fail('feat/14d', 14), d2Fail('feat/15d', 15), d2Fail('feat/parked', 20), d2Fail('feat/pr', 20),
    d2Fail('feat/ready', 20, { verdict: 'PASS', pr_url: `${D2_PR}2` }), d2Fail('feat/local', 20, { verdict: 'PASS' }), { branch: 'feat/no-time', verdict: 'NEEDS_HUMAN' },
  ];
  const git = d2Git(runs.map((r) => r.branch), { stashedBranches: ['feat/parked'] });
  const gh = { status: 'ok', openPrs: [d2Pr(1, 'feat/pr'), d2Pr(2, 'feat/ready'), d2Pr(3, 'feat/only-pr', { updatedAt: daysAgo(20) })], closedPrs: [] };
  assert.equal(STALE_RUN_AGE_MS, 14 * 86400000);
  const before = classifyBoardRuns(runs, git, gh);
  for (const opts of [undefined, {}, { nowMs: null }, { nowMs: NaN }, { nowMs: Infinity }, { nowMs: String(D2_NOW) }]) {
    const none = classifyBoardRuns(runs, git, gh, opts);
    assert.equal(none.staleNeedsEyeCount, 0);
    assert.ok(none.activeRuns.every((r) => r.board.stale === false));
  }
  const out = classifyBoardRuns(runs, git, gh, { nowMs: D2_NOW });
  const by = Object.fromEntries(out.activeRuns.map((r) => [r.branch, r.board]));
  assert.deepEqual([by['feat/ready'].status, by['feat/local'].status, by['feat/parked'].status], ['ready', 'passed_local', 'parked']);
  assert.deepEqual(out.activeRuns.filter((r) => r.board.stale).map((r) => r.branch), ['feat/15d']);
  assert.equal(out.staleNeedsEyeCount, 1);
  assert.equal(out.activeRuns.length, 9);
  assert.deepEqual(Object.keys(out.boardSummary), SUMMARY_KEYS);
  assert.deepEqual(out.boardSummary, { ...before.boardSummary, needsEyeCount: before.boardSummary.needsEyeCount - 1 }, 'a stale card leaves only the urgent count');
  assert.equal(out.boardSummary.needsEyeCount, activeCardsOf(out).filter((c) => c.needsEye).length);
  assert.ok(out.activeRuns.every((r) => !('resolved' in r.board)));
});

test('[S2.1-D2] classifyBoardRuns: a dismissed card moves out of every active count; parked stashes and open PRs never do', () => {
  const runs = [d2Fail('feat/a', 1), d2Fail('feat/b', 16), d2Fail('feat/c', 3, { pr_url: `${D2_PR}8` })];
  const [a, b, c] = runs.map((r) => boardRunKey(r));
  const git = d2Git(['feat/a', 'feat/b', 'feat/c']);
  const later = '2026-12-19T09:00:00.000-05:00'; // 14:00Z: later than D2_AT although it sorts before it as text
  const out = classifyBoardRuns(runs, git, {}, { dismissedRuns: { [a]: D2_AT, [b]: later, 'bad\x07key': D2_AT, 'feat/c|x': 'yesterday' }, nowMs: D2_NOW });
  assert.deepEqual(out.activeRuns.map((r) => r.branch), ['feat/c']);
  assert.deepEqual([out.boardSummary.activeCount, out.boardSummary.needsEyeCount, out.staleNeedsEyeCount, out.dismissedCount], [1, 1, 0, 2]);
  assert.deepEqual(out.dismissedItems.map((r) => r.branch), ['feat/b', 'feat/a'], 'newest dismissal first');
  const d = out.dismissedItems[0].board;
  assert.deepEqual([d.mode, d.status, d.originalStatus, d.runKey, d.stale, d.dismissed, d.dismissedAt, d.dismissable], ['dismissed', 'dismissed', 'needs_eye', b, true, true, later, true]);
  assert.deepEqual([out.activeRuns[0].board.dismissed, out.activeRuns[0].board.dismissedAt, out.activeRuns[0].board.dismissable], [false, null, true]);
  assert.deepEqual(out.orphanDismissedRuns, [], 'invalid entries are ignored');

  const { state: _omit, ...noState } = d2Pr(9, 'feat/a');
  const dismissedRuns = { [a]: D2_AT, [c]: D2_AT };
  for (const [label, g, openPrs] of [
    ['stash', { ...git, stashedBranches: ['feat/a', 'feat/c'] }, []],
    ['open PR', git, [d2Pr(9, 'feat/a'), d2Pr(10, 'feat/c')]],
    ['open PR without state', git, [noState, { ...noState, number: 10, url: `${D2_PR}10`, headRefName: 'feat/c' }]],
  ]) {
    const kept = classifyBoardRuns(runs, g, { status: 'ok', openPrs, closedPrs: [] }, { dismissedRuns, nowMs: D2_NOW });
    assert.equal(kept.dismissedCount, 0, label);
    assert.equal(kept.activeRuns.length, 3, label);
    assert.deepEqual(kept.activeRuns.filter((r) => !r.board.dismissable).map((r) => r.branch), ['feat/a', 'feat/c'], label);
    assert.deepEqual(kept.orphanDismissedRuns, [[a, runs[0]], [c, runs[2]]].map(([key, r]) => (
      { key, dismissedAt: D2_AT, reason: 'protected_active', branch: r.branch, title: r.title, timestamp: r.timestamp })), label);
    if (openPrs.length) assert.equal(kept.activeRuns[0].board.runKey, `${a}|${D2_PR}9`, label);
  }

  // Cards with no receipt at all are protected under their own key too.
  const bareGit = d2Git([], { stashedBranches: ['feat/stash'] });
  const bareGh = { status: 'ok', openPrs: [noState], closedPrs: [] };
  const keys = classifyBoardRuns([], bareGit, bareGh).activeRuns.map((r) => r.board.runKey);
  assert.deepEqual(keys.slice().sort(), ['feat/stash|', `pr|${D2_PR}9`]);
  const still = classifyBoardRuns([], bareGit, bareGh, { dismissedRuns: Object.fromEntries(keys.map((k) => [k, D2_AT])) });
  assert.deepEqual([still.activeRuns.length, still.dismissedCount, still.orphanDismissedRuns.map((o) => o.reason)], [2, 0, ['protected_active', 'protected_active']]);
});

test('[S2.1-D2] classifyBoardRuns: every dismissed key that hides nothing is listed, and merged or superseded receipts keep their identity', () => {
  const merged = d2Fail('feat/merged', 10, { commit_sha: 'abc1234' });
  const old = d2Fail('feat/busy', 30);
  const newer = Array.from({ length: 60 }, (_, i) => d2Fail('feat/busy', 2 + i / 10));
  const git = d2Git(['feat/merged', 'feat/busy']);
  const keyBefore = (r) => classifyBoardRuns([r], git, {}).activeRuns[0].board.runKey;
  const mergedKey = keyBefore(merged);
  const mergedPrKey = `${mergedKey}|${D2_PR}7`;
  const oldKey = keyBefore(old);
  const hashKey = `sha256:${'0'.repeat(64)}`;
  const gh = { status: 'ok', openPrs: [], closedPrs: [d2Pr(7, 'feat/merged', { state: 'MERGED', mergedAt: daysAgo(5), headRefOid: 'abc1234f' })] };
  const alone = classifyBoardRuns([merged], git, gh).historyRuns[0].board;
  assert.deepEqual([alone.status, alone.pr.url], ['merged', `${D2_PR}7`], 'the merged receipt really gains PR metadata');

  const out = classifyBoardRuns([...newer, merged, old], git, gh, {
    dismissedRuns: { [hashKey]: D2_AT, 'gone|x': D2_AT, [oldKey]: D2_AT, [mergedPrKey]: D2_AT, [mergedKey]: daysAgo(0) }, nowMs: D2_NOW,
  });
  assert.equal(out.historyRuns.length, 50);
  assert.equal(out.historyRuns.some((r) => r.timestamp === old.timestamp), false, 'the old receipt is past the slice');
  const closed = (key, r, dismissedAt = D2_AT) => ({ key, dismissedAt, reason: 'closed_or_superseded', branch: r.branch, title: r.title, timestamp: r.timestamp });
  const unmatched = (key) => ({ key, dismissedAt: D2_AT, reason: 'unmatched', branch: null, title: null, timestamp: null });
  assert.deepEqual(out.orphanDismissedRuns, [
    closed(mergedKey, merged, daysAgo(0)), closed(oldKey, old), closed(mergedPrKey, merged), unmatched('gone|x'), unmatched(hashKey),
  ], 'newest dismissal first, then by key');
  assert.deepEqual([out.dismissedCount, out.activeRuns.length], [0, 1]);
});

test('[S2.1-D2] gitInfoAsync: a branch name that starts with U+00A0 is reported exactly, checked out or not', async () => {
  const { gitInfoAsync } = await import('../lib/studio.mjs');
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const name = '\u00A0feat/nbsp';
  g(['checkout', '-q', '-b', name]);
  g(['commit', '-q', '--allow-empty', '-m', 'x']);
  const info = await gitInfoAsync(repo, env);
  assert.equal(info.branch, name);
  assert.deepEqual(info.localBranches.slice().sort(), ['main', name]);
  assert.ok(info.branchShas[name].sha);
  g(['checkout', '-q', 'main']);
  g(['merge', '-q', '--no-ff', '-m', 'merge', name]);
  const merged = await gitInfoAsync(repo, env);
  assert.equal(merged.branch, 'main');
  assert.deepEqual(merged.mergedBranches, [name]);
});

test('[S2.1-D2] POST /runs/dismiss and /runs/restore: gated, validated, reflected in both reads, and saved only beside the registry', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  for (const b of ['feat/a', 'feat/old']) g(['branch', '-q', b]);
  writeJsonl(repo, 'runs.jsonl', [s1bRun(24 * 20, { branch: 'feat/old', verdict: 'NEEDS_HUMAN' }), s1bRun(2, { verdict: 'NEEDS_HUMAN' })]);
  const configPath = path.join(base, 'studio-projects.json');
  const settingsFile = path.join(base, 'studio-settings.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const at = `/api/projects/${projectId(repo)}`;
  const post = (what, body, headers = {}) => call('POST', `${at}/runs/${what}`, { body, headers: { ...MUT, ...headers } });
  const read = async () => ({ st: (await call('GET', `${at}/state`)).json, sum: (await call('GET', '/api/projects')).json.projects[0] });
  const handoff = treeOf(path.join(repo, '.handoff'));

  const first = await read();
  const key = first.st.activeRuns.find((r) => r.branch === 'feat/a').board.runKey;
  assert.deepEqual(Object.keys(first.st.boardSummary), SUMMARY_KEYS);
  assert.deepEqual(
    [first.st.dismissedItems, first.st.orphanDismissedRuns, first.st.dismissedRuns, first.st.dismissedMaxRetained, first.st.dismissedSettingsStatus, first.st.dismissedSettingsError],
    [[], [], {}, 300, 'missing', null],
  );
  for (const x of [first.st, first.sum]) assert.deepEqual([x.staleNeedsEyeCount, x.dismissedCount], [1, 0]);
  assert.deepEqual([first.st.boardSummary.needsEyeCount, first.st.project.needsEyeCount, first.sum.needsEyeCount], [1, 1, 1]);

  for (const [what, body] of [['dismiss', { keys: [key] }], ['restore', { key }]]) {
    assert.equal((await call('POST', `${at}/runs/${what}`, { body })).status, 403, 'no studio header');
    assert.equal((await post(what, body, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(what, body, { Host: 'evil.example' })).status, 403);
    assert.equal((await call('GET', `${at}/runs/${what}`)).status, 405);
    assert.equal((await call('PUT', `${at}/runs/${what}`, { body, headers: MUT })).status, 405);
    assert.equal((await call('POST', `/api/projects/deadbeef0000/runs/${what}`, { body, headers: MUT })).status, 404);
  }
  const sparse = [key];
  sparse[2] = key; // JSON turns the hole into null
  for (const keys of [undefined, null, key, [], [''], [1], ['__proto__'], ['a\x07'], ['x'.repeat(241)], sparse, Array.from({ length: 101 }, (_, i) => `k${i}`)]) {
    assert.equal((await post('dismiss', { keys })).status, 400, JSON.stringify(keys)?.slice(0, 80));
  }
  for (const bad of [undefined, null, '', 1, [key], 'a\x07']) assert.equal((await post('restore', { key: bad })).status, 400, JSON.stringify(bad));
  assert.equal((await post('dismiss', '{nope')).status, 400);
  assert.equal(fs.existsSync(settingsFile), false, 'refused requests write nothing');

  const done = await post('dismiss', { keys: [key, 'gone|x'] });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.deepEqual([done.json.ok, Object.keys(done.json.dismissedRuns).sort(), done.json.added, done.json.maxRetained], [true, [key, 'gone|x'].sort(), 2, 300]);
  const hidden = await read();
  assert.deepEqual(hidden.st.activeRuns.map((r) => r.branch), ['feat/old']);
  assert.deepEqual(hidden.st.dismissedItems.map((r) => [r.branch, r.board.runKey, r.board.originalStatus]), [['feat/a', key, 'needs_eye']]);
  assert.deepEqual(hidden.st.orphanDismissedRuns.map((o) => [o.key, o.reason]), [['gone|x', 'unmatched']]);
  assert.deepEqual([hidden.st.dismissedRuns, hidden.st.dismissedSettingsStatus], [done.json.dismissedRuns, 'ok']);
  assert.deepEqual([hidden.st.boardSummary.needsEyeCount, hidden.st.project.needsEyeCount, hidden.st.dismissedCount], [0, 0, 1]);
  assert.deepEqual([hidden.sum.needsEyeCount, hidden.sum.dismissedCount, hidden.sum.activeCards.length], [0, 1, 1]);

  const back = await post('restore', { key });
  assert.deepEqual([back.status, back.json.ok, back.json.restored, Object.keys(back.json.dismissedRuns)], [200, true, true, ['gone|x']]);
  assert.equal((await post('restore', { key: 'gone|x' })).json.restored, true);
  assert.equal((await post('restore', { key: 'gone|x' })).json.restored, false, 'already restored');
  const restored = await read();
  assert.deepEqual([restored.sum.needsEyeCount, restored.st.boardSummary.needsEyeCount, restored.st.dismissedCount, restored.st.orphanDismissedRuns], [1, 1, 0, []]);
  assert.deepEqual(treeOf(path.join(repo, '.handoff')), handoff, 'zero writes inside the project');

  fs.writeFileSync(settingsFile, '{broken');
  assert.equal((await post('dismiss', { keys: [key] })).status, 500);
  assert.equal((await post('restore', { key })).status, 500);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), '{broken', 'a damaged file is never overwritten');
  const damaged = await read();
  assert.equal(damaged.st.dismissedSettingsStatus, 'error');
  assert.ok(damaged.st.dismissedSettingsError);
  assert.equal(damaged.sum.needsEyeCount, 1, 'nothing is hidden when the saved list cannot be read');
});

test('[S2.1-D2] dismiss and restore work while a job runs, and are refused once the project is removed', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const pidFile = path.join(base, 'builder.pid');
  env.PROJECT000_CLAUDE_BIN = fake(path.join(base, 'bins'), 'claude-wait', `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.on('SIGTERM', () => process.exit(143));
setTimeout(() => {}, 60000);`);
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), '---\nbranch: feat/busy\n---\n# Busy\nWait.\n');
  const configPath = path.join(base, 'cfg.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const id = projectId(repo);
  const post = (what, body) => call('POST', `/api/projects/${id}/${what}`, { body, headers: MUT });
  const started = await post('launch', { mode: 'single', branch: 'feat/busy' });
  assert.equal(started.status, 202, JSON.stringify(started.json));
  await until(() => fs.existsSync(pidFile), 'the Builder is running');
  assert.equal((await post('runs/dismiss', { keys: ['k|1'] })).status, 200);
  assert.equal((await post('runs/restore', { key: 'k|1' })).json.restored, true);

  // The running job keeps the id reachable, so only the on-disk membership check can refuse these.
  mutateRegistry(configPath, () => []);
  assert.equal((await post('runs/dismiss', { keys: ['k|1'] })).status, 404);
  assert.equal((await post('runs/restore', { key: 'k|1' })).status, 404);
  assert.equal((await call('GET', `/api/projects/${id}/job`)).json.job.status, 'running', 'the job ran through every check above');
  assert.equal((await post('job/cancel', { jobId: started.json.job.jobId })).status, 200);
  // Once the job ends, nothing keeps the removed project reachable.
  for (const deadline = Date.now() + 15000; Date.now() < deadline && (await call('GET', `/api/projects/${id}/job`)).status !== 404; ) await sleep(50);
  assert.equal((await call('GET', `/api/projects/${id}/job`)).status, 404, 'the stopped job is gone with its project');
  assert.equal((await post('runs/dismiss', { keys: ['k|1'] })).status, 404, 'removed and idle');
});

test('[S2.1-D2] a project removed while a dismiss or restore body is still arriving gets 404 and the saved list is unchanged', async () => {
  for (const what of ['dismiss', 'restore']) {
    const base = tmp();
    const env = studioEnv(base);
    const { repo } = makeProject(base, env);
    const configPath = path.join(base, 'studio-projects.json');
    const settingsFile = path.join(base, 'studio-settings.json');
    const { call, open } = await startStudio({ projects: [repo], configPath, env });
    const at = `/api/projects/${projectId(repo)}/runs`;
    assert.equal((await call('POST', `${at}/dismiss`, { body: { keys: ['saved|1'] }, headers: MUT })).status, 200);
    const saved = fs.readFileSync(settingsFile, 'utf8');
    const body = JSON.stringify(what === 'dismiss' ? { keys: ['late|1'] } : { key: 'saved|1' });

    const pending = open('POST', `${at}/${what}`, MUT);
    let answered = false;
    const mark = () => { answered = true; };
    pending.done.then(mark, mark);
    pending.req.write(body.slice(0, 5));
    await sleep(100);
    mutateRegistry(configPath, () => []);
    assert.deepEqual(registryOf(configPath), []);
    await sleep(100);
    assert.equal(answered, false, `${what}: accepted before the removal and still waiting for its body`);
    pending.req.end(body.slice(5));
    const late = await pending.done;
    assert.equal(late.status, 404, `${what}: ${JSON.stringify(late.json)}`);
    assert.equal(late.json.error, 'unknown project id');
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), saved, `${what}: the saved list is byte-for-byte unchanged`);

    // The same body is accepted once the project is registered again, so only the removal refused it.
    mutateRegistry(configPath, () => [repo]);
    assert.equal((await call('POST', `${at}/${what}`, { body, headers: MUT })).status, 200, what);
    assert.notEqual(fs.readFileSync(settingsFile, 'utf8'), saved, what);
  }
});

// ───────── S2.2-B0: server truth fields on every project list summary ─────────
const summaryOf = async (call, id) => {
  const r = await call('GET', '/api/projects');
  assert.equal(r.status, 200);
  return r.json.projects.find((p) => p.id === id);
};

test('[S2.2-B0] runsStatus on GET /api/projects is missing / ok / error and always matches the state route', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const handoff = path.join(repo, '.handoff');
  const runs = path.join(handoff, 'runs.jsonl');
  const check = async (want, label) => {
    const st = await call('GET', `/api/projects/${id}/state`);
    assert.equal(st.status, 200, label);
    assert.deepEqual([(await summaryOf(call, id)).runsStatus, st.json.playback.runsStatus], [want, want], label);
  };

  await check('ok', 'valid logbook');
  const outside = path.join(base, 'outside.jsonl');
  fs.renameSync(runs, outside);
  await check('missing', 'no logbook');
  fs.symlinkSync(outside, runs);
  await check('error', 'symlinked logbook');
  fs.rmSync(runs);
  fs.writeFileSync(runs, Buffer.from([0x7b, 0xc3, 0x28]));
  await check('error', 'invalid UTF-8');
  fs.rmSync(runs);
  fs.renameSync(handoff, path.join(base, 'real-handoff'));
  await check('missing', 'no .handoff at all');
  fs.symlinkSync(path.join(base, 'real-handoff'), handoff);
  await check('error', 'symlinked .handoff');
});

test('[S2.2-B0] dismissedSettingsStatus on GET /api/projects is missing / ok / error and always matches the state route', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'studio-projects.json'), env });
  const id = projectId(repo);
  const check = async (want) => {
    const st = (await call('GET', `/api/projects/${id}/state`)).json;
    const sum = await summaryOf(call, id);
    assert.deepEqual([sum.dismissedSettingsStatus, st.dismissedSettingsStatus], [want, want]);
    return sum;
  };

  // A recent failed run on an unmerged branch: it needs an eye until it is dismissed.
  const run = { ...RUNS[1], timestamp: hoursAgo(2) };
  commitOn(repo, env, run.branch, hoursAgo(3), 'bravo.txt');
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), `${JSON.stringify(run)}\n`);
  const before = await check('missing');
  assert.deepEqual([before.needsEyeCount, before.dismissedCount], [1, 0]);
  assert.equal((await call('POST', `/api/projects/${id}/runs/dismiss`, { body: { keys: [boardRunKey(run)] }, headers: MUT })).status, 200);
  const dismissed = await check('ok');
  assert.deepEqual([dismissed.needsEyeCount, dismissed.dismissedCount], [0, 1], 'saved dismissals still reach the board');
  fs.writeFileSync(path.join(base, 'studio-settings.json'), '{broken');
  const broken = await check('error');
  assert.deepEqual([broken.needsEyeCount, broken.dismissedCount], [1, 0], 'unreadable settings hide nothing');
});

test('[S2.2-B0] liveActive on GET /api/projects is true only for a fresh, active, safely readable pulse', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const file = path.join(repo, '.handoff', 'live-state.json');
  const check = async (want, label) => assert.equal((await summaryOf(call, id)).liveActive, want, label);

  await check(false, 'absent');
  writePulse(repo, livePulse());
  await check(true, 'fresh and active');
  writePulse(repo, livePulse({ updated_at: new Date(Date.now() - 66 * 60_000).toISOString() }));
  await check(false, 'stale');
  writePulse(repo, livePulse({ active: false }));
  await check(false, 'inactive');
  writePulse(repo, '{"schema":1,');
  await check(false, 'corrupt');
  writePulse(repo, livePulse({ stream: ['x'.repeat(MAX_LIVE_STATE_BYTES)] }));
  await check(false, 'oversized');
  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, JSON.stringify(livePulse()));
  fs.rmSync(file);
  fs.symlinkSync(outside, file);
  await check(false, 'symlinked');
});

test('[S2.2-B0] githubRefreshing on GET /api/projects follows the background check, cold and warm, and is false when GitHub is unavailable', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const hold = path.join(base, 'hold');
  // PR lists wait for as long as the hold file exists, so "in flight" never depends on a guessed delay.
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-held', `const fs = require('node:fs');
if (args[0] !== 'pr') process.exit(0);
const tick = () => (fs.existsSync(${JSON.stringify(hold)}) ? setTimeout(tick, 20) : process.stdout.write('[]'));
tick();`);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const gh = async () => {
    const p = await summaryOf(call, id);
    return [p.githubStatus, p.githubRefreshing];
  };
  const settled = () => until(async () => (await gh())[1] === false, 'the GitHub check to settle');

  assert.deepEqual(await gh(), ['unavailable', false], 'no origin');
  g(['remote', 'add', 'origin', path.join(base, 'origin.git')]);
  const off = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg-off.json'), env: { ...env, PROJECT000_STUDIO_NO_GH: '1' } });
  const disabled = await summaryOf(off.call, id);
  assert.deepEqual([disabled.githubStatus, disabled.githubRefreshing], ['unavailable', false], 'checks disabled');

  fs.writeFileSync(hold, '');
  assert.deepEqual(await gh(), ['loading', true], 'cold check in flight');
  fs.rmSync(hold);
  await settled();
  assert.deepEqual(await gh(), ['ok', false], 'cold check settled');

  fs.writeFileSync(hold, '');
  assert.equal((await call('GET', `/api/projects/${id}/state?refresh=1`)).status, 200);
  assert.deepEqual(await gh(), ['ok', true], 'forced refresh in flight behind a warm cache');
  fs.rmSync(hold);
  await settled();
  assert.deepEqual(await gh(), ['ok', false], 'forced refresh settled');
});

// ───────── S2.2-E1b1-2: GitHub evidence is bound to the verified origin it was fetched for ─────────
const ghUrl = (name) => `https://github.com/org/${name}.git`;
const prUrlOf = (name) => `https://github.com/org/${name}/pull/1`;

// One project with origin org/a and one passed run. The fake gh answers for the repository named by --repo with an open PR
// on that run's branch and commit, so the PR link alone shows whose evidence was used. It logs every call it gets, and its
// PR lists wait while `hold(name)` is on.
async function originFixture(opts = {}) {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['remote', 'add', 'origin', ghUrl('a')]);
  const head = 'a'.repeat(40);
  writeJsonl(repo, 'runs.jsonl', [s1bRun(2, { commit_sha: head })]);
  const log = path.join(base, 'gh-calls.log');
  fs.writeFileSync(log, '');
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-origin', `const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (args[0] !== 'pr') process.exit(0);
const i = args.indexOf('--repo');
const name = i < 0 ? 'none' : args[i + 1].split('/').pop();
const pr = { number: 1, url: 'https://github.com/org/' + name + '/pull/1', title: name, state: 'OPEN', isDraft: false, headRefName: 'feat/a', headRefOid: ${JSON.stringify(head)}, updatedAt: new Date().toISOString() };
const tick = () => (fs.existsSync(${JSON.stringify(base)} + '/hold-' + name) ? setTimeout(tick, 20) : process.stdout.write(JSON.stringify(args.includes('open') ? [pr] : [])));
tick();`);
  const server = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env, allowNonGithubOriginGh: false, ...opts });
  const at = `/api/projects/${projectId(repo)}`;
  const github = async (query = '') => (await server.call('GET', `${at}/state${query}`)).json.github;
  const allCalls = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return {
    ...server, base, env, repo, g, at, github, allCalls,
    prCalls: () => allCalls().filter((a) => a[0] === 'pr'),
    setOrigin: (url) => g(['remote', 'set-url', 'origin', url]),
    hold: (name, on) => (on ? fs.writeFileSync(path.join(base, `hold-${name}`), '') : fs.rmSync(path.join(base, `hold-${name}`))),
    // The PR link that the two read-only routes attach to the run.
    links: async () => [
      (await server.call('GET', `${at}/playback`)).json.items[0].linked_pr.pr_url,
      (await server.call('GET', '/api/wraps')).json.fullDay.projects[0].technical_receipts.pr_urls[0] ?? null,
    ],
  };
}
const openUrls = (github) => github.openPrs.map((p) => p.url);

test('[S2.2-E1b1-2] [S0] origin credentials, raw origin URLs and fingerprints never reach any response', async () => {
  const { gitInfoAsync } = await import('../lib/studio.mjs');
  const f = await originFixture({ allowNonGithubOriginGh: true });
  for (const [url, status] of [
    ['https://user:s3cr3t-token@github.com/org/repo.git', 'unavailable'],
    ['https://user:s3cr3t-token@gitlab.example/org/repo.git', 'unavailable'],
    ['https://s3cr3t-token@gitlab.example/org/repo.git', 'ok'], // accepted here, so its cached evidence is served too
  ]) {
    f.setOrigin(url);
    const { originFingerprint } = await gitInfoAsync(f.repo, sanitizedGitEnv(f.env));
    assert.match(originFingerprint, /^[0-9a-f]{64}$/);
    for (const route of [`${f.at}/state`, `${f.at}/state?awaitGh=1`, `${f.at}/playback`, '/api/wraps', '/api/projects']) {
      const res = await f.call('GET', route);
      assert.equal(res.status, 200, route);
      if (route.endsWith('awaitGh=1')) assert.equal(res.json.github.status, status, url);
      const body = res.buf.toString();
      for (const secret of ['s3cr3t-token', 'gitlab.example', url, originFingerprint, 'originFingerprint', 'originUrl']) {
        assert.equal(body.includes(secret), false, `${route} leaks ${secret}`);
      }
    }
  }
});

test('[S2.2-E1b1-2] gitInfoAsync: any origin fact that cannot be read means no origin and no fingerprint', async () => {
  const { gitInfoAsync } = await import('../lib/studio.mjs');
  const { gitAsync } = await import('../lib/runner.mjs');
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const origin = async (runGit) => {
    const { hasOrigin, originFingerprint } = await gitInfoAsync(repo, env, runGit);
    return [hasOrigin, originFingerprint];
  };
  assert.deepEqual(await origin(), [false, null], 'no origin');
  g(['remote', 'add', 'origin', ghUrl('a')]);
  const [has, fp] = await origin();
  assert.deepEqual([has, /^[0-9a-f]{64}$/.test(fp)], [true, true]);
  for (const cmd of [
    'rev-parse --git-dir', 'rev-parse --git-common-dir', 'remote', 'config --get-all --null remote.origin.url',
    'config --get-all --null remote.origin.pushurl', 'config --get-all --null remote.origin.vcs',
    'config --get-regexp --null ^url\\..*\\.(push)?insteadof$', 'remote get-url --all origin', 'remote get-url --push --all origin',
  ]) {
    let hits = 0;
    const failing = (cwd, args, opts) => {
      if (args.join(' ') !== cmd) return gitAsync(cwd, args, opts);
      hits += 1;
      return Promise.resolve({ status: 128, stdout: '', stderr: 'fatal: simulated' });
    };
    assert.deepEqual(await origin(failing), [false, null], cmd);
    assert.equal(hits, 1, cmd);
  }
  g(['config', 'remote.origin.vcs', 'helper']);
  assert.deepEqual(await origin(), [false, null], 'an external remote helper');
  g(['config', '--unset', 'remote.origin.vcs']);
  assert.deepEqual(await origin(), [true, fp], 'the same origin has the same fingerprint again');
  g(['config', 'remote.origin.pushurl', ghUrl('b')]);
  assert.notEqual((await origin())[1], fp, 'a different push destination is a different origin');
});

test('[S2.2-E1b1-2] a legacy origin definition withdraws cached PR evidence at once, without any gh call', async () => {
  const f = await originFixture();
  assert.deepEqual(openUrls(await f.github('?awaitGh=1')), [prUrlOf('a')]);
  const served = [prUrlOf('a'), prUrlOf('a')];
  assert.deepEqual(await f.links(), served);
  const calls = f.prCalls().length;
  const branches = path.join(f.repo, '.git', 'branches');
  const remotes = path.join(f.repo, '.git', 'remotes');
  const check = async (label) => {
    const gh = await f.github('?awaitGh=1');
    assert.deepEqual([gh.status, gh.openPrs, gh.originSlug], ['unavailable', [], null], label);
    assert.deepEqual(await f.links(), [null, null], label);
  };

  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'origin'), `URL: ${ghUrl('b')}\n`);
  await check('.git/remotes/origin');
  fs.rmSync(remotes, { recursive: true });
  assert.deepEqual(await f.links(), served, 'control: the evidence was still cached');

  fs.rmSync(branches, { recursive: true, force: true });
  fs.mkdirSync(path.join(f.base, 'elsewhere'));
  fs.symlinkSync(path.join(f.base, 'elsewhere'), branches);
  await check('symlinked .git/branches');
  assert.equal(f.prCalls().length, calls);
});

test('[S2.2-E1b1-2] production: a non-GitHub origin never runs gh pr and settles; a GitHub origin is queried by --repo', async () => {
  const f = await originFixture();
  f.setOrigin('https://gitlab.example/org/a.git');
  f.g(['remote', 'add', 'upstream', ghUrl('upstream')]);
  const first = await f.github('?awaitGh=1');
  assert.deepEqual([first.status, first.error, first.originSlug, first.refreshing], ['unavailable', 'origin is not a GitHub remote', null, false]);
  assert.ok(Number.isFinite(Date.parse(first.checkedAt)));
  assert.deepEqual(await f.github(), first, 'settled: an immediate read starts nothing');
  assert.deepEqual(f.prCalls(), []);

  f.setOrigin(ghUrl('a'));
  const ok = await f.github('?awaitGh=1');
  assert.deepEqual([ok.status, ok.originSlug, openUrls(ok)], ['ok', 'org/a', [prUrlOf('a')]]);
  const calls = f.prCalls();
  assert.deepEqual(calls.map((a) => a[a.indexOf('--state') + 1]).sort(), ['closed', 'open']);
  for (const a of calls) assert.equal(a[a.indexOf('--repo') + 1], 'github.com/org/a');
});

test('[S2.2-E1b1-2] a replaced origin never sees the old evidence, also when it is replaced during a cold refresh', async () => {
  const f = await originFixture();
  f.hold('a', true);
  const pendingA = f.github('?awaitGh=1');
  await until(() => f.prCalls().length === 2, 'the PR queries for org/a');
  f.setOrigin(ghUrl('b'));
  const b = await f.github('?awaitGh=1');
  assert.deepEqual([b.status, b.originSlug, openUrls(b)], ['ok', 'org/b', [prUrlOf('b')]], 'org/b never waits for org/a');
  f.hold('a', false);
  const a = await pendingA;
  assert.deepEqual([a.status, a.openPrs, a.originSlug], ['unavailable', [], null], 'the late answer carries nobody\'s PRs');
  assert.deepEqual(await f.github(), b, 'and leaves org/b untouched');

  // Warm org/b → org/c: nothing of org/b shows while org/c is still loading.
  f.hold('c', true);
  f.setOrigin(ghUrl('c'));
  assert.deepEqual(await f.links(), [null, null]);
  const loading = await f.github();
  assert.deepEqual([loading.status, loading.openPrs, loading.originSlug], ['loading', [], null]);
  f.hold('c', false);
  assert.deepEqual(openUrls(await f.github('?awaitGh=1')), [prUrlOf('c')]);
  assert.deepEqual(await f.links(), [prUrlOf('c'), prUrlOf('c')]);
});

test('[S2.2-E1b1-2] an origin removed during a refresh: the waiting request gets no PRs and nothing restarts', async () => {
  const f = await originFixture();
  f.hold('a', true);
  const pending = f.github('?awaitGh=1');
  await until(() => f.prCalls().length === 2, 'the PR queries for org/a');
  f.g(['remote', 'remove', 'origin']);
  f.hold('a', false);
  const late = await pending;
  assert.deepEqual([late.status, late.openPrs, late.refreshing], ['unavailable', [], false]);
  const after1 = await f.github('?refresh=1&awaitGh=1');
  assert.deepEqual([after1.status, after1.error, after1.refreshing], ['unavailable', 'no origin remote', false]);
  assert.equal(f.prCalls().length, 2);
});

test('[S2.2-E1b1-2] an origin that changes and changes back while it is resolved aborts before any gh call', async () => {
  let flip = null;
  const f = await originFixture({
    resolveOriginSlug: async (...args) => {
      flip?.('b');
      const res = await resolveGithubOriginSlugAsync(...args);
      flip?.('a');
      return res;
    },
  });
  flip = (name) => f.setOrigin(ghUrl(name));
  const gh = await f.github('?awaitGh=1');
  assert.deepEqual([gh.status, gh.error, gh.openPrs], ['unavailable', 'origin changed during request', []]);
  assert.deepEqual(f.prCalls(), []);
  flip = null;
  assert.deepEqual(openUrls(await f.github('?awaitGh=1')), [prUrlOf('a')], 'control: a steady origin is checked normally');
});

test('[S2.2-E1b1-2] a forced refresh always runs, and wraps or an ack never touch the cached evidence', async () => {
  const f = await originFixture();
  await f.github('?awaitGh=1');
  assert.equal(f.prCalls().length, 2);
  const [wraps, fresh] = await Promise.all([f.call('GET', '/api/wraps'), f.github('?refresh=1&awaitGh=1')]);
  assert.equal(fresh.status, 'ok');
  assert.equal(f.prCalls().length, 4, 'refreshed beside a wrap');

  f.hold('a', true);
  await f.github('?refresh=1');
  await until(() => f.prCalls().length === 6, 'the first forced refresh');
  const second = f.github('?refresh=1&awaitGh=1');
  await until(() => f.prCalls().length === 8, 'a second forced refresh beside the first');
  f.hold('a', false);
  assert.deepEqual(openUrls(await second), [prUrlOf('a')]);

  const ack = await f.call('POST', '/api/wraps/ack', { body: { timestamp: wraps.json.ack_timestamp }, headers: MUT });
  assert.equal(ack.status, 200, JSON.stringify(ack.json));
  assert.deepEqual(await f.links(), [prUrlOf('a'), prUrlOf('a')]);
  assert.equal((await f.github()).status, 'ok');
  assert.equal(f.prCalls().length, 8);
});

test('[S2.2-E1b1-2] at most four origins stay cached per project; the oldest is dropped first', async () => {
  const f = await originFixture();
  for (const name of ['a', 'b', 'c', 'd', 'e']) {
    f.setOrigin(ghUrl(name));
    assert.deepEqual(openUrls(await f.github('?awaitGh=1')), [prUrlOf(name)]);
  }
  assert.equal(f.prCalls().length, 10);
  f.setOrigin(ghUrl('b'));
  assert.deepEqual(await f.links(), [prUrlOf('b'), prUrlOf('b')], 'second-oldest: still cached');
  f.setOrigin(ghUrl('a'));
  assert.deepEqual(await f.links(), [null, null], 'oldest: dropped');
  assert.equal(f.prCalls().length, 10);
});

test('[S2.2-E1b1-2] no gh process starts after shutdown, even when the origin check finishes later', async () => {
  let asked = false;
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  const f = await originFixture({
    resolveOriginSlug: () => {
      asked = true;
      return held;
    },
  });
  assert.equal((await summaryOf(f.call, projectId(f.repo))).githubStatus, 'loading');
  await until(() => asked, 'the origin check');
  await f.studio.close();
  answer({ ok: true, kind: 'github', slug: 'org/a', error: null });
  await sleep(500);
  assert.deepEqual(f.allCalls(), []);
});

// ───────── S2.2-E1b1-3a: one invalid PR record fails the whole GitHub refresh closed ─────────
test('[S2.2-E1b1-3a] any invalid record in either PR list empties both lists; valid records of every state pass', async () => {
  const f = await originFixture();
  commitOn(f.repo, f.env, 'feat/a', hoursAgo(3), 'a.txt'); // only a merged PR can close the run of a branch with unmerged work
  const lists = path.join(f.base, 'lists.json');
  f.env.PROJECT000_GH_BIN = fake(path.join(f.base, 'bins'), 'gh-lists', `if (args[0] !== 'pr') process.exit(0);
const lists = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(lists)}, 'utf8'));
process.stdout.write(JSON.stringify(lists[args[args.indexOf('--state') + 1]]));`);
  // A second server, so the env with this fake gh is used from its start.
  const { call } = await startStudio({ projects: [f.repo], configPath: path.join(f.base, 'cfg-lists.json'), env: f.env, allowNonGithubOriginGh: false });
  const load = async (open, closed) => {
    fs.writeFileSync(lists, JSON.stringify({ open, closed }));
    const res = await call('GET', `${f.at}/state?refresh=1&awaitGh=1`);
    assert.equal(res.status, 200);
    return res.json;
  };
  const sha = 'a'.repeat(40);
  const rec = (number, state, over = {}) => ({
    number, state, headRefName: number === 1 ? 'feat/a' : `feat/pr-${number}`, title: `PR ${number}`, url: `https://github.com/org/a/pull/${number}`, headRefOid: sha, updatedAt: hoursAgo(1), ...over,
  });
  const open = (over) => rec(1, 'OPEN', { isDraft: false, ...over });
  const merged = (over) => rec(2, 'MERGED', { mergedAt: hoursAgo(1), ...over });
  const closed = (over) => rec(3, 'CLOSED', { mergedAt: null, ...over });
  const good = [[open()], [merged(), closed()]];
  const expectOk = async (label, o, c) => {
    const { github } = await load(o, c);
    assert.deepEqual([github.status, github.error, github.openPrs, github.closedPrs], ['ok', null, o, c], label);
  };

  await expectOk('every valid state', ...good);
  await expectOk('optional fields omitted or null, uppercase commit, other slug casing', [
    open({ headRefOid: null, updatedAt: null, mergedAt: null, url: 'https://github.com/Org/A/pull/1' }),
  ], [merged({ headRefOid: 'A'.repeat(40), mergedAt: '2026-02-28T10:00:00Z' }), closed({ mergedAt: undefined, updatedAt: undefined })].map((p) => JSON.parse(JSON.stringify(p))));
  await expectOk('empty lists', [], []);

  const badDate = '2026-02-30T10:00:00Z';
  const foreign = (n) => ({ url: `https://github.com/other/a/pull/${n}` });
  const badOpen = [
    ['null', null], ['number', 7], ['string', 'x'], ['nested array', [open()]], ['empty object', {}],
    ['foreign repository', open(foreign(1))], ['MERGED in the open list', merged()], ['CLOSED in the open list', closed()],
    ['missing isDraft', open({ isDraft: undefined })], ['malformed commit', open({ headRefOid: 'not-a-sha' })], ['short commit', open({ headRefOid: 'abc1234' })],
    ['impossible updatedAt', open({ updatedAt: badDate })], ['non-string updatedAt', open({ updatedAt: 1765000000000 })], ['OPEN with mergedAt', open({ mergedAt: hoursAgo(1) })],
  ];
  // The merged variants sit on the run's own branch: accepted, they could pass for a verified merge of it.
  const own = (over) => merged({ headRefName: 'feat/a', ...over });
  const control = await load([], [own()]);
  assert.ok(control.historyRuns.some((r) => r.branch === 'feat/a' && r.board.verifiedMerge), 'control: the valid variant verifies the merge');
  const badClosed = [
    ['null', null], ['number', 7], ['nested array', [merged()]],
    ['foreign repository', own(foreign(2))], ['OPEN in the closed list', open()],
    ['malformed commit', own({ headRefOid: 'not-a-sha' })], ['short commit', own({ headRefOid: 'abc1234' })],
    ['impossible mergedAt', own({ mergedAt: badDate })], ['non-string mergedAt', own({ mergedAt: 1765000000000 })],
    ['MERGED with null mergedAt', own({ mergedAt: null })], ['MERGED without mergedAt', own({ mergedAt: undefined })],
    ['impossible updatedAt', own({ updatedAt: badDate })], ['non-string updatedAt', own({ updatedAt: 0 })],
    ['CLOSED with mergedAt', closed({ mergedAt: hoursAgo(1) })],
  ];
  const cases = [
    // The bad record comes last, behind valid ones: every element is checked, not just the first.
    ...badOpen.map(([label, bad]) => [`open: ${label}`, [...good[0], bad], good[1]]),
    ...badClosed.map(([label, bad]) => [`closed: ${label}`, good[0], [...good[1], bad]]),
    ['open: only [null]', [null], []], ['closed: only [null]', [], [null]],
  ];
  for (const [label, o, c] of cases) {
    const { github, activeRuns, historyRuns } = await load(o, c);
    assert.deepEqual(
      [github.status, github.error, github.openPrs, github.closedPrs, github.originSlug],
      ['unavailable', 'GitHub returned an invalid or mismatched pull request record', [], [], null], label,
    );
    assert.ok(Number.isFinite(Date.parse(github.checkedAt)), label);
    assert.ok(activeRuns.some((r) => r.branch === 'feat/a'), `${label}: the run stays visible as unresolved work`);
    assert.ok(![...activeRuns, ...historyRuns].some((r) => r.board.verifiedMerge), `${label}: no false verified merge`);
  }
  await expectOk('recovers on the next valid answer', ...good);
});

// ───────── S2.2-E1b1-3b: linked PRs past a full GitHub list are looked up one by one, within fixed limits ─────────
const viewUrl = (n, slug = 'org/a') => `https://github.com/${slug}/pull/${n}`;
const viewPr = (number, state, over = {}) => ({
  number, state, headRefName: `feat/pr-${number}`, baseRefName: 'main', title: `PR ${number}`, url: viewUrl(number), isDraft: false,
  headRefOid: 'a'.repeat(40), mergedAt: state === 'MERGED' ? '2026-12-01T10:00:00Z' : null, updatedAt: '2026-12-01T10:00:00Z', ...over,
});
const fillerPrs = (from, count, state) => Array.from({ length: count }, (_, i) => viewPr(from + i, state));
const FULL_OPEN = fillerPrs(5000, 100, 'OPEN');
const FULL_CLOSED = fillerPrs(6000, 200, 'MERGED');
// The PR numbers that were added behind a full list.
const numbersPast = (prs, filler) => prs.slice(filler.length).map((p) => p.number);
// One run per PR number, newest run first, each on its own branch unless `over` says otherwise (runs.jsonl is oldest first).
const linkedRuns = (numbers, over = () => ({})) => numbers.map((n, i) => s1bRun(i + 1, { branch: `feat/pr-${n}`, pr_url: viewUrl(n), ...over(n) })).reverse();
const missionDigest = (n) => `# Morning Coffee Digest\n\n- **Queue ID:** \`q-1\`\n- **Mode:** linked mission\n- **Combined PR:** ${viewUrl(n)}\n`;

// A project on origin org/a whose fake gh answers from files: both PR lists, and one record per PR number for `gh pr view`
// (no record: gh fails). `views()` is the sorted PR numbers looked up since the last call. Lookups wait while `hold` is on.
async function prViewFixture(t) {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  g(['remote', 'add', 'origin', ghUrl('a')]);
  const file = (name) => path.join(base, name);
  fs.writeFileSync(file('view-calls.log'), '');
  env.PROJECT000_GH_BIN = fake(path.join(base, 'bins'), 'gh-views', `const fs = require('node:fs');
if (args[0] !== 'pr') process.exit(0);
const read = (name) => JSON.parse(fs.readFileSync(${JSON.stringify(base)} + '/' + name, 'utf8'));
if (args[1] === 'list') process.stdout.write(JSON.stringify(read('lists.json')[args[args.indexOf('--state') + 1]]));
else {
  const pr = read('views.json')[args[2]];
  fs.appendFileSync(${JSON.stringify(file('view-calls.log'))}, JSON.stringify(args) + '\\n');
  const tick = () => {
    if (fs.existsSync(${JSON.stringify(file('hold-views'))})) setTimeout(tick, 20);
    else if (pr === undefined) process.exitCode = 1;
    else process.stdout.write(JSON.stringify(pr));
  };
  tick();
}`);
  const { call } = await startStudio({ projects: [repo], configPath: file('cfg.json'), env, allowNonGithubOriginGh: false });
  const github = async (query = '') => (await call('GET', `/api/projects/${projectId(repo)}/state${query}`)).json.github;
  const viewArgs = () => fs.readFileSync(file('view-calls.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let seen = 0;
  return {
    github, viewArgs,
    setOrigin: (name) => g(['remote', 'set-url', 'origin', ghUrl(name)]),
    hold: (on) => (on ? fs.writeFileSync(file('hold-views'), '') : fs.rmSync(file('hold-views'))),
    lists: (open, closed) => fs.writeFileSync(file('lists.json'), JSON.stringify({ open, closed })),
    // Each entry is a PR, or [number asked for, whatever gh answers].
    records: (prs) => fs.writeFileSync(file('views.json'), JSON.stringify(Object.fromEntries(prs.map((p) => (Array.isArray(p) ? p : [p.number, p]))))),
    runs: (rows) => writeJsonl(repo, 'runs.jsonl', rows),
    digest: (text) => fs.writeFileSync(path.join(repo, '.handoff', 'queue-last.md'), text),
    views: () => {
      const fresh = viewArgs().slice(seen);
      seen += fresh.length;
      return fresh.map((a) => Number(a[2])).sort((x, y) => x - y);
    },
    forced: () => github('?refresh=1&awaitGh=1'),
    // The ordinary refresh once the 60 s cache window is over, which keeps what earlier lookups learned.
    expired: async () => {
      const realNow = Date.now;
      const clock = t.mock.method(Date, 'now', () => realNow.call(Date) + 61000);
      try {
        return await github('?awaitGh=1');
      } finally {
        clock.mock.restore();
      }
    },
  };
}

test('[S2.2-E1b1-3b] lists below their limits never run gh pr view', async (t) => {
  const f = await prViewFixture(t);
  f.runs(linkedRuns([1]));
  f.records([viewPr(1, 'MERGED')]);
  f.lists(FULL_OPEN.slice(1), FULL_CLOSED.slice(1));
  const gh = await f.forced();
  assert.deepEqual([gh.status, gh.incompleteOpen, gh.incompleteClosed, gh.unresolvedPrViews], ['ok', false, false, 0]);
  assert.deepEqual([gh.openPrs.length, gh.closedPrs.length, f.views()], [99, 199, []]);
});

test('[S2.2-E1b1-3b] full closed list: run and mission PRs are recovered by --repo; merged ones are remembered until a forced refresh or a complete list', async (t) => {
  const f = await prViewFixture(t);
  f.runs([
    s1bRun(10, { branch: 'feat/case', pr_url: viewUrl(1, 'Org/A') }), s1bRun(9, { branch: 'feat/foreign', pr_url: viewUrl(3, 'other/a') }),
    ...linkedRuns([1, 6000]),
  ]);
  f.digest(missionDigest(2));
  f.records([viewPr(1, 'MERGED'), viewPr(2, 'MERGED')]);
  f.lists([], FULL_CLOSED);
  const first = await f.forced();
  assert.deepEqual([first.status, first.incompleteClosed, first.unresolvedPrViews], ['ok', true, 0]);
  assert.deepEqual(numbersPast(first.closedPrs, FULL_CLOSED), [1, 2], 'the run PR, then the mission PR');
  assert.deepEqual(f.views(), [1, 2], 'not the listed PR, the other repository, or the same PR twice');
  for (const a of f.viewArgs()) assert.deepEqual(a, ['pr', 'view', a[2], '--repo', 'github.com/org/a', '--json', PR_VIEW_FIELDS]);

  const again = await f.expired();
  assert.notEqual(again.checkedAt, first.checkedAt, 'really refreshed');
  assert.deepEqual([again.closedPrs, again.unresolvedPrViews, f.views()], [first.closedPrs, 0, []], 'merged PRs need no second lookup');

  await f.forced();
  assert.deepEqual(f.views(), [1, 2], 'a forced refresh forgets them');

  // PR 1 now shows up in the full list itself: no duplicate, and its remembered copy is dropped.
  f.lists([], [viewPr(1, 'MERGED'), ...FULL_CLOSED.slice(1)]);
  assert.equal((await f.expired()).closedPrs.filter((p) => p.number === 1).length, 1);
  f.views();
  f.lists([], FULL_CLOSED);
  await f.expired();
  assert.deepEqual(f.views(), [1], 'only the dropped one is looked up again');

  f.lists([], FULL_CLOSED.slice(1));
  assert.deepEqual([(await f.expired()).closedPrs.length, f.views()], [199, []]);
  f.lists([], FULL_CLOSED);
  await f.expired();
  assert.deepEqual(f.views(), [1, 2], 'a complete list forgets them too');
});

test('[S2.2-E1b1-3b] at most five lookups per refresh: latest run per branch, then the mission PR, then older runs', async (t) => {
  const f = await prViewFixture(t);
  // 11 and 12 are older runs of the branch of 10, so they rank behind every other branch and the mission.
  f.runs(linkedRuns([10, 11, 12, 13, 14, 15], (n) => (n <= 12 ? { branch: 'feat/shared' } : {})));
  f.digest(missionDigest(20));
  const all = [10, 11, 12, 13, 14, 15, 20];
  f.records(all.map((n) => viewPr(n, 'MERGED')));
  f.lists([], FULL_CLOSED);
  const first = await f.forced();
  assert.equal(MAX_PR_VIEW_LOOKUPS, 5);
  assert.deepEqual([numbersPast(first.closedPrs, FULL_CLOSED), first.unresolvedPrViews], [[10, 13, 14, 15, 20], 2]);
  assert.deepEqual(f.views(), [10, 13, 14, 15, 20]);
  const second = await f.expired();
  assert.deepEqual([numbersPast(second.closedPrs, FULL_CLOSED).sort((a, b) => a - b), second.unresolvedPrViews, f.views()], [all, 0, [11, 12]], 'the rest follows');
});

test('[S2.2-E1b1-3b] an invalid or failed lookup is counted, never shown and never remembered', async (t) => {
  const f = await prViewFixture(t);
  const nums = [1, 2, 3, 4, 5];
  f.runs(linkedRuns(nums));
  f.lists([], FULL_CLOSED);
  const badSets = [
    [
      [1, viewPr(99, 'MERGED')], // another PR
      [2, viewPr(2, 'MERGED', { url: viewUrl(2, 'other/a') })],
      [3, viewPr(3, 'CLOSED', { mergedAt: '2026-12-01T10:00:00Z' })],
      [4, viewPr(4, 'MERGED', { mergedAt: '2026-02-30T10:00:00Z' })],
      // 5: gh fails
    ],
    [
      [1, [viewPr(1, 'MERGED')]], [2, null], [3, viewPr(3, 'MERGED', { mergedAt: null })], [4, viewPr(4, 'OPEN', { isDraft: undefined })],
      [5, viewPr(5, 'MERGED', { headRefOid: 'abc1234' })],
    ],
  ];
  for (const bad of badSets) {
    f.records(bad);
    const gh = await f.expired();
    assert.deepEqual([gh.status, gh.openPrs, gh.closedPrs.length, gh.unresolvedPrViews, f.views()], ['ok', [], 200, 5, nums]);
  }
  f.records(nums.map((n) => viewPr(n, 'MERGED')));
  const good = await f.expired();
  assert.deepEqual([numbersPast(good.closedPrs, FULL_CLOSED), good.unresolvedPrViews, f.views()], [nums, 0, nums], 'all asked again, and now recovered');
});

test('[S2.2-E1b1-3b] at most 50 merged PRs are remembered; the oldest is dropped first', async (t) => {
  const f = await prViewFixture(t);
  const nums = Array.from({ length: 52 }, (_, i) => i + 1);
  f.runs(linkedRuns(nums));
  f.records(nums.map((n) => viewPr(n, 'MERGED')));
  f.lists([], FULL_CLOSED);
  assert.equal(MAX_PR_VIEW_CACHE, 50);
  for (let found = 5; found <= 50; found += 5) assert.equal((await f.expired()).unresolvedPrViews, 52 - found);
  assert.deepEqual(f.views(), nums.slice(0, 50));
  for (const [asked, label] of [[[51, 52], 'the last two push out the first two'], [[1, 2], 'so exactly those are asked again']]) {
    const gh = await f.expired();
    assert.deepEqual([gh.closedPrs.length, gh.unresolvedPrViews, f.views()], [252, 0, asked], label);
  }
});

test('[S2.2-E1b1-3b] both lists full: a closed PR is never remembered, so a reopened one shows as open', async (t) => {
  const f = await prViewFixture(t);
  f.runs(linkedRuns([1]));
  f.lists(FULL_OPEN, FULL_CLOSED);
  for (const [state, refresh] of [['CLOSED', f.forced], ['OPEN', f.expired], ['CLOSED', f.expired]]) {
    f.records([viewPr(1, state)]);
    const gh = await refresh();
    assert.deepEqual([gh.incompleteOpen, gh.incompleteClosed, gh.unresolvedPrViews], [true, true, 0]);
    assert.deepEqual(
      [numbersPast(gh.openPrs, FULL_OPEN), numbersPast(gh.closedPrs, FULL_CLOSED), f.views()],
      state === 'OPEN' ? [[1], [], [1]] : [[], [1], [1]], state,
    );
  }
});

test('[S2.2-E1b1-3b] a full open list alone also recovers a linked PR', async (t) => {
  const f = await prViewFixture(t);
  f.runs(linkedRuns([1]));
  f.lists(FULL_OPEN, []);
  f.records([viewPr(1, 'OPEN')]);
  const gh = await f.forced();
  assert.deepEqual([gh.incompleteOpen, gh.incompleteClosed, numbersPast(gh.openPrs, FULL_OPEN), gh.closedPrs, f.views()], [true, false, [1], [], [1]]);
});

test('[S2.2-E1b1-3b] a lookup that outlives its refresh or its origin is never published', async (t) => {
  const f = await prViewFixture(t);
  f.runs(linkedRuns([1]));
  f.lists([], FULL_CLOSED);
  const titles = (gh) => [...gh.openPrs, ...gh.closedPrs].filter((p) => p.number === 1).map((p) => p.title);

  // Superseded: a newer forced refresh starts while the old lookup still waits with an outdated record.
  f.records([viewPr(1, 'MERGED', { title: 'outdated' })]);
  f.hold(true);
  await f.github('?refresh=1');
  await until(() => f.viewArgs().length === 1, 'the first lookup');
  f.records([viewPr(1, 'OPEN', { title: 'current' })]);
  const second = f.forced();
  await until(() => f.viewArgs().length === 2, 'the second lookup');
  f.hold(false);
  assert.deepEqual(titles(await second), ['current']);
  await sleep(300); // time for the old lookup to end as well
  assert.deepEqual(titles(await f.github()), ['current']);
  f.views();
  assert.deepEqual([titles(await f.expired()), f.views()], [['current'], [1]], 'and the outdated merged record was not remembered');

  // The origin is replaced while the lookup waits.
  f.records([viewPr(1, 'MERGED')]);
  f.hold(true);
  const pending = f.forced();
  await until(() => f.views().length === 1, 'the lookup for org/a');
  f.setOrigin('b');
  f.hold(false);
  const late = await pending;
  assert.deepEqual([late.status, late.openPrs, late.closedPrs, late.unresolvedPrViews, late.originSlug], ['unavailable', [], [], 0, null]);
  f.setOrigin('a');
  const back = await f.github();
  assert.deepEqual([back.status, back.closedPrs], ['loading', []], 'nothing was kept for org/a either');
});

test('[S2.2-B0] POST and DELETE /api/projects return the same four truth fields as GET', async () => {
  const base = tmp();
  const env = { ...studioEnv(base), PROJECT000_STUDIO_NO_GH: '1' };
  const { repo } = makeProject(base, env);
  const other = markerRepo(base, 'other');
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const [id, otherId] = [projectId(repo), projectId(other)];
  writePulse(repo, livePulse());
  assert.equal((await call('POST', `/api/projects/${id}/runs/dismiss`, { body: { keys: ['k|1'] }, headers: MUT })).status, 200);
  const truth = ({ githubRefreshing, runsStatus, dismissedSettingsStatus, liveActive }) => ({ githubRefreshing, runsStatus, dismissedSettingsStatus, liveActive });
  const byId = (projects) => Object.fromEntries(projects.map((p) => [p.id, truth(p)]));
  const wantRepo = { githubRefreshing: false, runsStatus: 'ok', dismissedSettingsStatus: 'ok', liveActive: true };
  const wantOther = { githubRefreshing: false, runsStatus: 'missing', dismissedSettingsStatus: 'ok', liveActive: false };

  const added = await call('POST', '/api/projects', { body: { path: other }, headers: MUT });
  assert.equal(added.status, 201, JSON.stringify(added.json));
  assert.deepEqual(truth(added.json.project), wantOther);
  assert.deepEqual(byId(added.json.projects), { [id]: wantRepo, [otherId]: wantOther });
  assert.deepEqual(byId((await call('GET', '/api/projects')).json.projects), { [id]: wantRepo, [otherId]: wantOther });

  const removed = await call('DELETE', `/api/projects/${otherId}`, { headers: MUT });
  assert.equal(removed.status, 200, JSON.stringify(removed.json));
  assert.deepEqual(byId(removed.json.projects), { [id]: wantRepo });
});

test('[S2.2-D0] parseScopeFence: bold-labelled bullets parse exactly and stop at the next heading', () => {
  const md = '# P\n\n## Scope Fence\n- **In scope now:** Build the inspector\n- **Next (post-launch v3.1):** Alarm pilot\n- **Not now:** Hardware\n\n## Ecosystem Map\n- **Other:** nope\n';
  const want = [
    { label: 'In scope now', text: 'Build the inspector' },
    { label: 'Next (post-launch v3.1)', text: 'Alarm pilot' },
    { label: 'Not now', text: 'Hardware' },
  ];
  assert.deepEqual(parseScopeFence(md), want);
  assert.deepEqual(parseScopeFence(md.replace(/\n/g, '\r\n')), want, 'CRLF files parse the same');
  assert.deepEqual(parseScopeFence(`**Scope Fence:** old one-liner\n\n${md}`), want, 'the section wins over the one-line form');
});

test('[S2.2-D0] parseScopeFence: other label shapes, plain lines and long URLs', () => {
  const url = 'https://example.invalid/'.padEnd(510, 'a');
  const items = parseScopeFence([
    '## Scope Fence', '**Now**: ship it', '* Later: polish', `Long: ${'word '.repeat(150)}`, '---', '',
    '• just a line', '- https://example.invalid/a: b', `- ${url}`, '- **Empty:**', '- ',
  ].join('\n'));
  assert.equal(items.length, 6, JSON.stringify(items));
  assert.deepEqual(items.slice(0, 2), [{ label: 'Now', text: 'ship it' }, { label: 'Later', text: 'polish' }]);
  assert.equal(items[2].label, 'Long');
  assert.match(items[2].text, /^word .*word…$/);
  assert.deepEqual(items.slice(3), [
    { label: null, text: 'just a line' },
    { label: null, text: 'https://example.invalid/a: b' },
    { label: null, text: `${url.slice(0, 499)}…` },
  ]);
  assert.ok(items.every((i) => i.text && i.text.length <= 500));
});

test('[S2.2-D0] parseScopeFence: one-line fallback stays on its own line', () => {
  for (const head of ['**Scope Fence:**', '**Scope Fence**:', '- **Scope Fence:**']) {
    assert.deepEqual(parseScopeFence(`# P\n\n${head} Studio only\nnext line\n`), [{ label: null, text: 'Studio only' }], head);
    for (const tail of ['', '  ']) {
      assert.equal(parseScopeFence(`# P\n\n${head}${tail}\n## Ecosystem Map\n- x\n`), null, `${head} with nothing after it`);
    }
  }
  assert.equal(parseScopeFence(`**Scope Fence:** ${'x'.repeat(600)}`)[0].text.length, 500);
  assert.equal(parseScopeFence('**Scope Fence:** old\n\n## Scope Fence\n\n## Next\n- x\n'), null, 'an empty section never falls back');
  assert.equal(parseScopeFence('**Scope Fence:** old\n\n## Scope Fence'), null, 'nor does an empty heading at end of file');
});

test('[S2.2-D0] parseScopeFence: null when there is nothing to show', () => {
  for (const md of [null, undefined, '', '# P\n\nHello\n', '## Scope Fence\n', '## Scope Fence\n\n---\n', '## Scope\n- x\n']) {
    assert.equal(parseScopeFence(md), null, JSON.stringify(md));
  }
});

test('[S2.2-D0] parseScopeFence: item, label and text caps', () => {
  const lines = Array.from({ length: 15 }, (_, i) => `- **${'Label '.repeat(20)}${i}:** ${'text '.repeat(150)}${i}`);
  const items = parseScopeFence(`## Scope Fence\n${lines.join('\n')}`);
  assert.equal(items.length, 12);
  for (const { label, text } of items) {
    assert.ok(label && label.length <= 80, `label ${label?.length}`);
    assert.ok(text && text.length <= 500, `text ${text.length}`);
  }
});

// ── S2.2-E1b2b1: one fail-closed merge-proof rule for Reviews and brief closure ──
const MP_NOW = Date.parse('2026-12-14T12:00:00Z');
const MP_BRANCH = 'feat/proof';
const [MP_A, MP_B, MP_C] = ['a', 'b', 'c'].map((c) => c.repeat(40));
const mpUrl = (n, slug = 'org/a') => `https://github.com/${slug}/pull/${n}`;
const mpRun = (day, extra = {}) => ({ timestamp: `2026-12-${day}T10:00:00Z`, branch: MP_BRANCH, verdict: 'PASS', rounds: 1, brief_sha256: 'f'.repeat(64), ...extra });
const mpBrick = (day, extra = {}) => mpRun(day, { queue_id: 'q1', gear: 'gear3', ...extra });
const mpDigest = (prUrl = mpUrl(1)) => ({ queueId: 'q1', mode: 'mission', prUrl });
const mpGit = (...onBase) => ({ localBranches: ['main', MP_BRANCH], baseBranch: 'main', branch: 'main', baseCommits: new Set(onBase), stashedBranches: [], mergedBranches: [MP_BRANCH], atBaseBranches: [] });
const mpGh = (closedPrs = [], extra = {}) => ({ status: 'ok', openPrs: [], closedPrs, ...extra });
const mpMerged = (headRefOid, extra = {}) => ({ number: 1, headRefName: MP_BRANCH, url: mpUrl(1), state: 'MERGED', mergedAt: '2026-12-13T10:00:00Z', headRefOid, ...extra });
// Oldest-first runs → what every consumer of the shared rule says about them.
function mergeProof(runs, git, github, digestMeta = null) {
  const newestFirst = runs.slice().reverse();
  const contexts = resolveMissionContexts(newestFirst, { digestMeta });
  return {
    each: runs.map((r, i) => {
      const meta = contexts.get(r);
      const opts = meta ? {
        nextRunTs: meta.nextIndependentRunTs, linkedPrUrl: meta.linkedPrUrl, reviewedCommitSha: meta.reviewedCommitSha,
        isNoCommitMission: meta.isNoCommitMission, windowStartTimestamp: meta.tailTimestamp ?? '', missionVerdict: meta.tailVerdict ?? '',
      } : { nextRunTs: i + 1 < runs.length ? Date.parse(runs[i + 1].timestamp) : Infinity };
      return isVerifiedMerge(r, git, github, opts);
    }),
    merges: buildReviews(newestFirst, MP_NOW, { git, github, digestMeta }).allTime.verifiedMerges,
    closed: resolveBriefClosedReason({ exists: true, branch: MP_BRANCH, sha256: 'f'.repeat(64), mtimeMs: 0 }, newestFirst, git, git, github, digestMeta),
  };
}
const unproven = (n) => ({ each: Array(n).fill(false), merges: 0, closed: null });
const proven = (n) => ({ each: Array(n).fill(true), merges: 1, closed: 'merged' });

test('[S2.2-E1b2b1] a linked PR merged with another commit vetoes local commit proof: replacement PR, repository casing, superseded runs', () => {
  const direct = [mpRun(10, { commit_sha: MP_A, pr_url: mpUrl(1) })];
  const mission = [mpBrick(10, { commit_sha: MP_A }), mpBrick(11, { commit_sha: null })];
  const git = mpGit(MP_A);
  for (const [runs, digest] of [[direct, null], [mission, mpDigest()]]) {
    const n = runs.length;
    const replacement = { number: 2, headRefName: MP_BRANCH, url: mpUrl(2), state: 'OPEN', headRefOid: MP_B, updatedAt: '2026-12-13T11:00:00Z' };
    assert.deepEqual(mergeProof(runs, git, mpGh([mpMerged(MP_B)]), digest), unproven(n));
    assert.deepEqual(mergeProof(runs, git, mpGh([mpMerged(MP_B)], { openPrs: [replacement] }), digest), unproven(n), 'another open PR');
    assert.deepEqual(mergeProof(runs, git, mpGh([mpMerged(MP_B, { url: mpUrl(1, 'Org/A') })]), digest), unproven(n), 'repository casing');
    assert.deepEqual(mergeProof(runs, git, mpGh([mpMerged(MP_B, { mergedAt: null })]), digest), unproven(n), 'unreadable merge time');
    assert.deepEqual(mergeProof(runs, mpGit(), mpGh([mpMerged(MP_A, { url: mpUrl(1, 'Org/A') })]), digest), proven(n), 'the same casing difference still proves a matching head');
  }
  const superseded = [mpRun(10, { commit_sha: MP_A, pr_url: mpUrl(1) }), mpRun(11, { commit_sha: MP_B, pr_url: mpUrl(1) })];
  assert.deepEqual(mergeProof(superseded, mpGit(MP_A, MP_B), mpGh([mpMerged(MP_C)])), unproven(2));
});

test('[S2.2-E1b2b1] a mission that committed nothing is never merged, through GitHub or legacy branch ancestry', () => {
  for (const extra of [{ commit_sha: null }, {}]) {
    const runs = [mpBrick(10, extra), mpBrick(11, extra)];
    for (const digest of [null, mpDigest()]) {
      for (const github of [{}, mpGh([mpMerged(MP_B)])]) assert.deepEqual(mergeProof(runs, mpGit(MP_A, MP_B), github, digest), unproven(2));
    }
  }
});

test('[S2.2-E1b2b1] incomplete GitHub lists hold merge credit for a linked PR they miss; offline local proof still works', () => {
  const git = mpGit(MP_A);
  const cases = [
    [[mpRun(10, { commit_sha: MP_A, pr_url: mpUrl(1) })], null],
    [[mpBrick(10, { commit_sha: MP_A }), mpBrick(11, { commit_sha: null })], mpDigest()],
  ];
  for (const [runs, digest] of cases) {
    for (const gap of [{ incompleteOpen: true }, { incompleteClosed: true }, { unresolvedPrViews: 1 }]) {
      assert.deepEqual(mergeProof(runs, git, mpGh([], gap), digest), unproven(runs.length), JSON.stringify(gap));
      assert.deepEqual(mergeProof(runs, git, mpGh([mpMerged(MP_A)], gap), digest), proven(runs.length), 'the linked PR itself is listed');
      assert.deepEqual(mergeProof(runs, git, { status: 'unavailable', openPrs: [], closedPrs: [], ...gap }, digest), proven(runs.length), 'offline');
    }
    assert.deepEqual(mergeProof(runs, git, mpGh(), digest), proven(runs.length), 'complete lists do not hold');
  }
});

test('[S2.2-E1b2b1] Gear 3: a final no-change brick shares the reviewed commit; unreadable times and failed tails earn no credit', () => {
  const mission = [mpBrick(10, { commit_sha: MP_A }), mpBrick(11, { commit_sha: null })];
  assert.deepEqual(mergeProof(mission, mpGit(), mpGh([mpMerged(MP_A)]), mpDigest()), proven(2), 'matching merged PR');
  assert.deepEqual(mergeProof(mission, mpGit(MP_A), {}), proven(2), 'offline, commit on base');

  const other = mpGh([mpMerged(MP_B)]);
  for (const timestamp of ['not a date', 0]) {
    const tail = [mission[0], mpBrick(11, { commit_sha: null, timestamp })];
    assert.deepEqual(mergeProof(tail, mpGit(MP_A), other, mpDigest()), unproven(2), `mission tail ${timestamp}`);
    assert.deepEqual(mergeProof(tail, mpGit(MP_A), {}, mpDigest()), unproven(2), `mission tail ${timestamp}, offline`);
    assert.deepEqual(mergeProof([mpRun(10, { commit_sha: MP_A, pr_url: mpUrl(1), timestamp })], mpGit(MP_A), other), unproven(1), `direct ${timestamp}`);
  }

  // A pre-hash receipt is matched to the brief by time: a numeric timestamp is not a time.
  const legacyBrief = { exists: true, branch: MP_BRANCH, sha256: 'f'.repeat(64), mtimeMs: Date.parse('2026-12-31T00:00:00Z') };
  const legacyRun = (timestamp) => ({ timestamp, branch: MP_BRANCH, verdict: 'PASS', brief: 'builder.md', commit_sha: MP_A });
  const legacy = (timestamp) => resolveBriefClosedReason(legacyBrief, [legacyRun(timestamp)], mpGit(MP_A), mpGit(MP_A));
  assert.deepEqual([legacy('2027-01-01T12:00:00Z'), legacy(2027)], ['merged', null]);

  for (const verdict of ['APPROVED_STATE_CHANGED', null, undefined]) {
    const failed = [mission[0], mpBrick(11, { commit_sha: MP_B, verdict })];
    for (const github of [{}, mpGh([mpMerged(MP_B)])]) {
      const proof = mergeProof(failed, mpGit(MP_A, MP_B), github, mpDigest());
      assert.deepEqual([proof.each[0], proof.merges], [false, 0], `tail verdict ${verdict}`);
    }
  }
  const redToGreen = mergeProof([mission[0], mpBrick(11, { commit_sha: MP_B, verdict: 'APPROVED_STATE_CHANGED' })], mpGit(), mpGh([mpMerged(MP_B)]), mpDigest());
  assert.deepEqual([redToGreen.each, redToGreen.closed], [[false, true], 'merged'], 'the failed tail itself still resolves through its verified merge');
});

// ── S2.2-E1b2b2: the Board, the rail and Project State use the same mission context and merge proof ──
// Oldest-first runs → the classified Board, with the newest run's card (wherever it landed) as `card`.
function mpBoard(runs, git, github, digestMeta = null) {
  const out = classifyBoardRuns(runs.slice().reverse(), git, github, { digestMeta });
  const { timestamp } = runs[runs.length - 1];
  const isCard = (r) => r.timestamp === timestamp && !r.board.kind;
  const [active, closed] = [out.activeRuns.find(isCard), out.historyRuns.find(isCard)];
  assert.ok(Boolean(active) !== Boolean(closed), 'the newest run has exactly one card');
  return { ...out, card: (active ?? closed).board, isActive: Boolean(active) };
}
const mpDirect = (extra = {}) => [mpRun(10, { commit_sha: MP_A, pr_url: mpUrl(1), ...extra })];
const mpMission = () => [mpBrick(10, { commit_sha: MP_A }), mpBrick(11, { commit_sha: null })];
const mpOpen = (n, headRefOid, extra = {}) => ({
  number: n, headRefName: MP_BRANCH, url: mpUrl(n), state: 'OPEN', isDraft: false, headRefOid, updatedAt: '2026-12-13T11:00:00Z', baseRefName: 'main',
  isCrossRepository: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', statusCheckRollup: [E1_CHECK_RUN], ...extra,
});
const mpClosed = (n, headRefOid) => ({ number: n, headRefName: MP_BRANCH, url: mpUrl(n), state: 'CLOSED', mergedAt: null, updatedAt: '2026-12-14T09:00:00Z', headRefOid });
const mpPruned = (git) => ({ ...git, localBranches: ['main'] });

test('[S2.2-E1b2b2] Board: a linked PR merged with another commit closes as merged_unverified, behind a newer closed PR and without the local branch', () => {
  for (const [runs, digest] of [[mpDirect(), null], [mpMission(), mpDigest()]]) {
    for (const git of [mpGit(MP_A), mpPruned(mpGit(MP_A))]) {
      for (const url of [mpUrl(1), mpUrl(1, 'Org/A')]) {
        const out = mpBoard(runs, git, mpGh([mpClosed(4, MP_C), mpMerged(MP_B, { url, updatedAt: '2026-12-13T10:00:00Z' })]), digest);
        const { mode, status, closedReason, verifiedMerge, mergedAfterReview, resolved, resolvedLabel, pr } = out.card;
        assert.deepEqual({ mode, status, closedReason, verifiedMerge, mergedAfterReview, resolved, resolvedLabel, number: pr.number }, {
          mode: 'closed', status: 'merged_unverified', closedReason: 'merged', verifiedMerge: false, mergedAfterReview: true, resolved: false, resolvedLabel: null, number: 1,
        });
        assert.equal(out.activeRuns.length, 0);
        if (runs.length === 2) {
          const first = out.historyRuns.find((r) => r.timestamp === runs[0].timestamp).board;
          assert.deepEqual([first.mode, first.closedReason, first.verifiedMerge], ['superseded', null, false]);
        }
      }
    }
  }
  const current = mpBoard(mpDirect(), { ...mpGit(MP_A), branch: MP_BRANCH }, mpGh([mpMerged(MP_B)]));
  assert.deepEqual([current.isActive, current.card.status], [true, 'pr_not_open'], 'the checked-out branch stays active');
});

test('[S2.2-E1b2b2] Board: a verified card names only the PR that proves its merge, closed or still checked out', () => {
  const nine = mpMerged(MP_A, { number: 9, url: mpUrl(9), updatedAt: '2026-12-13T10:00:00Z' });
  const twelve = mpMerged(MP_A, { number: 12, url: mpUrl(12), mergedAt: '2026-12-14T10:00:00Z', updatedAt: '2026-12-14T10:00:00Z' });
  for (const [runs, digest] of [[mpDirect({ pr_url: mpUrl(9) }), null], [mpMission(), mpDigest(mpUrl(9))]]) {
    for (const branch of ['main', MP_BRANCH]) {
      const git = { ...mpGit(MP_A), branch };
      const { card, isActive } = mpBoard(runs, git, mpGh([twelve, nine]), digest);
      assert.deepEqual([isActive, card.verifiedMerge, card.pr?.number], [branch === MP_BRANCH, true, 9], `${runs.length} run(s), on ${branch}`);
      // Proven by the local commit only: GitHub did not confirm the merged head, so no PR is named.
      const local = mpBoard(runs, git, mpGh([{ ...nine, headRefOid: undefined }]), digest);
      assert.deepEqual([local.isActive, local.card.verifiedMerge, local.card.pr], [branch === MP_BRANCH, true, null], `missing head, on ${branch}`);
    }
  }
});

test('[S2.2-E1b2b2] Board: a mission that committed nothing never closes as merged; a direct legacy receipt still can', () => {
  for (const extra of [{ commit_sha: null }, {}]) {
    for (const digest of [null, mpDigest()]) {
      for (const github of [{}, mpGh(), mpGh([mpMerged(MP_B)])]) {
        const { card, isActive } = mpBoard([mpBrick(10, extra), mpBrick(11, extra)], mpGit(MP_A, MP_B), github, digest);
        assert.deepEqual([isActive, card.verifiedMerge, card.closedReason], [true, false, null], JSON.stringify([extra, digest, github.status]));
      }
    }
  }
  assert.equal(mpBoard([mpRun(10)], mpGit(), {}).card.closedReason, 'merged', 'offline ancestry of a legacy receipt is unchanged');
});

test('[S2.2-E1b2b2] Board: a Gear 3 mission with a final no-change brick is ready on its reviewed commit, until the PR gets another one', () => {
  const check = (head, digest) => {
    const { card, boardSummary } = mpBoard(mpMission(), mpGit(), mpGh([], { openPrs: [mpOpen(1, head)] }), digest);
    return [card.status, card.reviewMatchesPr, card.codeUpdatedSinceRun, card.mergeReadiness.eligible, card.mergeReadiness.reasonCode, boardSummary.readyCount];
  };
  for (const digest of [mpDigest(), null]) assert.deepEqual(check(MP_A, digest), ['ready', true, false, true, 'ready', 1]);
  assert.deepEqual(check(MP_B, mpDigest()), ['changes_since_review', true, true, false, 'changes_since_review', 0]);
  assert.deepEqual(check(MP_B, null), ['pr_unreviewed', false, true, false, 'pr_unreviewed', 0], 'without the digest nothing links that PR');

  // The mission's own PR wins over a newer open PR on the branch, whatever the repository casing.
  const two = mpBoard(mpMission(), mpGit(), mpGh([], { openPrs: [mpOpen(2, MP_B, { updatedAt: '2026-12-14T11:00:00Z' }), mpOpen(1, MP_A, { url: mpUrl(1, 'Org/A') })] }), mpDigest());
  assert.deepEqual([two.card.status, two.card.pr.number, two.activeRuns.length], ['ready', 1, 2]);
});

test('[S2.2-E1b2b2] Board: incomplete GitHub lists hold a linked PASS as pr_unverified; no other proof or PR bypasses the hold', () => {
  for (const [runs, digest] of [[mpDirect(), null], [mpMission(), mpDigest()]]) {
    for (const gap of [{ incompleteOpen: true }, { incompleteClosed: true }, { unresolvedPrViews: 1 }]) {
      for (const git of [mpGit(MP_A), mpPruned(mpGit(MP_A))]) {
        const label = JSON.stringify([runs.length, gap, git.localBranches]);
        const held = (github) => {
          const out = mpBoard(runs, git, mpGh(github.closed ?? [], { openPrs: github.open ?? [], ...gap }), digest);
          const { status, pr, verifiedMerge, closedReason } = out.card;
          assert.deepEqual([out.isActive, status, pr, verifiedMerge, closedReason], [true, 'pr_unverified', null, false, null], label);
          return out;
        };
        held({});
        held({ closed: [mpClosed(4, MP_A)] });
        held({ closed: [mpMerged(MP_A, { number: 4, url: mpUrl(4) })] });
        const other = held({ open: [mpOpen(2, MP_A)] });
        assert.deepEqual(other.activeRuns.filter((r) => r.board.kind === 'pr').map((r) => [r.board.status, r.board.pr.number]), [['pr_open', 2]], label);
      }
    }
    assert.equal(mpBoard(runs, mpGit(MP_A), mpGh(), digest).card.status, 'merged', 'complete lists do not hold');
  }
});

test('[S2.2-E1b2b2] GET /api/projects and GET /state agree on a Gear 3 mission: open and ready, merged as reviewed, merged with another commit', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  const brief = '---\nbranch: feat/a\n---\n# Mission\nDo it.\n';
  fs.writeFileSync(path.join(repo, '.handoff', 'builder.md'), brief);
  g(['branch', 'feat/a']);
  const brick = (h, over) => s1bRun(h, { queue_id: 'q-1', gear: 'gear3', brief_sha256: sha256(brief), ...over });
  writeJsonl(repo, 'runs.jsonl', [brick(5, { commit_sha: MP_A }), brick(4)]);
  fs.writeFileSync(path.join(repo, '.handoff', 'queue-last.md'), missionDigest(1));
  const open = mpOpen(1, MP_A, { headRefName: 'feat/a', title: 'Mission', updatedAt: hoursAgo(3) });
  s1bGithub(base, env, repo, g, { open: [open] });
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  const both = async () => {
    const r = await call('GET', `/api/projects/${id}/state?refresh=1&awaitGh=1`);
    assert.deepEqual([r.status, r.json.github.status], [200, 'ok']);
    const st = r.json;
    const rail = await summaryOf(call, id);
    const shared = { ...st.project, readyCount: st.boardSummary.readyCount, openPrCount: st.boardSummary.openPrCount };
    for (const key of ['activeCount', 'needsEyeCount', 'readyCount', 'openPrCount', 'briefClosedReason']) assert.equal(rail[key], shared[key], key);
    assert.deepEqual(rail.activeCards.map((c) => [c.runKey, c.ready]), st.activeRuns.map((a) => [a.board.runKey, a.board.status === 'ready']));
    return { st, rail };
  };
  const setLists = (openPrs, closedPrs) => {
    fs.writeFileSync(path.join(base, 'gh-data', 'open.json'), JSON.stringify(openPrs));
    fs.writeFileSync(path.join(base, 'gh-data', 'closed.json'), JSON.stringify(closedPrs));
  };

  const ready = await both();
  assert.deepEqual([ready.rail.readyCount, ready.rail.openPrCount, ready.rail.briefClosedReason], [1, 1, null]);
  assert.equal(ready.st.activeRuns[0].board.mergeReadiness.eligible, true);
  assert.equal(ready.st.reviews.allTime.verifiedMerges, 0);

  for (const [head, status, merges, closed] of [[MP_A, 'merged', 1, 'merged'], [MP_B, 'merged_unverified', 0, null]]) {
    setLists([], [{ ...open, state: 'MERGED', headRefOid: head, mergedAt: hoursAgo(1), updatedAt: hoursAgo(1) }]);
    const { st, rail } = await both();
    const card = st.historyRuns.find((r) => r.branch === 'feat/a' && r.board.mode === 'closed').board;
    assert.deepEqual([card.status, card.pr.number, st.reviews.allTime.verifiedMerges, rail.briefClosedReason, rail.activeCount], [status, 1, merges, closed, 0]);
  }
});

test('[S2.2-D0] GET /state returns scopeFence beside an unchanged coffeeBrief', async () => {
  const base = tmp();
  const env = { ...studioEnv(base), PROJECT000_STUDIO_NO_GH: '1' };
  const { repo } = makeProject(base, env);
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const state = async () => {
    const r = await call('GET', `/api/projects/${projectId(repo)}/state`);
    assert.equal(r.status, 200);
    return r.json;
  };
  const status = path.join(repo, 'STATUS.md');
  const brief = 'Alpha is humming. Next we ship beta.';

  const absent = await state();
  assert.equal(absent.coffeeBrief, brief);
  assert.equal(absent.scopeFence, null);

  fs.appendFileSync(status, '\n## Scope Fence\n- **Not now:** Hardware\n');
  const before = fs.readFileSync(status, 'utf8');
  const present = await state();
  assert.equal(present.coffeeBrief, brief);
  assert.deepEqual(present.scopeFence, [{ label: 'Not now', text: 'Hardware' }]);
  assert.equal(fs.readFileSync(status, 'utf8'), before, 'STATUS.md is only read');

  fs.rmSync(status);
  const missing = await state();
  assert.equal(missing.coffeeBrief, null);
  assert.equal(missing.scopeFence, null);
});

// ───────── S2.2-E2a: the live PR pre-check and its mission-aware receipt matcher ─────────
const PC_NONE = { run: null, reviewMatchesPr: false, codeUpdatedSinceRun: false, reviewedCommitSha: null };
// A PR that passes every GitHub gate, so only the receipt decides.
const pcPr = (headRefOid = MP_A, over = {}) => viewPr(1, 'OPEN', {
  headRefName: MP_BRANCH, headRefOid, isCrossRepository: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED',
  statusCheckRollup: [E1_CHECK_RUN], ...over,
});
// Runs in log order (oldest first) → the match, plus what the merge gate says about it.
function pcMatch(runs, pr = pcPr(), digest = null) {
  const m = findMatchingRunForPr(runs.slice().reverse(), digest, pr);
  return { ...m, code: evaluateMergeReadiness(pr, { git: mpGit(), ...m }).reasonCode };
}

test('[S2.2-E2a] findMatchingRunForPr: no usable input or no receipt for the branch is no match', () => {
  for (const [runs, pr] of [
    [null, pcPr()], [{}, pcPr()], [[], pcPr()], [[mpRun(10)], null], [[mpRun(10)], {}], [[mpRun(10)], { headRefName: '' }],
    [[null, 'x', { branch: 7 }, mpRun(10, { branch: 'feat/other' })], pcPr()],
  ]) assert.deepEqual(findMatchingRunForPr(runs, null, pr), PC_NONE);
});

test('[S2.2-E2a] findMatchingRunForPr: single runs match by exact PR link, or by full commit only when no link is recorded', () => {
  const run = mpRun(10, { commit_sha: MP_A, pr_url: mpUrl(1) });
  const linked = pcMatch([run]);
  assert.deepEqual(linked, { run, reviewMatchesPr: true, codeUpdatedSinceRun: false, reviewedCommitSha: MP_A, code: 'ready' });
  assert.equal(pcMatch([{ ...run, pr_url: mpUrl(1, 'ORG/A') }]).code, 'ready', 'GitHub names are case-insensitive');

  const byCommit = pcMatch([{ ...run, pr_url: null, commit_sha: MP_A.toUpperCase() }]);
  assert.deepEqual([byCommit.reviewMatchesPr, byCommit.codeUpdatedSinceRun, byCommit.code], [true, false, 'ready']);
  for (const sha of [MP_A.slice(0, 12), MP_B, null, '']) {
    assert.equal(pcMatch([{ ...run, pr_url: null, commit_sha: sha }]).code, 'pr_unreviewed', String(sha));
  }

  // A receipt of PR #10 never vouches for PR #11, even with the same head commit.
  const spoofed = pcMatch([{ ...run, pr_url: mpUrl(10) }], pcPr(MP_A, { number: 11, url: mpUrl(11) }));
  assert.deepEqual([spoofed.reviewMatchesPr, spoofed.code], [false, 'pr_unreviewed']);

  const moved = pcMatch([run], pcPr(MP_B));
  assert.deepEqual([moved.reviewMatchesPr, moved.codeUpdatedSinceRun, moved.code], [true, true, 'changes_since_review']);
  assert.equal(pcMatch([{ ...run, commit_sha: MP_A.slice(0, 12) }]).codeUpdatedSinceRun, true, 'an abbreviated commit proves nothing');
  const failed = pcMatch([run, mpRun(11, { verdict: 'NEEDS_HUMAN', commit_sha: MP_B, pr_url: mpUrl(1) })]);
  assert.deepEqual([failed.run.verdict, failed.codeUpdatedSinceRun, failed.code], ['NEEDS_HUMAN', false, 'run_not_passed'], 'the newest receipt counts');
});

test('[S2.2-E2a] findMatchingRunForPr: a Gear 3 mission shares its PR link, last reviewed commit and final verdict', () => {
  const mission = [mpBrick(10, { commit_sha: MP_A }), mpBrick(11, { commit_sha: MP_B }), mpBrick(12, { commit_sha: null })];
  const ok = pcMatch(mission, pcPr(MP_B), mpDigest());
  assert.deepEqual([ok.run.pr_url, ok.run.commit_sha, ok.run.verdict, ok.reviewedCommitSha, ok.code], [mpUrl(1), MP_B, 'PASS', MP_B, 'ready']);
  assert.equal(pcMatch(mission, pcPr(MP_A), mpDigest()).code, 'changes_since_review', 'an earlier brick is not the mission head');
  assert.equal(pcMatch(mission, pcPr(MP_B), mpDigest(mpUrl(2))).code, 'pr_unreviewed', 'the combined PR is another one');
  assert.equal(pcMatch(mission, pcPr(MP_B)).code, 'ready', 'without a digest the commit identifies the PR');

  const failedTail = [mission[0], mpBrick(11, { commit_sha: MP_B, verdict: 'NEEDS_HUMAN' })];
  for (const head of [MP_A, MP_B]) assert.equal(pcMatch(failedTail, pcPr(head), mpDigest()).code, 'run_not_passed');

  const noCommit = pcMatch([mpBrick(10, { commit_sha: null }), mpBrick(11, { commit_sha: null })], pcPr(), mpDigest());
  assert.deepEqual([noCommit.reviewedCommitSha, noCommit.code], [null, 'missing_reviewed_commit']);

  const rejected = pcMatch([...mission, mpBrick(13, { verdict: 'QUEUE_BRIEF_CHANGED', commit_sha: null })], pcPr(MP_B), mpDigest());
  assert.equal(rejected.code, 'run_not_passed');
});

test('[S2.2-E2a] findMatchingRunForPr: equal or reversed mission timestamps never approve an older commit or hide a failure', () => {
  for (const day of [10, '09']) { // the second brick is logged later, but stamped at the same time or earlier
    const older = mpBrick(10, { commit_sha: MP_A });
    for (const [label, rest] of [
      ['failure', [mpBrick(day, { commit_sha: null, verdict: 'NEEDS_HUMAN' })]],
      ['failure with a commit', [mpBrick(day, { commit_sha: MP_B, verdict: 'NEEDS_HUMAN' })]],
    ]) {
      for (const head of [MP_A, MP_B]) assert.equal(pcMatch([older, ...rest], pcPr(head), mpDigest()).code, 'run_not_passed', `${label}, day ${day}`);
    }
    for (const tail of [[], [mpBrick(11, { commit_sha: null })], [mpBrick(day, { commit_sha: null })]]) {
      const runs = [older, mpBrick(day, { commit_sha: MP_B }), ...tail];
      const label = `day ${day}, ${tail.length} no-change step(s)`;
      const contexts = resolveMissionContexts(runs.slice().reverse(), { digestMeta: mpDigest() });
      assert.equal(contexts.get(runs[0]).reviewedCommitSha, MP_A, `${label}: the timestamps alone would name the older commit`);
      for (const head of [MP_A, MP_B]) {
        const m = pcMatch(runs, pcPr(head), mpDigest());
        assert.deepEqual([m.reviewedCommitSha, m.run.commit_sha, m.code], [null, null, 'missing_reviewed_commit'], label);
        assert.notEqual(pcMatch(runs, pcPr(head)).code, 'ready', `${label}, no digest`);
      }
    }
  }
});

test('[S2.2-E2a] findMatchingRunForPr never mutates its inputs', () => {
  const freeze = (v) => {
    if (v && typeof v === 'object') Object.values(Object.freeze(v)).forEach(freeze);
    return v;
  };
  const runs = freeze([mpBrick(11, { commit_sha: null }), mpBrick(10, { commit_sha: MP_A })]);
  assert.equal(findMatchingRunForPr(runs, freeze(mpDigest()), freeze(pcPr())).reviewMatchesPr, true);
});

// A project on origin org/a with one passed run of PR #42. The fake gh logs its argv and the env names that matter, then
// runs `script` (default: answers with the record set by `answer`).
async function preCheckFixture({ script = '', env: extraEnv = {}, ...opts } = {}) {
  const base = tmp();
  const env = { ...studioEnv(base), ...extraEnv };
  const { repo, g } = makeProject(base, env);
  g(['remote', 'add', 'origin', ghUrl('a')]);
  const receipt = s1bRun(2, { commit_sha: MP_A, pr_url: viewUrl(42) });
  writeJsonl(repo, 'runs.jsonl', [receipt]);
  const file = (name) => path.join(base, name);
  const pr = viewPr(42, 'OPEN', { ...pcPr(), number: 42, url: viewUrl(42), headRefName: 'feat/a', title: 'PR 42' });
  const answer = (v) => fs.writeFileSync(file('answer'), typeof v === 'string' ? v : JSON.stringify(v));
  answer(pr);
  fs.writeFileSync(file('calls.log'), '');
  env.PROJECT000_GH_BIN = extraEnv.PROJECT000_GH_BIN ?? fake(path.join(base, 'bins'), 'gh-precheck', `const fs = require('node:fs');
const base = ${JSON.stringify(base)};
const redirects = Object.keys(process.env).filter((k) => /^(GH_REPO|GH_HOST|NODE_OPTIONS)$/i.test(k));
fs.appendFileSync(base + '/calls.log', JSON.stringify({ args, redirects, cwd: process.cwd() }) + '\\n');
${script || "process.stdout.write(fs.readFileSync(base + '/answer', 'utf8'));"}`);
  const server = await startStudio({ projects: [repo], configPath: file('cfg.json'), env, ...opts });
  const at = `/api/projects/${projectId(repo)}/pr`;
  return {
    ...server, base, env, repo, g, pr, receipt, answer, file, at,
    get: (n = 42) => server.call('GET', `${at}/${n}`),
    calls: () => fs.readFileSync(file('calls.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
  };
}

test('[S2.2-E2a] GET /pr/:number returns a fresh, fully proven pre-check from one exactly bound gh call', async () => {
  const f = await preCheckFixture({ env: { GH_REPO: 'evil/repo', GH_HOST: 'evil.example' } });
  const before = Date.now();
  const r = await f.get();
  assert.equal(r.status, 200, r.buf.toString());
  const { pr, mergeReadiness, checkedAt, ...rest } = r.json;
  assert.deepEqual(rest, {
    ok: true, originSlug: 'org/a', runsStatus: 'ok', runsMalformed: 0, gitClean: true, baseBranch: 'main', dirtyCount: 0, externalRunActive: false,
  });
  assert.deepEqual([pr.number, pr.url, pr.state, pr.headRefOid, pr.checks.status], [42, viewUrl(42), 'OPEN', MP_A, 'passing']);
  assert.deepEqual([mergeReadiness.eligible, mergeReadiness.reasonCode], [true, 'ready']);
  assert.ok(Date.parse(checkedAt) >= before && Date.parse(checkedAt) <= Date.now());
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(f.calls(), [{ args: ['pr', 'view', '42', '--repo', 'github.com/org/a', '--json', PR_VIEW_FIELDS], redirects: [], cwd: f.repo }]);

  // Nothing is cached: a second request sees the new GitHub, Git and live-run facts.
  f.answer({ ...f.pr, headRefOid: MP_B });
  fs.writeFileSync(path.join(f.repo, 'new.txt'), 'x\n');
  writePulse(f.repo, livePulse());
  const again = (await f.get()).json;
  assert.deepEqual([again.mergeReadiness.reasonCode, again.gitClean, again.dirtyCount, again.externalRunActive], ['changes_since_review', false, 1, true]);
  writePulse(f.repo, livePulse({ updated_at: hoursAgo(2) }));
  assert.equal((await f.get()).json.externalRunActive, false, 'a stale pulse is not an active run');
  assert.equal(f.calls().length, 3);
});

test('[S2.2-E2a] GET /pr/:number judges a Gear 3 mission by its digest PR and last reviewed commit', async () => {
  const f = await preCheckFixture();
  const brick = (h, over) => s1bRun(h, { queue_id: 'q-1', gear: 'gear3', ...over });
  writeJsonl(f.repo, 'runs.jsonl', [brick(4, { commit_sha: MP_B }), brick(3, { commit_sha: MP_A }), brick(2)]);
  fs.writeFileSync(path.join(f.repo, '.handoff', 'queue-last.md'), missionDigest(42));
  assert.equal((await f.get()).json.mergeReadiness.reasonCode, 'ready');
  fs.writeFileSync(path.join(f.repo, '.handoff', 'queue-last.md'), missionDigest(43));
  assert.equal((await f.get()).json.mergeReadiness.reasonCode, 'pr_unreviewed');
});

test('[S2.2-E2a] GET /pr/:number without a verified GitHub origin, or with GitHub disabled, is 409 and never starts gh', async () => {
  const f = await preCheckFixture({ allowNonGithubOriginGh: true });
  const refused = async (label) => {
    const r = await f.get();
    assert.deepEqual([r.status, r.json.ok, r.json.reasonCode], [409, false, 'non_github_origin'], label);
    assert.ok(r.json.error, label);
  };
  f.g(['remote', 'set-url', 'origin', path.join(f.base, 'elsewhere.git')]);
  await refused('local origin');
  f.g(['remote', 'set-url', '--add', 'origin', ghUrl('a')]);
  await refused('mixed origin');
  f.g(['remote', 'remove', 'origin']);
  await refused('no origin');
  assert.deepEqual(f.calls(), []);

  const off = await preCheckFixture({ env: { PROJECT000_STUDIO_NO_GH: '1' } });
  const r = await off.get();
  assert.deepEqual([r.status, r.json.ok, r.json.reasonCode], [409, false, 'gh_disabled']);
  assert.deepEqual(off.calls(), []);
});

test('[S2.2-E2a] GET /pr/:number: an origin that changes while gh answers is 409 origin_changed', async () => {
  const answers = [];
  const github = (slug) => ({ ok: true, kind: 'github', slug, error: null });
  const f = await preCheckFixture({ resolveOriginSlug: async () => answers.shift() });
  for (const later of [github('org/b'), { ok: true, kind: 'no-origin', slug: null, error: null }, { ok: false, kind: 'error', slug: null, error: 'x' }]) {
    answers.push(github('org/a'), later);
    const r = await f.get();
    assert.deepEqual([r.status, r.json], [409, { ok: false, reasonCode: 'origin_changed', error: 'Repository origin changed while checking GitHub.' }]);
  }
  assert.equal(f.calls().length, 3);
  answers.push(github('org/a'), github('Org/A'));
  assert.equal((await f.get()).status, 200, 'the same repository in another spelling');
});

test('[S2.2-E2a] PR route parsing: only positive safe integers match, and only GET is allowed', async () => {
  const f = await preCheckFixture();
  for (const p of ['0', '007', 'abc', '-1', '1.5', '12/extra', '', '99999999999999999999']) assert.equal((await f.get(p)).status, 404, `pr/${p}`);
  assert.equal((await f.call('GET', '/api/projects/deadbeef0000/pr/42')).status, 404);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const r = await f.call(method, `${f.at}/42`, { body: {}, headers: MUT });
    assert.deepEqual([r.status, r.json], [405, { error: 'method not allowed' }], method);
  }
  assert.deepEqual(f.calls(), []);
});

test('[S2.2-E2a] GET /pr/:number: an invalid or mismatched gh record is 502', async () => {
  const f = await preCheckFixture();
  const invalid = 'GitHub returned an invalid or mismatched pull request record.';
  for (const [label, body, error] of [
    ['other repository', { ...f.pr, url: viewUrl(42, 'org/b') }, invalid],
    ['other number', { ...f.pr, number: 43, url: viewUrl(43) }, invalid],
    ['malformed timestamp', { ...f.pr, updatedAt: '2026-02-31T10:00:00Z' }, invalid],
    ['open but merged', { ...f.pr, mergedAt: '2026-12-01T10:00:00Z' }, invalid],
    ['short head commit', { ...f.pr, headRefOid: MP_A.slice(0, 12) }, invalid],
    ['empty object', {}, invalid],
    ['array', [f.pr], 'unexpected gh output'],
    ['null', 'null', 'unexpected gh output'],
    ['not JSON', 'token ghp_secret', 'unreadable gh output'],
    ['empty output', '', 'unreadable gh output'],
  ]) {
    f.answer(body);
    const r = await f.get();
    assert.deepEqual([r.status, r.json], [502, { ok: false, error }], label);
  }
});

test('[S2.2-E2a] GET /pr/:number: gh failures are 502 with fixed messages, without stderr, env values or the gh path', async () => {
  const secret = 'ghp_ABCDEFGHIJKLMNOP1234';
  const failing = (script) => ({ env: { GH_TOKEN: secret }, script: `process.stderr.write('auth failed for ${secret}\\n');\n${script}` });
  const tools = path.join(tmp(), 'private-tools');
  fs.mkdirSync(tools);
  const [missing, notExecutable] = ['gh-missing', 'gh-plain-file'].map((name) => path.join(tools, name));
  fs.writeFileSync(notExecutable, 'not a program\n', { mode: 0o644 });
  for (const [opts, error] of [
    [failing('process.exitCode = 4;'), 'gh exited 4'],
    [failing("process.kill(process.pid, 'SIGKILL');"), 'gh terminated before exiting'],
    [failing("process.stdout.write('x'.repeat(5 * 1024 * 1024)); setInterval(() => {}, 1000);"), 'gh output too large'],
    [failing("process.stderr.write('x'.repeat(5 * 1024 * 1024)); setInterval(() => {}, 1000);"), 'gh output too large'],
    [{ env: { PROJECT000_GH_BIN: missing } }, 'gh failed to start'],
    [{ env: { PROJECT000_GH_BIN: notExecutable } }, 'gh failed to start'],
  ]) {
    const f = await preCheckFixture(opts);
    const r = await f.get();
    assert.deepEqual([r.status, r.json], [502, { ok: false, error }]);
    const text = r.buf.toString();
    for (const leak of [secret, 'auth failed', f.env.PROJECT000_GH_BIN, 'private-tools', 'ENOENT', 'EACCES']) assert.ok(!text.includes(leak), `${error}: ${leak}`);
  }
});

// gh starts a descendant that keeps its output pipes open, and neither ever finishes.
const PC_HANG = `const kid = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
fs.writeFileSync(base + '/gh.pid', process.pid + ' ' + kid.pid);
setTimeout(() => {}, 60000);`;

test('[S2.2-E2a] GET /pr/:number: a gh timeout is 502 and kills gh with its descendants', async (t) => {
  const f = await preCheckFixture({ script: PC_HANG });
  // Only the 15 s gh limit is shortened.
  const realSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => realSetTimeout(fn, ms === 15000 ? 3000 : ms, ...args));
  const pending = f.get();
  const pids = await readPickerPids(f.file('gh.pid'));
  const r = await pending;
  assert.deepEqual([r.status, r.json], [502, { ok: false, error: 'gh timed out after 15s' }]);
  for (const pid of pids) await until(() => !pidAlive(pid), `process ${pid} gone after the timeout`, 3000);
});

test('[S2.2-E2a] close() kills a running pre-check with its descendants', async () => {
  const f = await preCheckFixture({ script: PC_HANG });
  const pending = f.get().catch((err) => ({ error: err }));
  const pids = await readPickerPids(f.file('gh.pid'));
  const t0 = Date.now();
  await f.studio.close();
  assert.ok(Date.now() - t0 < 5000, 'close() does not wait for the gh timeout');
  for (const pid of pids) await until(() => !pidAlive(pid), `process ${pid} gone after close()`, 3000);
  const r = await pending;
  if (!r.error) assert.notEqual(r.status, 200);
});

test('[S2.2-E2a] no gh starts once the server is closing, even when the origin check finishes later', async () => {
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  let asked = false;
  const f = await preCheckFixture({
    resolveOriginSlug: () => {
      asked = true;
      return held;
    },
  });
  const pending = f.get().catch(() => null);
  await until(() => asked, 'the origin check');
  await f.studio.close();
  answer({ ok: true, kind: 'github', slug: 'org/a', error: null });
  await pending;
  await sleep(500);
  assert.deepEqual(f.calls(), []);
});

test('[S2.2-E2a] GET /pr/:number: a damaged or unreadable run history never makes a PR eligible', async () => {
  const f = await preCheckFixture();
  const runs = path.join(f.repo, '.handoff', 'runs.jsonl');
  const check = async () => {
    const r = await f.get();
    assert.equal(r.status, 200);
    const { eligible, reasonCode, reason, checks } = r.json.mergeReadiness;
    return [r.json.runsStatus, r.json.runsMalformed, eligible, reasonCode, checks.status, typeof reason];
  };
  assert.deepEqual(await check(), ['ok', 0, true, 'ready', 'passing', 'string'], 'control');
  fs.appendFileSync(runs, '{"branch":"feat/a","verdict":"NEEDS_HU\n');
  assert.deepEqual(await check(), ['ok', 1, false, 'runs_unreadable', 'passing', 'string']);

  writeJsonl(f.repo, 'real-runs.jsonl', [f.receipt]);
  fs.rmSync(runs);
  fs.symlinkSync(path.join(f.repo, '.handoff', 'real-runs.jsonl'), runs);
  assert.deepEqual(await check(), ['error', 0, false, 'runs_unreadable', 'passing', 'string']);
  fs.rmSync(runs);
  assert.deepEqual(await check(), ['missing', 0, false, 'no_studio_run', 'passing', 'string']);
});

// ───────── S2.2-E2b: Merge & Sync ─────────
// PR #42 (feat/a → main) with real commits, a local bare repository as origin and a fake gh. `gh pr merge` advances the
// bare main to the commit of the chosen strategy, so an unwanted local sync always shows up as a moved local main.
// `onView` / `onMerge`: code run inside gh before it answers. `at[n]`: run in this process during the n-th origin check
// (1 = first guards, 2 = right before the merge, 3 = right before the sync); it may return another origin.
async function mergeFixture({ onView = '', onMerge = '', at = {}, shim = null, env = {}, ...opts } = {}) {
  let originChecks = 0;
  let loadingPrs = false;
  const github = { ok: true, kind: 'github', slug: 'org/a', error: null };
  const f = await preCheckFixture({
    script: `const merged = base + '/merged';
const op = args[1];
if (op === 'list') process.stdout.write('[]');
if (op === 'view') {
  ${onView}
  process.stdout.write(fs.readFileSync(base + (fs.existsSync(merged) ? '/post' : '/answer'), 'utf8'));
}
if (op === 'merge') {
  const plan = JSON.parse(fs.readFileSync(base + '/plan', 'utf8'));
  require('node:child_process').execFileSync('git', ['--git-dir', plan.bare, 'update-ref', 'refs/heads/main', plan.oid]);
  fs.writeFileSync(merged, '');
  ${onMerge}
}`,
    env: { ...(shim ? { PATH: shim } : {}), ...env },
    // The GitHub cache also checks the origin, and only accepts the truth: a local repository, allowed by the test switch.
    resolveOriginSlug: async () => {
      if (loadingPrs || originChecks === 3) return { ok: true, kind: 'non-github', slug: null, error: null };
      originChecks += 1;
      return (await at[originChecks]?.(f)) ?? github;
    },
    ...opts,
  });
  const { repo, g } = f;
  const bare = f.file('origin.git');
  g(['init', '-q', '--bare', bare]);
  g(['remote', 'set-url', 'origin', bare]);
  g(['push', '-q', 'origin', 'main']);
  g(['checkout', '-q', '-b', 'feat/a']);
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'feature\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'feature']);
  const head = g(['rev-parse', 'HEAD']);
  g(['checkout', '-q', 'main']);
  const baseSha = g(['rev-parse', 'main']);
  const landed = (...parents) => g(['commit-tree', `${head}^{tree}`, ...parents.flatMap((p) => ['-p', p]), '-m', 'landed']);
  const oids = { merge: landed(baseSha, head), squash: landed(baseSha) };
  g(['push', '-q', bare, `${oids.merge}:refs/keep/merge`, `${oids.squash}:refs/keep/squash`]);
  const receipt = { ...f.receipt, commit_sha: head };
  writeJsonl(repo, 'runs.jsonl', [receipt]);
  const pr = { ...f.pr, headRefOid: head };
  f.answer(pr);
  const post = (over = {}) => fs.writeFileSync(f.file('post'), typeof over === 'string' ? over : JSON.stringify({
    ...pr, state: 'MERGED', mergedAt: '2026-12-01T10:00:00Z', mergeCommit: { oid: oids.merge }, ...over,
  }));
  post();
  const plan = (oid) => fs.writeFileSync(f.file('plan'), JSON.stringify({ bare, oid }));
  plan(oids.merge);
  const url = `/api/projects/${projectId(repo)}`;
  // No operation: the whole log, so an empty result proves that nothing ran.
  const calls = (op) => f.calls().filter((c) => op === undefined || c.args[1] === op);
  return {
    ...f, pr, receipt, head, baseSha, oids, bare, post, plan, url, calls,
    main: () => g(['rev-parse', 'main']),
    merge: (over = {}) => {
      originChecks = 0;
      return f.call('POST', `${url}/merge`, { body: { number: 42, expectedHeadSha: head, confirm: true, ...over }, headers: MUT });
    },
    // Fills the GitHub cache (or reads it again): a fresh cache never starts `gh pr list`.
    loadPrs: async () => {
      const before = calls('list').length;
      loadingPrs = true;
      const state = await f.call('GET', `${url}/state?awaitGh=1`);
      loadingPrs = false;
      assert.deepEqual([state.status, state.json.github.status], [200, 'ok'], state.json.github?.error);
      return calls('list').length - before;
    },
  };
}
const blockedAs = (r, status, reasonCode, label = reasonCode) => {
  assert.deepEqual([r.status, r.json.ok, r.json.merged, r.json.mergeState, r.json.synced, r.json.reasonCode], [status, false, false, 'blocked', false, reasonCode], label);
  assert.ok(r.json.error, label);
};
// Merged on GitHub, local sync not proven.
const partial = (r, f, reason, over = {}) => {
  const { syncReason, syncOutput, ...rest } = r.json;
  assert.equal(r.status, 200);
  assert.deepEqual(rest, {
    ok: false, merged: true, mergeState: 'merged', synced: false, number: 42, url: viewUrl(42), method: 'merge', headSha: f.head,
    mergeCommitOid: f.oids.merge, syncExitCode: null, ...over,
  });
  assert.match(syncReason, reason);
  assert.equal(typeof syncOutput, 'string');
  assert.equal(f.calls('merge').length, 1);
};

test('[S2.2-E2b] POST /merge merges with exactly the allowed flags, confirms the result, and syncs the merge commit', async () => {
  for (const method of [undefined, 'squash', 'rebase']) {
    const f = await mergeFixture({ env: { GH_REPO: 'evil/repo', GH_HOST: 'evil.example' } });
    const strategy = method ?? 'merge';
    const oid = method ? f.oids.squash : f.oids.merge;
    f.plan(oid);
    f.post({ mergeCommit: { oid } });
    assert.ok(await f.loadPrs() > 0);
    assert.equal(await f.loadPrs(), 0, 'control: the cache is fresh');
    const lists = f.calls('list').length;

    const r = await f.merge(method ? { method } : {});
    assert.equal(r.status, 200, r.buf.toString());
    const { syncOutput, ...rest } = r.json;
    assert.deepEqual(rest, {
      ok: true, merged: true, mergeState: 'merged', synced: true, number: 42, url: viewUrl(42), method: strategy, headSha: f.head,
      mergeCommitOid: oid, syncExitCode: 0, syncReason: null,
    });
    assert.equal(typeof syncOutput, 'string');
    assert.equal(f.main(), oid, 'the merge commit is on the local base branch');
    const view = (fields) => ['pr', 'view', '42', '--repo', 'github.com/org/a', '--json', fields];
    assert.deepEqual(f.calls('view').map((c) => c.args), [view(PR_VIEW_FIELDS), view(`${PR_VIEW_FIELDS},mergeCommit`)]);
    assert.deepEqual(f.calls('merge'), [{
      args: ['pr', 'merge', '42', '--repo', 'github.com/org/a', `--${strategy}`, '--match-head-commit', f.head], redirects: [], cwd: f.repo,
    }]);
    await until(() => f.calls('list').length > lists, 'the background GitHub refresh');
  }
});

test('[S2.2-E2b] POST /merge: wrong method, missing header and invalid bodies are refused before anything runs', async () => {
  const f = await mergeFixture();
  const get = await f.call('GET', `${f.url}/merge`);
  assert.deepEqual([get.status, get.json], [405, { error: 'method not allowed' }]);
  const body = { number: 42, expectedHeadSha: f.head, confirm: true };
  assert.equal((await f.call('POST', `${f.url}/merge`, { body })).status, 403);
  for (const [over, error] of [
    [{ confirm: undefined }, /explicit Boss confirmation/], [{ confirm: false }, /explicit Boss confirmation/], [{ confirm: 'true' }, /explicit Boss confirmation/],
    [{ admin: true }, /^unsupported field: admin$/], [{ auto: false }, /^unsupported field: auto$/],
    ...['MERGE', 'admin', '', null, ['merge']].map((method) => [{ method }, /^method must be/]),
    ...[f.head.slice(0, 39), `${f.head}a`, 'g'.repeat(40), `${f.head}\n`, null, undefined, [f.head]].map((expectedHeadSha) => [{ expectedHeadSha }, /^expectedHeadSha must be/]),
    ...[0, -1, 1.5, '42', null, undefined, 2 ** 53].map((number) => [{ number }, /^number must be/]),
  ]) {
    const r = await f.merge(over);
    assert.equal(r.status, 400, JSON.stringify(over));
    assert.match(r.json.error, error);
  }
  assert.deepEqual(f.calls(), []);
  assert.equal((await f.merge()).json.ok, true, 'control: the same project merges with a valid body');
  assert.ok(f.calls().some((c) => c.args[1] === 'merge'), 'control: the full log records a merge');
});

test('[S2.2-E2b] POST /merge: unsafe local state or origin stops before any gh call', async () => {
  const f = await mergeFixture();
  const runs = path.join(f.repo, '.handoff', 'runs.jsonl');

  writePulse(f.repo, livePulse());
  blockedAs(await f.merge(), 409, 'external_run_active');
  fs.rmSync(path.join(f.repo, '.handoff', 'live-state.json'));

  fs.appendFileSync(runs, '{"branch":"feat/a","verdict":"NEEDS_HU\n');
  blockedAs(await f.merge(), 409, 'runs_unreadable', 'malformed line after a PASS');
  writeJsonl(f.repo, 'real-runs.jsonl', [f.receipt]);
  fs.rmSync(runs);
  fs.symlinkSync(path.join(f.repo, '.handoff', 'real-runs.jsonl'), runs);
  blockedAs(await f.merge(), 409, 'runs_unreadable', 'symlinked log');
  fs.rmSync(runs);
  writeJsonl(f.repo, 'runs.jsonl', [f.receipt]);

  fs.writeFileSync(path.join(f.repo, 'dirty.txt'), 'x\n');
  blockedAs(await f.merge(), 409, 'local_git_not_clean');
  fs.rmSync(path.join(f.repo, 'dirty.txt'));

  f.g(['branch', '-m', 'main', 'trunk']);
  blockedAs(await f.merge(), 409, 'base_branch_missing');
  assert.deepEqual(f.calls(), []);

  const off = await mergeFixture({ env: { PROJECT000_STUDIO_NO_GH: '1' } });
  blockedAs(await off.merge(), 409, 'gh_disabled');
  assert.deepEqual(off.calls(), []);

  // The real origin resolver: the bare repository is not GitHub, whatever the test-only switch says.
  const local = await mergeFixture({ resolveOriginSlug: undefined, allowNonGithubOriginGh: true });
  blockedAs(await local.merge(), 409, 'non_github_origin');
  assert.deepEqual(local.calls(), []);
});

test('[S2.2-E2b] POST /merge: a PR that GitHub, CI or the review does not clear is never merged', async () => {
  const f = await mergeFixture();
  const refused = async (answer, status, code, label) => {
    f.answer(answer);
    const r = await f.merge();
    blockedAs(r, status, code, label);
    return r;
  };
  await refused('not json', 502, 'gh_view_failed');
  await refused({ ...f.pr, url: viewUrl(42, 'org/b') }, 502, 'gh_view_invalid');
  await refused({ ...f.pr, headRefOid: MP_B }, 409, 'head_sha_changed');
  for (const [over, code] of [
    [{ statusCheckRollup: [{ ...E1_CHECK_RUN, conclusion: 'FAILURE' }] }, 'ci_failing'],
    [{ statusCheckRollup: [{ ...E1_CHECK_RUN, status: 'IN_PROGRESS', conclusion: '' }] }, 'ci_pending'],
    [{ statusCheckRollup: [] }, 'ci_none'],
    [{ statusCheckRollup: Array(100).fill(E1_CHECK_RUN) }, 'ci_truncated'],
    [{ isDraft: true }, 'pr_draft'],
    [{ isCrossRepository: true }, 'pr_fork_or_unknown'],
    [{ baseRefName: 'develop' }, 'base_branch_mismatch'],
    [{ state: 'MERGED', mergedAt: '2026-12-01T10:00:00Z' }, 'pr_not_open'],
  ]) {
    const r = await refused({ ...f.pr, ...over }, 409, code);
    assert.equal(typeof r.json.checks.status, 'string', code);
  }

  writeJsonl(f.repo, 'runs.jsonl', [{ ...f.receipt, commit_sha: MP_B }]);
  await refused(f.pr, 409, 'changes_since_review');
  writeJsonl(f.repo, 'runs.jsonl', [f.receipt]);

  fs.writeFileSync(path.join(f.repo, 'STATUS.md'), 'parked\n');
  f.g(['stash', 'push', '-q', '-m', 'project000-queue:feat/a:run-1']);
  await refused(f.pr, 409, 'branch_parked');
  f.g(['stash', 'drop', '-q']);

  assert.deepEqual(f.calls('merge'), []);
  f.answer(f.pr);
  assert.equal((await f.merge()).json.ok, true, 'control');
});

// A `git` on PATH that adds an untracked file during the n-th full Git read, after that read's own status check.
function lateEditShim(n) {
  const dir = tmp();
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fake(dir, 'git', `const fs = require('node:fs');
if (args.some((a) => a.startsWith('--merged=')) && args.includes('for-each-ref')) {
  fs.appendFileSync(${JSON.stringify(path.join(dir, 'reads'))}, 'x');
  if (fs.readFileSync(${JSON.stringify(path.join(dir, 'reads'))}, 'utf8').length === ${n}) fs.writeFileSync('late.txt', 'x');
}
const r = require('node:child_process').spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);`);
  return `${dir}${path.delimiter}${process.env.PATH}`;
}

test('[S2.2-E2b] POST /merge: local changes during the last checks stop the merge', async () => {
  const dirty = (f) => fs.writeFileSync(path.join(f.repo, 'late.txt'), 'x\n');
  for (const [label, opts, status, code] of [
    ['external run', { at: { 2: (f) => writePulse(f.repo, livePulse()) } }, 409, 'external_run_active'],
    ['newer failed run', { at: { 2: (f) => writeJsonl(f.repo, 'runs.jsonl', [f.receipt, s1bRun(1, { verdict: 'NEEDS_HUMAN' })]) } }, 409, 'run_not_passed'],
    ['damaged log', { at: { 2: (f) => fs.appendFileSync(path.join(f.repo, '.handoff', 'runs.jsonl'), '{"x\n') } }, 409, 'runs_unreadable'],
    ['unregistered', { at: { 2: (f) => mutateRegistry(f.file('cfg.json'), () => []) && undefined } }, 404, 'project_unavailable'],
    ['damaged registry', { at: { 2: (f) => fs.writeFileSync(f.file('cfg.json'), '{') } }, 404, 'project_unavailable'],
    ['origin URL', { at: { 2: (f) => void f.g(['remote', 'set-url', 'origin', f.file('elsewhere.git')]) } }, 409, 'origin_changed'],
    ['origin repository', { at: { 2: () => ({ ok: true, kind: 'github', slug: 'org/b', error: null }) } }, 409, 'origin_changed'],
    ['edit during the last origin check', { at: { 2: dirty } }, 409, 'local_git_not_clean'],
    ['edit during gh pr view', { onView: "fs.writeFileSync('late.txt', 'x');" }, 409, 'local_git_not_clean'],
    ['edit during the last full Git read', { shim: lateEditShim(2) }, 409, 'local_git_not_clean'],
  ]) {
    const f = await mergeFixture(opts);
    blockedAs(await f.merge(), status, code, label);
    assert.deepEqual([f.calls('view').length, f.calls('merge').length], [1, 0], label);
  }
});

test('[S2.2-E2b] POST /merge never starts a merge once the server is closing', async () => {
  let closing;
  const f = await mergeFixture({ at: { 2: (x) => { closing = x.studio.close(); } } });
  const r = await f.merge().catch(() => null);
  await closing;
  if (r) assert.deepEqual([r.json.ok, r.json.merged, r.json.mergeState], [false, false, 'blocked']);
  assert.deepEqual([f.calls('view').length, f.calls('merge').length], [1, 0]);
});

test('[S2.2-E2b] overlapping POST /merge: exactly one merge, and sync is locked out meanwhile', async () => {
  let syncDuring;
  const f = await mergeFixture({ at: { 2: async (x) => { syncDuring = await x.call('POST', `/api/projects/${projectId(x.repo)}/sync`, { headers: MUT }); } } });
  const [won, lost] = (await Promise.all([f.merge(), f.merge()])).sort((a, b) => a.status - b.status);
  assert.deepEqual([won.status, won.json.ok, won.json.merged, won.json.synced], [200, true, true, true]);
  for (const r of [lost, syncDuring]) assert.deepEqual([r.status, r.json], [409, { error: 'a merge is already in progress for this project' }]);
  assert.equal(f.calls('merge').length, 1);
});

test('[S2.2-E2b] POST /merge: failed, uncertain and pending merges are reported as such and never synced', async (t) => {
  // Only the 30 s limit of `gh pr merge` is shortened; no sync runs here.
  const realSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => realSetTimeout(fn, ms === 30000 ? 3000 : ms, ...args));
  const uncertain = [502, null, 'uncertain', 'merge_outcome_uncertain'];
  const post = (over) => ({ prepare: (f) => f.post(over) });
  for (const [label, { prepare = () => {}, ...opts }, [status, merged, mergeState, reasonCode]] of [
    ['refused', { onMerge: 'process.exit(1);' }, [502, false, 'failed', 'merge_failed']],
    ['timeout', { onMerge: 'setInterval(() => {}, 1000);' }, [504, null, 'uncertain', 'merge_timeout_uncertain']],
    ['too much output', { onMerge: "process.stdout.write('x'.repeat(5 * 1024 * 1024)); setInterval(() => {}, 1000);" }, uncertain],
    ['killed', { onMerge: "process.kill(process.pid, 'SIGKILL');" }, uncertain],
    ['still open', post({ state: 'OPEN', mergedAt: null, mergeCommit: null }), [202, false, 'pending', 'merge_pending']],
    ['unreadable confirmation', post('not json'), uncertain],
    ['malformed confirmation', post({ mergedAt: null }), uncertain],
    ['closed without merging', post({ state: 'CLOSED', mergedAt: null }), uncertain],
    ['other head', post({ headRefOid: MP_B }), uncertain],
    ['no head', post({ headRefOid: null }), uncertain],
    ['other base', post({ baseRefName: 'develop' }), uncertain],
    ['other branch', post({ headRefName: 'feat/b' }), uncertain],
  ]) {
    const f = await mergeFixture(opts);
    prepare(f);
    assert.ok(await f.loadPrs() > 0, label);
    assert.equal(await f.loadPrs(), 0, `${label}: the cache is fresh`);
    const r = await f.merge();
    const { error, ...rest } = r.json;
    assert.deepEqual([r.status, rest], [status, {
      ok: false, merged, mergeState, synced: false, number: 42, url: viewUrl(42), method: 'merge', headSha: f.head, reasonCode,
    }], label);
    assert.ok(error, label);
    assert.equal(f.calls('merge').length, 1, label);
    assert.equal(f.main(), f.baseSha, `${label}: no local sync`);
    assert.ok(await f.loadPrs() > 0, `${label}: the cache was invalidated`);
  }
});

test('[S2.2-E2b] POST /merge: a gh that cannot start the merge is a definite failure', async () => {
  // gh disappears during the last origin check.
  const f = await mergeFixture({ at: { 2: (x) => fs.rmSync(x.env.PROJECT000_GH_BIN) } });
  const r = await f.merge();
  assert.deepEqual([r.status, r.json.merged, r.json.mergeState, r.json.reasonCode, r.json.error], [502, false, 'failed', 'merge_failed', 'gh failed to start']);
  assert.equal(f.main(), f.baseSha);
});

test('[S2.2-E2b] POST /merge: local changes during the merge skip the sync, and the merge is still reported', async () => {
  for (const [label, opts, reason] of [
    ['external run', { at: { 3: (f) => writePulse(f.repo, livePulse()) } }, /external project000 run is active/],
    ['origin URL', { at: { 3: (f) => void f.g(['remote', 'set-url', 'origin', f.file('elsewhere.git')]) } }, /origin changed/],
    ['origin repository', { at: { 3: () => ({ ok: false, kind: 'error', slug: null, error: 'x' }) } }, /origin changed/],
    ['edit during the merge', { onMerge: "fs.writeFileSync('late.txt', 'x');" }, /local Git state changed/],
    ['edit during the last full Git read', { shim: lateEditShim(3) }, /local working tree changed/],
    ['damaged registry', { at: { 3: (f) => fs.writeFileSync(f.file('cfg.json'), '{') } }, /no longer registered or valid/],
  ]) {
    const f = await mergeFixture(opts);
    partial(await f.merge(), f, reason);
    assert.equal(f.main(), f.baseSha, `${label}: no local sync`);
  }
});

test('[S2.2-E2b] POST /merge: synced is true only when the confirmed merge commit reached the local base branch', async () => {
  const diverged = await mergeFixture();
  diverged.g(['commit', '-q', '--allow-empty', '-m', 'local only']);
  // Which of the two reasons depends on the first line of Git's own message.
  partial(await diverged.merge(), diverged, /^(Your local main branch has diverged|Could not fast-forward main) from origin/, { syncExitCode: 1 });
  assert.notEqual(diverged.main(), diverged.oids.merge);

  const noOid = await mergeFixture();
  noOid.post({ mergeCommit: null });
  partial(await noOid.merge(), noOid, /did not return the merge commit ID/, { syncExitCode: 0, mergeCommitOid: null });
  assert.equal(noOid.main(), noOid.oids.merge, 'sync itself worked: the approved head is reachable, but that proves nothing');

  const narrow = await mergeFixture();
  narrow.g(['config', 'remote.origin.fetch', '+refs/heads/feat/*:refs/remotes/origin/feat/*']);
  narrow.g(['update-ref', '-d', 'refs/remotes/origin/main']);
  partial(await narrow.merge(), narrow, /did not pull the confirmed merge commit/, { syncExitCode: 0 });
  assert.equal(narrow.main(), narrow.baseSha);
});
