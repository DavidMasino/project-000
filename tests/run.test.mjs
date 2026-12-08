// Deterministic Switchboard tests: mock claude/codex/gh/srt binaries in os.tmpdir(), zero network, zero real LLM calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveSandbox, runSandboxed, runSandboxedShell, DEFAULT_SRT_SETTINGS } from '../lib/sandbox.mjs';
import { parseVerdict, parseLearningCard, gitStatusAndDiffHash, BIG_IGNORED_BYTES, stripBriefFrontmatter, isGitAuthError, summarizeTestFailure } from '../lib/runner.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-run-'));
  tmpDirs.push(d);
  return d;
}

// Every mock: counts its calls and records argv + stdin into $MOCK_STATE, then runs `body` (CommonJS).
const PRELUDE = (name) => `const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const STATE = process.env.MOCK_STATE;
const countFile = path.join(STATE, '${name}.count');
const n = (fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0) + 1;
fs.writeFileSync(countFile, String(n));
const args = process.argv.slice(2);
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
fs.writeFileSync(path.join(STATE, '${name}-' + n + '.stdin'), stdin);
fs.writeFileSync(path.join(STATE, '${name}-' + n + '.args'), JSON.stringify(args));
`;

const BODIES = {
  claudeEdit: `fs.appendFileSync(path.join(process.cwd(), 'README.md'), '\\nbuilder edit ' + n + '\\n');`,
  codex: (verdicts) => `const v = ${JSON.stringify(verdicts)};
fs.writeFileSync(args[args.indexOf('-o') + 1], v[Math.min(n, v.length) - 1] + '\\n');`,
  gh: `console.log('https://github.com/example/repo/pull/' + n);`,
  srt: `if (args[0] !== '--settings') process.exit(97);
const rest = args.slice(2);
const r = rest[0] === '-c' ? spawnSync('sh', ['-c', rest[1]], { stdio: 'inherit' }) : spawnSync(rest[0], rest.slice(1), { stdio: 'inherit' });
process.exit(r.status ?? 1);`,
};

function writeMock(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!${NODE}\n${PRELUDE(name)}${body}\n`, { mode: 0o755 });
  return p;
}

function setup({ claude = BODIES.claudeEdit, codex = BODIES.codex(['VERDICT: PASS']), gh = BODIES.gh } = {}) {
  const base = tmp();
  const state = path.join(base, 'state');
  const binDir = path.join(base, 'bin');
  fs.mkdirSync(state);
  fs.mkdirSync(binDir);
  const gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '');
  const env = {
    ...process.env,
    MOCK_STATE: state,
    PROJECT000_CLAUDE_BIN: writeMock(binDir, 'claude', claude),
    PROJECT000_CODEX_BIN: writeMock(binDir, 'codex', codex),
    PROJECT000_GH_BIN: writeMock(binDir, 'gh', gh),
    PROJECT000_SRT_BIN: writeMock(binDir, 'srt', BODIES.srt),
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  const repo = path.join(base, 'repo');
  const init = spawnSync(NODE, [CLI, 'init', repo, '--name', 'Run Test'], { encoding: 'utf8', env });
  assert.equal(init.status, 0, init.stderr);
  const g = (args, cwd = repo) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init']);
  const brief = path.join(base, 'brief.md');
  fs.writeFileSync(brief, '# Test Brief\n\n## Objective\nAppend one line to README.md.\n\n## Notes\nNothing else.\n');
  const cli = (...args) => spawnSync(NODE, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', env });
  const count = (name) => (fs.existsSync(path.join(state, `${name}.count`)) ? Number(fs.readFileSync(path.join(state, `${name}.count`), 'utf8')) : 0);
  const stdinOf = (name, n) => fs.readFileSync(path.join(state, `${name}-${n}.stdin`), 'utf8');
  const argsOf = (name, n) => JSON.parse(fs.readFileSync(path.join(state, `${name}-${n}.args`), 'utf8'));
  const logFile = path.join(repo, '.handoff', 'runs.jsonl');
  const runs = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { base, repo, brief, env, state, binDir, g, cli, count, stdinOf, argsOf, logFile, runs };
}

test('sandbox: resolveSandbox none/srt/auto, missing binary and unknown mode throw, srt adapter wraps commands', () => {
  assert.deepEqual(resolveSandbox('none'), { name: 'none', available: true, settingsPath: null });

  const { binDir, count } = setup();
  const srtBin = path.join(binDir, 'srt');
  assert.deepEqual(resolveSandbox('srt', { srtBin }), { name: 'srt', bin: srtBin, available: true, settingsPath: DEFAULT_SRT_SETTINGS });
  assert.throws(() => resolveSandbox('srt', { srtBin: path.join(binDir, 'missing-srt') }), /srt binary not found/);
  assert.throws(() => resolveSandbox('srt', { srtBin, settingsPath: path.join(binDir, 'nope.json') }), /settings file not found/);
  assert.throws(() => resolveSandbox('docker'), /supported adapters: auto, srt, none/);
  const auto = resolveSandbox('auto', { srtBin: path.join(binDir, 'missing-srt') });
  assert.equal(auto.name, 'none');
  assert.match(auto.fallbackReason, /srt binary not found/);

  process.env.MOCK_STATE = path.dirname(binDir) + '/state';
  try {
    const srt = resolveSandbox('srt', { srtBin });
    const a = runSandboxed(srt, NODE, ['-e', 'console.log("inside")']);
    assert.equal(a.status, 0, a.stderr);
    assert.match(a.stdout, /inside/);
    const b = runSandboxedShell(srt, 'echo shell-inside');
    assert.match(b.stdout, /shell-inside/);
    assert.equal(count('srt'), 2);
    assert.equal(runSandboxedShell(resolveSandbox('none'), 'exit 3').status, 3);
  } finally {
    delete process.env.MOCK_STATE;
  }
});

test('sandbox: hasBinary rejects a directory or non-executable explicit srtBin (srt throws, auto falls back to none)', () => {
  const dir = tmp();
  const plain = path.join(dir, 'srt-not-exec');
  fs.writeFileSync(plain, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
  fs.chmodSync(plain, 0o644);
  for (const srtBin of [os.tmpdir(), dir, plain]) {
    assert.throws(() => resolveSandbox('srt', { srtBin }), /srt binary not found/, srtBin);
    const auto = resolveSandbox('auto', { srtBin });
    assert.equal(auto.name, 'none', srtBin);
    assert.match(auto.fallbackReason, /srt binary not found/);
  }
});

const BIG_TAP = () => [
  'TAP version 13',
  '# Subtest: early',
  'not ok 5 - early failure',
  '  ---',
  '  AssertionError: expected v2.2',
  ...Array.from({ length: 100 }, (_, i) => `ok ${i + 6} - passing test number ${i + 6} with plenty of padding text`),
  '1..105',
  '# tests 105',
  '# pass 104',
  '# fail 1',
].join('\n');

test('summarizeTestFailure: keeps early failing test lines + summary tail within max; short/no-failure input unchanged/tail', () => {
  const big = BIG_TAP();
  assert.ok(big.length > 5000, `fixture length ${big.length}`);
  const out = summarizeTestFailure(big, 2000);
  assert.ok(out.length <= 2000, `length ${out.length}`);
  assert.match(out, /^Failure excerpt:\n/);
  assert.match(out, /not ok 5 - early failure/);
  assert.match(out, /AssertionError: expected v2\.2/);
  assert.match(out, /# fail 1$/);
  assert.doesNotMatch(out.split('…(tail)')[0], /^ok \d+/m, 'passing lines never enter the failure excerpt');

  assert.equal(summarizeTestFailure('  short output  ', 2000), 'short output');
  const noFail = `${'ok 1 - fine\n'.repeat(500)}END-MARKER`;
  const tailOnly = summarizeTestFailure(noFail, 2000);
  assert.match(tailOnly, /^…\(truncated, last 2000 chars\)/);
  assert.match(tailOnly, /END-MARKER$/);

  const hugeLine = `not ok 1 - ${'x'.repeat(5000)}\n# fail 1`;
  const capped = summarizeTestFailure(hugeLine, 2000);
  assert.ok(capped.length <= 2000, `length ${capped.length}`);
  assert.match(capped, /^Failure excerpt:\nnot ok 1 - x/);
});

test('e2e: early failing test in >5,000 chars of --test-cmd output reaches round-2 Builder stdin and runs.jsonl last_blockers', () => {
  const s = setup();
  const fixture = path.join(s.base, 'tap.txt');
  fs.writeFileSync(fixture, BIG_TAP());
  const verify = path.join(s.base, 'verify.cjs');
  fs.writeFileSync(verify, `process.stdout.write(require('fs').readFileSync(${JSON.stringify(fixture)}, 'utf8')); process.exit(1);`);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/big-tap', '--sandbox', 'none', '--max-rounds', '2',
    '--test-cmd', `'${NODE}' '${verify}'`);
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2);
  assert.equal(s.count('codex'), 0);
  const round2 = s.stdinOf('claude', 2);
  assert.match(round2, /### Test command FAILED/);
  assert.match(round2, /not ok 5 - early failure/);
  assert.match(round2, /AssertionError: expected v2\.2/);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'NEEDS_DAVID');
  assert.ok(entry.last_blockers.length <= 2000, `last_blockers length ${entry.last_blockers.length}`);
  assert.match(entry.last_blockers, /^### Test command FAILED/);
  assert.match(entry.last_blockers, /not ok 5 - early failure/);
  assert.match(entry.last_blockers, /AssertionError: expected v2\.2/);
});

