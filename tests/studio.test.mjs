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
import vm from 'node:vm';
import {
  createStudioServer, projectId, weeklyReview, buildReviews, validateCycles, isLegacyV1Cycles, buildLaunchArgv, readCyclesWithVersion, noteJobLine, closeJob, sanitizeJob, confirmedPrUrl, stopJobWindows,
  classifyBoardRuns, activeCardsOf, serializeCycles, MAX_CYCLES_FILE, initialStepStatus, parseDigestMeta, isVerifiedMerge, crewByGearFor,
  runFolderPickerChild, normalizePickedPath, plainSyncReason, sanitizedGitEnv, readLiveState, MAX_LIVE_STATE_BYTES,
} from '../lib/studio.mjs';
import { analyzeKaizen } from '../lib/kaizen.mjs';
import { renderStudioHtml } from '../lib/studio-ui.mjs';
import { loadMatchingAcceptanceRubric } from '../lib/runner.mjs';
import { mutateRegistry } from '../lib/registry.mjs';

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

// ───────── Minimal fake DOM: runs the REAL page script (no browser) so UI behavior is tested, not just grepped ─────────
class FakeNode {}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parent = null;
    this.listeners = {};
    this.className = '';
    this.dataset = {};
    this.value = '';
    this._text = '';
    const el = this;
    this.classList = {
      contains: (c) => el.className.split(/\s+/).includes(c),
      toggle: (c, on) => {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        const want = on === undefined ? !set.has(c) : Boolean(on);
        if (want) set.add(c); else set.delete(c);
        el.className = [...set].join(' ');
        return want;
      },
    };
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'value') this.value = String(v);
    if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v);
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  get id() { return this.attrs.id ?? ''; }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get disabled() { return 'disabled' in this.attrs; }
  set disabled(v) { if (v) this.attrs.disabled = ''; else delete this.attrs.disabled; }
  get isConnected() { for (let n = this; n; n = n.parent) if (n.isRoot) return true; return false; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, ev = {}) { for (const fn of this.listeners[type] ?? []) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...ev }); }
  click() { this.dispatch('click'); }
  // Keyboard activation as the HTML spec defines it: keydown reaches the element's own handlers first; only an
  // enabled native <button> (or <input type=button|submit>) turns Enter (on keydown) or Space (on keyup) into a click,
  // unless a handler cancelled the key. Any other element (a <div> with onclick) does nothing.
  press(key) {
    let prevented = false;
    const ev = { key, preventDefault() { prevented = true; } };
    this.dispatch('keydown', ev);
    if (key === ' ') this.dispatch('keyup', ev);
    const native = this.tagName === 'BUTTON' || (this.tagName === 'INPUT' && ['button', 'submit'].includes(this.getAttribute('type')));
    if (native && !this.disabled && !prevented && (key === 'Enter' || key === ' ')) this.click();
  }
  focus() {}
  _adopt(kids) { return kids.map((k) => { const n = k instanceof FakeNode ? k : Object.assign(new FakeEl('#text'), { _text: String(k) }); n.parent = this; return n; }); }
  append(...kids) { this.children.push(...this._adopt(kids)); }
  prepend(...kids) { this.children.unshift(...this._adopt(kids)); }
  replaceChildren(...kids) { this.children = this._adopt(kids); this._text = ''; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  walk(fn) { fn(this); for (const c of this.children) c.walk(fn); }
  find(pred) { let hit = null; this.walk((n) => { if (!hit && pred(n)) hit = n; }); return hit; }
  findAll(pred) { const out = []; this.walk((n) => { if (pred(n)) out.push(n); }); return out; }
  byText(tag, text) { return this.find((n) => n.tagName === tag.toUpperCase() && n.textContent.trim() === text); }
  // Text a user actually sees in the given view: [hidden] plus the .dev-only / .plain-only rules of the real CSS.
  visibleText(dev) {
    if (this.hidden) return '';
    const cls = this.className.split(/\s+/);
    if ((!dev && cls.includes('dev-only')) || (dev && cls.includes('plain-only'))) return '';
    return this._text + this.children.map((c) => c.visibleText(dev)).join(' ');
  }
}

const APP_SCRIPT = renderStudioHtml().match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const STATIC_IDS = ['toast', 'plist', 'canvas', 'insp', 'plogo', 'ptitle', 'guidebtn', 'pver', 'pbranch', 'osupd', 'devbtn', 'themebtn', 'refresh', 'toggle-rail', 'toggle-insp', 'menu', 'rail', 'addform', 'addpath', 'browsebtn', 'addbtn'];
const UI_TABS = ['board', 'engine', 'cycles', 'queue', 'workbooks', 'kaizen', 'setup', 'guide'];

// Boots the real page script against a fake document. `fetchImpl(url, opts)` answers every request.
// realTimers: page timers (polling, GitHub follow-ups, toasts) really fire; call stopTimers() before the test ends.
async function bootUi(fetchImpl, { dev = false, storage = {}, realTimers = false } = {}) {
  const liveTimers = new Set();
  const rootEl = Object.assign(new FakeEl('html'), { isRoot: true });
  rootEl.dataset = { dev: dev ? 'true' : 'false', theme: 'light', rail: 'open', insp: 'open' };
  for (const id of STATIC_IDS) {
    const el = new FakeEl(id === 'addpath' ? 'input' : id === 'addbtn' ? 'button' : 'div');
    el.setAttribute('id', id);
    rootEl.append(el);
  }
  for (const t of UI_TABS) {
    const li = new FakeEl('li');
    li.className = 'tab';
    li.setAttribute('data-tab', t);
    rootEl.append(li);
  }
  const match = (sel) => (n) => (sel.startsWith('#') ? n.id === sel.slice(1) : sel.startsWith('.') ? n.classList.contains(sel.slice(1)) : n.tagName === sel.toUpperCase());
  const store = new Map(Object.entries(storage));
  const confirms = [];
  const errors = [];
  const sandbox = {
    Node: FakeNode,
    document: {
      documentElement: rootEl,
      querySelector: (s) => rootEl.find(match(s)),
      querySelectorAll: (s) => rootEl.findAll(match(s)),
      getElementById: (id) => rootEl.find((n) => n.id === id),
      createElement: (tag) => new FakeEl(tag),
      createElementNS: (_ns, tag) => new FakeEl(tag),
    },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    fetch: async (url, opts = {}) => fetchImpl(url, opts),
    confirm: (msg) => { confirms.push(msg); return sandbox.confirmAnswer; },
    confirmAnswer: true,
    navigator: {},
    // polling / toast timers never fire on their own in tests, unless realTimers is asked for
    setTimeout: realTimers ? (fn, ms) => { const t = setTimeout(() => { liveTimers.delete(t); fn(); }, ms); liveTimers.add(t); return t; } : () => 0,
    clearTimeout: realTimers ? (t) => { clearTimeout(t); liveTimers.delete(t); } : () => {},
    console: { log() {}, error: (...a) => errors.push(a.join(' ')) },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const exported = ['S', 'setActiveProject', 'splitRuns', 'runKey', 'verdictLabel', 'plainIssueSummary', 'humanTitle', 'jobView', 'planBadge', 'renderCanvas',
    'loadState', 'loadKaizen', 'selectProject', 'refresh', 'goTab', 'pollJob', 'saveCycles', 'mutate', 'doSync', 'doUpgrade', 'doPlanReview', 'doLaunch', 'doStop', 'upgradeConfirmText',
    'digestCounts', 'digestPanel', 'upgradeFailure', 'effectiveBranch', 'renderKaizen', 'loadProjects', 'openGuide', 'mergeCyclesDoc', 'renderProjects', 'updateJob', 'fmtBuilderModel', 'fmtReviewerModel',
    'copyText', 'buildFixPrompt', 'buildPatternPrompt', 'buildAuditPrompt', 'plainPattern', 'syncAddBtn', 'browseFolder',
    'visibleBoardCounts', 'dismissalDeltas', 'boardAllClear', 'reviewSubtitle', 'currentWeekIndex', 'syncRailJob', 'setDismissed', 'dismissedSet'];
  vm.runInContext(`${APP_SCRIPT}\n;globalThis.app = { ${exported.join(', ')} };`, sandbox);
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  const $ = (id) => rootEl.find((n) => n.id === id);
  const stopTimers = () => { for (const t of liveTimers) clearTimeout(t); liveTimers.clear(); };
  return { app: sandbox.app, root: rootEl, canvas: $('canvas'), toastEl: $('toast'), $, settle, confirms, errors, sandbox, store, stopTimers,
    setDev: (on) => { rootEl.dataset.dev = on ? 'true' : 'false'; },
    // Switches Founder / Developer View the way the founder does: a real click on #devbtn (re-renders + tab reconciliation).
    useDev: (on) => { if ((rootEl.dataset.dev === 'true') !== Boolean(on)) $('devbtn').click(); } };
}

// fetch → the real Studio server (in-memory or loopback), so the page script is exercised end to end.
const fetchVia = (call) => async (url, opts = {}) => {
  const r = await call(opts.method ?? 'GET', url, { body: opts.body, headers: opts.headers ?? {} });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json ?? {} };
};
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

const MUT = { 'X-Project000-Studio': '1' };
// The founder's local calendar date (what a new cycle's startedAt uses), as YYYY-MM-DD.
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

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

// ───────── UI behavior: the real page script running against a fake DOM ─────────

async function until(pred, label, timeoutMs = 20000) {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; ) {
    const v = await pred(); // sync or async predicates
    if (v) return v;
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${label}`);
}
const defer = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();
const cardsIn = (el) => el.findAll((n) => n.classList.contains('card'));
const boxOf = (ui, nodes) => {
  const box = ui.sandbox.document.createElement('div');
  box.append(...nodes.filter(Boolean));
  return box;
};

// Wraps a flat v1 cycle as the canonical v2 document the server returns.
function v2Doc(c, extra = {}) {
  return { schemaVersion: 2, activeCycleId: 'c-1', cycles: [{ id: 'c-1', status: 'active', startedAt: null, endedAt: null, reflection: '', ...c, ...extra }] };
}
// Week 1 of the first cycle, for either document shape (a 409 reply in a test may still carry a v1 copy).
const week0 = (c) => (c.cycles ? c.cycles[0] : c).weeks[0];

function stubState(id, over = {}) {
  return {
    project: {
      id, name: `Project ${id}`, path: `/p/${id}`, branch: 'main', headSha: 'abc1234', dirtyCount: 0, osVersion: 'v2.4.0', hasWorkbook: false, runCount: 0,
      passCount: 0, failCount: 0, lastVerdict: null, lastTimestamp: null, queuedCount: 0, hasBuilderBrief: true, builderBriefBranch: `feat/${id}-brief`, builderBriefTitle: 'A brief',
      osUpdate: { updateAvailable: false, repoVersion: '2.4.0', cliVersion: '2.4.0', pendingReleases: [] }, ...(over.project ?? {}),
    },
    coffeeBrief: 'Brief.', activeTask: 'Task', runs: [], queue: { pending: [], doneCount: 0, failedCount: 0, lastDigest: null },
    doctor: { ok: true, checks: [], env: { model_build: null, model_review: null } },
    cycles: v2Doc({ cycleTitle: 'Cycle', northStar: 'N', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'i1', title: 'One', done: false }] }, { id: 'w2', label: 'Week 2', items: [] }] }),
    cyclesVersion: 'v1', cyclesStatus: 'ok', cyclesError: null,
    weeklyReview: { windowDays: 7, scope: 'last_7_days', totalRuns: 0, passCount: 0, failCount: 0, attempt1PassRate: null, recentWins: [] },
    kaizen: null, planReview: null, job: null,
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'project')),
  };
}
const stubProjects = (...ids) => ({ projects: ids.map((id) => stubState(id).project) });

// Routes "METHOD url" → response | () => response | Promise<response>; records every request.
function stubFetch(routes) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${url}`;
    calls.push({ key, body: opts.body ? JSON.parse(opts.body) : undefined });
    const hit = routes[key];
    if (hit === undefined) return jsonRes(404, { error: `no stub for ${key}` });
    return typeof hit === 'function' ? hit(calls.length) : hit;
  };
  return { impl, calls };
}

test('studio UI (real script): all 6 tabs render from the real server; Founder View hides raw failures in cards, toast, and digest; Dismiss never resurrects a superseded FAIL', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo, g } = makeProject(base, env);
  // Active runs live on real, unmerged local branches (one commit ahead of main), exactly as after a real run.
  for (const b of ['feat/x', 'feat/r1', 'feat/r2', 'feat/y']) {
    g(['checkout', '-q', '-b', b, 'main']);
    g(['commit', '-q', '--allow-empty', '-m', `work on ${b}`]);
  }
  g(['checkout', '-q', 'main']);
  const runs = [
    { timestamp: hoursAgo(30), branch: 'feat/x', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, brief: 'x-task.md', issue: 'reviewer FAIL: 1. RAW_OLD_BLOCKER in lib/a.mjs:12', last_blockers: 'RAW_OLD_BLOCKERS', model_build: 'b1', model_review: 'r1' },
    { timestamp: hoursAgo(20), branch: 'feat/p', verdict: 'STASHED', rounds: 1, max_rounds: 2, brief: 'p-task.md', issue: 'stashed after RAW_PAUSED_TRACE' },
    { timestamp: hoursAgo(12), branch: 'feat/r1', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, brief: '01-repeat-one.md', issue: 'reviewer FAIL: RAW_REPEAT missing guard', model_build: 'b1', model_review: 'r1' },
    { timestamp: hoursAgo(11), branch: 'feat/r2', verdict: 'NEEDS_HUMAN', rounds: 2, max_rounds: 2, brief: '02-repeat-two.md', issue: 'reviewer FAIL: RAW_REPEAT missing guard', last_blockers: 'RAW_BLOCKERS detail', model_build: 'b1', model_review: 'r1' },
    { timestamp: hoursAgo(6), branch: 'feat/y', verdict: 'PASS', rounds: 1, max_rounds: 2, brief: 'y-task.md', pr_url: 'https://github.com/example/repo/pull/9', learning: { what: 'Shipped y', how: 'h', why: 'w', watch: 'c' }, model_build: 'b1', model_review: 'r1' },
    { timestamp: hoursAgo(2), branch: 'feat/x', verdict: 'PASS', rounds: 2, max_rounds: 2, title: 'X finally passes', brief: 'x-task.md', pr_url: null, model_build: 'b1', model_review: 'r1' },
  ];
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(repo, '.handoff', 'queue-last.md'), [
    '# Morning Coffee Digest', '', '| BRIEF | BRANCH | VERDICT | ROUNDS | PR / DETAIL |', '|---|---|---|---|---|',
    '| 01-a.md | feat/a | PASS | 1 | https://github.com/example/repo/pull/3 |',
    '| 02-b.md | feat/b | NEEDS_HUMAN | 2 | reviewer FAIL: RAW_DIGEST_TRACE in lib/b.mjs |', '',
  ].join('\n'));
  const { call } = await startStudio({ projects: [repo], configPath: path.join(base, 'cfg.json'), env });
  const id = projectId(repo);
  let jobReply = null; // when set, GET /job is answered by the test (to script a run finishing)
  const live = fetchVia(call);
  const ui = await bootUi(async (url, opts = {}) => (jobReply && url.endsWith('/job') ? jsonRes(200, { job: jobReply }) : live(url, opts)));
  const { app, canvas } = ui;
  await until(() => app.S.state, 'first state load');
  assert.equal(app.S.activeId, id);
  const RAW = /RAW_|reviewer FAIL/i;
  const founder = () => canvas.visibleText(false);
  const developer = () => canvas.visibleText(true);

  // Every tab renders real server data without a single page error (Developer View: the Queue tab is Developer-only).
  ui.useDev(true);
  const expectH2 = { board: 'Mission Board', engine: 'Live Engine', cycles: 'Cycles & Weeks', queue: 'Queue', workbooks: 'Project Whitepaper', kaizen: 'Weekly Kaizen', setup: 'Setup & Updates', guide: 'Mission Studio Guide' };
  for (const tab of UI_TABS) {
    app.goTab(tab);
    assert.equal(canvas.find((n) => n.tagName === 'H2').textContent, expectH2[tab], tab);
    assert.doesNotMatch(founder(), RAW, `Founder View on ${tab} never shows raw failure text`);
    if (tab === 'guide') continue; // the Guide is project-independent (it works with zero projects)
    assert.match(founder(), /Upgrade Due/, `persistent upgrade banner on ${tab}`);
    for (const label of ["See What's New", 'Preview Upgrade', 'Upgrade OS Rules']) assert.ok(canvas.byText('button', label), `${label} on ${tab}`);
  }
  assert.deepEqual(ui.errors, []);

  // Board: branch precedence first (newest run per branch), then paused/dismissed → History.
  app.goTab('board');
  assert.ok(canvas.byText('button', 'Active (4)'), founder());
  assert.ok(canvas.byText('button', 'History & Archive (2)'));
  const metricOf = (label) => canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label))?.textContent;
  // No origin / no GitHub check: a PR link alone is never "Ready to Merge" — it is a passed review with an unverified PR.
  assert.equal(metricOf('Ready to Merge'), undefined, 'a PR link that GitHub has not confirmed open is never "Ready to Merge"');
  assert.equal(metricOf('Open PRs / Ready'), 'Open PRs / Ready0 / 0', 'no live GitHub PR is open, so nothing is Ready for Decision');
  assert.match(founder(), /Review Passed · PR Unverified/);
  // Decision-first: the Active cards render ABOVE the (collapsible) Manual Launch Engine.
  const order = canvas.children.map((n) => (n.classList.contains('cards') ? 'cards' : n.classList.contains('launcher-panel') ? 'launcher' : null)).filter(Boolean);
  assert.deepEqual(order, ['cards', 'launcher']);
  assert.equal(app.S.state.github.status, 'unavailable');
  assert.deepEqual({ ...app.S.state.boardSummary }, { activeCount: 4, needsEyeCount: 2, readyCount: 0, openPrCount: 0, historyCount: 2 });
  assert.equal(metricOf('Needs Your Eye'), 'Needs Your Eye2');
  assert.equal(cardsIn(canvas).length, 4);
  assert.match(founder(), /X finally passes/);
  assert.match(founder(), /Passed Locally/);
  assert.match(founder(), /The Reviewer found problems that still need fixing/);
  assert.match(founder(), /Attempt 2 of 2/);
  assert.doesNotMatch(founder(), /rounds 2|models b1/, 'no raw counters or model slugs in Founder View');
  // Every card names its branch (and PR) in BOTH views, so the founder always knows what a card represents.
  const yCard = cardsIn(canvas).find((c) => /feat\/y/.test(c.visibleText(false)));
  assert.ok(yCard, 'branch pill visible in Founder View');
  const prPill = yCard.find((n) => n.classList.contains('prpill'));
  assert.equal(prPill.textContent, 'PR #9');
  assert.equal(prPill.getAttribute('href'), 'https://github.com/example/repo/pull/9');
  assert.match(developer(), /reviewer FAIL: RAW_REPEAT missing guard/);
  assert.match(developer(), /RAW_BLOCKERS detail/);
  assert.doesNotMatch(developer(), /RAW_OLD_BLOCKER/, 'the superseded FAIL on feat/x is not on the Board even in Developer View');

  // Dismiss the newer PASS on feat/x: it moves to History and the older FAIL on the same branch stays buried.
  const passCard = cardsIn(canvas).find((c) => /X finally passes/.test(c.textContent));
  const hide = passCard.byText('button', 'Hide from board');
  assert.equal(hide.getAttribute('title'), 'Hides this card in this browser only; does not change Git or GitHub');
  hide.click();
  assert.ok(canvas.byText('button', 'Active (3)'));
  assert.ok(canvas.byText('button', 'History & Archive (3)'));
  assert.doesNotMatch(developer(), /RAW_OLD_BLOCKER|X finally passes/, 'dismissing the PASS never resurrects the superseded FAIL');
  assert.equal(metricOf('Needs Your Eye'), 'Needs Your Eye2', 'the old failure is not counted again');
  const split = app.splitRuns(app.S.state.runs, new Set([app.runKey(app.S.state.runs[0])]));
  // (Array.from: values built inside the page script's own JS context are copied into this one before comparing.)
  assert.deepEqual(Array.from(split.activeRuns, (r) => r.branch), ['feat/y', 'feat/r2', 'feat/r1']);
  assert.deepEqual(Array.from(split.superseded, (r) => r.verdict + ' ' + r.branch), ['NEEDS_HUMAN feat/x']);
  // History shows it all (superseded, paused, dismissed); Restore brings back exactly the dismissed run.
  canvas.byText('button', 'History & Archive (3)').click();
  assert.equal(cardsIn(canvas).length, 3);
  // The superseded FAIL on feat/x was fixed by the newer PASS on the same branch: server-proven red → green (✓ Resolved).
  assert.match(founder(), /✓ Resolved/);
  assert.match(founder(), /Newer run exists on this branch/);
  assert.doesNotMatch(founder(), /Superseded|Replaced by a newer run/, 'one calm label, never a double badge');
  assert.match(founder(), /Hidden/);
  assert.doesNotMatch(cardsIn(canvas).map((c) => c.visibleText(false)).join(' '), /Needs Your Eye/, 'History never asks for the founder’s eye');
  assert.equal(cardsIn(canvas).filter((c) => c.find((n) => n.classList.contains('status') && n.classList.contains('warn'))).length, 0, 'no warning pill in History');
  assert.doesNotMatch(founder(), RAW);
  assert.match(developer(), /RAW_OLD_BLOCKER/);
  assert.equal(canvas.findAll((n) => n.tagName === 'BUTTON' && n.textContent === 'Restore').length, 1, 'only the dismissed run can be restored');
  canvas.byText('button', 'Restore').click();
  assert.ok(canvas.byText('button', 'History & Archive (2)'));
  canvas.byText('button', 'Active (4)').click();
  assert.match(founder(), /X finally passes/);
  assert.doesNotMatch(developer(), /RAW_OLD_BLOCKER/);

  // Queue digest: clean summary for the founder, raw digest only in Developer View.
  app.goTab('queue');
  assert.match(founder(), /Last queue run handled 2 tasks: 1 passed review, 1 needs your eye\./);
  assert.doesNotMatch(founder(), /Nothing needs you right now/);
  assert.doesNotMatch(founder(), RAW);
  assert.match(developer(), /reviewer FAIL: RAW_DIGEST_TRACE/);

  // Kaizen: repeated-mistake rows use plain categories; the raw Reviewer sentence is Developer View only.
  app.goTab('kaizen');
  assert.match(founder(), /The Reviewer flagged the same kind of problem/);
  assert.match(founder(), /Model Track Record/);
  assert.match(founder(), /Rules Checkup/);
  // Founder View stays calm: the raw audit / renewal-rule jargon lives behind Developer View only.
  assert.doesNotMatch(founder(), /Tier 3 Milestone Audit|Tony Bui renewal rule|dual-vendor/);
  assert.match(developer(), /Tier 3 Milestone Audit/);
  assert.match(founder(), /\/ 200 lines/);
  assert.match(developer(), /Reviewer FAIL: RAW_REPEAT missing guard/);
  assert.equal(canvas.findAll((n) => n.classList.contains('metric')).length, 3);

  // Job-finish toast: plain English in Founder View; raw log lines exist only while Developer View is on.
  ui.useDev(false);
  const finished = { jobId: 'j1', mode: 'single', branch: 'feat/t', dryRun: false, pr: true, status: 'failed', stage: 'failed', exitCode: 1, startedAt: hoursAgo(0), finishedAt: hoursAgo(0), cancelled: false, stopping: false, forcedKill: false, cleanupWarning: null, planVerdict: null, planSaved: false, prUrl: null, logTail: ['REVIEW  codex', 'reviewer FAIL: RAW_TOAST_TRACE'] };
  jobReply = finished;
  app.S.job = { ...finished, status: 'running', stage: 'review' };
  await app.pollJob();
  assert.match(ui.toastEl.textContent, /Run needs your eye/);
  assert.match(ui.toastEl.textContent, /stopped before finishing and needs a look/);
  assert.doesNotMatch(ui.toastEl.textContent, RAW, 'raw log lines are not even in the page in Founder View');
  ui.setDev(true);
  app.S.job = { ...finished, status: 'running', stage: 'review' };
  await app.pollJob();
  assert.match(ui.toastEl.textContent, /reviewer FAIL: RAW_TOAST_TRACE/);
  ui.setDev(false);
  // A cleanup warning replaces the summary in Founder View too.
  jobReply = { ...finished, cancelled: true, forcedKill: true, cleanupWarning: 'Stop required forced kill — worker cleanup could not be verified; check active processes before retrying.' };
  app.S.job = { ...finished, status: 'running', cancelled: true };
  await app.pollJob();
  assert.match(ui.toastEl.textContent, /Stop could not be confirmed/);
  assert.match(ui.toastEl.textContent, /Stop required forced kill/);
  assert.doesNotMatch(ui.toastEl.textContent, RAW);
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): honest job rail + badges — dry run, plan review, Passed Locally vs PR Ready, and Stop states', async () => {
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) });
  const ui = await bootUi(fx.impl);
  const { app } = ui;
  const job = (over) => ({ jobId: 'j', mode: 'single', branch: 'feat/x', dryRun: false, pr: false, status: 'done', stage: 'done', exitCode: 0, startedAt: hoursAgo(0), finishedAt: hoursAgo(0), cancelled: false, stopping: false, forcedKill: false, cleanupWarning: null, planVerdict: null, planSaved: false, prUrl: null, logTail: [], ...over });
  const view = (over) => boxOf(ui, app.jobView(job(over)));
  const steps = (box) => box.findAll((n) => n.classList.contains('step')).map((s) => s.children[1].textContent);
  const badge = (box) => box.find((n) => n.classList.contains('badge')).textContent;

  // A12-4: a dry run has its own 2-step rail — it never pretends to build, test, or open a PR.
  const dry = view({ dryRun: true, pr: true });
  assert.deepEqual(steps(dry), ['Check Config & Brief', 'Dry Run Plan Checked']);
  assert.equal(badge(dry), 'Dry Run Plan Checked');
  assert.deepEqual(steps(view({ dryRun: true, status: 'running', stage: 'sync' })), ['Check Config & Brief', 'Dry Run Plan Checked']);

  // `pr: true` alone never earns "PR Ready": only a real printed PR link does.
  const noPr = view({ pr: true, prUrl: null });
  assert.deepEqual(steps(noPr), ['Sync main', 'Claude Build', 'Tests (srt)', 'Codex Review', 'Finished (No PR Opened)']);
  assert.equal(badge(noPr), 'Finished (No PR Opened)');
  assert.doesNotMatch(noPr.textContent, /PR Ready/);
  const withPr = view({ pr: true, prUrl: 'https://github.com/acme/app/pull/12' });
  assert.equal(steps(withPr)[4], 'PR Ready');
  assert.equal(badge(withPr), 'PR Ready');
  assert.equal(withPr.find((n) => n.tagName === 'A').getAttribute('href'), 'https://github.com/acme/app/pull/12');
  assert.equal(view({ pr: true, prUrl: 'javascript:alert(1)' }).find((n) => n.tagName === 'A'), null, 'an unsafe link is never rendered');
  const local = view({ pr: false });
  assert.deepEqual([steps(local)[4], badge(local)], ['Passed Locally', 'Passed Locally']);
  assert.equal(steps(view({ pr: true, status: 'running', stage: 'build' }))[4], 'Passed Locally', 'while running, no PR is promised');
  assert.equal(badge(view({ status: 'failed', stage: 'failed', exitCode: 1 })), 'Needs Your Eye');

  // Plan review: 3-step rail; verdict and "card saved" are reported separately.
  const pr = (over) => view({ mode: 'plan-review', ...over });
  assert.deepEqual(steps(pr({ planVerdict: 'APPROVE', planSaved: true })), ['Read Brief', 'Codex Plan Check', 'Plan Card Saved']);
  assert.equal(badge(pr({ planVerdict: 'APPROVE', planSaved: true })), 'Plan Approved (Card Saved)');
  assert.deepEqual([steps(pr({ planVerdict: 'APPROVE', planSaved: false }))[2], badge(pr({ planVerdict: 'APPROVE', planSaved: false }))], ['Not Saved', 'Approved (Not Saved)']);
  assert.equal(badge(pr({ planVerdict: 'REVISE', planSaved: true, status: 'failed', stage: 'failed', exitCode: 1 })), 'Revise Requested (Card Saved)');
  assert.equal(badge(pr({ planVerdict: 'REVISE', planSaved: false, status: 'failed', stage: 'failed', exitCode: 1 })), 'Revise Requested (Not Saved)');
  assert.equal(steps(pr({ status: 'running', stage: 'review' }))[2], 'Save Plan Card');
  assert.match(badge(pr({ planVerdict: 'PLAN_REVIEW_ERROR', status: 'failed', stage: 'failed', exitCode: 1 })), /Did Not Finish/);

  // Stop: Stopping… → Stopped cleanly, or an explicit warning that is visible in BOTH Founder and Developer View.
  const stopping = view({ cancelled: true, stopping: true, status: 'running', stage: 'build' });
  assert.equal(badge(stopping), 'Stopping…');
  assert.match(stopping.visibleText(false), /giving the workers a few seconds to shut down safely/);
  const cleanStop = view({ cancelled: true, status: 'failed', stage: 'failed', exitCode: 1 });
  assert.equal(badge(cleanStop), 'Stopped cleanly');
  assert.equal(cleanStop.find((n) => n.classList.contains('err')), null);
  const warn = 'Stop required forced kill — worker cleanup could not be verified; check active processes before retrying.';
  for (const over of [{ forcedKill: true, cleanupWarning: warn }, { cleanupWarning: 'Worker cleanup could not be confirmed — a background process may still be running; check active processes before retrying.' }, { forcedKill: true }]) {
    const box = view({ cancelled: true, status: 'failed', stage: 'failed', exitCode: 1, ...over });
    assert.equal(badge(box), 'Stop Unconfirmed', JSON.stringify(over));
    assert.doesNotMatch(box.textContent, /Stopped cleanly/);
    const banner = box.find((n) => n.classList.contains('note') && n.classList.contains('err'));
    assert.ok(banner, 'prominent warning banner');
    for (const dev of [false, true]) assert.match(box.visibleText(dev), /forced kill|could not be confirmed/, `visible with Developer View ${dev ? 'on' : 'off'}`);
  }
  assert.equal(badge(view({ status: 'failed', stage: 'failed', exitCode: 1, cleanupWarning: 'x' })), 'Cleanup Unconfirmed', 'a non-cancelled run with a cleanup warning');

  // Run-card label + Founder View wording.
  assert.equal(app.verdictLabel('PASS', 'https://github.com/a/b/pull/1').text, 'Ready to Merge');
  assert.equal(app.verdictLabel('PASS', null).text, 'Passed Locally');
  assert.equal(app.verdictLabel('PASS', 'javascript:alert(1)').text, 'Passed Locally');
  assert.equal(app.verdictLabel('STASHED').text, 'Paused');
  assert.equal(app.verdictLabel('NEEDS_HUMAN').text, 'Needs Your Eye');
  for (const r of [
    { verdict: 'NEEDS_HUMAN', issue: 'reviewer FAIL: 1. secret trace' }, { verdict: 'BUILDER_ERROR', issue: 'claude timed out after 20m: trace' },
    { verdict: 'REVIEWER_ERROR', issue: 'reviewer error: exit 2 trace' }, { verdict: 'NEEDS_HUMAN', issue: 'local verification failed: test cmd trace' },
    { verdict: 'WATCHDOG_CLEANUP_FAILED', issue: 'trace' }, { verdict: 'SOMETHING_NEW', issue: 'trace' },
  ]) {
    const s = app.plainIssueSummary(r);
    assert.ok(s.length > 20, JSON.stringify(r));
    assert.doesNotMatch(s, /trace|reviewer FAIL|exit \d|test cmd/, s);
  }
  assert.equal(app.plainIssueSummary({ verdict: 'PASS' }), '');
  assert.equal(app.humanTitle({ title: '  Ship the bridge  ', branch: 'feat/secret-slug', brief: 'x.md' }), 'Ship the bridge');
  assert.equal(app.humanTitle({ brief: '.handoff/queue/03-add-login_flow.md', branch: 'feat/secret-slug' }), 'Add login flow');
  const long = app.humanTitle({ brief: 'builder.md', learning: { what: 'w'.repeat(300) }, branch: 'feat/secret-slug' });
  assert.equal(long.length, 138);
  assert.equal(app.humanTitle({ brief: 'builder.md', branch: 'feat/secret-slug', verdict: 'PASS' }), 'Completed task');

  // A12-3: the Weekly Review header says "All time" when the 7-day window is empty.
  app.S.state.weeklyReview = { windowDays: 7, scope: 'all_time', totalRuns: 5, passCount: 3, failCount: 2, attempt1PassRate: 40, recentWins: [] };
  app.goTab('cycles');
  assert.match(ui.canvas.textContent, /All time \(no runs in last 7d\) · 5 runs/);
  assert.doesNotMatch(ui.canvas.textContent, /Last 7 days · 5 runs/);
  app.S.state.weeklyReview.scope = 'last_7_days';
  app.renderCanvas();
  assert.match(ui.canvas.textContent, /Last 7 days · 5 runs/);

  // Upgrade confirmation spells out all 5 rule files and what stays untouched.
  const text = app.upgradeConfirmText('Demo', { cliVersion: '2.4.0' });
  for (const f of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md']) assert.ok(text.includes(`• ${f}`), f);
  assert.match(text, /These 5 rule files will be updated/);
  assert.match(text, /Zone 2 Project Brain, Zone 3 App Code/);
  assert.ok(text.includes('<!-- PROJECT-SPECIFIC -->'));
  assert.match(text, /Nothing is committed/);
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): upgrade buttons confirm with the 5-file list before applying; Gear 1 branch auto-fill + runner-exact plan badge', async () => {
  const update = { updateAvailable: true, repoVersion: '2.2', cliVersion: '2.4.0', pendingReleases: [{ version: '2.4.0', title: 'T', scope: 'both', highlights: ['h'] }] };
  const approved = { exists: true, verdict: 'APPROVE', branch: 'feat/p1-brief', briefSha256: 'a'.repeat(64), timestamp: 't', coreIdea: 'c', blindSpots: null, scopeGaps: null, criteriaCount: 3, blockerCount: 0, briefHashMatches: true, rubricEligibleBase: true };
  const st = stubState('p1', { project: { osUpdate: update }, planReview: approved });
  const result = { status: 'up-to-date', files: [{ rel: 'AGENTS.md', action: 'update' }, { rel: 'CLAUDE.md', action: 'up-to-date' }], warnings: [], dirty: [] };
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, { projects: [st.project] }),
    'GET /api/projects/p1/state': jsonRes(200, st),
    'POST /api/projects/p1/upgrade': jsonRes(200, { ok: true, dryRun: true, exitCode: 0, result, output: '' }),
    'POST /api/projects/p1/plan-review': jsonRes(202, { ok: true, job: { jobId: 'j', mode: 'plan-review', status: 'running', stage: 'sync', dryRun: false, pr: false, cancelled: false, logTail: [] } }),
    'GET /api/projects/p1/job': jsonRes(200, { job: null }),
    'POST /api/projects/p1/launch': jsonRes(202, { ok: true, job: null }),
  });
  const ui = await bootUi(fx.impl);
  const { app, canvas } = ui;
  const upgrades =() => fx.calls.filter((c) => c.key === 'POST /api/projects/p1/upgrade');

  // Preview never asks (it changes nothing) and never sends force.
  canvas.byText('button', 'Preview Upgrade').click();
  await ui.settle();
  assert.equal(ui.confirms.length, 0);
  assert.deepEqual(upgrades().map((c) => c.body), [{ dryRun: true }]);
  assert.equal(app.S.tab, 'setup', 'the preview result is shown on Setup & Updates');
  assert.match(canvas.visibleText(false), /Preview — nothing was changed/);
  assert.match(canvas.visibleText(false), /Would update 1 of 5 rule files/);

  // Both apply buttons (banner + Setup panel) confirm with the explicit 5-file list; declining sends nothing.
  const applyButtons = canvas.findAll((n) => n.tagName === 'BUTTON' && n.textContent === 'Upgrade OS Rules');
  assert.equal(applyButtons.length, 2, 'banner + OS panel');
  ui.sandbox.confirmAnswer = false;
  for (const btn of applyButtons) btn.click();
  await ui.settle();
  assert.equal(ui.confirms.length, 2);
  for (const msg of ui.confirms) {
    for (const f of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md']) assert.ok(msg.includes(f), f);
    assert.match(msg, /Nothing is committed/);
  }
  assert.equal(upgrades().length, 1, 'declined: no apply request');
  ui.sandbox.confirmAnswer = true;
  canvas.findAll((n) => n.tagName === 'BUTTON' && n.textContent === 'Upgrade OS Rules')[0].click();
  await ui.settle();
  assert.deepEqual(upgrades().at(-1).body, { dryRun: false });
  assert.ok(upgrades().every((c) => !('force' in c.body)));

  // A12-5: the branch box follows the brief until the user types; the badge follows the EFFECTIVE branch live.
  // (The Launch Engine is a Developer View panel.)
  ui.useDev(true);
  app.goTab('board');
  const branchInput = () => canvas.find((n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === 'Gear 1 branch name');
  const planText = () => canvas.find((n) => n.id === 'planbox').visibleText(false);
  assert.equal(app.S.launch.singleBranch, 'feat/p1-brief');
  assert.equal(branchInput().value, 'feat/p1-brief');
  assert.match(planText(), /Plan Rubric Ready/);
  assert.match(planText(), /3 acceptance checks locked in/);
  const type = (v) => { const el = branchInput(); el.value = v; el.dispatch('input'); };
  type('feat/something-else');
  assert.equal(app.S.launch.singleBranchEdited, true);
  assert.match(planText(), /Different branch/);
  assert.doesNotMatch(planText(), /Plan Rubric Ready/);
  await app.loadState();
  assert.equal(app.S.launch.singleBranch, 'feat/something-else', 'a reload never overwrites a branch the user typed');
  assert.match(planText(), /Different branch/);
  type('  feat/p1-brief  ');
  assert.match(planText(), /Plan Rubric Ready/, 'typing the approved branch back is eligible again');
  type('');
  assert.equal(app.S.launch.singleBranchEdited, false);
  assert.match(planText(), /Plan Rubric Ready/, 'empty box falls back to the brief branch');
  const badgeFor = (planReview) => { app.S.state.planReview = planReview; return app.planBadge(app.S.state).t; };
  assert.equal(badgeFor({ ...approved, briefHashMatches: false, rubricEligibleBase: false }), 'Brief changed');
  assert.equal(badgeFor({ ...approved, verdict: 'REVISE', rubricEligibleBase: false, blockerCount: 2 }), 'Revise requested');
  assert.equal(badgeFor({ ...approved, verdict: 'PLAN_REVIEW_ERROR', rubricEligibleBase: false }), 'Plan review did not finish');
  assert.equal(badgeFor({ ...approved, criteriaCount: 0, rubricEligibleBase: false }), 'No checklist saved');
  assert.equal(badgeFor({ ...approved, branch: 'feat/other' }), 'Different branch');
  assert.equal(badgeFor(null), 'No Plan Review Yet');
  assert.equal(badgeFor(approved), 'Plan Rubric Ready');

  // Check Plan First posts to /plan-review; its plain-English purpose is on the button and in a caption.
  app.renderCanvas();
  const planBtn = canvas.byText('button', 'Check Plan First');
  assert.equal(planBtn.getAttribute('title'), 'Ask Codex to check the brief for traps and broken seams before coding');
  const hintText = canvas.find((n) => n.classList.contains('hints')).visibleText(false);
  for (const s of ['Push branch and open a GitHub PR automatically after Codex approves', 'Preview exact commands and checks without editing files or calling AI models',
    'Ask Codex to check the brief for traps and broken seams before coding']) assert.ok(hintText.includes(s), s);
  for (const label of ['Open PR on PASS', 'Dry Run']) assert.ok(canvas.find((n) => n.tagName === 'LABEL' && n.textContent === label && n.getAttribute('title')), label);
  assert.equal(canvas.byText('button', 'Red-Team Plan') ?? null, null);
  planBtn.click();
  await ui.settle();
  assert.deepEqual(fx.calls.filter((c) => c.key === 'POST /api/projects/p1/plan-review').map((c) => c.body), [{ dryRun: false }]);
  assert.equal(app.S.job.mode, 'plan-review');

  // The badge and the launch agree: with the box cleared, "Plan Rubric Ready" was computed for the brief's branch,
  // and that is exactly the branch the launch request carries (never an empty one).
  app.S.job = null;
  app.S.gear = 'single';
  app.S.state.planReview = approved;
  app.renderCanvas();
  type('');
  assert.match(planText(), /Plan Rubric Ready/);
  assert.equal(branchInput().getAttribute('placeholder'), 'feat/p1-brief', 'the empty box shows which branch will be used');
  await app.doLaunch();
  const launches = () => fx.calls.filter((c) => c.key === 'POST /api/projects/p1/launch').map((c) => c.body);
  assert.equal(launches().at(-1).branch, 'feat/p1-brief');
  assert.equal(launches().at(-1).branch, app.effectiveBranch(app.S.state));
  app.S.job = null;
  app.renderCanvas();
  type('feat/typed');
  assert.match(planText(), /Different branch/);
  await app.doLaunch();
  assert.equal(launches().at(-1).branch, 'feat/typed', 'a typed branch is what gets launched — and the badge already said so');
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): setActiveProject is the one switch — it resets per-project state and late replies for the old project are ignored', async () => {
  const p1State = defer();
  const p2Kaizen30 = defer();
  const p1Sync = defer();
  let list = stubProjects('p1', 'p2');
  let p1Loads = 0;
  const routes = {
    'GET /api/projects': () => jsonRes(200, list),
    'GET /api/projects/p1/state': () => (++p1Loads === 1 ? p1State.promise : jsonRes(200, stubState('p1', { kaizen: { tag: 'p1-7d', window: '7d' } }))),
    'GET /api/projects/p2/state': jsonRes(200, stubState('p2', { kaizen: { tag: 'p2-7d', window: '7d' } })),
    'GET /api/projects/p2/kaizen?window=30d': p2Kaizen30.promise,
    'GET /api/projects/p2/kaizen?window=all': jsonRes(200, { ok: true, kaizen: { tag: 'p2-all', window: 'all' } }),
    'POST /api/projects/p1/sync': p1Sync.promise,
  };
  const fx = stubFetch(routes);
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' } });
  const { app } = ui;
  assert.equal(app.S.activeId, 'p1');
  assert.equal(app.S.state, null, 'p1 state is still loading');

  // Switch to p2 while p1's state is in flight; p1's reply then arrives late and must be dropped.
  await app.selectProject('p2');
  assert.equal(app.S.state.project.id, 'p2');
  p1State.resolve(jsonRes(200, stubState('p1')));
  await ui.settle();
  assert.equal(app.S.state.project.id, 'p2', 'a late state reply for p1 never repaints p2');
  assert.equal(ui.$('ptitle').textContent, 'Project p2');
  assert.equal(ui.store.get('p000-project'), 'p2');

  // Per-project UI state is reset by the switch (branch box, board view, Kaizen window + data).
  assert.equal(app.S.launch.singleBranch, 'feat/p2-brief', 'branch filled from the new project brief');
  app.S.launch.singleBranch = 'feat/typed-on-p2';
  app.S.launch.singleBranchEdited = true;
  app.S.boardView = 'history';
  const slow30 = app.loadKaizen('30d');
  assert.equal(app.S.kaizenWindow, '30d');
  await app.selectProject('p1');
  assert.deepEqual([app.S.launch.singleBranch, app.S.launch.singleBranchEdited, app.S.boardView, app.S.kaizenWindow], ['feat/p1-brief', false, 'active', '7d']);
  assert.equal(app.S.launchByProject.p2.singleBranch, 'feat/typed-on-p2', "p2's typed branch stays with p2 — it never shows up on p1");
  assert.equal(app.S.kaizenData.tag, 'p1-7d');
  p2Kaizen30.resolve(jsonRes(200, { ok: true, kaizen: { tag: 'p2-30d', window: '30d' } }));
  await slow30;
  assert.deepEqual([app.S.kaizenData.tag, app.S.kaizenWindow], ['p1-7d', '7d'], 'a late Kaizen reply for p2 is ignored');

  // A late sync reply for p1 after switching away: no toast, no refresh of the wrong project.
  const syncBtn = ui.sandbox.document.createElement('button');
  const syncing = app.doSync(syncBtn);
  await app.selectProject('p2');
  const toastBefore = ui.toastEl.textContent;
  const callsBefore = fx.calls.length;
  p1Sync.resolve(jsonRes(200, { ok: true, exitCode: 0, output: 'SYNC   main at abc' }));
  await syncing;
  assert.equal(ui.toastEl.textContent, toastBefore);
  assert.equal(fx.calls.length, callsBefore, 'no follow-up requests for the old project');
  assert.equal(app.S.state.project.id, 'p2');

  // Same project, two Kaizen windows racing: only the newest request wins.
  const slowWindow = defer();
  routes['GET /api/projects/p2/kaizen?window=30d'] = slowWindow.promise;
  const older = app.loadKaizen('30d');
  await app.loadKaizen('all');
  assert.deepEqual([app.S.kaizenData.tag, app.S.kaizenWindow], ['p2-all', 'all']);
  slowWindow.resolve(jsonRes(200, { ok: true, kaizen: { tag: 'p2-30d-late', window: '30d' } }));
  await older;
  assert.deepEqual([app.S.kaizenData.tag, app.S.kaizenWindow], ['p2-all', 'all'], 'the slower, older window request is dropped');

  // The registry reload path uses the same switch: when the active project disappears, everything resets too.
  app.S.launch.singleBranch = 'feat/typed-on-p2';
  app.S.launch.singleBranchEdited = true;
  app.S.boardView = 'history';
  list = stubProjects('p1'); // p2 was unregistered from the CLI
  await app.refresh();
  assert.equal(app.S.activeId, 'p1');
  assert.deepEqual([app.S.launch.singleBranch, app.S.launch.singleBranchEdited, app.S.boardView, app.S.kaizenWindow], ['feat/p1-brief', false, 'active', '7d']);
  assert.equal(app.S.state.project.id, 'p1');
  assert.equal(app.setActiveProject('p1'), false, 'same project: nothing is reset');
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): cycle saves are serialized per project, carry the confirmed version, coalesce rapid edits, and honor 409 / unreadable', async () => {
  const puts = [];
  const pending = [];
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1', 'p2')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1')),
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2', { cyclesVersion: 'p2-v1' })),
    'PUT /api/projects/p1/cycles': () => { const d = defer(); pending.push(d); return d.promise; },
  });
  const ui = await bootUi(async (url, opts = {}) => {
    if (opts.method === 'PUT') puts.push(JSON.parse(opts.body));
    return fx.impl(url, opts);
  }, { storage: { 'p000-project': 'p1' } });
  const { app } = ui;
  app.goTab('cycles');
  const addItem = (title) => app.mutate((c) => { week0(c).items.push({ id: title, title, done: false }); });
  const titles = (c) => Array.from(week0(c).items, (i) => i.title);

  // Three rapid edits: ONE request in flight; when it lands, only the newest edit is sent, with the new version.
  addItem('A');
  addItem('B');
  addItem('C');
  await ui.settle();
  assert.equal(puts.length, 1, 'edits made while a save is in flight wait for it');
  assert.equal(puts[0].expectedVersion, 'v1');
  assert.deepEqual(titles(puts[0]), ['One', 'A']);
  assert.deepEqual(titles(app.S.state.cycles), ['One', 'A', 'B', 'C'], 'the screen shows every edit immediately');
  pending[0].resolve(jsonRes(200, { ok: true, cycles: puts[0], cyclesVersion: 'v2', cyclesStatus: 'ok' }));
  await ui.settle();
  assert.equal(puts.length, 2, 'the intermediate edit was coalesced away');
  assert.equal(puts[1].expectedVersion, 'v2', 'always the latest confirmed version — never the stale one');
  assert.deepEqual(titles(puts[1]), ['One', 'A', 'B', 'C']);
  assert.deepEqual(titles(app.S.state.cycles), ['One', 'A', 'B', 'C'], 'an older reply never rolls the screen back');
  pending[1].resolve(jsonRes(200, { ok: true, cycles: puts[1], cyclesVersion: 'v3', cyclesStatus: 'ok' }));
  await ui.settle();
  assert.equal(app.S.state.cyclesVersion, 'v3');

  // Another tab saved in between: 409 → adopt the server copy + version, tell the user, send nothing else.
  addItem('D');
  await ui.settle();
  assert.equal(puts[2].expectedVersion, 'v3');
  const theirs = { cycleTitle: 'Theirs', northStar: 'N', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'z', title: 'From other tab', done: true }] }] };
  pending[2].resolve(jsonRes(409, { error: 'Cycles were updated in another tab — reloaded the latest version', cycles: theirs, cyclesVersion: 'v9', cyclesStatus: 'ok' }));
  await ui.settle();
  assert.deepEqual(titles(app.S.state.cycles), ['From other tab']);
  assert.equal(app.S.state.cyclesVersion, 'v9');
  assert.match(ui.toastEl.textContent, /Cycle changed in another tab/);
  assert.match(ui.canvas.textContent, /From other tab/);
  assert.equal(puts.length, 3);
  // While the 409 conflict is unresolved, further mutations are blocked so a 2nd conflict can never destroy the 1st edit.
  addItem('BlockedWhileConflicted');
  await ui.settle();
  assert.equal(puts.length, 3, 'further mutations are held until the user chooses Retry or Discard');
  // After resolving via Discard local draft, the next save builds on the adopted version.
  ui.canvas.find((n) => n.tagName === 'BUTTON' && n.textContent === 'Discard local draft').click();
  await ui.settle();
  addItem('E');
  await ui.settle();
  assert.equal(puts[3].expectedVersion, 'v9', 'the next save builds on the adopted version');

  // A conflict reply that arrives after switching projects must not touch the new project's cycles.
  await app.selectProject('p2');
  const p2Cycles = JSON.stringify(app.S.state.cycles);
  pending[3].resolve(jsonRes(409, { error: 'conflict', cycles: theirs, cyclesVersion: 'v10', cyclesStatus: 'ok' }));
  await ui.settle();
  assert.equal(JSON.stringify(app.S.state.cycles), p2Cycles);
  assert.equal(app.S.state.cyclesVersion, 'p2-v1');
  assert.equal(app.S.state.project.id, 'p2');

  // Unreadable file on disk: a clear warning, editing locked, and zero save requests.
  app.S.state.cyclesStatus = 'unreadable';
  app.S.state.cyclesError = 'Existing .handoff/cycles.json could not be loaded safely — inspect or fix it before saving';
  app.renderCanvas();
  const before = puts.length;
  addItem('Nope');
  await ui.settle();
  assert.equal(puts.length, before, 'no save is even attempted');
  const warn = ui.canvas.find((n) => n.classList.contains('note') && n.classList.contains('warn'));
  assert.match(warn.textContent, /could not be read safely, so editing is paused/);
  assert.match(warn.textContent, /inspect or fix it before saving/);
  assert.equal(ui.canvas.find((n) => n.tagName === 'FIELDSET').disabled, true, 'every cycle control is disabled');
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): a refresh during an outstanding cycle save never rolls the screen back, so the next edit cannot erase the one being saved', async () => {
  const puts = [];
  const pending = [];
  const stateReplies = [];
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1', 'p2')),
    'GET /api/projects/p1/state': () => { const d = defer(); stateReplies.push(d); return d.promise; },
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2')),
    'PUT /api/projects/p1/cycles': () => { const d = defer(); pending.push(d); return d.promise; },
  });
  const boot = bootUi(async (url, opts = {}) => {
    if (opts.method === 'PUT') puts.push(JSON.parse(opts.body));
    return fx.impl(url, opts);
  }, { storage: { 'p000-project': 'p1' } });
  for (let i = 0; i < 30 && !stateReplies.length; i++) await new Promise((r) => setImmediate(r));
  stateReplies[0].resolve(jsonRes(200, stubState('p1')));
  const ui = await boot;
  const { app } = ui;
  const addItem = (title) => app.mutate((c) => { week0(c).items.push({ id: title, title, done: false }); });
  const titles = (c) => Array.from(week0(c).items, (i) => i.title);
  const ok = (i, version) => pending[i].resolve(jsonRes(200, { ok: true, cycles: puts[i], cyclesVersion: version, cyclesStatus: 'ok' }));

  // The Reviewer's case: edit-1 is in flight, a Refresh answers with the OLD server copy, then the user makes edit-2.
  addItem('edit-1');
  await ui.settle();
  assert.deepEqual([puts.length, puts[0].expectedVersion, titles(puts[0]).join()], [1, 'v1', 'One,edit-1']);
  const refreshing = app.refresh();
  await ui.settle();
  stateReplies[1].resolve(jsonRes(200, stubState('p1'))); // computed before the save landed: [One] at v1
  await refreshing;
  assert.deepEqual(titles(app.S.state.cycles), ['One', 'edit-1'], 'the reload did not roll the unsaved edit off the screen');
  addItem('edit-2');
  ok(0, 'v2');
  await ui.settle();
  assert.equal(puts.length, 2);
  assert.equal(puts[1].expectedVersion, 'v2');
  assert.deepEqual(titles(puts[1]), ['One', 'edit-1', 'edit-2'], 'edit-1 survives: the second save was built on top of it');
  ok(1, 'v3');
  await ui.settle();
  assert.deepEqual([titles(app.S.state.cycles).join(), app.S.state.cyclesVersion], ['One,edit-1,edit-2', 'v3']);

  // Other order: the save lands first, THEN the stale reload (requested while it was in flight) arrives.
  addItem('edit-3');
  await ui.settle();
  const reload2 = app.loadState();
  await ui.settle();
  ok(2, 'v4');
  await ui.settle();
  stateReplies[2].resolve(jsonRes(200, stubState('p1', { cyclesVersion: 'v3' }))); // stale: [One] at v3
  await reload2;
  assert.deepEqual([titles(app.S.state.cycles).join(), app.S.state.cyclesVersion], ['One,edit-1,edit-2,edit-3', 'v4'], 'a reload that overlapped a finished save cannot roll it back');
  addItem('edit-4');
  await ui.settle();
  assert.deepEqual([puts[3].expectedVersion, titles(puts[3]).join()], ['v4', 'One,edit-1,edit-2,edit-3,edit-4']);

  // Switching away and back while a save is in flight keeps the pending edit too.
  await app.selectProject('p2');
  const back = app.selectProject('p1');
  await ui.settle();
  stateReplies[3].resolve(jsonRes(200, stubState('p1', { cyclesVersion: 'v4' })));
  await back;
  assert.deepEqual(titles(app.S.state.cycles), ['One', 'edit-1', 'edit-2', 'edit-3', 'edit-4']);
  ok(3, 'v5');
  await ui.settle();
  assert.equal(app.S.state.cyclesVersion, 'v5');

  // With NO save overlapping, a reload is authoritative again (this is how another tab's changes arrive).
  const reload3 = app.loadState();
  await ui.settle();
  const theirs = () => { // a fresh object per reply: the app mutates the state it is given
    const s = stubState('p1', { cyclesVersion: 'v9' });
    week0(s.cycles).items = [{ id: 'z', title: 'From other tab', done: false }];
    return s;
  };
  stateReplies[4].resolve(jsonRes(200, theirs()));
  await reload3;
  assert.deepEqual([titles(app.S.state.cycles).join(), app.S.state.cyclesVersion], ['From other tab', 'v9']);

  // A save that fails outright releases ownership: the server copy is re-read instead of keeping the failed edit.
  addItem('doomed');
  await ui.settle();
  pending[4].resolve(jsonRes(500, { error: 'disk full' }));
  await ui.settle();
  assert.equal(stateReplies.length, 6, 'the failed save triggered one re-read');
  stateReplies[5].resolve(jsonRes(200, theirs()));
  await ui.settle();
  assert.deepEqual(titles(app.S.state.cycles), ['From other tab']);
  assert.match(ui.toastEl.textContent, /Could not save cycle/);
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): when the active project disappears, its canvas and controls are cleared at once — no button can act on another project', async () => {
  const p1State = defer();
  let list = stubProjects('a', 'b');
  const fx = stubFetch({
    'GET /api/projects': () => jsonRes(200, list),
    'GET /api/projects/a/state': jsonRes(200, stubState('a')),
    'GET /api/projects/b/state': () => p1State.promise,
    'POST /api/projects/a/plan-review': jsonRes(202, { ok: true, job: null }),
    'POST /api/projects/b/plan-review': jsonRes(202, { ok: true, job: null }),
  });
  // Developer View: the Launch Engine (Check Plan First) is a Developer View panel.
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'a' }, dev: true });
  const { app, canvas } = ui;
  const buttons = (el) => el.findAll((n) => n.tagName === 'BUTTON' || n.tagName === 'A');
  assert.equal(ui.$('ptitle').textContent, 'Project a');
  const staleBtn = canvas.byText('button', 'Check Plan First');
  assert.ok(staleBtn && buttons(ui.$('insp')).length >= 1);

  // Project A is unregistered from the CLI; the refresh switches to B, whose state is still loading.
  list = stubProjects('b');
  const refreshing = app.refresh();
  await ui.settle();
  assert.equal(app.S.activeId, 'b');
  assert.equal(app.S.state, null);
  assert.notEqual(ui.$('ptitle').textContent, 'Project a', 'the old project name is gone');
  assert.equal(canvas.byText('button', 'Check Plan First') ?? null, null, 'no launch controls from project A remain');
  assert.deepEqual([buttons(canvas).length, buttons(ui.$('insp')).length], [0, 0], 'canvas + inspector hold no controls while B loads');
  assert.match(canvas.textContent, /Loading…/);
  assert.equal(fx.calls.filter((c) => /plan-review/.test(c.key)).length, 0);

  p1State.resolve(jsonRes(200, stubState('b')));
  await refreshing;
  assert.equal(ui.$('ptitle').textContent, 'Project b');
  canvas.byText('button', 'Check Plan First').click();
  await ui.settle();
  assert.deepEqual(fx.calls.filter((c) => /plan-review/.test(c.key)).map((c) => c.key), ['POST /api/projects/b/plan-review'], 'the visible button belongs to the project named on screen');
  assert.deepEqual(ui.errors, []);
});

