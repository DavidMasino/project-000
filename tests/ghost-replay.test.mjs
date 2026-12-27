// Deterministic ghost replay tests: pure helpers, snapshots of throwaway Git repos in os.tmpdir(), workspaces
// materialized in /tmp, and end-to-end replays of real Node test files. Zero network.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  GHOST_DEFAULT_TIMEOUT_MS, GHOST_MAX_TIMEOUT_MS, GHOST_MAX_WORKSPACE_FILES, GHOST_MAX_WORKSPACE_FILE_BYTES,
  GHOST_MAX_WORKSPACE_TOTAL_BYTES, GHOST_MIN_TIMEOUT_MS, GHOST_STATUSES,
  buildGhostChildEnv, captureGhostWorkspaceSnapshot, classifyGhostReplayOutcome, materializeGhostSnapshot,
  parseNodeTapExecuted, replayGhostSpec, replayGhostSpecs, resolveGhostSandbox,
} from '../lib/ghost-replay.mjs';
import { DEFAULT_SRT_SETTINGS, runSandboxed, sanitizedChildEnv } from '../lib/sandbox.mjs';

const NO_SUMMARY = { hasSummary: false, tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, executed: 0 };
const MISSING_SRT = '/nonexistent/p000-ghost-replay/srt';

function withPlatform(platform, fn) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...original, value: platform });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
}

// Same line order as the Node 22 TAP reporter.
function footer(counts = {}) {
  const c = { tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, duration_ms: '41.279', ...counts };
  return Object.entries(c).map(([k, v]) => `# ${k} ${v}`).join('\n') + '\n';
}

const tapOf = (counts) => parseNodeTapExecuted(`TAP version 13\n1..1\n${footer(counts)}`);

test('constants: timeout bounds and frozen statuses', () => {
  assert.deepEqual([GHOST_MIN_TIMEOUT_MS, GHOST_DEFAULT_TIMEOUT_MS, GHOST_MAX_TIMEOUT_MS], [1_000, 30_000, 300_000]);
  assert.deepEqual([...GHOST_STATUSES], ['PROTECTED', 'UNPROTECTED', 'DRIFTED', 'BROKEN_BASELINE', 'TIMEOUT', 'ERROR']);
  assert.ok(Object.isFrozen(GHOST_STATUSES));
});

// ---- buildGhostChildEnv ----

test('buildGhostChildEnv: keeps only allowlisted variables and leaves the input untouched', () => {
  const keep = { PATH: '/usr/bin', LANG: 'en_US.UTF-8', TZ: 'UTC', TMPDIR: '/host-tmp' };
  const base = { ...keep, HOME: undefined };
  for (const k of [
    'DATABASE_URL', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'HTTP_PROXY', 'HTTPS_PROXY', 'https_proxy',
    'NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'BASH_ENV', 'GIT_CONFIG_PARAMETERS',
    'GIT_DIR', 'SSH_AUTH_SOCK', 'SOME_UNKNOWN_VAR',
  ]) base[k] = 'must-not-leak';
  const snapshot = { ...base };
  assert.deepEqual(buildGhostChildEnv(base), keep);
  assert.deepEqual(base, snapshot);
});

test('buildGhostChildEnv: tmpDir overrides every temp variable; empty or non-string values do not', () => {
  const base = { PATH: '/usr/bin', TMPDIR: '/a', TMP: '/b' };
  assert.deepEqual(buildGhostChildEnv(base, { tmpDir: '/ghost' }), { PATH: '/usr/bin', TMPDIR: '/ghost', TMP: '/ghost', TEMP: '/ghost' });
  for (const tmpDir of ['', null, 42]) assert.deepEqual(buildGhostChildEnv(base, { tmpDir }), base);
});

test('buildGhostChildEnv: names fold case-insensitively on win32 only', () => {
  const base = { Path: 'C:\\bin', SystemRoot: 'C:\\Windows', Temp: 'C:\\host', node_options: 'x', Node_Test_Context: 'x', Database_Url: 'x' };
  withPlatform('win32', () => {
    assert.deepEqual(buildGhostChildEnv(base, { tmpDir: 'C:\\ghost' }), {
      PATH: 'C:\\bin', SYSTEMROOT: 'C:\\Windows', TMPDIR: 'C:\\ghost', TMP: 'C:\\ghost', TEMP: 'C:\\ghost',
    });
  });
  withPlatform('linux', () => assert.deepEqual(buildGhostChildEnv(base), {}));
});

// ---- resolveGhostSandbox ----

test('resolveGhostSandbox: auto fails closed without srt and names the explicit opt-out', () => {
  for (const args of [['auto', { srtBin: MISSING_SRT }], [undefined, { srtBin: MISSING_SRT }]]) {
    assert.throws(() => resolveGhostSandbox(...args), (err) => {
      assert.match(err.message, /^ghost replay requires the srt sandbox in --sandbox auto mode \(.+\); pass --sandbox none to opt into unsandboxed replay$/);
      return true;
    });
  }
});

test('resolveGhostSandbox: auto returns srt when available; none is explicit; other modes are strict', () => {
  // Any existing executable satisfies the availability probe; nothing is launched.
  withPlatform('linux', () => assert.equal(resolveGhostSandbox('auto', { srtBin: process.execPath }).name, 'srt'));
  assert.equal(resolveGhostSandbox('none').name, 'none');
  assert.throws(() => resolveGhostSandbox('srt', { srtBin: MISSING_SRT }), /srt binary not found/);
  assert.throws(() => resolveGhostSandbox('docker'), /unknown sandbox mode "docker"/);
});

// ---- parseNodeTapExecuted ----