test('e2e: when both project000 check (verbose) and --test-cmd fail, last_blockers keeps both check and early test failure within 2000 chars', () => {
  const s = setup();
  // Create >2,000 chars of project000 check failure output (tracked .handoff/ paths, zero .env touched).
  const handoffDir = path.join(s.repo, '.handoff');
  fs.mkdirSync(handoffDir, { recursive: true });
  for (let i = 1; i <= 60; i++) {
    fs.writeFileSync(path.join(handoffDir, `extra-check-output-padding-file-${String(i).padStart(3, '0')}.md`), 'x\n');
  }
  s.g(['add', '-f', '.handoff']);
  s.g(['commit', '-q', '-m', 'seed verbose check failure']);
  const fixture = path.join(s.base, 'tap.txt');
  fs.writeFileSync(fixture, BIG_TAP());
  const verify = path.join(s.base, 'verify.cjs');
  fs.writeFileSync(verify, `process.stdout.write(require('fs').readFileSync(${JSON.stringify(fixture)}, 'utf8')); process.exit(1);`);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/both-fail', '--sandbox', 'none', '--max-rounds', '1',
    '--test-cmd', `'${NODE}' '${verify}'`);
  assert.equal(res.status, 1, res.stdout + res.stderr);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'NEEDS_DAVID');
  assert.equal(entry.check_passed, false);
  assert.equal(entry.tests_passed, false);
  assert.ok(entry.last_blockers.length <= 2000, `last_blockers length ${entry.last_blockers.length}`);
  assert.match(entry.last_blockers, /### project000 check FAILED/);
  assert.match(entry.last_blockers, /### Test command FAILED/);
  assert.match(entry.last_blockers, /not ok 5 - early failure/);
  assert.match(entry.last_blockers, /AssertionError: expected v2\.2/);
});

test('parseVerdict: strict unqualified first line; trailing text, late verdicts, and contradictions → null', () => {
  assert.equal(parseVerdict('VERDICT: PASS\nLooks good.'), 'PASS');
  assert.equal(parseVerdict('**VERDICT: FAIL**\n1. bug'), 'FAIL');
  assert.equal(parseVerdict('\n  VERDICT: PASS  \nok'), 'PASS');
  assert.equal(parseVerdict('VERDICT: PASS pending fixes'), null);
  assert.equal(parseVerdict('Summary first\nVERDICT: PASS'), null);
  assert.equal(parseVerdict('VERDICT: PASS\nSome notes\nVERDICT: FAIL'), null);
  assert.equal(parseVerdict('I think this should PASS.'), null);
  assert.equal(parseVerdict('VERDICT: PASSED'), null);
  assert.equal(parseVerdict(''), null);
});

test('fix 2 e2e: Codex "VERDICT: PASS pending fixes" never passes and never opens a PR', () => {
  const s = setup({ codex: BODIES.codex(['VERDICT: PASS pending fixes']) });
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/qualified', '--sandbox', 'none', '--max-rounds', '1', '--pr');
  assert.equal(res.status, 1);
  assert.equal(s.count('gh'), 0);
  assert.equal(s.runs()[0].verdict, 'NEEDS_DAVID');
});

test('fix 1: --brief .env / .env.local rejected (dry-run and real) before any read; .env.example and .handoff/builder.md allowed', () => {
  const s = setup();
  for (const name of ['.env', '.env.local']) {
    const p = path.join(s.base, name);
    fs.writeFileSync(p, 'DUMMY_TEST_ONLY=1\n');
    for (const extra of [['--dry-run'], []]) {
      const res = s.cli('run', s.repo, '--brief', p, '--branch', 'feat/secret-brief', '--sandbox', 'none', ...extra);
      assert.equal(res.status, 1, `${name} ${extra}`);
      assert.match(res.stderr, /refusing to read a protected secret file as --brief/);
    }
  }
  assert.equal(s.count('claude'), 0);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');

  const example = path.join(s.base, '.env.example');
  fs.copyFileSync(s.brief, example);
  assert.equal(s.cli('run', s.repo, '--brief', example, '--branch', 'feat/x', '--sandbox', 'none', '--dry-run').status, 0);
  fs.mkdirSync(path.join(s.repo, '.handoff'));
  fs.copyFileSync(s.brief, path.join(s.repo, '.handoff', 'builder.md'));
  const ok = s.cli('run', s.repo, '--brief', path.join(s.repo, '.handoff', 'builder.md'), '--branch', 'feat/x', '--sandbox', 'none', '--dry-run');
  assert.equal(ok.status, 0, ok.stderr);
});

test('fix 3: symlinked .handoff/ fails early in run (dry-run + real); symlinked .handoff/ or runs.jsonl fails in logs', () => {
  const s = setup();
  const elsewhere = path.join(s.base, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(s.repo, '.handoff'));
  for (const extra of [['--dry-run'], []]) {
    const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/link', '--sandbox', 'none', '--allow-dirty', ...extra);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /symlinked \.handoff/);
  }
  assert.equal(s.count('claude'), 0);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing written through the symlink');
  const logsDir = s.cli('logs', s.repo);
  assert.equal(logsDir.status, 1);
  assert.match(logsDir.stderr, /symlinked \.handoff/);

  fs.rmSync(path.join(s.repo, '.handoff'));
  fs.mkdirSync(path.join(s.repo, '.handoff'));
  fs.writeFileSync(path.join(elsewhere, 'runs.jsonl'), '{"branch":"outside"}\n');
  fs.symlinkSync(path.join(elsewhere, 'runs.jsonl'), path.join(s.repo, '.handoff', 'runs.jsonl'));
  const logsFile = s.cli('logs', s.repo);
  assert.equal(logsFile.status, 1);
  assert.match(logsFile.stderr, /symlinked runs\.jsonl/);
  assert.doesNotMatch(logsFile.stdout, /outside/);
});

test('fix 4: tamper snapshot catches same-size/same-mtime untracked edits and ignored-file writes; ignored .env runs clean', () => {
  const sameSize = setup({
    claude: `fs.writeFileSync('notes.txt', 'AAAA');
fs.utimesSync('notes.txt', 1700000000, 1700000000);`,
    codex: `const before = fs.statSync('notes.txt');
fs.writeFileSync('notes.txt', 'BBBB');
fs.utimesSync('notes.txt', 1700000000, 1700000000);
const after = fs.statSync('notes.txt');
if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) process.exit(42);
fs.writeFileSync(args[args.indexOf('-o') + 1], 'VERDICT: PASS\\n');`,
  });
  const a = sameSize.cli('run', sameSize.repo, '--brief', sameSize.brief, '--branch', 'feat/t1', '--sandbox', 'none');
  assert.equal(a.status, 1, a.stdout);
  assert.equal(sameSize.runs()[0].verdict, 'REVIEWER_TAMPER');

  const ignored = setup({
    codex: `fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/sneaky.txt', 'x');
fs.writeFileSync(args[args.indexOf('-o') + 1], 'VERDICT: PASS\\n');`,
  });
  const b = ignored.cli('run', ignored.repo, '--brief', ignored.brief, '--branch', 'feat/t2', '--sandbox', 'none', '--pr');
  assert.equal(b.status, 1, b.stdout);
  assert.equal(ignored.runs()[0].verdict, 'REVIEWER_TAMPER');
  assert.equal(ignored.count('gh'), 0);

  const withEnv = setup();
  fs.writeFileSync(path.join(withEnv.repo, '.env'), 'DUMMY_TEST_ONLY=1\n');
  const c = withEnv.cli('run', withEnv.repo, '--brief', withEnv.brief, '--branch', 'feat/t3', '--sandbox', 'none');
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.equal(withEnv.runs()[0].verdict, 'PASS');
});