const kaizenStub = (window, runs) => ({
  target: '/p', window, total_runs: 40, window_runs: runs,
  funnel: { approved: runs, approved_try1: runs, stopped_before_review: 0, caught_by_reviewer: 0 },
  planner: { total_reviews: 0, approved: 0, revised: 0, traps_caught: 0, errors: 0 },
  pairings: [], drift_alerts: [], repeated_patterns: [],
  prune_check: { layer1_lines: 120, layer1_limit: 200, custom_rule_blocks: 0, stale_custom_files: [], stale_days: 30, unverified_custom_files: [], warnings: [] },
  milestone_audit: null,
});

test('studio UI (real script): Kaizen figures always belong to the selected window — a failed window shows no figures, and Refresh re-requests it', async () => {
  let thirty = () => jsonRes(500, { error: 'git timed out' });
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { kaizen: kaizenStub('7d', 7) })),
    'GET /api/projects/p1/kaizen?window=30d': () => thirty(),
    'GET /api/projects/p1/kaizen?window=all': jsonRes(200, { ok: true, kaizen: kaizenStub('7d', 7) }), // wrong window in the reply
  });
  const ui = await bootUi(fx.impl);
  const { app, canvas } = ui;
  app.goTab('kaizen');
  const metrics = () => canvas.findAll((n) => n.classList.contains('metric'));
  const loadedWindow = () => canvas.find((n) => n.getAttribute?.('data-kaizen-window'))?.getAttribute('data-kaizen-window') ?? null;
  const pressed = () => canvas.findAll((n) => n.tagName === 'BUTTON' && n.getAttribute('aria-pressed') === 'true').map((n) => n.textContent).join();
  assert.deepEqual([metrics().length, loadedWindow(), pressed()], [3, '7d', 'Last 7 days']);
  assert.match(canvas.textContent, /CLI Runs Logged\s*7/);

  // The 30-day request fails: the 30-day pill stays selected, and NO 7-day figures remain under it.
  await app.loadKaizen('30d');
  assert.equal(pressed(), 'Last 30 days');
  assert.deepEqual([metrics().length, loadedWindow()], [0, null], 'no figures and no placeholder cards');
  assert.match(canvas.textContent, /last 30 days report could not be loaded, so no figures are shown/);
  assert.doesNotMatch(canvas.textContent, /CLI Runs Logged/);
  assert.match(ui.toastEl.textContent, /Could not load Kaizen/);

  // Refresh: the state reply carries only the 7-day report — it must not be shown as 30 days; 30 days is re-requested.
  const before = fx.calls.filter((c) => c.key.endsWith('kaizen?window=30d')).length;
  await app.refresh();
  await ui.settle();
  assert.equal(fx.calls.filter((c) => c.key.endsWith('kaizen?window=30d')).length, before + 1, 'the selected window was re-requested');
  assert.deepEqual([pressed(), metrics().length, loadedWindow()], ['Last 30 days', 0, null]);
  thirty = () => jsonRes(200, { ok: true, kaizen: kaizenStub('30d', 30) });
  await app.refresh();
  await ui.settle();
  assert.deepEqual([pressed(), metrics().length, loadedWindow()], ['Last 30 days', 3, '30d']);
  assert.match(canvas.textContent, /CLI Runs Logged\s*30/);

  // While a window is loading its predecessor's figures are hidden; a reply for the wrong window is refused.
  const loading = app.loadKaizen('all');
  assert.deepEqual([pressed(), metrics().length], ['All time', 0]);
  assert.match(canvas.textContent, /Loading the all time report/);
  await loading;
  assert.deepEqual([metrics().length, loadedWindow()], [0, null], 'a 7-day report is never shown under "All time"');
  assert.match(canvas.textContent, /all time report could not be loaded/);
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): the Founder digest honours queue failures — an unfiled PASS, skipped tasks, and a failed combined PR are never "Nothing needs you"', async () => {
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) });
  const ui = await bootUi(fx.impl);
  const { app } = ui;
  const digest = (counts, rows, extra = []) => ['# Morning Coffee Digest — project000 queue', '', '- **Queue ID:** `q1`', ...extra, `- **Counts:** ${counts}`, '',
    '| BRIEF | BRANCH | VERDICT | ROUNDS | PR / DETAIL |', '|---|---|---|---|---|', ...rows, ''].join('\n');
  const text = (lastDigest, q = {}) => boxOf(ui, [app.digestPanel({ pending: [], doneCount: 0, failedCount: 0, lastDigest, ...q })]).textContent;

  // The Reviewer's case: a reviewed PASS whose brief could not be archived stays pending and fails the queue.
  const unfiled = digest('PASS 0 · FAIL/NEEDS_HUMAN 1 · SKIPPED 0', ['| 01-a.md | feat/a | PASS | 1/2 | local PASS (uncommitted on branch) · brief not moved: EACCES: permission denied |']);
  const c = app.digestCounts(unfiled);
  assert.deepEqual([c.passed, c.unfiled, c.failed, c.skipped, c.attention], [0, 1, 0, 0, 1]);
  const t = text(unfiled, { pending: [{ file: '01-a.md', title: 'A' }] });
  assert.doesNotMatch(t, /Nothing needs you right now|Nothing went wrong/);
  assert.match(t, /0 passed review, 1 passed review but could not be filed as finished/);
  assert.match(t, /still in the queue, so the next queue run would do it again/);
  assert.doesNotMatch(t, /EACCES/, 'still no raw text in Founder View');
  // Once that brief is no longer waiting (Waiting: 0), the historical row never claims it is still queued.
  const gone = text(unfiled, { pending: [] });
  assert.match(gone, /1 passed review but could not be filed as finished/);
  assert.doesNotMatch(gone, /still in the queue|would do it again/);
  assert.doesNotMatch(text(unfiled, { pending: [{ file: '09-other.md', title: 'Other' }] }), /still in the queue/, 'only the SAME brief counts');

  // Skipped tasks, a failed combined PR, and parked work all need attention.
  const skipped = digest('PASS 1 · FAIL/NEEDS_HUMAN 0 · SKIPPED 1', ['| 01-a.md | feat/a | PASS | 1/2 | local PASS |', '| 02-b.md | feat/b | SKIPPED | - | SKIPPED: previous PASS left uncommitted local changes |']);
  assert.match(text(skipped), /1 was skipped/);
  assert.doesNotMatch(text(skipped), /Nothing needs you/);
  const prFailed = digest('PASS 2 · FAIL/NEEDS_HUMAN 0 · SKIPPED 0', ['| 01-a.md | m | PASS | 1/2 | commit abc |', '| 02-b.md | m | PASS | 1/2 | commit def |'], ['- **Combined PR:** FAILED — gh pr create failed']);
  assert.match(text(prFailed), /combined pull request could not be opened/);
  assert.doesNotMatch(text(prFailed), /Nothing needs you/);
  const parked = digest('PASS 0 · FAIL/NEEDS_HUMAN 1 · SKIPPED 0', ['| 01-a.md | feat/a | NEEDS_HUMAN (parked) | 2/2 | reviewer FAIL: RAW \\| piped · stash:abc |']);
  assert.match(text(parked), /1 needs your eye/);
  // The digest's own Counts line is the floor: a failure the table does not show is still counted.
  assert.equal(app.digestCounts(digest('PASS 1 · FAIL/NEEDS_HUMAN 2 · SKIPPED 0', ['| 01-a.md | feat/a | PASS | 1/2 | https://x.test/pr/1 |'])).failed, 2);
  // An unreadable digest never reads as "all clear"; a set-aside brief on disk always needs a look.
  assert.match(text('garbage with no table'), /summary could not be read here/);
  assert.doesNotMatch(text('garbage with no table'), /Nothing needs you/);
  const clean = digest('PASS 2 · FAIL/NEEDS_HUMAN 0 · SKIPPED 0', ['| 01-a.md | feat/a | PASS | 1/2 | https://x.test/pr/1 |', '| 02-b.md | feat/b | PASS | 1/2 | https://x.test/pr/2 |']);
  assert.doesNotMatch(text(clean, { failedCount: 1 }), /Nothing needs you/);
  assert.match(text(clean), /Last queue run handled 2 tasks: 2 passed review\./);
  assert.match(text(clean), /Nothing went wrong in that run\./, 'only a fully clean queue run is calm');
  // Past tense only: the Last Queue Run section never talks about what is waiting NOW (Queue Now owns that), so a
  // historical skipped count can never contradict "Waiting: 0".
  assert.match(text(clean), /2 passed · 0 needed review · 0 skipped at the time/);
  assert.doesNotMatch(text(clean, { pending: [{ file: '03-c.md', title: 'C' }] }), /still waiting|Waiting/);
  assert.match(text(skipped), /1 passed · 0 needed review · 1 skipped at the time/);
  assert.doesNotMatch(text(skipped), /still waiting/, 'nothing is waiting now, so a skipped count from the last run is not "waiting"');
  const stamped = digest('PASS 2 · FAIL/NEEDS_HUMAN 0 · SKIPPED 0', ['| 01-a.md | feat/a | PASS | 1/2 | x |'], []);
  assert.match(text(stamped, { lastDigestMeta: { finishedAt: '2026-12-01T09:30:00.000Z' } }), /^Last queue run · \S/, 'timestamped header');
  assert.equal(boxOf(ui, [app.digestPanel({ pending: [], doneCount: 3, failedCount: 1, lastDigest: clean })]).findAll((n) => n.classList.contains('metric')).length, 0, 'no duplicate metric boxes');
  assert.deepEqual(ui.errors, []);
});

test('studio UI (real script): a failed upgrade says exactly what was changed — verified untouched, stopped partway, or unknown', async () => {
  const update = { updateAvailable: true, repoVersion: '2.2', cliVersion: '2.4.0', pendingReleases: [] };
  const st = stubState('p1', { project: { osUpdate: update } });
  let reply = null;
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, { projects: [st.project] }),
    'GET /api/projects/p1/state': () => jsonRes(200, st),
    'POST /api/projects/p1/upgrade': () => jsonRes(200, reply),
  });
  const ui = await bootUi(fx.impl);
  const { app, canvas } = ui;
  const failed = (changedFiles) => ({ ok: false, dryRun: false, exitCode: 1, result: { status: 'error', error: 'upgrade failed on PROFILE.md: EACCES', files: [], warnings: [], dirty: [] }, output: 'RAW_CLI_ERROR', ...(changedFiles === undefined ? {} : { changedFiles }) });
  const run = async (r) => {
    reply = r;
    await app.doUpgrade(false, ui.sandbox.document.createElement('button'));
    await ui.settle();
    return `${ui.toastEl.textContent} ## ${canvas.visibleText(false)}`;
  };

  const partial = await run(failed(['GEMINI.md', 'CLAUDE.md']));
  assert.match(partial, /Upgrade stopped partway — 2 rule files were already changed/);
  assert.match(partial, /failed after rewriting: GEMINI\.md, CLAUDE\.md/);
  assert.match(partial, /review those files/);
  assert.doesNotMatch(partial, /Nothing was changed|nothing was changed|without changing anything|stopped safely/i);
  assert.doesNotMatch(partial, /RAW_CLI_ERROR/, 'raw CLI text stays behind Developer View');
  assert.equal(app.S.tab, 'setup');
  assert.ok(canvas.find((n) => n.classList.contains('note') && n.classList.contains('err') && n.getAttribute('role') === 'alert'), 'a prominent warning in both views');

  for (const unknown of [failed(null), failed(undefined)]) {
    const text = await run(unknown);
    assert.match(text, /Upgrade failed — check the rule files/);
    assert.match(text, /could not confirm whether any rule file was changed\. Inspect these files before continuing: AGENTS\.md, GEMINI\.md, CLAUDE\.md, PROFILE\.md, \.github\/pull_request_template\.md/);
    assert.doesNotMatch(text, /nothing was changed|stopped safely/i);
  }

  const untouched = await run(failed([]));
  assert.match(untouched, /Upgrade did not run — nothing was changed/);
  assert.match(untouched, /Stopped before changing any file \(checked against the 5 rule files\)/);
  assert.equal(app.upgradeFailure({ ok: false, dryRun: true, changedFiles: [] }).title, 'Preview found something to fix first');
  assert.equal(app.upgradeFailure({ ok: false, dryRun: true, changedFiles: ['AGENTS.md'] }).partial, true, 'even a "preview" that changed a file is reported');
  assert.deepEqual(ui.errors, []);
});