test('parseNodeTapExecuted: parses a Node 22 footer, including ANSI escapes, CRLF, and trailing blank lines', () => {
  const plain = `TAP version 13\n# Subtest: a\nok 1 - a\n  ---\n  duration_ms: 0.4\n  ...\n1..1\n${footer({ tests: 5, pass: 2, fail: 1, skipped: 1, todo: 1 })}`;
  const expected = { hasSummary: true, tests: 5, pass: 2, fail: 1, cancelled: 0, skipped: 1, todo: 1, executed: 3 };
  assert.deepEqual(parseNodeTapExecuted(plain), expected);
  const decorated = plain.replace(/^# .*$/gm, (l) => `\x1b]0;title\x07\x1b[34m${l}\x1b[39m\x1b]8;;\x1b\\`).replace(/\n/g, '\r\n') + '\r\n\r\n';
  assert.deepEqual(parseNodeTapExecuted(decorated), expected);
});

test('parseNodeTapExecuted: an unterminated escape in test output cannot swallow the footer', () => {
  assert.equal(parseNodeTapExecuted(`\x1b]0;oops\n1..1\n${footer({ tests: 1, fail: 1 })}`).fail, 1);
});

test('parseNodeTapExecuted: zero-match, skipped-only, todo-only, and cancelled-only runs execute nothing', () => {
  for (const counts of [{}, { tests: 1, skipped: 1 }, { tests: 1, todo: 1 }, { tests: 1, cancelled: 1 }]) {
    const tap = tapOf(counts);
    assert.equal(tap.hasSummary, true);
    assert.equal(tap.executed, 0);
    assert.equal(tap.fail, 0);
  }
});

test('parseNodeTapExecuted: suites and duration are optional and unrelated trailing comments are ignored', () => {
  const minimal = footer({ tests: 1, pass: 1 }).replace(/^# (?:suites|duration_ms) .*\n/gm, '');
  assert.equal(parseNodeTapExecuted(minimal).executed, 1);
  assert.equal(parseNodeTapExecuted(`1..1\n# Warning: one\n# Warning: two\n${minimal}`).executed, 1);
});

test('parseNodeTapExecuted: rejects missing, partial, duplicate, and non-integer footers', () => {
  const good = footer({ tests: 1, pass: 1 });
  const bad = [undefined, null, '', '\n\n', 'TAP version 13\n1..1\n', good + good, `${good}# fail 0\n`, `${good}# suites 0\n`, `${good}late output\n`];
  for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    bad.push(good.replace(new RegExp(`^# ${key} .*\\n`, 'm'), ''));
    for (const v of ['-1', '1.5', '0x1', '1e3', 'one', '', '1 2', '9007199254740993']) bad.push(footer({ tests: 1, pass: 1, [key]: v }));
  }
  for (const stdout of bad) assert.deepEqual(parseNodeTapExecuted(stdout), NO_SUMMARY, JSON.stringify(stdout));
});

test('parseNodeTapExecuted: a fake summary printed before a non-comment line is ignored', () => {
  const fake = footer({ tests: 1, fail: 1 });
  assert.deepEqual(parseNodeTapExecuted(`# tests 1\nok 1 - a\n1..1\n${footer()}`), { ...NO_SUMMARY, hasSummary: true });
  assert.equal(parseNodeTapExecuted(`${fake}ok 1 - a\n1..1\n${footer({ tests: 1, pass: 1 })}`).fail, 0);
  assert.deepEqual(parseNodeTapExecuted(`${fake}ok 1 - a\n`), NO_SUMMARY);
});

// ---- classifyGhostReplayOutcome ----

const err = (code, message) => Object.assign(new Error(message), { code });
const exit = (status) => ({ status, signal: null });

test('classifyGhostReplayOutcome: rejects unknown phases', () => {
  for (const phase of [undefined, 'BASELINE', 'other']) {
    assert.throws(() => classifyGhostReplayOutcome({ phase, res: exit(0), tap: NO_SUMMARY }), /unknown ghost replay phase/);
  }
});

test('classifyGhostReplayOutcome: execution failures win over any TAP result in both phases', () => {
  const tap = tapOf({ tests: 1, fail: 1 });
  const cases = [
    [{ error: err('ECLEANUP', 'leaked pid') }, 'ERROR', 'leaked pid', true],
    [{ error: err('ECLEANUP', '') }, 'ERROR', 'watchdog cleanup failed', true],
    [{ error: err('ETIMEDOUT', 'took too long'), status: null, signal: 'SIGTERM' }, 'TIMEOUT', 'took too long', false],
    [{ error: err('ETIMEDOUT', '') }, 'TIMEOUT', 'ghost replay timed out', false],
    [{ error: err('ENOENT', 'spawn node ENOENT') }, 'ERROR', 'spawn node ENOENT', false],
    [{ error: err('ENOENT', '') }, 'ERROR', 'spawn error', false],
    [{ status: null, signal: 'SIGKILL' }, 'ERROR', 'terminated by signal SIGKILL', false],
  ];
  for (const phase of ['baseline', 'replay']) {
    for (const [res, status, reason, fatal_cleanup] of cases) {
      assert.deepEqual(classifyGhostReplayOutcome({ phase, res, tap }), { status, phase, reason, executed: 0, fatal_cleanup });
    }
  }
});

test('classifyGhostReplayOutcome: baseline phase', () => {
  const broken = 'baseline test failed on current code';
  const drifted = 'test_pattern matched 0 executed tests (test renamed, skipped, or removed)';
  const cases = [
    [1, tapOf({ tests: 2, pass: 1, fail: 1 }), 'BROKEN_BASELINE', broken, 2],
    [0, tapOf({ tests: 1, fail: 1 }), 'BROKEN_BASELINE', broken, 1],
    [1, NO_SUMMARY, 'BROKEN_BASELINE', broken, 0],
    [0, NO_SUMMARY, 'ERROR', 'baseline test output missing valid TAP summary', 0],
    [0, tapOf({}), 'DRIFTED', drifted, 0],
    [0, tapOf({ tests: 1, skipped: 1 }), 'DRIFTED', drifted, 0],
    [0, tapOf({ tests: 2, pass: 2 }), 'BASELINE_OK', null, 2],
  ];
  for (const [status, tap, expected, reason, executed] of cases) {
    assert.deepEqual(classifyGhostReplayOutcome({ phase: 'baseline', res: exit(status), tap }), {
      status: expected, phase: 'baseline', reason, executed, fatal_cleanup: false,
    });
  }
});

test('classifyGhostReplayOutcome: replay is PROTECTED only with a recorded test failure', () => {
  const nonzero = 'mutated replay exited nonzero without a recorded test failure';
  const drifted = 'mutated replay executed 0 tests';
  const cases = [
    [1, tapOf({ tests: 2, pass: 1, fail: 1 }), 'PROTECTED', null, 2],
    [1, tapOf({ tests: 1, pass: 1 }), 'ERROR', nonzero, 1],
    [1, tapOf({ tests: 1, cancelled: 1 }), 'ERROR', nonzero, 0],
    [1, NO_SUMMARY, 'ERROR', nonzero, 0],
    [1, { ...NO_SUMMARY, fail: 1 }, 'ERROR', nonzero, 0],
    [0, NO_SUMMARY, 'ERROR', 'mutated replay output missing valid TAP summary', 0],
    [0, tapOf({ tests: 1, skipped: 1 }), 'DRIFTED', drifted, 0],
    [0, tapOf({ tests: 1, pass: 1 }), 'UNPROTECTED', 'resurrected bug passed targeted tests', 1],
  ];
  for (const [status, tap, expected, reason, executed] of cases) {
    assert.deepEqual(classifyGhostReplayOutcome({ phase: 'replay', res: exit(status), tap }), {
      status: expected, phase: 'replay', reason, executed, fatal_cleanup: false,
    });
  }
});

// ---- captureGhostWorkspaceSnapshot ----

const TARGET = 'lib/pager.mjs';
const TEST_FILE = 'tests/pager.test.mjs';
const FIXED = 'return page + 1;';
const BUG = 'return page + 2;';
const SOURCE = `// café\nexport function nextPage(page) {\n  ${FIXED}\n}\n`;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const spec = (over = {}) => ({
  schema_version: 1, id: 'off-by-one', title: 'Off by one in pager', file: TARGET, symbol: 'nextPage',
  fixed_snippet: FIXED, bug_snippet: BUG, test_file: TEST_FILE, test_pattern: '^pager: next', runner: 'node-test',
  captured_at: '2026-12-25T10:00:00Z', captured_commit: null, ...over,
});

// Fresh repo with a committed target + test file. HOME points into the fixture so no user-level gitignore applies.
function makeRepo(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-ghost-replay-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_')));
  const env = { ...inherited, HOME: base, XDG_CONFIG_HOME: base };
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { cwd: repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const abs = (rel) => path.join(repo, ...rel.split('/'));
  const write = (rel, content, mode = 0o644) => {
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), content);
    fs.chmodSync(abs(rel), mode);
  };
  const commit = (...rels) => {
    git('add', '-f', '--', ...rels);
    git('commit', '-q', '-m', 'fixture');
  };
  const { dev, ino } = fs.lstatSync(repo);
  const rootId = { dev, ino };
  const capture = (specOver = {}, opts = {}) => captureGhostWorkspaceSnapshot(repo, rootId, spec(specOver), { env, ...opts });
  git('init', '-q', '-b', 'main');
  write(TARGET, SOURCE);
  write(TEST_FILE, '// pager test\n');
  commit(TARGET, TEST_FILE);
  return { base, repo, rootId, env, git, abs, write, commit, capture };
}