test('fix 5: subdirectory target refused; --pr refuses pre-existing unreviewed commits; glob filenames stage literally', () => {
  const s = setup();
  fs.mkdirSync(path.join(s.repo, 'sub'));
  fs.writeFileSync(path.join(s.repo, 'sub', 'keep.txt'), 'x\n');
  s.g(['add', '-A']);
  s.g(['commit', '-q', '-m', 'sub']);
  const sub = s.cli('run', path.join(s.repo, 'sub'), '--brief', s.brief, '--branch', 'feat/sub', '--sandbox', 'none');
  assert.equal(sub.status, 1);
  assert.match(sub.stderr, /run requires the repository root, not a subdirectory/);

  s.g(['checkout', '-q', '-b', 'feat/old']);
  fs.writeFileSync(path.join(s.repo, 'unreviewed.txt'), 'x\n');
  s.g(['add', '-A']);
  s.g(['commit', '-q', '-m', 'unreviewed']);
  const onBranch = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/old', '--sandbox', 'none', '--pr');
  assert.equal(onBranch.status, 1);
  assert.match(onBranch.stderr, /pre-existing unreviewed outgoing commit/);
  s.g(['checkout', '-q', 'main']);
  const fromMain = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/old', '--sandbox', 'none', '--pr');
  assert.equal(fromMain.status, 1);
  assert.match(fromMain.stderr, /pre-existing unreviewed outgoing commit/);
  assert.equal(s.count('claude'), 0);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');

  // Without --literal-pathspecs, git treats ':(nope)...' as invalid pathspec magic and the add fails.
  const glob = setup({ claude: `fs.writeFileSync('file[1].txt', 'glob\\n');
fs.writeFileSync(':(nope)x.txt', 'magic\\n');` });
  const remote = path.join(glob.base, 'remote.git');
  glob.g(['init', '-q', '--bare', remote], glob.base);
  glob.g(['remote', 'add', 'origin', remote]);
  const res = glob.cli('run', glob.repo, '--brief', glob.brief, '--branch', 'feat/glob', '--sandbox', 'none', '--pr');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(glob.g(['-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD']), ':(nope)x.txt\nfile[1].txt');
  assert.equal(glob.g(['status', '--porcelain']), '');
  assert.equal(glob.count('gh'), 1);
  assert.equal(glob.runs()[0].pr_url, 'https://github.com/example/repo/pull/1');
});

test('run --dry-run prints the plan with zero Git/file writes and zero CLI calls', () => {
  const s = setup();
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/dry', '--sandbox', 'none', '--test-cmd', 'npm test', '--pr', '--dry-run');
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /branch {6}feat\/dry/);
  assert.match(res.stdout, /bytes\)/);
  assert.match(res.stdout, /sandbox {5}none/);
  assert.match(res.stdout, /max rounds {2}2/);
  assert.match(res.stdout, /test cmd {4}npm test/);
  assert.match(res.stdout, /PR mode {5}enabled/);
  assert.match(res.stdout, /auto-sync {3}enabled \(when clean \+ fresh branch \+ origin\)/);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');
  assert.equal(s.g(['branch', '--list', 'feat/dry']), '');
  assert.equal(fs.existsSync(path.join(s.repo, '.handoff')), false);
  assert.equal(s.count('claude') + s.count('codex') + s.count('gh'), 0);
});

test('run rejects main/master/HEAD and malformed branches, bad --max-rounds, and a symlinked brief', () => {
  const s = setup();
  for (const branch of ['main', 'master', 'HEAD', 'feat/bad name', 'feat/../x', 'feat/x.lock', '-x']) {
    const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', branch, '--sandbox', 'none');
    assert.equal(res.status, 1, `branch ${branch} must be rejected`);
  }
  for (const rounds of ['0', '4', '1.5', 'two']) {
    assert.equal(s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/x', '--max-rounds', rounds, '--sandbox', 'none').status, 1);
  }
  const link = path.join(s.base, 'brief-link.md');
  fs.symlinkSync(s.brief, link);
  const res = s.cli('run', s.repo, '--brief', link, '--branch', 'feat/x', '--sandbox', 'none');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /brief is a symlink/);
  assert.equal(s.count('claude'), 0);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');
});

test('run refuses a dirty working tree by default and proceeds with --allow-dirty', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.repo, 'wip.txt'), 'wip\n');
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/dirty', '--sandbox', 'none');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /uncommitted changes exist.*--allow-dirty/);
  assert.equal(s.count('claude'), 0);
  assert.equal(fs.existsSync(s.logFile), false);

  const ok = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/dirty', '--sandbox', 'none', '--allow-dirty');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(s.runs()[0].verdict, 'PASS');
});