test('studio UI v2.4.0 markup: Kaizen tab, pinned grid tracks (A12-1), upgrade banner, zero external resources', () => {
  const html = renderStudioHtml();
  assert.match(html, /<li><button type="button" class="tab" data-tab="kaizen">Kaizen<\/button><\/li>/);
  assert.match(html, /const TABS = \['board', 'engine', 'cycles', 'queue', 'workbooks', 'kaizen', 'setup', 'guide'\];/);
  assert.match(html, /kaizen: \['M3 3v18h18'/, 'ICONS.kaizen');
  assert.match(html, /h\('h2', \{ text: 'Weekly Kaizen' \}\)/);
  for (const label of ['Last 7 days', 'Last 30 days', 'All time', 'Model Track Record', 'Pre-Build Plan Reviews', 'Drift Alerts', 'Repeated Mistakes (2+×)', 'Rules Checkup', 'Tier 3 Milestone Audit', 'Tony Bui renewal rule']) {
    assert.ok(html.includes(label), label);
  }
  // A12-1: every pane is pinned to an explicit grid track at all three widths, so hiding a sidebar can never
  // auto-place the canvas into a 0px column.
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const [desktop, mid, narrow] = [css.split('@media (max-width: 1100px)')[0], css.split('@media (max-width: 1100px)')[1].split('@media (max-width: 760px)')[0], css.split('@media (max-width: 760px)')[1]];
  assert.match(desktop, /\.rail \{ grid-column: 1;/);
  assert.match(desktop, /\.canvas \{ grid-column: 2;/);
  assert.match(desktop, /\.insp \{ grid-column: 3;/);
  assert.match(mid, /\.rail \{ grid-column: 1; \}/);
  assert.match(mid, /\.canvas \{ grid-column: 2;/);
  assert.match(mid, /\.insp \{ grid-column: 2;/);
  assert.match(narrow, /\.rail, \.canvas, \.insp \{ grid-column: 1; \}/);
  assert.match(narrow, /\[data-rail="closed"\] \.rail\.open, \.rail\.open \{ display: block; \}/);
  assert.match(css, /\.banner \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.controls \{[^}]*flex-wrap: wrap;/);
  assert.ok(html.includes("class: 'banner upd'"));
  assert.ok(html.includes("wr.scope === 'all_time'"));
  assert.ok(html.includes("root.dataset.dev === 'true'"), 'raw toast detail is gated on Developer View');
  assert.ok(html.includes('[hidden] { display: none !important; }'));
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  assert.equal(links.length, 1, 'only the inline SVG favicon <link> is present');
  assert.match(links[0], /^<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,[^"]+">$/);
  // The only url(#…) references are the Mission Studio emblem's own local gradients (ms_*).
  assert.doesNotMatch(decodeURIComponent(links[0]), /url\((?!#ms_)|@import|https?:\/\/(?!www\.w3\.org\/2000\/svg)/, 'favicon has no external URLs');
  assert.doesNotMatch(html.replace(links[0], ''), /url\((?!#ms_)|@import|https?:\/\/(?!www\.w3\.org\/2000\/svg)/, 'no external URLs anywhere in the page');
});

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
test('studio v2.5 (real git): merged / pruned branches leave the Board; a stashed FAIL at base HEAD stays Active; History never says "Needs Your Eye"', async () => {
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

  // Developer View board (Active / History & Archive switcher); the Founder board is covered by the v2.7 tests.
  const ui = await bootUi(fetchVia(call), { dev: true });
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const founder = () => canvas.visibleText(false);
  const metricOf = (label) => canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label))?.textContent;
  assert.ok(canvas.byText('button', 'Active (1)'), founder());
  assert.ok(canvas.byText('button', 'History & Archive (4)'));
  assert.equal(metricOf('Needs Your Eye'), 'Needs Your Eye1', 'only the unresolved stashed failure needs the founder');
  assert.match(founder(), /Stashed failure/);
  assert.doesNotMatch(founder(), /Merged feature|Pruned failure/);

  canvas.byText('button', 'History & Archive (4)').click();
  const cards = cardsIn(canvas);
  assert.equal(cards.length, 4);
  const cardOf = (title) => cards.find((c) => c.textContent.includes(title));
  // The status pill, plus the PR pill (when the card has a PR) and the branch pill — in Founder View too.
  const badges = (c) => c.findAll((n) => n.classList.contains('badge') && !n.classList.contains('dev-only')).map((n) => n.textContent);
  const statusOf = (c) => c.find((n) => n.classList.contains('status')).textContent;
  assert.deepEqual(badges(cardOf('Merged feature')), ['Merged (PR #1)', 'PR #1', 'feat/merged']);
  assert.match(cardOf('Merged feature').textContent, /Merged into main/);
  assert.equal(statusOf(cardOf('Unproven merge')), 'Closed · Merge not verified', 'never "Shipped" / "Merged" without proof');
  assert.match(cardOf('Unproven merge').textContent, /Branch merged into main/);
  assert.ok(cards.every((c) => !c.textContent.includes('Shipped')));
  assert.equal(statusOf(cardOf('Local pass then deleted')), 'Branch no longer local', 'a PASS with no PR link is never called shipped');
  assert.doesNotMatch(cardOf('Local pass then deleted').textContent, /Merged into/, 'absence alone never claims a merge');
  // A failure whose branch is gone is server-proven resolved (board.resolved): a calm green pill, never a failure badge.
  assert.equal(statusOf(cardOf('Pruned failure')), '✓ Resolved');
  assert.ok(cardOf('Pruned failure').find((n) => n.classList.contains('status')).classList.contains('ok'));
  assert.equal(cards.reduce((n, c) => n + c.findAll((x) => x.classList.contains('badge') && x.classList.contains('warn')).length, 0), 0, 'zero warn badges in History');
  assert.equal(cards.filter((c) => c.classList.contains('warn')).length, 0, 'zero warn cards in History');
  assert.ok(cards.every((c) => !c.textContent.includes('Needs Your Eye')));
  assert.doesNotMatch(founder(), /RAW_/);

  // Clean main: once the stashed branch is resolved (deleted), the Board is genuinely clear.
  g(['tag', '-d', 'feat/stashed']);
  g(['branch', '-q', '-D', 'feat/stashed']);
  await app.loadState();
  canvas.byText('button', 'Active (0)').click();
  assert.equal(metricOf('Needs Your Eye'), 'Needs Your Eye0');
  assert.match(founder(), /Board is clear/);

  // Fail open: when Git cannot list branches, nothing is silently archived.
  assert.equal(app.splitRuns(app.S.state.runs, new Set(), { localBranches: null, mergedBranches: null, atBaseBranches: null, baseBranch: null, branch: null }).activeRuns.length, 5);
  assert.equal(app.splitRuns(app.S.state.runs, new Set(), { localBranches: [], branch: 'main', baseBranch: 'main' }).activeRuns.length, 5);
  // The checked-out feature branch is never closed, even when a stale list does not include it.
  assert.equal(app.splitRuns(app.S.state.runs, new Set(), { localBranches: ['main'], branch: 'feat/pruned', baseBranch: 'main' }).activeRuns.map((r) => r.branch).join(), 'feat/pruned');
  // Unknown at-base comparison (base tip unreadable): a merged-listed branch is never closed as "merged".
  const noTip = { localBranches: ['main', 'feat/stashed'], mergedBranches: ['feat/stashed'], atBaseBranches: null, baseBranch: 'main', branch: 'main' };
  const stashedRun = app.S.state.runs.find((r) => r.branch === 'feat/stashed');
  assert.ok(app.splitRuns([stashedRun], new Set(), noTip).activeRuns.length === 1, 'stays Active when the comparison is unavailable');
  assert.deepEqual(ui.errors, []);
});

test('studio v2.5 (real git): a closed prior brief shows "Merged / Archived"; a fresh unrun brief keeps its real REVISE blockers; an edited brief says "Brief changed"', async () => {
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

  const ui = await bootUi(fetchVia(call), { dev: true }); // the plan box lives in the Developer View Launch Engine
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const planText = () => canvas.find((n) => n.id === 'planbox').visibleText(false);
  assert.match(planText(), /Merged \/ Archived/);
  assert.doesNotMatch(planText(), /Revise requested|to fix/, 'stale revision blockers of a closed brief are hidden');
  const crewText = (dev) => ui.$('insp').visibleText(dev);
  assert.match(crewText(false), /Claude Code · Claude Fable 5\.2 · brief/);
  assert.match(crewText(false), /Codex · review-model-y · env \(Single-Pass Review · Max 2 Attempts\)/);
  assert.match(crewText(false), /Antigravity Gemini · Gemini 4 Neon \(High\)/);
  assert.match(crewText(true), /fable \(brief\) \/ review-model-y \(env\)/);

  // A fresh, never-run brief (its branch does not exist yet) is NEVER treated as closed: its real blockers stay visible.
  fs.writeFileSync(briefFile, '---\nbranch: feat/fresh-idea\nmodel_build: auto\n---\n# Fresh Brief\nDo it.\n');
  writeCard('feat/fresh-idea', sha(briefFile));
  await app.loadState();
  assert.equal(app.S.state.project.briefClosedReason, null);
  assert.match(planText(), /Revise requested/);
  assert.match(planText(), /2 to fix/);
  assert.match(crewText(false), /Claude Code · Claude \(auto\)/);
  assert.doesNotMatch(crewText(false), /Claude Code · Codex/, 'a Builder `auto` is never labelled Codex');

  // Edited after its review: the old verdict (even REVISE) no longer applies → "Brief changed".
  fs.appendFileSync(briefFile, '\nOne more line.\n');
  await app.loadState();
  assert.match(planText(), /Brief changed/);
  assert.doesNotMatch(planText(), /Revise requested/);
  assert.equal(g(['status', '--porcelain']), '', 'nothing above dirtied Git');
  assert.deepEqual(ui.errors, []);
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
  const ui = await bootUi(fetchVia(call), { dev: true });
  await until(() => ui.app.S.state, 'state');
  assert.ok(ui.canvas.byText('button', 'Active (1)'), 'the checked-out branch stays Active even though it is merged');
  assert.deepEqual(ui.errors, []);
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
  const ui = await bootUi(fetchVia(call), { dev: true });
  await until(() => ui.app.S.state, 'state');
  assert.ok(ui.canvas.byText('button', 'Active (1)'), ui.canvas.visibleText(false));
  assert.match(ui.canvas.visibleText(false), /Stashed failure/);
  assert.equal(g(['status', '--porcelain']), '');
  assert.deepEqual(ui.errors, []);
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

test('studio v2.5 UI: Developer View model overrides are shown in 3-LLM CREW as the launch override — and exactly those models are launched', async () => {
  const crew = { builderSlug: 'opus', builderLabel: 'Claude Opus 5.5', builderSource: 'default', reviewerSlug: 'gpt-6.3-astra', reviewerLabel: 'GPT-6.3 Astra (High)', reviewerSource: 'default' };
  const st = stubState('p1', { crew });
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1')),
    'GET /api/projects/p1/state': jsonRes(200, st),
    'GET /api/projects/p1/job': jsonRes(200, { job: null }),
    'POST /api/projects/p1/launch': jsonRes(202, { ok: true, job: null }),
  });
  const ui = await bootUi(fx.impl, { dev: true });
  const { app, canvas } = ui;
  const crewText = (dev) => ui.$('insp').visibleText(dev);
  const launches = () => fx.calls.filter((c) => c.key === 'POST /api/projects/p1/launch').map((c) => c.body);
  const typeInto = (label, v) => { const el = canvas.find((n) => n.getAttribute('aria-label') === label); el.value = v; el.dispatch('input'); };

  // No override: the server-resolved crew, and the launch sends no model flags (so the run resolves the same models).
  assert.match(crewText(false), /Claude Code · Claude Opus 5\.5(?! · launch override)/);
  assert.match(crewText(true), /opus \(default\) \/ gpt-6\.3-astra \(default\)/);
  await app.doLaunch();
  assert.equal(launches().at(-1).modelBuild, undefined);
  assert.equal(launches().at(-1).modelReview, undefined);

  // Overrides typed in Developer View win at launch (flag > brief > env > default) — the crew says so before launch.
  typeInto('Build model override', 'sonnet');
  typeInto('Review model override', 'gpt-6.2-astra');
  assert.match(crewText(false), /Claude Code · Claude Sonnet · launch override/);
  assert.match(crewText(false), /Codex · GPT-6\.2 Astra · launch override \(Single-Pass Review · Max 2 Attempts\)/);
  assert.match(crewText(true), /sonnet \(launch override\) \/ gpt-6\.2-astra \(launch override\)/);
  app.S.job = null;
  await app.doLaunch();
  assert.equal(launches().at(-1).modelBuild, 'sonnet', 'the launched Builder is the one displayed');
  assert.equal(launches().at(-1).modelReview, 'gpt-6.2-astra', 'the launched Reviewer is the one displayed');

  // `auto` override: Builder stays a Claude label (never Codex).
  typeInto('Build model override', 'auto');
  assert.match(crewText(false), /Claude Code · Claude \(auto\) · launch override/);
  assert.doesNotMatch(crewText(false), /Claude Code · Codex/);
  // Clearing the override returns to the server-resolved crew.
  typeInto('Build model override', '');
  typeInto('Review model override', '');
  assert.match(crewText(true), /opus \(default\) \/ gpt-6\.3-astra \(default\)/);
  assert.deepEqual(ui.errors, []);
});

test('studio v2.5 UI: Coffee Brief clamp + toggle, backtick-free Cycles copy with a North Star textarea, and default cycle trimming', async () => {
  const long = 'Studio ships the `[S0]`/`[S1]` lanes with **bold** claims. ' + 'Every sentence here keeps going for a while. '.repeat(6);
  const st = stubState('p1', {
    coffeeBrief: long,
    cycles: { cycleTitle: 'Cycle `v2.5`', northStar: 'Win the **morning** with `zero` noise', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'i1', title: 'Ship `lib/studio.mjs` **polish**', done: false }] }] },
  });
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, st) });
  const ui = await bootUi(fx.impl);
  const { app, canvas } = ui;
  const insp = ui.$('insp');
  const para = () => insp.find((n) => n.classList.contains('cbrief'));
  assert.ok(para().classList.contains('clamped'), 'a long brief starts clamped to 3 lines');
  assert.doesNotMatch(para().textContent, /`|\*\*/);
  insp.byText('button', 'Show more').click();
  assert.equal(app.S.briefExpanded, true);
  assert.ok(!para().classList.contains('clamped'));
  insp.byText('button', 'Show less').click();
  assert.ok(para().classList.contains('clamped'));

  app.goTab('cycles');
  const text = canvas.visibleText(false);
  assert.doesNotMatch(text, /`|\*\*/, 'no raw Markdown ticks or bold markers');
  assert.match(text, /Cycle v2\.5/);
  assert.match(text, /Ship lib\/studio\.mjs polish/);
  const ns = canvas.find((n) => n.getAttribute('aria-label') === 'North Star');
  assert.equal(ns.tagName, 'TEXTAREA');
  assert.equal(ns.getAttribute('rows'), '2');
  assert.equal(ns.getAttribute('maxlength'), '300');
  assert.equal(ns.value, 'Win the morning with zero noise');
  assert.deepEqual(ui.errors, []);

  // Short briefs never get a toggle.
  const short = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) }).impl);
  assert.equal(short.$('insp').byText('button', 'Show more') ?? null, null);
  assert.ok(!short.$('insp').find((n) => n.classList.contains('cbrief')).classList.contains('clamped'));

  // Server default cycle: the North Star is clipped at a word / sentence boundary, never mid-token, ≤ 300 chars.
  const { clipAtBoundary } = await import('../lib/studio.mjs');
  const clipped = clipAtBoundary('Ship `[S0]`/`[S1]` lanes ' + 'alpha '.repeat(80), 300);
  assert.ok(clipped.length <= 300);
  assert.doesNotMatch(clipped, /`|\*\*/);
  assert.match(clipped, /alpha…$/);
  assert.equal(clipAtBoundary('One. Two three four five six seven eight nine.' + ' ten'.repeat(5), 48), 'One. Two three four five six seven eight nine.');
  // Punctuation exactly at the cut is a sentence end ONLY when whitespace follows: `file.mjs` never becomes `file.`.
  const pre = 'Word '.repeat(59); // 295 chars
  const dotted = clipAtBoundary(pre + 'file.mjs goes on and on', 300);
  assert.ok(!dotted.endsWith('file.'), dotted);
  assert.ok(dotted.endsWith('Word…'), dotted);
  assert.ok(dotted.length <= 300);
  assert.equal(clipAtBoundary(pre + 'done. More words follow here', 300), pre + 'done.', 'a genuine sentence end at the cut is kept');
  // One giant token: no genuine boundary → '' (never a cut through the token); the default cycle falls back.
  assert.equal(clipAtBoundary('x'.repeat(400), 300), '');
  assert.equal(clipAtBoundary('`' + 'a/b.c'.repeat(80) + '`', 300), '');
  // Every clipped result is a whole-word prefix of the plain text.
  for (const src of [pre + 'file.mjs goes on', 'Ship `[S0]`/`[S1]` lanes ' + 'alpha '.repeat(80), 'aa bb.cc '.repeat(60)]) {
    const out = clipAtBoundary(src, 300).replace(/…$/, '');
    const plainSrc = src.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
    assert.ok(plainSrc.startsWith(out) && /\s/.test(plainSrc[out.length] ?? ' '), `"${out.slice(-20)}" ends on a whole word`);
  }
  const base = tmp();
  const { repo } = makeProject(base, studioEnv(base));
  fs.writeFileSync(path.join(repo, 'STATUS.md'), `# Alpha\n\n## 2-Sentence Coffee Brief\n${'Lanes `[S0]`/`[S1]` keep **going** forward. '.repeat(12)}\n`);
  const { cycles: doc } = readCyclesWithVersion(repo);
  const cycles = doc.cycles[0];
  assert.ok(cycles.northStar.length <= 300);
  assert.doesNotMatch(cycles.northStar, /`|\*\*/);
  assert.match(cycles.northStar, /forward\.$/);
});

test('studio v2.5 UI: Kaizen repeated mistakes expand to their runs (raw cause Developer View only), legacy pairings dimmed, honest HEAD audit text', async () => {
  const kz = {
    ...kaizenStub('7d', 4),
    pairings: [
      { model: 'opus → gpt-6.3-astra', runs: 3, pass: 2, round1_rate: 67, hard_stops: 1, median_duration_ms: 60000 },
      { model: '(not recorded) → (not recorded)', runs: 9, pass: 4, round1_rate: 40, hard_stops: 5, median_duration_ms: null },
    ],
    repeated_patterns: [{ key: 'reviewer_fail:missing guard', label: 'Reviewer FAIL: RAW_LABEL missing guard', count: 2, suggestion: 's', runs: [
      { timestamp: '2026-12-09T10:00:00.000Z', branch: 'feat/r2', title: 'T2', verdict: 'NEEDS_HUMAN', summary: 'reviewer FAIL: RAW_SUMMARY_TWO' },
      { timestamp: '2026-12-08T10:00:00.000Z', branch: 'feat/r1', title: 'T1', verdict: 'NEEDS_HUMAN', summary: 'reviewer FAIL: RAW_SUMMARY_ONE' },
    ] }],
    milestone_audit: { commits: 15, threshold: 15, due: true, last_audit: { source: 'commit', sha: 'abc1234', subject: 'docs: Milestone Audit sweep', date: '2026-12-01T00:00:00.000Z' } },
  };
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { kaizen: kz })) });
  const ui = await bootUi(fx.impl);
  const { app, canvas } = ui;
  app.goTab('kaizen');
  const details = canvas.findAll((n) => n.tagName === 'DETAILS' && n.classList.contains('krow-details'));
  assert.equal(details.length, 1);
  const founder = details[0].visibleText(false);
  assert.match(founder, /feat\/r2/);
  assert.match(founder, /feat\/r1/);
  assert.match(founder, /The Reviewer flagged the same kind of problem/);
  assert.doesNotMatch(founder, /RAW_|reviewer FAIL/i, 'Founder View never shows raw failure text, even expanded');
  assert.doesNotMatch(canvas.visibleText(false), /RAW_/);
  const dev = details[0].visibleText(true);
  assert.match(dev, /RAW_SUMMARY_TWO/);
  assert.match(dev, /RAW_SUMMARY_ONE/);
  assert.ok(dev.indexOf('feat/r2') < dev.indexOf('feat/r1'), 'newest first');

  // Recorded pairings come first; legacy "(not recorded)" rows sit in a dimmed group, collapsed by default.
  const legacy = canvas.find((n) => n.tagName === 'DETAILS' && n.classList.contains('legacy-pairings'));
  assert.ok(legacy, 'legacy group exists');
  assert.equal(legacy.getAttribute('open'), null, 'collapsed by default');
  assert.match(legacy.textContent, /Legacy pre-logging runs \(9\)/);
  const all = canvas.textContent;
  assert.ok(all.indexOf('opus → gpt-6.3-astra') < all.indexOf('(not recorded) → (not recorded)'));

  // Tier 3: counts HEAD (never claims "on main"), names the anchor, and states the trigger.
  assert.match(all, /15 \/ 15 commits on HEAD since last dual-vendor sweep \(commit abc1234 "docs: Milestone Audit sweep"/);
  assert.match(all, /triggers every 15 commits/);
  assert.doesNotMatch(all, /on main/);

  // Only legacy rows: shown dimmed without a collapse; no prior sweep logged → an honest "none yet" line.
  app.S.kaizenData = { ...kz, pairings: [kz.pairings[1]], milestone_audit: { commits: 3, threshold: 15, due: false, last_audit: null } };
  app.renderCanvas();
  assert.equal(canvas.find((n) => n.classList.contains('legacy-pairings')) ?? null, null);
  assert.ok(canvas.find((n) => n.classList.contains('legacy-only')));
  assert.match(canvas.textContent, /No prior dual-vendor sweep logged yet — 3 \/ 15 commits on HEAD; triggers every 15 commits on HEAD/);
  assert.deepEqual(ui.errors, []);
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

test('v2.5 UI (real script): multi-cycle manager — title edit, + New Cycle (4 weeks, archives prior), Prev/select/Next, archive + Make Active, reflection, outcome controls, + Add Week capped at 4', async () => {
  const puts = [];
  let saved = v2Doc({ cycleTitle: 'Legacy 3', northStar: 'Carry **this** star', weeks: [
    { id: 'w1', label: 'Week 1', items: [{ id: 'i1', title: 'One', done: false }] }, { id: 'w2', label: 'Week 2', items: [] }, { id: 'w3', label: 'Week 3', items: [] }] });
  let ver = 1;
  const reviews = buildReviews(dailyRuns(NOW_FIXED), NOW_FIXED);
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1', 'p2')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { cycles: structuredClone(saved), cyclesVersion: `v${ver}`, reviews })),
    // p2 shares cycle ids with p1 (c-1, c-2) but its active cycle is c-2: a missing reset would keep showing c-1.
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2', { cycles: {
      schemaVersion: 2, activeCycleId: 'c-2', cycles: [
        { id: 'c-1', cycleTitle: 'P2 old cycle', northStar: 'P2 star', status: 'archived', startedAt: '2026-11-01', endedAt: '2026-11-28', reflection: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] },
        { id: 'c-2', cycleTitle: 'P2 current cycle', northStar: 'P2 star', status: 'active', startedAt: '2026-11-29', endedAt: null, reflection: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] },
      ] } })),
  });
  const ui = await bootUi(async (url, opts = {}) => {
    if (opts.method === 'PUT' && url === '/api/projects/p1/cycles') {
      const body = JSON.parse(opts.body);
      puts.push(body);
      assert.equal(body.expectedVersion, `v${ver}`, 'every save carries the last confirmed version');
      const { expectedVersion, ...doc } = body;
      saved = doc;
      ver++;
      return jsonRes(200, { ok: true, cycles: structuredClone(doc), cyclesVersion: `v${ver}`, cyclesStatus: 'ok' });
    }
    return fx.impl(url, opts);
  }, { storage: { 'p000-project': 'p1' } });
  const { app, canvas } = ui;
  app.goTab('cycles');
  const byLabel = (l) => canvas.find((n) => n.getAttribute('aria-label') === l);
  const btn = (t) => canvas.byText('button', t);
  const last = () => puts.at(-1);
  const weeksShown = () => canvas.findAll((n) => n.classList.contains('week')).length;
  assert.equal(canvas.find((n) => n.tagName === 'H2').textContent, 'Cycles & Weeks');
  assert.equal(weeksShown(), 3);
  assert.equal(byLabel('Cycle title').value, 'Legacy 3');
  assert.equal(byLabel('Previous cycle').disabled, true);
  assert.equal(byLabel('Next cycle').disabled, true);

  // Title edit (an empty title is refused with a toast, nothing saved).
  byLabel('Cycle title').value = '   ';
  byLabel('Cycle title').dispatch('change');
  assert.equal(puts.length, 0);
  assert.match(ui.toastEl.textContent, /A cycle needs a title/);
  byLabel('Cycle title').value = '  Renamed cycle ';
  byLabel('Cycle title').dispatch('change');
  await ui.settle();
  assert.equal(last().cycles[0].cycleTitle, 'Renamed cycle');

  // + Add Week tops a migrated 3-week cycle up to 4 — and then disappears (never a 5th week from the UI).
  btn('+ Add Week').click();
  await ui.settle();
  assert.deepEqual(last().cycles[0].weeks.map((w) => [w.id, w.label]), [['w1', 'Week 1'], ['w2', 'Week 2'], ['w3', 'Week 3'], ['w4', 'Week 4']]);
  assert.equal(weeksShown(), 4);
  assert.equal(btn('+ Add Week') ?? null, null, 'capped at 4 weeks');

  // Outcome controls on the viewed cycle: add, check, roll, pull, delete.
  const input = canvas.find((n) => n.id === 'add-w1');
  input.value = 'Fresh outcome';
  input.parent.dispatch('submit');
  await ui.settle();
  assert.deepEqual(last().cycles[0].weeks[0].items.map((i) => i.title), ['One', 'Fresh outcome']);
  byLabel('Done: Fresh outcome').dispatch('change');
  await ui.settle();
  assert.equal(last().cycles[0].weeks[0].items[1].done, true);
  canvas.findAll((n) => n.tagName === 'BUTTON' && n.getAttribute('title') === 'Roll to Week 2')[1].click();
  await ui.settle();
  assert.deepEqual(last().cycles[0].weeks[1].items.map((i) => i.title), ['Fresh outcome']);
  canvas.find((n) => n.tagName === 'BUTTON' && n.getAttribute('title') === 'Pull forward to Week 1').click();
  await ui.settle();
  assert.deepEqual(last().cycles[0].weeks[0].items.map((i) => i.title), ['One', 'Fresh outcome']);
  byLabel('Delete Fresh outcome').click();
  await ui.settle();
  assert.deepEqual(last().cycles[0].weeks[0].items.map((i) => i.title), ['One']);

  // Reflection note persists on the viewed cycle across a refresh.
  byLabel('Cycle reflection').value = '  Shipped well; tighten briefs next. ';
  byLabel('Cycle reflection').dispatch('change');
  await ui.settle();
  assert.equal(last().cycles[0].reflection, 'Shipped well; tighten briefs next.');
  assert.equal(byLabel('Cycle reflection').getAttribute('maxlength'), '500');
  await app.refresh();
  assert.equal(byLabel('Cycle reflection').value, 'Shipped well; tighten briefs next.');

  // + New Cycle: a fresh 4-week active cycle, the prior one archived today, North Star carried over (plain).
  btn('+ New Cycle').click();
  await ui.settle();
  const today = localToday();
  assert.equal(last().cycles.length, 2);
  assert.deepEqual([last().cycles[0].status, last().cycles[0].endedAt, last().cycles[0].reflection], ['archived', today, 'Shipped well; tighten briefs next.']);
  const fresh = last().cycles[1];
  assert.deepEqual([fresh.id, fresh.cycleTitle, fresh.status, fresh.startedAt, fresh.endedAt, fresh.reflection, fresh.northStar], ['c-2', 'Cycle 2', 'active', today, null, '', 'Carry this star']);
  assert.deepEqual(fresh.weeks, [1, 2, 3, 4].map((n) => ({ id: `w${n}`, label: `Week ${n}`, items: [] })));
  assert.deepEqual([last().activeCycleId, app.S.viewCycleId], ['c-2', 'c-2']);
  assert.equal(validateCycles(last()) !== null, true, 'the UI only ever sends a valid v2 document');
  assert.equal(byLabel('Cycle title').value, 'Cycle 2');
  assert.equal(weeksShown(), 4);
  const options = byLabel('Select cycle').findAll((n) => n.tagName === 'OPTION').map((o) => o.textContent);
  assert.deepEqual(options, ['Renamed cycle · Archived', `Cycle 2 · Active · ${today}`]);

  // Navigation: < Prev, Next >, and the <select>.
  byLabel('Previous cycle').click();
  assert.equal(app.S.viewCycleId, 'c-1');
  assert.equal(byLabel('Cycle title').value, 'Renamed cycle');
  assert.ok(canvas.find((n) => n.classList.contains('badge') && n.textContent === 'Archived'));
  assert.equal(canvas.find((n) => n.classList.contains('badge') && n.textContent === 'This Week') ?? null, null, 'an archived cycle has no "This Week"');
  assert.equal(byLabel('Previous cycle').disabled, true);
  byLabel('Next cycle').click();
  assert.equal(app.S.viewCycleId, 'c-2');
  byLabel('Select cycle').value = 'c-1';
  byLabel('Select cycle').dispatch('change');
  assert.equal(app.S.viewCycleId, 'c-1');
  assert.equal(puts.length, 9, 'browsing cycles never saves');

  // Make Active on the archived cycle: it becomes the one active cycle, the other is archived.
  btn('Make Active').click();
  await ui.settle();
  assert.deepEqual([last().activeCycleId, last().cycles[0].status, last().cycles[0].endedAt, last().cycles[1].status, last().cycles[1].endedAt], ['c-1', 'active', null, 'archived', today]);
  // Archive Cycle: archived today, activeCycleId still points at a real cycle.
  btn('Archive Cycle').click();
  await ui.settle();
  assert.deepEqual([last().cycles[0].status, last().cycles[0].endedAt], ['archived', today]);
  assert.ok(last().cycles.some((c) => c.id === last().activeCycleId));
  assert.ok(validateCycles(last()));

  // Hard cap: 24 cycles → a clear toast and no save.
  const before = puts.length;
  app.S.state.cycles = { schemaVersion: 2, activeCycleId: 'c-1', cycles: Array.from({ length: 24 }, (_, i) => ({ ...fresh, id: `c-${i + 1}`, status: i ? 'archived' : 'active' })) };
  app.renderCanvas();
  assert.equal(btn('+ New Cycle').getAttribute('aria-disabled'), 'true');
  btn('+ New Cycle').click();
  await ui.settle();
  assert.equal(puts.length, before);
  assert.match(ui.toastEl.textContent, /Cycle limit reached/);

  // Project switch resets the viewed cycle to the destination project's own active cycle (ids overlap across projects).
  app.S.viewCycleId = 'c-1';
  await app.selectProject('p2');
  app.goTab('cycles');
  assert.equal(app.S.viewCycleId, 'c-2', 'p2 shows its own active cycle, not the c-1 viewed in p1');
  assert.equal(byLabel('Cycle title').value, 'P2 current cycle');
  assert.equal(byLabel('Select cycle').value, 'c-2');
  assert.deepEqual(ui.errors, []);
});

test('v2.5 UI (real script): Weekly | Monthly review toggle with < Prev / Next > navigation across refreshes and project switches', async () => {
  const reviews = buildReviews(dailyRuns(NOW_FIXED), NOW_FIXED);
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1', 'p2')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { reviews, cycles: v2Doc({ cycleTitle: 'C', northStar: 'N', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'a', title: 'A', done: true }, { id: 'b', title: 'B', done: false }] }] }) })),
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2', { reviews })),
  });
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' } });
  const { app, canvas } = ui;
  app.goTab('cycles');
  const byLabel = (l) => canvas.find((n) => n.getAttribute('aria-label') === l);
  const mode = (m) => canvas.find((n) => n.dataset['review-mode'] === m);
  const heading = () => canvas.findAll((n) => n.tagName === 'STRONG').map((n) => n.textContent).find((t) => /Review$/.test(t));
  const metricKeys = () => canvas.findAll((n) => n.classList.contains('metric')).map((m) => m.children[0].textContent);

  assert.equal(heading(), 'Weekly Review');
  assert.match(canvas.textContent, /CLI-Logged Runs/);
  assert.match(canvas.textContent, /Totals count CLI-logged Gear runs only — not every GitHub pull request\./);
  assert.equal(mode('weekly').getAttribute('aria-pressed'), 'true');
  assert.match(canvas.textContent, /Last 7 days · 7 runs/);
  assert.equal(byLabel('Newer period').disabled, true, 'Next > is disabled on the newest period');
  assert.deepEqual(metricKeys(), ['Approved Runs', 'First-Try Pass %', 'Caught by Reviewer'], 'Brick 1 payloads use the Kaizen-aligned labels');
  // Independent expectation: 3 distinct branches passed review, but none has merge proof — nothing is called "shipped".
  assert.match(canvas.textContent, /3 branches passed/);
  assert.doesNotMatch(canvas.textContent, /verified merge/);
  const caught = canvas.findAll((n) => n.classList.contains('metric')).find((m) => m.children[0].textContent === 'Caught by Reviewer');
  // Independent fixture expectation: every NEEDS_HUMAN run in this window stopped before review, so the Reviewer sent
  // nothing back — the card must be neutral info, never amber.
  assert.ok(caught.classList.contains('info'), 'Caught by Reviewer is neutral when the Reviewer sent nothing back');
  assert.ok(!caught.classList.contains('warn'), 'never amber without a real Reviewer send-back');
  assert.doesNotMatch(canvas.textContent, /Stopped Runs|Passed on try 1/);
  assert.doesNotMatch(canvas.textContent, /Needs Attention/);
  assert.match(canvas.textContent, /Recorded improvements/);
  assert.doesNotMatch(canvas.textContent, /shipped/i);
  assert.match(canvas.textContent, /Win 0/);

  byLabel('Older period').click();
  assert.equal(app.S.reviewOffset, 1);
  assert.match(canvas.textContent, /Nov 30 – Dec 6 · 7 runs/);
  assert.equal(byLabel('Newer period').disabled, false);
  for (let i = 0; i < 6; i++) byLabel('Older period').click();
  assert.equal(app.S.reviewOffset, 7);
  assert.equal(byLabel('Older period').disabled, true, '< Prev is disabled on the oldest bucket');
  assert.match(canvas.textContent, /Oct 19 – Oct 25 · 7 runs/);

  mode('monthly').click();
  assert.deepEqual([app.S.reviewMode, app.S.reviewOffset], ['monthly', 0], 'switching mode returns to the newest period');
  assert.equal(heading(), 'Monthly Review');
  assert.match(canvas.textContent, /Last 4 Weeks \(28d\) · 28 runs/);
  assert.deepEqual(metricKeys(), ['Approved Runs', 'First-Try Pass %', 'Caught by Reviewer'], 'cycle missions never mix into a 28-day receipt window');
  byLabel('Older period').click();
  byLabel('Older period').click();
  assert.match(canvas.textContent, /Sep 21 – Oct 18 · 4 runs/);

  // A refresh keeps the selected mode + period.
  await app.refresh();
  assert.deepEqual([app.S.reviewMode, app.S.reviewOffset], ['monthly', 2]);
  assert.match(canvas.textContent, /Sep 21 – Oct 18 · 4 runs/);
  byLabel('Newer period').click();
  assert.equal(app.S.reviewOffset, 1);

  // Selected Cycle: an undated (legacy) cycle gets an honest message, never invented figures; no < Prev / Next >.
  mode('cycle').click();
  assert.equal(heading(), 'Cycle Review');
  assert.match(canvas.textContent, /Cycle has no dates yet/);
  assert.deepEqual(metricKeys(), []);
  assert.equal(byLabel('Older period'), null);
  // All time: the full-history bucket.
  mode('all').click();
  assert.equal(heading(), 'All-Time Review');
  assert.deepEqual(metricKeys(), ['Approved Runs', 'First-Try Pass %', 'Caught by Reviewer']);
  assert.match(canvas.textContent, new RegExp('All time · .* · ' + reviews.allTime.totalRuns + ' runs'));
  for (const [m, label] of [['weekly', 'Last 7 days'], ['monthly', 'Last 28 days'], ['cycle', 'Selected Cycle'], ['all', 'All time']]) assert.equal(mode(m).textContent, label);

  // A project switch resets to Weekly, newest period.
  await app.selectProject('p2');
  assert.deepEqual([app.S.reviewMode, app.S.reviewOffset], ['weekly', 0]);
  assert.equal(heading(), 'Weekly Review');
  mode('weekly').click();
  assert.equal(app.S.reviewOffset, 0);
  assert.deepEqual(ui.errors, []);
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

  const ui = await bootUi(fetchVia(call), { dev: true });
  await until(() => ui.app.S.state, 'state');
  assert.ok(ui.canvas.byText('button', 'Active (1)'), ui.canvas.visibleText(false));
  assert.match(ui.canvas.visibleText(false), /Old failure/);
  assert.ok(ui.canvas.byText('button', 'History & Archive (60)'));
  assert.deepEqual(ui.errors, []);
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
  const ui = await bootUi(fetchVia(call));
  await until(() => ui.app.S.state, 'state');
  const text = ui.canvas.visibleText(false);
  assert.match(text, /Work Parked · Review Needed/);
  assert.doesNotMatch(text, /Shipped|Merged into/);
  assert.equal(g(['status', '--porcelain']), '');
  assert.deepEqual(ui.errors, []);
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
  fs.appendFileSync(dir + '/calls.log', state + '\\n');
  setTimeout(() => process.stdout.write(fs.readFileSync(dir + '/' + state + '.json', 'utf8')), delay);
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
  const closed = [
    ...Array.from({ length: 40 }, (_, i) => pr(i + 1, `feat/old-${i}`, { state: 'MERGED', headRefOid: 'a'.repeat(40), mergedAt: hoursAgo(50 + i), updatedAt: hoursAgo(50 + i) })),
    pr(50, 'feat/reused', { state: 'MERGED', headRefOid: 'b'.repeat(40), mergedAt: hoursAgo(10), updatedAt: hoursAgo(10) }),
    pr(60, 'feat/merged-later', { state: 'MERGED', headRefOid: 'c'.repeat(40), mergedAt: hoursAgo(3), updatedAt: hoursAgo(3) }),
  ];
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
  assert.equal(st.github.incompleteClosed, false, '42 closed PRs stay under the 50-PR cap');
  const by = Object.fromEntries([...st.activeRuns, ...st.historyRuns].map((r) => [r.branch, r]));
  assert.equal(by['feat/no-receipt'].board.status, 'pr_draft', 'an open PR with no receipt is live work (found despite 40+ closed PRs)');
  assert.equal(by['feat/no-receipt'].board.kind, 'pr');
  assert.deepEqual([by['feat/reused'].board.mode, by['feat/reused'].board.status, by['feat/reused'].board.verifiedMerge], ['active', 'needs_eye', false], 'older MERGED PR never closes a newer failure');
  assert.deepEqual([by['feat/titled'].board.status, by['feat/titled'].board.codeUpdatedSinceRun, by['feat/titled'].board.metadataUpdatedSinceRun], ['ready', false, true]);
  assert.deepEqual([by['feat/pushed'].board.status, by['feat/pushed'].board.codeUpdatedSinceRun], ['changes_since_review', true]);
  assert.deepEqual([by['feat/merged-later'].board.mode, by['feat/merged-later'].board.closedReason, by['feat/merged-later'].board.verifiedMerge], ['closed', 'merged', true]);
  assert.deepEqual({ ...st.boardSummary }, { activeCount: 4, needsEyeCount: 1, readyCount: 1, openPrCount: 3, historyCount: 1 });
  const calls = () => fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').trim().split('\n');
  assert.deepEqual([...new Set(calls())].sort(), ['closed', 'open'], 'open and closed PRs are separate queries');

  // Cached for 60 s: a new PR is not seen until a forced refresh (?refresh=1, which the Refresh button sends).
  const n = calls().length;
  fs.writeFileSync(path.join(ghDir, 'open.json'), JSON.stringify([...open, pr(100, 'feat/brand-new', { state: 'OPEN', isDraft: false, headRefOid: 'd'.repeat(40), updatedAt: hoursAgo(0) })]));
  const cached = (await call('GET', `/api/projects/${id}/state?awaitGh=1`)).json;
  assert.equal(cached.github.openPrs.length, 3);
  assert.equal(calls().length, n, 'no gh call inside the cache window');
  // [Brick C1] A full 50-PR closed page is flagged as possibly incomplete (older merges may be past the cap).
  fs.writeFileSync(path.join(ghDir, 'closed.json'), JSON.stringify([...closed, ...Array.from({ length: 8 }, (_, i) => pr(200 + i, `feat/pad-${i}`, { state: 'MERGED', headRefOid: 'a'.repeat(40), mergedAt: hoursAgo(200 + i), updatedAt: hoursAgo(200 + i) }))]));
  const fresh = (await call('GET', `/api/projects/${id}/state?refresh=1&awaitGh=1`)).json;
  assert.equal(fresh.github.openPrs.length, 4);
  assert.equal(fresh.github.closedPrs.length, 50);
  assert.equal(fresh.github.incompleteClosed, true, 'closed list hit GH_CLOSED_LIMIT');
  assert.ok(fresh.activeRuns.some((r) => r.branch === 'feat/brand-new' && r.board.status === 'pr_open'));

  // UI: a title-only PR edit is never presented as new code.
  const ui = await bootUi(fetchVia(call));
  await until(() => ui.app.S.state?.github?.status === 'ok', 'gh state');
  const text = ui.canvas.visibleText(false);
  assert.match(text, /PR details edited since the run \(no new code\)/);
  // New commits pushed to an open PR after the run: calm "Updated Since Last Run", with the real PR number.
  assert.match(text, /PR #62 Open · Updated Since Last Run/);
  assert.match(text, /PR #61 Ready for Decision/);
  assert.match(text, /PR #99 Draft/);
  assert.doesNotMatch(text, /Changes Since Review/);
  const metricOf = (label) => ui.canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label))?.textContent;
  assert.match(metricOf('Open PRs / Ready'), /^Open PRs \/ Ready4 \/ 1/);
  assert.equal(metricOf('Needs Your Eye'), 'Needs Your Eye1', 'only the reused-branch failure needs the founder');
  assert.deepEqual(ui.errors, []);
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

  // Inspector shows the crew of the SELECTED gear (gears live in the Developer View Launch Engine).
  const ui = await bootUi(fetchVia(call), { dev: true });
  await until(() => ui.app.S.state, 'state');
  assert.match(ui.$('insp').visibleText(false), /Claude Code · Claude Fable 5\.2 · brief/);
  ui.canvas.find((n) => n.tagName === 'BUTTON' && n.classList.contains('gear') && n.textContent.startsWith('Gear 2')).click();
  assert.match(ui.$('insp').visibleText(false), /Claude Code · Varies per brief/);
  assert.match(ui.$('insp').visibleText(false), /Codex · review-model-y · env/);
  assert.deepEqual(ui.errors, []);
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

test('[S1] an idle Board picks up background GitHub results on its own (cold load AND the real Refresh button); a replacement PR never inherits an old PASS or its link', async () => {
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
  const urls = [];
  const ghStatuses = [];
  const via = fetchVia(call);
  const ui = await bootUi(async (url, opts) => {
    urls.push(url);
    const res = await via(url, opts);
    if (/\/state/.test(url)) ghStatuses.push((await res.json()).github?.status);
    return res;
  }, { realTimers: true });
  try {
    await until(() => ghStatuses.length, 'first state');
    assert.equal(ghStatuses[0], 'loading', 'first paint does not wait for gh');
    await until(() => ui.app.S.state?.github?.status === 'ok', 'automatic follow-up after a cold load');
    const a = ui.app.S.state.activeRuns.find((r) => r.branch === 'feat/a');
    assert.deepEqual([a.board.status, a.board.reviewMatchesPr, a.board.pr.number], ['pr_unreviewed', false, 2], 'replacement PR is never "Ready" on old evidence');
    assert.match(ui.canvas.visibleText(false), /PR #2 Open · Not the Reviewed Code/);
    assert.doesNotMatch(ui.canvas.visibleText(false), /Ready to Merge|Ready for Decision/);
    const links = ui.canvas.findAll((n) => n.tagName === 'A' && /pull\//.test(n.getAttribute('href') ?? ''));
    // The PR pill and the "Open PR on GitHub ↗" button both point at the reconciled PR.
    assert.deepEqual([...new Set(links.map((n) => n.getAttribute('href')))], ['https://github.com/example/repo/pull/2'], 'links the reconciled PR, never the stale receipt link');
    assert.deepEqual(links.map((n) => n.textContent), ['PR #2', 'Open PR on GitHub ↗']);
    await until(() => !ui.app.S.state.doctor.checks.find((c) => c.id === 'gh').pending, 'background gh doctor check');

    // A new PR appears; the founder presses the real Refresh button and does nothing else.
    fs.writeFileSync(path.join(ghDir, 'open.json'), JSON.stringify([pr(2, 'feat/a'), pr(3, 'feat/new')]));
    ui.$('refresh').click();
    await until(() => ui.app.S.state?.activeRuns?.some((r) => r.branch === 'feat/new'), 'Refresh result arrives without another click');
    assert.ok(urls.some((u) => /\/state\?refresh=1$/.test(u)), 'Refresh forces a background GitHub refresh');
    assert.deepEqual(ui.errors, []);
  } finally {
    ui.app.S.ghFollows = 99;
    ui.stopTimers();
  }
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

  const ui = await bootUi(fetchVia(call), { dev: true }); // Run buttons live in the Developer View Launch Engine
  await until(() => ui.app.S.state, 'state');
  assert.equal(ui.$('runbtn').disabled, true, 'Gear 1 run disabled');
  assert.match(ui.canvas.visibleText(true), /too large for Studio to verify/);
  ui.canvas.find((n) => n.tagName === 'BUTTON' && n.classList.contains('gear') && n.textContent.startsWith('Gear 2')).click();
  assert.equal(ui.$('runbtn').disabled, true, 'Gear 2 run disabled');
  assert.match(ui.$('insp').visibleText(false), /Unknown \(brief too large to verify\)/);
  assert.deepEqual(ui.errors, []);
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
test('[Brick B] markup: inline SVG brand emblem, readable native controls in Day + Dark, WCAG tokens, button nav, #ptitle kept at narrow widths', () => {
  const html = renderStudioHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  // Brand: Mission Studio's OWN geometric cockpit-compass emblem inside the 24×24 badge + inline SVG favicon (zero
  // external images) — distinct from Project 000's Tri-Lab Zero Ribbon.
  const markHtml = html.match(/<span class="mark"[\s\S]*?<\/span>/)[0];
  assert.match(markHtml, /<span class="mark" aria-hidden="true"><svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100"[^>]*>[\s\S]*id="ms_ring"[\s\S]*id="ms_needle"[\s\S]*<circle[\s\S]*<\/svg><\/span>/);
  assert.doesNotMatch(markHtml, /p0_|https?:\/\/(?!www\.w3\.org\/2000\/svg)|url\((?!#ms_)|href/i, 'brand mark: own emblem, no external reference');
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/);
  assert.doesNotMatch(decodeURIComponent(html.match(/<link rel="icon"[^>]*>/)[0]), /p0_/, 'the favicon is the Mission Studio emblem too');
  assert.match(css, /\.brand \.mark \{ width: 24px; height: 24px;/);
  // Images: no static <img>/<image>/xlink in the markup; the ONLY image the script ever creates is the local, same-origin
  // repo logo route (/api/projects/<encodeURIComponent(id)>/logo) on an <img class="repo-logo">.
  assert.doesNotMatch(html, /<img|xlink:href|<image/i);
  assert.deepEqual(APP_SCRIPT.match(/h\('img'[^\n]*/g), ["h('img', { class: 'repo-logo', src: '/api/projects/' + encodeURIComponent(p.id) + '/logo', alt: '', 'aria-hidden': 'true', decoding: 'async' });"]);
  assert.doesNotMatch(APP_SCRIPT, /createElement\('img'\)|\.src\s*=/, 'no other image source is ever assigned');
  assert.match(html, /book: \['M4 19\.5A2\.5/, 'Encyclopedia book emblem');
  // Native controls inherit the theme text color, and the browser is told which scheme is active.
  assert.match(css, /button, a\.btn, input, select, textarea \{ font: inherit; color: var\(--text\); \}/);
  assert.match(css, /:root, \[data-theme="light"\] \{\s*color-scheme: light;/);
  assert.match(css, /\[data-theme="dark"\] \{\s*color-scheme: dark;/);
  assert.match(css, /::placeholder \{ color: var\(--muted\); opacity: 0\.85; \}/);
  assert.match(css, /select option \{ background: var\(--surface\); color: var\(--text\); \}/);
  for (const t of ['--muted: #4B5563', '--border: #CBD5E1', '--ok: #065F46', '--warn: #92400E', '--err: #991B1B', '--border: rgba(255,255,255,0.18)', '--muted: #9CA3AF', '--ok: #34D399', '--warn: #FBBF24', '--err: #F87171']) {
    assert.ok(css.includes(t), t);
  }
  // Disabled controls and legacy rows stay readable: explicit colors, never an opacity fade.
  assert.doesNotMatch(css, /opacity: 0\.(45|62)/);
  assert.match(css, /button:disabled[^{]*\{\s*background: var\(--elevated\); color: var\(--muted\); border-color: var\(--border\); opacity: 1;/);
  assert.match(css, /\.legacy-pairings, \.legacy-only \{ color: var\(--muted\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.step\.active \.n/);
  assert.match(css, /\.metric \.k \{[^}]*white-space: normal;/);
  assert.match(css, /\.item \.grow \{ overflow-wrap: anywhere; \}/);
  // The active project's name is never hidden below 760px (only the brand text gives way).
  const narrow = css.split('@media (max-width: 760px)')[1];
  assert.doesNotMatch(narrow, /\.top \.title[^{}]*\{\s*display: none/);
  assert.match(narrow, /\.top \.brand \.sub, \.top \.brand \.bname, #toggle-rail, #osupd \{ display: none; \}/);
  assert.match(css, /\.top \.title #ptitle \{ margin: 0; overflow: hidden; text-overflow: ellipsis;/);
  // Every nav item is a keyboard-reachable native button (inside an <li>), with a visible focus ring.
  // Queue and the sidebar Guide entry are Developer View only (Founder View reaches the Guide through the top-bar #guidebtn).
  for (const t of ['board', 'engine', 'cycles', 'workbooks', 'kaizen', 'setup']) assert.match(html, new RegExp(`<li><button type="button" class="tab" data-tab="${t}">`), t);
  for (const t of ['queue', 'guide']) assert.match(html, new RegExp(`<li><button type="button" class="tab dev-only" data-tab="${t}">`), t);
  assert.match(html, /<button id="guidebtn" type="button" class="pill" aria-label="Open Mission Studio Guide" title="Mission Studio Guide">\?<\/button>/);
  assert.doesNotMatch(html, /<li class="(tab|pitem)"/);
  assert.match(css, /button:focus-visible[^{]*\{\s*outline: 2px solid var\(--accent\)/);
  assert.match(css, /\.plist li:hover \.rm, \.plist \.rm:focus-visible \{ opacity: 1; \}/);
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML/);
});

test('[Brick B] rail: button items with aria-current, open-decision badge (never lifetime runs), truthful dot, running indicator; Guide works with zero projects', async () => {
  // Zero projects: the Guide still renders all 6 sections.
  const empty = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, { projects: [] }) }).impl);
  empty.app.goTab('guide');
  assert.equal(empty.canvas.find((n) => n.tagName === 'H2').textContent, 'Mission Studio Guide');
  const sections = empty.canvas.findAll((n) => n.classList.contains('guide-card'));
  assert.deepEqual(sections.map((s) => s.id), ['guide-start', 'guide-crew', 'guide-board', 'guide-launch', 'guide-cycles', 'guide-sync']);
  for (const s of sections) for (const k of ['What it is', 'When to use it', 'What changes', 'If something goes wrong']) assert.match(s.textContent, new RegExp(k));
  assert.match(empty.canvas.textContent, /1\. Start Here.*2\. Your 3-LLM Crew.*3\. Mission Board & PR Status.*4\. Launch Engine & 3 Gears.*5\. Cycles, Reviews & Kaizen.*6\. Sync, Archives & Recovery/s);
  const guideTab = empty.root.find((n) => n.classList.contains('tab') && n.dataset.tab === 'guide');
  assert.equal(guideTab.getAttribute('aria-current'), 'page');
  assert.equal(empty.root.find((n) => n.classList.contains('tab') && n.dataset.tab === 'board').getAttribute('aria-current'), null);
  assert.deepEqual(empty.errors, []);

  const projects = [
    { ...stubState('p1').project, runCount: 55, activeCount: 3, needsEyeCount: 0, runningJobId: null },
    { ...stubState('p2').project, runCount: 9, activeCount: 2, needsEyeCount: 2, runningJobId: null },
    { ...stubState('p3').project, runCount: 4, activeCount: 0, needsEyeCount: 0, runningJobId: 'job-9', runningMode: 'queue' },
  ];
  const fx = stubFetch({
    'GET /api/projects': () => jsonRes(200, { projects }),
    'GET /api/projects/p1/state': jsonRes(200, stubState('p1', { project: { hasWorkbook: true } })),
  });
  const ui = await bootUi(fx.impl);
  const items = ui.$('plist').findAll((n) => n.classList.contains('pitem'));
  assert.deepEqual(items.map((n) => n.tagName), ['BUTTON', 'BUTTON', 'BUTTON']);
  assert.deepEqual(items.map((n) => n.getAttribute('aria-current')), ['page', null, null]);
  const badgeTexts = (n) => n.findAll((x) => x.classList.contains('badge')).map((x) => x.textContent);
  assert.deepEqual(badgeTexts(items[0]), ['3'], 'open decisions — never the lifetime receipt count 55');
  assert.ok(!ui.$('plist').textContent.includes('55'));
  const dot = (n) => n.find((x) => x.classList.contains('dot')).className;
  assert.equal(dot(items[0]), 'dot green', 'nothing blocking → green');
  assert.equal(dot(items[1]), 'dot amber', 'amber only when something needs the founder');
  assert.equal(dot(items[2]), 'dot run', 'a running job pulses, even on an inactive project');
  assert.deepEqual(badgeTexts(items[2]), ['Running']);
  // The remove (×) control is a sibling button (never nested inside the project button).
  assert.equal(items[0].find((n) => n.classList.contains('rm')), null);
  assert.equal(items[0].parent.children.filter((n) => n.classList.contains('rm')).length, 1);
  // Encyclopedia: a crisp inline SVG book, never an empty grey box.
  ui.app.goTab('workbooks');
  const icon = ui.canvas.find((n) => n.classList.contains('icon'));
  assert.equal(icon.children[0].tagName, 'SVG');
  assert.ok(icon.children[0].children.length >= 3);
  // A contextual "?" jumps to the matching Guide section.
  ui.app.goTab('board');
  const help = ui.canvas.find((n) => n.tagName === 'BUTTON' && n.dataset.guide === 'board');
  assert.equal(help.textContent, '?');
  help.click();
  assert.equal(ui.app.S.tab, 'guide');
  assert.ok(ui.canvas.find((n) => n.id === 'guide-board'));
  ui.useDev(true); // the Queue tab is Developer View only
  for (const [tab, section] of [['cycles', 'cycles'], ['queue', 'launch'], ['kaizen', 'cycles']]) {
    ui.app.goTab(tab);
    if (tab === 'kaizen') continue; // Kaizen's "?" sits in its header, shown once the report loads
    assert.ok(ui.canvas.find((n) => n.tagName === 'BUTTON' && n.dataset.guide === section), `${tab} has a ? link to ${section}`);
  }
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] board: decisions above a collapsible Launch Engine, live PR pills + calm "Updated Since Last Run", honest History labels', async () => {
  const prUrl = 'https://github.com/acme/app/pull/55';
  const active = [
    { timestamp: hoursAgo(3), branch: 'feat/v2-5-studio-reality-polish', verdict: 'NEEDS_HUMAN', title: 'Reality polish', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: RAW',
      board: { mode: 'active', status: 'needs_eye', pr: { number: 55, url: prUrl, state: 'OPEN', isDraft: false }, codeUpdatedSinceRun: true, metadataUpdatedSinceRun: false } },
    { timestamp: hoursAgo(4), branch: 'feat/ready', verdict: 'PASS', title: 'Ready one', pr_url: 'https://github.com/acme/app/pull/7',
      board: { mode: 'active', status: 'ready', pr: { number: 7, url: 'https://github.com/acme/app/pull/7', state: 'OPEN' } } },
    { timestamp: hoursAgo(5), branch: 'feat/draft', verdict: 'PASS', title: 'Draft one', board: { mode: 'active', status: 'pr_draft', pr: { number: 8, url: 'https://github.com/acme/app/pull/8', state: 'OPEN', isDraft: true } } },
    { timestamp: hoursAgo(6), branch: 'feat/broken', verdict: 'NEEDS_HUMAN', title: 'Still broken', board: { mode: 'active', status: 'needs_eye', pr: null } },
  ];
  const history = [
    { timestamp: hoursAgo(30), branch: 'feat/closed-pr', verdict: 'PASS', title: 'Closed PR', board: { mode: 'closed', closedReason: 'pr_closed', verifiedMerge: false, pr: { number: 3, url: 'https://github.com/acme/app/pull/3', state: 'CLOSED' } } },
    { timestamp: hoursAgo(31), branch: 'feat/gone', verdict: 'PASS', title: 'Gone', board: { mode: 'closed', closedReason: 'closed_local', verifiedMerge: false } },
    { timestamp: hoursAgo(32), branch: 'feat/merged', verdict: 'PASS', title: 'Merged one', board: { mode: 'closed', closedReason: 'merged', verifiedMerge: true, pr: { number: 2, url: 'https://github.com/acme/app/pull/2', state: 'MERGED' } } },
  ];
  // Closed brief, nothing queued, nothing running: the Launcher rests as one slim bar.
  const st = stubState('p1', {
    project: { briefClosedReason: 'merged', builderBriefBranch: 'feat/old-dead-branch' },
    activeRuns: active, historyRuns: history, boardSummary: { activeCount: 4, needsEyeCount: 1, readyCount: 1, openPrCount: 3, historyCount: 3 },
    github: { status: 'ok' }, runs: [...active, ...history],
  });
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) });
  const ui = await bootUi(fx.impl, { dev: true }); // Developer View board: Active / History switcher + Launch Engine
  const { app, canvas } = ui;
  const founder = () => canvas.visibleText(false);
  const metricOf = (label) => canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label))?.textContent;
  assert.equal(metricOf('Open PRs / Ready'), 'Open PRs / Ready3 / 11 ready for your decision');
  assert.equal(metricOf('Needs Your Eye'), 'Needs Your Eye1', 'PR #55 updated since the run is calm, so only the broken run counts');
  const order = canvas.children.map((n) => (n.classList.contains('seg') ? 'tabs' : n.classList.contains('cards') ? 'cards' : n.classList.contains('launcher-panel') ? 'launcher' : null)).filter(Boolean);
  assert.deepEqual(order, ['tabs', 'cards', 'launcher'], 'Active / History FIRST, then the Launch Engine');
  const card = (t) => cardsIn(canvas).find((c) => c.textContent.includes(t));
  const status = (c) => c.find((n) => n.classList.contains('status'));
  assert.equal(status(card('Reality polish')).textContent, 'PR #55 Open · Updated Since Last Run');
  assert.ok(status(card('Reality polish')).classList.contains('info'));
  assert.doesNotMatch(card('Reality polish').visibleText(false), /Needs Your Eye/);
  const pill = card('Reality polish').find((n) => n.classList.contains('prpill'));
  assert.deepEqual([pill.tagName, pill.textContent, pill.getAttribute('href'), pill.getAttribute('rel')], ['A', 'PR #55', prUrl, 'noopener noreferrer']);
  assert.equal(card('Reality polish').find((n) => n.classList.contains('branchpill')).textContent, 'feat/v2-5-studio-reality-polish');
  assert.match(card('Reality polish').visibleText(false), /feat\/v2-5-studio-reality-polish/, 'branch pill in Founder View');
  assert.equal(status(card('Ready one')).textContent, 'PR #7 Ready for Decision');
  assert.equal(status(card('Draft one')).textContent, 'PR #8 Draft');
  assert.equal(status(card('Still broken')).textContent, 'Needs Your Eye');
  assert.ok(card('Still broken').byText('button', 'Hide from board'));
  // Collapsed idle Launcher: one slim bar, no gears, no dead-branch prefill anywhere.
  const bar = canvas.find((n) => n.dataset.launcher === 'collapsed');
  assert.match(bar.textContent, /Run Approved Brief from Antigravity.*Waiting for brief from Antigravity/);
  assert.equal(canvas.findAll((n) => n.classList.contains('gear')).length, 0);
  canvas.find((n) => n.id === 'launcher-toggle').click();
  assert.equal(canvas.findAll((n) => n.classList.contains('gear')).length, 3);
  // The Launch Engine is a Developer View panel: its copy is read with Developer View visibility.
  assert.match(canvas.visibleText(true), /Antigravity runs this automatically after GO — use this panel to launch or stop briefs manually\./);
  assert.doesNotMatch(founder(), /Antigravity runs this automatically after GO/, 'hidden in Founder View');
  const branch = canvas.find((n) => n.getAttribute('aria-label') === 'Gear 1 branch name');
  assert.deepEqual([branch.value, branch.getAttribute('placeholder')], ['', 'feat/my-next-task'], 'a closed brief never pre-fills its dead branch');
  assert.equal(canvas.find((n) => n.id === 'runbtn').disabled, true);
  assert.equal(canvas.find((n) => n.id === 'planbtn').disabled, true);
  await app.doLaunch();
  await app.doPlanReview();
  assert.equal(fx.calls.filter((c) => c.key.startsWith('POST ')).length, 0, 'nothing launches from a closed brief');
  assert.equal(app.effectiveBranch(app.S.state), '');
  for (const [name, desc] of [['Gear 1 · Single Run', '1 focused task → 1 branch → 1 reviewed PR'], ['Gear 2 · Independent Queue', 'Unrelated tasks off main (up to 5 per batch · tick Open PR on PASS to chain)'], ['Gear 3 · Linked Mission', 'Dependent tasks stacked in order on 1 shared branch (up to 5 per batch)']]) {
    assert.ok(canvas.find((n) => n.classList.contains('gear') && n.textContent === name + desc), name);
  }
  canvas.find((n) => n.id === 'launcher-toggle').click();
  assert.equal(canvas.find((n) => n.dataset.launcher === 'collapsed') !== null, true, 'Collapse returns to the slim bar');
  // History: calm, honest labels only.
  canvas.byText('button', 'History & Archive (3)').click();
  assert.deepEqual(cardsIn(canvas).map((c) => status(c).textContent), ['Closed without merge', 'Branch no longer local', 'Merged (PR #2)']);
  assert.equal(cardsIn(canvas).filter((c) => status(c).classList.contains('warn')).length, 0);
  assert.doesNotMatch(cardsIn(canvas).map((c) => c.visibleText(false)).join(' '), /Needs Your Eye|Shipped/);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] launch settings are isolated per project; Gear 1 and Gear 3 keep separate branches; job-scoped Stop; plain-English launch errors', async () => {
  let projectCalls = 0;
  const job = { jobId: 'j-42', mode: 'mission', branch: 'feat/mission-x', dryRun: false, pr: true, status: 'running', stage: 'sync', startedAt: hoursAgo(0), cancelled: false, logTail: [] };
  let launchReply = jsonRes(200, { job });
  const fx = stubFetch({
    'GET /api/projects': () => { projectCalls++; return jsonRes(200, stubProjects('p1', 'p2')); },
    // p1 has a waiting queue brief, so its Gear 3 launch is a real, unblocked launch.
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { queue: { pending: [{ file: '01-step.md', title: 'Step one', branch: null, eligible: true, previewed: true }], doneCount: 0, failedCount: 0, lastDigest: null, warnings: [], maxItems: 5 } })),
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2')),
    'POST /api/projects/p1/launch': () => launchReply,
    'POST /api/projects/p2/launch': () => jsonRes(200, { job: { ...job, mode: 'single' } }),
    'POST /api/projects/p1/job/cancel': () => jsonRes(200, { job: { ...job, cancelled: true } }),
    'GET /api/projects/p1/job': () => jsonRes(200, { job: { ...job, status: 'done', stage: 'done', exitCode: 0 } }),
  });
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' }, dev: true }); // Launch Engine: Developer View
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  // p1: Open PR on PASS + Dry Run + model overrides + Gear 3 with its own mission branch.
  Object.assign(app.S.launch, { pr: true, dryRun: true, modelBuild: 'opus', modelReview: 'gpt-6.3-astra' });
  app.S.gear = 'mission';
  app.renderCanvas();
  const g3 = canvas.find((n) => n.getAttribute('aria-label') === 'Gear 3 mission branch name');
  assert.equal(g3.value, '', 'Gear 3 never inherits the Gear 1 brief branch');
  g3.value = 'feat/mission-x';
  g3.dispatch('input');
  app.S.gear = 'single';
  app.renderCanvas();
  assert.equal(canvas.find((n) => n.getAttribute('aria-label') === 'Gear 1 branch name').value, 'feat/p1-brief', 'and Gear 1 keeps its own');
  // Switch to p2: nothing carries over.
  await app.selectProject('p2');
  assert.deepEqual([app.S.launch.pr, app.S.launch.dryRun, app.S.launch.modelBuild, app.S.launch.modelReview, app.S.gear, app.S.launch.missionBranch], [false, false, '', '', 'single', '']);
  await app.doLaunch();
  const p2Body = fx.calls.find((c) => c.key === 'POST /api/projects/p2/launch').body;
  assert.deepEqual([p2Body.pr, p2Body.dryRun, 'modelBuild' in p2Body, 'modelReview' in p2Body, p2Body.branch], [false, false, false, false, 'feat/p2-brief']);
  // Back on p1, its own settings are exactly as left; a Gear 3 launch uses the mission branch.
  await app.selectProject('p1');
  assert.deepEqual([app.S.launch.pr, app.S.launch.dryRun, app.S.launch.modelBuild, app.S.launch.missionBranch], [true, true, 'opus', 'feat/mission-x']);
  app.S.gear = 'mission';
  await app.doLaunch();
  const p1Body = fx.calls.find((c) => c.key === 'POST /api/projects/p1/launch').body;
  assert.deepEqual([p1Body.mode, p1Body.branch, p1Body.pr, p1Body.modelBuild], ['mission', 'feat/mission-x', true, 'opus']);
  // Stop names the exact job (sanitizeJob's jobId).
  await app.doStop();
  assert.deepEqual(fx.calls.find((c) => c.key === 'POST /api/projects/p1/job/cancel').body, { jobId: 'j-42' });
  // A finishing job refreshes the left rail by itself.
  app.S.job = { ...job, status: 'running' };
  const before = projectCalls;
  await app.pollJob();
  assert.ok(projectCalls > before, 'the rail re-reads /api/projects when a job completes');
  // A refused launch: plain English for the founder, the raw server text only in Developer View.
  launchReply = jsonRes(409, { error: 'RAW_SERVER_TEXT: a job is already running (pid 123)' });
  app.S.job = null;
  ui.setDev(false);
  await app.doLaunch();
  assert.match(ui.toastEl.textContent, /Could not launch.*already in progress/);
  assert.doesNotMatch(ui.toastEl.textContent, /RAW_SERVER_TEXT/);
  ui.setDev(true);
  await app.doLaunch();
  assert.match(ui.toastEl.textContent, /RAW_SERVER_TEXT/);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] job progress strip shows real per-step evidence: skipped steps are never ticked', async () => {
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) });
  const ui = await bootUi(fx.impl);
  const job = (over) => ({ jobId: 'j', mode: 'single', branch: 'feat/x', dryRun: false, pr: false, status: 'running', stage: 'review', startedAt: hoursAgo(0), cancelled: false, logTail: [], ...over });
  const rows = (j) => boxOf(ui, ui.app.jobView(j)).findAll((n) => n.classList.contains('step')).map((s) => [s.className.replace('step ', '').trim(), s.children[0].textContent, s.children[1].textContent]);
  assert.deepEqual(rows(job({ stepStatus: { sync: 'skipped', check: 'done', build: 'done', test: 'skipped', review: 'running', pr: 'skipped' } })), [
    ['skipped', '–', 'Sync main · skipped'], ['done', '✓', 'Claude Build'], ['done', '✓', 'Project Checks'], ['skipped', '–', 'Tests · skipped'], ['active', '5', 'Codex Review'], ['', '6', 'Passed Locally'],
  ], 'a passed check never ticks a skipped test run');
  assert.ok(!rows(job({ stepStatus: { sync: 'done', check: 'done', build: 'done', test: 'skipped', review: 'done', pr: 'skipped' } })).some(([cls, n, label]) => /Tests/.test(label) && (cls === 'done' || n === '✓')));
  assert.deepEqual(rows(job({ pr: true, status: 'failed', stepStatus: { sync: 'done', check: 'failed', build: 'done', test: 'unknown', review: 'skipped', pr: 'skipped' } })).map((r) => r[0]), ['done', 'done', 'failed', 'unknown', 'skipped', 'skipped']);
  assert.deepEqual(rows(job({ pr: true, status: 'done', prUrl: 'https://github.com/a/b/pull/1', stepStatus: { sync: 'done', check: 'done', build: 'done', test: 'done', review: 'done', pr: 'done' } })).at(-1), ['done', '✓', 'PR Ready']);
  assert.deepEqual(rows(job({ pr: true, status: 'done', stepStatus: { sync: 'done', check: 'done', build: 'done', test: 'done', review: 'done', pr: 'unknown' } })).at(-1), ['unknown', '?', 'Finished (No PR Opened) · not confirmed']);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] queue: one Queue Now strip, a disabled Review button at 0 waiting, and a timestamped past-tense Last Queue Run', async () => {
  const digest = ['# Morning Coffee Digest', '', '- **Finished:** 2026-12-01T09:30:00.000Z', '- **Counts:** PASS 3 · FAIL/NEEDS_HUMAN 1 · SKIPPED 2', '',
    '| BRIEF | BRANCH | VERDICT | ROUNDS | PR / DETAIL |', '|---|---|---|---|---|', '| 01-a.md | feat/a | PASS | 1 | x |', '| 02-b.md | feat/b | PASS | 1 | x |', '| 03-c.md | feat/c | PASS | 1 | x |',
    '| 04-d.md | feat/d | NEEDS_HUMAN | 2 | RAW_Q reviewer FAIL |', '| 05-e.md | feat/e | SKIPPED | - | skipped |', '| 06-f.md | feat/f | SKIPPED | - | skipped |', ''].join('\n');
  const queue = { pending: [], doneCount: 3, failedCount: 1, lastDigest: digest, lastDigestMeta: { finishedAt: '2026-12-01T09:30:00.000Z' }, warnings: [] };
  let st = stubState('p1', { queue });
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) });
  const ui = await bootUi(fx.impl, { dev: true }); // the Queue tab is Developer View only
  const { app, canvas } = ui;
  app.goTab('queue');
  const founder = () => canvas.visibleText(false);
  const metricKeys = () => canvas.findAll((n) => n.classList.contains('metric')).map((m) => m.children[0].textContent);
  assert.deepEqual(metricKeys(), ['Waiting', 'Running', 'Parked'], 'exactly one metric strip — no duplicate Finished / Parked / Waiting boxes');
  assert.match(founder(), /Nothing is waiting\. Ask your Architect to prepare briefs in \.handoff\/queue\/\./);
  assert.equal(canvas.byText('button', 'Review Queue Settings').disabled, true);
  assert.match(founder(), /Last Queue Run/);
  assert.match(founder(), /Last queue run · \S/);
  assert.match(founder(), /3 passed · 1 needed review · 2 skipped at the time/);
  assert.doesNotMatch(founder(), /still waiting|RAW_Q/, 'a past skipped count never contradicts Waiting: 0');
  // With a waiting brief, the button opens the Launch Engine with Gear 2 selected and expanded.
  st = stubState('p1', { queue: { ...queue, pending: [{ file: '07-g.md', title: 'G brief', branch: 'feat/g', eligible: true }], warnings: ['08-bad.md: unparseable frontmatter'] } });
  await app.loadState();
  assert.match(founder(), /Preflight: 08-bad\.md: unparseable frontmatter/);
  const review = canvas.byText('button', 'Review Queue Settings');
  assert.equal(review.disabled, false);
  review.click();
  assert.deepEqual([app.S.tab, app.S.gear, app.S.launch.expanded], ['board', 'queue', true]);
  assert.ok(canvas.find((n) => n.classList.contains('gear') && n.classList.contains('sel') && /Gear 2/.test(n.textContent)));
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] cycles: archived cycles are read-only until Reopen; drafts survive refreshes + project switches; remote edits are never silently overwritten; a 409 is kept', async () => {
  const doc = (title, extra = {}) => ({ schemaVersion: 2, activeCycleId: 'c-2', cycles: [
    { id: 'c-1', cycleTitle: 'Old cycle', northStar: 'Old', status: 'archived', startedAt: '2026-10-01', endedAt: '2026-10-28', reflection: 'Done', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'i1', title: 'Old outcome', done: true }] }] },
    { id: 'c-2', cycleTitle: title, northStar: 'Ship it', status: 'active', startedAt: '2026-12-01', endedAt: null, reflection: '', weeks: [{ id: 'w1', label: 'Week 1', items: [] }], ...extra },
  ] });
  let p1 = { cycles: doc('Cycle Two'), version: 'v1' };
  const puts = [];
  let putReply = null; // null → accept; otherwise a promise for the reply
  const impl = async (url, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${url}`;
    if (key === 'GET /api/projects') return jsonRes(200, stubProjects('p1', 'p2'));
    if (key === 'GET /api/projects/p1/state') return jsonRes(200, stubState('p1', { cycles: p1.cycles, cyclesVersion: p1.version }));
    if (key === 'GET /api/projects/p2/state') return jsonRes(200, stubState('p2'));
    if (key === 'PUT /api/projects/p1/cycles') {
      const body = JSON.parse(opts.body);
      puts.push(body);
      if (putReply) return putReply;
      const { expectedVersion, ...cycles } = body;
      p1 = { cycles, version: 'v' + (puts.length + 1) };
      return jsonRes(200, { cycles: p1.cycles, cyclesVersion: p1.version, cyclesStatus: 'ok' });
    }
    return jsonRes(404, { error: 'no stub' });
  };
  const ui = await bootUi(impl, { storage: { 'p000-project': 'p1', 'p000-tab': 'cycles' } });
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const byLabel = (l) => canvas.find((n) => n.getAttribute('aria-label') === l);

  // Archived cycle: every editing control is locked, with a calm banner and Reopen Cycle.
  app.S.viewCycleId = 'c-1';
  app.renderCanvas();
  assert.match(canvas.visibleText(false), /Archived \(read-only\)/);
  for (const l of ['Cycle title', 'North Star', 'Cycle reflection', 'Done: Old outcome']) assert.equal(byLabel(l).disabled, true, l);
  assert.equal(byLabel('Add mission to Week 1'), null, 'no add-mission form on an archived cycle');
  assert.equal(canvas.findAll((n) => n.classList.contains('mini')).length, 0, 'no move / delete buttons');
  assert.equal(canvas.byText('button', '+ Add Week').disabled, true);
  canvas.byText('button', 'Reopen Cycle').click();
  await until(() => puts.length === 1, 'reopen saved');
  assert.deepEqual([puts[0].activeCycleId, puts[0].cycles[0].status, puts[0].cycles[1].status], ['c-1', 'active', 'archived']);
  assert.equal(byLabel('Cycle title').disabled, false, 'reopened: editable on purpose');
  await until(() => canvas.find((n) => n.id === 'cycle-save')?.textContent === 'Saved', 'save pill');

  // Back on the active cycle: typing is a draft that survives a background reload and a project switch.
  p1 = { cycles: doc('Cycle Two'), version: 'v9' };
  app.S.viewCycleId = 'c-2';
  await app.loadState();
  const title = () => byLabel('Cycle title');
  title().value = 'Cycle Two — half typed';
  title().dispatch('input');
  await app.loadState();
  assert.equal(title().value, 'Cycle Two — half typed', 'a background refresh never wipes typing');
  await app.selectProject('p2');
  await app.selectProject('p1');
  app.S.viewCycleId = 'c-2';
  app.goTab('cycles');
  assert.equal(title().value, 'Cycle Two — half typed', 'nor does a project switch');
  // Another tab changes the same field: both versions are shown and the founder chooses.
  p1 = { cycles: doc('Renamed in another tab'), version: 'v10' };
  await app.loadState();
  assert.equal(title().value, 'Cycle Two — half typed');
  const note = canvas.find((n) => n.dataset.conflict === 'cycleTitle');
  assert.match(note.textContent, /changed in another tab to “Renamed in another tab”/);
  note.byText('button', 'Use server version').click();
  assert.equal(title().value, 'Renamed in another tab');
  assert.equal(canvas.find((n) => n.dataset.conflict === 'cycleTitle'), null);
  // Keep my draft saves the draft on top of the latest version.
  title().value = 'Mine';
  title().dispatch('input');
  p1 = { cycles: doc('Third name'), version: 'v11' };
  await app.loadState();
  canvas.find((n) => n.dataset.conflict === 'cycleTitle').byText('button', 'Keep my draft').click();
  await until(() => puts.at(-1)?.cycles?.[1]?.cycleTitle === 'Mine', 'draft kept');
  assert.equal(puts.at(-1).expectedVersion, 'v11');

  // A 409 that lands while the founder is on another project is kept — never silently discarded.
  await app.loadState();
  const gate = defer();
  putReply = gate.promise;
  app.mutate((x) => { x.cycles[1].weeks[0].items.push({ id: 'n1', title: 'Kept edit', done: false }); });
  assert.equal(canvas.find((n) => n.id === 'cycle-save').textContent, 'Saving…');
  await app.selectProject('p2');
  gate.resolve(jsonRes(409, { error: 'changed', cycles: doc('Server copy'), cyclesVersion: 'v20', cyclesStatus: 'ok' }));
  await ui.settle();
  assert.ok(app.S.cycleConflicts.p1, 'the rejected edit is preserved for p1');
  assert.equal(app.S.cycleSave.p1, 'conflict');
  putReply = null;
  p1 = { cycles: doc('Server copy'), version: 'v20' };
  await app.selectProject('p1');
  app.goTab('cycles');
  const banner = canvas.find((n) => n.dataset['cycle-conflict'] === 'true');
  assert.match(banner.textContent, /Your last cycle edit was not saved/);
  assert.equal(canvas.find((n) => n.id === 'cycle-save').textContent, 'Conflict — review');
  banner.byText('button', 'Retry my changes').click();
  await until(() => puts.at(-1)?.cycles?.[1]?.weeks?.[0]?.items?.some((i) => i.title === 'Kept edit') && puts.at(-1).expectedVersion === 'v20', 'retried on the latest version');
  assert.equal(app.S.cycleConflicts.p1, undefined);
  // Discard drops a kept edit on purpose.
  app.S.cycleConflicts.p1 = { doc: doc('x'), at: Date.now() };
  app.renderCanvas();
  canvas.byText('button', 'Discard local draft').click();
  assert.equal(app.S.cycleConflicts.p1, undefined);
  assert.equal(canvas.find((n) => n.dataset['cycle-conflict'] === 'true'), null);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] reviews: Selected Cycle uses its own dated full-history bucket with Cycle outcomes; empty weeks show 0 runs honestly', async () => {
  const cycles = { schemaVersion: 2, activeCycleId: 'c-1', cycles: [{ id: 'c-1', cycleTitle: 'December', northStar: 'N', status: 'active', startedAt: '2026-12-01', endedAt: null, reflection: '',
    weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'a', title: 'A', done: true }, { id: 'b', title: 'B', done: false }, { id: 'c', title: 'C', done: true }] }] }] };
  const runs = [
    { timestamp: '2026-12-02T10:00:00Z', branch: 'feat/a', verdict: 'PASS', rounds: 1, learning: { what: 'Win A' } },
    { timestamp: '2026-12-03T10:00:00Z', branch: 'feat/b', verdict: 'NEEDS_HUMAN', rounds: 2 },
    { timestamp: '2026-09-03T10:00:00Z', branch: 'feat/sept', verdict: 'PASS', rounds: 1, learning: { what: 'September win' } },
  ];
  const reviews = buildReviews(runs, Date.parse('2026-12-14T12:00:00Z'), { cycles });
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1', { reviews, cycles })) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-tab': 'cycles' } });
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const metrics = () => Object.fromEntries(canvas.findAll((n) => n.classList.contains('metric')).map((m) => [m.children[0].textContent, m.children[1].textContent]));
  // Newest 7 days (Dec 8–14) had no runs: an honest 0, never a fallback to all time.
  assert.match(canvas.textContent, /Last 7 days · 0 runs/);
  assert.equal(metrics()['Approved Runs'], '0');
  assert.equal(metrics()['First-Try Pass %'], '—', 'zero reviewed runs never invent a rate');
  canvas.find((n) => n.dataset['review-mode'] === 'cycle').click();
  // Independent fixture expectation (not mirrored from the payload): feat/a approved on Round 1 and feat/b stopped
  // before review → 100% first-try pass and 0 caught by the Reviewer.
  assert.deepEqual(metrics(), { 'Approved Runs': '1', 'First-Try Pass %': '100%', 'Caught by Reviewer': '0', 'Cycle missions': '2 / 3' });
  assert.match(canvas.textContent, /December · Dec 1 – Dec 28 · 2 runs/);
  assert.match(canvas.textContent, /Recorded improvements/);
  assert.doesNotMatch(canvas.textContent, /September win/, 'September receipts never mix into a December cycle');
  assert.match(canvas.textContent, /Founder reflection · December/);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] Kaizen: plan reviews by reviewer model with honest labels; calm drift text; commit-history audits marked as estimates', async () => {
  const kaizen = {
    window: '7d', window_runs: 4, total_runs: 40,
    funnel: { approved: 3, caught_by_reviewer: 1, approved_try1: 2, stopped_before_review: 0 },
    planner: { total_reviews: 20, approved: 2, revised: 18, errors: 0, traps_caught: 104, by_model: [
      { model: 'gpt-6.3-astra', reviews: 18, approved: 0, revised: 18, errors: 0, blockers: 104 },
      { model: 'gpt-6.2-astra', reviews: 2, approved: 2, revised: 0, errors: 0, blockers: 0 },
    ] },
    prune_check: { layer1_lines: 100, layer1_limit: 200, custom_rule_blocks: 0, stale_custom_files: [], stale_days: 90, unverified_custom_files: [], warnings: [] },
    milestone_audit: { commits: 12, threshold: 50, due: false, last_audit: { source: 'commit', sha: 'abc1234', subject: 'audit sweep', date: '2026-12-01T00:00:00Z' } },
    pairings: [], drift_alerts: [], repeated_patterns: [],
  };
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1', { kaizen })) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-tab': 'kaizen' } });
  await until(() => ui.app.S.state, 'state');
  const t = ui.canvas.visibleText(false);
  assert.match(t, /1-pass pre-build check: blockers are fixed before coding begins\./);
  assert.match(t, /18 changes requested/);
  assert.match(t, /104 blockers reported/);
  assert.doesNotMatch(t, /revised|traps caught early/);
  assert.match(t, /GPT-6\.3 Astra: 18 checked · 18 changes requested · 104 blockers/);
  assert.match(t, /GPT-6\.2 Astra: 2 checked · 0 changes requested · 0 blockers/);
  assert.match(t, /No significant change detected \(models need 6\+ dated runs to assess drift\)\./);
  // The audit detail is Developer View only; Founder View never shows the raw Tier 3 wording.
  assert.doesNotMatch(t, /Tier 3 Milestone Audit|estimated from commit history|dual-vendor/);
  assert.match(ui.canvas.visibleText(true), /Tier 3 Milestone Audit/);
  assert.match(ui.canvas.visibleText(true), /\(estimated from commit history\)/);
  ui.app.S.state.kaizen.milestone_audit.last_audit.source = 'log';
  ui.app.S.kaizenData = { ...kaizen, milestone_audit: { ...kaizen.milestone_audit, last_audit: { source: 'log', sha: 'abc1234', date: '2026-12-01T00:00:00Z' } } };
  ui.app.renderCanvas();
  assert.match(ui.canvas.visibleText(true), /12 \/ 50 commits on HEAD since last dual-vendor sweep \(logged sweep at abc1234/);
  assert.doesNotMatch(ui.canvas.visibleText(true), /estimated from commit history/, 'a logged sweep is a real receipt');
  assert.ok(ui.canvas.find((n) => n.tagName === 'BUTTON' && n.dataset.guide === 'cycles'), 'Kaizen ? link');
  assert.deepEqual(ui.errors, []);
});