// Puts a fake `git` first on PATH, for listings and failures real Git cannot be made to produce on demand.
function fakeGitEnv(r, script) {
  const bin = path.join(r.base, 'fake-bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { ...r.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

function treeState(dir) {
  return fs.readdirSync(dir, { recursive: true }).sort().map((rel) => {
    const p = path.join(dir, rel);
    const st = fs.lstatSync(p);
    return [rel, st.mode, st.size, st.mtimeMs, st.isFile() ? fs.readFileSync(p, 'hex') : ''];
  });
}

function assertDrifted(snap, reason) {
  assert.match(snap.reason, reason);
  assert.deepEqual(snap, { ok: false, status: 'DRIFTED', reason: snap.reason, files: null, patchedBytes: null });
}

test('snapshot: captures tracked + untracked files once, patches only the target, and never touches the live repo', (t) => {
  const r = makeRepo(t);
  const big = Buffer.alloc(150 * 1024, 'abcdefg'); // spans several read chunks
  r.write('.gitignore', 'ignored.txt\n');
  r.write('bin/run.sh', '#!/bin/sh\n', 0o755);
  r.commit('.gitignore', 'bin/run.sh');
  r.write('new dir/big.bin', big);
  r.write('empty.txt', '');
  r.write('ignored.txt', 'x');
  const before = treeState(r.repo);
  const snap = r.capture();
  assert.deepEqual(treeState(r.repo), before);

  assert.deepEqual([snap.ok, snap.status, snap.reason, snap.targetRel, snap.testRel], [true, 'APPLIED', null, TARGET, TEST_FILE]);
  assert.equal(snap.patch.status, 'APPLIED');
  assert.deepEqual([...snap.files.keys()].sort(), ['.gitignore', 'bin/run.sh', 'empty.txt', TARGET, 'new dir/big.bin', TEST_FILE]);
  assert.equal(snap.files.get('bin/run.sh').mode, 0o755);
  assert.equal(snap.files.get(TARGET).mode, 0o644);
  assert.ok(snap.files.get('new dir/big.bin').bytes.equals(big));
  assert.equal(snap.files.get('empty.txt').bytes.length, 0);

  r.write(TARGET, 'later edit\n');
  fs.rmSync(r.abs(TEST_FILE));
  assert.equal(snap.files.get(TARGET).bytes.toString('utf8'), SOURCE);
  assert.equal(snap.files.get(TEST_FILE).bytes.toString('utf8'), '// pager test\n');
  assert.equal(snap.patchedBytes.toString('utf8'), SOURCE.replace(FIXED, BUG));
});

test('snapshot: single and double UTF-8 BOMs survive byte for byte', (t) => {
  const r = makeRepo(t);
  for (const boms of [[BOM], [BOM, BOM]]) {
    const raw = Buffer.concat([...boms, Buffer.from(SOURCE)]);
    r.write(TARGET, raw);
    const snap = r.capture();
    assert.ok(snap.files.get(TARGET).bytes.equals(raw));
    assert.ok(snap.patchedBytes.equals(Buffer.concat([...boms, Buffer.from(SOURCE.replace(FIXED, BUG))])), `${boms.length} BOM(s)`);
  }
});

test('snapshot: invalid UTF-8 and NUL bytes in the target drift; unpaired surrogates throw', (t) => {
  const r = makeRepo(t);
  r.write(TARGET, Buffer.concat([Buffer.from(SOURCE), Buffer.from([0xff, 0xfe])]));
  assertDrifted(r.capture(), /not valid UTF-8/);
  r.write(TARGET, `${SOURCE}\0`);
  assertDrifted(r.capture(), /NUL bytes/);
  r.write(TARGET, "const x = '\uFFFD';\n");
  assert.throws(() => r.capture({ fixed_snippet: '\uFFFD', bug_snippet: '\uD800' }), /unpaired UTF-16 surrogates/);
  assert.throws(() => r.capture({ fixed_snippet: '\uDC00', bug_snippet: 'x' }), /unpaired UTF-16 surrogates/);
});

test('snapshot: protected paths and ancestors get zero lstat/open calls; linked files are never opened', (t) => {
  const r = makeRepo(t);
  const untracked = ['.env', '.env.local', '.env.example', 'cfg/.env.EXAMPLE', '.key', 'sub/.p12'];
  const tracked = ['credentials-prod.json', '.pem', '.keystore', '.aws/config', '.handoff/ghosts/x.json', 'id_rsa.d/a.js', 'deploy/.docker/config.json'];
  for (const rel of [...untracked, ...tracked]) r.write(rel, 'fixture\n');
  r.commit(...tracked);
  // Dirty tree: a tracked directory replaced by a credential FILE of the same name.
  r.write('credentials/child.js', 'fixture\n');
  r.commit('credentials/child.js');
  fs.rmSync(r.abs('credentials'), { recursive: true });
  r.write('credentials', 'fixture\n');
  r.write('nested/inner.js', 'fixture\n');
  r.commit('nested/inner.js');
  fs.mkdirSync(r.abs('nested/.git'));
  r.write('hard-a.js', 'fixture\n');
  fs.linkSync(r.abs('hard-a.js'), r.abs('hard-b.js'));
  fs.symlinkSync(TARGET, r.abs('link.js'));
  fs.symlinkSync('lib', r.abs('linkdir'));

  const protectedRels = [...untracked, ...tracked, 'credentials', 'credentials/child.js'];
  const unopened = ['hard-a.js', 'hard-b.js', 'link.js', 'linkdir', 'nested/inner.js'];
  const listed = new Set(r.git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0'));
  for (const rel of [...protectedRels, ...unopened]) assert.ok(listed.has(rel), `fixture not enumerated: ${rel}`);

  const lstats = mock.method(fs, 'lstatSync');
  const opens = mock.method(fs, 'openSync');
  let snap;
  let lstated;
  let opened;
  try {
    snap = r.capture();
    [lstated, opened] = [lstats, opens].map((m) => new Set(m.mock.calls.map((c) => String(c.arguments[0]))));
  } finally {
    mock.restoreAll();
  }
  assert.deepEqual([...snap.files.keys()].sort(), [TARGET, TEST_FILE]);
  assert.ok(lstated.has(r.abs(TARGET)) && opened.has(r.abs(TARGET)), 'spies must observe the reader');
  for (const rel of [...protectedRels, '.aws', '.handoff', '.handoff/ghosts', 'id_rsa.d']) {
    assert.equal(lstated.has(r.abs(rel)), false, `lstatSync touched ${rel}`);
    assert.equal(opened.has(r.abs(rel)), false, `openSync touched ${rel}`);
  }
  for (const rel of unopened) assert.equal(opened.has(r.abs(rel)), false, `openSync touched ${rel}`);
});

test('snapshot: missing, ignored, symlinked, and non-matching targets drift honestly', (t) => {
  const absent = /missing or excluded/;
  const cases = [
    [(r) => fs.rmSync(r.abs(TARGET)), {}, absent],
    [(r) => fs.rmSync(r.abs(TEST_FILE)), {}, absent],
    [(r) => {
      r.write('.gitignore', 'gen.mjs\n');
      r.write('gen.mjs', SOURCE);
    }, { file: 'gen.mjs' }, absent],
    [(r) => {
      r.write('real.mjs', SOURCE);
      fs.rmSync(r.abs(TARGET));
      fs.symlinkSync('../real.mjs', r.abs(TARGET));
    }, {}, absent],
    [(r) => r.write(TARGET, 'rewritten\n'), {}, /not found/],
    [(r) => r.write(TARGET, SOURCE + SOURCE), {}, /ambiguous/],
  ];
  for (const [arrange, over, reason] of cases) {
    const r = makeRepo(t);
    arrange(r);
    assertDrifted(r.capture(over), reason);
  }
});

test('snapshot: resource caps fail closed at the exact boundary and can never be raised', (t) => {
  const r = makeRepo(t);
  const sizes = [TARGET, TEST_FILE].map((rel) => fs.statSync(r.abs(rel)).size);
  const exact = { maxFiles: 2, maxFileBytes: Math.max(...sizes), maxTotalBytes: sizes[0] + sizes[1] };
  assert.equal(r.capture({}, exact).ok, true);
  assert.throws(() => r.capture({}, { ...exact, maxFiles: 1 }), /exceeds 1 files/);
  assert.throws(() => r.capture({}, { ...exact, maxFileBytes: exact.maxFileBytes - 1 }), /file exceeds \d+ bytes/);
  assert.throws(() => r.capture({}, { ...exact, maxTotalBytes: exact.maxTotalBytes - 1 }), /total bytes/);

  const ceilings = { maxFiles: GHOST_MAX_WORKSPACE_FILES, maxFileBytes: GHOST_MAX_WORKSPACE_FILE_BYTES, maxTotalBytes: GHOST_MAX_WORKSPACE_TOTAL_BYTES };
  assert.deepEqual(ceilings, { maxFiles: 10_000, maxFileBytes: 16 * 1024 * 1024, maxTotalBytes: 128 * 1024 * 1024 });
  for (const [name, ceiling] of Object.entries(ceilings)) {
    for (const v of [ceiling + 1, 0, -1, 1.5, NaN, Infinity, '10', null]) {
      assert.throws(() => r.capture({}, { [name]: v }), new RegExp(`${name} must be an integer`));
    }
  }
  for (const timeoutMs of [0, -1, 1.5, '10']) assert.throws(() => r.capture({}, { timeoutMs }), /timeoutMs must be a positive integer/);
});

test('snapshot: rejects an unpinned root and invalid inputs', (t) => {
  const r = makeRepo(t);
  const run = (root, id, s = spec()) => () => captureGhostWorkspaceSnapshot(root, id, s, { env: r.env });
  assert.throws(run('repo', r.rootId), /absolute path/);
  assert.throws(run(r.repo, null), /valid rootId/);
  assert.throws(run(r.repo, { ...r.rootId, ino: r.rootId.ino + 1 }), /repository root changed/);
  assert.throws(run(r.repo, r.rootId, spec({ file: '../x' })), /invalid ghost spec: file/);
});

test('snapshot: a parent directory or file swapped during open fails closed', (t) => {
  for (const [swapped, expected] of [['lib', /parent directory changed/], [TARGET, /file changed while opening/]]) {
    const r = makeRepo(t);
    const realOpen = fs.openSync;
    let swaps = 0;
    mock.method(fs, 'openSync', (p, ...rest) => {
      const fd = realOpen(p, ...rest);
      if (p === r.abs(TARGET) && swaps++ === 0) {
        fs.renameSync(r.abs(swapped), path.join(r.base, 'moved'));
        r.write(TARGET, SOURCE);
      }
      return fd;
    });
    try {
      assert.throws(() => r.capture(), expected);
    } finally {
      mock.restoreAll();
    }
  }
});

test('snapshot: git listing failures fail closed and duplicate records are read once', (t) => {
  const r = makeRepo(t);
  const run = (script, opts = {}) => r.capture({}, { env: fakeGitEnv(r, script), ...opts });
  assert.throws(() => run('exec sleep 30', { timeoutMs: 250 }), { code: 'ETIMEDOUT' });
  assert.throws(() => run('echo boom >&2; exit 3'), /git ls-files failed: boom/);
  assert.throws(() => run(`printf '${TARGET}\\000${TEST_FILE}'`), /not NUL-terminated/);
  assert.throws(() => run("printf 'bad\\377name\\000'"), /not valid UTF-8/);
  assertDrifted(run('exit 0'), /missing or excluded/);
  const dup = run(`printf '${TARGET}\\000${TARGET}\\000${TEST_FILE}\\000${TARGET}\\000'`, { maxFiles: 2 });
  assert.deepEqual([...dup.files.keys()], [TARGET, TEST_FILE]);
});

// ---- materializeGhostSnapshot ----

const TMP_BASE = fs.realpathSync(process.platform === 'win32' ? os.tmpdir() : '/tmp');
const fileEntry = (text = 'x\n', mode = 0o644) => ({ bytes: Buffer.from(text), mode });
const snapOf = (...rels) => ({ files: new Map(rels.map((rel) => [rel, fileEntry(`${rel}\n`)])) });

// Runs fn with fs spies (plus optional failing overrides) and reports exactly the temp roots THIS call created, so
// unrelated concurrent runs that share /tmp cannot affect the leak assertions.
function observeFs(t, fn, overrides = {}) {
  const calls = {};
  let result;
  let error;
  try {
    const spies = ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync'].map((name) => [name, mock.method(fs, name, overrides[name] ?? fs[name])]);
    try {
      result = fn();
    } catch (e) {
      error = e;
    }
    for (const [name, spy] of spies) calls[name] = [...spy.mock.calls];
  } finally {
    mock.restoreAll();
  }
  const roots = calls.mkdtempSync.map((c) => c.result);
  t.after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
  return { result, error, calls, roots };
}

function assertNoLeak({ roots }) {
  assert.equal(roots.length, 1);
  assert.ok(roots[0].startsWith(path.join(TMP_BASE, 'p000-ghost-replay-')), roots[0]);
  assert.equal(fs.existsSync(roots[0]), false, `leaked ${roots[0]}`);
}

const filesUnder = (dir) => fs.readdirSync(dir, { recursive: true }).filter((rel) => fs.statSync(path.join(dir, rel)).isFile())
  .map((rel) => rel.split(path.sep).join('/')).sort();

test('materialize: one snapshot yields two isolated workspaces that differ only in the target', (t) => {
  const r = makeRepo(t);
  r.write(TARGET, Buffer.concat([BOM, Buffer.from(SOURCE)]));
  r.write('bin/run.sh', '#!/bin/sh\n', 0o755);
  r.write('new dir/data.bin', Buffer.from([0, 255, 1, 254]));
  const before = treeState(r.repo);
  const snap = r.capture();
  const make = (opts) => {
    const mat = materializeGhostSnapshot(snap, opts);
    t.after(mat.cleanup);
    return mat;
  };
  let baseline;
  let mutated;
  const umask = process.umask(0o077); // exact modes must not depend on it
  try {
    baseline = make();
    mutated = make({ overrideFile: { rel: snap.targetRel, bytes: snap.patchedBytes } });
  } finally {
    process.umask(umask);
  }

  for (const key of ['tmpRoot', 'workDir', 'tmpSubdir']) assert.notEqual(baseline[key], mutated[key]);
  for (const mat of [baseline, mutated]) {
    assert.equal(path.dirname(mat.tmpRoot), TMP_BASE);
    assert.deepEqual([mat.workDir, mat.tmpSubdir], [path.join(mat.tmpRoot, 'work'), path.join(mat.tmpRoot, 'tmp')]);
    assert.deepEqual(fs.readdirSync(mat.tmpSubdir), []);
    assert.deepEqual(filesUnder(mat.workDir), [...snap.files.keys()].sort());
    for (const [rel, entry] of snap.files) {
      const file = path.join(mat.workDir, rel);
      const expected = mat === mutated && rel === TARGET ? snap.patchedBytes : entry.bytes;
      assert.ok(fs.readFileSync(file).equals(expected), rel);
      if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o7777, rel === 'bin/run.sh' ? 0o755 : 0o644, rel);
    }
    if (process.platform !== 'win32') {
      for (const dir of [mat.tmpRoot, mat.workDir, mat.tmpSubdir]) assert.equal(fs.statSync(dir).mode & 0o7777, 0o700, dir);
    }
  }
  const bug = fs.readFileSync(path.join(mutated.workDir, TARGET));
  assert.ok(bug.equals(Buffer.concat([BOM, Buffer.from(SOURCE.replace(FIXED, BUG))])));

  fs.writeFileSync(path.join(baseline.workDir, TARGET), 'scribble\n');
  fs.rmSync(path.join(baseline.workDir, TEST_FILE));
  assert.ok(fs.readFileSync(path.join(mutated.workDir, TARGET)).equals(snap.patchedBytes));
  assert.equal(snap.files.get(TARGET).bytes.toString('utf8'), `\uFEFF${SOURCE}`);
  assert.deepEqual(treeState(r.repo), before);

  baseline.cleanup();
  assert.equal(fs.existsSync(baseline.tmpRoot), false);
  assert.equal(fs.existsSync(mutated.tmpRoot), true);
  mutated.cleanup();
  assert.equal(fs.existsSync(mutated.tmpRoot), false);
  baseline.cleanup();
  mutated.cleanup();
});

test('materialize: invalid snapshots, overrides, modes, paths, and file/directory conflicts create no temp directory', (t) => {
  const withEntry = (entry, rel = 'a.js') => ({ files: new Map([['ok.js', fileEntry()], [rel, entry]]) });
  const bytes = Buffer.from('y');
  const cases = [
    ...[undefined, null, {}, { files: null }, { files: {} }, { files: [['a.js', fileEntry()]] }].map((s) => [s, undefined, /files Map is required/]),
    ...[false, 'a.js', {}, { bytes }, { rel: 1, bytes }, { rel: 'a.js' }, { rel: 'a.js', bytes: 'y' }, { rel: 'a.js', bytes: new Uint8Array(1) }]
      .map((overrideFile) => [snapOf('a.js'), { overrideFile }, /overrideFile must be/]),
    [snapOf('a.js'), { overrideFile: { rel: 'b.js', bytes } }, /not in the workspace snapshot/],
    ...[null, undefined, {}, { bytes: 'x', mode: 0o644 }, { bytes: new Uint8Array(1), mode: 0o644 }].map((e) => [{ files: new Map([['a.js', e]]) }, undefined, /bytes must be a Buffer/]),
    ...[undefined, 0, 0o600, 0o777, 0o4755, 0o2755, 0o100644, '644'].map((mode) => [withEntry({ bytes, mode }), undefined, /mode must be 0644 or 0755/]),
    ...['../escape', '/abs.js', 'a//b.js', './a.js', 'a\\b.js', '', 42, '.env', 'sub/.env.local', '.key', 'certs/x.key', '.git/config', '.handoff/x.md', '.ssh/config']
      .map((rel) => [withEntry(fileEntry(), rel), undefined, /unsafe or protected path/]),
    ...[['src/foo', 'src/foo/bar.js'], ['src/foo/bar.js', 'src/foo'], ['src/foo', 'src/foo/deep/bar.js'], ['src/foo/deep/bar.js', 'src/foo']]
      .map((rels) => [snapOf(...rels), undefined, /both a file and a directory: "src\/foo"/]),
  ];
  for (const [snapshot, opts, expected] of cases) {
    const seen = observeFs(t, () => materializeGhostSnapshot(snapshot, opts));
    assert.match(String(seen.error?.message), expected);
    assert.equal(seen.calls.mkdtempSync.length, 0, `temp directory created before: ${seen.error.message}`);
  }
});

test('materialize: shared parents are created once, non-recursively, and every write is exclusive', (t) => {
  const { result, error, calls } = observeFs(t, () => materializeGhostSnapshot(snapOf('src/foo/a.js', 'src/foo/b.js', 'src/c.js')));
  assert.equal(error, undefined);
  const inWork = (...segs) => path.join(result.workDir, ...segs);
  assert.deepEqual(calls.mkdirSync.map((c) => c.arguments[0]), [result.workDir, result.tmpSubdir, inWork('src'), inWork('src', 'foo')]);
  for (const c of calls.mkdirSync) assert.deepEqual(c.arguments[1], { mode: 0o700 });
  assert.deepEqual(calls.writeFileSync.map((c) => c.arguments[0]), [inWork('src', 'foo', 'a.js'), inWork('src', 'foo', 'b.js'), inWork('src', 'c.js')]);
  for (const c of calls.writeFileSync) assert.equal(c.arguments[2].flag, 'wx');
  assert.deepEqual(filesUnder(result.workDir), ['src/c.js', 'src/foo/a.js', 'src/foo/b.js']);
  result.cleanup();
});

test('materialize: an injected EEXIST from mkdir or write fails closed with zero leak', (t) => {
  for (const [name, snapshot, collides] of [
    ['mkdirSync', snapOf('src/Foo/a.js', 'src/foo/b.js'), path.join('work', 'src', 'foo')],
    ['writeFileSync', snapOf('src/Foo.js', 'src/foo.js'), path.join('work', 'src', 'foo.js')],
  ]) {
    const real = fs[name];
    const eexist = err('EEXIST', `EEXIST: injected by ${name}`);
    const seen = observeFs(t, () => materializeGhostSnapshot(snapshot), {
      [name]: (p, ...rest) => {
        if (String(p).endsWith(path.sep + collides)) throw eexist;
        return real(p, ...rest);
      },
    });
    assert.equal(seen.error, eexist);
    assertNoLeak(seen);
  }
});

test('materialize: spellings this filesystem treats as equal fail closed; genuinely distinct ones stay separate', (t) => {
  const probe = fs.mkdtempSync(path.join(TMP_BASE, 'p000-ghost-probe-'));
  t.after(() => fs.rmSync(probe, { recursive: true, force: true }));
  // ASCII case, Unicode NFC/NFD, Greek final sigma, sharp s.
  for (const [i, [a, b]] of [['Foo', 'foo'], ['caf\u00e9', 'cafe\u0301'], ['\u03c3', '\u03c2'], ['\u00df', '\u1e9e']].entries()) {
    const dir = path.join(probe, String(i));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, a), '');
    const equivalent = fs.existsSync(path.join(dir, b));
    for (const rels of [[`src/${a}.js`, `src/${b}.js`], [`src/${a}/a.js`, `src/${b}/b.js`], [`src/${a}`, `src/${b}/b.js`], [`src/${a}/a.js`, `src/${b}`]]) {
      const seen = observeFs(t, () => materializeGhostSnapshot(snapOf(...rels)));
      if (equivalent) {
        assert.equal(seen.error?.code, 'EEXIST', rels.join(' + '));
        assertNoLeak(seen);
      } else {
        assert.equal(seen.error, undefined);
        for (const rel of rels) assert.equal(fs.readFileSync(path.join(seen.result.workDir, rel), 'utf8'), `${rel}\n`);
        seen.result.cleanup();
      }
    }
  }
});

