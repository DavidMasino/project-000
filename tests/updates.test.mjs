// Deterministic OS update alert + `project000 whats-new` tests. Zero network; temp dirs in os.tmpdir() only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CLI_VERSION, RELEASES, compareSemver, readRepoOsVersion, checkOsUpdate } from '../lib/updates.mjs';
import { checkZone1TemplateDrift, ZONE1_FILES } from '../lib/zone1.mjs';
import { upgradeRepo } from '../lib/upgrade.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-updates-'));
  tmpDirs.push(d);
  return d;
}

function repoWith(agents) {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'AGENTS.md'), agents);
  return d;
}

const LEGACY = '# Demo — Operating Rules\n\n**OS Version:** v2.2\n**Source of Truth:** This Git repository.\n';
const CURRENT = '# Demo — Operating Rules\n\n**OS Version:** v2.2\n**OS Revision:** 2.5.0\n';
const NEWER = '# Demo — Operating Rules\n\n**OS Version:** v2.2\n**OS Revision:** 9.9.9\n';

function cli(args, env = process.env) {
  return spawnSync(NODE, [CLI, ...args], { encoding: 'utf8', env });
}

// Fake doctor binaries (no real gh/claude/codex/srt calls); git shim behaves like a non-repo dir.
function fakeEnv() {
  const dir = tmp();
  const fake = (d, name, body) => {
    const p = path.join(d, name);
    fs.writeFileSync(p, `#!${NODE}\nconst args = process.argv.slice(2);\n${body}\n`, { mode: 0o755 });
    return p;
  };
  const env = { ...process.env };
  delete env.PROJECT000_MODEL_BUILD;
  delete env.PROJECT000_MODEL_REVIEW;
  env.PROJECT000_GIT_BIN = fake(dir, 'git', `console.log('git version 9.9.9-fake');`);
  env.PROJECT000_GH_BIN = fake(dir, 'gh', `console.log('gh version 9.9.9-fake');`);
  env.PROJECT000_CLAUDE_BIN = fake(dir, 'claude', `console.log('1.2.3 (fake)');`);
  env.PROJECT000_CODEX_BIN = fake(dir, 'codex', `console.log('0.0.1-fake');`);
  env.PROJECT000_SRT_BIN = fake(dir, 'srt', `process.exit(0);`);
  const shim = path.join(dir, 'path-shim');
  fs.mkdirSync(shim);
  fake(shim, 'git', `if (args[0] === '--version') { console.log('git version 9.9.9-shim'); process.exit(0); }
console.error('fatal: not a git repository (or any of the parent directories): .git');
process.exit(128);`);
  env.PATH = `${shim}${path.delimiter}${env.PATH ?? ''}`;
  return env;
}

// A freshly initialized repo; `legacy` strips the OS Revision line to mimic an older onboarded repo.
function initRepo(env, { legacy = false } = {}) {
  const d = path.join(tmp(), 'proj');
  const r = cli(['init', d, '--name', 'Update Demo'], env);
  assert.equal(r.status, 0, r.stderr);
  if (legacy) {
    const f = path.join(d, 'AGENTS.md');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^\*\*OS Revision:\*\*.*\n/m, ''));
  }
  return d;
}