test('[Brick B] Founder View privacy: Doctor fix commands stay behind Developer View; inspector says Sync & Clean Up, NEXT PRIORITY and the selected gear crew', async () => {
  const doctor = { ok: false, env: { model_build: null, model_review: null }, checks: [
    { id: 'srt', status: 'FAIL', required: true, detail: 'srt missing', fix: 'npm install -g RAW_FIX_CMD' },
    { id: 'gh', status: 'WARN', required: false, detail: 'gh not logged in', fix: 'gh auth login RAW_GH' },
  ] };
  const crewByGear = {
    single: { builderSlug: 'opus', builderLabel: 'Claude Opus 5.5', builderSource: 'brief', reviewerSlug: 'gpt-6.3-astra', reviewerLabel: 'GPT-6.3 Astra (High)', reviewerSource: 'default' },
    queue: { builderSlug: null, builderLabel: 'Varies per brief', builderSource: 'per brief', reviewerSlug: null, reviewerLabel: 'GPT-6.2 Astra', reviewerSource: 'env', batchSize: 3 },
  };
  crewByGear.mission = crewByGear.queue;
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')),
    'GET /api/projects/p1/state': jsonRes(200, stubState('p1', { doctor, crewByGear, project: { osUpdate: { updateAvailable: false, ahead: true, repoVersion: '9.9.9', cliVersion: '2.4.0', pendingReleases: [] } } })) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-tab': 'setup' } });
  await until(() => ui.app.S.state, 'state');
  assert.doesNotMatch(ui.canvas.visibleText(false), /RAW_FIX_CMD|RAW_GH|npm install/);
  assert.match(ui.canvas.visibleText(false), /Needs a one-time setup step on this machine/);
  assert.match(ui.canvas.visibleText(false), /Optional — turn on Developer View/);
  assert.match(ui.canvas.visibleText(true), /Fix: npm install -g RAW_FIX_CMD/);
  const insp = ui.$('insp');
  assert.ok(insp.byText('button', 'Sync & Clean Up'));
  assert.match(insp.textContent, /Fetches origin, switches to base branch, fast-forwards, prunes merged PASS branches, and archives confirmed closed briefs\./);
  assert.match(insp.textContent, /NEXT PRIORITY/);
  assert.match(insp.textContent, /WHERE THIS PROJECT STANDS/);
  assert.doesNotMatch(insp.textContent, /ACTIVE TASK|Sync Latest|FROM TASKS\.MD|COFFEE BRIEF/);
  assert.match(insp.textContent, /Newer than CLI/);
  for (const s of ['Antigravity Gemini', 'Single-Pass Review', 'Max 2 Attempts', 'For Gear 1 · Single Run', 'Claude Opus 5.5 · brief']) assert.ok(insp.textContent.includes(s), s);
  // Selecting Gear 3 shows the crew of the queue batch it would really run.
  ui.app.S.gear = 'mission';
  await ui.app.loadState();
  for (const s of ['For Gear 3 · Linked Mission · next batch of 3', 'Varies per brief · per brief', 'GPT-6.2 Astra · env']) assert.ok(ui.$('insp').textContent.includes(s), s);
  assert.deepEqual(ui.errors, []);
});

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

