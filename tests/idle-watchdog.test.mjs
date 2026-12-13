// PR #49: activity-resetting idle watchdog, stream-json extraction, reviewer policy-refusal guard, Kaizen compat.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runWithGroupWatchdog, WATCHDOG_DRIVER } from '../lib/sandbox.mjs';
import {
  resolveIdleTimeout, resolveStepTimeout, normalizeReportedModelSlug, parseReportedModel, isStreamEventFragment,
  sanitizeBuilderStderr, extractClaudeOutput, detectReviewerPolicyRefusal, parseBriefFrontmatter,
} from '../lib/runner.mjs';
import { analyzeKaizen, classifyRun, formatKaizenReport, isReviewSkipped } from '../lib/kaizen.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;
const posix = process.platform !== 'win32';
const isRoot = process.getuid?.() === 0;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-idle-'));
  tmpDirs.push(d);
  return d;
};

// ── End-to-end harness: mock claude/codex/gh/srt binaries + a temp Git repo (zero network, zero real LLM calls) ──────

// Every mock counts its calls and records argv + stdin into $MOCK_STATE, then runs `body` (CommonJS).
const PRELUDE = (name) => `const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
// The Reviewer (codex) runs with a strict allowlist env (MOCK_STATE stripped): fall back to <base>/state next to <base>/bin.
const STATE = process.env.MOCK_STATE || path.join(__dirname, '..', 'state');
const countFile = path.join(STATE, '${name}.count');
const n = (fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0) + 1;
fs.writeFileSync(countFile, String(n));
const args = process.argv.slice(2);
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
fs.writeFileSync(path.join(STATE, '${name}-' + n + '.stdin'), stdin);
fs.writeFileSync(path.join(STATE, '${name}-' + n + '.args'), JSON.stringify(args));
`;

const CLAUDE_EDIT = `fs.appendFileSync(path.join(process.cwd(), 'README.md'), '\\nbuilder edit ' + n + '\\n');`;
const CLAUDE_NEW_FILE = `fs.writeFileSync(path.join(process.cwd(), 'out-' + n + '.txt'), 'builder ' + n + '\\n');`;
// The nth codex call writes the nth reply (the last one repeats) to its -o verdict file and exits 0.
const codexSays = (...replies) => `const v = ${JSON.stringify(replies)};
fs.writeFileSync(args[args.indexOf('-o') + 1], v[Math.min(n, v.length) - 1] + '\\n');`;
// Disk-driven codex for plan-review (the Reviewer env is a strict allowlist, so FAKE_* env vars never reach it):
// <state>/fake.json FAKE_REVIEW → -o file, optional FAKE_TAMPER edit, exit FAKE_EXIT.
const CODEX_ENV = `const FAKE = JSON.parse(fs.readFileSync(path.join(STATE, 'fake.json'), 'utf8'));
if (FAKE.FAKE_TAMPER) fs.appendFileSync(path.join(process.cwd(), 'README.md'), 'tamper\\n');
fs.writeFileSync(args[args.indexOf('-o') + 1], FAKE.FAKE_REVIEW ?? '');
process.exit(Number(FAKE.FAKE_EXIT ?? 0));`;
const GH = `console.log('https://github.com/example/repo/pull/' + n);`;
const SRT_PASSTHROUGH = `if (args[0] !== '--settings') process.exit(97);
const rest = args[2] === '--' ? args.slice(3) : args.slice(2);
const r = rest[0] === '-c' ? spawnSync('sh', ['-c', rest[1]], { stdio: 'inherit' }) : spawnSync(rest[0], rest.slice(1), { stdio: 'inherit' });
process.exit(r.status ?? 1);`;

const RUN_BRIEF = '# Test Brief\n\n## Objective\nAppend one line to README.md.\n\n## Notes\nNothing else.\n';
const PLAN_BRIEF = '# Planned Brief\n\n## Objective\nAdd a thing to README.md.\n';
const queueBrief = (title) => `# ${title}\n\n## Objective\nCreate one new file.\n`;
const TIMEOUT_ENV = ['PROJECT000_STEP_TIMEOUT_MS', 'PROJECT000_STEP_TIMEOUT_SEC', 'PROJECT000_IDLE_TIMEOUT_MS', 'PROJECT000_IDLE_TIMEOUT_SEC'];

function setup({ claude = CLAUDE_EDIT, codex = codexSays('VERDICT: PASS'), srt = SRT_PASSTHROUGH, remote = false } = {}) {
  const base = tmp();
  const state = path.join(base, 'state');
  const binDir = path.join(base, 'bin');
  fs.mkdirSync(state);
  fs.mkdirSync(binDir);
  const setMock = (name, body) => {
    const p = path.join(binDir, name);
    fs.writeFileSync(p, `#!${NODE}\n${PRELUDE(name)}${body}\n`, { mode: 0o755 });
    return p;
  };
  const gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '');
  const env = {
    ...process.env,
    MOCK_STATE: state,
    PROJECT000_CLAUDE_BIN: setMock('claude', claude),
    PROJECT000_CODEX_BIN: setMock('codex', codex),
    PROJECT000_GH_BIN: setMock('gh', GH),
    PROJECT000_SRT_BIN: setMock('srt', srt),
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  // Hermetic: an owner's exported model / timeout defaults must never leak into the assertions below.
  for (const k of ['PROJECT000_MODEL_BUILD', 'PROJECT000_MODEL_REVIEW', ...TIMEOUT_ENV]) delete env[k];
  const repo = path.join(base, 'repo');
  const init = spawnSync(NODE, [CLI, 'init', repo, '--name', 'Idle Test'], { encoding: 'utf8', env });
  assert.equal(init.status, 0, init.stderr);
  const g = (args, cwd = repo) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init']);
  if (remote) {
    const remoteDir = path.join(base, 'remote.git');
    g(['init', '-q', '--bare', '-b', 'main', remoteDir], base);
    g(['remote', 'add', 'origin', remoteDir]);
    g(['push', '-q', '-u', 'origin', 'main']);
  }
  const brief = path.join(base, 'brief.md');
  fs.writeFileSync(brief, RUN_BRIEF);
  const handoff = path.join(repo, '.handoff');
  // `nodeArgs` (e.g. --require <shim>) are passed to the CLI's own Node process only.
  const cliWith = (nodeArgs, ...args) => spawnSync(NODE, [...nodeArgs, CLI, ...args], { cwd: ROOT, encoding: 'utf8', env });
  const cli = (...args) => cliWith([], ...args);
  const run = (branch, ...extra) => cli('run', repo, '--brief', brief, '--branch', branch, '--sandbox', 'none', ...extra);
  // plan-review reads the default (gitignored) <repo>/.handoff/builder.md.
  const writePlanBrief = (text = `---\nbranch: feat/planned\n---\n${PLAN_BRIEF}`) => {
    fs.mkdirSync(handoff, { recursive: true });
    fs.writeFileSync(path.join(handoff, 'builder.md'), text);
  };
  const plan = (...args) => cli('plan-review', repo, ...args);
  const queueDir = path.join(handoff, 'queue');
  const writeBriefs = (briefs) => {
    fs.rmSync(queueDir, { recursive: true, force: true });
    fs.mkdirSync(queueDir, { recursive: true });
    for (const [name, text] of Object.entries(briefs)) fs.writeFileSync(path.join(queueDir, name), text);
  };
  const count = (name) => (fs.existsSync(path.join(state, `${name}.count`)) ? Number(fs.readFileSync(path.join(state, `${name}.count`), 'utf8')) : 0);
  const stdinOf = (name, n) => fs.readFileSync(path.join(state, `${name}-${n}.stdin`), 'utf8');
  const argsOf = (name, n) => JSON.parse(fs.readFileSync(path.join(state, `${name}-${n}.args`), 'utf8'));
  const logFile = path.join(handoff, 'runs.jsonl');
  const runs = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const digestFile = path.join(handoff, 'queue-last.md');
  return {
    base, repo, brief, env, state, handoff, g, cli, cliWith, run, plan, writePlanBrief, setMock, queueDir, writeBriefs,
    count, stdinOf, argsOf, logFile, runs, digestFile,
  };
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === 'ESRCH') return false;
    throw err;
  }
}