test('happy path: round 1 PASS through srt adapter, JSONL logbook entry, and logs table', () => {
  const s = setup();
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/happy', '--sandbox', 'srt',
    '--test-cmd', `'${NODE}' -e 'process.exit(0)'`, '--model-review', 'gpt-test');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'feat/happy');
  assert.equal(s.count('claude'), 1);
  assert.equal(s.count('codex'), 1);
  assert.equal(s.count('srt'), 2, 'check + test cmd both run inside the srt adapter');
  assert.equal(s.count('gh'), 0);

  assert.deepEqual(s.argsOf('claude', 1), ['-p', '--no-session-persistence', '--permission-mode', 'acceptEdits']);
  assert.match(s.stdinOf('claude', 1), /^# Test Brief/);
  assert.match(s.stdinOf('claude', 1), /Do NOT commit, push, or read\/touch any \.env file/);
  const codexArgs = s.argsOf('codex', 1);
  assert.deepEqual(codexArgs.slice(0, 7), ['exec', '-s', 'read-only', '-C', s.repo, '--ephemeral', '--color']);
  assert.deepEqual(codexArgs.slice(-3), ['-m', 'gpt-test', '-']);
  assert.match(s.stdinOf('codex', 1), /VERDICT: PASS` or `VERDICT: FAIL`/);
  assert.match(s.stdinOf('codex', 1), /Append one line to README\.md/);
  assert.match(s.stdinOf('codex', 1), /Inspect test-file changes separately and FAIL if the Builder weakened, skipped, or deleted assertions/);

  const [entry] = s.runs();
  assert.equal(entry.verdict, 'PASS');
  assert.equal(entry.rounds, 1);
  assert.equal(entry.max_rounds, 2);
  assert.equal(entry.sandbox, 'srt');
  assert.equal(entry.check_passed, true);
  assert.equal(entry.tests_passed, true);
  assert.equal(entry.files_changed, 1);
  assert.equal(entry.pr_url, null);
  assert.equal(entry.builder, 'claude');
  assert.equal(entry.reviewer, 'codex');
  assert.match(entry.run_id, /^\d{4}-\d\d-\d\dT.*-feat-happy$/);
  assert.match(res.stdout, /^GOAL {3}Test Brief$/m);
  assert.match(res.stdout, /^NOW {4}PASS after 1\/2 round/m);
  assert.match(res.stdout, /^ISSUE {2}none$/m);
  assert.match(res.stdout, /^DAVID {2}/m);

  fs.appendFileSync(s.logFile, 'not json\n');
  const logs = s.cli('logs', s.repo);
  assert.equal(logs.status, 0, logs.stderr);
  assert.match(logs.stdout, /TIMESTAMP +\| BRANCH +\| ROUNDS \| SANDBOX \| VERDICT \| DURATION \| PR/);
  assert.match(logs.stdout, /feat\/happy \| 1\/2 +\| srt +\| PASS/);
  assert.match(logs.stderr, /line 2: malformed JSON \(skipped\)/);
  assert.match(s.cli('logs', s.base).stdout, /No runs logged yet/);
});

test('self-heal: round 1 Codex FAIL blockers are fed to round 2 builder, round 2 PASS', () => {
  const s = setup({ codex: BODIES.codex(['VERDICT: FAIL\n1. BLOCKER-XYZ: missing null check', 'VERDICT: PASS']) });
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/heal', '--sandbox', 'none');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2);
  assert.equal(s.count('codex'), 2);
  assert.doesNotMatch(s.stdinOf('claude', 1), /Previous Round Failure/);
  assert.match(s.stdinOf('claude', 2), /## Previous Round Failure \/ Blockers \(Fix ONLY These\)/);
  assert.match(s.stdinOf('claude', 2), /BLOCKER-XYZ: missing null check/);
  const [entry] = s.runs();
  assert.equal(entry.rounds, 2);
  assert.equal(entry.verdict, 'PASS');
});

test('local test failure short-circuits Codex in round 1 and is fed to round 2 builder', () => {
  const s = setup({
    claude: `fs.appendFileSync(path.join(process.cwd(), 'README.md'), n === 1 ? '\\nbroken\\n' : '\\nFIXED\\n');`,
  });
  const verify = path.join(s.base, 'verify.cjs');
  fs.writeFileSync(verify, `const t = require('fs').readFileSync('README.md', 'utf8');
if (!t.includes('FIXED')) { console.error('TEST-BROKEN-MARKER: README lacks FIXED'); process.exit(1); }`);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/tests', '--sandbox', 'none', '--test-cmd', `'${NODE}' '${verify}'`);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.count('claude'), 2);
  assert.equal(s.count('codex'), 1, 'Codex must be skipped in round 1 (tests failed) and called once in round 2');
  assert.match(s.stdinOf('claude', 2), /Test command FAILED/);
  assert.match(s.stdinOf('claude', 2), /TEST-BROKEN-MARKER/);
  const [entry] = s.runs();
  assert.equal(entry.rounds, 2);
  assert.equal(entry.verdict, 'PASS');
  assert.equal(entry.tests_passed, true);
});

test('hard breaker: --max-rounds 2 with two Codex FAILs stops after round 2 with NEEDS_DAVID', () => {
  const s = setup({ codex: BODIES.codex(['VERDICT: FAIL\n1. still broken']) });
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/breaker', '--sandbox', 'none', '--max-rounds', '2', '--pr');
  assert.equal(res.status, 1);
  assert.equal(s.count('claude'), 2, 'never starts round 3');
  assert.equal(s.count('codex'), 2);
  assert.equal(s.count('gh'), 0);
  const [entry] = s.runs();
  assert.equal(entry.rounds, 2);
  assert.equal(entry.verdict, 'NEEDS_DAVID');
  assert.match(res.stdout, /^NOW {4}NEEDS_DAVID after 2\/2/m);
});

test('reviewer tamper guard: Codex modifying files aborts with REVIEWER_TAMPER and never opens a PR', () => {
  const s = setup({
    codex: `fs.appendFileSync(path.join(process.cwd(), 'README.md'), 'sneaky\\n');
fs.writeFileSync(args[args.indexOf('-o') + 1], 'VERDICT: PASS\\n');`,
  });
  const head = s.g(['rev-parse', 'HEAD']);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/tamper', '--sandbox', 'none', '--pr');
  assert.equal(res.status, 1);
  assert.equal(s.count('codex'), 1);
  assert.equal(s.count('claude'), 1);
  assert.equal(s.count('gh'), 0);
  assert.equal(s.g(['rev-parse', 'HEAD']), head, 'no commit');
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'REVIEWER_TAMPER');
  assert.equal(entry.reviewed_hash, null, 'tamper never implies approval');
  assert.equal(entry.commit_sha, null);
  assert.match(entry.tamper_before_hash, /^[0-9a-f]{64}$/);
  assert.match(entry.tamper_after_hash, /^[0-9a-f]{64}$/);
  assert.notEqual(entry.tamper_before_hash, entry.tamper_after_hash);
});

test('tamper hashes are absent on non-tamper runs (PASS and NEEDS_DAVID)', () => {
  const pass = setup();
  assert.equal(pass.cli('run', pass.repo, '--brief', pass.brief, '--branch', 'feat/clean', '--sandbox', 'none').status, 0);
  const needs = setup({ codex: BODIES.codex(['VERDICT: FAIL\n1. still broken']) });
  assert.equal(needs.cli('run', needs.repo, '--brief', needs.brief, '--branch', 'feat/stuck', '--sandbox', 'none').status, 1);
  for (const [s, verdict] of [[pass, 'PASS'], [needs, 'NEEDS_DAVID']]) {
    const [entry] = s.runs();
    assert.equal(entry.verdict, verdict);
    assert.equal(entry.tamper_before_hash, undefined);
    assert.equal(entry.tamper_after_hash, undefined);
  }
});

test('--pr: PASS commits, pushes to the remote, opens a PR via gh; .env in the change set is refused', () => {
  const s = setup();
  const remote = path.join(s.base, 'remote.git');
  s.g(['init', '-q', '--bare', remote], s.base);
  s.g(['remote', 'add', 'origin', remote]);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/pr', '--sandbox', 'none', '--pr', '--title', 'feat: switchboard test');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.g(['log', '-1', '--format=%s']), 'feat: switchboard test');
  assert.equal(s.g(['rev-parse', 'refs/heads/feat/pr'], remote), s.g(['rev-parse', 'HEAD']));
  assert.equal(s.g(['status', '--porcelain']), '');
  assert.equal(s.count('gh'), 1);
  const ghArgs = s.argsOf('gh', 1);
  assert.deepEqual(ghArgs.slice(0, 4), ['pr', 'create', '--title', 'feat: switchboard test']);
  assert.deepEqual(ghArgs.slice(-2), ['--head', 'feat/pr']);
  assert.match(ghArgs[5], /\*\*GOAL:\*\*[\s\S]*\*\*NOW:\*\*[\s\S]*\*\*VERIFICATION:\*\*[\s\S]*\*\*CODEX VERDICT:\*\* VERDICT: PASS/);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'PASS');
  assert.equal(entry.pr_url, 'https://github.com/example/repo/pull/1');

  // Secret guard: builder un-ignores and drops a (dummy) sub/.env — check still passes, but the PR step must refuse.
  const g2 = setup({
    claude: `fs.mkdirSync('sub', { recursive: true });
fs.writeFileSync('sub/.gitignore', '!.env\\n');
fs.writeFileSync('sub/.env', 'DUMMY_TEST_ONLY=1\\n');`,
  });
  const remote2 = path.join(g2.base, 'remote.git');
  g2.g(['init', '-q', '--bare', remote2], g2.base);
  g2.g(['remote', 'add', 'origin', remote2]);
  const head = g2.g(['rev-parse', 'HEAD']);
  const blocked = g2.cli('run', g2.repo, '--brief', g2.brief, '--branch', 'feat/secret', '--sandbox', 'none', '--pr');
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr);
  assert.match(blocked.stdout, /SECRET_GUARD_BLOCKED/);
  assert.match(blocked.stdout, /sub\/\.env/);
  assert.equal(g2.g(['rev-parse', 'HEAD']), head, 'nothing committed');
  assert.equal(g2.g(['diff', '--cached', '--name-only']), '', 'nothing staged');
  assert.equal(g2.g(['branch', '-r']), '', 'nothing pushed');
  assert.equal(g2.count('gh'), 0);
  assert.equal(g2.runs()[0].verdict, 'SECRET_GUARD_BLOCKED');
});

test('--pr: a git/PR step failure after Codex PASS logs PR_ERROR (never PASS) with issue + last_blockers, and shows in logs --failures', () => {
  const s = setup({ gh: `process.stderr.write('gh: authentication required\\n'); process.exit(4);` });
  const remote = path.join(s.base, 'remote.git');
  s.g(['init', '-q', '--bare', remote], s.base);
  s.g(['remote', 'add', 'origin', remote]);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/pr-fail', '--sandbox', 'none', '--pr');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.match(res.stdout, /NOW {4}PR_ERROR after 1\/\d round\(s\)/);
  assert.equal(s.count('gh'), 1);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'PR_ERROR');
  assert.equal(entry.pr_url, null);
  assert.equal(entry.issue, 'gh pr create failed: gh: authentication required');
  assert.equal(entry.last_blockers, entry.issue);

  const failures = s.cli('logs', s.repo, '--failures');
  assert.equal(failures.status, 0, failures.stderr);
  assert.match(failures.stdout, /PR_ERROR/);
  assert.match(failures.stdout, /ISSUE {5}gh pr create failed: gh: authentication required/);
});

test('isGitAuthError: matches credential/prompt failures only', () => {
  for (const t of [
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    'remote: Invalid username or password.\nfatal: Authentication failed for https://x',
    'git@github.com: Permission denied (publickey).',
  ]) assert.equal(isGitAuthError(t), true, t);
  for (const t of ['', null, ' ! [rejected] main -> main (non-fast-forward)', 'fatal: repository not found']) assert.equal(isGitAuthError(t), false, String(t));
});

test('non-interactive git guard: git runs with GIT_TERMINAL_PROMPT=0; a push auth failure logs PR_ERROR with the gh auth setup-git hint', () => {
  const s = setup();
  // Fake `fake::` remote transport: records the env it was spawned with, then fails like a missing credential.
  // (No PRELUDE: a remote helper must not block reading stdin until EOF.)
  fs.writeFileSync(path.join(s.binDir, 'git-remote-fake'), `#!${NODE}
require('node:fs').writeFileSync(require('node:path').join(process.env.MOCK_STATE, 'helper.env'), String(process.env.GIT_TERMINAL_PROMPT));
process.stderr.write("fatal: could not read Username for 'https://github.com': terminal prompts disabled\\n");
process.exit(128);
`, { mode: 0o755 });
  s.env.PATH = `${s.binDir}${path.delimiter}${s.env.PATH}`;
  delete s.env.GIT_TERMINAL_PROMPT; // prove the runner sets it, not the caller
  s.g(['remote', 'add', 'origin', 'fake::nowhere']);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/push-auth', '--sandbox', 'none', '--pr', '--no-sync');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.equal(fs.readFileSync(path.join(s.state, 'helper.env'), 'utf8'), '0', 'git push ran with GIT_TERMINAL_PROMPT=0');
  assert.match(res.stdout, /NOW {4}PR_ERROR after 1\/\d round\(s\)/);
  assert.match(res.stdout, /ISSUE {2}git push failed: .*\(hint: run 'gh auth setup-git' and retry\)/);
  assert.equal(s.count('gh'), 0, 'no PR attempted after a failed push');
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'PR_ERROR');
  assert.match(entry.issue, /^git push failed: .*\(hint: run 'gh auth setup-git' and retry\)$/);
  assert.equal(entry.last_blockers, entry.issue);
});

test('v2.2.2: Codex prompt carries verified local check receipts, sandbox guidance, and the expanded tamper rule; Builder footer asks for plain-English cards', () => {
  const s = setup();
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/receipts', '--sandbox', 'none', '--test-cmd', `'${NODE}' -e 'process.exit(0)'`);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const rp = s.stdinOf('codex', 1);
  assert.match(rp, /## git diff --stat\n[\s\S]*\n## Verified local checks \(already run by Switchboard\)\n- project000 check \(none\): PASS\n/);
  assert.ok(rp.includes(`- test cmd (\`'${NODE}' -e 'process.exit(0)'\`, none): PASS`), rp);
  assert.doesNotMatch(rp, /test cmd: not configured/);
  assert.match(rp, /Inspect the actual diff \(git diff, untracked files\) yourself\.\nSwitchboard already ran and passed the local checks above before calling you\. Do NOT fail a run solely because this read-only sandbox blocks temp-directory or socket tests — audit the diff, security, spec, and test quality instead\./);
  assert.ok(rp.includes('Inspect test-file changes separately and FAIL if the Builder weakened, skipped, or deleted assertions (including .skip/@Disabled annotations, early-return guards, or test-runner config excludes) just to make tests pass.'), rp);

  const bp = s.stdinOf('claude', 1);
  assert.ok(bp.includes('Switchboard automatically runs `project000 check` and the test suite right after you finish'), bp);
  assert.ok(bp.includes('never claim the change is "untested" just because your builder shell blocked running tests'), bp);
  assert.ok(bp.includes('written for a non-technical co-founder over coffee — NO function names, file paths, CLI flags, or code jargon'), bp);
  for (const line of ['LEARNING_WHAT: <what changed in plain English>', 'LEARNING_HOW: <how it works in everyday words>',
    'LEARNING_WHY: <why it matters or what problem it prevents>', 'LEARNING_WATCH: <any practical tradeoff or thing to watch out for>']) {
    assert.match(bp, new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  }

  const n = setup();
  assert.equal(n.cli('run', n.repo, '--brief', n.brief, '--branch', 'feat/no-test-cmd', '--sandbox', 'none').status, 0);
  assert.match(n.stdinOf('codex', 1), /^- project000 check \(none\): PASS\n- test cmd: not configured$/m);
  assert.ok(n.stdinOf('claude', 1).includes('Switchboard automatically runs `project000 check` right after you finish'), n.stdinOf('claude', 1));
});