test('materialize: a failure after the temp root exists rethrows the original error and removes the root', (t) => {
  const boom = err('ENOSPC', 'injected disk full');
  const realWrite = fs.writeFileSync;
  const seen = observeFs(t, () => materializeGhostSnapshot(snapOf('a.js', 'src/b.js')), {
    writeFileSync: (p, ...rest) => {
      if (path.basename(p) === 'b.js') throw boom;
      return realWrite(p, ...rest);
    },
  });
  assert.equal(seen.error, boom);
  assert.equal(seen.calls.writeFileSync.length, 2);
  for (const c of seen.calls.writeFileSync) assert.equal(c.arguments[2].flag, 'wx');
  assertNoLeak(seen);
});

test('materialize: a failed cleanup is reported together with the original error and the leftover path', (t) => {
  const boom = err('ENOSPC', 'injected disk full');
  const stuck = err('EPERM', 'injected cleanup failure');
  const { error, roots } = observeFs(t, () => materializeGhostSnapshot(snapOf('a.js')), {
    writeFileSync: () => { throw boom; },
    rmSync: () => { throw stuck; },
  });
  assert.ok(error instanceof AggregateError);
  assert.deepEqual(error.errors, [boom, stuck]);
  assert.equal(roots.length, 1);
  for (const part of [roots[0], boom.message, stuck.message]) assert.ok(error.message.includes(part), part);
  assert.equal(fs.existsSync(roots[0]), true);
});