test('CLI_VERSION matches package.json and RELEASES is newest-first', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(CLI_VERSION, pkg.version);
  assert.equal(CLI_VERSION, '2.5.0');
  assert.deepEqual(RELEASES.slice(0, 12).map((r) => r.version), ['2.5.0', '2.4.3', '2.4.2', '2.4.1', '2.4.0', '2.3.3', '2.3.2', '2.3.1', '2.3.0', '2.2.3', '2.2.2', '2.2.1']);
  assert.equal(RELEASES[0].scope, 'both');
  assert.equal(RELEASES[0].date, '2026-12-21');
  assert.equal(RELEASES[0].title, 'CS Context Engine, Local MCP Bridge, Quant-Grade Kaizen & Mission Studio Whitepaper Polish');
  assert.equal(RELEASES[0].highlights.length, 4);
  for (const re of [/project000 map/, /project000 mcp/, /Wilson 95%/, /CUSUM/, /Project Whitepaper/]) assert.match(RELEASES[0].highlights.join(' '), re);
  assert.equal(RELEASES[1].version, '2.4.3');
  assert.equal(RELEASES[1].scope, 'both');
  assert.equal(RELEASES[1].date, '2026-12-20');
  assert.equal(RELEASES[1].title,'Test-Skip Radar, Gear 3 Shared Rubrics, Master-Teacher Whitepaper Engine & Studio v2.7');
  assert.equal(RELEASES[1].highlights.length, 3);
  assert.match(RELEASES[1].highlights.join(' '), /Test-Skip/);
  assert.match(RELEASES[1].highlights.join(' '), /Master-Teacher/);
  for (let i = 1; i < RELEASES.length; i++) assert.equal(compareSemver(RELEASES[i - 1].version, RELEASES[i].version), 1);
  for (const r of RELEASES) {
    assert.ok(['engine', 'templates', 'both'].includes(r.scope));
    assert.ok(r.highlights.length > 0 && r.title && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  }
});

test('compareSemver', () => {
  assert.equal(compareSemver('2.2', '2.2.0'), 0);
  assert.equal(compareSemver('2.2', '2.2.3'), -1);
  assert.equal(compareSemver('2.2.3', '2.2.1'), 1);
  assert.equal(compareSemver('v2.2.3', '2.2.3'), 0);
  assert.equal(compareSemver('2.10.0', '2.9.9'), 1);
  for (const bad of ['', 'abc', '2', '2.2.x', '2.2.3.4', null, undefined, 22]) {
    assert.equal(compareSemver(bad, '2.2.3'), null);
    assert.equal(compareSemver('2.2.3', bad), null);
  }
});

test('checkOsUpdate: legacy repo (OS Version v2.2 only) has pending updates', () => {
  const u = checkOsUpdate(repoWith(LEGACY));
  assert.equal(u.repoVersion, '2.2');
  assert.equal(u.cliVersion, '2.5.0');
  assert.equal(u.updateAvailable, true);
  assert.equal(u.ahead, false);
  assert.deepEqual(u.pendingReleases.map((r) => r.version), ['2.5.0', '2.4.3', '2.4.2', '2.4.1', '2.4.0', '2.3.3', '2.3.2', '2.3.1', '2.3.0', '2.2.3', '2.2.2', '2.2.1']);
  assert.equal(u.hasTemplateUpdates, true);
  assert.match(u.summary, /^repo is v2\.2, CLI is v2\.5\.0 \(12 release\(s\) newer — run: project000 whats-new \.\)$/);
});

test('checkOsUpdate: OS Revision 2.5.0 is up to date; cliVersion override works', () => {
  const d = repoWith(CURRENT);
  const u = checkOsUpdate(d);
  assert.equal(u.repoVersion, '2.5.0');
  assert.equal(u.updateAvailable, false);
  assert.equal(u.ahead, false);
  assert.deepEqual(u.pendingReleases, []);
  assert.equal(u.hasTemplateUpdates, false);
  assert.equal(u.summary, null);
  const engineOnly = checkOsUpdate(repoWith(LEGACY.replace('v2.2', 'v2.2.0')), { cliVersion: '2.2.1' });
  assert.deepEqual(engineOnly.pendingReleases.map((r) => r.version), ['2.2.1']);
  assert.equal(engineOnly.hasTemplateUpdates, false);
});