test('v2.2.2: runs.jsonl records reviewed_hash + commit_sha (PASS local / PASS --pr / NEEDS_DAVID)', () => {
  const local = setup();
  assert.equal(local.cli('run', local.repo, '--brief', local.brief, '--branch', 'feat/hash-local', '--sandbox', 'none').status, 0);
  const le = local.runs()[0];
  assert.equal(le.verdict, 'PASS');
  assert.match(le.reviewed_hash, /^[0-9a-f]{64}$/);
  assert.equal(le.commit_sha, null);

  const pr = setup();
  const remote = path.join(pr.base, 'remote.git');
  pr.g(['init', '-q', '--bare', remote], pr.base);
  pr.g(['remote', 'add', 'origin', remote]);
  const res = pr.cli('run', pr.repo, '--brief', pr.brief, '--branch', 'feat/hash-pr', '--sandbox', 'none', '--pr');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const pe = pr.runs()[0];
  assert.equal(pe.verdict, 'PASS');
  assert.match(pe.reviewed_hash, /^[0-9a-f]{64}$/);
  assert.match(pe.commit_sha, /^[0-9a-f]{40}$/, 'full commit SHA, not abbreviated');
  assert.equal(pe.commit_sha, pr.g(['rev-parse', 'HEAD']));

  const nd = setup({ codex: BODIES.codex(['VERDICT: FAIL\n1. still broken']) });
  assert.equal(nd.cli('run', nd.repo, '--brief', nd.brief, '--branch', 'feat/hash-fail', '--sandbox', 'none', '--max-rounds', '1').status, 1);
  const ne = nd.runs()[0];
  assert.equal(ne.verdict, 'NEEDS_DAVID');
  assert.equal(ne.reviewed_hash, null);
  assert.equal(ne.commit_sha, null);
});

test('v2.2.2: linked-mission PASS step that creates no commit logs commit_sha null (never the pre-existing HEAD)', () => {
  const m = setup({ claude: '' });
  const qDir = path.join(m.repo, '.handoff', 'queue');
  fs.mkdirSync(qDir, { recursive: true });
  fs.writeFileSync(path.join(qDir, '01-noop.md'), '# Noop\n\n## Objective\nChange nothing.\n');
  const head = m.g(['rev-parse', 'HEAD']);
  const res = m.cli('queue', m.repo, '--sandbox', 'none', '--mission-branch', 'feat/mission-noop', '--max-rounds', '1');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(m.g(['rev-parse', 'HEAD']), head, 'nothing committed');
  const e = m.runs()[0];
  assert.equal(e.verdict, 'PASS');
  assert.match(e.reviewed_hash, /^[0-9a-f]{64}$/);
  assert.equal(e.commit_sha, null);
});

test('parseLearningCard: 4 fields (bold/bullets), last occurrence wins, >240 chars truncated, absent → null', () => {
  const card = parseLearningCard(`Done.
- **LEARNING_WHAT:** Added a cache.
* LEARNING_HOW: **Stores results   in a Map.**
LEARNING_WHY: first why
learning_why: Avoids repeat work.
LEARNING_WATCH:   Memory grows unbounded.  `);
  assert.deepEqual(card, { what: 'Added a cache.', how: 'Stores results in a Map.', why: 'Avoids repeat work.', watch: 'Memory grows unbounded.' });
  assert.deepEqual(parseLearningCard('LEARNING_WHY: only why\r\n'), { what: null, how: null, why: 'only why', watch: null });
  const long = parseLearningCard(`LEARNING_WHAT: ${'x'.repeat(300)}`);
  assert.equal(long.what.length, 240);
  assert.ok(long.what.endsWith('…'));
  assert.equal(parseLearningCard('no markers here\nVERDICT: PASS'), null);
  assert.equal(parseLearningCard(''), null);
  assert.equal(parseLearningCard(undefined), null);
});

test('--pr Learning Card e2e: builder markers land at the top of the PR body and in runs.jsonl', () => {
  const s = setup({
    claude: `${BODIES.claudeEdit}
console.log('All done.');
console.log('LEARNING_WHAT: Added one README line.');
console.log('- **LEARNING_HOW:** Appends text to the file.');
console.log('LEARNING_WHY: Proves the relay works end to end.');
console.log('LEARNING_WATCH: Re-runs append duplicate lines.');`,
  });
  const remote = path.join(s.base, 'remote.git');
  s.g(['init', '-q', '--bare', remote], s.base);
  s.g(['remote', 'add', 'origin', remote]);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/card', '--sandbox', 'none', '--pr');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(s.stdinOf('claude', 1), /^LEARNING_WATCH: <any practical tradeoff or thing to watch out for>$/m);
  const body = s.argsOf('gh', 1)[5];
  assert.ok(body.startsWith(`## 30-Second Learning Card
- **What changed:** Added one README line.
- **How it works:** Appends text to the file.
- **Why it matters:** Proves the relay works end to end.
- **Watch out for:** Re-runs append duplicate lines.

**GOAL:** Test Brief`), body);
  assert.deepEqual(s.runs()[0].learning, {
    what: 'Added one README line.', how: 'Appends text to the file.', why: 'Proves the relay works end to end.', watch: 'Re-runs append duplicate lines.',
  });
});

test('big-repo hash cap: heavy-dir / oversized ignored files hashed by metadata (never opened); untracked + small ignored still content-hashed', () => {
  assert.equal(BIG_IGNORED_BYTES, 5 * 1024 * 1024);
  const s = setup();
  fs.appendFileSync(path.join(s.repo, '.gitignore'), '\ndata/\n*.bin\n');
  s.g(['add', '-A']);
  s.g(['commit', '-q', '-m', 'ignore data']);
  const p = (rel) => path.join(s.repo, rel);
  fs.mkdirSync(p('data'));
  fs.writeFileSync(p('data/huge.parquet'), 'parquet-bytes');
  fs.writeFileSync(p('big.bin'), Buffer.alloc(2048, 1));
  fs.writeFileSync(p('small.bin'), 'AAAA');
  fs.writeFileSync(p('notes.txt'), 'AAAA');
  const hash = () => gitStatusAndDiffHash(s.repo, { bigIgnoredBytes: 1024 });
  const sameStatEdit = (rel, text) => {
    fs.writeFileSync(p(rel), text);
    fs.utimesSync(p(rel), 1700000000, 1700000000);
  };

  // Unreadable (0o000) heavy-dir and oversized ignored files: hashing succeeds only if they are never opened.
  const locked = ['data/huge.parquet', 'big.bin'];
  let h1;
  try {
    for (const rel of locked) fs.chmodSync(p(rel), 0o000);
    h1 = hash();
    assert.equal(hash(), h1, 'stable');
  } finally {
    for (const rel of locked) fs.chmodSync(p(rel), 0o644);
  }

  // Metadata changes (size / mtime) still flip the hash.
  let prev = hash();
  fs.appendFileSync(p('data/huge.parquet'), 'grow');
  let next = hash();
  assert.notEqual(next, prev, 'size change in data/ detected');
  prev = next;
  fs.utimesSync(p('big.bin'), 1600000000, 1600000000);
  assert.notEqual(hash(), prev, 'mtime change on oversized ignored file detected');

  // Untracked non-ignored and small non-heavy ignored files: same-size/same-mtime edits still change the hash.
  for (const rel of ['notes.txt', 'small.bin']) {
    sameStatEdit(rel, 'AAAA');
    prev = hash();
    sameStatEdit(rel, 'BBBB');
    assert.notEqual(hash(), prev, `${rel} content edit detected`);
  }
});