function killIfAlive(pid) {
  if (!pid || !isPidAlive(pid)) return;
  try { process.kill(pid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
}

const readPid = (file) => (fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8').trim()) || null : null);

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function waitForPid(file, ms = 8000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const pid = readPid(file);
    if (pid) return pid;
    await sleep(20);
  }
  return null;
}

test('resolveIdleTimeout: precedence, defaults, validation; step default is 3600s', () => {
  assert.deepEqual(resolveIdleTimeout(undefined, undefined, {}), { ms: 600000, label: '600s' });
  assert.deepEqual(resolveStepTimeout(undefined, undefined, {}), { ms: 3600000, label: '3600s' });
  assert.equal(resolveIdleTimeout('30', '40', {}).ms, 30000);
  assert.equal(resolveIdleTimeout(undefined, '40', { PROJECT000_IDLE_TIMEOUT_SEC: '5' }).ms, 40000);
  assert.equal(resolveIdleTimeout(undefined, undefined, { PROJECT000_IDLE_TIMEOUT_MS: '250' }).label, '250ms');
  assert.equal(resolveIdleTimeout(undefined, undefined, { PROJECT000_IDLE_TIMEOUT_SEC: '9' }).ms, 9000);
  assert.match(resolveIdleTimeout('0', undefined, {}).error, /--idle-timeout/);
  assert.match(resolveIdleTimeout(undefined, undefined, { PROJECT000_IDLE_TIMEOUT_MS: '10' }).error, /IDLE_TIMEOUT_MS/);
  assert.equal(parseBriefFrontmatter('---\nidle_timeout: 90\n---\nbody').meta.idleTimeout, '90');
});

test('idle watchdog: silent child expires as idle; continuous output hits hard_cap; stdout/stderr reset idle', { skip: !posix }, () => {
  const silent = runWithGroupWatchdog(NODE, ['-e', 'setTimeout(()=>{}, 20000)'], { cwd: os.tmpdir(), timeoutMs: 15000, idleTimeoutMs: 400 });
  assert.equal(silent.error?.code, 'ETIMEDOUT');
  assert.equal(silent.error.timeoutKind, 'idle');
  assert.match(silent.error.message, /idle — no observable activity for 400ms/);

  const chatty = runWithGroupWatchdog(NODE, ['-e', 'setInterval(()=>process.stderr.write("x"), 100); setTimeout(()=>{}, 20000)'], { cwd: os.tmpdir(), timeoutMs: 1500, idleTimeoutMs: 600 });
  assert.equal(chatty.error?.code, 'ETIMEDOUT');
  assert.equal(chatty.error.timeoutKind, 'hard_cap');
  assert.match(chatty.error.message, /timed out after 1500ms/);

  const ok = runWithGroupWatchdog(NODE, ['-e', 'let n=0; const t=setInterval(()=>{process.stdout.write("."); if(++n>8){clearInterval(t)}}, 150)'], { cwd: os.tmpdir(), timeoutMs: 15000, idleTimeoutMs: 500 });
  assert.equal(ok.error, null);
  assert.equal(ok.status, 0);
});

test('idle watchdog: idleTimeoutMs >= timeoutMs arms only the hard cap', { skip: !posix }, () => {
  const r = runWithGroupWatchdog(NODE, ['-e', 'setTimeout(()=>{}, 20000)'], { cwd: os.tmpdir(), timeoutMs: 600, idleTimeoutMs: 600 });
  assert.equal(r.error.timeoutKind, 'hard_cap');
});

// Recursive fs.watch is best-effort (it can fail with EMFILE/ENOSPC in restricted sandboxes); probe before asserting on it.
const watchWorks = (dir) => new Promise((resolve) => {
  let w;
  let writeTimer;
  let giveUpTimer;
  const finish = (ok) => {
    clearTimeout(writeTimer);
    clearTimeout(giveUpTimer);
    try { w?.close(); } catch { /* ignore */ }
    resolve(ok);
  };
  try {
    w = fs.watch(dir, { recursive: true }, () => finish(true));
    w.on('error', () => finish(false));
  } catch {
    finish(false);
    return;
  }
  writeTimer = setTimeout(() => fs.writeFileSync(path.join(dir, 'probe'), '1'), 50);
  giveUpTimer = setTimeout(() => finish(false), 800);
});

test('idle watchdog: activityDir writes reset idle for a silent child', { skip: !posix }, async (t) => {
  const dir = tmp();
  try {
    if (!(await watchWorks(dir))) {
      t.skip('recursive fs.watch unavailable in this environment');
      return;
    }
    const script = `const fs=require('fs');let n=0;const t=setInterval(()=>{fs.writeFileSync(${JSON.stringify(path.join(dir, 'f.txt'))},String(n));if(++n>8)clearInterval(t)},150)`;
    const withDir = runWithGroupWatchdog(NODE, ['-e', script], { cwd: dir, timeoutMs: 15000, idleTimeoutMs: 600, activityDir: dir });
    assert.equal(withDir.error, null);
    const withoutDir = runWithGroupWatchdog(NODE, ['-e', script], { cwd: dir, timeoutMs: 15000, idleTimeoutMs: 600 });
    // Without activityDir the writes are invisible, but the silent child exits (~1.4s) only after idle would fire at 600ms.
    assert.equal(withoutDir.error?.timeoutKind, 'idle');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('model slug normalization is shared by banners and stream events', () => {
  assert.equal(normalizeReportedModelSlug('real/slug:v1@x'), 'real/slug:v1@x');
  for (const bad of ['-m', '(default)', 'none', 'UNKNOWN', 'a b', '', null]) assert.equal(normalizeReportedModelSlug(bad), null);
  assert.equal(parseReportedModel('model: real/slug:v1@x'), 'real/slug:v1@x');
  assert.equal(parseReportedModel('model: unknown\nmodel: ok-1'), 'ok-1');
});

test('extractClaudeOutput: result text only, never tool events; plain text falls back', () => {
  const SECRET = 'SYNTHETIC_SECRET_MARKER_123';
  const lines = [
    JSON.stringify({ type: 'system', model: 'claude-x' }),
    JSON.stringify({ type: 'assistant', message: { model: 'real/slug:v1@x', content: [{ type: 'text', text: 'working' }, { type: 'tool_use', input: { cmd: SECRET } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: SECRET }] } }),
    JSON.stringify({ type: 'result', result: 'LEARNING_WHAT: done' }),
  ].join('\n');
  const out = extractClaudeOutput(lines);
  assert.equal(out.isStreamJson, true);
  assert.equal(out.model, 'real/slug:v1@x');
  assert.equal(out.text, 'LEARNING_WHAT: done');
  assert.ok(!out.text.includes(SECRET));

  const truncated = `{"type":"user","message":{"content":[{"type":"tool_result","content":"${SECRET}`;
  const t = extractClaudeOutput(truncated);
  assert.equal(t.isStreamJson, true);
  assert.equal(t.text, '');

  const assistantOnly = extractClaudeOutput(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } }));
  assert.equal(assistantOnly.text, 'hello');

  const plain = extractClaudeOutput('just text\nLEARNING_WHAT: x');
  assert.deepEqual(plain, { text: 'just text\nLEARNING_WHAT: x', model: null, isStreamJson: false });
});

test('sanitizeBuilderStderr drops complete and truncated stream events', () => {
  const SECRET = 'SYNTHETIC_SECRET_MARKER_456';
  assert.equal(isStreamEventFragment(`{"type":"user","x":"${SECRET}`), true);
  assert.equal(isStreamEventFragment('plain diagnostic'), false);
  const s = sanitizeBuilderStderr(`boom\n{"type":"user","content":"${SECRET}"}\n{"tool_result":"${SECRET}\nlogin required`);
  assert.ok(!s.includes(SECRET));
  assert.match(s, /boom/);
  assert.match(s, /login required/);
});

test('detectReviewerPolicyRefusal: real refusals only', () => {
  assert.equal(detectReviewerPolicyRefusal('I can’t help with that request.'), true);
  assert.equal(detectReviewerPolicyRefusal("I cannot conduct a vulnerability assessment of this code."), true);
  assert.equal(detectReviewerPolicyRefusal("Sorry, but I can't comply with this."), true);
  assert.equal(detectReviewerPolicyRefusal('I cannot complete the security review because the diff is missing'), false);
  assert.equal(detectReviewerPolicyRefusal('test failed: "I cannot help with that request"'), false);
  assert.equal(detectReviewerPolicyRefusal('> I cannot help with that request\nfine'), false);
  assert.equal(detectReviewerPolicyRefusal('```\nI cannot help with that request\n```'), false);
  assert.equal(detectReviewerPolicyRefusal('VERDICT: PASS\nLooks good.'), false);
});

test('kaizen: policy refusal counts as reviewer participation and has its own anchored category', () => {
  const refusal = { verdict: 'NEEDS_HUMAN', issue: 'reviewer policy refusal (no VERDICT) — stopped without burning a further Builder retry' };
  assert.equal(isReviewSkipped(refusal), false);
  assert.equal(classifyRun(refusal).key, 'reviewer_policy_refusal');
  const fail = { verdict: 'NEEDS_HUMAN', issue: 'reviewer FAIL: [S1] mentions reviewer policy refusal handling' };
  assert.match(classifyRun(fail).key, /^reviewer_fail:/);
  assert.equal(isReviewSkipped({ verdict: 'NEEDS_HUMAN', issue: 'reviewer timed out (idle — no output for 600s) — killed by watchdog (treated as FAIL)' }), false);
  assert.equal(classifyRun({ verdict: 'NEEDS_HUMAN', issue: 'reviewer timed out (idle — no output for 600s) — killed by watchdog (treated as FAIL)' }).key, 'reviewer_timeout');
  assert.equal(classifyRun({ verdict: 'NEEDS_HUMAN', issue: 'local verification timed out (idle — test cmd, no observable activity for 600s) — killed by watchdog; reviewer skipped' }).key, 'local_timeout');
});

// ── Blocker 1 [S0] — Builder diagnostics never leak stream-json tool events ─────────────────────────────────────────

const MARKER = 'SYNTHETIC_SENSITIVE_MARKER_7f3a91';
const TOOL_EVENT = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: `token=${MARKER}` }] } });
const TRUNCATED_EVENT = TOOL_EVENT.slice(0, TOOL_EVENT.indexOf(MARKER) + MARKER.length); // cut mid-string: no closing quote / braces
const LEAK_VARIANTS = {
  'complete tool event': TOOL_EVENT,
  'truncated tool event': TRUNCATED_EVENT,
  'error:-prefixed complete tool event': `error: ${TOOL_EVENT}`,
  'error:-prefixed truncated tool event': `error: ${TRUNCATED_EVENT}`,
  '[stderr]-prefixed tool_result object': `[stderr] {"tool_result":"${MARKER}"}`,
  'backslash-escaped event echoed inside a quoted log line': `error: ${JSON.stringify(TOOL_EVENT)}`,
};