test('[Brick B r2] board: an updated PR card drops the stale failure text; Hide from board works for PR-only cards and Restore brings them back', async () => {
  const prUrl = 'https://github.com/acme/app/pull/55';
  const active = [
    { timestamp: hoursAgo(3), branch: 'feat/fixed', verdict: 'NEEDS_HUMAN', title: 'Fixed by hand', issue: 'reviewer FAIL: RAW',
      board: { mode: 'active', status: 'needs_eye', pr: { number: 55, url: prUrl, state: 'OPEN' }, codeUpdatedSinceRun: true } },
    { timestamp: hoursAgo(1), branch: 'feat/no-receipt', verdict: null, title: 'Hand-made PR', pr_url: 'https://github.com/acme/app/pull/60',
      board: { mode: 'active', status: 'pr_open', kind: 'pr', pr: { number: 60, url: 'https://github.com/acme/app/pull/60', state: 'OPEN' } } },
  ];
  const stOf = () => stubState('p1', { activeRuns: active, historyRuns: [], boardSummary: { activeCount: 2, needsEyeCount: 0, readyCount: 0, openPrCount: 2, historyCount: 0 }, github: { status: 'ok' }, runs: active });
  // Developer View board (Active / History & Archive switcher with Hide / Restore).
  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, stOf()) }).impl, { dev: true });
  const { canvas } = ui;
  const card = (t) => cardsIn(canvas).find((c) => c.textContent.includes(t));
  assert.doesNotMatch(card('Fixed by hand').visibleText(false), /Nothing was merged|Reviewer found problems/);
  assert.match(card('Fixed by hand').visibleText(false), /New code was pushed to this pull request/);
  card('Hand-made PR').byText('button', 'Hide from board').click();
  assert.equal(card('Hand-made PR'), undefined, 'the PR-only card leaves Active');
  assert.ok(canvas.byText('button', 'Active (1)'));
  canvas.byText('button', 'History & Archive (1)').click();
  assert.equal(card('Hand-made PR').find((n) => n.classList.contains('status')).textContent, 'Hidden');
  // A later GitHub edit (new updatedAt) does not un-hide it: PR-only cards are keyed by their PR link.
  active[1] = { ...active[1], timestamp: hoursAgo(0) };
  await ui.app.loadState();
  assert.ok(canvas.byText('button', 'History & Archive (1)'));
  card('Hand-made PR').byText('button', 'Restore').click();
  canvas.byText('button', 'Active (2)').click();
  assert.ok(card('Hand-made PR'));
  assert.deepEqual(ui.errors, []);
});

test('[Brick B r2] rail: a launched job stays visible after switching projects, a failed rail refresh keeps it, and completion updates the badge', async () => {
  let p1Summary = { runningJobId: null, needsEyeCount: 0, activeCount: 0 };
  let projectsFail = false;
  const job = { jobId: 'j-7', mode: 'single', branch: 'feat/p1-brief', dryRun: false, pr: false, status: 'running', stage: 'build', startedAt: hoursAgo(0), cancelled: false, logTail: [] };
  const fx = stubFetch({
    'GET /api/projects': () => (projectsFail ? jsonRes(500, { error: 'boom' }) : jsonRes(200, { projects: [{ ...stubState('p1').project, ...p1Summary }, stubState('p2').project] })),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1')),
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2')),
    'POST /api/projects/p1/launch': () => jsonRes(200, { job }),
  });
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' } });
  const { app } = ui;
  await until(() => app.S.state, 'state');
  const item = (i) => ui.$('plist').findAll((n) => n.classList.contains('pitem'))[i];
  const dot = (i) => item(i).find((x) => x.classList.contains('dot')).className;
  const badges = (i) => item(i).findAll((x) => x.classList.contains('badge')).map((x) => x.textContent);
  assert.equal(dot(0), 'dot green');
  await app.doLaunch();
  assert.equal(dot(0), 'dot run', 'the rail shows the launch at once');
  await app.selectProject('p2');
  assert.equal(dot(0), 'dot run', 'switching away keeps the running indicator');
  assert.deepEqual(badges(0), ['Running']);
  // A failed /api/projects read keeps the last known indicator (the rail poll re-arms instead of giving up).
  projectsFail = true;
  await assert.rejects(app.loadProjects());
  assert.equal(dot(0), 'dot run');
  // The server now says the job finished with one card needing the founder: the rail shows exactly that.
  projectsFail = false;
  p1Summary = { runningJobId: null, needsEyeCount: 1, activeCount: 1 };
  await app.loadProjects();
  assert.equal(dot(0), 'dot amber');
  assert.deepEqual(badges(0), ['1']);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B r2] launcher reconciles with the brief: fresh work re-opens a hand-collapsed bar; closure drops a typed branch; Review Queue Settings shows the queue crew', async () => {
  let st = stubState('p1', { project: { hasBuilderBrief: false, builderBriefBranch: null, builderBriefTitle: null } });
  // The Launch Engine is a Developer View panel.
  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) }).impl, { dev: true });
  const { app, canvas } = ui;
  const bar = () => canvas.find((n) => n.dataset.launcher === 'collapsed');
  const toggle = () => canvas.find((n) => n.id === 'launcher-toggle').click();
  assert.match(bar().textContent, /Waiting for brief from Antigravity/);
  toggle();
  toggle(); // collapsed by hand
  assert.equal(app.S.launch.expanded, false);
  st = stubState('p1', { project: { builderBriefSha256: 'f'.repeat(64), builderBriefTitle: 'New brief', builderBriefBranch: 'feat/new' } });
  await app.loadState();
  assert.equal(bar(), null, 'a fresh brief re-opens the Launcher');
  assert.doesNotMatch(canvas.textContent, /Waiting for brief from Antigravity/);
  const branch = () => canvas.find((n) => n.getAttribute('aria-label') === 'Gear 1 branch name');
  assert.equal(branch().value, 'feat/new');
  branch().value = 'feat/typed-by-me';
  branch().dispatch('input');
  // Collapsed by hand while a fresh brief is ready: the bar says so, never "Waiting for brief from Antigravity".
  toggle();
  assert.match(bar().textContent, /Fresh brief ready: New brief/);
  // The brief runs and closes: the typed branch is dropped; nothing can launch.
  st = stubState('p1', { project: { builderBriefSha256: 'f'.repeat(64), builderBriefTitle: 'New brief', builderBriefBranch: 'feat/new', briefClosedReason: 'merged' } });
  await app.loadState();
  assert.equal(app.S.launch.singleBranch, '');
  assert.equal(app.effectiveBranch(app.S.state), '');
  assert.match(bar().textContent, /Waiting for brief from Antigravity/);
  // Review Queue Settings: the inspector switches to the queue batch's real crew.
  st = stubState('p1', {
    project: { briefClosedReason: 'merged' },
    queue: { pending: [{ file: '01-a.md', title: 'A', branch: 'feat/a', eligible: true }], doneCount: 0, failedCount: 0, lastDigest: null },
    crewByGear: {
      single: { builderSlug: 'opus', builderLabel: 'Claude Opus 5.5', builderSource: 'brief', reviewerSlug: 'gpt-6.3-astra', reviewerLabel: 'GPT-6.3 Astra (High)', reviewerSource: 'brief' },
      queue: { builderSlug: null, builderLabel: 'Varies per brief', builderSource: 'per brief', reviewerSlug: 'gpt-6.2-astra', reviewerLabel: 'GPT-6.2 Astra', reviewerSource: 'env', batchSize: 1 },
    },
  });
  await app.loadState();
  assert.match(ui.$('insp').textContent, /For Gear 1 · Single Run/);
  app.goTab('queue');
  canvas.byText('button', 'Review Queue Settings').click();
  const insp = ui.$('insp').textContent;
  for (const s of ['For Gear 2 · Independent Queue · next batch of 1', 'Varies per brief · per brief', 'GPT-6.2 Astra · env']) assert.ok(insp.includes(s), s);
  assert.doesNotMatch(insp, /Claude Opus 5\.5/);
  assert.deepEqual(ui.errors, []);
});