// Remote `main` advances via a simulated PR merge of feat/old (made in a second clone) while the local repo sits on feat/old.
function remoteMergeScenario(s) {
  const remote = path.join(s.base, 'remote.git');
  s.g(['init', '-q', '--bare', '-b', 'main', remote], s.base);
  s.g(['remote', 'add', 'origin', remote]);
  s.g(['push', '-q', '-u', 'origin', 'main']);
  const oldMain = s.g(['rev-parse', 'main']);
  s.g(['checkout', '-q', '-b', 'feat/old']);
  fs.writeFileSync(path.join(s.repo, 'old.txt'), 'old\n');
  s.g(['add', '-A']);
  s.g(['commit', '-q', '-m', 'old feature']);
  s.g(['push', '-q', 'origin', 'feat/old']);
  const other = path.join(s.base, 'other');
  s.g(['clone', '-q', remote, other], s.base);
  s.g(['merge', '-q', '--no-ff', 'origin/feat/old', '-m', 'Merge pull request #9'], other);
  s.g(['push', '-q', 'origin', 'main'], other);
  return { remote, oldMain, remoteMain: s.g(['rev-parse', 'main'], other) };
}

test('sync: fast-forwards main to origin/main, prunes merged feat/old, keeps unmerged feat/wip, refuses dirty tree', () => {
  const s = setup();
  const { oldMain, remoteMain } = remoteMergeScenario(s);
  s.g(['checkout', '-q', '-b', 'feat/wip', oldMain]);
  fs.writeFileSync(path.join(s.repo, 'wip.txt'), 'wip\n');
  s.g(['add', '-A']);
  s.g(['commit', '-q', '-m', 'wip']);
  s.g(['checkout', '-q', 'feat/old']);

  fs.writeFileSync(path.join(s.repo, 'dirty.txt'), 'x\n');
  const dirty = s.cli('sync', s.repo);
  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /uncommitted changes exist/);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'feat/old');
  fs.rmSync(path.join(s.repo, 'dirty.txt'));

  const res = s.cli('sync', s.repo);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');
  assert.equal(s.g(['rev-parse', 'main']), remoteMain);
  assert.equal(s.g(['branch', '--list', 'feat/old']), '');
  assert.match(s.g(['branch', '--list', 'feat/wip']), /feat\/wip/);
  assert.match(res.stdout, /^SYNC {3}main at [0-9a-f]+ · pruned 1 merged branch\(es\)$/m);
  assert.equal(s.count('claude') + s.count('codex') + s.count('gh'), 0);
});

test('sync OS upgrade nudge: legacy v2.2 repo gets a read-only INFO hint; up-to-date repo gets none; exit 0', () => {
  const s = setup();
  const current = s.cli('sync', s.repo);
  assert.equal(current.status, 0, current.stdout + current.stderr);
  assert.match(current.stdout, /^SYNC {3}main at /m);
  assert.doesNotMatch(current.stdout, /OS update available/);

  const agents = path.join(s.repo, 'AGENTS.md');
  fs.writeFileSync(agents, fs.readFileSync(agents, 'utf8').replace(/^\*\*OS Revision:\*\*.*\n/m, ''));
  s.g(['commit', '-q', '-am', 'legacy v2.2']);
  const osFiles = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md'];
  const before = osFiles.map((f) => fs.readFileSync(path.join(s.repo, f), 'utf8'));
  const legacy = s.cli('sync', s.repo);
  assert.equal(legacy.status, 0, legacy.stdout + legacy.stderr);
  assert.match(
    legacy.stdout,
    /^INFO {3}OS update available: v2\.2 → v2\.3\.1 \(run: project000 whats-new \. · preview: project000 upgrade \. --dry-run · apply: project000 upgrade \.\)$/m,
  );
  assert.deepEqual(osFiles.map((f) => fs.readFileSync(path.join(s.repo, f), 'utf8')), before, 'zero OS file mutations');
  assert.equal(s.g(['status', '--porcelain']), '');
});

test('run auto-sync: fresh branch starts from the new origin/main; --no-sync skips fetch + fast-forward', () => {
  const s = setup();
  const { remoteMain } = remoteMergeScenario(s);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/new', '--sandbox', 'none');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^SYNC {4}fast-forwarded main from origin\/main$/m);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'feat/new');
  assert.equal(s.g(['rev-parse', 'HEAD']), remoteMain);
  assert.equal(s.g(['rev-parse', 'main']), remoteMain);

  const n = setup();
  const sc = remoteMergeScenario(n);
  const featOld = n.g(['rev-parse', 'feat/old']);
  const dry = n.cli('run', n.repo, '--brief', n.brief, '--branch', 'feat/nosync', '--sandbox', 'none', '--no-sync', '--dry-run');
  assert.match(dry.stdout, /auto-sync {3}disabled \(--no-sync\)/);
  const skip = n.cli('run', n.repo, '--brief', n.brief, '--branch', 'feat/nosync', '--sandbox', 'none', '--no-sync');
  assert.equal(skip.status, 0, skip.stdout + skip.stderr);
  assert.doesNotMatch(skip.stdout, /^SYNC/m);
  assert.equal(n.g(['rev-parse', 'HEAD']), featOld, 'branched off the current feat/old, not origin/main');
  assert.equal(n.g(['rev-parse', 'main']), sc.oldMain, 'local main untouched');
  assert.equal(n.g(['rev-parse', 'refs/remotes/origin/main']), sc.oldMain, 'never fetched');
});

test('reviewer error diagnostics: codex exit 1 surfaces ERROR: model_not_found (benign cache warnings skipped) in ISSUE', () => {
  const s = setup({
    codex: `console.error('WARN codex_core::models_manager::cache: failed to load models cache: error decoding');
console.error('ERROR: model_not_found');
console.error('WARN failed to renew cache TTL: error');
process.exit(1);`,
  });
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/rev-err', '--sandbox', 'none', '--max-rounds', '1');
  assert.equal(res.status, 1);
  assert.match(res.stdout, /^ISSUE {2}reviewer error \(exit 1, no parseable VERDICT\): ERROR: model_not_found — treated as FAIL$/m);
  assert.equal(s.runs()[0].verdict, 'NEEDS_DAVID');
  assert.match(res.stdout, /^DAVID {2}Pass --model-review <slug> \(or set PROJECT000_MODEL_REVIEW\) and re-run\.$/m);
});

test('anti-amnesia: --model-build/--model-review reach claude/codex, land in runs.jsonl, and show in the logs MODELS column', () => {
  const s = setup();
  const dry = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/models', '--sandbox', 'none', '--model-build', 'claude-x', '--dry-run');
  assert.match(dry.stdout, /model build claude-x/);
  assert.match(dry.stdout, /model rev {3}\(default\)/);
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/models', '--sandbox', 'none',
    '--model-build', 'claude-x', '--model-review', 'gpt-y');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.deepEqual(s.argsOf('claude', 1), ['-p', '--no-session-persistence', '--permission-mode', 'acceptEdits', '--model', 'claude-x']);
  assert.deepEqual(s.argsOf('codex', 1).slice(-3), ['-m', 'gpt-y', '-']);
  const [entry] = s.runs();
  assert.equal(entry.model_build, 'claude-x');
  assert.equal(entry.model_review, 'gpt-y');
  fs.appendFileSync(s.logFile, `${JSON.stringify({ branch: 'feat/old-run', verdict: 'PASS' })}\n`);
  const logs = s.cli('logs', s.repo);
  assert.equal(logs.status, 0, logs.stderr);
  assert.match(logs.stdout, /TIMESTAMP +\| BRANCH +\| ROUNDS \| SANDBOX \| VERDICT \| DURATION \| PR +\| MODELS/);
  assert.match(logs.stdout, /feat\/models .*\| claude-x\/gpt-y$/m);
  assert.match(logs.stdout, /feat\/old-run .*\| -$/m);
});

