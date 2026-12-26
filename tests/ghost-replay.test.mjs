// Deterministic ghost replay helper tests: pure inputs only, zero test subprocesses, zero file writes, zero network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GHOST_DEFAULT_TIMEOUT_MS, GHOST_MAX_TIMEOUT_MS, GHOST_MIN_TIMEOUT_MS, GHOST_STATUSES,
  buildGhostChildEnv, classifyGhostReplayOutcome, parseNodeTapExecuted, resolveGhostSandbox,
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