test('[Brick B r2] cycles: Retry merges only my edits onto the latest copy; an unreadable-file 409 is kept; archived cycles refuse edits in the handler; reviews refresh after a save', async () => {
  const doc = (title, items = [], extra = {}) => ({ schemaVersion: 2, activeCycleId: 'c-2', cycles: [
    { id: 'c-1', cycleTitle: 'Old cycle', northStar: 'Old', status: 'archived', startedAt: '2026-10-01', endedAt: '2026-10-28', reflection: 'Done', weeks: [{ id: 'w1', label: 'Week 1', items: [] }] },
    { id: 'c-2', cycleTitle: title, northStar: 'Ship it', status: 'active', startedAt: '2026-12-01', endedAt: null, reflection: '', weeks: [{ id: 'w1', label: 'Week 1', items }], ...extra },
  ] });
  let p1 = { cycles: doc('Cycle Two'), version: 'v1', status: 'ok', reviews: null };
  const puts = [];
  let gets = 0;
  let putReply = null;
  const impl = async (url, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${url}`;
    if (key === 'GET /api/projects') return jsonRes(200, stubProjects('p1'));
    if (key === 'GET /api/projects/p1/state') {
      gets++;
      return jsonRes(200, stubState('p1', { cycles: p1.cycles, cyclesVersion: p1.version, cyclesStatus: p1.status, reviews: p1.reviews }));
    }
    if (key === 'PUT /api/projects/p1/cycles') {
      const body = JSON.parse(opts.body);
      puts.push(body);
      if (putReply) { const r = putReply; putReply = null; return r; }
      const { expectedVersion, ...cycles } = body;
      p1 = { ...p1, cycles, version: 'v' + (puts.length + 1) };
      return jsonRes(200, { cycles: p1.cycles, cyclesVersion: p1.version, cyclesStatus: 'ok' });
    }
    return jsonRes(404, { error: 'no stub' });
  };
  const ui = await bootUi(impl, { storage: { 'p000-project': 'p1', 'p000-tab': 'cycles' } });
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');

  // 1) Another tab renamed the cycle AND added an outcome while my outcome was rejected: Retry keeps all three.
  const remote = doc('Renamed elsewhere', [{ id: 'theirs', title: 'Their outcome', done: false }]);
  putReply = jsonRes(409, { error: 'changed', cycles: remote, cyclesVersion: 'v50', cyclesStatus: 'ok' });
  app.mutate((x) => { x.cycles[1].weeks[0].items.push({ id: 'mine', title: 'My outcome', done: false }); });
  await until(() => app.S.cycleConflicts.p1, 'conflict kept');
  p1 = { ...p1, cycles: remote, version: 'v50' };
  canvas.byText('button', 'Retry my changes').click();
  await until(() => puts.length === 2, 'retried');
  assert.equal(puts[1].expectedVersion, 'v50');
  assert.equal(puts[1].cycles[1].cycleTitle, 'Renamed elsewhere', 'the other tab’s title survives');
  assert.deepEqual(puts[1].cycles[1].weeks[0].items.map((i) => i.id), ['theirs', 'mine'], 'both outcomes survive');
  // The pure merge: a field I changed wins, one only they changed stays theirs, my delete removes only that item.
  const base = doc('T', [{ id: 'a', title: 'A', done: false }, { id: 'b', title: 'B', done: false }]);
  const mine = doc('T', [{ id: 'a', title: 'A', done: true }], { northStar: 'My star' });
  const latest = doc('Their title', [{ id: 'a', title: 'A', done: false }, { id: 'b', title: 'B', done: false }, { id: 'c', title: 'C', done: false }]);
  const merged = app.mergeCyclesDoc(base, mine, latest);
  assert.equal(merged.skipped, 0);
  assert.deepEqual([merged.doc.cycles[1].cycleTitle, merged.doc.cycles[1].northStar], ['Their title', 'My star']);
  assert.equal(JSON.stringify(merged.doc.cycles[1].weeks[0].items.map((i) => [i.id, i.done])), JSON.stringify([['a', true], ['c', false]]));
  // An edit to a cycle that is archived on the server meanwhile is skipped and counted, never forced in.
  const archivedNow = doc('T');
  archivedNow.cycles[1].status = 'archived';
  assert.equal(app.mergeCyclesDoc(doc('T'), doc('Mine'), archivedNow).skipped, 1);

  // 2) An unreadable cycle file (409) keeps the rejected edit, shows recovery, and Retry keeps it while still unreadable.
  await until(() => !app.S.cycleConflicts.p1 && app.S.cycleSave.p1 === 'saved', 'retry saved');
  await app.loadState();
  putReply = jsonRes(409, { error: 'cycles file is not valid JSON', cycles: null, cyclesVersion: null, cyclesStatus: 'unreadable' });
  p1 = { ...p1, status: 'unreadable' };
  app.mutate((x) => { x.cycles[1].weeks[0].items.push({ id: 'kept', title: 'Kept while unreadable', done: false }); });
  await until(() => app.S.cycleConflicts.p1, 'unreadable 409 kept');
  assert.ok(app.S.cycleConflicts.p1.doc.cycles[1].weeks[0].items.some((i) => i.id === 'kept'));
  await ui.settle();
  const banner = () => canvas.find((n) => n.dataset['cycle-conflict'] === 'true');
  assert.match(banner().textContent, /could not be read safely/);
  const putsBefore = puts.length;
  banner().byText('button', 'Retry my changes').click();
  await ui.settle();
  assert.equal(puts.length, putsBefore, 'nothing is written over an unreadable file');
  assert.ok(app.S.cycleConflicts.p1, 'the edit is still kept');
  delete app.S.cycleConflicts.p1;
  p1 = { ...p1, status: 'ok' };
  await app.loadState();

  // 3) Archived cycle: a reflection conflict's Keep my draft is disabled AND its handler refuses (no PUT).
  app.S.viewCycleId = 'c-1';
  app.S.cycleDrafts['p1|c-1|reflection'] = { value: 'Sneaky edit', baseVersion: 'v0', baseValue: 'Something else' };
  app.renderCanvas();
  const keep = canvas.find((n) => n.dataset.conflict === 'reflection').byText('button', 'Keep my draft');
  assert.equal(keep.disabled, true);
  const n0 = puts.length;
  keep.click(); // the fake DOM still runs a disabled button's handler, so the handler itself must refuse
  await ui.settle();
  assert.equal(puts.length, n0, 'Keep my draft never changes an archived reflection');
  assert.ok(app.S.cycleDrafts['p1|c-1|reflection'], 'the draft itself is kept, not lost');
  delete app.S.cycleDrafts['p1|c-1|reflection'];

  // 4) Selected Cycle figures follow a save that changes cycle dates / status (+ New Cycle): state is re-read.
  app.S.viewCycleId = 'c-2';
  app.S.reviewMode = 'cycle';
  p1 = { ...p1, reviews: { byCycle: {} } };
  await app.loadState();
  assert.match(canvas.textContent, /Cycle has no dates yet/);
  const g0 = gets;
  p1 = { ...p1, reviews: { byCycle: { 'c-3': { totalRuns: 4, passCount: 3, failCount: 1, attempt1PassRate: 75, uniqueBranchesPassed: 3, verifiedMerges: 0, recentWins: [], rangeLabel: 'Dec 14 – Jan 10' } } } };
  canvas.byText('button', '+ New Cycle').click();
  await until(() => gets > g0 && app.S.state?.reviews?.byCycle?.['c-3'], 'state re-read after the cycle was created');
  await ui.settle();
  assert.doesNotMatch(canvas.textContent, /Cycle has no dates yet/);
  assert.match(canvas.textContent, /Dec 14 – Jan 10 · 4 runs/);
  assert.deepEqual(ui.errors, []);
});

// ───────── Brick 1: Calm Mirror — clickable metrics, honest Launch Engine, truthful Run Cards ─────────
const queueOf = (pending, extra = {}) => ({ pending, doneCount: 0, failedCount: 0, lastDigest: null, warnings: [], maxItems: 5, ...extra });
const qBrief = (i, over = {}) => ({ file: `0${i}-step.md`, title: `Step ${i}`, branch: `feat/step-${i}`, eligible: true, previewed: true, ...over });

test('[Brick 1] Developer View Mission Board metrics are native buttons: Open PRs / Needs Your Eye scroll to the exact Active target; Queued Next opens the Queue tab', async () => {
  const scrolled = [];
  FakeEl.prototype.scrollIntoView = function () { scrolled.push(this); };
  try {
    const active = [
      // A yellow PR card that is NOT counted by Needs Your Eye — and sits first on the Board.
      { timestamp: hoursAgo(1), branch: 'feat/unreviewed', verdict: 'PASS', title: 'Unreviewed PR', board: { mode: 'active', status: 'pr_unreviewed', pr: { number: 70, url: 'https://github.com/acme/app/pull/70', state: 'OPEN' } } },
      { timestamp: hoursAgo(2), branch: 'feat/real-failure', verdict: 'NEEDS_HUMAN', title: 'Real failure', issue: 'reviewer FAIL: RAW', board: { mode: 'active', status: 'needs_eye', pr: null } },
      { timestamp: hoursAgo(3), branch: 'feat/parked', verdict: 'STASHED', title: 'Parked work', board: { mode: 'active', status: 'parked', pr: null } },
    ];
    const history = [{ timestamp: hoursAgo(40), branch: 'feat/gone', verdict: 'PASS', title: 'Gone', board: { mode: 'closed', closedReason: 'closed_local', verifiedMerge: false } }];
    const st = stubState('p1', { activeRuns: active, historyRuns: history, runs: [...active, ...history], github: { status: 'ok' },
      boardSummary: { activeCount: 3, needsEyeCount: 2, readyCount: 0, openPrCount: 1, historyCount: 1 }, queue: queueOf([qBrief(1)]) });
    // Developer View keeps the clickable metrics (Founder View shows calm read-only counters — see the v2.7 tests).
    const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) }).impl, { dev: true });
    const { app, canvas } = ui;
    const metricBtn = (label) => canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label));
    for (const label of ['Open PRs / Ready', 'Needs Your Eye', 'Queued Next']) {
      const m = metricBtn(label);
      assert.equal(m.tagName, 'BUTTON', label + ' is a native button (Tab, Enter and Space work)');
      assert.equal(m.getAttribute('type'), 'button');
      assert.ok(m.classList.contains('metric-btn'));
    }
    assert.equal(metricBtn('Needs Your Eye').textContent, 'Needs Your Eye2');
    // Exactly the counted cards carry the marker; the unreviewed PR (also yellow) does not.
    assert.deepEqual(cardsIn(canvas).filter((c) => c.getAttribute('data-needs-eye') === 'true').map((c) => (c.textContent.includes('Real failure') ? 'failure' : 'parked')), ['failure', 'parked']);
    assert.equal(cardsIn(canvas)[0].classList.contains('warn'), true, 'a warn card precedes the real target');
    // From History: Needs Your Eye switches back to Active and lands on the real needs_eye card.
    canvas.byText('button', 'History & Archive (1)').click();
    assert.equal(app.S.boardView, 'history');
    metricBtn('Needs Your Eye').click();
    assert.equal(app.S.boardView, 'active');
    assert.match(scrolled.at(-1).textContent, /Real failure/);
    assert.doesNotMatch(scrolled.at(-1).textContent, /Unreviewed PR/);
    // Open PRs / Ready: back to Active, scrolled to the card list.
    canvas.byText('button', 'History & Archive (1)').click();
    metricBtn('Open PRs / Ready').click();
    assert.equal(app.S.boardView, 'active');
    assert.ok(scrolled.at(-1).classList.contains('cards'));
    // Queued Next: the Queue tab.
    metricBtn('Queued Next').click();
    assert.equal(app.S.tab, 'queue');
    assert.deepEqual(ui.errors, []);

    // Keyboard: each metric is reachable by Tab (no tabindex=-1, not disabled) and Enter / Space activate it.
    const kb = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) }).impl, { storage: { 'p000-tab': 'board' }, dev: true });
    const kbBtn = (label) => kb.canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label));
    for (const label of ['Open PRs / Ready', 'Needs Your Eye', 'Queued Next']) {
      assert.notEqual(kbBtn(label).getAttribute('tabindex'), '-1', label + ' stays in the Tab order');
      assert.equal(kbBtn(label).disabled, false);
    }
    // Enter on Needs Your Eye, from History: back to Active, on the real needs_eye card (never the unreviewed PR).
    kb.canvas.byText('button', 'History & Archive (1)').click();
    const before = scrolled.length;
    kbBtn('Needs Your Eye').press('Enter');
    assert.equal(kb.app.S.boardView, 'active');
    assert.equal(scrolled.length, before + 1);
    assert.match(scrolled.at(-1).textContent, /Real failure/);
    // Space on Open PRs / Ready, from History: back to Active, on the card list.
    kb.canvas.byText('button', 'History & Archive (1)').click();
    kbBtn('Open PRs / Ready').press(' ');
    assert.equal(kb.app.S.boardView, 'active');
    assert.ok(scrolled.at(-1).classList.contains('cards'));
    // Other keys do nothing.
    kbBtn('Queued Next').press('a');
    assert.equal(kb.app.S.tab, 'board');
    // Space on Queued Next: the Queue tab.
    kbBtn('Queued Next').press(' ');
    assert.equal(kb.app.S.tab, 'queue');
    // Enter on Queued Next from the Board again.
    kb.app.goTab('board');
    kbBtn('Queued Next').press('Enter');
    assert.equal(kb.app.S.tab, 'queue');
    // Control: the same key on a plain (non-button) element would NOT activate — the test harness is not a rubber stamp.
    let divClicks = 0;
    const div = new FakeEl('div');
    div.addEventListener('click', () => { divClicks++; });
    div.press('Enter');
    div.press(' ');
    assert.equal(divClicks, 0);
    assert.deepEqual(kb.errors, []);

    // Empty board: both Board metrics fall back to the Active / History switcher.
    const empty = stubState('p2', { activeRuns: [], historyRuns: [], runs: [], github: { status: 'ok' }, boardSummary: { activeCount: 0, needsEyeCount: 0, readyCount: 0, openPrCount: 0, historyCount: 0 } });
    const ui2 = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p2')), 'GET /api/projects/p2/state': () => jsonRes(200, empty) }).impl, { storage: { 'p000-tab': 'board' }, dev: true });
    const m2 = (label) => ui2.canvas.find((n) => n.classList.contains('metric') && n.textContent.startsWith(label));
    m2('Needs Your Eye').click();
    assert.ok(scrolled.at(-1).classList.contains('seg'));
    m2('Open PRs / Ready').click();
    assert.ok(scrolled.at(-1).classList.contains('seg'));
    // Styling: visible keyboard focus and a calm hover, in both themes (theme tokens only).
    const css = renderStudioHtml().match(/<style>([\s\S]*?)<\/style>/)[1];
    assert.match(css, /\.metric-btn:focus-visible \{ outline: 2px solid var\(--accent\)/);
    assert.match(css, /\.metric-btn:hover \{ background: var\(--elevated\); border-color: var\(--accent\); \}/);
    assert.match(css, /\.metric \.k \{[^}]*white-space: normal/);
  } finally {
    delete FakeEl.prototype.scrollIntoView;
  }
});

test('[Brick 1] Launch Engine: empty Gears 2–3 are blocked in render, updateJob and doLaunch; idle copy never says "press Run" while Run is disabled', async () => {
  let st = stubState('p1', { queue: queueOf([]) });
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st),
    'POST /api/projects/p1/launch': () => jsonRes(200, { job: { jobId: 'j1', mode: 'single', status: 'running', stage: 'sync', startedAt: hoursAgo(0), logTail: [] } }) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' }, dev: true }); // Launch Engine: Developer View
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const runBtn = () => canvas.find((n) => n.id === 'runbtn');
  const panel = () => canvas.find((n) => n.classList.contains('launcher-panel'));
  // Gear 1 with a fresh brief: Run enabled, the preview names the brief and its branch ABOVE the controls.
  assert.equal(runBtn().disabled, false);
  const kids = panel().children;
  const pre = kids.findIndex((n) => n.id === 'nextrunwrap' || n.classList.contains('nextrun'));
  assert.ok(pre >= 0 && pre < kids.findIndex((n) => n.classList.contains('controls')), 'preview sits above the Run controls');
  assert.match(kids[pre].textContent, /What will run next.*Next brief: A brief.*Branch: feat\/p1-brief/);
  assert.match(panel().textContent, /Pick a gear, then press Run\./);
  const br = canvas.find((n) => n.getAttribute('aria-label') === 'Gear 1 branch name');
  br.value = 'feat/typed';
  br.dispatch('input');
  assert.equal(canvas.find((n) => n.id === 'nextbranch').textContent, 'Branch: feat/typed', 'preview follows the branch Run will use');
  for (const gear of ['queue', 'mission']) {
    app.S.gear = gear;
    app.renderCanvas();
    assert.equal(runBtn().disabled, true, gear + ' blocked with an empty queue');
    assert.match(panel().textContent, /Ready to run once briefs are queued\./);
    assert.doesNotMatch(panel().textContent, /press Run/);
    assert.match(panel().textContent, /Waiting for queued briefs/);
    app.updateJob();
    assert.equal(runBtn().disabled, true, 'updateJob keeps it blocked');
    assert.doesNotMatch(panel().textContent, /press Run/);
    await app.doLaunch();
  }
  assert.equal(fx.calls.filter((c) => c.key.startsWith('POST ')).length, 0, 'a blocked gear never submits');
  // Gear 1 without a brief: the same calm, truthful idle line.
  st = stubState('p1', { project: { hasBuilderBrief: false, builderBriefTitle: null, builderBriefBranch: null }, queue: queueOf([]) });
  app.S.gear = 'single';
  await app.loadState();
  // Nothing to launch: the Launcher rests as a slim bar; open it by hand to read the idle copy.
  canvas.find((n) => n.id === 'launcher-toggle').click();
  assert.equal(runBtn().disabled, true);
  assert.match(panel().textContent, /Ready to run once a fresh brief is prepared\./);
  assert.match(panel().textContent, /Waiting for brief from Antigravity/);
  assert.match(panel().textContent, /Approve a brief with your Architect in Antigravity, then run it here\./);
  assert.doesNotMatch(panel().textContent, /press Run|\.handoff/);
  assert.deepEqual(ui.errors, []);
});

test('[Brick 1] Launch Engine preview for Gears 2–3 follows the runner contract: 5-brief cap, refused queue, malformed brief inside vs. beyond the batch', async () => {
  let st = stubState('p1', { queue: queueOf([1, 2, 3, 4, 5, 6, 7].map((i) => qBrief(i))) });
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' }, dev: true }); // Launch Engine: Developer View
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const preview = () => canvas.find((n) => n.classList.contains('nextrun'));
  const runBtn = () => canvas.find((n) => n.id === 'runbtn');
  const load = async (queue, gear = 'queue') => { st = stubState('p1', { queue }); app.S.gear = gear; await app.loadState(); };
  await load(st.queue);
  // Over the cap: exactly the first 5 (in name order), never all 7.
  assert.match(preview().textContent, /^Next batch: 5 briefs of 7 waiting/);
  assert.deepEqual(preview().findAll((n) => n.tagName === 'LI').map((n) => n.textContent), ['Step 1', 'Step 2', 'Step 3', 'Step 4', 'Step 5']);
  assert.match(preview().textContent, /2 more briefs wait for a later batch \(up to 5 run per batch\)/);
  assert.equal(runBtn().disabled, false);
  // A malformed brief past the cap is not parsed by the runner: the batch still runs.
  await load(queueOf([1, 2, 3, 4, 5, 6].map((i) => qBrief(i, i === 6 ? { title: '06-step.md', eligible: false } : {})), { warnings: ['06-step.md: bad frontmatter — the queue preflight will fail'] }), 'mission');
  assert.match(preview().textContent, /^Next batch: 5 briefs of 6 waiting/);
  assert.equal(runBtn().disabled, false);
  // A malformed brief INSIDE the batch: the runner's preflight stops the whole batch, so Run is blocked and says why.
  await load(queueOf([qBrief(1), qBrief(2, { title: '02-step.md', eligible: false })], { warnings: ['02-step.md: bad frontmatter — the queue preflight will fail'] }));
  assert.match(preview().textContent, /This batch will not start.*02-step\.md/);
  assert.equal(runBtn().disabled, true);
  assert.match(canvas.textContent, /Ready to run once the queued briefs above are fixed\./);
  await app.doLaunch();
  // A file the runner refuses to start on (symlink / secret-style / non-file) blocks every batch.
  await load(queueOf([qBrief(1)], { warnings: ['07-link.md: symlinked brief — the queue will refuse to start'] }), 'mission');
  assert.match(preview().textContent, /This batch will not start.*07-link\.md: symlinked brief/);
  assert.equal(runBtn().disabled, true);
  await app.doLaunch();
  assert.equal(fx.calls.filter((c) => c.key.startsWith('POST ')).length, 0, 'nothing is submitted for a refused batch');
  assert.deepEqual(ui.errors, []);
});

test('[Brick 1] Launch Engine never advertises a batch the runner rejects: refusal-only queue, unreadable brief, oversized 6th brief, Gear 2 branch rules', async () => {
  let st;
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st),
    'POST /api/projects/p1/launch': () => jsonRes(200, { job: { jobId: 'j1', mode: 'queue', status: 'running', stage: 'sync', startedAt: hoursAgo(0), logTail: [] } }) });
  st = stubState('p1', { queue: queueOf([]) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-project': 'p1' }, dev: true }); // Launch Engine: Developer View
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const preview = () => canvas.find((n) => n.classList.contains('nextrun'));
  const runBtn = () => canvas.find((n) => n.id === 'runbtn');
  const posts = () => fx.calls.filter((c) => c.key.startsWith('POST ')).length;
  // Real server crew for the queue (computed by the same function the server uses), so unverifiable batches are honest.
  const load = async (queue, gear) => {
    st = stubState('p1', { queue, crewByGear: crewByGearFor(null, queue) });
    app.S.gear = gear;
    app.S.launch.expanded = true;
    await app.loadState();
  };
  const blocked = async (gear, re, why) => {
    assert.equal(runBtn().disabled, true, why + ' (' + gear + '): Run disabled');
    assert.match(preview().textContent, re, why + ' (' + gear + '): preview names the real problem');
    assert.match(preview().textContent, /^This batch will not start/);
    assert.doesNotMatch(canvas.textContent, /press Run|No briefs are queued yet/);
    app.updateJob();
    assert.equal(runBtn().disabled, true, why + ': updateJob keeps it blocked');
    const n = posts();
    await app.doLaunch();
    assert.equal(posts(), n, why + ': doLaunch submits nothing');
  };

  // 1. Refusal-only queue: the server keeps symlinked / protected files out of `pending`, but the queue is NOT empty.
  for (const gear of ['queue', 'mission']) {
    await load(queueOf([], { warnings: ['01-link.md: symlinked brief — the queue will refuse to start', '.env.md: protected secret-style name — the queue will refuse to start'] }), gear);
    await blocked(gear, /The queue would refuse to start: 01-link\.md: symlinked brief/, 'refusal-only queue');
    assert.match(canvas.textContent, /Ready to run once the queued briefs above are fixed\./);
  }

  // 2. Unreadable FIRST brief, valid second: the runner lists it in name order and fails preflight, so the batch is blocked.
  for (const gear of ['queue', 'mission']) {
    await load(queueOf([qBrief(2)], { warnings: ['01-step.md: could not be read safely'] }), gear);
    await blocked(gear, /could not be read \(01-step\.md\)/, 'unreadable first brief');
    assert.doesNotMatch(preview().textContent, /Next batch/, 'the valid second brief is never advertised as the next batch');
  }
  // …but an unreadable brief past the 5-brief cap is not in this batch: Run stays available and the count is honest.
  await load(queueOf([1, 2, 3, 4, 5].map((i) => qBrief(i)), { warnings: ['06-step.md: could not be read safely'] }), 'queue');
  assert.equal(runBtn().disabled, false);
  assert.match(preview().textContent, /^Next batch: 5 briefs of 6 waiting/);
  assert.doesNotMatch(preview().textContent, /06-step\.md/);

  // 3. Oversized brief as the 6th (outside the batch): Run enabled, and no "it will not launch this batch" contradiction.
  const big = (i) => qBrief(i, { title: `0${i}-step.md`, branch: null, previewed: false });
  const bigWarn = (i) => `0${i}-step.md: larger than 2 MB — Studio cannot verify its models, so it will not launch this batch (run the queue from the terminal)`;
  await load(queueOf([1, 2, 3, 4, 5, 6].map((i) => (i === 6 ? big(6) : qBrief(i))), { warnings: [bigWarn(6)] }), 'queue');
  assert.equal(runBtn().disabled, false, 'an oversized brief outside the batch does not block it');
  assert.doesNotMatch(canvas.textContent, /will not launch this batch|too large for Studio/);
  assert.match(preview().textContent, /^Next batch: 5 briefs of 6 waiting/);
  await app.doLaunch();
  assert.equal(posts(), 1, 'the verified batch of 5 really launches');
  app.S.job = null;
  // …and the same oversized brief as the 5th (inside the batch): Run blocked, and the warning is shown.
  await load(queueOf([1, 2, 3, 4, 5].map((i) => (i === 5 ? big(5) : qBrief(i))), { warnings: [bigWarn(5)] }), 'queue');
  assert.equal(runBtn().disabled, true);
  assert.match(preview().textContent, /Heads up: 05-step\.md: larger than 2 MB/);
  await app.doLaunch();
  assert.equal(posts(), 1, 'an unverifiable batch submits nothing');

  // 4. Gear 2 branch rules: two briefs on one branch, or a brief on a protected branch, are refused by the runner.
  await load(queueOf([qBrief(1), qBrief(2, { branch: 'feat/step-1' })]), 'queue');
  await blocked('queue', /Step 1 and Step 2 both target feat\/step-1/, 'duplicate branch');
  await load(queueOf([qBrief(1, { branch: 'main' })]), 'queue');
  await blocked('queue', /Step 1 targets main, which is protected/, 'protected branch');
  await load(queueOf([qBrief(1, { branch: 'feat/bad..name' })]), 'queue');
  await blocked('queue', /invalid branch name/, 'invalid branch (..)');
  for (const bad of ['feat/bad:name', 'feat/bad~1', 'feat/bad^2', 'feat/bad?', 'feat/bad*', 'feat/bad[0]', 'feat/bad\\name', 'feat/bad@{0}', 'feat/a.lock', 'feat/.hidden', 'feat/trailing/', 'feat/trailing.']) {
    await load(queueOf([qBrief(1, { branch: bad })]), 'queue');
    await blocked('queue', /invalid branch name/, 'invalid branch (' + bad + ')');
  }
  // `@` is accepted by git check-ref-format --branch and the runner, so Gear 2 must not falsely reject it.
  await load(queueOf([qBrief(1, { branch: '@' })]), 'queue');
  assert.equal(runBtn().disabled, false, 'branch "@" is accepted by git check-ref-format --branch');
  // 5. Invalid model flags (`-bad`) in a queued brief block BOTH Gears 2 and 3; live model override inputs refresh Run & preview immediately.
  for (const gear of ['queue', 'mission']) {
    await load(queueOf([qBrief(1, { modelBuild: '-bad' })]), gear);
    await blocked(gear, /invalid build model \(-bad\)/, 'invalid brief model_build');
    await load(queueOf([qBrief(1, { modelReview: '-bad' })]), gear);
    await blocked(gear, /invalid review model \(-bad\)/, 'invalid brief model_review');
  }
  // Oversized brief inside batch: typing BOTH model overrides live enables Run and clears the unverifiable heads-up without losing focus.
  for (const gear of ['queue', 'mission']) {
    app.S.launch.modelBuild = '';
    app.S.launch.modelReview = '';
    await load(queueOf([big(1)], { warnings: [bigWarn(1)] }), gear);
    assert.equal(runBtn().disabled, true, gear + ': unverifiable oversized brief initially blocked');
    const mbIn = canvas.find((n) => n.getAttribute('aria-label') === 'Build model override');
    const mrIn = canvas.find((n) => n.getAttribute('aria-label') === 'Review model override');
    mbIn.value = 'claude-opus-5-5';
    mbIn.dispatch('input');
    assert.equal(runBtn().disabled, true, gear + ': one override alone is not enough');
    mrIn.value = 'gpt-6.3-astra';
    mrIn.dispatch('input');
    assert.equal(runBtn().disabled, false, gear + ': both valid overrides unlock Run live');
    assert.doesNotMatch(preview().textContent, /larger than 2 MB/, gear + ': stale oversized heads-up cleared live');
    assert.equal(canvas.find((n) => n.id === 'unverifiable-note').hidden, true, gear + ': unverifiable note hidden live');
    // Typing an invalid leading-dash override live re-blocks immediately.
    mbIn.value = '-bad';
    mbIn.dispatch('input');
    assert.equal(runBtn().disabled, true, gear + ': leading-dash override blocks Run live');
    assert.match(preview().textContent, /invalid build model \(-bad\)/);
  }
  app.S.launch.modelBuild = '';
  app.S.launch.modelReview = '';
  // Gear 3 sends every step to the one mission branch, so the same briefs are fine there.
  for (const queue of [queueOf([qBrief(1), qBrief(2, { branch: 'feat/step-1' })]), queueOf([qBrief(1, { branch: 'main' })]), queueOf([qBrief(1, { branch: 'feat/bad:name' })])]) {
    await load(queue, 'mission');
    assert.equal(runBtn().disabled, false, 'Gear 3 overrides per-brief branches');
    assert.match(preview().textContent, /^Next batch:/);
  }
  // A duplicate past the 5-brief cap is not in this batch, so Gear 2 still runs.
  await load(queueOf([1, 2, 3, 4, 5, 6].map((i) => qBrief(i, i === 6 ? { branch: 'feat/step-1' } : {}))), 'queue');
  assert.equal(runBtn().disabled, false);
  assert.deepEqual(ui.errors, []);
});

test('[Brick 1] Run Cards: Ran / Took on receipts, Updated on PR-only cards, no fake time on stash-only cards; honest parked note; calm inspector headings', async () => {
  const active = [
    { timestamp: hoursAgo(3), branch: 'feat/receipt', verdict: 'NEEDS_HUMAN', title: 'Receipt run', rounds: 2, max_rounds: 2, duration_ms: 1475000, issue: 'reviewer FAIL: RAW', board: { mode: 'active', status: 'needs_eye', pr: null } },
    { timestamp: hoursAgo(1), branch: 'feat/pr-only', verdict: null, title: 'Hand-made PR', board: { mode: 'active', status: 'pr_open', kind: 'pr', pr: { number: 61, url: 'https://github.com/acme/app/pull/61', state: 'OPEN' } } },
    { timestamp: null, branch: 'feat/stash-only', verdict: null, title: 'Stashed work', board: { mode: 'active', status: 'parked', kind: 'stash', pr: null } },
  ];
  const st = stubState('p1', { activeRuns: active, historyRuns: [], runs: active, github: { status: 'ok' }, boardSummary: { activeCount: 3, needsEyeCount: 2, readyCount: 0, openPrCount: 1, historyCount: 0 } });
  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) }).impl);
  const card = (t) => cardsIn(ui.canvas).find((c) => c.textContent.includes(t)).visibleText(false);
  assert.match(card('Receipt run'), /Ran 3h ago · Took 24m 35s · Attempt 2 of 2/);
  assert.match(card('Hand-made PR'), /Updated 1h ago/);
  assert.doesNotMatch(card('Hand-made PR'), /\bRan\b/);
  assert.doesNotMatch(card('Stashed work'), /\bRan\b|Took|Updated/);
  assert.match(card('Stashed work'), /Unfinished work from an earlier queue run is still parked in a local Git stash on feat\/stash-only\. Review or resolve the branch in Git to move it to History\./);
  // v2.7: the 1-click Architect prompt is a Developer View power tool — Founder View stays calm.
  assert.doesNotMatch(card('Stashed work'), /Copy Fix Prompt for Architect/, 'Founder View hides the fix-prompt button');
  assert.match(cardsIn(ui.canvas).find((c) => c.textContent.includes('Stashed work')).visibleText(true), /Copy Fix Prompt for Architect/, 'Developer View: a parked card hands the Architect a 1-click prompt');
  assert.doesNotMatch(card('Stashed work'), /git stash (apply|pop|drop)/, 'no raw Git homework, no Git promises');
  const insp = ui.$('insp').textContent;
  assert.match(insp, /WHERE THIS PROJECT STANDS/);
  assert.match(insp, /from STATUS\.md/);
  assert.doesNotMatch(insp, /PROJECT SNAPSHOT/);
  assert.match(insp, /NEXT PRIORITY/);
  assert.doesNotMatch(insp, /COFFEE BRIEF|FROM TASKS\.MD/);
  assert.deepEqual(ui.errors, []);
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

test('studio UI (real script): Browse… shows only when supported, registers the picked folder, stays quiet on cancel, and typing still works', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  const typed = path.join(base, 'typed');
  fs.mkdirSync(typed);
  const picks = [];
  const s = await startStudio({ configPath: path.join(base, 'p.json'), env, pickFolder: async () => picks.shift() });
  const ui = await bootUi(fetchVia(s.call));
  const btn = ui.$('browsebtn');
  assert.equal(ui.app.S.pickerSupported, true);
  assert.equal(btn.hidden, false, 'Browse… is visible when the server supports the picker');

  // Cancel: no toast, button re-enabled, nothing registered.
  picks.push({ cancelled: true });
  btn.click();
  await ui.settle();
  assert.equal(ui.toastEl.textContent, '');
  assert.equal(btn.disabled, false);
  assert.equal(btn.textContent, 'Browse…');
  assert.equal(ui.app.S.projects.length, 0);

  // Pick → registered, selected, standard toast.
  picks.push({ path: `${repo}/` });
  btn.click();
  assert.equal(btn.disabled, true, 'disabled while the picker is open');
  assert.equal(btn.textContent, 'Picking…');
  await until(() => ui.app.S.projects.length === 1 && !btn.disabled, 'picked project registered');
  assert.match(ui.toastEl.textContent, /Added Alpha Project/);
  assert.equal(ui.app.S.activeId, projectId(repo));

  // A picked folder that is not a valid project → friendly error, nothing added.
  picks.push({ path: path.join(base, 'does-not-exist') });
  btn.click();
  await until(() => /Could not add project/.test(ui.toastEl.textContent) && !btn.disabled, 'friendly validation error');
  assert.equal(ui.app.S.projects.length, 1);
  // The picked path stays in the field and + Add is ready for a retry (never a dead button after a failed pick).
  assert.equal(ui.$('addpath').value, path.join(base, 'does-not-exist'));
  assert.equal(ui.$('addbtn').disabled, false);
  assert.equal(ui.$('addbtn').title, 'Add this project folder');

  // Manual typing fallback still registers.
  ui.$('addpath').value = typed;
  ui.$('addform').dispatch('submit');
  await until(() => ui.app.S.projects.length === 2, 'typed project registered');
  assert.match(ui.toastEl.textContent, /Added typed/);
  assert.deepEqual(ui.errors, []);

  // pickerSupported false → hidden; typing still works there too.
  const none = await startStudio({ configPath: path.join(base, 'q.json'), env, pickFolder: null });
  const ui2 = await bootUi(fetchVia(none.call));
  assert.equal(ui2.$('browsebtn').hidden, true);
  ui2.$('addpath').value = typed;
  ui2.$('addform').dispatch('submit');
  await until(() => ui2.app.S.projects.length === 1, 'typed project registered without the picker');
});

// ───────── Brick 3: Calm Mirror — split-screen Kaizen, Cycles, Queue & Guide ─────────

test('[Brick 3] fmtBuilderModel formats both short aliases and the full model IDs the runner logs', async () => {
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) });
  const { app, errors } = await bootUi(fx.impl);
  for (const [slug, want] of [['opus', 'Claude Opus 5.5'], ['claude-opus-5-5', 'Claude Opus 5.5'], [' CLAUDE-OPUS-5-5 ', 'Claude Opus 5.5'],
    ['sonnet', 'Claude Sonnet'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['fable', 'Claude Fable 5.2'], ['claude-fable-5-2', 'Claude Fable 5.2'],
    ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'], [null, 'Claude (auto)'], ['auto', 'Claude (auto)'], ['custom-x', 'custom-x']]) {
    assert.equal(app.fmtBuilderModel(slug), want, String(slug));
  }
  for (const [slug, want] of [['gpt-6.3-astra', 'GPT-6.3 Astra (High)'], ['gpt-6.3-astra-20261211', 'GPT-6.3 Astra (High)'],
    [' GPT-6.3-ASTRA-2026-12-11 ', 'GPT-6.3 Astra (High)'], ['gpt-6.2-astra', 'GPT-6.2 Astra'], ['gpt-6.2-astra-20261115', 'GPT-6.2 Astra'],
    ['gpt-5.6-luna', 'GPT-5.6 Luna'], ['gpt-5.6-luna-20261101', 'GPT-5.6 Luna'], [null, 'Codex (auto)'], ['auto', 'Codex (auto)'], ['custom-r', 'custom-r']]) {
    assert.equal(app.fmtReviewerModel(slug), want, String(slug));
  }
  assert.deepEqual(errors, []);
});

test('[Brick 3] Kaizen Founder View vs Developer View: recorded model names, legacy-only and mixed drift, renewal details, estimated vs logged audits', async () => {
  const legacyDrift = 'builder ((not recorded)): whole-run Round-1 pass rate dropped 80% → 20% (5 older vs 5 recent runs)';
  const realDrift = 'reviewer (gpt-6.3-astra-20261211): end-to-end median duration jumped 1m 0s → 3m 0s';
  const base = {
    ...kaizenStub('7d', 6),
    pairings: [
      { model: 'claude-opus-5-5 → gpt-6.3-astra', runs: 5, pass: 4, round1_rate: 60, hard_stops: 1, median_duration_ms: 120000 },
      { model: 'claude-fable-5-2-20261201 → gpt-6.3-astra-20261211', runs: 3, pass: 3, round1_rate: 100, hard_stops: 0, median_duration_ms: 90000 },
    ],
    planner: { total_reviews: 3, approved: 2, revised: 1, errors: 0, traps_caught: 1, by_model: [
      { model: 'gpt-6.3-astra', reviews: 1, approved: 1, revised: 0, errors: 0, blockers: 0 },
      { model: 'gpt-6.3-astra-20261211', reviews: 2, approved: 1, revised: 1, errors: 0, blockers: 1 },
    ] },
    drift_alerts: [legacyDrift],
    prune_check: { layer1_lines: 150, layer1_limit: 200, custom_rule_blocks: 4, stale_custom_files: [], stale_days: 30, warnings: [],
      unverified_custom_files: [{ file: 'AGENTS.md', custom_blocks: 2 }, { file: 'CLAUDE.md', custom_blocks: 1 }] },
    milestone_audit: { commits: 52, threshold: 50, due: true, last_audit: { source: 'commit', sha: 'abc1234', subject: 'audit sweep', date: '2026-12-01T00:00:00Z' } },
  };
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1', { kaizen: base })) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-tab': 'kaizen' } });
  await until(() => ui.app.S.state, 'state');
  const founder = () => ui.canvas.visibleText(false);
  const dev = () => ui.canvas.visibleText(true);
  const calm = /No significant change detected \(models need 6\+ dated runs to assess drift\)\./;

  // Model Track Record: human names for the founder (incl. dated logged IDs), raw logged IDs for the developer.
  assert.match(founder(), /Model Track Record/);
  assert.match(founder(), /First-try pass rates for each Builder and Reviewer pair\./);
  assert.match(founder(), /Claude Opus 5\.5 → GPT-6\.3 Astra/);
  assert.match(founder(), /Claude Fable 5\.2 → GPT-6\.3 Astra/);
  assert.doesNotMatch(founder(), /claude-opus-5-5|claude-fable-5-2-20261201|gpt-6\.3-astra/);
  assert.match(dev(), /claude-opus-5-5 → gpt-6\.3-astra/);
  assert.match(dev(), /claude-fable-5-2-20261201 → gpt-6\.3-astra-20261211/);

  // Pre-Build Plan Reviews: friendly names for the founder, distinct raw snapshot IDs preserved for the developer.
  assert.match(founder(), /GPT-6\.3 Astra: 1 checked · 0 changes requested · 0 blockers/);
  assert.match(founder(), /GPT-6\.3 Astra: 2 checked · 1 changes requested · 1 blocker/);
  assert.match(dev(), /gpt-6\.3-astra: 1 checked · 0 changes requested · 0 blockers/);
  assert.match(dev(), /gpt-6\.3-astra-20261211: 2 checked · 1 changes requested · 1 blocker/);

  // Legacy-only drift: Founder View is calm; Developer View keeps the legacy alert word for word.
  assert.match(founder(), calm);
  assert.doesNotMatch(founder(), /not recorded|Heads-up/);
  assert.ok(dev().includes(legacyDrift));
  assert.doesNotMatch(dev(), calm, 'Developer View shows the real alert instead of the calm note');

  // Renewals: one calm count for the founder (2 + 1 blocks), every per-file Tony Bui line for the developer.
  assert.match(founder(), /Rules Checkup/);
  assert.match(founder(), /Core rules: 150 \/ 200 lines/);
  assert.match(founder(), /3 project rules are due for a quick check-in/);
  assert.doesNotMatch(founder(), /Tony Bui|Rule Hygiene|AGENTS\.md/);
  assert.match(dev(), /AGENTS\.md — Tony Bui renewal rule/);
  assert.match(dev(), /CLAUDE\.md — Tony Bui renewal rule/);

  // Estimated, due audit: a calm jargon-free note for the founder; the full Tier 3 text for the developer.
  assert.match(founder(), /A deeper whole-project review is due before your next release\./);
  assert.doesNotMatch(founder(), /Tier 3|dual-vendor|commits on HEAD|estimated from commit history/);
  assert.match(dev(), /Tier 3 Milestone Audit/);
  assert.match(dev(), /52 \/ 50 commits on HEAD since last dual-vendor sweep \(commit abc1234 "audit sweep".*\(estimated from commit history\)/);

  // Mixed drift (dated reviewer ID) + a logged, not-yet-due audit.
  ui.app.S.kaizenData = { ...base, drift_alerts: [legacyDrift, realDrift], milestone_audit: { commits: 3, threshold: 50, due: false, last_audit: { source: 'log', sha: 'def5678', date: '2026-12-10T00:00:00Z' } } };
  ui.app.renderCanvas();
  assert.match(founder(), /Reviewer · GPT-6\.3 Astra: end-to-end median duration jumped 1m 0s → 3m 0s/);
  assert.doesNotMatch(founder(), /gpt-6\.3-astra-20261211/);
  assert.doesNotMatch(founder(), /not recorded/);
  assert.doesNotMatch(founder(), calm, 'a real alert is never hidden behind the calm note');
  assert.ok(dev().includes(realDrift) && dev().includes(legacyDrift));
  assert.doesNotMatch(founder(), /deeper whole-project review|Tier 3/);
  assert.match(dev(), /3 \/ 50 commits on HEAD since last dual-vendor sweep \(logged sweep at def5678/);
  assert.doesNotMatch(dev(), /estimated from commit history/);

  // No drift alerts at all: the calm note shows in both views.
  ui.app.S.kaizenData = { ...base, drift_alerts: [] };
  ui.app.renderCanvas();
  assert.match(founder(), calm);
  assert.match(dev(), calm);
  assert.deepEqual(ui.errors, []);
});

test('[Brick D] Kaizen CUSUM-only drift: a recorded model surfaces as Heads-up (never the calm note); legacy CUSUM stays Developer-only', async () => {
  const msg = 'builder (claude-opus-5-5): CUSUM change-point drift in Round-1 pass rate (100% baseline → 20% recent, S=2.7 ≥ 2)';
  const legacyMsg = 'reviewer ((not recorded)): CUSUM change-point drift in Round-1 pass rate (100% baseline → 0% recent, S=2.7 ≥ 2)';
  const base = { ...kaizenStub('7d', 8), drift_alerts: [], cusum_alerts: [{ seat: 'builder', model: 'claude-opus-5-5', metric: 'round1_pass', message: msg }] };
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1', { kaizen: base })) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-tab': 'kaizen' } });
  await until(() => ui.app.S.state, 'state');
  const founder = () => ui.canvas.visibleText(false);
  const dev = () => ui.canvas.visibleText(true);
  const calm = /No significant change detected/;
  assert.match(founder(), /Heads-up/);
  assert.match(founder(), /Builder · Claude Opus 5\.5: CUSUM change-point drift in Round-1 pass rate \(100% baseline → 20% recent/);
  assert.doesNotMatch(founder(), /claude-opus-5-5/);
  assert.doesNotMatch(founder(), calm);
  assert.ok(dev().includes(msg), 'Developer View keeps the raw model ID');
  assert.doesNotMatch(dev(), calm);

  // A legacy (not recorded) CUSUM alert alone: calm for the founder, Legacy row for the developer.
  ui.app.S.kaizenData = { ...base, cusum_alerts: [{ seat: 'reviewer', model: '(not recorded)', metric: 'round1_pass', message: legacyMsg }] };
  ui.app.renderCanvas();
  assert.match(founder(), calm);
  assert.doesNotMatch(founder(), /Heads-up|not recorded/);
  assert.ok(dev().includes(legacyMsg));
  assert.deepEqual(ui.errors, []);
});

test('[Brick 3] real server: Kaizen counts post-approval failures and pre-review stops honestly; Queue Parked counts a no-stash archived brief', async () => {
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
  const ui = await bootUi(fetchVia(call), { dev: true }); // the Queue tab is Developer View only
  const { app, canvas } = ui;
  await until(() => app.S.state, 'first state load');
  const metrics = () => Object.fromEntries(canvas.findAll((n) => n.classList.contains('metric')).map((x) => [x.children[0].textContent, x.children[1].textContent]));

  app.goTab('kaizen');
  await until(() => canvas.find((n) => n.getAttribute?.('data-kaizen-window')), 'kaizen report');
  // 5 runs = 1 approved + 1 failed after approval + 1 stopped before review + 1 caught + 1 declined: never conflated.
  assert.deepEqual(metrics(), { 'CLI Runs Logged': '5', 'Approved Runs': '1', 'Caught by Reviewer': '1' });
  const founder = canvas.visibleText(false);
  assert.match(founder, /1 approved on the first try · 1 stopped before review · 1 failed after approval · 1 declined by the Reviewer · 5 runs logged overall/);
  assert.match(founder, /early stops and post-approval failures not included/);
  assert.match(founder, /CLI-logged Gear runs only, not manual PRs/);
  assert.match(founder, /Claude Opus 5\.5 → GPT-6\.3 Astra/);
  assert.doesNotMatch(founder, /claude-opus-5-5/);

  app.goTab('queue');
  assert.deepEqual(metrics(), { Waiting: '2', Running: '0', Parked: '1' });
  const parked = canvas.findAll((n) => n.classList.contains('metric')).find((x) => x.children[0].textContent === 'Parked');
  assert.equal(parked.children[2].textContent, 'Stopped briefs archived in queue/failed/');
  assert.doesNotMatch(canvas.visibleText(false), /stash/i, 'Founder View never claims a parked brief was stashed');
  assert.deepEqual(ui.errors, []);
});

test('[Brick 3] split-screen CSS: Kaizen text keeps a 200px basis so badges wrap; North Star stacks full-width on narrow screens; Guide keeps its structure', async () => {
  const html = renderStudioHtml();
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.match(css, /\.krow > \.grow \{ flex: 1 1 200px; min-width: 0;/);
  assert.match(css, /\.krow \.kstats \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.nslabel \{ display: flex; flex-wrap: wrap;/);
  const narrow = css.split('@media (max-width: 760px)')[1];
  assert.match(narrow, /\.nslabel \{ flex-direction: column; align-items: stretch; \}/);
  assert.match(narrow, /\.nslabel \.field \{[^}]*width: 100%;/);

  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) });
  const ui = await bootUi(fx.impl, { storage: { 'p000-tab': 'cycles' } });
  await until(() => ui.app.S.state, 'state');
  const ns = ui.canvas.find((n) => n.id === 'cy-northstar');
  assert.deepEqual([ns.tagName, ns.getAttribute('rows'), ns.getAttribute('maxlength')], ['TEXTAREA', '2', '300']);
  assert.match(ui.canvas.textContent, /missions done/);
  assert.ok(ui.canvas.find((n) => n.getAttribute?.('aria-label') === 'Add mission to Week 1'));
  ui.app.goTab('guide');
  const cards = ui.canvas.findAll((n) => n.classList.contains('guide-card'));
  assert.deepEqual(cards.map((c) => c.id), ['guide-start', 'guide-crew', 'guide-board', 'guide-launch', 'guide-cycles', 'guide-sync']);
  for (const c of cards) {
    assert.deepEqual(c.findAll((n) => n.tagName === 'DT').map((n) => n.textContent), ['What it is', 'When to use it', 'What changes', 'If something goes wrong']);
    for (const dd of c.findAll((n) => n.tagName === 'DD')) assert.equal(dd.textContent.split(/(?<=[.!?])\s+(?=[A-Z])/).length, 1, 'one sentence: ' + dd.textContent);
  }
  // Parked is honest: only briefs archived in queue/failed/ count; hard stops and linked-mission failures stay queued.
  const sync = cards.find((c) => c.id === 'guide-sync').textContent;
  assert.match(sync, /Only stopped briefs archived in queue\/failed\/ count as Parked/);
  assert.match(sync, /hard stops and linked-mission failures stay in the queue/);
  assert.doesNotMatch(sync, /Stopped queue briefs are parked/);
  assert.deepEqual(ui.errors, []);
});

// ── v2.6 Brick 1: honest allowlisted Sync reasons + Kaizen-aligned cycle metrics ──

test('v2.6 sanitizedGitEnv: strips repo/index/config-injection overrides (case-insensitively), keeps hermetic config isolation', () => {
  const out = sanitizedGitEnv({
    PATH: '/usr/bin', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/idx', GIT_OBJECT_DIRECTORY: '/o',
    GIT_CONFIG_PARAMETERS: "'core.pager=evil'", GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.pager', git_config_value_0: 'evil',
    GIT_CONFIG_GLOBAL: '/hermetic/gitconfig', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test',
  });
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'git_config_value_0']) {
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

// ───────── v2.6 Brick 2: real Founder UX — branding, actionable cards, + Add, honest Sync, Kaizen that acts, Cycles ─────────
const RAW_MARKERS = /RAW_|stderr|fatal:|javascript:|file:|pull\/7\b|Tier 3|dual-vendor sweep/i;
// A fake clipboard world: async Clipboard API (ok / rejecting / missing) plus a document.body + execCommand fallback.
function clipboardWorld(ui, { api = 'ok', exec = true } = {}) {
  const w = { apiCalls: [], appended: [], removed: [], execCalls: [] };
  ui.sandbox.navigator.clipboard = api === 'missing' ? undefined : {
    writeText: (t) => { w.apiCalls.push(t); return api === 'ok' ? Promise.resolve() : Promise.reject(new Error('NotAllowedError')); },
  };
  ui.sandbox.document.body = exec === 'nobody' ? undefined : {
    appendChild: (el) => { w.appended.push(el); el.remove = () => w.removed.push(el); el.select = () => {}; return el; },
  };
  ui.sandbox.document.execCommand = exec === 'nobody' || exec === 'missing' ? undefined : (cmd) => { w.execCalls.push(cmd); return exec === true; };
  return w;
}
const buttonsBy = (root, action) => root.findAll((n) => n.tagName === 'BUTTON' && n.dataset.action === action);
const reviewBucket = (over = {}) => ({ offset: 0, label: 'Last 7 days', rangeLabel: '', windowDays: 7, scope: 'window', totalRuns: 0, passCount: 0, uniqueBranchesPassed: 0,
  verifiedMerges: 0, failCount: 0, attempt1PassRate: null, recentWins: [], ...over });

test('[v2.6 Brick 2] standalone navbar: Mission Studio brand + active project pill + dynamic document.title; PR #65 brand seams untouched', async () => {
  const html = renderStudioHtml();
  assert.match(html, /<div class="brand"><span class="mark" aria-hidden="true"><svg[\s\S]*?<\/svg><\/span><span class="bname">Mission Studio<\/span><\/div>/);
  assert.doesNotMatch(html, /<span class="bname">Project 000<\/span>|<span class="sub">· Mission Studio<\/span>/);
  assert.match(html, /<h1 id="ptitle" class="projpill">Loading…<\/h1><span id="pver" class="badge" hidden><\/span><span id="pbranch" class="badge mono dev-only"><\/span>/);
  // PR #65 owns the brand mark CSS, BRAND_SVG and the static <title>: all still present here, never rewritten by this brick.
  assert.match(html, /<title>Project 000 · Mission Studio<\/title>/);
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.match(css, /\.brand \.mark \{ width: \d+px; height: \d+px;/);
  assert.match(css, /\.projpill \{[^}]*background: var\(--elevated\);[^}]*border-radius: 999px;[^}]*text-overflow: ellipsis;[^}]*max-width: 100%;/);
  assert.match(css, /\.top \.brand \.sub, \.top \.brand \.bname, #toggle-rail, #osupd \{ display: none; \}/, 'narrow screens keep #ptitle, drop the brand text');
  assert.match(css, /\.insp-h4 \.src-tag \{[^}]*color: var\(--muted\);/);
  assert.match(css, /\.card \.foot \{ flex-wrap: wrap; \}/);
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML/);

  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) }).impl);
  assert.equal(ui.$('ptitle').textContent, 'Project p1');
  assert.equal(ui.sandbox.document.title, 'Project p1 · Mission Studio');
  const empty = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, { projects: [] }) }).impl);
  assert.equal(empty.$('ptitle').textContent, 'No project selected');
  assert.equal(empty.sandbox.document.title, 'Mission Studio');
  assert.deepEqual([...ui.errors, ...empty.errors], []);
});

test('[v2.6 Brick 2] [S0] Needs Your Eye + Work Parked: Copy Fix Prompt for Architect copies curated text only (no raw issue / blockers / unvalidated links)', async () => {
  const active = [
    { timestamp: hoursAgo(2), branch: 'feat/eye', verdict: 'NEEDS_HUMAN', title: 'Eye run', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: RAW_ISSUE stderr fatal: boom',
      last_blockers: 'RAW_BLOCKERS', pr_url: 'https://github.com/acme/app/pull/7', board: { mode: 'active', status: 'needs_eye', pr: { number: 9, url: null, state: 'OPEN' } } },
    { timestamp: null, branch: 'feat/parked', verdict: null, title: 'Stashed work', issue: 'RAW_STASH_TRACE', board: { mode: 'active', status: 'parked', kind: 'stash', pr: null } },
    { timestamp: hoursAgo(1), branch: 'feat/js', verdict: 'BUILDER_ERROR', title: 'Unsafe link run', issue: 'RAW_BUILDER fatal: x', pr_url: 'javascript:alert(1)' },
    { timestamp: hoursAgo(1), branch: 'feat/ok', verdict: 'PASS', title: 'Ready run', pr_url: 'https://github.com/acme/app/pull/12', board: { mode: 'active', status: 'ready', pr: { number: 12, url: 'https://github.com/acme/app/pull/12', state: 'OPEN' } } },
  ];
  const st = stubState('p1', { activeRuns: active, historyRuns: [], runs: active, github: { status: 'ok' }, boardSummary: { activeCount: 4, needsEyeCount: 3, readyCount: 1, openPrCount: 2, historyCount: 0 } });
  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, st) }).impl);
  const card = (t) => cardsIn(ui.canvas).find((c) => c.textContent.includes(t));
  for (const t of ['Eye run', 'Stashed work', 'Unsafe link run']) {
    assert.equal(buttonsBy(card(t), 'copy-fix-prompt').length, 1, t + ': one copy button');
    // v2.7 Calm Cockpit: a Developer View power tool — hidden in Founder View, still one click away in Developer View.
    assert.doesNotMatch(card(t).visibleText(false), /Copy Fix Prompt for Architect/, t + ': hidden in Founder View');
    assert.ok(buttonsBy(card(t), 'copy-fix-prompt')[0].classList.contains('dev-only'), t + ': marked dev-only');
    assert.match(card(t).visibleText(true), /Copy Fix Prompt for Architect/, t + ': visible in Developer View');
    assert.equal(buttonsBy(card(t), 'copy-fix-prompt')[0].getAttribute('type'), 'button');
  }
  assert.equal(buttonsBy(card('Ready run'), 'copy-fix-prompt').length, 0, 'calm Ready cards carry no fix prompt');
  assert.doesNotMatch(card('Stashed work').visibleText(false), /git stash (apply|pop|drop)/);

  const w = clipboardWorld(ui);
  buttonsBy(card('Eye run'), 'copy-fix-prompt')[0].click();
  await ui.settle();
  const eye = w.apiCalls[0];
  assert.match(eye, /^Project: Project p1$/m);
  assert.match(eye, /^Branch: feat\/eye$/m);
  assert.match(eye, /^Status on the Mission Board: Needs Your Eye$/m);
  assert.match(eye, /The Reviewer found problems that still need fixing\. Nothing was merged\./);
  assert.match(eye, /Inspect this branch and latest run receipt read-only, explain the root cause in plain English, and propose the cleanest next brick or fix\./);
  assert.doesNotMatch(eye, RAW_MARKERS, 'never the raw issue, blockers, or the OLD receipt link of a reconciled replacement PR');
  assert.doesNotMatch(eye, /Pull request:/, 'a reconciled PR without a URL never inherits the receipt link');
  assert.match(ui.toastEl.textContent, /Copied prompt for Architect.*Paste it into Antigravity/);

  buttonsBy(card('Stashed work'), 'copy-fix-prompt')[0].click();
  await ui.settle();
  assert.match(w.apiCalls[1], /Unfinished work from a queue run is parked in a local Git stash on this branch\./);
  assert.match(w.apiCalls[1], /Inspect the parked stash and branch read-only, tell me whether this work is still needed or obsolete/);
  assert.match(w.apiCalls[1], /^Branch: feat\/parked$/m);
  assert.doesNotMatch(w.apiCalls[1], RAW_MARKERS);
  buttonsBy(card('Unsafe link run'), 'copy-fix-prompt')[0].click();
  await ui.settle();
  assert.match(w.apiCalls[2], /The Builder hit a tool problem before finishing/);
  assert.doesNotMatch(w.apiCalls[2], RAW_MARKERS, 'a javascript: link never reaches the clipboard');

  // Direct builder checks: only prOf()-validated https links; file: / javascript: dropped; validated board link kept.
  const fp = (r) => ui.app.buildFixPrompt(r, { name: 'Acme' });
  assert.doesNotMatch(fp({ branch: 'b', verdict: 'NEEDS_HUMAN', pr_url: 'file:///etc/passwd' }), /file:|Pull request:/);
  assert.match(fp({ branch: 'b', verdict: 'NEEDS_HUMAN', pr_url: 'https://github.com/a/b/pull/1', board: { status: 'needs_eye', pr: { number: 3, url: 'https://github.com/a/b/pull/3', state: 'OPEN' } } }),
    /^Pull request: https:\/\/github\.com\/a\/b\/pull\/3$/m);
  // Whole-URL validation: embedded whitespace / newlines / trailing diagnostics never reach the clipboard.
  for (const bad of ['https://github.com/a/b/pull/1\nRAW_DIAGNOSTIC fatal: x', 'https://github.com/a/b/pull/1 RAW_DIAGNOSTIC', 'https://github.com/a/b/pull/1\tRAW_DIAGNOSTIC',
    'https://github.com/a/b/pull/1RAW_DIAGNOSTIC', 'https://github.com/a/b/pull/1?x=RAW_DIAGNOSTIC', 'https://gith ub.com/a/b/pull/1', 'http://github.com/a/b/pull/1']) {
    for (const r of [{ branch: 'b', verdict: 'NEEDS_HUMAN', pr_url: bad }, { branch: 'b', verdict: 'NEEDS_HUMAN', board: { status: 'needs_eye', pr: { number: 9, url: bad, state: 'OPEN' } } }]) {
      const out = fp(r);
      assert.doesNotMatch(out, /RAW_DIAGNOSTIC|fatal:|Pull request:/, JSON.stringify(bad));
      assert.equal(out.split('\n').length, 6, 'no injected lines (Project, Branch, Status, What happened, blank, ask)');
    }
  }
  assert.match(fp({ branch: 'b', verdict: 'NEEDS_HUMAN', pr_url: 'https://github.com/a/b/pull/12/' }), /^Pull request: https:\/\/github\.com\/a\/b\/pull\/12\/$/m);
  assert.match(fp({ verdict: 'NEEDS_HUMAN' }), /^Branch: \(not recorded\)$/m);
  assert.match(ui.app.buildFixPrompt({ verdict: 'NEEDS_HUMAN' }, null), /^Project: this project$/m);
  assert.deepEqual(ui.errors, []);
});

test('[v2.6 Brick 2] copyText: Clipboard API success, rejection → execCommand fallback (textarea cleaned up), total failure → error toast (never silent)', async () => {
  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) }).impl);
  let w = clipboardWorld(ui, { api: 'ok' });
  assert.equal(await ui.app.copyText('hello', 'Copied A', 'plain A'), true);
  assert.deepEqual([w.apiCalls, w.execCalls, w.appended.length], [['hello'], [], 0]);
  assert.match(ui.toastEl.textContent, /Copied A/);

  w = clipboardWorld(ui, { api: 'reject', exec: true });
  assert.equal(await ui.app.copyText('fallback text', 'Copied B', 'plain B'), true);
  assert.deepEqual(w.execCalls, ['copy']);
  assert.equal(w.appended.length, 1);
  assert.equal(w.appended[0].tagName, 'TEXTAREA');
  assert.equal(w.appended[0].value, 'fallback text');
  assert.deepEqual(w.removed, w.appended, 'the temporary textarea is always removed');
  assert.match(ui.toastEl.className, /\bok\b/);

  // A sync throw from writeText is caught too, and the fallback still runs.
  w = clipboardWorld(ui, { api: 'ok', exec: true });
  ui.sandbox.navigator.clipboard = { writeText: () => { throw new Error('sync boom'); } };
  assert.equal(await ui.app.copyText('x', 'Copied C', 'plain C'), true);
  assert.deepEqual(w.execCalls, ['copy']);

  for (const opts of [{ api: 'reject', exec: false }, { api: 'missing', exec: 'missing' }, { api: 'reject', exec: 'nobody' }]) {
    w = clipboardWorld(ui, opts);
    ui.toastEl.replaceChildren();
    assert.equal(await ui.app.copyText('nope', 'Copied D', 'plain D'), false, JSON.stringify(opts));
    assert.match(ui.toastEl.textContent, /Could not copy automatically.*Allow clipboard access in your browser and try again\./, JSON.stringify(opts));
    assert.match(ui.toastEl.className, /\berr\b/);
    assert.deepEqual(w.removed, w.appended, 'cleanup even when execCommand reports failure');
  }
  assert.deepEqual(ui.errors, []);
});

test('[v2.6 Brick 2] + Add: disabled with a helpful tooltip until a path is typed; empty Enter / submit opens Browse… or explains; failed pick keeps + Add ready', async () => {
  // No picker (non-macOS): empty Enter focuses the field and explains, never a dead keypress.
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': jsonRes(200, stubState('p1')) });
  const ui = await bootUi(fx.impl);
  const add = ui.$('addbtn');
  const input = ui.$('addpath');
  assert.equal(add.disabled, true);
  assert.equal(add.title, 'Enter a project folder path first');
  input.value = '/some/project';
  input.dispatch('input');
  assert.equal(add.disabled, false);
  assert.equal(add.title, 'Add this project folder');
  input.value = '   ';
  input.dispatch('input');
  assert.equal(add.disabled, true, 'whitespace is still empty');
  let prevented = 0;
  let focused = 0;
  input.focus = () => { focused++; };
  input.dispatch('keydown', { key: 'Enter', preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  assert.equal(focused, 1);
  assert.match(ui.toastEl.textContent, /Enter a project folder path.*Paste a local project folder path first, then press \+ Add\./);
  input.dispatch('keydown', { key: 'a', preventDefault() { prevented++; } });
  assert.equal(prevented, 1, 'only Enter on an empty field is handled');
  ui.toastEl.replaceChildren();
  ui.$('addform').dispatch('submit');
  await ui.settle();
  assert.match(ui.toastEl.textContent, /Enter a project folder path/);
  assert.equal(fx.calls.filter((c) => c.key === 'POST /api/projects').length, 0, 'nothing is registered from an empty path');

  // Picker supported: empty Enter opens Browse…; a picked folder that fails to register stays in the field, + Add enabled.
  const fx2 = stubFetch({
    'GET /api/projects': jsonRes(200, { ...stubProjects('p1'), pickerSupported: true }),
    'GET /api/projects/p1/state': jsonRes(200, stubState('p1')),
    'POST /api/browse-folder': jsonRes(200, { path: '/not/a/project' }),
    'POST /api/projects': jsonRes(400, { error: 'not a project folder' }),
  });
  const ui2 = await bootUi(fx2.impl);
  assert.equal(ui2.$('addbtn').disabled, true);
  assert.equal(ui2.$('addbtn').title, 'Enter a project folder path first, or click Browse…');
  ui2.$('addpath').dispatch('keydown', { key: 'Enter', preventDefault() {} });
  await until(() => /Could not add project/.test(ui2.toastEl.textContent), 'failed registration toast');
  assert.deepEqual(fx2.calls.filter((c) => c.key.startsWith('POST')).map((c) => c.key), ['POST /api/browse-folder', 'POST /api/projects']);
  assert.equal(ui2.$('addpath').value, '/not/a/project');
  assert.equal(ui2.$('addbtn').disabled, false, 'a failed registration leaves + Add ready to retry');
  // Empty submit with the picker → the picker again (never a dead click).
  await ui2.settle();
  ui2.$('addpath').value = '';
  ui2.$('addform').dispatch('submit');
  await until(() => fx2.calls.filter((c) => c.key === 'POST /api/browse-folder').length === 2, 'second picker request');
  assert.deepEqual([...ui.errors, ...ui2.errors], []);
});

test('[v2.6 Brick 2] Sync stopped safely: the allowlisted plain reason shows in Founder View, raw output only in Developer View; missing reason has a fallback; stale replies dropped', async () => {
  let reply = { ok: false, exitCode: 1, output: 'RAW_GIT fatal: refusing to merge', reason: 'You have unsaved changes in 2 files. Save or stash them, then sync again.' };
  let gate = null;
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1', 'p2')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1')),
    'GET /api/projects/p2/state': () => jsonRes(200, stubState('p2')),
    'POST /api/projects/p1/sync': () => (gate ? gate.promise.then(() => jsonRes(200, reply)) : jsonRes(200, reply)),
  });
  const ui = await bootUi(fx.impl);
  const sync = () => ui.$('insp').find((n) => n.tagName === 'BUTTON' && n.textContent === 'Sync & Clean Up');
  sync().click();
  await until(() => /Sync stopped safely/.test(ui.toastEl.textContent), 'sync toast');
  assert.match(ui.toastEl.visibleText(false), /You have unsaved changes in 2 files\. Save or stash them, then sync again\./);
  assert.doesNotMatch(ui.toastEl.textContent, /RAW_GIT|fatal/, 'raw Git output never enters the Founder View toast');

  for (const reason of [undefined, '   ', 42]) {
    reply = { ok: false, exitCode: 1, output: 'RAW_GIT x', ...(reason === undefined ? {} : { reason }) };
    await ui.settle();
    ui.toastEl.replaceChildren();
    sync().click();
    await until(() => /Sync stopped safely/.test(ui.toastEl.textContent), 'fallback toast');
    assert.match(ui.toastEl.textContent, /Sync stopped before finishing — open Developer View for details\./, String(reason));
  }

  ui.setDev(true);
  reply = { ok: false, exitCode: 1, output: 'RAW_GIT dev detail', reason: 'Sync stopped safely because the branch moved.' };
  await ui.settle();
  ui.toastEl.replaceChildren();
  sync().click();
  await until(() => /RAW_GIT dev detail/.test(ui.toastEl.textContent), 'dev toast');
  assert.match(ui.toastEl.textContent, /the branch moved/);
  ui.setDev(false);

  // A late reply after switching projects never toasts over the new project.
  await ui.settle();
  gate = defer();
  ui.toastEl.replaceChildren();
  sync().click();
  await ui.app.selectProject('p2');
  gate.resolve();
  await ui.settle();
  assert.doesNotMatch(ui.toastEl.textContent, /Sync stopped/);
  assert.equal(ui.app.S.activeId, 'p2');
  assert.deepEqual(ui.errors, []);
});

test('[v2.6 Brick 2] Kaizen Health Read: truthful plain-English reading of recorded outcomes; still exactly 3 top metrics', async () => {
  let kz = kaizenStub('7d', 6);
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { kaizen: kz })) });
  const ui = await bootUi(fx.impl);
  const read = async (funnel, planner) => {
    kz = { ...kaizenStub('7d', 6), funnel: { approved: 0, approved_try1: 0, stopped_before_review: 0, caught_by_reviewer: 0, ...funnel }, planner: { total_reviews: 0, approved: 0, revised: 0, traps_caught: 0, errors: 0, ...planner } };
    await ui.app.loadState();
    ui.app.goTab('kaizen');
    const el = ui.canvas.find((n) => n.dataset['health-read'] === 'true');
    assert.ok(el, 'health read banner rendered');
    assert.equal(ui.canvas.findAll((n) => n.classList.contains('metric')).length, 3, 'exactly the 3 top Kaizen metrics');
    assert.equal(el.findAll((n) => n.classList.contains('metric')).length, 0);
    return el.visibleText(false);
  };

  // Low first-try rate with review stops (incl. reviewer timeouts / integrity stops) + unresolved pre-build blockers.
  let t = await read({ reached_reviewer: 5, approved_try1: 2, caught_by_reviewer: 3 }, { total_reviews: 3, traps_caught: 2, revised: 2 });
  assert.match(t, /How to read your crew health/);
  assert.match(t, /2 pre-build blockers flagged before coding across 3 plan reviews\./);
  assert.match(t, /First-Try Pass is 40% \(2\/5 reviewed\) with 3 runs not passing review — lower first-try rates with active review stops show review gates halting runs before approval, while Repeated Mistakes below shows which brief rules to tighten\./);
  assert.match(t, /First-Try Pass % = approved on Round 1 · Caught by Reviewer = reviewed runs that did not pass \(fails, timeouts, or review stops\) · Pre-Build Plan Reviews = blockers flagged before coding\./);
  assert.doesNotMatch(t, /prevent|fixed before|saved you|blocked a merge/i, 'never claims unverified fixes or prevented merges');
  t = await read({ reached_reviewer: 1, approved_try1: 0, caught_by_reviewer: 1 }, { total_reviews: 1, traps_caught: 1 });
  assert.match(t, /1 pre-build blocker flagged before coding across 1 plan review\./);
  assert.match(t, /with 1 run not passing review/);
  t = await read({ reached_reviewer: 4, approved_try1: 3, caught_by_reviewer: 1 }, {});
  assert.match(t, /First-Try Pass is 75% \(3\/4 reviewed\) — most reviewed runs passed on Round 1\./);
  assert.doesNotMatch(t, /pre-build blocker/);
  // Low rate but nothing caught (post-approval failures / policy refusals): neutral sentence, no review-stop story.
  t = await read({ reached_reviewer: 2, approved_try1: 1, caught_by_reviewer: 0 }, {});
  assert.match(t, /First-Try Pass is 50% \(1\/2 reviewed\)\./);
  assert.doesNotMatch(t, /review gates/);
  t = await read({ reached_reviewer: 0 }, {});
  assert.match(t, /No reviewed Gear runs in this window yet — run a task to populate first-try pass rate and review-stop telemetry\./);
  assert.deepEqual(ui.errors, []);
});

test('[v2.6 Brick 2] [S0] Repeated Mistakes + Milestone Audit: curated Copy Prompt for Antigravity in both views; 4 honest audit states; no Tier 3 jargon in Founder View', async () => {
  let ma = null;
  const patterns = [
    { key: 'reviewer_fail:missing guard', label: 'Reviewer FAIL: RAW_LABEL_R stderr', count: 2, runs: [
      { timestamp: '2026-12-09T10:00:00.000Z', branch: 'feat/r2', summary: 'reviewer FAIL: RAW_SUMMARY_TWO' },
      { timestamp: '2026-12-08T10:00:00.000Z', branch: 'feat/r1', summary: 'reviewer FAIL: RAW_SUMMARY_ONE' }] },
    { key: 'builder_error', label: 'Builder CLI / tool error RAW_LABEL_B', count: 3, runs: [{ timestamp: '2026-12-07T10:00:00.000Z', branch: 'feat/b1', summary: 'RAW_SUMMARY_B fatal:' }] },
    { key: 'never_seen_before', label: 'RAW_LABEL_U fatal: weird', count: 2, runs: [] },
  ];
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { kaizen: { ...kaizenStub('7d', 4), repeated_patterns: patterns, milestone_audit: ma } })) });
  const ui = await bootUi(fx.impl);
  const show = async () => { await ui.app.loadState(); ui.app.goTab('kaizen'); };
  await show();
  const w = clipboardWorld(ui);

  // plainPattern is a strict allowlist: unknown keys never fall back to the raw label.
  const pp = (key) => ui.app.plainPattern({ key, label: 'RAW_LABEL' });
  assert.equal(pp('local_test_fail'), 'Local tests failed before review');
  assert.equal(pp('check_fail'), 'Project rules check failed');
  assert.equal(pp('builder_error'), 'Builder stopped with an error');
  assert.equal(pp('reviewer_timeout'), 'Reviewer timed out');
  assert.equal(pp('reviewer_error'), 'Reviewer CLI error');
  assert.equal(pp('reviewer_refusal'), 'Reviewer declined to answer');
  assert.equal(pp('secret_guard'), 'Secret guard blocked the run');
  assert.equal(pp('tamper'), 'Working tree changed unexpectedly');
  assert.equal(pp('legacy_stop'), 'Earlier run stopped before passing');
  assert.equal(pp('reviewer_fail:x'), 'The Reviewer flagged the same kind of problem');
  for (const k of ['other:x', 'zzz', '', 'constructor', '__proto__', 'toString']) assert.equal(pp(k), 'The same stop reason came up again', k);
  assert.equal(ui.app.plainPattern(null), 'The same stop reason came up again');

  const copyBtns = buttonsBy(ui.canvas, 'copy-pattern-prompt');
  assert.equal(copyBtns.length, 3);
  for (const b of copyBtns) {
    assert.equal(b.textContent, 'Copy Prompt for Antigravity');
    assert.equal(b.getAttribute('type'), 'button');
    assert.ok(!b.parent.className.includes('dev-only') && !b.parent.className.includes('plain-only'), 'visible in both views');
  }
  let stopped = 0;
  let prevented = 0;
  for (const b of copyBtns) b.dispatch('click', { stopPropagation() { stopped++; }, preventDefault() { prevented++; } });
  await ui.settle();
  assert.deepEqual([stopped, prevented], [3, 3], 'a click inside <summary> never toggles the run list');
  assert.equal(w.apiCalls.length, 3);
  const [pr, pb, pu] = w.apiCalls;
  assert.match(pr, /^Project: Project p1$/m);
  assert.match(pr, /^Repeated mistake: The Reviewer flagged the same kind of problem \(2 times\)$/m);
  assert.match(pr, /feat\/r2/);
  assert.match(pr, /feat\/r1/);
  assert.match(pr, /Inspect \.handoff\/runs\.jsonl read-only for these runs, diagnose the shared root cause/);
  assert.match(pr, /one crisp rule .* or an automated check/);
  assert.match(pb, /Builder stopped with an error \(3 times\)/);
  assert.match(pu, /The same stop reason came up again \(2 times\)/);
  for (const p of w.apiCalls) assert.doesNotMatch(p, RAW_MARKERS, 'never raw p.label or x.summary');
  assert.ok(ui.toastEl.textContent.includes('Copied prompt for Antigravity'));

  const founderAudit = () => ui.canvas.find((n) => n.dataset['founder-audit'] === 'true');
  const founderText = () => ui.canvas.visibleText(false);
  const JARGON = /Tier 3|dual-vendor|commits on HEAD|estimated from commit history/i;
  // 1) unavailable
  assert.match(founderAudit().visibleText(false), /Not available/);
  assert.equal(buttonsBy(founderAudit(), 'copy-audit-prompt').length, 0);
  assert.doesNotMatch(founderText(), JARGON);
  // 2) absent
  ma = { commits: 4, threshold: 15, due: false, last_audit: null };
  await show();
  assert.match(founderAudit().visibleText(false), /On track[\s\S]*No full project review recorded yet — 4 \/ 15 commits so far/);
  assert.doesNotMatch(founderText(), JARGON);
  // 3) inferred from a commit
  ma = { commits: 15, threshold: 15, due: true, last_audit: { source: 'commit', sha: 'abc1234', subject: 'docs: sweep', date: '2026-12-01T00:00:00.000Z' } };
  await show();
  assert.match(founderAudit().visibleText(false), /Due[\s\S]*15 \/ 15 commits since the last inferred full review/);
  assert.equal(founderAudit().find((n) => n.dataset['audit-due'] === 'true').textContent, 'A deeper whole-project review is due before your next release.');
  assert.doesNotMatch(founderText(), JARGON);
  assert.match(ui.canvas.visibleText(true), /Tier 3 Milestone Audit[\s\S]*estimated from commit history/, 'Developer View keeps the technical row');
  // 4) recorded in audits.jsonl (and legacy 'log' tolerated)
  for (const source of ['audits.jsonl', 'log']) {
    ma = { commits: 3, threshold: 15, due: false, last_audit: { source, sha: 'def5678', date: '2026-12-10T00:00:00.000Z' } };
    await show();
    assert.match(founderAudit().visibleText(false), /3 \/ 15 commits since last recorded full review/, source);
    assert.equal(founderAudit().find((n) => n.dataset['audit-due'] === 'true'), null);
    assert.doesNotMatch(founderText(), JARGON);
  }
  // Copy Prompt for Antigravity: in Founder View AND on the Developer View Tier 3 row.
  const auditBtns = buttonsBy(ui.canvas, 'copy-audit-prompt');
  assert.equal(auditBtns.length, 2);
  assert.match(founderAudit().visibleText(false), /Copy Prompt for Antigravity/);
  w.apiCalls.length = 0;
  for (const b of auditBtns) b.click();
  await ui.settle();
  assert.equal(w.apiCalls.length, 2);
  assert.equal(w.apiCalls[0], w.apiCalls[1]);
  assert.match(w.apiCalls[0], /^Project: Project p1$/m);
  assert.match(w.apiCalls[0], /3 \/ 15/);
  assert.match(w.apiCalls[0], /read-only whole-project Milestone Dual-Vendor Audit \(GPT-6\.3 Astra \+ Claude Fable 5\.2\)/);
  assert.match(w.apiCalls[0], /one prioritized consolidation plan/);
  assert.doesNotMatch(w.apiCalls[0], /def5678|RAW_/);
  // The copied prompt keeps the absent / inferred / recorded evidence distinction (never implies a review that isn't recorded).
  const ap = (last_audit, due = false) => ui.app.buildAuditPrompt({ commits: 7, threshold: 15, due, last_audit }, { name: 'Acme' });
  const absent = ap(null);
  const inferred = ap({ source: 'commit', sha: 'abc1234', subject: 'RAW_SUBJECT' }, true);
  const recorded = ap({ source: 'audits.jsonl', sha: 'def5678' });
  assert.match(absent, /^Review history: no full project review recorded yet — 7 \/ 15 commits so far$/m);
  assert.doesNotMatch(absent, /since the last/);
  assert.match(inferred, /^Review history: no recorded full review; the last one is inferred from commit history — 7 \/ 15 commits since then \(due now\)$/m);
  assert.doesNotMatch(inferred, /recorded full project review|RAW_|abc1234/);
  assert.match(recorded, /^Review history: 7 \/ 15 commits since the last recorded full project review$/m);
  assert.equal(new Set([absent, inferred, recorded]).size, 3, 'the three evidence states never collapse into one sentence');
  assert.match(ap({ source: 'log' }), /since the last recorded full project review/, 'legacy log source counts as recorded');
  assert.deepEqual(ui.errors, []);
});

test('[v2.6 Brick 2] Cycles: North Star banner tops the cycle card; aligned review metrics (zero reviewed, post-approval failures, refusals) + legacy fallback; inspector + launcher framing', async () => {
  const reviews = {
    // Zero reviewed runs: every run stopped before review.
    weekly: [reviewBucket({ totalRuns: 2, failCount: 2, reviewedCount: 0, approvedTry1: 0, firstTryPassRate: null, caughtByReviewer: 0, stoppedBeforeReview: 2 })],
    // 4 reviewed: 1 approved on try 1, 1 post-approval PR failure, 1 policy refusal, 1 sent back → Caught by Reviewer = 1.
    monthly: [reviewBucket({ label: 'Last 4 Weeks (28d)', windowDays: 28, totalRuns: 4, passCount: 1, uniqueBranchesPassed: 1, failCount: 3, attempt1PassRate: 25,
      reviewedCount: 4, approvedTry1: 1, firstTryPassRate: 25, caughtByReviewer: 1, stoppedBeforeReview: 0 })],
    // Legacy server payload: no Kaizen-aligned fields.
    allTime: reviewBucket({ label: 'All time', totalRuns: 3, passCount: 1, failCount: 2, attempt1PassRate: 33 }),
    byCycle: {},
  };
  const fx = stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { reviews, project: { hasBuilderBrief: false, builderBriefBranch: null, builderBriefTitle: null } })) });
  const ui = await bootUi(fx.impl, { dev: true }); // the launcher bar is a Developer View panel
  const { app, canvas } = ui;

  // Inspector heading + the board's resting launcher bar.
  const h4 = ui.$('insp').find((n) => n.classList.contains('insp-h4'));
  assert.equal(h4.children.map((c) => c.textContent).join('|'), 'WHERE THIS PROJECT STANDS|from STATUS.md');
  assert.ok(h4.children[1].classList.contains('src-tag'));
  assert.doesNotMatch(ui.$('insp').textContent, /PROJECT SNAPSHOT/);
  const bar = canvas.find((n) => n.dataset.launcher === 'collapsed');
  assert.match(bar.textContent, /^Run Approved Brief from Antigravity· Waiting for brief from Antigravity/);
  assert.doesNotMatch(canvas.textContent, /Manual Launch Engine/);
  canvas.find((n) => n.id === 'launcher-toggle').click();
  const panel = canvas.find((n) => n.dataset.launcher === 'expanded');
  assert.equal(panel.find((n) => n.tagName === 'STRONG').textContent, 'Run Approved Brief from Antigravity');
  assert.match(panel.find((n) => n.dataset.nextrun === 'single').textContent, /^Waiting for brief from AntigravityApprove a brief with your Architect in Antigravity, then run it here\.$/);

  app.goTab('cycles');
  const ids = canvas.findAll((n) => n.id === 'cy-northstar' || n.id === 'cy-title').map((n) => n.id);
  assert.deepEqual(ids, ['cy-northstar', 'cy-title'], 'North Star sits above the cycle title');
  const ns = canvas.find((n) => n.id === 'cy-northstar');
  const banner = ns.parent;
  assert.ok(banner.classList.contains('nsbanner'));
  assert.equal(banner.parent.children[0], banner, 'the banner is the first thing in the cycle card');
  assert.ok(banner.parent.classList.contains('panel'));
  assert.equal(banner.children[0].textContent, 'NORTH STAR');
  assert.equal(ns.tagName, 'TEXTAREA');
  assert.deepEqual([ns.getAttribute('rows'), ns.getAttribute('maxlength'), ns.getAttribute('aria-label'), ns.className], ['2', '300', 'North Star', 'field nsarea']);
  const css = renderStudioHtml().match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.match(css, /\.nsbanner textarea\.field\.nsarea \{ display: block; width: 100%;/);
  assert.match(css, /\.nsbanner \{[^}]*padding: 0 0 12px;/, 'no side padding: the textarea spans the full panel width');

  const metrics = () => canvas.findAll((n) => n.classList.contains('metric')).map((m) => [m.children[0].textContent, m.children[1].textContent, m.children[2]?.textContent ?? '', m.className]);
  assert.deepEqual(metrics(), [
    ['Approved Runs', '0', '0 branches passed', 'metric ok'],
    ['First-Try Pass %', '—', 'No reviewed runs', 'metric info'],
    ['Caught by Reviewer', '0', '2 stopped before review', 'metric info'],
  ]);
  canvas.find((n) => n.dataset['review-mode'] === 'monthly').click();
  assert.deepEqual(metrics(), [
    ['Approved Runs', '1', '1 branch passed', 'metric ok'],
    ['First-Try Pass %', '25%', '1 / 4 reviewed', 'metric info'],
    ['Caught by Reviewer', '1', 'Sent back by Reviewer', 'metric warn'],
  ], 'post-approval failures and refusals are never counted as caught');
  canvas.find((n) => n.dataset['review-mode'] === 'all').click();
  assert.deepEqual(metrics().map((m) => m.slice(0, 2)), [['Runs passed', '1'], ['Passed on try 1', '33%'], ['Stopped Runs', '2']], 'legacy payloads keep honest legacy labels');
  assert.doesNotMatch(canvas.textContent, /Caught by Reviewer/);
  assert.deepEqual(ui.errors, []);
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
  assert.deepEqual(parseFutureTasks(repo), { open: [], done: [] }, 'an empty active section never borrows the next one');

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

// ───────── v2.7 Calm Cockpit (Brick 2): own emblem, per-repo logo, Present · Future · Past board, Founder View guards ─────────
const cockpitState = (over = {}) => stubState('p1', {
  github: { status: 'ok' }, git: { branch: 'main', statusOk: true }, activeRuns: [], historyRuns: [], runs: [],
  boardSummary: { activeCount: 0, needsEyeCount: 0, readyCount: 0, openPrCount: 0, historyCount: 0 }, ...over,
  project: { statusOk: true, ...(over.project ?? {}) },
});
const cockpitUi = (st, opts = {}) => bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, { projects: [st.project] }), 'GET /api/projects/p1/state': () => jsonRes(200, st) }).impl, opts);
const sectionOf = (el, id) => el.find((n) => n.getAttribute?.('data-board-section') === id);

test('[v2.7 Brick 2] (a) #ptitle holds the project name ALONE; the sibling #plogo shows the local repo logo or a 2-letter monogram', async () => {
  const html = renderStudioHtml();
  assert.match(html, /<div class="title"><span id="plogo" class="plogo" aria-hidden="true"><\/span><h1 id="ptitle" class="projpill">Loading…<\/h1>/, '#plogo sits right before the <h1> #ptitle');
  assert.match(renderStudioHtml().match(/<style>([\s\S]*?)<\/style>/)[1], /\.top \.title #ptitle \{ margin: 0;/, 'the heading keeps the pill look (no default <h1> margin)');
  // A repo WITH assets/logo.svg: a same-origin <img class="repo-logo"> on the encoded local logo route, nothing else.
  const withLogo = cockpitState({ project: { id: 'p 1/x', name: 'Acme Rocket', hasLogo: true } });
  const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, { projects: [withLogo.project] }), [`GET /api/projects/${encodeURIComponent('p 1/x')}/state`]: () => jsonRes(200, withLogo) }).impl);
  assert.equal(ui.$('ptitle').textContent, 'Acme Rocket', 'no logo text, initials or emoji ever leak into #ptitle');
  const img = ui.$('plogo').children[0];
  assert.equal(img.tagName, 'IMG');
  assert.equal(img.className, 'repo-logo');
  assert.equal(img.getAttribute('src'), '/api/projects/p%201%2Fx/logo');
  assert.equal(img.getAttribute('alt'), '');
  const railImg = ui.$('plist').find((n) => n.tagName === 'IMG');
  assert.equal(railImg.getAttribute('src'), '/api/projects/p%201%2Fx/logo', 'the rail shows the same local logo');
  assert.equal(ui.$('plist').find((n) => n.classList.contains('name')).textContent, 'Acme Rocket');
  // A repo WITHOUT a logo: a calm monogram, never an <img>.
  const noLogo = cockpitState({ project: { name: 'mission control', hasLogo: false } });
  const ui2 = await cockpitUi(noLogo);
  assert.equal(ui2.$('ptitle').textContent, 'mission control');
  const mono = ui2.$('plogo').children[0];
  assert.deepEqual([mono.tagName, mono.className, mono.textContent], ['SPAN', 'repo-mono', 'MC']);
  assert.equal(ui2.$('plist').find((n) => n.tagName === 'IMG'), null);
  assert.equal(ui2.$('plist').find((n) => n.classList.contains('repo-mono')).textContent, 'MC');
  // No project at all: #plogo is empty, #ptitle says so plainly.
  const empty = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, { projects: [] }) }).impl);
  assert.equal(empty.$('ptitle').textContent, 'No project selected');
  assert.equal(empty.$('plogo').children.length, 0);
  assert.deepEqual([...ui.errors, ...ui2.errors, ...empty.errors], []);
});

test('[v2.7 Brick 2] (b) Founder View never stays on the Developer-only Queue tab: goTab, a stored tab, and switching views all land on the board', async () => {
  const st = cockpitState();
  // A stored 'queue' tab restored in Founder View → board.
  const stored = await cockpitUi(st, { storage: { 'p000-tab': 'queue' } });
  assert.equal(stored.app.S.tab, 'board');
  assert.equal(stored.canvas.find((n) => n.tagName === 'H2').textContent, 'Mission Board');
  // goTab('queue') in Founder View → board (and the board, not the queue, is remembered).
  stored.app.goTab('queue');
  assert.equal(stored.app.S.tab, 'board');
  assert.equal(stored.store.get('p000-tab'), 'board');
  // Developer View on the Queue tab, then switch to Founder View with the real #devbtn → board, never stranded.
  const ui = await cockpitUi(st, { dev: true });
  ui.app.goTab('queue');
  assert.equal(ui.canvas.find((n) => n.tagName === 'H2').textContent, 'Queue');
  ui.useDev(false);
  assert.equal(ui.root.dataset.dev, 'false');
  assert.equal(ui.app.S.tab, 'board');
  assert.equal(ui.store.get('p000-tab'), 'board');
  assert.equal(ui.canvas.find((n) => n.tagName === 'H2').textContent, 'Mission Board');
  assert.ok(sectionOf(ui.canvas, 'present'), 'the Founder board is rendered at once');
  // Back to Developer View: the full board (Active / History switcher + Launch Engine) returns on the same tab.
  ui.useDev(true);
  assert.equal(ui.app.S.tab, 'board');
  assert.ok(ui.canvas.byText('button', 'Active (0)'));
  assert.ok(ui.canvas.find((n) => n.classList.contains('launcher-panel')));
  // Markup: Queue and the sidebar Guide entry are dev-only; Launch Engine and Copy Fix Prompt are dev-only too.
  const html = renderStudioHtml();
  assert.match(html, /class="tab dev-only" data-tab="queue"/);
  assert.match(html, /class="tab dev-only" data-tab="guide"/);
  assert.match(APP_SCRIPT, /class: 'panel launcher-panel collapsed dev-only'/);
  assert.match(APP_SCRIPT, /class: 'panel launcher-panel dev-only'/);
  assert.match(APP_SCRIPT, /class: 'btn dev-only', 'data-action': 'copy-fix-prompt'/);
  assert.deepEqual([...stored.errors, ...ui.errors], []);
});

test('[v2.7 Brick 2] (c) the top-bar ? button (#guidebtn) opens the Guide in Founder View', async () => {
  const ui = await cockpitUi(cockpitState());
  assert.equal(ui.app.S.tab, 'board');
  ui.$('guidebtn').click();
  assert.equal(ui.app.S.tab, 'guide');
  assert.equal(ui.canvas.find((n) => n.tagName === 'H2').textContent, 'Mission Studio Guide');
  assert.equal(ui.canvas.findAll((n) => n.classList.contains('guide-card')).length, 6);
  assert.match(renderStudioHtml(), /<button id="guidebtn" type="button" class="pill" aria-label="Open Mission Studio Guide"/);
  assert.deepEqual(ui.errors, []);
});

test('[v2.7 Brick 2] (d) Past: a server-resolved history item wears a green "✓ Resolved" pill (with its PR label), never a failure badge', async () => {
  const history = [
    { timestamp: hoursAgo(30), branch: 'feat/fixed', verdict: 'NEEDS_HUMAN', title: 'Fixed later', issue: 'reviewer FAIL: RAW',
      board: { mode: 'closed', status: 'merged', closedReason: 'merged', verifiedMerge: true, resolved: true, resolvedLabel: 'Resolved · PR #12' } },
    { timestamp: hoursAgo(40), branch: 'feat/old', verdict: 'NEEDS_HUMAN', title: 'Old attempt fixed', issue: 'reviewer FAIL: RAW',
      board: { mode: 'superseded', status: 'superseded', resolved: true, resolvedLabel: null } },
    { timestamp: hoursAgo(50), branch: 'feat/shipped', verdict: 'PASS', title: 'Shipped one', learning: { what: 'W', how: 'H', why: 'Y', watch: 'X' },
      board: { mode: 'closed', status: 'merged', closedReason: 'merged', verifiedMerge: true, resolved: false, resolvedLabel: null } },
  ];
  const st = cockpitState({ historyRuns: history, runs: history, boardSummary: { activeCount: 0, needsEyeCount: 0, readyCount: 0, openPrCount: 0, historyCount: 3 } });
  const ui = await cockpitUi(st);
  const past = sectionOf(ui.canvas, 'past');
  assert.ok(past, 'a Past section');
  const box = past.find((n) => n.tagName === 'DETAILS');
  assert.ok(box && box.classList.contains('pastbox'), 'Past is collapsible');
  assert.match(box.find((n) => n.tagName === 'SUMMARY').textContent, /Recently shipped & archived \(3\)/);
  const status = (t) => cardsIn(past).find((c) => c.textContent.includes(t)).find((n) => n.classList.contains('status'));
  assert.equal(status('Fixed later').textContent, '✓ Resolved · PR #12');
  assert.equal(status('Old attempt fixed').textContent, '✓ Resolved', 'falls back to "Resolved"');
  for (const t of ['Fixed later', 'Old attempt fixed']) {
    const s = status(t);
    assert.ok(s.classList.contains('ok') && s.classList.contains('resolved'), t + ': green resolved pill');
    assert.equal(s.getAttribute('data-resolved'), 'true');
    assert.ok(!s.classList.contains('warn') && !s.classList.contains('err'));
  }
  assert.equal(status('Shipped one').textContent, 'Merged', 'an unresolved history item keeps its own label');
  assert.ok(cardsIn(past).find((c) => c.textContent.includes('Shipped one')).find((n) => n.classList.contains('learn')), 'Learning Card on shipped runs');
  assert.doesNotMatch(past.visibleText(false), /RAW|Needs Your Eye/);
  const css = renderStudioHtml().match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.match(css, /\.badge\.resolved \{ color: var\(--ok\);/);
  assert.deepEqual(ui.errors, []);
});

test('[v2.7 Brick 2] (e) truthful all-clear: only when every source agrees — dirty tree, unknown Git status, GitHub refreshing / down, an OS update, open work or a running job each block it', async () => {
  const clearText = /All clear on main — nothing waiting on you\./;
  const clear = await cockpitUi(cockpitState());
  const present = sectionOf(clear.canvas, 'present');
  assert.match(present.visibleText(false), clearText);
  assert.ok(present.find((n) => n.getAttribute?.('data-all-clear') === 'true'));
  const blocked = [
    ['dirty working tree', { project: { dirtyCount: 3 } }, /3 uncommitted changes on main — not saved to Git yet\./],
    ['git status unknown (project)', { project: { statusOk: false } }, /could not read Git status/],
    ['git status unknown (git)', { git: { branch: 'main', statusOk: false } }, /could not read Git status/],
    ['GitHub refreshing', { github: { status: 'ok', refreshing: true } }, /Checking GitHub for live pull requests…/],
    ['GitHub loading', { github: { status: 'loading' } }, /Checking GitHub for live pull requests…/],
    ['GitHub unavailable', { github: { status: 'unavailable' } }, /Live GitHub status is not available/],
    ['OS update due', { project: { osUpdate: { updateAvailable: true, repoVersion: '2.4.0', cliVersion: '2.7.0', pendingReleases: [] } } }, /Project 000 v2\.7\.0 is ready for this project\./],
  ];
  for (const [why, over, note] of blocked) {
    const ui = await cockpitUi(cockpitState(over));
    const text = sectionOf(ui.canvas, 'present').visibleText(false);
    assert.doesNotMatch(text, /All clear/, why + ': never a false all-clear');
    assert.match(text, note, why + ': says why');
    assert.deepEqual(ui.errors, [], why);
  }
  // An open receipt-free GitHub PR is live work: "Open PR on GitHub ↗", no invented Learning Card, no all-clear.
  const prOnly = { timestamp: hoursAgo(1), branch: 'feat/by-hand', verdict: null, title: 'Hand-made PR', pr_url: 'https://github.com/acme/app/pull/60',
    learning: { what: 'INVENTED', how: 'x', why: 'y', watch: 'z' },
    board: { mode: 'active', status: 'pr_open', kind: 'pr', pr: { number: 60, url: 'https://github.com/acme/app/pull/60', state: 'OPEN' } } };
  const pr = await cockpitUi(cockpitState({ activeRuns: [prOnly], runs: [prOnly], boardSummary: { activeCount: 1, needsEyeCount: 0, readyCount: 0, openPrCount: 1, historyCount: 0 } }));
  const prSect = sectionOf(pr.canvas, 'present');
  assert.doesNotMatch(prSect.visibleText(false), /All clear/);
  const link = prSect.byText('a', 'Open PR on GitHub ↗');
  assert.equal(link.getAttribute('href'), 'https://github.com/acme/app/pull/60');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(prSect.find((n) => n.classList.contains('learn')), null, 'no Learning Card on a receipt-free PR');
  assert.doesNotMatch(prSect.textContent, /INVENTED/);
  // A dismissed (hidden) card is still open work on the server: no all-clear while it exists.
  const hidden = await cockpitUi(cockpitState({ activeRuns: [prOnly], runs: [prOnly] }), { storage: { 'p000-dismissed-p1': JSON.stringify(['pr|https://github.com/acme/app/pull/60']) } });
  assert.doesNotMatch(sectionOf(hidden.canvas, 'present').visibleText(false), /All clear/);
  // A running job blocks it and shows its progress rail on the Founder board.
  const running = await cockpitUi(cockpitState({ job: { jobId: 'j', mode: 'single', branch: 'feat/x', dryRun: false, pr: false, status: 'running', stage: 'build', startedAt: hoursAgo(0), cancelled: false, logTail: [] } }));
  const runSect = sectionOf(running.canvas, 'present');
  assert.doesNotMatch(runSect.visibleText(false), /All clear/);
  assert.ok(runSect.find((n) => n.id === 'founderjob' && n.find((x) => x.classList.contains('steps'))));
  assert.deepEqual([...clear.errors, ...pr.errors, ...hidden.errors, ...running.errors], []);
});

test('[v2.7 Brick 2] (e2) no false all-clear while a launch turns into a running job, or while a worker cleanup is unconfirmed (live and after reload)', async () => {
  const queue = { pending: [{ file: '01-step.md', title: 'Step one', branch: null, eligible: true, previewed: true }], doneCount: 0, failedCount: 0, lastDigest: null, warnings: [], maxItems: 5 };
  const job = { jobId: 'j-7', mode: 'queue', branch: 'feat/q', dryRun: false, pr: false, status: 'running', stage: 'build', startedAt: hoursAgo(0), cancelled: false, logTail: [] };
  let pollReply = { ...job };
  const st = cockpitState({ queue });
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, { projects: [st.project] }), 'GET /api/projects/p1/state': () => jsonRes(200, st),
    'POST /api/projects/p1/launch': () => jsonRes(200, { job }), 'GET /api/projects/p1/job': () => jsonRes(200, { job: pollReply }),
  });
  const ui = await bootUi(fx.impl, { dev: true });
  const { app } = ui;
  await until(() => app.S.state, 'state');
  app.S.gear = 'queue';
  ui.useDev(false); // the founder switches to Founder View while the launch request is still on its way
  const present = () => sectionOf(ui.canvas, 'present');
  assert.match(present().visibleText(false), /All clear/, 'clear before the launch');
  await app.doLaunch();
  assert.equal(fx.calls.filter((c) => c.key === 'POST /api/projects/p1/launch').length, 1);
  assert.equal(app.S.job.status, 'running');
  assert.doesNotMatch(present().visibleText(false), /All clear/, 'a running job is never "all clear"');
  assert.ok(present().find((n) => n.id === 'founderjob' && n.find((x) => x.classList.contains('steps'))), 'the progress rail appears at once');
  // The run ends with a forced kill: the warning replaces the rail, still no all-clear.
  pollReply = { ...job, status: 'failed', stage: 'failed', exitCode: 1, cancelled: true, forcedKill: true };
  app.S.job = pollReply;
  app.updateJob();
  assert.doesNotMatch(present().visibleText(false), /All clear/);
  assert.match(present().visibleText(false), /forced kill/);
  // Reload with an outstanding cleanup warning: Founder View shows the same warning Developer View shows.
  const warn = 'Worker cleanup could not be confirmed — a background process may still be running; check active processes before retrying.';
  for (const over of [{ forcedKill: true }, { cleanupWarning: warn }]) {
    const stale = { ...job, status: 'failed', stage: 'failed', exitCode: 1, cancelled: true, ...over };
    const founder = await cockpitUi(cockpitState({ job: stale }));
    const text = sectionOf(founder.canvas, 'present').visibleText(false);
    assert.doesNotMatch(text, /All clear/, JSON.stringify(over));
    assert.match(text, /forced kill|could not be confirmed/, JSON.stringify(over));
    assert.ok(sectionOf(founder.canvas, 'present').find((n) => n.classList.contains('note') && n.classList.contains('err')), 'the same prominent warning banner');
    assert.deepEqual(founder.errors, []);
  }
  // A cleanly finished job is not live work: the board is clear again.
  const done = await cockpitUi(cockpitState({ job: { ...job, status: 'done', stage: 'done', exitCode: 0 } }));
  assert.match(sectionOf(done.canvas, 'present').visibleText(false), /All clear/);
  assert.deepEqual([...ui.errors, ...done.errors], []);
});

test('[v2.7 Brick 2] (e3) no false all-clear after a failed run while fresh post-run state is still loading (including overlapping older state replies)', async () => {
  const queue = { pending: [{ file: '01-step.md', title: 'Step one', branch: null, eligible: true, previewed: true }], doneCount: 0, failedCount: 0, lastDigest: null, warnings: [], maxItems: 5 };
  const runningJob = { jobId: 'j-8', mode: 'queue', branch: 'feat/q', dryRun: false, pr: false, status: 'running', stage: 'build', startedAt: hoursAgo(0), cancelled: false, logTail: [] };
  const failedJob = { ...runningJob, status: 'failed', stage: 'failed', exitCode: 1 };
  const failedRun = { timestamp: hoursAgo(0), branch: 'feat/q', verdict: 'NEEDS_HUMAN', title: 'Step one', issue: 'reviewer FAIL', board: { mode: 'active', status: 'needs_eye', pr: null } };
  const preState = cockpitState({ queue });
  const postState = cockpitState({ queue, job: failedJob, activeRuns: [failedRun], runs: [failedRun], boardSummary: { activeCount: 1, needsEyeCount: 1, readyCount: 0, openPrCount: 0, historyCount: 0 } });
  let listCalls = 0;
  let stateCalls = 0;
  let resolveOldState;
  let resolveRail;
  let resolvePostState;
  const fx = stubFetch({
    'GET /api/projects': () => {
      listCalls++;
      if (listCalls === 1) return jsonRes(200, { projects: [preState.project] });
      return new Promise((r) => { resolveRail = () => r(jsonRes(200, { projects: [preState.project] })); });
    },
    'GET /api/projects/p1/state': () => {
      stateCalls++;
      if (stateCalls === 1) return jsonRes(200, preState);
      if (stateCalls === 2) return new Promise((r) => { resolveOldState = () => r(jsonRes(200, preState)); });
      return new Promise((r) => { resolvePostState = () => r(jsonRes(200, postState)); });
    },
    'POST /api/projects/p1/launch': () => jsonRes(200, { job: runningJob }),
    'GET /api/projects/p1/job': () => jsonRes(200, { job: failedJob }),
  });
  const ui = await bootUi(fx.impl, { dev: true });
  const { app } = ui;
  await until(() => app.S.state, 'initial state');
  // Start a pre-completion state fetch that will resolve late (while pollJob is awaiting loadProjects).
  const overlappingOld = app.loadState();
  await until(() => typeof resolveOldState === 'function', 'pre-completion state fetch in flight');
  app.S.gear = 'queue';
  ui.useDev(false);
  await app.doLaunch();
  const present = () => sectionOf(ui.canvas, 'present');
  assert.doesNotMatch(present().visibleText(false), /All clear/, 'running job blocks all-clear');

  // Poll sees the job failed and awaits loadProjects(): an older pre-completion state reply arriving now MUST be dropped.
  const pollPromise = app.pollJob();
  await until(() => typeof resolveRail === 'function', 'post-run rail refresh started');
  assert.match(ui.$('toast').textContent, /Run needs your eye/);
  resolveOldState();
  await overlappingOld;
  assert.equal(app.S.jobRefreshPending, true, 'pre-completion state reply must NOT clear jobRefreshPending');
  assert.doesNotMatch(present().visibleText(false), /All clear/, 'never flash "All clear" when older state arrives');
  assert.match(present().visibleText(false), /Refreshing latest run status…/);

  // Rail finishes and fresh post-run state request starts: still suppressed until fresh state arrives.
  resolveRail();
  await until(() => typeof resolvePostState === 'function', 'post-run state fetch started');
  assert.doesNotMatch(present().visibleText(false), /All clear/, 'still suppressed while fresh state is pending');

  // Once fresh state arrives, the real Needs Your Eye card appears and All clear stays suppressed.
  resolvePostState();
  await pollPromise;
  assert.equal(app.S.jobRefreshPending, false);
  assert.doesNotMatch(present().visibleText(false), /All clear/);
  assert.match(present().visibleText(false), /Step one/);
  assert.deepEqual(ui.errors, []);
});

test('[v2.7 Brick 2] Future never shows an archived cycle as the active North Star', async () => {
  const archived = { id: 'c-1', cycleTitle: 'Old Cycle', northStar: 'ARCHIVED STAR', status: 'archived', startedAt: '2026-01-01', endedAt: '2026-02-01', reflection: '', weeks: [] };
  // Zero active cycles while the server keeps the archived cycle's id.
  const none = await cockpitUi(cockpitState({ activeTask: null, futureTasks: { open: [], done: [] }, cycles: { schemaVersion: 2, activeCycleId: 'c-1', cycles: [archived] } }));
  const text = sectionOf(none.canvas, 'future').visibleText(false);
  assert.doesNotMatch(text, /ARCHIVED STAR|OLD CYCLE/);
  assert.match(text, /Nothing planned yet/);
  // A stale id pointing at an archived cycle, with a real active one elsewhere: the active one wins.
  const live = { ...archived, id: 'c-2', cycleTitle: 'Now', northStar: 'LIVE STAR', status: 'active', endedAt: null };
  const both = await cockpitUi(cockpitState({ cycles: { schemaVersion: 2, activeCycleId: 'c-1', cycles: [archived, live] } }));
  const t2 = sectionOf(both.canvas, 'future').visibleText(false);
  assert.match(t2, /NORTH STAR · NOW/);
  assert.match(t2, /LIVE STAR/);
  assert.doesNotMatch(t2, /ARCHIVED STAR/);
  assert.deepEqual([...none.errors, ...both.errors], []);
});

test('[v2.7 Brick 2] Founder board: Present · Future · Past in order, calm read-only metrics, North Star + next priority + TASKS.md checklist, no Launch Engine', async () => {
  const eye = { timestamp: hoursAgo(2), branch: 'feat/eye', verdict: 'NEEDS_HUMAN', title: 'Eye run', issue: 'reviewer FAIL: RAW_ISSUE', board: { mode: 'active', status: 'needs_eye', pr: null } };
  const st = cockpitState({
    activeRuns: [eye], runs: [eye], boardSummary: { activeCount: 1, needsEyeCount: 1, readyCount: 0, openPrCount: 0, historyCount: 0 },
    activeTask: 'Next Up · Ship the cockpit', futureTasks: { open: ['Polish the **board**', 'Write the guide'], done: ['Done item'] },
    cycles: v2Doc({ cycleTitle: 'Cycle 7', northStar: 'Calm cockpit for every founder', weeks: [] }),
  });
  const ui = await cockpitUi(st);
  const { canvas } = ui;
  const order = canvas.children.map((n) => n.getAttribute?.('data-board-section')).filter(Boolean);
  assert.deepEqual(order, ['present', 'future', 'past']);
  assert.deepEqual(['present', 'future', 'past'].map((id) => sectionOf(canvas, id).find((n) => n.tagName === 'H3').textContent), ['Present', 'Future', 'Past']);
  // Metrics: three calm read-only counters (not buttons) in Founder View.
  const metrics = canvas.findAll((n) => n.classList.contains('metric'));
  assert.equal(metrics.length, 3);
  assert.ok(metrics.every((m) => m.tagName === 'DIV' && !m.classList.contains('metric-btn')), 'read-only in Founder View');
  // Present: the card, plain English only, no fix-prompt button, no Launch Engine anywhere.
  const present = sectionOf(canvas, 'present');
  assert.match(present.visibleText(false), /Eye run/);
  assert.doesNotMatch(present.visibleText(false), /RAW_ISSUE|Copy Fix Prompt/);
  assert.equal(canvas.find((n) => n.classList.contains('launcher-panel')), null);
  assert.equal(canvas.find((n) => n.classList.contains('seg')), null, 'no Active / History switcher in Founder View');
  // Future: North Star of the active cycle, next priority, open TASKS.md items (text only).
  const future = sectionOf(canvas, 'future').visibleText(false);
  assert.match(future, /NORTH STAR · CYCLE 7/);
  assert.match(future, /Calm cockpit for every founder/);
  assert.match(future, /Next Up · Ship the cockpit/);
  assert.match(future, /Polish the board/, 'markdown emphasis is stripped to plain text');
  assert.match(future, /Write the guide/);
  assert.doesNotMatch(future, /Done item/);
  assert.equal(sectionOf(canvas, 'future').find((n) => n.tagName === 'UL').getAttribute('data-future-tasks'), '2');
  // Nothing planned: a plain hint instead of an empty box.
  const bare = await cockpitUi(cockpitState({ activeTask: null, futureTasks: { open: [], done: [] }, cycles: v2Doc({ cycleTitle: 'C', northStar: '', weeks: [] }) }));
  assert.match(sectionOf(bare.canvas, 'future').visibleText(false), /Nothing planned yet/);
  // CSS: calm, wrapping sections in both themes (theme tokens only).
  const css = renderStudioHtml().match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.match(css, /\.allclear \{[^}]*color: var\(--ok\);/);
  assert.match(css, /\.bnote \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.future li \{ overflow-wrap: anywhere; \}/);
  assert.deepEqual([...ui.errors, ...bare.errors], []);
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

test('v2.7 Live Engine tab: safe-DOM circuit, mission rail, shield, feedback arc, collapsed X-Ray, EventSource lifecycle', async () => {
  const base = tmp();
  const env = studioEnv(base);
  const { repo } = makeProject(base, env);
  writePulse(repo, livePulse());
  const configPath = path.join(base, 'cfg', 'studio-projects.json');
  const { call } = await startStudio({ projects: [repo], configPath, env });
  const ui = await bootUi(fetchVia(call));
  const { app, canvas } = ui;
  await until(() => app.S.state, 'state');
  const sources = [];
  ui.sandbox.EventSource = class {
    constructor(url) { this.url = url; this.listeners = {}; this.closed = false; sources.push(this); }
    addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
    close() { this.closed = true; }
    emit(obj) { for (const fn of this.listeners.live ?? []) fn({ data: JSON.stringify(obj) }); }
  };
  app.goTab('engine');
  assert.equal(canvas.find((n) => n.tagName === 'H2')?.textContent, 'Live Engine');
  const nodes = canvas.findAll((n) => n.classList.contains('enode'));
  assert.equal(nodes.length, 5);
  assert.deepEqual(nodes.map((n) => n.dataset.node), ['01', '02', '03', '04', '05']);
  assert.ok(nodes[2].classList.contains('active'), 'Builder node is live during sandbox_verify');
  assert.ok(nodes[0].classList.contains('done') && nodes[1].classList.contains('done'));
  assert.ok(canvas.find((n) => n.classList.contains('engine-circuit')));
  assert.ok(canvas.find((n) => n.classList.contains('eshield') && n.classList.contains('lit')), 'SawStop shield lit during sandbox_verify');
  assert.match(canvas.textContent, /Self-healing feedback/);
  assert.equal(canvas.find((n) => n.classList.contains('earc')).hidden, false, 'feedback arc shown on round 2');
  assert.match(canvas.textContent, /Brick 1 ✓.*Brick 2 ●.*Brick 3 ○/s);
  const toggle = canvas.find((n) => n.id === 'xray-toggle');
  const drawer = () => canvas.find((n) => n.id === 'xray-drawer');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(drawer().hidden, true, 'X-Ray is collapsed by default');
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, `/api/projects/${encodeURIComponent(projectId(repo))}/live`);

  // Clicking any node opens the scrubbed terminal.
  nodes[3].click();
  assert.equal(drawer().hidden, false);
  const term = canvas.find((n) => n.id === 'xray-term').textContent;
  assert.match(term, /BUILD {3}claude -p/);
  assert.doesNotMatch(term, /sk-abcdefghijklmnop|ghp_ABCDEFGHIJKLMNOP1234/);

  // A pushed PASS pulse: emerald surge on node 05 and the PR button unlock; the arc calms down.
  sources[0].emit(livePulse({ active: false, phase: 'passed', verdict: 'PASS', round: 1, pr_url: 'https://github.com/example/repo/pull/9', stream: ['DONE    PASS'] }));
  const surged = canvas.findAll((n) => n.classList.contains('enode'));
  assert.ok(surged[4].classList.contains('surge'));
  const prLink = canvas.find((n) => n.tagName === 'A' && n.textContent === 'Open PR on GitHub ↗');
  assert.equal(prLink.getAttribute('href'), 'https://github.com/example/repo/pull/9');
  assert.equal(prLink.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(canvas.find((n) => n.classList.contains('earc')).hidden, true);
  assert.equal(sources.length, 1, 'one stream per project, not one per repaint');

  // Leaving the tab closes the stream; coming back opens a fresh one.
  app.goTab('board');
  assert.equal(sources[0].closed, true);
  app.goTab('engine');
  assert.equal(sources.length, 2);
  assert.equal(canvas.find((n) => n.id === 'xray-drawer').hidden, false, 'X-Ray stays where the founder left it');

  // Idle / Replay: with no live pulse the newest run receipt drives the circuit.
  app.S.liveState = null;
  app.S.state.liveState = null;
  app.renderCanvas();
  assert.match(canvas.find((n) => n.id === 'engine-status').textContent, /^Idle · last run/);
  assert.ok(canvas.find((n) => n.id === 'engine-replay'));
  assert.deepEqual(ui.errors, []);
  assert.doesNotMatch(APP_SCRIPT, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);

  // Untrusted PR destinations never become an "Open PR on GitHub" button.
  for (const bad of ['https://example.invalid/fake', 'https://github.com.evil.test/a/b/pull/1', 'https://github.com/a/b/issues/3']) {
    sources.at(-1).emit(livePulse({ active: false, phase: 'passed', verdict: 'PASS', pr_url: bad }));
    assert.ok(!canvas.find((n) => n.tagName === 'A' && /Open PR/.test(n.textContent)), bad);
  }

  // The shield never claims srt protection the run did not have.
  sources.at(-1).emit(livePulse({ sandbox: 'none' }));
  const shield = canvas.find((n) => n.classList.contains('eshield'));
  assert.equal(shield.classList.contains('lit'), false, 'never lit for --sandbox none');
  assert.ok(shield.classList.contains('off'));
  assert.match(shield.textContent, /No sandbox \(none\)/);
  assert.doesNotMatch(shield.textContent, /srt/);
  assert.doesNotMatch(shield.getAttribute('title'), /run inside the srt/);

  // Only the node that actually stopped a needs_human run is failed.
  const statesFor = (over) => {
    sources.at(-1).emit(livePulse({ active: false, phase: 'needs_human', round: 1, ...over }));
    return canvas.findAll((n) => n.classList.contains('enode')).map((n) => ['done', 'fail', 'pending', 'active', 'surge'].find((c) => n.classList.contains(c)));
  };
  assert.deepEqual(statesFor({ verdict: 'BUILDER_ERROR', stage: 'build' }), ['done', 'done', 'fail', 'pending', 'pending']);
  assert.deepEqual(statesFor({ verdict: 'BUILDER_GIT_TAMPER', stage: 'diff_audit' }), ['done', 'done', 'fail', 'pending', 'pending']);
  assert.deepEqual(statesFor({ verdict: 'PR_ERROR', stage: 'diff_audit' }), ['done', 'done', 'done', 'done', 'fail']);
  assert.deepEqual(statesFor({ verdict: 'NEEDS_HUMAN', stage: 'diff_audit' }), ['done', 'done', 'done', 'fail', 'pending']);
  assert.deepEqual(statesFor({ verdict: 'ERROR', stage: 'architect_handoff' }), ['fail', 'pending', 'pending', 'pending', 'pending']);
  assert.deepEqual(statesFor({ verdict: 'REVISE' }), ['done', 'fail', 'pending', 'pending', 'pending']);

  // Valid JSON naming inherited object properties as models never crashes the renderer.
  sources.at(-1).emit(livePulse({ model_build: 'constructor', model_review: '__proto__' }));
  const names = canvas.findAll((n) => n.classList.contains('ename')).map((n) => n.textContent);
  assert.equal(names[2], 'constructor');
  assert.equal(names[1], '__proto__');
  assert.deepEqual(ui.errors, []);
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

test('[Brick C1] Kaizen UI: Model Track Record shows the Wilson 95% CI when present, degrades on legacy payloads, and names the rolling window', async () => {
  const pairings = [
    { model: 'claude-opus-5-5 → r', runs: 10, pass: 4, round1_pass: 4, round1_rate: 40, round1_ci: { low_pct: 16.8, high_pct: 68.7 }, hard_stops: 0, median_duration_ms: 60000 },
    { model: 'b → r', runs: 1, pass: 1, round1_pass: 1, round1_rate: 100, hard_stops: 0, median_duration_ms: 60000 },
  ];
  const fx = stubFetch({
    'GET /api/projects': jsonRes(200, stubProjects('p1')),
    'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { kaizen: { ...kaizenStub('7d', 11), pairings } })),
    'GET /api/projects/p1/kaizen?window=30d': () => jsonRes(200, { ok: true, kaizen: { ...kaizenStub('30d', 11), pairings } }),
    'GET /api/projects/p1/kaizen?window=all': () => jsonRes(200, { ok: true, kaizen: { ...kaizenStub('all', 11), pairings } }),
  });
  const ui = await bootUi(fx.impl);
  const { app, canvas } = ui;
  app.goTab('kaizen');
  const note = () => canvas.find((n) => n.getAttribute?.('data-kaizen-window-note') === 'true')?.textContent;
  assert.equal(note(), 'Rolling 7×24h window (+24h clock-skew tolerance); Cycles Review groups by UTC calendar days.');
  const badges = canvas.findAll((n) => n.classList.contains('badge')).map((n) => n.textContent);
  assert.ok(badges.includes('40% first try (95% CI 16.8–68.7%)'), badges.join(' | '));
  assert.ok(badges.includes('100% first try'), 'legacy row without round1_ci shows the bare rate');
  assert.ok(!badges.some((t) => /100% first try \(/.test(t)));
  const ci = canvas.find((n) => n.getAttribute?.('data-kaizen-ci') === 'true');
  assert.equal(ci.getAttribute('title'), 'Wilson 95% confidence interval across 10 reviewed runs: 16.8%–68.7%.');
  await app.loadKaizen('30d');
  await ui.settle();
  assert.equal(note(), 'Rolling 30×24h window (+24h clock-skew tolerance); Cycles Review groups by UTC calendar days.');
  await app.loadKaizen('all');
  await ui.settle();
  assert.equal(note(), 'All recorded runs in .handoff/runs.jsonl.');
  assert.deepEqual(ui.errors, []);
});

test('[Brick C1] Cycles Review: UTC range on the current period, branch + merge grain together, honest 50-PR cap disclosure, UTC week index', async () => {
  const reviews = buildReviews(dailyRuns(NOW_FIXED), NOW_FIXED);
  const ui0 = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1')) }).impl);
  const sub = ui0.app.reviewSubtitle;
  assert.equal(sub(reviews.weekly[0], 'weekly'), 'Last 7 days · 7 runs · Dec 7 – Dec 13 (UTC)');
  assert.equal(sub(reviews.monthly[0], 'monthly'), 'Last 4 Weeks (28d) · 28 runs · Nov 16 – Dec 13 (UTC)');
  assert.equal(sub(reviews.weekly[1], 'weekly'), 'Nov 30 – Dec 6 · 7 runs', 'older periods are unchanged');
  assert.equal(sub({ ...reviews.weekly[0], scope: 'all_time' }, 'weekly'), 'All time (no runs in last 7d) · 7 runs', 'all-time fallback gets no window range');
  assert.equal(sub({ ...reviews.weekly[0], rangeLabel: '' }, 'weekly'), 'Last 7 days · 7 runs', 'legacy bucket without a range');

  // UTC week index: started 2026-12-14 (UTC), now 2026-12-21T03:00Z → 7d 3h elapsed = Week 2 in every time zone.
  const prevTz = process.env.TZ;
  const ctxDate = vm.runInContext('Date', ui0.sandbox);
  const realNow = ctxDate.now;
  try {
    process.env.TZ = 'America/Los_Angeles'; // a local-midnight parse would start 8 h later (6d 19h elapsed → Week 1)
    ctxDate.now = () => Date.parse('2026-12-21T03:00:00Z');
    const weeks = [1, 2, 3, 4].map((n) => ({ id: 'w' + n, label: 'Week ' + n, items: [] }));
    assert.equal(ui0.app.currentWeekIndex({ status: 'active', startedAt: '2026-12-14', weeks }), 1);
    assert.equal(ui0.app.currentWeekIndex({ status: 'active', startedAt: null, weeks }), 0);
    assert.equal(ui0.app.currentWeekIndex({ status: 'archived', startedAt: '2026-12-14', weeks }), -1);
  } finally {
    ctxDate.now = realNow;
    if (prevTz === undefined) delete process.env.TZ; else process.env.TZ = prevTz;
  }

  const boot = async (github, merges) => {
    const rv = structuredClone(reviews);
    rv.weekly[0].verifiedMerges = merges;
    const ui = await bootUi(stubFetch({ 'GET /api/projects': jsonRes(200, stubProjects('p1')), 'GET /api/projects/p1/state': () => jsonRes(200, stubState('p1', { reviews: rv, github })) }).impl);
    ui.app.goTab('cycles');
    const scope = ui.canvas.find((n) => n.getAttribute?.('data-review-scope') === 'true').textContent;
    return { text: ui.canvas.textContent, scope, ui };
  };
  const capped = await boot({ status: 'ok', incompleteClosed: true }, 1);
  assert.match(capped.text, /Last 7 days · 7 runs · Dec 7 – Dec 13 \(UTC\)/);
  assert.match(capped.text, /3 branches passed · 1\+ verified merge(?!s)/, 'branch grain stays visible; merges are a floor under the cap');
  assert.ok(capped.scope.startsWith('Totals count CLI-logged Gear runs only — not every GitHub pull request.'));
  assert.match(capped.scope, /Verified merges check the newest 50 closed GitHub PRs plus local Git ancestry/);
  const full = await boot({ status: 'ok', incompleteClosed: false }, 3);
  assert.match(full.text, /3 branches passed · 3 verified merges/);
  assert.doesNotMatch(full.text, /3\+ verified/, 'no "+" when the cap was not hit');
  assert.equal(full.scope, 'Totals count CLI-logged Gear runs only — not every GitHub pull request.');
  const none = await boot({ status: 'ok', incompleteClosed: true }, 0);
  assert.match(none.text, /3 branches passed/);
  assert.doesNotMatch(none.text, /verified merge/, 'zero merges are never mentioned as merges');
  for (const u of [ui0, capped.ui, full.ui, none.ui]) assert.deepEqual(u.errors, []);
});

test('[Brick C1] Board dismissal: metrics and the active project rail move together, fresh server counts survive loadProjects, All clear stays fail-closed', async () => {
  const prUrl = 'https://github.com/acme/app/pull/70';
  const active = [
    { timestamp: hoursAgo(3), branch: 'feat/eye', verdict: 'NEEDS_HUMAN', title: 'Eye run', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: RAW', board: { mode: 'active', status: 'needs_eye', pr: null } },
    { timestamp: hoursAgo(2), branch: 'feat/ready', verdict: 'PASS', title: 'Ready run', rounds: 1, max_rounds: 2, pr_url: prUrl, board: { mode: 'active', status: 'ready', pr: { number: 70, url: prUrl, state: 'OPEN' } } },
    { timestamp: hoursAgo(1), branch: 'feat/pr-only', verdict: null, title: 'Hand-made PR', board: { mode: 'active', status: 'pr_open', kind: 'pr', pr: { number: 71, url: 'https://github.com/acme/app/pull/71', state: 'OPEN' } } },
  ];
  // openPrCount 3: one more open PR has no card in this list — it must never be subtracted by a dismissal.
  const summary = { activeCount: 3, needsEyeCount: 1, readyCount: 1, openPrCount: 3, historyCount: 0 };
  const st = stubState('p1', { activeRuns: active, historyRuns: [], runs: active, github: { status: 'ok' }, boardSummary: summary });
  let server = { ...st.project, ...summary, runningJobId: null, runningMode: null };
  const fx = stubFetch({ 'GET /api/projects': () => jsonRes(200, { projects: [{ ...server }] }), 'GET /api/projects/p1/state': () => jsonRes(200, st) });
  const ui = await bootUi(fx.impl, { dev: true });
  const { app, canvas } = ui;
  const metricV = (k) => canvas.findAll((n) => n.classList.contains('metric')).find((m) => m.children[0].textContent === k).children[1].textContent;
  const rail = () => { const p = app.S.projects.find((x) => x.id === 'p1'); return [p.activeCount, p.needsEyeCount, p.readyCount, p.openPrCount]; };
  assert.equal(metricV('Open PRs / Ready'), '3 / 1');
  assert.equal(metricV('Needs Your Eye'), '1');
  assert.deepEqual(rail(), [3, 1, 1, 3]);

  // Pure helper: no double subtraction on the server count; legacy payloads count visible cards only.
  const hideReady = new Set([app.runKey(active[1])]);
  assert.deepEqual({ ...app.visibleBoardCounts(st, hideReady) }, { activeCount: 2, readyCount: 0, needsEyeCount: 1, openPrCount: 2 });
  const legacy = { ...st, activeRuns: undefined, historyRuns: undefined, boardSummary: undefined };
  assert.equal(app.visibleBoardCounts(legacy, new Set()).openPrCount, 2, 'legacy: open PR cards on the board');
  assert.equal(app.visibleBoardCounts(legacy, hideReady).openPrCount, 1, 'legacy: a dismissed card is subtracted exactly once');
  assert.deepEqual({ ...app.dismissalDeltas(st, hideReady) }, { active: 1, needsEye: 0, ready: 1, openPr: 1 });

  // Dismiss the Ready PR card, then the Needs-Your-Eye card: Board metrics and the rail agree at once.
  app.setDismissed(active[1], true);
  assert.equal(metricV('Open PRs / Ready'), '2 / 0');
  assert.deepEqual(rail(), [2, 1, 0, 2]);
  app.setDismissed(active[0], true);
  assert.equal(metricV('Needs Your Eye'), '0');
  assert.deepEqual(rail(), [1, 0, 0, 2]);
  assert.equal(app.boardAllClear(st, []), false, 'locally hidden cards never make the board All clear');

  // Same server snapshot re-read by the project list: local dismissals stay applied, the running job comes through.
  server = { ...server, runningJobId: 'job-8', runningMode: 'single' };
  await app.loadProjects();
  assert.deepEqual(rail(), [1, 0, 0, 2], 'unchanged server snapshot keeps this browser’s dismissals');
  assert.equal(app.S.projects.find((x) => x.id === 'p1').runningJobId, 'job-8');

  // The server reports a NEW unresolved run and a running job alongside the existing cards: local dismissals stay
  // applied to the 2 hidden cards while the new unresolved run surfaces immediately and the fresh running job wins.
  const baseCards = [
    { key: app.runKey(active[0]), needsEye: true, ready: false, openPrKey: '' },
    { key: app.runKey(active[1]), needsEye: false, ready: true, openPrKey: active[1].board.pr.url },
    { key: app.runKey(active[2]), needsEye: false, ready: false, openPrKey: active[2].board.pr.url },
  ];
  const addedCard = { key: 'feat/new-fail|' + hoursAgo(0), needsEye: true, ready: false, openPrKey: '' };
  server = { ...server, activeCount: 4, needsEyeCount: 2, readyCount: 1, openPrCount: 3, activeCards: [...baseCards, addedCard], runningJobId: 'job-9', runningMode: 'single' };
  await app.loadProjects();
  const p = () => app.S.projects.find((x) => x.id === 'p1');
  assert.deepEqual(rail(), [2, 1, 0, 2], 'local dismissals stay applied while the new unresolved run surfaces');
  assert.equal(p().runningJobId, 'job-9', 'cached job never overwrites the fresh running job');
  assert.equal(p().runningMode, 'single');

  // Restore both cards: Board metrics come back; the rail keeps the fresher server counts AND the running job.
  app.setDismissed(active[0], false);
  app.setDismissed(active[1], false);
  assert.equal(metricV('Open PRs / Ready'), '3 / 1');
  assert.equal(metricV('Needs Your Eye'), '1');
  assert.deepEqual(rail(), [4, 2, 1, 3], 'restoring never rolls the rail back to the stale state’s counts');
  assert.equal(p().runningJobId, 'job-9', 'restoring never clears the fresh running job');
  assert.equal(p().runningMode, 'single');
  assert.deepEqual(ui.errors, []);
});

test('[Brick C1] Rail: activeCards keeps dismissals across unrelated PR edits AND surfaces superseding runs', async () => {
  const oldFail = { timestamp: hoursAgo(3), branch: 'feat/x', verdict: 'NEEDS_HUMAN', title: 'Old fail', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: RAW' };
  const prOld = { headRefName: 'feat/pr-only', url: 'https://github.com/o/r/pull/99', number: 99, state: 'OPEN', isDraft: false, title: 'Old PR title', updatedAt: hoursAgo(4) };
  const board1 = classifyBoardRuns([oldFail], {}, { status: 'ok', openPrs: [prOld], closedPrs: [] });
  const st = stubState('p1', { activeRuns: board1.activeRuns, historyRuns: board1.historyRuns, runs: [oldFail], github: { status: 'ok' }, boardSummary: board1.boardSummary });
  const snap = (board) => ({ ...st.project, ...board.boardSummary, activeCards: activeCardsOf(board), runningJobId: null, runningMode: null });
  let server = snap(board1);
  const fx = stubFetch({ 'GET /api/projects': () => jsonRes(200, { projects: [{ ...server }] }), 'GET /api/projects/p1/state': () => jsonRes(200, st) });
  const ui = await bootUi(fx.impl, { dev: true });
  const { app } = ui;
  const rail = () => { const p = app.S.projects.find((x) => x.id === 'p1'); return [p.activeCount, p.needsEyeCount]; };
  app.setDismissed(board1.activeRuns.find((r) => r.branch === 'feat/x'), true);
  assert.deepEqual(rail(), [1, 0]);
  await app.loadProjects();
  assert.deepEqual(rail(), [1, 0], 'dismissed failure stays hidden while unrelated open PR remains active');

  // Edit the unrelated PR title & bump updatedAt past oldFail so classifyBoardRuns reorders the cards.
  const prEdited = { ...prOld, title: 'Edited PR title', updatedAt: hoursAgo(1) };
  const board2 = classifyBoardRuns([oldFail], {}, { status: 'ok', openPrs: [prEdited], closedPrs: [] });
  assert.notEqual(board2.activeRuns[0].branch, board1.activeRuns[0].branch, 'newer PR updatedAt genuinely reorders activeRuns');
  server = snap(board2);
  assert.deepEqual(server.activeCards.map((c) => c.key), ['pr|https://github.com/o/r/pull/99', 'feat/x|' + oldFail.timestamp]);
  await app.loadProjects();
  assert.deepEqual(rail(), [1, 0], 'unrelated PR edit & card reorder never flashes dismissed card back as needing attention');

  // A NEW, undismissed failure on the same branch supersedes the dismissed run (new timestamp -> new key from activeCardsOf).
  const newFail = { ...oldFail, timestamp: hoursAgo(0), title: 'New fail' };
  const board3 = classifyBoardRuns([newFail, oldFail], {}, { status: 'ok', openPrs: [prEdited], closedPrs: [] });
  server = snap(board3);
  await app.loadProjects();
  assert.deepEqual(rail(), [2, 1], 'superseding run on the same branch immediately surfaces in the rail');
  assert.equal(app.S.projects.find((x) => x.id === 'p1').needsEyeCount, 1);

  Object.assign(st, { activeRuns: board3.activeRuns, historyRuns: board3.historyRuns, runs: [newFail, oldFail], boardSummary: board3.boardSummary });
  await app.loadState();
  assert.deepEqual(rail(), [2, 1], 'the superseding run stays visible after the state reload');
  assert.deepEqual(ui.errors, []);
});

test('[Brick C1] boardAllClear stays false when a card is dismissed locally on current AND legacy payloads', async () => {
  const run = { timestamp: hoursAgo(2), branch: 'feat/eye', verdict: 'NEEDS_HUMAN', title: 'Eye run', rounds: 2, max_rounds: 2, issue: 'reviewer FAIL: RAW' };
  const clear = cockpitState();
  const ui = await cockpitUi(clear);
  const { app } = ui;
  assert.equal(app.boardAllClear(clear, []), true, 'control: a truly empty board is All clear');
  const current = cockpitState({ activeRuns: [{ ...run, board: { mode: 'active', status: 'needs_eye', pr: null } }], runs: [run], boardSummary: { activeCount: 1, needsEyeCount: 1, readyCount: 0, openPrCount: 0, historyCount: 0 } });
  assert.equal(app.boardAllClear(current, []), false, 'current payload: the server still has an active card');
  const legacy = cockpitState({ runs: [run] });
  delete legacy.activeRuns;
  delete legacy.historyRuns;
  delete legacy.boardSummary;
  assert.equal(app.boardAllClear(legacy, []), false, 'legacy payload: a re-split without dismissals still finds the card');
  assert.deepEqual(ui.errors, []);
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