// ---- replayGhostSpec / replayGhostSpecs ----

const INTACT = "test('pager: next', () => assert.equal(nextPage(1), 2));";
const WEAKENED = "test('pager: next', () => assert.equal(typeof nextPage(1), 'number'));";
const KILL_SUPERVISOR_BUG = "process.kill(process.ppid, 'SIGKILL'); return page + 2;";
const BUDGET = 'combined ghost timeout budget exceeded';

const testFile = (body) => `import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPage } from '../lib/pager.mjs';
${body}
`;

// A repo whose test file also appends one JSON line per executed run to a log OUTSIDE every workspace.
function makeReplayRepo(t, body = INTACT, logged = 'process.cwd()') {
  const r = makeRepo(t);
  const log = path.join(r.base, 'runs.log');
  const setTest = (b) => r.write(TEST_FILE, testFile(`fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(${logged}) + '\\n');\n${b}`));
  setTest(body);
  const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const opts = (over) => ({ sandbox: 'none', timeoutMs: 60_000, env: r.env, ...over });
  return {
    ...r, setTest, runs,
    replay: (specOver = {}, over = {}) => replayGhostSpec(r.repo, r.rootId, spec(specOver), opts(over)),
    replayAll: (specs, over = {}) => replayGhostSpecs(r.repo, r.rootId, specs, opts(over)),
  };
}

