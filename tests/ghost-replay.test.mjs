// Deterministic ghost replay tests: pure helpers, snapshots of throwaway Git repos in os.tmpdir(), and workspaces
// materialized in /tmp. Zero network.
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
  parseNodeTapExecuted, resolveGhostSandbox,
} from '../lib/ghost-replay.mjs';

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
    [0, NO_SUMMARY, 'DRIFTED', drifted, 0],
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
    [0, NO_SUMMARY, 'DRIFTED', drifted, 0],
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
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env });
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
