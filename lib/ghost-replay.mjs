// Ghost replay building blocks — zero dependencies (Node.js >= 22 built-ins only).
// Strictly pure / read-only helpers: child env allowlist, fail-closed sandbox resolution, `node --test` TAP summary
// parsing, and outcome classification. Nothing here writes files or runs tests.
import { isLoaderEnvVar, resolveSandbox } from './sandbox.mjs';

export const GHOST_DEFAULT_TIMEOUT_MS = 30_000;
export const GHOST_MIN_TIMEOUT_MS = 1_000;
export const GHOST_MAX_TIMEOUT_MS = 300_000;
export const GHOST_STATUSES = Object.freeze(['PROTECTED', 'UNPROTECTED', 'DRIFTED', 'BROKEN_BASELINE', 'TIMEOUT', 'ERROR']);

// Positive allowlist: anything not named here (auth, API, DB, Git, proxy, NODE_TEST_CONTEXT, ...) never reaches a replay.
const GHOST_ENV_ALLOW = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'TMPDIR', 'TMP', 'TEMP', 'NO_COLOR', 'FORCE_COLOR', 'CI',
  'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH',
]);

export function buildGhostChildEnv(baseEnv = process.env, { tmpDir = null } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    // win32 env names are case-insensitive: emit one canonical spelling so `Path`/`PATH` or `Temp`/`TEMP` cannot coexist.
    const key = process.platform === 'win32' ? k.toUpperCase() : k;
    if (v === undefined || key === 'NODE_TEST_CONTEXT' || isLoaderEnvVar(k)) continue;
    if (GHOST_ENV_ALLOW.has(key)) out[key] = v;
  }
  if (typeof tmpDir === 'string' && tmpDir !== '') {
    out.TMPDIR = tmpDir;
    out.TMP = tmpDir;
    out.TEMP = tmpDir;
  }
  return out;
}

// Unlike resolveSandbox, `auto` never silently degrades to unsandboxed: replays execute deliberately re-broken code.
export function resolveGhostSandbox(mode = 'auto', opts = {}) {
  const adapter = resolveSandbox(mode, opts);
  if (mode === 'auto' && adapter.name !== 'srt') {
    throw new Error(
      `ghost replay requires the srt sandbox in --sandbox auto mode (${adapter.fallbackReason ?? 'srt unavailable'}); pass --sandbox none to opt into unsandboxed replay`,
    );
  }
  return adapter;
}

const TAP_COUNT_KEYS = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];
const TAP_SUMMARY_KEYS = new Set([...TAP_COUNT_KEYS, 'suites', 'duration_ms']);

const noTapSummary = () => ({ hasSummary: false, tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, executed: 0 });

// Reads ONLY the contiguous `# ` comment block that ends stdout, so earlier console output cannot pose as the summary.
// Other comments in that block (e.g. runner warnings) are ignored; a repeated summary key is ambiguous and rejected.
export function parseNodeTapExecuted(stdout) {
  const lines = String(stdout ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/g, '') // OSC sequences (never across lines: must not swallow the footer)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '') // CSI sequences
    .split('\n');
  let i = lines.length - 1;
  while (i >= 0 && lines[i].trim() === '') i--;

  const found = new Map();
  for (; i >= 0 && lines[i].startsWith('# '); i--) {
    const [, key, value] = /^# (\S*) ?(.*)$/.exec(lines[i]) ?? [];
    if (!TAP_SUMMARY_KEYS.has(key)) continue;
    if (found.has(key)) return noTapSummary();
    found.set(key, value);
  }

  const counts = {};
  for (const key of TAP_COUNT_KEYS) {
    const raw = found.get(key);
    if (raw === undefined || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return noTapSummary();
    counts[key] = Number(raw);
  }
  return { hasSummary: true, ...counts, executed: counts.pass + counts.fail };
}

// `baseline` = targeted tests on current code; `replay` = the same tests with the captured bug put back.
export function classifyGhostReplayOutcome({ phase, res, tap }) {
  if (phase !== 'baseline' && phase !== 'replay') {
    throw new Error(`unknown ghost replay phase "${phase}" (expected baseline or replay)`);
  }
  const outcome = (status, reason, executed = 0, fatal_cleanup = false) => ({ status, phase, reason, executed, fatal_cleanup });

  if (res?.error?.code === 'ECLEANUP') return outcome('ERROR', res.error.message || 'watchdog cleanup failed', 0, true);
  if (res?.error?.code === 'ETIMEDOUT') return outcome('TIMEOUT', res.error.message || 'ghost replay timed out');
  if (res?.error) return outcome('ERROR', res.error.message || 'spawn error');
  if (res?.status === null && res?.signal) return outcome('ERROR', `terminated by signal ${res.signal}`);

  if (phase === 'baseline') {
    if (res.status !== 0 || tap.fail > 0) return outcome('BROKEN_BASELINE', 'baseline test failed on current code', tap.executed);
    if (!tap.hasSummary || tap.executed < 1) {
      return outcome('DRIFTED', 'test_pattern matched 0 executed tests (test renamed, skipped, or removed)');
    }
    return outcome('BASELINE_OK', null, tap.executed);
  }

  // Only a recorded test failure proves protection; a bare nonzero exit (crash, cancellation) never does.
  if (tap.hasSummary && tap.fail >= 1) return outcome('PROTECTED', null, tap.executed);
  if (res.status !== 0) return outcome('ERROR', 'mutated replay exited nonzero without a recorded test failure', tap.executed);
  if (!tap.hasSummary || tap.executed < 1) return outcome('DRIFTED', 'mutated replay executed 0 tests');
  return outcome('UNPROTECTED', 'resurrected bug passed targeted tests', tap.executed);
}