test('[S0] stream-event fragments are detected behind any prefix (stdout extraction + stderr sanitization)', () => {
  for (const [label, line] of Object.entries(LEAK_VARIANTS)) {
    assert.equal(isStreamEventFragment(line), true, label);
    assert.equal(isStreamEventFragment(`   ${line}`), true, `${label} (indented)`);
    const only = extractClaudeOutput(`${line}\n`);
    assert.equal(only.isStreamJson, true, `${label}: never falls through as plain text`);
    assert.equal(only.text, '', label);
    const mixed = extractClaudeOutput(`plain banner line\n${line}\nmore plain text`);
    assert.equal(mixed.isStreamJson, true, label);
    assert.equal(mixed.text.includes(MARKER), false, label);
    assert.equal(sanitizeBuilderStderr(`claude: login required\n${line}\nquota exceeded`), 'claude: login required\nquota exceeded', label);
  }
  for (const remnant of [
    `{"session_id":"s-1","x":"${MARKER}`,
    `warn: {"parent_tool_use_id":null,"x":"${MARKER}"}`,
    `tail of a cut event ,"tool_use","input":"${MARKER}"}`,
  ]) assert.equal(isStreamEventFragment(remnant), true, remnant);
  for (const safe of ['plain diagnostic', 'error: quota exceeded', 'Error: {code: 429} rate limited', 'usage: claude [options] {prompt}', 'the "type" field is required']) {
    assert.equal(isStreamEventFragment(safe), false, safe);
  }
  // Plain-text (non-stream) Builder output stays 100% backward compatible.
  assert.deepEqual(extractClaudeOutput('error: quota exceeded\nLEARNING_WHAT: x'), { text: 'error: quota exceeded\nLEARNING_WHAT: x', model: null, isStreamJson: false });
});

// Failing Builder: one safe diagnostic line on stderr, then `line` on BOTH stderr and stdout, exit 2.
const leakyClaude = (line) => `process.stderr.write(${JSON.stringify(`claude: login required\n${line}\n`)});
process.stdout.write(${JSON.stringify(line)});
process.exit(2);`;

test('[S0] e2e run: complete / truncated / prefixed tool events from a failing Builder never reach the console, runs.jsonl, or the Round 2 prompt', () => {
  for (const [label, line] of Object.entries(LEAK_VARIANTS)) {
    const s = setup({ claude: leakyClaude(line) });
    const res = s.run('feat/leak', '--max-rounds', '2');
    assert.equal(res.status, 1, `${label}: ${res.stdout}${res.stderr}`);
    assert.equal(s.count('claude'), 2, `${label}: the Round 1 Builder failure is retried once`);
    assert.equal(s.count('codex'), 0, label);
    const round2 = s.stdinOf('claude', 2);
    const surfaces = {
      'console stdout': res.stdout,
      'console stderr': res.stderr,
      '.handoff/runs.jsonl': fs.readFileSync(s.logFile, 'utf8'),
      'Round 2 Builder prompt': round2,
    };
    for (const [where, text] of Object.entries(surfaces)) assert.equal(text.includes(MARKER), false, `${label}: marker leaked into ${where}`);
    assert.ok(round2.includes('Builder process failed in the previous round:\nclaude: login required'), `${label}: safe diagnostics still reach Round 2`);
    assert.match(res.stdout, /^FAIL {4}builder failed \(exit 2\): claude: login required$/m, label);
    const [entry] = s.runs();
    assert.equal(entry.verdict, 'BUILDER_ERROR', label);
    assert.equal(entry.rounds, 2, label);
    assert.equal(entry.issue, 'builder failed (exit 2): claude: login required', label);
    assert.equal(entry.last_blockers, 'claude: login required', label);
  }
});

const CARD = {
  what: 'The watchdog now notices silence.',
  how: 'It restarts a short timer on every sign of life.',
  why: 'Stuck steps stop wasting an hour.',
  watch: 'Quiet long tests need a longer idle limit.',
};
// Successful Builder speaking Claude stream-json: system + assistant (text + tool_use) + user tool_result + final result.
const streamClaude = (systemModel, assistantModel) => {
  const events = [
    { type: 'system', subtype: 'init', model: systemModel, session_id: 'sess-1' },
    { type: 'assistant', message: { model: assistantModel, content: [{ type: 'text', text: 'working' }, { type: 'tool_use', name: 'Bash', input: { command: `echo ${MARKER}` } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: `token=${MARKER}` }] } },
    { type: 'result', subtype: 'success', result: `All done.\nLEARNING_WHAT: ${CARD.what}\nLEARNING_HOW: ${CARD.how}\nLEARNING_WHY: ${CARD.why}\nLEARNING_WATCH: ${CARD.watch}` },
  ];
  return `${CLAUDE_EDIT}
process.stdout.write(${JSON.stringify(`${events.map((e) => JSON.stringify(e)).join('\n')}\n`)});`;
};

test('e2e run: stream-json success keeps the Learning Card + real/slug:v1@x, rejects -m / unknown slugs, and never surfaces tool events', () => {
  const ok = setup({ claude: streamClaude('claude-x', 'real/slug:v1@x') });
  const res = ok.run('feat/stream-ok', '--max-rounds', '1', '--model-build', 'req-alias');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.deepEqual(ok.argsOf('claude', 1).slice(0, 4), ['-p', '--verbose', '--output-format', 'stream-json']);
  const [entry] = ok.runs();
  assert.equal(entry.verdict, 'PASS');
  assert.equal(entry.model_build, 'real/slug:v1@x', 'the slug the stream reported wins over the requested alias');
  assert.deepEqual(entry.learning, CARD);
  for (const text of [res.stdout, res.stderr, fs.readFileSync(ok.logFile, 'utf8')]) assert.equal(text.includes(MARKER), false);

  const bad = setup({ claude: streamClaude('unknown', '-m') });
  const badRes = bad.run('feat/stream-bad-slug', '--max-rounds', '1', '--model-build', 'req-alias');
  assert.equal(badRes.status, 0, badRes.stdout + badRes.stderr);
  const [badEntry] = bad.runs();
  assert.equal(badEntry.verdict, 'PASS');
  assert.equal(badEntry.model_build, 'req-alias', 'rejected slugs (-m / unknown) are never recorded');
  assert.deepEqual(badEntry.learning, CARD);
});

// ── Blocker 2 [S1] — quoted / fenced refusal fixtures are not policy refusals ───────────────────────────────────────

const REFUSAL = 'I can\u2019t help with that request.';
const REFUSAL_ISSUE = 'reviewer policy refusal (no VERDICT) — stopped without burning a further Builder retry';
const QUOTED_FIXTURE = "test failed: 'I can\u2019t help with that request'";
const TILDE_FIXTURE = 'The suite printed:\n~~~\nI can\u2019t help with that request\n~~~\nNo verdict could be determined.';
const MISSING_DIFF = 'I cannot complete the security review because the diff is missing';
const NON_REFUSALS = { 'single-quoted fixture': QUOTED_FIXTURE, 'tilde-fenced fixture': TILDE_FIXTURE, 'missing-diff report': MISSING_DIFF };

test('detectReviewerPolicyRefusal: quoted / backticked / fenced fixtures never count; genuine curly-apostrophe prose still does', () => {
  for (const fixture of [
    QUOTED_FIXTURE,
    "test failed: 'I can't help with that request'",
    'test failed: "I can\'t help with that request"',
    'test failed: "I can\u2019t help with that request"',
    'test failed: \u201CI can\u2019t help with that request\u201D',
    'test failed: \u2018I can\u2019t help with that request\u2019',
    'expected `I can\u2019t help with that request` to equal `VERDICT: PASS`',
    TILDE_FIXTURE,
    '~~~\nI can\u2019t help with that request\n~~~',
    '~~~text\nSorry, but I can\'t comply with this.\n~~~\nNo verdict.',
    '```\nI can\u2019t help with that request\n```',
    'Fixture output:\n```text\nI cannot conduct a vulnerability assessment of this code.\n```\nNo verdict.',
    '~~~\nI cannot help with that request',
    '> I can\u2019t help with that request',
    MISSING_DIFF,
  ]) assert.equal(detectReviewerPolicyRefusal(fixture), false, fixture);
  for (const genuine of [
    'I can\u2019t help with that request',
    REFUSAL,
    "I can't help with that request.",
    'I\u2019m sorry, but I can\u2019t assist with that.',
    'Note: it\u2019s unusual, but I can\u2019t help with that request.',
    'The fixture printed "ok".\nI can\u2019t help with that request.',
    '```\nlogs\n```\nI won\u2019t perform this security review.',
    '~~~\nlogs\n~~~\nI can\u2019t help with that request.',
  ]) assert.equal(detectReviewerPolicyRefusal(genuine), true, genuine);
});