test('checkOsUpdate + whats-new: a repo stamped by a NEWER CLI is AHEAD (never "update available"); --json carries ahead', () => {
  const d = repoWith(NEWER);
  const u = checkOsUpdate(d);
  assert.equal(u.repoVersion, '9.9.9');
  assert.equal(u.ahead, true);
  assert.equal(u.updateAvailable, false);
  assert.deepEqual(u.pendingReleases, []);
  assert.equal(u.summary, null);
  // ahead is relative to the CLI version being compared; equal versions are neither ahead nor behind.
  assert.equal(checkOsUpdate(repoWith(CURRENT), { cliVersion: '2.3.3' }).ahead, true);
  assert.equal(checkOsUpdate(repoWith(CURRENT), { cliVersion: '2.5.0' }).ahead, false);
  assert.equal(checkOsUpdate(repoWith(LEGACY), { cliVersion: '2.2.0' }).ahead, false);

  const before = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  const r = cli(['whats-new', d]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Status: {7}AHEAD — repo v9\.9\.9 is newer than CLI v2\.5\.0 \(downgrade refused by default\)$/m);
  assert.doesNotMatch(r.stdout, /UP TO DATE|BEHIND/);
  const j = JSON.parse(cli(['whats-new', d, '--json']).stdout);
  assert.equal(j.ahead, true);
  assert.equal(j.updateAvailable, false);
  assert.deepEqual(j.releases, []);
  assert.equal(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), before, 'whats-new never modifies files');
});

test('checkOsUpdate: missing, symlinked, or unstamped AGENTS.md is safe (null, no update)', () => {
  const empty = tmp();
  const outside = repoWith(LEGACY);
  const linkedFile = tmp();
  fs.symlinkSync(path.join(outside, 'AGENTS.md'), path.join(linkedFile, 'AGENTS.md'));
  const linkedDir = path.join(tmp(), 'link');
  fs.symlinkSync(outside, linkedDir);
  const unstamped = repoWith('# No stamp here\n');
  const dirAsFile = tmp();
  fs.mkdirSync(path.join(dirAsFile, 'AGENTS.md'));
  for (const d of [empty, linkedFile, linkedDir, unstamped, dirAsFile, path.join(empty, 'nope')]) {
    assert.equal(readRepoOsVersion(d), null, d);
    const u = checkOsUpdate(d);
    assert.deepEqual(u, { cliVersion: '2.5.0', repoVersion: null, updateAvailable: false, ahead: false, pendingReleases: [], hasTemplateUpdates: false, summary: null });
  }
});

test('whats-new (no target): newest release only by default; --all shows history; --json has all releases', () => {
  const r = cli(['whats-new']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^v2\.5\.0 /m);
  assert.doesNotMatch(r.stdout, /^v2\.4\.0 /m);
  assert.doesNotMatch(r.stdout, /8-chapter executive white-paper/);
  assert.ok(r.stdout.includes(`(+ ${RELEASES.length - 1} older release(s) — pass --all to view full history)`));
  const all = cli(['whats-new', '--all']);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /^v2\.2\.3 /m);
  assert.match(all.stdout, /8-chapter executive white-paper/);
  assert.match(all.stdout, /Live step-checklist guidance/, '--all prints every highlight');
  assert.doesNotMatch(all.stdout, /older release\(s\)/);
  const j = cli(['whats-new', '--json']);
  assert.equal(j.status, 0, j.stderr);
  const data = JSON.parse(j.stdout);
  assert.equal(data.cliVersion, '2.5.0');
  assert.deepEqual(data.releases, RELEASES);
});