function withSrtBin(bin, fn) {
  const original = process.env.PROJECT000_SRT_BIN;
  process.env.PROJECT000_SRT_BIN = bin;
  try {
    return fn();
  } finally {
    if (original === undefined) delete process.env.PROJECT000_SRT_BIN;
    else process.env.PROJECT000_SRT_BIN = original;
  }
}

// Swaps in a synthetic parent env, so code that copies process.env can never write the developer's real credentials to disk.
function withParentEnv(env, fn) {
  const original = process.env;
  process.env = { ...env };
  try {
    return fn();
  } finally {
    process.env = original;
  }
}

function fakeSrt(r, script) {
  const bin = path.join(r.base, 'fake-srt');
  fs.writeFileSync(bin, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return bin;
}

// rmSync override that fails for temp dirs with this prefix, after letting the first `allow` matching calls through.
function stuckRm(prefix, allow = 0) {
  const real = fs.rmSync;
  let seen = 0;
  return (p, ...rest) => {
    if (path.basename(String(p)).startsWith(prefix) && ++seen > allow) throw err('EPERM', `injected ${prefix} removal failure`);
    return real(p, ...rest);
  };
}

const outcomeOf = ({ status, phase, reason, executed, fatal_cleanup }) => ({ status, phase, reason, executed, fatal_cleanup });

test('replay: every status is reached by real Node test files and the live repo stays byte-identical', (t) => {
  const r = makeReplayRepo(t);
  const cases = [
    ['PROTECTED', 'replay', null, 1, INTACT],
    ['UNPROTECTED', 'replay', 'resurrected bug passed targeted tests', 1, WEAKENED],
    ['DRIFTED', 'patch', 'fixed_snippet not found in target file', 0, INTACT, { fixed_snippet: 'return page + 7;' }],
    ['DRIFTED', 'patch', 'fixed_snippet matched 2 locations (ambiguous)', 0, INTACT, { fixed_snippet: 'pag', bug_snippet: 'x' }, 'pag pag'],
    ['DRIFTED', 'baseline', 'test_pattern matched 0 executed tests (test renamed, skipped, or removed)', 0, INTACT, { test_pattern: 'no such test' }],
    ['DRIFTED', 'baseline', 'test_pattern matched 0 executed tests (test renamed, skipped, or removed)', 0,
      "test('pager: next', { skip: true }, () => assert.equal(nextPage(1), 2));"],
    ['BROKEN_BASELINE', 'baseline', 'baseline test failed on current code', 1, "test('pager: next', () => assert.equal(nextPage(1), 99));"],
    // A valid `# fail 0` summary plus a nonzero exit, then an abrupt exit with no summary at all.
    ['ERROR', 'replay', 'mutated replay exited nonzero without a recorded test failure', 1, INTACT, { bug_snippet: 'process.exitCode = 1; return page + 1;' }],
    ['ERROR', 'replay', 'mutated replay exited nonzero without a recorded test failure', 0, INTACT, { bug_snippet: 'process.exit(1);' }],
  ];
  for (const [status, phase, reason, executed, body, over = {}, source = SOURCE] of cases) {
    r.write(TARGET, source);
    r.setTest(body);
    const before = treeState(r.repo);
    const { result, error, roots } = observeFs(t, () => r.replay(over));
    assert.equal(error, undefined);
    assert.ok(Number.isInteger(result.duration_ms) && result.duration_ms >= 0);
    assert.deepEqual(result, {
      id: 'off-by-one', title: 'Off by one in pager', file: TARGET, symbol: 'nextPage', test_file: TEST_FILE,
      status, phase, reason, duration_ms: result.duration_ms, executed, sandbox: 'none', fatal_cleanup: false,
    });
    assert.equal(roots.length, { patch: 0, baseline: 1, replay: 2 }[phase]);
    for (const root of roots) assert.equal(fs.existsSync(root), false, `leaked ${root}`);
    assert.deepEqual(treeState(r.repo), before);
  }
});

test('replay: the timeout is one combined budget, not one per phase', (t) => {
  // Either phase alone fits in the budget; together they cannot.
  const r = makeReplayRepo(t, "test('pager: next', async () => { await new Promise((done) => setTimeout(done, 3500)); assert.equal(nextPage(1), 2); });");
  const result = r.replay({}, { timeoutMs: 6_000 });
  assert.deepEqual([result.status, result.phase, result.executed, result.fatal_cleanup], ['TIMEOUT', 'replay', 0, false]);
  assert.equal(r.runs().length, 2);
});

test('replay: an expired budget is noticed after capture, materializing, env setup, each run, and each cleanup', (t) => {
  const timeout = (phase, executed = 0) => ({ status: 'TIMEOUT', phase, reason: BUDGET, executed, fatal_cleanup: false });
  const mkdtemps = () => fs.mkdtempSync.mock.callCount();
  const removals = () => fs.rmSync.mock.calls.filter((c) => path.basename(String(c.arguments[0])).startsWith('p000-ghost-replay-')).length;
  let envReads; // the caller env is read once per phase, while the child env is being built
  const cases = [
    // [clock jumps once this is true, expected outcome, test runs started, workspaces created, spec overrides]
    [() => fs.closeSync.mock.callCount() > 0, timeout('patch'), 0, 0],
    [() => fs.closeSync.mock.callCount() > 0, timeout('patch'), 0, 0, { fixed_snippet: 'not there' }],
    [() => mkdtemps() >= 1, timeout('baseline'), 0, 1],
    [() => envReads >= 1, timeout('baseline'), 0, 1],
    [(r) => r.runs().length >= 1, timeout('baseline', 1), 1, 1],
    [() => removals() >= 1, timeout('baseline', 1), 1, 1],
    [() => mkdtemps() >= 2, timeout('replay'), 1, 2],
    [() => envReads >= 2, timeout('replay'), 1, 2],
    [(r) => r.runs().length >= 2, timeout('replay', 1), 2, 2],
    [() => removals() >= 2, timeout('replay', 1), 2, 2],
  ];
  for (const [expired, expected, runs, workspaces, over] of cases) {
    const r = makeReplayRepo(t);
    const realNow = Date.now;
    envReads = 0;
    const env = Object.defineProperty({ ...r.env }, 'LANG', { enumerable: true, get: () => { envReads++; return 'C'; } });
    const { result, error, roots } = observeFs(t, () => {
      mock.method(fs, 'closeSync');
      mock.method(Date, 'now', () => realNow() + (expired(r) ? 3_600_000 : 0));
      return r.replay(over, { env });
    });
    assert.equal(error, undefined);
    assert.deepEqual(outcomeOf(result), expected);
    assert.equal(r.runs().length, runs, 'an expired budget must never start a test run');
    assert.equal(roots.length, workspaces);
    for (const root of roots) assert.equal(fs.existsSync(root), false, `leaked ${root}`);
  }
});

test('replay: test_pattern is parsed exactly like Node 22 --test-name-pattern', (t) => {
  const r = makeReplayRepo(t);
  for (const [pattern, name] of [['/api/', 'api'], ['/api/i', 'API'], ['/api/v1', '/api/v1'], ['/api\u2028v/ii', '/api\u2028v/ii']]) {
    r.setTest(`test(${JSON.stringify(name)}, () => assert.equal(nextPage(1), 2));`);
    const result = r.replay({ test_pattern: pattern });
    assert.deepEqual([result.status, result.executed], ['PROTECTED', 1], JSON.stringify(pattern));
  }
  for (const pattern of ['/api/ii', '[']) {
    for (const run of [() => r.replay({ test_pattern: pattern }), () => r.replayAll([spec({ test_pattern: pattern })])]) {
      const seen = observeFs(t, run);
      assert.ok(seen.error instanceof SyntaxError, pattern);
      assert.equal(seen.roots.length, 0);
    }
  }
});

test('replay: phases share nothing, and secrets and the caller PATH stay out', (t) => {
  const r = makeReplayRepo(t, `fs.writeFileSync('marker.txt', 'x');
fs.writeFileSync('lib/pager.mjs', 'scribble');
fs.writeFileSync('tests/pager.test.mjs', 'scribble');
${INTACT}`, `{
  cwd: process.cwd(), tmp: process.env.TMPDIR, marker: fs.existsSync('marker.txt'), target: fs.readFileSync('lib/pager.mjs', 'utf8'),
  hidden: ['.env', '.handoff'].filter((p) => fs.existsSync(p)), db: process.env.DATABASE_URL ?? null,
}`);
  r.write('.env', 'fixture\n');
  r.write('.handoff/ghosts/x.json', '{}\n');
  const hijacked = path.join(r.base, 'hijacked');
  const env = { ...fakeGitEnv(r, `touch '${hijacked}'\nexit 1`), DATABASE_URL: 'must-not-leak' };
  // Control: this PATH really does select the fake git.
  assert.throws(() => captureGhostWorkspaceSnapshot(r.repo, r.rootId, spec(), { env }), /git ls-files failed/);
  assert.equal(fs.existsSync(hijacked), true);
  fs.rmSync(hijacked);

  const { result, error, roots } = observeFs(t, () => r.replay({}, { env }));
  assert.equal(error, undefined);
  assert.equal(result.status, 'PROTECTED');
  assert.equal(fs.existsSync(hijacked), false);
  assert.deepEqual(r.runs(), [SOURCE, SOURCE.replace(FIXED, BUG)].map((target, i) => ({
    cwd: path.join(roots[i], 'work'), tmp: path.join(roots[i], 'tmp'), marker: false, target, hidden: [], db: null,
  })));
  assert.equal(fs.readFileSync(r.abs(TARGET), 'utf8'), SOURCE);
  assert.equal(fs.existsSync(r.abs('marker.txt')), false);
});

test('replay: entry points validate timeout, root, and sandbox up front, even for an empty batch', (t) => {
  const r = makeReplayRepo(t);
  const wrongRoot = { dev: r.rootId.dev, ino: r.rootId.ino + 1 };
  const entryPoints = [
    (rootId, opts) => replayGhostSpec(r.repo, rootId, spec(), opts),
    (rootId, opts) => replayGhostSpecs(r.repo, rootId, [], opts),
  ];
  for (const call of entryPoints) {
    for (const timeoutMs of [GHOST_MIN_TIMEOUT_MS - 1, GHOST_MAX_TIMEOUT_MS + 1, 1000.5, NaN, null, '5000']) {
      assert.throws(() => call(r.rootId, { sandbox: 'none', timeoutMs }), RangeError);
    }
    assert.throws(() => call(wrongRoot, { sandbox: 'none' }), /repository root changed/);
    assert.throws(() => call(r.rootId, { sandbox: 'bogus' }), /unknown sandbox mode/);
    // `auto` without srt fails closed, and no extra option can supply another adapter.
    withSrtBin(MISSING_SRT, () => {
      assert.throws(() => call(r.rootId), /requires the srt sandbox/);
      assert.throws(() => call(r.rootId, { adapter: { name: 'none' }, sandboxOpts: { srtBin: process.execPath } }), /requires the srt sandbox/);
    });
  }
  for (const specs of [undefined, null, {}, 'x', new Set()]) assert.throws(() => r.replayAll(specs), /specs must be an array/);
  assert.deepEqual(r.replayAll([]), { sandbox: 'none', aborted: false, abort_reason: null, results: [] });
  assert.deepEqual(r.runs(), []);
});

test('replay: a batch runs every spec in order, with the default timeout', (t) => {
  const r = makeReplayRepo(t);
  const specs = [spec({ id: 'a' }), spec({ id: 'b', test_pattern: 'no such test' }), spec({ id: 'c' })];
  const batch = replayGhostSpecs(r.repo, r.rootId, specs, { sandbox: 'none' });
  assert.deepEqual(batch, { sandbox: 'none', aborted: false, abort_reason: null, results: batch.results });
  assert.deepEqual(batch.results.map((x) => [x.id, x.status]), [['a', 'PROTECTED'], ['b', 'DRIFTED'], ['c', 'PROTECTED']]);
});

const KILLER_BATCH = [spec({ id: 'killer', bug_snippet: KILL_SUPERVISOR_BUG }), spec({ id: 'never-runs' })];

function assertAborted(batch, sandbox, phase) {
  const [first] = batch.results;
  assert.deepEqual(batch, { sandbox, aborted: true, abort_reason: first.reason, results: [first] });
  assert.deepEqual([first.id, first.status, first.phase, first.fatal_cleanup, first.sandbox], ['killer', 'ERROR', phase, true, sandbox]);
  assert.match(first.reason, /^watchdog supervisor exited SIGKILL before confirming termination/);
  return first;
}

test('replay: a killed watchdog supervisor aborts the batch, even when the budget has expired too', (t) => {
  for (const expired of [false, true]) {
    const r = makeReplayRepo(t);
    const realNow = Date.now;
    const { result, error, roots } = observeFs(t, () => {
      if (expired) mock.method(Date, 'now', () => realNow() + (r.runs().length >= 2 ? 3_600_000 : 0));
      return r.replayAll(KILLER_BATCH);
    });
    assert.equal(error, undefined);
    assertAborted(result, 'none', 'replay');
    assert.equal(r.runs().length, 2, 'spec #2 must never run');
    assert.equal(roots.length, 2);
  }
});

test('replay: a failed workspace removal never hides an unconfirmed process cleanup', (t) => {
  const r = makeReplayRepo(t);
  const { result, error, roots } = observeFs(t, () => r.replayAll(KILLER_BATCH), { rmSync: stuckRm('p000-ghost-replay-', 1) });
  assert.equal(error, undefined);
  const first = assertAborted(result, 'none', 'replay');
  assert.ok(first.reason.endsWith(`; workspace cleanup of ${roots[1]} failed: injected p000-ghost-replay- removal failure`), first.reason);
  assert.equal(fs.existsSync(roots[1]), true);
  assert.equal(r.runs().length, 2);
});

test('replay: a failed workspace removal alone is a non-fatal ERROR; with an exception, both are reported', (t) => {
  const r = makeReplayRepo(t);
  for (const [allow, phase] of [[0, 'baseline'], [1, 'replay']]) {
    const { result, roots } = observeFs(t, () => r.replay(), { rmSync: stuckRm('p000-ghost-replay-', allow) });
    assert.deepEqual(outcomeOf(result), {
      status: 'ERROR', phase, reason: `workspace cleanup of ${roots.at(-1)} failed: injected p000-ghost-replay- removal failure`,
      executed: 1, fatal_cleanup: false,
    });
  }

  // A NUL byte in an allowlisted variable makes the srt launch path throw before anything is spawned.
  const env = { ...r.env, LANG: 'a\0b' };
  const run = () => withSrtBin(fakeSrt(r, 'exit 1'), () => r.replay({}, { sandbox: 'srt', env }));
  const clean = observeFs(t, run);
  assert.match(clean.error.message, /^invalid environment entry/);
  assertNoLeak(clean);
  const stuck = observeFs(t, run, { rmSync: stuckRm('p000-ghost-replay-') });
  assert.ok(stuck.error instanceof AggregateError);
  assert.deepEqual(stuck.error.errors.map((e) => e.message), [clean.error.message, 'injected p000-ghost-replay- removal failure']);
  assert.ok(stuck.error.message.includes(stuck.roots[0]));
});

test('replay: the srt adapter launches the sandbox binary for both phases', (t) => {
  const r = makeReplayRepo(t);
  const launches = path.join(r.base, 'launches');
  // Pass-through stand-in: drops `--settings <file>` and runs the rest, without confining anything.
  const bin = fakeSrt(r, `echo x >> '${launches}'\nshift 2\nexec "$@"`);
  const result = withSrtBin(bin, () => r.replay({}, { sandbox: 'srt' }));
  assert.deepEqual([result.status, result.sandbox, result.executed], ['PROTECTED', 'srt', 1]);
  assert.equal(fs.readFileSync(launches, 'utf8'), 'x\nx\n');
});

test('replay: trailing exit-handler output hides the TAP summary and is an ERROR, never DRIFTED', (t) => {
  const r = makeReplayRepo(t);
  // The handler prints either only once the bug is back (baseline stays readable) or on every run.
  for (const [phase, guard] of [['replay', 'if (nextPage(1) !== 2) '], ['baseline', '']]) {
    r.setTest(`process.on('exit', () => { ${guard}console.log('cleanup complete'); });\n${WEAKENED}`);
    assert.deepEqual(outcomeOf(r.replay()), {
      status: 'ERROR', phase, executed: 0, fatal_cleanup: false,
      reason: phase === 'replay' ? 'mutated replay output missing valid TAP summary' : 'baseline test output missing valid TAP summary',
    });
  }
});

test('runSandboxed srt: preserveProxyEnv: false keeps the proxy variables srt sets out of the command and of ghost replays', (t) => {
  const r = makeReplayRepo(t, INTACT, 'Object.fromEntries(Object.entries(process.env).filter(([k]) => /proxy/i.test(k)))');
  const bin = fakeSrt(r, 'shift 2\nexport HTTP_PROXY=http://proxy.invalid NO_PROXY=localhost all_proxy=http://proxy.invalid\nexec "$@"');
  const adapter = { name: 'srt', bin, settingsPath: DEFAULT_SRT_SETTINGS };
  const childEnv = { PATH: process.env.PATH, KEPT: 'yes' };
  const run = (opts) => {
    const res = runSandboxed(adapter, process.execPath, ['-p', 'JSON.stringify(process.env)'], { cwd: r.base, timeoutMs: 30_000, ...opts });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };
  const proxies = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => /^(?:https?|no|all)_proxy$/i.test(k)));

  for (const opts of [{}, { preserveProxyEnv: true }]) {
    const seen = run({ env: childEnv, ...opts });
    assert.deepEqual([seen.HTTP_PROXY, seen.NO_PROXY, seen.all_proxy, seen.KEPT], ['http://proxy.invalid', 'localhost', 'http://proxy.invalid', 'yes']);
  }
  const scrubbed = run({ env: childEnv, preserveProxyEnv: false });
  assert.deepEqual([proxies(scrubbed), scrubbed.KEPT], [{}, 'yes']);
  // An env equal to the sanitized parent env normally skips the trampoline; opting out must still go through it.
  const parentEnv = { ...childEnv, TMPDIR: TMP_BASE };
  const same = withParentEnv(parentEnv, () => {
    assert.deepEqual(sanitizedChildEnv(), parentEnv);
    return observeFs(t, () => run({ env: sanitizedChildEnv(), preserveProxyEnv: false }));
  });
  assert.equal(same.error, undefined);
  assert.deepEqual([proxies(same.result), same.result.KEPT], [{}, 'yes']);
  assert.deepEqual(same.calls.writeFileSync.map((c) => JSON.parse(c.arguments[1]).env), [parentEnv], 'only the synthetic env reaches disk');

  const result = withSrtBin(bin, () => r.replay({}, { sandbox: 'srt' }));
  assert.deepEqual([result.status, result.sandbox], ['PROTECTED', 'srt']);
  assert.deepEqual(r.runs(), [{}, {}], 'baseline and replay');
});