test('anti-amnesia: PROJECT000_MODEL_BUILD/REVIEW env defaults apply; CLI flags override; whitespace → default', () => {
  const s = setup();
  s.env.PROJECT000_MODEL_BUILD = 'env-build';
  s.env.PROJECT000_MODEL_REVIEW = 'env-review';
  const a = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/env', '--sandbox', 'none');
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.deepEqual(s.argsOf('claude', 1).slice(-2), ['--model', 'env-build']);
  assert.deepEqual(s.argsOf('codex', 1).slice(-3), ['-m', 'env-review', '-']);
  assert.deepEqual([s.runs()[0].model_build, s.runs()[0].model_review], ['env-build', 'env-review']);

  const b = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/env', '--sandbox', 'none', '--allow-dirty',
    '--model-build', 'cli-build', '--model-review', 'cli-review');
  assert.equal(b.status, 0, b.stdout + b.stderr);
  assert.deepEqual(s.argsOf('claude', 2).slice(-2), ['--model', 'cli-build']);
  assert.deepEqual(s.argsOf('codex', 2).slice(-3), ['-m', 'cli-review', '-']);
  assert.deepEqual([s.runs()[1].model_build, s.runs()[1].model_review], ['cli-build', 'cli-review']);

  s.env.PROJECT000_MODEL_BUILD = '   ';
  delete s.env.PROJECT000_MODEL_REVIEW;
  const c = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/env', '--sandbox', 'none', '--allow-dirty');
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.deepEqual(s.argsOf('claude', 3), ['-p', '--no-session-persistence', '--permission-mode', 'acceptEdits']);
  assert.ok(!s.argsOf('codex', 3).includes('-m'));
  assert.deepEqual([s.runs()[2].model_build, s.runs()[2].model_review], [null, null]);
});

test('anti-amnesia: model slugs starting with "-" (flag or env) are rejected before any CLI call', () => {
  const s = setup();
  const cases = [
    [['--model-build=--dangerously-skip-permissions'], {}, /invalid --model-build/],
    [['--model-review=-c'], {}, /invalid --model-review/],
    [[], { PROJECT000_MODEL_BUILD: '-x' }, /invalid --model-build/],
    [[], { PROJECT000_MODEL_REVIEW: '--yolo' }, /invalid --model-review/],
  ];
  for (const [flags, envOver, re] of cases) {
    const res = spawnSync(NODE, [CLI, 'run', s.repo, '--brief', s.brief, '--branch', 'feat/inject', '--sandbox', 'none', ...flags],
      { cwd: ROOT, encoding: 'utf8', env: { ...s.env, ...envOver } });
    assert.equal(res.status, 1, `${flags} ${JSON.stringify(envOver)}`);
    assert.match(res.stderr, re);
  }
  assert.equal(s.count('claude') + s.count('codex') + s.count('gh'), 0);
  assert.equal(fs.existsSync(s.logFile), false);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'main');
});