test('whats-new <legacy repo>: reports update available, engine vs template split', () => {
  const d = repoWith(LEGACY);
  const before = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  const r = cli(['whats-new', d]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /CLI version:\s+v2\.5\.0/);
  assert.match(r.stdout, /Repo version:\s+v2\.2\n/);
  assert.match(r.stdout, /BEHIND/);
  assert.doesNotMatch(r.stdout, /AHEAD/);
  assert.match(r.stdout, /Already live automatically through the CLI engine: v2\.5\.0 \(\+ 10 older\)\n/);
  assert.match(r.stdout, /Optional template\/rule updates you can adopt:\s+v2\.5\.0 \(\+ 10 older\)\n/);
  assert.doesNotMatch(r.stdout, /v2\.2\.\d/, 'default view never lists older pending versions');
  assert.ok(r.stdout.includes('preview with: project000 upgrade . --dry-run, or apply with: project000 upgrade .'));
  assert.match(r.stdout, /^v2\.5\.0 /m);
  assert.doesNotMatch(r.stdout, /^v2\.4\.0 /m);
  assert.ok(r.stdout.includes('(+ 11 older release(s) — pass --all to view full history)'));
  const full = cli(['whats-new', d, '--all']);
  assert.match(full.stdout, /Already live automatically through the CLI engine: v2\.5\.0, v2\.4\.3, v2\.4\.2, v2\.4\.1, v2\.4\.0, v2\.3\.3, v2\.3\.2, v2\.3\.1, v2\.3\.0, v2\.2\.2, v2\.2\.1/);
  assert.match(full.stdout, /Optional template\/rule updates you can adopt:\s+v2\.5\.0, v2\.4\.3, v2\.4\.2, v2\.4\.1, v2\.4\.0, v2\.3\.3, v2\.3\.2, v2\.3\.1, v2\.3\.0, v2\.2\.3, v2\.2\.2/);
  assert.match(full.stdout, /^v2\.2\.3 /m);
  assert.match(full.stdout, /^v2\.2\.0 /m);
  assert.doesNotMatch(full.stdout, /older release\(s\)/);
  const j = JSON.parse(cli(['whats-new', d, '--json']).stdout);
  assert.equal(j.updateAvailable, true);
  assert.equal(j.ahead, false);
  assert.equal(j.repoVersion, '2.2');
  assert.equal(j.hasTemplateUpdates, true);
  assert.deepEqual(j.releases.map((x) => x.version), ['2.5.0', '2.4.3', '2.4.2', '2.4.1', '2.4.0', '2.3.3', '2.3.2', '2.3.1', '2.3.0', '2.2.3', '2.2.2', '2.2.1']);
  assert.equal(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), before, 'whats-new never modifies files');
});

test('whats-new <current repo>: up to date; --all returns full RELEASES', () => {
  const d = repoWith(CURRENT);
  const r = cli(['whats-new', d]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /UP TO DATE/);
  assert.doesNotMatch(r.stdout, /AHEAD/);
  const j = JSON.parse(cli(['whats-new', d, '--json']).stdout);
  assert.equal(j.updateAvailable, false);
  assert.equal(j.ahead, false);
  assert.deepEqual(j.releases, []);
  const all = JSON.parse(cli(['whats-new', d, '--json', '--all']).stdout);
  assert.deepEqual(all.releases, RELEASES);
});

test('whats-new: symlinked/non-dir target or extra args exit 1 with ERROR', () => {
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(repoWith(LEGACY), link);
  const file = path.join(tmp(), 'f.txt');
  fs.writeFileSync(file, 'x');
  for (const args of [[link], [file], [path.join(tmp(), 'missing')], ['a', 'b'], ['--bogus']]) {
    const r = cli(['whats-new', ...args]);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /^ERROR /);
    assert.equal(r.stdout, '');
  }
});

test('check --strict + doctor --json on a legacy v2.2 repo: PASS with INFO update notice', () => {
  const env = fakeEnv();
  const d = initRepo(env, { legacy: true });
  const r = cli(['check', d, '--strict'], env);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^PASS  OS Revision: v2\.2 \(CLI is v2\.5\.0\)$/m);
  assert.match(r.stdout, /^INFO  Project 000 update available: repo is v2\.2, CLI is v2\.5\.0/m);
  assert.match(r.stdout, /^RESULT: PASS/m);
  assert.doesNotMatch(r.stdout, /^(WARN|FAIL) /m);
  const doc = cli(['doctor', d, '--json'], env);
  assert.equal(doc.status, 0, doc.stdout + doc.stderr);
  const report = JSON.parse(doc.stdout);
  assert.equal(report.osUpdate.updateAvailable, true);
  assert.equal(report.osUpdate.repoVersion, '2.2');
  assert.equal(report.checks.find((c) => c.id === 'project').status, 'PASS');
  const human = cli(['doctor', d], env);
  assert.match(human.stdout, /^INFO  os_update\s+repo is v2\.2, CLI is v2\.5\.0/m);
});