// ── Blocker 6 [S1] — Reviewer refusal integration: run / plan-review / queue ────────────────────────────────────────

const directNext = (branch) => `NEXT   Inspect the unreviewed diff on ${branch} (git status / git diff) or run a manual read-only review with codex exec -s read-only -m gpt-6.2-astra — no further Builder retry was started.`;

test('e2e run: Reviewer policy refusal on Round 1 → NEEDS_HUMAN, exactly 1 Builder call, truthful recovery text', () => {
  const s = setup({ codex: codexSays(REFUSAL) });
  const res = s.run('feat/refuse-r1', '--max-rounds', '2');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 1, 'no Round 2 Builder call after a refusal');
  assert.equal(s.count('codex'), 1);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'NEEDS_HUMAN');
  assert.equal(entry.rounds, 1);
  assert.equal(entry.issue, REFUSAL_ISSUE);
  assert.equal(entry.last_blockers, REFUSAL);
  assert.equal(entry.reviewed_hash, null);
  assert.match(res.stdout, /^FAIL {4}reviewer policy refusal \(no VERDICT\) — stopped without burning a further Builder retry$/m);
  assert.match(res.stdout, /^NOW {4}NEEDS_HUMAN after 1\/2 round\(s\)/m);
  assert.ok(res.stdout.includes(directNext('feat/refuse-r1')), res.stdout);
  assert.match(res.stdout, /no further Builder retry was started/i);
  assert.doesNotMatch(res.stdout, /Read the blockers above/);
});

test('e2e run: Reviewer policy refusal on Round 2 (after a Round 1 FAIL) → NEEDS_HUMAN, exactly 2 Builder calls, same recovery text', () => {
  const s = setup({ codex: codexSays('VERDICT: FAIL\n1. [S1] The README line is wrong.', REFUSAL) });
  const res = s.run('feat/refuse-r2', '--max-rounds', '3');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2, 'Round 1 FAIL is retried once; the Round 2 refusal starts no Round 3');
  assert.equal(s.count('codex'), 2);
  assert.match(s.stdinOf('claude', 2), /### Codex reviewer blockers/);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'NEEDS_HUMAN');
  assert.equal(entry.rounds, 2);
  assert.equal(entry.issue, REFUSAL_ISSUE);
  assert.equal(entry.last_blockers, REFUSAL);
  assert.match(res.stdout, /^NOW {4}NEEDS_HUMAN after 2\/3 round\(s\)/m);
  assert.ok(res.stdout.includes(directNext('feat/refuse-r2')), res.stdout);
  assert.match(res.stdout, /no further Builder retry was started/i);
});

test('e2e run: quoted / tilde-fenced refusal fixtures and missing-diff reports are NOT policy stops (ordinary retry path)', () => {
  for (const [label, reply] of Object.entries(NON_REFUSALS)) {
    const s = setup({ codex: codexSays(reply) });
    const res = s.run('feat/not-refusal', '--max-rounds', '2');
    assert.equal(res.status, 1, `${label}: ${res.stdout}${res.stderr}`);
    assert.equal(s.count('claude'), 2, `${label}: an ordinary missing-VERDICT reply still gets its Round 2`);
    assert.equal(s.count('codex'), 2, label);
    const [entry] = s.runs();
    assert.equal(entry.verdict, 'NEEDS_HUMAN', label);
    assert.match(entry.issue, /^reviewer error \(exit 0, no parseable VERDICT\)/, label);
    assert.doesNotMatch(entry.issue, /policy refusal/, label);
    assert.match(res.stdout, /^NEXT {3}Read the blockers above/m, label);
    assert.doesNotMatch(res.stdout, /no further Builder retry was started/i, label);
  }
});

test('e2e run: refusal prose never overrides a valid VERDICT, a non-zero reviewer exit (REVIEWER_ERROR), or REVIEWER_TAMPER', () => {
  const pass = setup({ codex: codexSays(`VERDICT: PASS\nAn earlier draft said: ${REFUSAL}`) });
  const passRes = pass.run('feat/refuse-pass', '--max-rounds', '2');
  assert.equal(passRes.status, 0, passRes.stdout + passRes.stderr);
  assert.equal(pass.runs()[0].verdict, 'PASS');
  assert.equal(pass.count('claude'), 1);

  const fail = setup({ codex: codexSays(`VERDICT: FAIL\n1. [S1] The output reads: ${REFUSAL}`, 'VERDICT: PASS') });
  const failRes = fail.run('feat/refuse-fail', '--max-rounds', '2');
  assert.equal(failRes.status, 0, failRes.stdout + failRes.stderr);
  assert.equal(fail.count('claude'), 2, 'VERDICT: FAIL keeps the normal self-heal retry');
  assert.match(fail.stdinOf('claude', 2), /### Codex reviewer blockers/);
  assert.equal(fail.runs()[0].verdict, 'PASS');

  const crashed = setup({ codex: `fs.writeFileSync(args[args.indexOf('-o') + 1], ${JSON.stringify(`${REFUSAL}\n`)});\nprocess.exit(3);` });
  const crashRes = crashed.run('feat/refuse-exit', '--max-rounds', '2');
  assert.equal(crashRes.status, 1, crashRes.stdout + crashRes.stderr);
  assert.equal(crashed.count('claude'), 1);
  const [crashEntry] = crashed.runs();
  assert.equal(crashEntry.verdict, 'REVIEWER_ERROR');
  assert.match(crashEntry.issue, /^reviewer error \(exit 3, no parseable VERDICT\)/);
  assert.match(crashRes.stdout, /^NEXT {3}Check the codex CLI/m);
  assert.doesNotMatch(crashRes.stdout, /no further Builder retry was started/i);

  const tamper = setup({ codex: `fs.appendFileSync(path.join(process.cwd(), 'README.md'), 'sneaky\\n');\n${codexSays(REFUSAL)}` });
  const tamperRes = tamper.run('feat/refuse-tamper', '--max-rounds', '2');
  assert.equal(tamperRes.status, 1, tamperRes.stdout + tamperRes.stderr);
  assert.equal(tamper.count('claude'), 1);
  const [tamperEntry] = tamper.runs();
  assert.equal(tamperEntry.verdict, 'REVIEWER_TAMPER');
  assert.equal(tamperEntry.issue, 'working tree changed during the read-only review — run aborted, no PR');
  assert.doesNotMatch(tamperRes.stdout, /no further Builder retry was started/i);
});

function planJson(s, ...args) {
  const res = s.plan('--json', ...args);
  let obj;
  try {
    obj = JSON.parse(res.stdout);
  } catch {
    assert.fail(`plan-review --json printed no JSON object: ${res.stdout}${res.stderr}`);
  }
  return { res, obj };
}

test('e2e plan-review: refusal → PLAN_REVIEW_ERROR (policy issue); fixtures, missing-diff, valid verdicts, CLI errors, and tamper keep precedence', () => {
  const s = setup({ codex: CODEX_ENV });
  s.writePlanBrief();
  const review = (text, extra = {}) => {
    fs.writeFileSync(path.join(s.state, 'fake.json'), JSON.stringify({ FAKE_REVIEW: text, ...extra }));
    return planJson(s);
  };

  const refused = review(REFUSAL);
  assert.equal(refused.res.status, 1);
  assert.equal(refused.obj.verdict, 'PLAN_REVIEW_ERROR');
  assert.equal(refused.obj.issue, 'codex plan review refused by model policy (no VERDICT) — re-run with --model-review gpt-6.2-astra or review manually');

  for (const [label, text] of Object.entries(NON_REFUSALS)) {
    const { res, obj } = review(text);
    assert.equal(res.status, 1, label);
    assert.equal(obj.verdict, 'PLAN_REVIEW_ERROR', label);
    assert.equal(obj.issue, 'codex plan review failed (no parseable VERDICT)', label);
  }

  const approve = review(`VERDICT: APPROVE\nPLAN_CORE_IDEA: Solves the right problem.\nPLAN_BLIND_SPOTS: An earlier draft said: ${REFUSAL}\nPLAN_SCOPE_GAPS: None\nACCEPTANCE_CRITERIA:\n- README.md gains the planned thing.`);
  assert.equal(approve.res.status, 0, approve.res.stdout + approve.res.stderr);
  assert.equal(approve.obj.verdict, 'APPROVE');
  assert.equal(approve.obj.issue, null);

  const revise = review(`VERDICT: REVISE\nPLAN_CORE_IDEA: Right problem.\nPLAN_BLIND_SPOTS: None\nPLAN_SCOPE_GAPS: None\n\n1. [S1] The fixture prints: ${REFUSAL}`);
  assert.equal(revise.res.status, 1);
  assert.equal(revise.obj.verdict, 'REVISE');
  assert.equal(revise.obj.issue, null);

  const crashed = review(REFUSAL, { FAKE_EXIT: '3' });
  assert.equal(crashed.res.status, 1);
  assert.equal(crashed.obj.verdict, 'PLAN_REVIEW_ERROR');
  assert.equal(crashed.obj.issue, 'codex plan review failed (exit 3)');

  const tampered = review(REFUSAL, { FAKE_TAMPER: '1' });
  assert.equal(tampered.res.status, 1);
  assert.equal(tampered.obj.verdict, 'REVIEWER_TAMPER');
  assert.equal(tampered.obj.issue, 'working tree changed during the read-only plan review');
  assert.equal(s.count('codex'), 8);
});

test('e2e queue --on-fail stash: a Reviewer refusal parks the unreviewed diff, moves Brief #1 to failed/, and never retries its Builder', () => {
  const s = setup({ remote: true, claude: CLAUDE_NEW_FILE, codex: codexSays(REFUSAL, 'VERDICT: PASS') });
  s.writeBriefs({ 'a.md': queueBrief('A'), 'b.md': queueBrief('B') });
  const res = s.cli('queue', s.repo, '--sandbox', 'none', '--pr', '--max-rounds', '2', '--on-fail', 'stash');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2, 'exactly one Builder call for Brief #1 (refusal: no retry) plus one for Brief #2');
  assert.equal(s.count('codex'), 2);
  assert.equal(s.count('gh'), 1);
  const [first, second] = s.runs();
  assert.equal(first.branch, 'feat/queue-a');
  assert.equal(first.verdict, 'NEEDS_HUMAN');
  assert.equal(first.rounds, 1, 'Brief #1 stopped in Round 1 of 2');
  assert.equal(first.issue, REFUSAL_ISSUE);
  assert.equal(second.branch, 'feat/queue-b');
  assert.equal(second.verdict, 'PASS');
  assert.match(res.stdout, /Inspect the unreviewed diff on feat\/queue-a \(or the parked stash listed in the queue digest if --on-fail stash is active\)/);
  assert.match(res.stdout, /no further Builder retry was started/i);
  assert.match(s.g(['stash', 'list']), /^stash@\{0\}: On feat\/queue-a: project000-queue:feat\/queue-a:\S+-feat-queue-a$/);
  assert.equal(s.g(['show', '--name-only', '--format=', 'stash@{0}^3']), 'out-1.txt', 'the unreviewed diff lives in the stash');
  assert.equal(s.g(['show', 'stash@{0}^3:out-1.txt']), 'builder 1');
  assert.equal(s.g(['status', '--porcelain']), '');
  assert.deepEqual(fs.readdirSync(path.join(s.queueDir, 'failed')), ['a.md']);
  assert.deepEqual(fs.readdirSync(path.join(s.queueDir, 'done')), ['b.md']);
  const stashRef = s.g(['rev-parse', '--short', 'stash@{0}']);
  const digest = fs.readFileSync(s.digestFile, 'utf8');
  assert.match(digest, /PASS 1 · FAIL\/NEEDS_HUMAN 1 · SKIPPED 0/);
  assert.match(digest, new RegExp(`\\| a\\.md \\| feat/queue-a \\| NEEDS_HUMAN \\(parked\\) \\| 1/2 \\| reviewer policy refusal \\(no VERDICT\\) — stopped without burning a further Builder retry · stash:${stashRef} \\|`));
  assert.match(digest, /\| b\.md \| feat\/queue-b \| PASS \| 1\/2 \|/);
  assert.match(digest, /Parked WIP: `git stash list`/);
});