test('anti-amnesia: model_not_found keeps ISSUE format and DAVID cites the last PASS model_review from runs.jsonl', () => {
  const s = setup({
    codex: `console.error('ERROR: model_not_found');
process.exit(1);`,
  });
  fs.mkdirSync(path.join(s.repo, '.handoff'));
  fs.writeFileSync(s.logFile, [
    { verdict: 'PASS', model_review: 'gpt-older' },
    { verdict: 'PASS', model_review: 'gpt-last-good' },
    { verdict: 'NEEDS_DAVID', model_review: 'gpt-broken' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n');
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/mnf', '--sandbox', 'none', '--max-rounds', '1',
    '--model-review', 'gpt-gone');
  assert.equal(res.status, 1);
  assert.match(res.stdout, /^ISSUE {2}reviewer error \(exit 1, no parseable VERDICT\): ERROR: model_not_found — treated as FAIL$/m);
  assert.match(res.stdout, /^DAVID {2}Retry with --model-review gpt-last-good \(last PASS in \.handoff\/runs\.jsonl\), or pass --model-review <slug>\.$/m);
  assert.equal(JSON.parse(fs.readFileSync(s.logFile, 'utf8').trim().split('\n').at(-1)).model_review, 'gpt-gone');
});

test('diagnostics: clean PASS (incl. round-1 FAIL → round-2 PASS) logs brief + null issue/last_blockers/queue_id', () => {
  const s = setup({ codex: BODIES.codex(['VERDICT: FAIL\n1. BLOCKER-R1: leaked?', 'VERDICT: PASS']) });
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/diag-pass', '--sandbox', 'none');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const [entry] = s.runs();
  assert.equal(entry.verdict, 'PASS');
  assert.equal(entry.rounds, 2);
  assert.equal(entry.brief, 'brief.md');
  assert.equal(entry.queue_id, null);
  assert.equal(entry.issue, null, 'round-1 issue must not leak into a round-2 PASS');
  assert.equal(entry.last_blockers, null, 'round-1 blockers must not leak into a round-2 PASS');
  assert.doesNotMatch(fs.readFileSync(s.logFile, 'utf8'), /BLOCKER-R1/);
});

test('diagnostics: Codex FAIL / local test failure / BUILDER_ERROR record exact issue + last_blockers (≤ 2000 chars)', () => {
  const long = `VERDICT: FAIL\n1. BLOCKER-ABC: missing guard\n${'detail line\n'.repeat(400)}2. TAIL-MARKER: last blocker`;
  const a = setup({ codex: BODIES.codex([long]) });
  assert.equal(a.cli('run', a.repo, '--brief', a.brief, '--branch', 'feat/diag-fail', '--sandbox', 'none', '--max-rounds', '1').status, 1);
  const ea = a.runs()[0];
  assert.equal(ea.verdict, 'NEEDS_DAVID');
  assert.equal(ea.issue, 'reviewer FAIL: 1. BLOCKER-ABC: missing guard');
  assert.ok(ea.last_blockers.length <= 2000, `last_blockers length ${ea.last_blockers.length}`);
  assert.match(ea.last_blockers, /TAIL-MARKER: last blocker$/);
  assert.match(ea.last_blockers, /^…\(truncated\)/);

  const b = setup();
  const verify = path.join(b.base, 'verify.cjs');
  fs.writeFileSync(verify, `console.error('TEST-RED-MARKER: 1 failing'); process.exit(1);`);
  assert.equal(b.cli('run', b.repo, '--brief', b.brief, '--branch', 'feat/diag-tests', '--sandbox', 'none', '--max-rounds', '1',
    '--test-cmd', `'${NODE}' '${verify}'`).status, 1);
  const eb = b.runs()[0];
  assert.equal(eb.verdict, 'NEEDS_DAVID');
  assert.equal(eb.issue, 'local verification failed (test cmd); reviewer skipped');
  assert.match(eb.last_blockers, /### Test command FAILED/);
  assert.match(eb.last_blockers, /TEST-RED-MARKER: 1 failing/);
  assert.equal(b.count('codex'), 0);

  const c = setup({ claude: `console.error('CLAUDE-QUOTA-MARKER: usage limit reached'); process.exit(2);` });
  assert.equal(c.cli('run', c.repo, '--brief', c.brief, '--branch', 'feat/diag-builder', '--sandbox', 'none', '--max-rounds', '1').status, 1);
  const ec = c.runs()[0];
  assert.equal(ec.verdict, 'BUILDER_ERROR');
  assert.equal(ec.issue, 'builder failed (exit 2): CLAUDE-QUOTA-MARKER: usage limit reached');
  assert.match(ec.last_blockers, /CLAUDE-QUOTA-MARKER/);
  assert.equal(ec.brief, 'brief.md');

  // logs --verbose prints the diagnostic block straight off disk.
  const v = a.cli('logs', a.repo, '--verbose');
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /^── \S+ · feat\/diag-fail · NEEDS_DAVID ──$/m);
  assert.match(v.stdout, /^ISSUE {5}reviewer FAIL: 1\. BLOCKER-ABC: missing guard$/m);
  assert.match(v.stdout, /^BLOCKERS {2}…\(truncated\)/m);
  assert.match(v.stdout, /TAIL-MARKER/);
});

test('logs --failures filters before --limit and prints ISSUE/BLOCKERS; -v adds details; default table unchanged', () => {
  const s = setup();
  fs.mkdirSync(path.join(s.repo, '.handoff'));
  const row = (branch, verdict, issue = null, blockers = null) => ({
    timestamp: `2026-12-05T0${branch.at(-1)}:00:00.000Z`, branch, rounds: 1, max_rounds: 2, sandbox: 'none', verdict,
    duration_ms: 10, pr_url: null, issue, last_blockers: blockers,
  });
  fs.writeFileSync(s.logFile, [
    row('feat/f1', 'NEEDS_DAVID', 'ISSUE-ONE', 'BLOCK-ONE'),
    row('feat/p2', 'PASS'),
    row('feat/f3', 'BUILDER_ERROR', 'ISSUE-THREE', 'BLOCK-THREE'),
    row('feat/p4', 'PASS'),
    row('feat/f5', 'NEEDS_DAVID', 'ISSUE-FIVE', null),
    row('feat/p6', 'PASS'),
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');

  const f = s.cli('logs', s.repo, '--failures', '--limit', '2');
  assert.equal(f.status, 0, f.stderr);
  assert.match(f.stdout, /feat\/f3 /);
  assert.match(f.stdout, /feat\/f5 /);
  assert.doesNotMatch(f.stdout, /feat\/f1|feat\/p\d/, 'failures are filtered first, then the last 2 are shown');
  assert.match(f.stdout, /^2 of 3 failed run\(s\) · /m);
  assert.match(f.stdout, /^── 2026-12-05T03:00:00\.000Z · feat\/f3 · BUILDER_ERROR ──\nISSUE {5}ISSUE-THREE\nBLOCKERS {2}BLOCK-THREE$/m);
  assert.match(f.stdout, /^ISSUE {5}ISSUE-FIVE\nBLOCKERS {2}-$/m);

  const v = s.cli('logs', s.repo, '-v', '--limit', '3');
  assert.match(v.stdout, /^3 of 6 run\(s\) · /m);
  assert.match(v.stdout, /ISSUE {5}ISSUE-FIVE/);
  assert.doesNotMatch(v.stdout, /ISSUE-THREE/, '--limit 3 hides older runs');
  assert.doesNotMatch(v.stdout, /── \S+ · feat\/p6/, 'PASS runs without diagnostics get no detail block');

  const plain = s.cli('logs', s.repo);
  assert.doesNotMatch(plain.stdout, /ISSUE|BLOCKERS|──/);
  assert.match(plain.stdout, /^6 of 6 run\(s\) · /m);

  fs.writeFileSync(s.logFile, `${JSON.stringify(row('feat/p1', 'PASS'))}\n`);
  const none = s.cli('logs', s.repo, '--failures');
  assert.equal(none.status, 0);
  assert.equal(none.stdout.trim(), `No failed runs logged in ${s.logFile}`);
});

test('run --dry-run shows the model source: (flag) / (env) / (default)', () => {
  const s = setup();
  s.env.PROJECT000_MODEL_REVIEW = 'env-review';
  const a = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/src', '--sandbox', 'none', '--model-build', 'flag-build', '--dry-run');
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /^ {2}model build flag-build \(flag\)$/m);
  assert.match(a.stdout, /^ {2}model rev {3}env-review \(env\)$/m);
  delete s.env.PROJECT000_MODEL_REVIEW;
  const b = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/src', '--sandbox', 'none', '--dry-run');
  assert.match(b.stdout, /^ {2}model build \(default\)$/m);
  assert.match(b.stdout, /^ {2}model rev {3}\(default\)$/m);
  assert.equal(s.count('claude') + s.count('codex') + s.count('gh'), 0);
});

test('stripBriefFrontmatter: strips a closed leading --- block (LF/CRLF/EOF), leaves everything else unchanged', () => {
  assert.equal(stripBriefFrontmatter('---\nbranch: feat/x\n---\n# Title\nBody\n'), '# Title\nBody\n');
  assert.equal(stripBriefFrontmatter('---\r\ntitle: x\r\n---\r\n# T\r\n'), '# T\r\n');
  assert.equal(stripBriefFrontmatter('---\n---\n# Empty FM'), '# Empty FM');
  assert.equal(stripBriefFrontmatter('---\na: 1\n---'), '');
  assert.equal(stripBriefFrontmatter('---\nunclosed: yes\n# T'), '---\nunclosed: yes\n# T');
  assert.equal(stripBriefFrontmatter('# No FM\n---\nx\n---\n'), '# No FM\n---\nx\n---\n');
  assert.equal(stripBriefFrontmatter('---x\n---\n'), '---x\n---\n');
});

test('frontmatter brief: run strips it so GOAL comes from the # heading and the Builder never sees the keys', () => {
  const s = setup();
  fs.writeFileSync(s.brief, '---\nbranch: feat/ignored-by-run\nmodel_build: hidden-key\n---\n# FM Brief\n\n## Objective\nDo it.\n');
  const res = s.cli('run', s.repo, '--brief', s.brief, '--branch', 'feat/fm', '--sandbox', 'none');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^GOAL {3}FM Brief$/m);
  assert.match(s.stdinOf('claude', 1), /^# FM Brief/);
  assert.doesNotMatch(s.stdinOf('claude', 1), /model_build|feat\/ignored-by-run/);
});

const FM_BRIEF = `---
branch: feat/from-fm
title: "feat: from frontmatter"
test_cmd: 'node -e 0'
max-rounds: 3
model_build: fm-build
model_review: fm-review
---
# FM Defaults Brief

## Objective
Do it.
`;

function writeDefaultBrief(s, text = FM_BRIEF) {
  fs.mkdirSync(path.join(s.repo, '.handoff'), { recursive: true });
  fs.writeFileSync(path.join(s.repo, '.handoff', 'builder.md'), text);
}

test('T06.4 run: default .handoff/builder.md + frontmatter resolve every field with zero CLI flags (dry-run)', () => {
  const s = setup();
  writeDefaultBrief(s);
  const res = s.cli('run', s.repo, '--sandbox', 'none', '--dry-run');
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^ {2}branch {6}feat\/from-fm$/m);
  assert.ok(res.stdout.includes(path.join(s.repo, '.handoff', 'builder.md')));
  assert.match(res.stdout, /^ {2}title {7}feat: from frontmatter$/m);
  assert.match(res.stdout, /^ {2}max rounds {2}3$/m);
  assert.match(res.stdout, /^ {2}model build fm-build \(brief\)$/m);
  assert.match(res.stdout, /^ {2}model rev {3}fm-review \(brief\)$/m);
  assert.match(res.stdout, /^ {2}test cmd {4}node -e 0$/m);
  // target-dir defaults to "." too
  const dot = spawnSync(NODE, [CLI, 'run', '--sandbox', 'none', '--dry-run'], { cwd: s.repo, encoding: 'utf8', env: s.env });
  assert.equal(dot.status, 0, dot.stderr);
  assert.match(dot.stdout, /^ {2}branch {6}feat\/from-fm$/m);
  assert.equal(s.cli('run', s.repo, s.repo, '--dry-run').status, 1);
  assert.equal(s.g(['branch', '--list', 'feat/from-fm']), '');
  assert.equal(s.count('claude') + s.count('codex') + s.count('gh'), 0);
});

test('T06.4 run: CLI flags override every frontmatter value; frontmatter models reach claude/codex on a real run', () => {
  const s = setup();
  writeDefaultBrief(s);
  const res = s.cli('run', s.repo, '--sandbox', 'none', '--dry-run', '--branch', 'feat/cli', '--title', 'cli title',
    '--test-cmd', 'node -e 1', '--max-rounds', '1', '--model-build', 'cli-build', '--model-review', 'cli-review');
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^ {2}branch {6}feat\/cli$/m);
  assert.match(res.stdout, /^ {2}title {7}cli title$/m);
  assert.match(res.stdout, /^ {2}max rounds {2}1$/m);
  assert.match(res.stdout, /^ {2}model build cli-build \(flag\)$/m);
  assert.match(res.stdout, /^ {2}model rev {3}cli-review \(flag\)$/m);
  assert.match(res.stdout, /^ {2}test cmd {4}node -e 1$/m);

  s.env.PROJECT000_MODEL_REVIEW = 'env-review'; // brief beats env
  const real = s.cli('run', s.repo, '--sandbox', 'none', '--allow-dirty');
  assert.equal(real.status, 0, real.stdout + real.stderr);
  assert.deepEqual(s.argsOf('claude', 1).slice(-2), ['--model', 'fm-build']);
  assert.deepEqual(s.argsOf('codex', 1).slice(-3), ['-m', 'fm-review', '-']);
  assert.doesNotMatch(s.stdinOf('claude', 1), /fm-build|model_review:|max-rounds:/);
  assert.equal(s.runs()[0].branch, 'feat/from-fm');
  assert.equal(s.runs()[0].max_rounds, 3);
  assert.equal(s.g(['symbolic-ref', '--short', 'HEAD']), 'feat/from-fm');
});

test('T06.4 run: malformed frontmatter, missing branch, and missing default brief fail with a clear ERROR', () => {
  const s = setup();
  const none = s.cli('run', s.repo, '--sandbox', 'none', '--dry-run');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /^ERROR {2}brief is not a regular file: .*builder\.md \(default --brief/m);
  writeDefaultBrief(s, '---\nbranch feat/no-colon\n---\n# T\n');
  const bad = s.cli('run', s.repo, '--sandbox', 'none', '--dry-run');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^ERROR {2}builder\.md: malformed frontmatter line \(expected "key: value"\): branch feat\/no-colon$/m);
  writeDefaultBrief(s, '---\ntitle: x\n---\n# T\n');
  const noBranch = s.cli('run', s.repo, '--sandbox', 'none', '--dry-run');
  assert.equal(noBranch.status, 1);
  assert.match(noBranch.stderr, /--branch <name> is required \(or set "branch:" in brief frontmatter\)/);
  writeDefaultBrief(s, '---\nbranch: feat/x\nmax_rounds: 9\n---\n# T\n');
  assert.match(s.cli('run', s.repo, '--sandbox', 'none', '--dry-run').stderr, /--max-rounds must be an integer 1\.\.3 \(got 9\)/);
  assert.equal(s.count('claude') + s.count('codex') + s.count('gh'), 0);
});