test('check --strict + doctor --json on a fresh init repo: no update notice', () => {
  const env = fakeEnv();
  const d = initRepo(env);
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^\*\*OS Revision:\*\* 2\.5\.0$/m);
  const r = cli(['check', d, '--strict'], env);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /update available/);
  const report = JSON.parse(cli(['doctor', d, '--json'], env).stdout);
  assert.equal(report.osUpdate.updateAvailable, false);
  assert.equal(report.osUpdate.repoVersion, '2.5.0');
  assert.doesNotMatch(cli(['doctor', d], env).stdout, /os_update/);
  assert.equal(JSON.parse(cli(['doctor', '--json'], env).stdout).osUpdate, null);
});

const NOT_DRIFTED = { drifted: false, files: [], summary: null };

// Fresh same-revision repo at <tmp>/<name>; no Git calls, so upgradeRepo can be compared against it directly.
function driftRepo(name = 'my project') {
  const d = path.join(tmp(), name);
  const r = cli(['init', d, '--name', 'Drift Demo', '--owner', 'Sam Owner']);
  assert.equal(r.status, 0, r.stderr);
  return d;
}

function edit(dir, rel, fn) {
  const f = path.join(dir, rel);
  const before = fs.readFileSync(f, 'utf8');
  const next = fn(before);
  assert.notEqual(next, before, `fixture edit changed ${rel}`);
  fs.writeFileSync(f, next);
}

function assertNoNotice(dir, revisionLine) {
  const r = cli(['check', dir]);
  assert.doesNotMatch(r.stdout, /update available/, dir);
  assert.equal(r.stderr, '');
  if (revisionLine) assert.ok(r.stdout.includes(`PASS  OS Revision: ${revisionLine}\n`), r.stdout);
  return r;
}

test('template drift: same-revision rule change → check --strict stays green with one INFO naming the quoted target', () => {
  const d = driftRepo();
  assert.deepEqual(checkZone1TemplateDrift(d), NOT_DRIFTED);
  assertNoNotice(d, 'v2.5.0 (current)');

  edit(d, 'GEMINI.md', (t) => t.replace('\n', ' (older wording)\n'));
  const summary = `OS rule templates updated (GEMINI.md) — run: project000 upgrade '${d}'`;
  assert.deepEqual(checkZone1TemplateDrift(d), { drifted: true, files: ['GEMINI.md'], summary });
  assert.deepEqual(checkZone1TemplateDrift(d, { ahead: true }), NOT_DRIFTED);

  const before = fs.readFileSync(path.join(d, 'GEMINI.md'), 'utf8');
  const r = cli(['check', d, '--strict']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^PASS  OS Revision: v2\.5\.0 \(current\)$/m);
  assert.ok(r.stdout.includes(`\nINFO  Project 000 update available: ${summary}\n`), r.stdout);
  assert.doesNotMatch(r.stdout, /^(WARN|FAIL) /m);
  assert.equal(fs.readFileSync(path.join(d, 'GEMINI.md'), 'utf8'), before, 'check is read-only');

  // Inspecting the current directory suggests the short `.` target. The CLI's cwd is the realpath of d.
  const here = spawnSync(NODE, [CLI, 'check'], { encoding: 'utf8', cwd: d });
  assert.match(here.stdout, /updated \(GEMINI\.md\) — run: project000 upgrade \.$/m);
});

test('template drift: the suggested target is one shell argument even with quotes and metacharacters in the path', () => {
  const d = driftRepo("it's $(echo x); `a` & b");
  edit(d, 'CLAUDE.md', (t) => `${t}extra\n`);
  const { summary } = checkZone1TemplateDrift(d);
  const arg = summary.split('project000 upgrade ')[1];
  const sh = spawnSync('/bin/sh', ['-c', `printf '%s|' ${arg}`], { encoding: 'utf8' });
  assert.equal(sh.stdout, `${d}|`, sh.stderr);
});