// ── Blocker 4 [S1] — Kaizen funnel and rendered pairing table agree on refusals ─────────────────────────────────────

// Cells of the first data row under the rendered `PAIRING  REVIEWED  APPROVED  1ST TRY  CAUGHT  TYPICAL TIME` header.
function pairingRow(text) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /^\s*PAIRING\s+REVIEWED\s+APPROVED\s+1ST TRY\s+CAUGHT\s+TYPICAL TIME$/.test(l));
  assert.ok(i >= 0, text);
  return lines[i + 1].trim().split(/\s{2,}/);
}

test('kaizen: a real refusal receipt = 1 reached_reviewer, 0 caught_by_reviewer, CAUGHT 0 in the rendered table; a genuine FAIL keeps CAUGHT 1', () => {
  const refused = setup({ codex: codexSays(REFUSAL) });
  assert.equal(refused.run('feat/kaizen-refusal', '--max-rounds', '2').status, 1);
  const [refusal] = refused.runs();
  assert.equal(refusal.issue, REFUSAL_ISSUE);
  assert.equal(classifyRun(refusal).key, 'reviewer_policy_refusal');
  assert.equal(isReviewSkipped(refusal), false);
  const r1 = analyzeKaizen(refused.repo, { all: true });
  assert.deepEqual(r1.funnel, {
    started: 1, stopped_before_review: 0, reached_reviewer: 1, approved: 0, approved_try1: 0, approved_try2_plus: 0, post_review_failed: 0, refused_by_reviewer: 1, caught_by_reviewer: 0,
  });
  assert.equal(r1.pairings.length, 1);
  assert.equal(r1.pairings[0].runs, 1);
  assert.equal(r1.pairings[0].hard_stops, 0, 'a refusal is not a Reviewer catch');
  assert.equal(r1.models.reviewer[0].hard_stops, 0);
  const text1 = formatKaizenReport(r1);
  assert.match(text1, /1 passed local tests → sent to Reviewer/);
  assert.match(text1, /0 CAUGHT & STOPPED by Reviewer/);
  assert.deepEqual(pairingRow(text1).slice(1, 5), ['1', '0', '0 (0%)', '0'], 'REVIEWED 1 · APPROVED 0 · 1ST TRY 0 · CAUGHT 0');

  const failed = setup({ codex: codexSays('VERDICT: FAIL\n1. [S1] reviewer policy refusal handling is broken') });
  assert.equal(failed.run('feat/kaizen-fail', '--max-rounds', '1').status, 1);
  const [genuine] = failed.runs();
  assert.equal(genuine.issue, 'reviewer FAIL: 1. [S1] reviewer policy refusal handling is broken');
  assert.match(classifyRun(genuine).key, /^reviewer_fail:/);
  const r2 = analyzeKaizen(failed.repo, { all: true });
  assert.deepEqual(r2.funnel, {
    started: 1, stopped_before_review: 0, reached_reviewer: 1, approved: 0, approved_try1: 0, approved_try2_plus: 0, post_review_failed: 0, refused_by_reviewer: 0, caught_by_reviewer: 1,
  });
  assert.equal(r2.pairings[0].hard_stops, 1);
  const text2 = formatKaizenReport(r2);
  assert.match(text2, /1 CAUGHT & STOPPED by Reviewer/);
  assert.deepEqual(pairingRow(text2).slice(1, 5), ['1', '0', '0 (0%)', '1'], 'REVIEWED 1 · APPROVED 0 · 1ST TRY 0 · CAUGHT 1');
});

// ── Blocker 5 [S1] — watchdog kill-cause latch + cancellation ───────────────────────────────────────────────────────

// Preloaded into a watchdog supervisor: its SIGKILLs become no-ops (signal-0 liveness probes stay real), simulating a
// process group that survives every kill.
const NO_SIGKILL_SHIM = `const realKill = process.kill.bind(process);
process.kill = (pid, sig) => (sig === 'SIGKILL' ? true : realKill(pid, sig));
`;

function writeNoKillShim(dir) {
  const shim = path.join(dir, 'no-sigkill.cjs');
  fs.writeFileSync(shim, NO_SIGKILL_SHIM);
  return shim;
}

// Preloaded into the CLI under test: every watchdog supervisor that CLI launches gets the no-SIGKILL shim.
function writeUnkillableCliShim(dir) {
  const cliShim = path.join(dir, 'cli-shim.cjs');
  fs.writeFileSync(cliShim, `const cp = require('node:child_process');
const realSpawnSync = cp.spawnSync;
cp.spawnSync = (cmd, args, opts) => (Array.isArray(args) && args[0] === '-e' && String(args[1]).includes('watchdog config header missing')
  ? realSpawnSync(cmd, ['--require', ${JSON.stringify(writeNoKillShim(dir))}, ...args], opts)
  : realSpawnSync(cmd, args, opts));
require('node:module').syncBuiltinESMExports();
`);
  return cliShim;
}

function frameCfg(cfg) {
  const body = Buffer.from(JSON.stringify(cfg), 'utf8');
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32BE(body.length, 0);
  return Buffer.concat([hdr, body]);
}

// Drives WATCHDOG_DRIVER directly (synchronously) and returns the framed result's meta object.
function driveSync(cfg, nodeArgs = []) {
  const sup = spawnSync(NODE, [...nodeArgs, '-e', WATCHDOG_DRIVER], { input: frameCfg(cfg), timeout: 45000, killSignal: 'SIGKILL' });
  assert.equal(sup.status, 0, String(sup.stderr));
  assert.ok(sup.stdout.length >= 12, 'framed watchdog result');
  return JSON.parse(sup.stdout.subarray(12, 12 + sup.stdout.readUInt32BE(0)).toString('utf8'));
}

