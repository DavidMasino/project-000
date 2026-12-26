// Deterministic `project000 doctor` tests: fake git/gh/claude/codex/srt binaries in os.tmpdir(), zero network, zero real CLIs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runDoctorChecks, runDoctorChecksAsync, FIXES, detectClaudeAuthExpiry } from '../lib/doctor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-doctor-'));
  tmpDirs.push(d);
  return d;
}

function fake(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!${NODE}\nconst args = process.argv.slice(2);\n${body}\n`, { mode: 0o755 });
  return p;
}

// Returns a clean env (no real CLIs, no inherited model vars) pointing every binary at a fake or a missing path.
function fakeEnv({ git = true, gh = 'auth', claude = true, codex = true, srt = true, extra = {} } = {}) {
  const dir = tmp();
  const missing = (n) => path.join(dir, `missing-${n}`);
  const env = { ...process.env };
  delete env.PROJECT000_MODEL_BUILD;
  delete env.PROJECT000_MODEL_REVIEW;
  env.PROJECT000_GIT_BIN = git ? fake(dir, 'git', `console.log('git version 9.9.9-fake');`) : missing('git');
  env.PROJECT000_GH_BIN = gh
    ? fake(dir, 'gh', `if (args[0] === '--version') { console.log('gh version 9.9.9-fake'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') process.exit(${gh === 'auth' ? 0 : 1});
process.exit(2);`)
    : missing('gh');
  env.PROJECT000_CLAUDE_BIN = claude ? fake(dir, 'claude', `console.log('1.2.3 (Claude Code fake)');`) : missing('claude');
  env.PROJECT000_CODEX_BIN = codex ? fake(dir, 'codex', `console.log('codex-cli 0.0.1-fake');`) : missing('codex');
  env.PROJECT000_SRT_BIN = srt ? fake(dir, 'srt', `process.exit(0);`) : missing('srt');
  // Child commands (e.g. `check`) call bare `git` from PATH: shadow it with a fake that behaves like a non-repo dir
  // and logs every call, so no real git ever runs.
  const shim = path.join(dir, 'path-shim');
  fs.mkdirSync(shim);
  env.P000_FAKE_GIT_LOG = path.join(dir, 'path-git.log');
  fake(shim, 'git', `require('node:fs').appendFileSync(process.env.P000_FAKE_GIT_LOG, args.join(' ') + '\\n');
if (args[0] === '--version') { console.log('git version 9.9.9-shim'); process.exit(0); }
console.error('fatal: not a git repository (or any of the parent directories): .git');
process.exit(128);`);
  env.PATH = `${shim}${path.delimiter}${env.PATH ?? ''}`;
  return { ...env, ...extra };
}

function doctor(args, env) {
  return spawnSync(NODE, [CLI, 'doctor', ...args], { encoding: 'utf8', env });
}

const byId = (report, id) => report.checks.find((c) => c.id === id);
const srtSupported = process.platform !== 'win32';

test('all tools present & authenticated → exit 0, every check PASS, --json ok:true', () => {
  const env = fakeEnv({ extra: { PROJECT000_MODEL_BUILD: 'build-model-x', PROJECT000_MODEL_REVIEW: 'review-model-y' } });
  const human = doctor([], env);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^Project 000 doctor/);
  assert.match(human.stdout, /PASS {2}git +git version 9\.9\.9-fake/);
  assert.match(human.stdout, /PASS {2}gh +gh authenticated/);
  assert.match(human.stdout, /PROJECT000_MODEL_BUILD=build-model-x/);
  assert.doesNotMatch(human.stdout, /Next fixes:/);
  assert.match(human.stdout, /RESULT: READY \(all required checks passed\)/);

  const json = doctor(['--json'], env);
  assert.equal(json.status, 0, json.stderr);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.checks.map((c) => c.id), ['node', 'git', 'gh', 'claude', 'codex', 'srt']);
  for (const c of report.checks) {
    if (c.id === 'srt' && !srtSupported) continue;
    assert.equal(c.status, 'PASS', `${c.id}: ${c.detail}`);
    assert.equal(c.fix, null);
  }
  assert.equal(byId(report, 'claude').detail, '1.2.3 (Claude Code fake)');
  assert.deepEqual(report.env, { model_build: 'build-model-x', model_review: 'review-model-y' });
});

test('missing optional tools → exit 0 with WARN + exact 1-line fixes', () => {
  const env = fakeEnv({ gh: false, claude: false, codex: false, srt: false });
  const r = doctor([], env);
  assert.equal(r.status, 0, r.stderr);
  for (const id of ['gh', 'claude', 'codex', 'srt']) assert.match(r.stdout, new RegExp(`WARN  ${id} `));
  assert.match(r.stdout, /Next fixes:/);
  for (const fix of [FIXES.ghMissing, FIXES.claude, FIXES.codex, FIXES.srt]) assert.ok(r.stdout.includes(fix), fix);
  assert.match(r.stdout, /PROJECT000_MODEL_BUILD=\(CLI default\)/);
  assert.match(r.stdout, /RESULT: READY \(all required checks passed, 4 optional warnings\)/);

  const report = JSON.parse(doctor(['--json'], env).stdout);
  assert.equal(report.ok, true);
  assert.equal(byId(report, 'gh').fix, FIXES.ghMissing);
  assert.deepEqual(report.env, { model_build: null, model_review: null });
});

test('gh installed but not logged in → WARN with gh auth login hint', () => {
  const env = fakeEnv({ gh: 'noauth' });
  const r = doctor([], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /WARN {2}gh +gh installed but not logged in/);
  assert.ok(r.stdout.includes('gh: Run: gh auth login && gh auth setup-git'));
  const gh = byId(JSON.parse(doctor(['--json'], env).stdout), 'gh');
  assert.equal(gh.status, 'WARN');
  assert.equal(gh.fix, FIXES.ghAuth);
});

test('missing git → exit 1, FAIL on git, --json ok:false', () => {
  const env = fakeEnv({ git: false });
  const r = doctor([], env);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL {2}git +not found:/);
  assert.ok(r.stdout.includes(`git: ${FIXES.git}`));
  assert.match(r.stdout, /RESULT: NOT READY \(1 required check\(s\) failed\)/);

  const json = doctor(['--json'], env);
  assert.equal(json.status, 1);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, false);
  assert.equal(byId(report, 'git').status, 'FAIL');
  assert.equal(byId(report, 'git').required, true);
});

test('runDoctorChecks with node 20 → FAIL on node, ok:false', () => {
  const report = runDoctorChecks({ nodeVersion: '20.11.0', env: fakeEnv() });
  assert.equal(report.ok, false);
  const node = byId(report, 'node');
  assert.equal(node.status, 'FAIL');
  assert.equal(node.required, true);
  assert.equal(node.fix, FIXES.node);
  assert.equal(byId(runDoctorChecks({ nodeVersion: '22.0.0', env: fakeEnv() }), 'node').status, 'PASS');
});

test('srt pointing at a directory or non-executable file → WARN, never PASS', () => {
  const notExec = path.join(tmp(), 'srt-not-exec');
  fs.writeFileSync(notExec, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
  for (const bad of [tmp(), notExec]) {
    const srt = byId(runDoctorChecks({ env: fakeEnv({ extra: { PROJECT000_SRT_BIN: bad } }) }), 'srt');
    assert.equal(srt.status, 'WARN', `${bad}: ${srt.detail}`);
    assert.equal(srt.fix, FIXES.srt);
    if (srtSupported) assert.match(srt.detail, /not an executable file/);
  }
});

test('[target-dir]: PASS on fresh project, WARN on empty dir, refuses symlink', () => {
  const env = fakeEnv();
  const base = tmp();
  const project = path.join(base, 'fresh');
  const init = spawnSync(NODE, [CLI, 'init', project, '--name', 'Doctor Demo'], { encoding: 'utf8', env });
  assert.equal(init.status, 0, init.stderr);

  const fresh = JSON.parse(doctor([project, '--json'], env).stdout);
  assert.equal(byId(fresh, 'project').status, 'PASS', byId(fresh, 'project').detail);
  // Proves `check` hit the PATH-shadowed fake git (with fsmonitor hardened), not the real one.
  assert.match(fs.readFileSync(env.P000_FAKE_GIT_LOG, 'utf8'), /^-c core\.fsmonitor=false rev-parse --is-inside-work-tree$/m);

  const empty = path.join(base, 'empty');
  fs.mkdirSync(empty);
  const r = doctor([empty], env);
  assert.equal(r.status, 0, r.stderr); // project issues are WARN, never a required FAIL
  assert.match(r.stdout, /WARN {2}project +check --strict failed: RESULT: FAIL/);
  assert.ok(r.stdout.includes(`project: Run: project000 check ${empty} --strict`));

  const link = path.join(base, 'link');
  fs.symlinkSync(project, link);
  const s = doctor([link], env);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /ERROR {2}target is a symlink/);
  assert.equal(s.stdout, '');
});

test('claude auth-expiry warning on --version → WARN claude_auth with date + login fix; detectClaudeAuthExpiry unit', () => {
  assert.deepEqual(detectClaudeAuthExpiry('Heads up: your sign-in can end soon — valid until 2026-12-20.'), { date: '2026-12-20' });
  assert.deepEqual(detectClaudeAuthExpiry('Please run claude auth login to refresh.'), { date: null });
  assert.equal(detectClaudeAuthExpiry('1.2.3 (Claude Code)'), null);
  assert.equal(detectClaudeAuthExpiry(undefined), null);

  const dir = tmp();
  const warnClaude = fake(dir, 'claude', `console.log('1.2.3 (Claude Code fake)');
process.stderr.write('Note: your sign-in can end before long (valid until 2026-12-20). Run claude auth login to renew.\\n');`);
  const env = fakeEnv({ extra: { PROJECT000_CLAUDE_BIN: warnClaude } });
  const r = doctor([], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /WARN {2}claude_auth +claude auth expires soon \(2026-12-20\) — run 'claude auth login' before unattended queues/);
  assert.ok(r.stdout.includes('claude_auth: Run: claude auth login'));
  const auth = byId(JSON.parse(doctor(['--json'], env).stdout), 'claude_auth');
  assert.equal(auth.status, 'WARN');
  assert.equal(auth.required, false);
  assert.equal(auth.fix, 'Run: claude auth login');
  assert.equal(byId(JSON.parse(doctor(['--json'], fakeEnv()).stdout), 'claude_auth'), undefined, 'no warning → no extra check');
});

test('invalid arguments → exit 1 with ERROR', () => {
  const env = fakeEnv();
  const unknown = doctor(['--nope'], env);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /^ERROR {2}/);
  const two = doctor(['a', 'b'], env);
  assert.equal(two.status, 1);
  assert.match(two.stderr, /ERROR {2}doctor takes at most one \[target-dir\]/);
});

test('runDoctorChecksAsync: identical report to runDoctorChecks (ids, order, statuses, details, fixes, env, osUpdate) for every tool combination', async () => {
  const dir = tmp();
  const warnClaude = fake(dir, 'claude', `console.log('1.2.3 (Claude Code fake)');
process.stderr.write('Note: your sign-in can end before long (valid until 2026-12-20). Run claude auth login to renew.\\n');`);
  const notExec = path.join(dir, 'srt-not-exec');
  fs.writeFileSync(notExec, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
  const failing = fake(dir, 'codex-broken', 'process.exit(3);');
  const combos = [
    {},
    { gh: false, claude: false, codex: false, srt: false },
    { gh: 'installed-not-logged-in' },
    { git: false },
    { extra: { PROJECT000_MODEL_BUILD: 'build-model-x', PROJECT000_MODEL_REVIEW: 'review-model-y\nsecond line' } },
    { extra: { PROJECT000_CLAUDE_BIN: warnClaude } },
    { extra: { PROJECT000_SRT_BIN: notExec } },
    { extra: { PROJECT000_SRT_BIN: dir } },
    { extra: { PROJECT000_CODEX_BIN: failing } },
  ];
  for (const opts of combos) {
    const env = fakeEnv(opts);
    const sync = runDoctorChecks({ env });
    const asyncReport = await runDoctorChecksAsync({ env });
    assert.deepEqual(asyncReport, sync, JSON.stringify(opts));
  }
  const env = fakeEnv();
  assert.deepEqual(await runDoctorChecksAsync({ env, nodeVersion: '20.11.0' }), runDoctorChecks({ env, nodeVersion: '20.11.0' }));
  assert.equal((await runDoctorChecksAsync({ env, nodeVersion: '20.11.0' })).ok, false);
  const withAuth = await runDoctorChecksAsync({ env: fakeEnv({ extra: { PROJECT000_CLAUDE_BIN: warnClaude } }) });
  assert.deepEqual(withAuth.checks.map((c) => c.id), ['node', 'git', 'gh', 'claude', 'claude_auth', 'codex', 'srt'], 'same ordering as the sync doctor');

  // [target-dir]: the project check and the OS-update block match too (fresh project PASS, empty dir WARN).
  const base = tmp();
  const project = path.join(base, 'fresh');
  const init = spawnSync(NODE, [CLI, 'init', project, '--name', 'Doctor Async'], { encoding: 'utf8', env });
  assert.equal(init.status, 0, init.stderr);
  const empty = path.join(base, 'empty');
  fs.mkdirSync(empty);
  for (const targetDir of [project, empty]) {
    const asyncReport = await runDoctorChecksAsync({ env, targetDir });
    assert.deepEqual(asyncReport, runDoctorChecks({ env, targetDir }), targetDir);
    assert.deepEqual(asyncReport.checks.map((c) => c.id), ['node', 'git', 'gh', 'claude', 'codex', 'srt', 'project']);
  }
  assert.equal(byId(await runDoctorChecksAsync({ env, targetDir: project }), 'project').status, 'PASS');
  assert.equal(byId(await runDoctorChecksAsync({ env, targetDir: empty }), 'project').status, 'WARN');
});

test('templateDrift: doctor --json, human output, and sync/async parity on clean, drifted, custom, ahead, and unsafe repos', async () => {
  const env = fakeEnv();
  const base = tmp();
  const make = (name, change = () => {}) => {
    const d = path.join(base, name);
    const init = spawnSync(NODE, [CLI, 'init', d, '--name', 'Doctor Drift'], { encoding: 'utf8', env });
    assert.equal(init.status, 0, init.stderr);
    change(d);
    return d;
  };
  const rewrite = (d, rel, fn) => {
    const f = path.join(d, rel);
    fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8')));
  };
  const clean = { drifted: false, files: [], summary: null };

  const drifted = make('my project', (d) => rewrite(d, 'GEMINI.md', (t) => t.replace('\n', ' (older wording)\n')));
  const summary = `OS rule templates updated (GEMINI.md) — run: project000 upgrade '${drifted}'`;
  const json = doctor([drifted, '--json'], env);
  assert.equal(json.status, 0, json.stderr);
  const report = JSON.parse(json.stdout);
  assert.equal(report.osUpdate.updateAvailable, false);
  assert.deepEqual(report.templateDrift, { drifted: true, files: ['GEMINI.md'], summary });
  assert.equal(byId(report, 'project').status, 'PASS', 'drift is INFO only: check --strict still passes');
  const human = doctor([drifted], env);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^INFO {2}os_update +OS rule templates updated/m);
  assert.ok(human.stdout.includes(`${summary}\n`), human.stdout);

  const quiet = [
    make('clean'),
    make('custom', (d) => rewrite(d, 'AGENTS.md', (t) => t.replace(/<!-- PROJECT-SPECIFIC -->\n[\s\S]*?<!-- \/PROJECT-SPECIFIC -->/, '<!-- PROJECT-SPECIFIC -->\n- Our own rule.\n<!-- /PROJECT-SPECIFIC -->'))),
    make('ahead', (d) => rewrite(d, 'AGENTS.md', (t) => t.replace(/^\*\*OS Revision:\*\*.*$/m, '**OS Revision:** 2.6'))),
    make('malformed', (d) => rewrite(d, 'GEMINI.md', (t) => `${t}\n<!-- PROJECT-SPECIFIC -->\n`)),
    make('symlinked', (d) => {
      fs.rmSync(path.join(d, 'GEMINI.md'));
      fs.symlinkSync(path.join(drifted, 'GEMINI.md'), path.join(d, 'GEMINI.md'));
    }),
    ROOT,
  ];
  assert.match(fs.readFileSync(path.join(base, 'custom', 'AGENTS.md'), 'utf8'), /Our own rule/);
  for (const targetDir of [drifted, ...quiet]) {
    const sync = runDoctorChecks({ env, targetDir });
    assert.deepEqual(await runDoctorChecksAsync({ env, targetDir }), sync, targetDir);
    if (targetDir === drifted) continue;
    assert.deepEqual(sync.templateDrift, clean, targetDir);
    const out = doctor([targetDir], env);
    assert.match(out.stdout, /^RESULT: READY/m, targetDir);
    assert.doesNotMatch(out.stdout, /os_update/, targetDir);
  }
  assert.equal(runDoctorChecks({ env }).templateDrift, null);
  assert.equal((await runDoctorChecksAsync({ env })).templateDrift, null);
});

test('runDoctorChecksAsync: probes run in parallel and never block the event loop; a hung tool is killed at the timeout', async () => {
  const dir = tmp();
  const DELAY = 400;
  const slow = (name, out) => fake(dir, name, `setTimeout(() => { console.log(${JSON.stringify(out)}); process.exit(0); }, ${DELAY});`);
  const env = fakeEnv({
    extra: {
      PROJECT000_GIT_BIN: slow('git-slow', 'git version 9.9.9-slow'),
      PROJECT000_GH_BIN: slow('gh-slow', 'gh version 9.9.9-slow'),
      PROJECT000_CLAUDE_BIN: slow('claude-slow', '1.2.3 (slow)'),
      PROJECT000_CODEX_BIN: slow('codex-slow', 'codex 0.0.1-slow'),
    },
  });
  // 5 probes × 400 ms (git, gh --version, gh auth status, claude, codex): ≥ 2000 ms if run one after another.
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 10);
  const t0 = performance.now();
  const report = await runDoctorChecksAsync({ env });
  const elapsed = performance.now() - t0;
  clearInterval(timer);
  assert.deepEqual(report.checks.map((c) => [c.id, c.status]), [['node', 'PASS'], ['git', 'PASS'], ['gh', 'PASS'], ['claude', 'PASS'], ['codex', 'PASS'], ['srt', srtSupported ? 'PASS' : 'WARN']]);
  assert.equal(byId(report, 'git').detail, 'git version 9.9.9-slow');
  assert.ok(elapsed >= DELAY * 2 - 50, `gh --version then gh auth status are sequential (${elapsed.toFixed(0)} ms)`);
  assert.ok(elapsed < DELAY * 5 - 300, `probes overlapped: ${elapsed.toFixed(0)} ms is well under the ${DELAY * 5} ms serial time`);
  assert.ok(ticks >= 20, `the event loop kept turning while tools were probed (${ticks} timer ticks)`);

  // PATH lookups honor the injected env.PATH with zero spawns: a bare `srt` found only via env.PATH is PASS.
  if (srtSupported) {
    const bins = path.join(tmp(), 'only-here');
    fs.mkdirSync(bins);
    fake(bins, 'srt', 'process.exit(0);');
    const viaPath = fakeEnv();
    delete viaPath.PROJECT000_SRT_BIN;
    viaPath.PATH = `${bins}${path.delimiter}${viaPath.PATH}`;
    assert.equal(byId(await runDoctorChecksAsync({ env: viaPath }), 'srt').status, 'PASS');
    const noPath = { ...viaPath, PATH: tmp() };
    assert.equal(byId(await runDoctorChecksAsync({ env: noPath }), 'srt').status, 'WARN');
  }

  // A tool that never answers is killed (whole process group) at the 5 s probe timeout and reported, not awaited forever.
  const pidFile = path.join(dir, 'hung.pid');
  const hung = fake(dir, 'codex-hung', `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.on('SIGTERM', () => {}); setTimeout(() => {}, 120000);`);
  const t1 = performance.now();
  const stuck = await runDoctorChecksAsync({ env: fakeEnv({ extra: { PROJECT000_CODEX_BIN: hung } }) });
  const waited = performance.now() - t1;
  assert.deepEqual([byId(stuck, 'codex').status, byId(stuck, 'codex').detail], ['WARN', `not working: ${hung} (ETIMEDOUT)`]);
  assert.equal(stuck.ok, true, 'an optional tool hanging never fails the required checks');
  assert.ok(waited >= 4500 && waited < 9000, `bounded by the probe timeout (${waited.toFixed(0)} ms)`);
  const hungPid = Number(fs.readFileSync(pidFile, 'utf8'));
  let alive = true;
  for (let i = 0; i < 40 && alive; i++) {
    try {
      process.kill(hungPid, 0);
      await new Promise((r) => setTimeout(r, 25));
    } catch (err) {
      alive = err.code !== 'ESRCH';
    }
  }
  assert.equal(alive, false, 'the hung probe (which ignores SIGTERM) was SIGKILLed');
});