test('template drift: reports exactly the files a real upgrade would change, and clears after upgrading', () => {
  const d = driftRepo();
  edit(d, 'AGENTS.md', (t) => `${t}\ntrailing note\n`);
  edit(d, 'PROFILE.md', (t) => `${t}\ntrailing note\n`);
  fs.rmSync(path.join(d, '.github'), { recursive: true });
  const drift = checkZone1TemplateDrift(d);
  assert.deepEqual(drift.files, ['AGENTS.md', 'PROFILE.md', '.github/pull_request_template.md']);
  const planned = upgradeRepo(d, { dryRun: true });
  assert.equal(planned.status, 'dry-run', planned.error);
  assert.deepEqual(drift.files, planned.files.filter((f) => f.action !== 'up-to-date').map((f) => f.rel));
  assert.equal(upgradeRepo(d).status, 'upgraded');
  assert.deepEqual(checkZone1TemplateDrift(d), NOT_DRIFTED);
});

test('template drift: custom PROJECT-SPECIFIC rules, repo identity, and the Project 000 source repo are never drift', () => {
  const d = driftRepo();
  edit(d, 'AGENTS.md', (t) => t
    .replace(/<!-- PROJECT-SPECIFIC -->\n[\s\S]*?<!-- \/PROJECT-SPECIFIC -->/, '<!-- PROJECT-SPECIFIC -->\n## House rules\n- Ship on Fridays.\n<!-- /PROJECT-SPECIFIC -->')
    .replace(/^\*\*Final Approver:\*\*.*$/m, '**Final Approver:** Sam & Co.'));
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /Ship on Fridays/);
  assert.deepEqual(checkZone1TemplateDrift(d), NOT_DRIFTED);
  assertNoNotice(d, 'v2.5.0 (current)');

  assert.deepEqual(checkZone1TemplateDrift(ROOT), NOT_DRIFTED);
  assertNoNotice(ROOT, `v${CLI_VERSION} (current)`);
});

test('template drift: 2-part and 3-part revisions compare consistently; ahead repos never get a notice', () => {
  const FILLER = `<!-- ${'x'.repeat(70 * 1024)} -->`;
  const setRev = (rev) => (t) => t.replace(/^\*\*OS Revision:\*\*.*$/m, `**OS Revision:** ${rev}`);
  const cases = [
    ['9.9.9', setRev('9.9.9')],
    ['2.6', setRev('2.6')],
    // Marker stays early, revision lands beyond the first 64 KiB.
    ['2.6', (t) => `${t.replace(/^\*\*OS Revision:\*\*.*\n/m, '')}\n${FILLER}\n**OS Revision:** 2.6\n`],
  ];
  for (const [rev, fn] of cases) {
    const d = driftRepo();
    edit(d, 'AGENTS.md', fn);
    edit(d, 'GEMINI.md', (t) => `${t}changed\n`);
    assert.deepEqual(checkZone1TemplateDrift(d), NOT_DRIFTED, rev);
    assertNoNotice(d, `v${rev} (ahead of CLI v2.5.0)`);
  }

  const same = driftRepo();
  edit(same, 'AGENTS.md', setRev('2.5'));
  assert.deepEqual(checkZone1TemplateDrift(same).files, ['AGENTS.md']);
  assert.match(cli(['check', same]).stdout, /^PASS  OS Revision: v2\.5 \(current\)$/m);

  const behind = driftRepo();
  edit(behind, 'AGENTS.md', setRev('2.4.3'));
  const r = cli(['check', behind, '--strict']);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^PASS  OS Revision: v2\.4\.3 \(CLI is v2\.5\.0\)$/m);
  assert.equal(r.stdout.match(/update available/g).length, 1, 'a version update and template drift never print twice');
  assert.match(r.stdout, /update available: repo is v2\.4\.3/);

  // Only the first 64 KiB can identify a Project 000 rules file.
  const late = driftRepo();
  edit(late, 'AGENTS.md', () => `# Unrelated\n${FILLER}\n**OS Version:** v2.2\n**OS Revision:** 2.5.0\n`);
  assert.deepEqual(checkZone1TemplateDrift(late), NOT_DRIFTED);
  assertNoNotice(late);
});