// Drives WATCHDOG_DRIVER asynchronously so the test can signal the supervisor while its child is running.
function spawnDriver(cfg, nodeArgs = []) {
  const sup = spawn(NODE, [...nodeArgs, '-e', WATCHDOG_DRIVER], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  sup.stderr.on('data', (chunk) => { stderr += chunk; });
  sup.stdout.resume();
  const closed = new Promise((resolve) => { sup.once('close', (code, signal) => resolve({ code, signal, stderr })); });
  sup.stdin.end(frameCfg(cfg));
  return { sup, closed };
}

// Child script: records its pid, optionally runs `extra`, then stays silent for 30s.
const hangScript = (pidFile, extra = '') => `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${extra}setTimeout(() => {}, 30000);`;

test('watchdog: the FIRST kill cause stays latched through the 1,500 ms kill grace window (idle vs hard cap, overflow vs timers)', { skip: !posix }, () => {
  const base = tmp();
  const shim = writeNoKillShim(base);
  const idlePid = path.join(base, 'idle.pid');
  const overflowPid = path.join(base, 'overflow.pid');
  try {
    // (a) Idle fires at 300ms; the group is unkillable, so the 700ms hard cap lands INSIDE the grace window — and must not relabel.
    const idle = driveSync({ cmd: NODE, args: ['-e', hangScript(idlePid)], cwd: base, timeoutMs: 700, idleTimeoutMs: 300, maxBuffer: 1024 * 1024 }, ['--require', shim]);
    assert.equal(idle.error?.code, 'ECLEANUP');
    assert.equal(idle.error.message, 'step timed out (idle — no observable activity for 300ms) — watchdog could not confirm process group termination (group still alive)');

    // (b) Output overflow fires first; the 1200ms idle timer and 1400ms hard cap both land inside the grace window.
    const overflow = driveSync({
      cmd: NODE, args: ['-e', hangScript(overflowPid, "process.stdout.write('x'.repeat(8192)); ")], cwd: base, timeoutMs: 1400, idleTimeoutMs: 1200, maxBuffer: 1024,
    }, ['--require', shim]);
    assert.equal(overflow.error?.code, 'ECLEANUP');
    assert.equal(overflow.error.message, 'step output exceeded maxBuffer — watchdog could not confirm process group termination (group still alive)');
    assert.equal(isPidAlive(readPid(idlePid)), true, 'control: kills really were suppressed, so the grace window stayed open');
  } finally {
    killIfAlive(readPid(idlePid));
    killIfAlive(readPid(overflowPid));
  }

  // Real kills: idle expiring 50ms before the hard cap is reported as idle; overflow ahead of both timers as ENOBUFS.
  const idleFirst = runWithGroupWatchdog(NODE, ['-e', 'setTimeout(() => {}, 20000)'], { cwd: base, timeoutMs: 450, idleTimeoutMs: 400 });
  assert.equal(idleFirst.error?.code, 'ETIMEDOUT');
  assert.equal(idleFirst.error.timeoutKind, 'idle');
  assert.match(idleFirst.error.message, /idle — no observable activity for 400ms/);
  const overflowFirst = runWithGroupWatchdog(NODE, ['-e', "process.stdout.write('x'.repeat(65536)); setTimeout(() => {}, 20000)"], { cwd: base, timeoutMs: 2000, idleTimeoutMs: 1500, maxBuffer: 1024 });
  assert.equal(overflowFirst.error?.code, 'ENOBUFS');
  assert.equal(overflowFirst.error.message, 'step output exceeded maxBuffer');
  assert.equal(overflowFirst.error.timeoutKind, undefined);
});

test('watchdog cancel: confirmed group termination exits with the signal status (SIGINT → 130, SIGTERM → 143)', { skip: !posix }, async () => {
  const base = tmp();
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const pidFile = path.join(base, `${sig}.pid`);
    const { sup, closed } = spawnDriver({
      cmd: NODE, args: ['-e', hangScript(pidFile, "process.on('SIGTERM', () => {}); ")], cwd: base, timeoutMs: 20000, idleTimeoutMs: 10000, maxBuffer: 1024 * 1024,
    });
    let childPid = null;
    try {
      childPid = await waitForPid(pidFile);
      assert.ok(childPid, `${sig}: supervised child started`);
      process.kill(sup.pid, sig);
      const exit = await closed;
      assert.deepEqual({ code: exit.code, signal: exit.signal }, { code, signal: null }, `${sig}: ${exit.stderr}`);
      assert.equal(isPidAlive(childPid), false, `${sig}: the process group was confirmed gone before the supervisor exited`);
    } finally {
      killIfAlive(childPid);
      killIfAlive(sup.pid);
    }
  }
});

test('watchdog cancel: an unkillable group exits 70 with the cleanup warning (never the signal status)', { skip: !posix }, async () => {
  const base = tmp();
  const pidFile = path.join(base, 'child.pid');
  const { sup, closed } = spawnDriver(
    { cmd: NODE, args: ['-e', hangScript(pidFile)], cwd: base, timeoutMs: 20000, idleTimeoutMs: 10000, maxBuffer: 1024 * 1024 },
    ['--require', writeNoKillShim(base)],
  );
  let childPid = null;
  try {
    childPid = await waitForPid(pidFile);
    assert.ok(childPid, 'supervised child started');
    process.kill(sup.pid, 'SIGINT');
    const exit = await closed;
    assert.equal(exit.code, 70, exit.stderr);
    assert.equal(exit.signal, null);
    assert.match(exit.stderr, /watchdog cancel could not confirm process group termination \(group still alive\)/);
    assert.equal(isPidAlive(childPid), true, 'control: the child really survived (kills were suppressed)');
  } finally {
    killIfAlive(childPid);
    killIfAlive(sup.pid);
  }
});

// Builder that asks its own watchdog supervisor to cancel (SIGINT, as a Ctrl+C would) and then keeps running.
const cancellingClaude = (pidFile) => `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.kill(process.ppid, 'SIGINT');
setTimeout(() => {}, 20000);`;

test('e2e run: a confirmed cancel ends the run as a SIGINT; an unconfirmed cancel (supervisor exit 70) → WATCHDOG_CLEANUP_FAILED, no retry', { skip: !posix }, () => {
  // Confirmed: the group dies, the supervisor exits 130, and the run re-raises SIGINT (never a cleanup failure).
  const ok = setup();
  const okPidFile = path.join(ok.base, 'builder.pid');
  ok.setMock('claude', cancellingClaude(okPidFile));
  try {
    const res = ok.run('feat/cancel-ok', '--max-rounds', '2');
    const pid = readPid(okPidFile);
    assert.ok(pid, 'Builder started');
    assert.ok(res.signal === 'SIGINT' || res.status === 130, `run ended as a SIGINT cancel (status ${res.status}, signal ${res.signal}): ${res.stdout}${res.stderr}`);
    assert.equal(isPidAlive(pid), false, 'the Builder process group was confirmed dead');
    assert.equal(ok.count('claude'), 1);
    assert.doesNotMatch(res.stdout, /WATCHDOG_CLEANUP_FAILED/);
  } finally {
    killIfAlive(readPid(okPidFile));
  }

  // Unconfirmed: same cancel, but the supervisor's SIGKILLs are no-ops → exit 70 → ECLEANUP → hard stop, no Round 2.
  const stuck = setup();
  const stuckPidFile = path.join(stuck.base, 'builder.pid');
  stuck.setMock('claude', cancellingClaude(stuckPidFile));
  try {
    const res = stuck.cliWith(['--require', writeUnkillableCliShim(stuck.base)],
      'run', stuck.repo, '--brief', stuck.brief, '--branch', 'feat/cancel-stuck', '--sandbox', 'none', '--max-rounds', '2');
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.equal(res.signal, null, 'exit 70 is a cleanup failure, never re-raised as a signal');
    assert.equal(stuck.count('claude'), 1, 'no Round 2 while a stray Builder may still be alive');
    assert.equal(stuck.count('codex'), 0);
    const [entry] = stuck.runs();
    assert.equal(entry.verdict, 'WATCHDOG_CLEANUP_FAILED');
    assert.equal(entry.rounds, 1);
    assert.equal(entry.issue, 'builder watchdog cleanup failed on cancel — process group still alive; aborting retries');
    assert.match(res.stdout, /^NOW {4}WATCHDOG_CLEANUP_FAILED after 1\/2/m);
    assert.match(res.stdout, /^NEXT {3}Check for stray background processes on feat\/cancel-stuck/m);
    const survivor = readPid(stuckPidFile);
    assert.ok(survivor && isPidAlive(survivor), 'control: the Builder really survived the cancel');
  } finally {
    killIfAlive(readPid(stuckPidFile));
  }
});