test('runSandboxed: preserveProxyEnv: false without an explicit env throws before anything is written', (t) => {
  for (const adapter of [{ name: 'srt', bin: MISSING_SRT, settingsPath: DEFAULT_SRT_SETTINGS }, { name: 'none' }]) {
    for (const env of [undefined, null]) {
      const { error, calls } = observeFs(t, () => runSandboxed(adapter, process.execPath, ['-e', '0'], { env, preserveProxyEnv: false }));
      assert.equal(error?.message, 'preserveProxyEnv: false requires an explicit scrubbed env object');
      assert.deepEqual([calls.mkdtempSync, calls.writeFileSync], [[], []]);
    }
  }
});

test('runSandboxed srt: a failed env-dir removal keeps ECLEANUP, and is still thrown on its own', (t) => {
  const r = makeRepo(t);
  const run = (bin) => () => runSandboxed({ name: 'srt', bin, settingsPath: DEFAULT_SRT_SETTINGS }, process.execPath, ['-e', '0'], {
    cwd: r.base, env: { PATH: process.env.PATH }, timeoutMs: 30_000,
  });
  const rmSync = stuckRm('p000-srt-env-');
  const removal = 'injected p000-srt-env- removal failure';

  const killed = observeFs(t, run(fakeSrt(r, 'kill -9 "$PPID"')), { rmSync });
  assert.equal(killed.error, undefined);
  assert.equal(killed.result.error.code, 'ECLEANUP');
  assert.match(killed.result.error.message, /^watchdog supervisor exited SIGKILL/);
  assert.ok(killed.result.error.message.endsWith(`; isolated-env cleanup of ${killed.roots[0]} also failed: ${removal}`));

  assert.equal(observeFs(t, run(fakeSrt(r, 'exit 0')), { rmSync }).error?.message, removal);

  const boom = err('ENOSPC', 'injected disk full');
  const writeFileSync = () => { throw boom; };
  const bin = fakeSrt(r, 'exit 0');
  const failed = observeFs(t, run(bin), { writeFileSync });
  assert.equal(failed.error, boom);
  assert.equal(fs.existsSync(failed.roots[0]), false);
  const both = observeFs(t, run(bin), { writeFileSync, rmSync });
  assert.ok(both.error instanceof AggregateError);
  assert.deepEqual(both.error.errors.map((e) => e.message), [boom.message, removal]);
  assert.ok(both.error.message.includes(both.roots[0]));
});

test('replay: under srt, ECLEANUP plus a failed env-dir removal aborts the batch with both reasons', (t) => {
  const r = makeReplayRepo(t);
  const bin = fakeSrt(r, 'kill -9 "$PPID"');
  const { result, error, roots } = observeFs(t, () => withSrtBin(bin, () => r.replayAll(KILLER_BATCH, { sandbox: 'srt' })), {
    rmSync: stuckRm('p000-srt-env-'),
  });
  assert.equal(error, undefined);
  const first = assertAborted(result, 'srt', 'baseline');
  const envDir = roots.find((root) => path.basename(root).startsWith('p000-srt-env-'));
  assert.ok(first.reason.endsWith(`; isolated-env cleanup of ${envDir} also failed: injected p000-srt-env- removal failure`), first.reason);
  assert.equal(roots.length, 2, 'one workspace and one env dir: spec #2 never started');
  assert.deepEqual(r.runs(), []);
});