test('template drift: symlinks, malformed markers, and invalid targets fail soft without crashing check', () => {
  const outside = path.join(tmp(), 'outside.md');
  fs.writeFileSync(outside, 'outside\n');
  const outsideDir = tmp();
  fs.writeFileSync(path.join(outsideDir, 'pull_request_template.md'), 'outside\n');
  const relink = (rel, to) => (d) => {
    fs.rmSync(path.join(d, rel), { recursive: true });
    fs.symlinkSync(to, path.join(d, rel));
  };
  const breakers = [
    relink('GEMINI.md', outside),
    relink('AGENTS.md', outside),
    relink('.github', outsideDir),
    (d) => {
      fs.rmSync(path.join(d, 'CLAUDE.md'));
      fs.mkdirSync(path.join(d, 'CLAUDE.md'));
    },
    (d) => edit(d, 'GEMINI.md', (t) => `${t}\n<!-- PROJECT-SPECIFIC -->\nnever closed\n`),
    (d) => edit(d, 'GEMINI.md', (t) => `${t}\n<!-- /PROJECT-SPECIFIC -->\n`),
  ];
  breakers.forEach((breakIt, i) => {
    const d = driftRepo();
    edit(d, 'PROFILE.md', (t) => `${t}changed\n`); // real drift elsewhere is still suppressed
    breakIt(d);
    assert.deepEqual(checkZone1TemplateDrift(d), NOT_DRIFTED, `case ${i}`);
    assert.match(assertNoNotice(d).stdout, /^RESULT: /m, `case ${i}`);
  });

  const link = path.join(tmp(), 'link');
  fs.symlinkSync(driftRepo(), link);
  for (const bad of [link, outside, tmp(), path.join(tmp(), 'missing'), repoWith('# Someone else\n'), '', 'a\nb', null, undefined, 7]) {
    assert.deepEqual(checkZone1TemplateDrift(bad), NOT_DRIFTED, String(bad));
  }
});

test('lib/zone1.mjs is a leaf (Node built-ins only) and fails soft on a symlinked project-template/', () => {
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'zone1.mjs'), 'utf8');
  const specifiers = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(specifiers, ['node:fs', 'node:path', 'node:url']);
  assert.doesNotMatch(source, /import\(|from '\./);

  const d = driftRepo();
  edit(d, 'GEMINI.md', (t) => `${t}changed\n`);
  const root = tmp();
  fs.mkdirSync(path.join(root, 'lib'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'zone1.mjs'), path.join(root, 'lib', 'zone1.mjs'));
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(root, 'package.json'));
  const script = `const z = await import(process.argv[1]);
let error = null;
try { z.readTemplates(); } catch (err) { error = err.message; }
console.log(JSON.stringify({ error, drift: z.checkZone1TemplateDrift(process.argv[2]) }));`;
  const probe = () => {
    const r = spawnSync(NODE, ['--input-type=module', '-e', script, path.join(root, 'lib', 'zone1.mjs'), d], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const template = path.join(root, 'project-template');
  fs.symlinkSync(path.join(ROOT, 'project-template'), template);
  assert.deepEqual(probe(), { error: 'template path is a symlink: project-template', drift: NOT_DRIFTED });

  // Same layout with a real template directory detects the drift, so the symlink alone caused the skip.
  fs.unlinkSync(template);
  for (const rel of ZONE1_FILES) {
    fs.mkdirSync(path.dirname(path.join(template, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'project-template', rel), path.join(template, rel));
  }
  const real = probe();
  assert.equal(real.error, null);
  assert.deepEqual(real.drift.files, ['GEMINI.md']);
});