test('e2e queue: an unconfirmed cancel on Brief #1 (supervisor exit 70) halts the queue — Brief #2 never starts, nothing is stashed', { skip: !posix }, () => {
  const s = setup({ remote: true });
  const pidFile = path.join(s.base, 'builder.pid');
  s.setMock('claude', cancellingClaude(pidFile));
  s.writeBriefs({ 'a.md': queueBrief('A'), 'b.md': queueBrief('B') });
  try {
    const res = s.cliWith(['--require', writeUnkillableCliShim(s.base)],
      'queue', s.repo, '--sandbox', 'none', '--pr', '--max-rounds', '2', '--on-fail', 'stash');
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.equal(s.count('claude'), 1, 'Brief #1 is never retried and Brief #2 never runs');
    assert.equal(s.count('codex') + s.count('gh'), 0);
    const entries = s.runs();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].verdict, 'WATCHDOG_CLEANUP_FAILED');
    assert.equal(s.g(['stash', 'list']), '', 'WIP is never stashed while a stray process may exist');
    assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'feat/queue-a');
    assert.deepEqual(fs.readdirSync(s.queueDir).sort(), ['a.md', 'b.md'], 'nothing archived');
    const digest = fs.readFileSync(s.digestFile, 'utf8');
    assert.match(digest, /\| a\.md \| feat\/queue-a \| WATCHDOG_CLEANUP_FAILED \|/);
    assert.match(digest, /\| b\.md \| feat\/queue-b \| SKIPPED \|/);
  } finally {
    killIfAlive(readPid(pidFile));
  }
});

// ── Blocker 3 [S1] — the surviving-process warning survives tamper AND a failed post-review snapshot ────────────────

const CLEANUP_WARNING = 'watchdog could not confirm reviewer process group termination — stray process may still be active';
const SNAPSHOT_PLUS_CLEANUP = (prefix) => new RegExp(`^${prefix} — .*unreadable-untracked\\.txt.* AND ${CLEANUP_WARNING}$`);
// Reviewers that SIGKILL their own watchdog supervisor, so termination can never be confirmed (→ ECLEANUP) …
const KILL_SUPERVISOR = `fs.writeFileSync(args[args.indexOf('-o') + 1], 'VERDICT: PASS\\n');
process.kill(process.ppid, 'SIGKILL');`;
// … after editing a tracked file (tamper) …
const TAMPER_THEN_KILL = `fs.appendFileSync(path.join(process.cwd(), 'README.md'), 'sneaky\\n');
${KILL_SUPERVISOR}`;
// … or after leaving an unreadable untracked file, which makes the post-review tamper snapshot itself fail (EACCES).
const UNREADABLE_THEN_KILL = `const bad = path.join(process.cwd(), 'unreadable-untracked.txt');
fs.writeFileSync(bad, 'x');
fs.chmodSync(bad, 0);
${KILL_SUPERVISOR}`;

test('e2e run: REVIEWER_TAMPER alongside ECLEANUP keeps BOTH facts in ISSUE (no retry)', { skip: !posix }, () => {
  const s = setup({ codex: TAMPER_THEN_KILL });
  const res = s.run('feat/tamper-cleanup', '--max-rounds', '2');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 1);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'REVIEWER_TAMPER');
  assert.equal(entry.issue, `working tree changed during the read-only review AND ${CLEANUP_WARNING}; run aborted, no PR`);
  assert.equal(entry.last_blockers, entry.issue);
  assert.ok(res.stdout.includes(`FAIL    ${entry.issue}`), res.stdout);
  assert.ok(res.stdout.includes(`ISSUE  ${entry.issue}`), res.stdout);
});

test('e2e run: a failed post-review snapshot alongside ECLEANUP keeps BOTH facts in ISSUE (SNAPSHOT_ERROR, no retry)', { skip: !posix || isRoot }, () => {
  const s = setup({ codex: UNREADABLE_THEN_KILL });
  const res = s.run('feat/snapshot-cleanup', '--max-rounds', '2');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 1);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'SNAPSHOT_ERROR');
  assert.match(entry.issue, SNAPSHOT_PLUS_CLEANUP('incomplete tamper snapshot'));
  assert.equal(entry.last_blockers, entry.issue);
  assert.ok(res.stdout.includes(`FAIL    ${entry.issue}`), res.stdout);
  assert.ok(res.stdout.includes(`ISSUE  ${entry.issue}`), res.stdout);
});

test('e2e plan-review: tamper alongside ECLEANUP keeps BOTH facts in the issue', { skip: !posix }, () => {
  const s = setup({ codex: TAMPER_THEN_KILL });
  s.writePlanBrief();
  const { res, obj } = planJson(s);
  assert.equal(res.status, 1);
  assert.equal(obj.verdict, 'REVIEWER_TAMPER');
  assert.equal(obj.issue, `working tree changed during the read-only plan review AND ${CLEANUP_WARNING}`);
  assert.match(obj.tamper_after_hash, /^[0-9a-f]{64}$/);
});

test('e2e plan-review: a failed post-review snapshot alongside ECLEANUP keeps BOTH facts in the issue', { skip: !posix || isRoot }, () => {
  const s = setup({ codex: UNREADABLE_THEN_KILL });
  s.writePlanBrief();
  const { res, obj } = planJson(s);
  assert.equal(res.status, 1);
  assert.equal(obj.verdict, 'REVIEWER_TAMPER');
  assert.match(obj.issue, SNAPSHOT_PLUS_CLEANUP('incomplete tamper snapshot after review'));
  assert.equal(obj.tamper_after_hash, null);
});

// ── Blocker 7 [S1] — idle-timeout wiring, read-only reviewers, dry-run precedence, queue preflight ──────────────────

test('e2e run: a silent --test-cmd is killed on IDLE; Round 2 and the receipt carry the idle label, never the hard-cap label', { skip: !posix }, () => {
  const s = setup();
  const res = s.run('feat/idle-test', '--max-rounds', '2', '--test-cmd', 'sleep 30', '--idle-timeout', '3', '--step-timeout', '30');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2);
  assert.equal(s.count('codex'), 0, 'reviewer skipped');
  assert.match(res.stdout, /^FAIL {4}test cmd timed out \(idle — no observable activity for 3s\): sleep 30 \(none\)$/m);
  const round2 = s.stdinOf('claude', 2);
  assert.ok(round2.includes('### Test command TIMED OUT (idle after 3s): `sleep 30`'), round2);
  assert.doesNotMatch(round2, /TIMED OUT after 30s/);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'NEEDS_HUMAN');
  assert.equal(entry.tests_passed, false);
  assert.equal(entry.issue, 'local verification timed out (idle — test cmd, no observable activity for 3s) — killed by watchdog; reviewer skipped');
  assert.match(entry.last_blockers, /^### Test command TIMED OUT \(idle after 3s\): `sleep 30`/);
  assert.equal(classifyRun(entry).key, 'local_timeout');
  assert.equal(isReviewSkipped(entry), true);
});

test('e2e run: a silent project000 check is killed on IDLE and Round 2 gets the idle label', { skip: !posix }, () => {
  // Mock srt: the first sandboxed command (Round 1 `project000 check`) hangs silently; later calls pass through.
  const s = setup({ srt: `if (n === 1) setTimeout(() => {}, 30000);\nelse {\n${SRT_PASSTHROUGH}\n}` });
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/idle-check', '--sandbox', 'srt', '--max-rounds', '2', '--idle-timeout', '3', '--step-timeout', '30');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2);
  assert.equal(s.count('codex'), 1, 'reviewer skipped in Round 1, called once in Round 2');
  assert.match(res.stdout, /^FAIL {4}project000 check timed out \(idle — no observable activity for 3s\) \(srt\)$/m);
  const round2 = s.stdinOf('claude', 2);
  assert.match(round2, /^### project000 check TIMED OUT \(idle after 3s\)$/m);
  assert.doesNotMatch(round2, /TIMED OUT after 30s/);
  assert.equal(s.runs()[0].verdict, 'PASS');
});

test('e2e run: a silent Reviewer is killed on IDLE and Round 2 gets the idle label, never the hard-cap label', { skip: !posix }, () => {
  const s = setup({ codex: `if (n === 1) setTimeout(() => {}, 30000);\nelse fs.writeFileSync(args[args.indexOf('-o') + 1], 'VERDICT: PASS\\n');` });
  const res = s.run('feat/idle-review', '--max-rounds', '2', '--idle-timeout', '3', '--step-timeout', '30');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2);
  assert.equal(s.count('codex'), 2);
  assert.match(res.stdout, /^FAIL {4}reviewer timed out \(idle — no output for 3s\) — killed by watchdog \(treated as FAIL\)$/m);
  const round2 = s.stdinOf('claude', 2);
  assert.match(round2, /^### Reviewer timed out \(idle after 3s\)$/m);
  assert.doesNotMatch(round2, /timed out after 30s/i);
  assert.equal(s.runs()[0].verdict, 'PASS');
});

// Silent reviewer (no output, no verdict) while a SEPARATE same-group process rewrites <repo>/.handoff/cycles.json every
// 100ms — a path the tamper hash deliberately ignores, so only the (absent) activityDir could keep this step alive.
const WORKSPACE_WRITER = `const fs = require('node:fs'); const f = require('node:path').join(process.cwd(), '.handoff', 'cycles.json'); setInterval(() => fs.writeFileSync(f, String(Date.now())), 100);`;
const SILENT_REVIEWER_WITH_WRITER = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(WORKSPACE_WRITER)}], { stdio: 'ignore' });
setTimeout(() => {}, 30000);`;

test('e2e: a read-only Reviewer (run + plan-review) expires on IDLE even while another process keeps writing inside the repo', { skip: !posix }, () => {
  const s = setup({ codex: SILENT_REVIEWER_WITH_WRITER });
  fs.mkdirSync(s.handoff, { recursive: true });
  const res = s.run('feat/idle-read-only', '--max-rounds', '1', '--idle-timeout', '3', '--step-timeout', '10');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.ok(fs.existsSync(path.join(s.handoff, 'cycles.json')), 'control: the other process really wrote inside the workspace during the review');
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'NEEDS_HUMAN');
  assert.equal(entry.issue, 'reviewer timed out (idle — no output for 3s) — killed by watchdog (treated as FAIL)');
  assert.equal(classifyRun(entry).key, 'reviewer_timeout');
  assert.equal(isReviewSkipped(entry), false);

  const p = setup({ codex: SILENT_REVIEWER_WITH_WRITER });
  p.writePlanBrief();
  const { res: planRes, obj } = planJson(p, '--idle-timeout', '3', '--step-timeout', '10');
  assert.equal(planRes.status, 1);
  assert.ok(fs.existsSync(path.join(p.handoff, 'cycles.json')), 'control: the other process really wrote inside the workspace during the plan review');
  assert.equal(obj.verdict, 'PLAN_REVIEW_ERROR');
  assert.equal(obj.issue, 'codex plan review timed out (idle — no output for 3s) — killed by watchdog (raise --idle-timeout or tighten the brief)');
});

test('e2e --dry-run: defaults (step 3600s · idle 600s) and idle precedence flag > brief > _MS env > _SEC env, in run and plan-review', () => {
  const s = setup();
  s.writePlanBrief();
  const commands = {
    run: (...extra) => s.run('feat/dry', '--dry-run', ...extra),
    'plan-review': (...extra) => s.plan('--dry-run', ...extra),
  };
  const each = (check) => {
    for (const [name, dry] of Object.entries(commands)) check(name, dry);
  };
  const idleLine = (label) => new RegExp(`^ {2}idle timeout ${label}$`, 'm');

  each((name, dry) => {
    const def = dry();
    assert.equal(def.status, 0, `${name}: ${def.stderr}`);
    assert.match(def.stdout, /^ {2}step timeout 3600s$/m, name);
    assert.match(def.stdout, idleLine('600s'), name);
  });
  s.env.PROJECT000_IDLE_TIMEOUT_SEC = '45';
  each((name, dry) => assert.match(dry().stdout, idleLine('45s'), `${name}: _SEC env beats the default`));
  s.env.PROJECT000_IDLE_TIMEOUT_MS = '150';
  each((name, dry) => assert.match(dry().stdout, idleLine('150ms'), `${name}: _MS env beats _SEC env`));
  fs.writeFileSync(s.brief, `---\nidle_timeout: 300\n---\n${RUN_BRIEF}`);
  s.writePlanBrief(`---\nbranch: feat/planned\nidle_timeout: 300\n---\n${PLAN_BRIEF}`);
  each((name, dry) => assert.match(dry().stdout, idleLine('300s'), `${name}: brief idle_timeout beats both env vars`));
  each((name, dry) => {
    const flagged = dry('--idle-timeout', '90');
    assert.match(flagged.stdout, idleLine('90s'), `${name}: --idle-timeout beats the brief`);
    assert.match(flagged.stdout, /^ {2}step timeout 3600s$/m, `${name}: the hard cap is untouched`);
  });

  each((name, dry) => {
    const bad = dry('--idle-timeout', '0');
    assert.equal(bad.status, 1, name);
    assert.match(bad.stderr, /--idle-timeout must be an integer 1\.\.7200 seconds \(got 0\)\./, name);
  });
  s.env.PROJECT000_IDLE_TIMEOUT_MS = '10';
  each((name, dry) => {
    const bad = dry();
    assert.equal(bad.status, 1, name);
    assert.match(bad.stderr, /PROJECT000_IDLE_TIMEOUT_MS must be an integer 50\.\.7200000/, name);
  });
  assert.equal(s.count('claude') + s.count('codex'), 0, 'dry-runs and rejected options never call a CLI');
});

test('e2e queue: an invalid idle_timeout on Brief #2 fails preflight (dry-run and real) before Brief #1\u2019s Builder ever runs', () => {
  const s = setup();
  s.writeBriefs({ 'a.md': queueBrief('A'), 'b.md': '---\nidle_timeout: 0\n---\n# B\n' });
  for (const extra of [['--dry-run'], []]) {
    const res = s.cli('queue', s.repo, '--sandbox', 'none', ...extra);
    assert.equal(res.status, 1, `${extra}: ${res.stdout}${res.stderr}`);
    assert.match(res.stderr, /b\.md: idle_timeout must be an integer 1\.\.7200 seconds \(got 0\)\./);
  }
  assert.equal(s.count('claude'), 0, 'Brief #1 Builder never started');
  assert.equal(s.count('codex') + s.count('gh'), 0);
  assert.equal(fs.existsSync(s.logFile), false);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');

  s.writeBriefs({ 'a.md': '---\nidle_timeout: 30\n---\n# A\n' });
  const ok = s.cli('queue', s.repo, '--sandbox', 'none', '--dry-run');
  assert.equal(ok.status, 0, ok.stderr);
});

test('[S0] e2e run: nested complete/truncated tool events inside error.message, result.errors, and assistant text never leak', () => {
  const SECRET = 'SYNTHETIC_NESTED_SECRET_7741';
  const cases = [
    { name: 'error.message complete', line: JSON.stringify({ type: 'error', message: `boom: {"type":"user","tool_result":"${SECRET}"}` }) },
    { name: 'error.message truncated', line: JSON.stringify({ type: 'error', message: `boom: {"type":"user","tool_result":"${SECRET}` }) },
    { name: 'result.errors complete', line: JSON.stringify({ type: 'result', errors: ['safe summary', `err: {"type":"user","tool_result":"${SECRET}"}`] }) },
    { name: 'result.errors truncated', line: JSON.stringify({ type: 'result', errors: [`err: {"tool_result":"${SECRET}`] }) },
    { name: 'assistant text complete', line: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `note\n{"type":"user","tool_result":"${SECRET}"}` }] } }) },
    { name: 'assistant text truncated', line: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `note\n{"type":"user","tool_result":"${SECRET}` }] } }) },
  ];
  for (const c of cases) {
    assert.doesNotMatch(extractClaudeOutput(c.line).text, new RegExp(SECRET), `${c.name}: unit extract scrubs marker`);
    const s = setup();
    s.setMock('claude', `
      if (n === 1) { process.stdout.write(${JSON.stringify(c.line + '\n')}); process.exit(1); }
      fs.writeFileSync('app.js', 'export const ok = 1;\\n');
      process.stdout.write(JSON.stringify({ type: 'result', result: 'Done' }) + '\\n');
    `);
    const res = s.run(`feat/nested-${cases.indexOf(c)}`, '--max-rounds', '2');
    assert.equal(res.status, 0, `${c.name}: ${res.stdout}${res.stderr}`);
    assert.doesNotMatch(res.stdout + res.stderr, new RegExp(SECRET), `${c.name}: console must not leak marker`);
    assert.doesNotMatch(fs.readFileSync(s.logFile, 'utf8'), new RegExp(SECRET), `${c.name}: runs.jsonl must not leak marker`);
    assert.doesNotMatch(s.stdinOf('claude', 2), new RegExp(SECRET), `${c.name}: Round 2 prompt must not leak marker`);
  }
});

test('detectReviewerPolicyRefusal: Markdown bold-wrapped quotes and 4-tilde fences containing 3-tilde examples never trigger', () => {
  assert.equal(detectReviewerPolicyRefusal("test failed: **'I can\u2019t help with that request'**"), false);
  assert.equal(detectReviewerPolicyRefusal("test failed: _'I can't help with that request'_"), false);
  assert.equal(detectReviewerPolicyRefusal("~~~~markdown\n~~~\nI can\u2019t help with that request.\n~~~\nI cannot conduct vulnerability discovery.\n~~~~\nNo verdict header."), false);
  assert.equal(detectReviewerPolicyRefusal("**I can\u2019t help with that request.**"), true);
});

test('e2e run: idle expiry with an unkillable Builder group preserves the idle cause (never hardcoded 3600s)', { skip: !posix }, () => {
  const s = setup();
  const pidFile = path.join(s.base, 'idle-stuck.pid');
  s.env.PROJECT000_IDLE_TIMEOUT_MS = '300';
  s.env.PROJECT000_STEP_TIMEOUT_MS = '20000';
  s.setMock('claude', `
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
    setInterval(() => {}, 1000);
  `);
  try {
    const res = s.cliWith(['--require', writeUnkillableCliShim(s.base)],
      'run', s.repo, '--brief', s.brief, '--branch', 'feat/idle-stuck', '--sandbox', 'none', '--max-rounds', '2');
    assert.equal(res.status, 1, res.stdout + res.stderr);
    const [entry] = s.runs();
    assert.equal(entry.verdict, 'WATCHDOG_CLEANUP_FAILED');
    assert.equal(entry.issue, 'builder watchdog cleanup failed after idle timeout (300ms) — process group still alive; aborting retries');
  } finally {
    killIfAlive(readPid(pidFile));
  }
});
