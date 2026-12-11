// Pluggable OS sandbox adapter — zero dependencies (Node.js >= 22 built-ins only).
// Adapters: `srt` (Anthropic sandbox-runtime, macOS/Linux) and `none`. Future: docker, wsl2.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_SRT_SETTINGS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'srt', 'srt-settings.example.json');
const MODES = ['auto', 'srt', 'none'];
const MAX_BUFFER = 64 * 1024 * 1024;
const NODE_BIN = process.execPath;

function firstLine(s) {
  return (s ?? '').trim().split('\n')[0] || 'unknown error';
}

// Loader / preload variables that can inject code into a Node, shell, Python, or dynamically linked child.
const LOADER_ENV_VARS = new Set([
  'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH',
  'BASH_ENV', 'ENV', 'PYTHONSTARTUP',
]);

// Shallow copy of baseEnv without loader/preload variables (win32 env names are case-insensitive).
export function sanitizedChildEnv(baseEnv = process.env) {
  const out = { ...baseEnv };
  for (const k of Object.keys(out)) {
    if (LOADER_ENV_VARS.has(process.platform === 'win32' ? k.toUpperCase() : k)) delete out[k];
  }
  return out;
}

// True when `env` is exactly the env a sanitized launcher would get anyway (nothing caller-specific to isolate).
function isSanitizedParentEnv(env) {
  const base = sanitizedChildEnv();
  const keys = Object.keys(env);
  return keys.length === Object.keys(base).length && keys.every((k) => Object.hasOwn(base, k) && env[k] === base[k]);
}

// Supervisor stdin: [4-byte BE cfg length][cfg JSON][raw child stdin]. Config travels over stdin (never argv: no ARG_MAX, no `ps` leak).
// cfg.env is applied ONLY to the inner child; the supervisor itself always runs with a loader-sanitized parent env.
// Exported for tests only (drives the supervisor directly to simulate an unkillable process group).
export const WATCHDOG_DRIVER = `
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');
const stdinBuf = fs.readFileSync(0);
if (stdinBuf.length < 4) throw new Error('watchdog config header missing');
const cfgLen = stdinBuf.readUInt32BE(0);
if (4 + cfgLen > stdinBuf.length) throw new Error('watchdog config header truncated');
const cfg = JSON.parse(stdinBuf.subarray(4, 4 + cfgLen).toString('utf8'));
const input = stdinBuf.subarray(4 + cfgLen);
const posix = process.platform !== 'win32';
// ESRCH = already gone. EPERM = macOS killpg partial failure (e.g. a zombie/exiting member); signal still reaches
// permitted members, so never let it crash the supervisor (that would lose the ETIMEDOUT verdict).
const KILL_OK = new Set(['ESRCH', 'EPERM']);
let winKillConfirmed = false;
let winTreeKillFailed = false;
const killGroup = (pid) => {
  if (!pid) return;
  if (posix) {
    try { process.kill(-pid, 'SIGKILL'); } catch (err) { if (!KILL_OK.has(err.code)) throw err; }
    try { process.kill(pid, 'SIGKILL'); } catch (err) { if (!KILL_OK.has(err.code)) throw err; }
  } else {
    try {
      const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      // taskkill exits 0 (tree terminated) or 128 (already exited). Once a tree kill fails, a later 128 after
      // killing the parent PID alone does NOT prove descendants died — keep winKillConfirmed false → ECLEANUP.
      if (!r.error && (r.status === 0 || (r.status === 128 && !winTreeKillFailed))) {
        winKillConfirmed = true;
      } else {
        winTreeKillFailed = true;
      }
    } catch (err) {
      winTreeKillFailed = true;
      if (err.code !== 'ENOENT') throw err;
    }
    try { process.kill(pid, 'SIGKILL'); } catch (err) { if (!KILL_OK.has(err.code)) throw err; }
  }
};
const groupAlive = (pid) => {
  if (!pid) return false;
  if (!posix) return !winKillConfirmed;
  try { process.kill(-pid, 0); return true; } catch (err) {
    if (err.code === 'ESRCH') return false;
    if (err.code === 'EPERM') return true;
    throw err;
  }
};
const waitGroupGone = (pid, cb) => {
  const deadline = Date.now() + 1500;
  const poll = () => {
    if (!groupAlive(pid)) return cb(true);
    if (Date.now() >= deadline) return cb(false);
    killGroup(pid);
    setTimeout(poll, 10);
  };
  poll();
};
const outChunks = [];
const errChunks = [];
let outBytes = 0;
let errBytes = 0;
let timedOut = false;
let overflow = false;
let settled = false;
let finishingKill = false;
let forceDoneTimer = null;
const child = spawn(cfg.cmd, cfg.args, {
  cwd: cfg.cwd, detached: posix, stdio: ['pipe', 'pipe', 'pipe'], shell: false, ...(cfg.env ? { env: cfg.env } : {}),
});
const done = (meta, outBuf, errBuf) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  if (forceDoneTimer) clearTimeout(forceDoneTimer);
  const metaBuf = Buffer.from(JSON.stringify(meta), 'utf8');
  const hdr = Buffer.allocUnsafe(12);
  hdr.writeUInt32BE(metaBuf.length, 0);
  hdr.writeUInt32BE(outBuf.length, 4);
  hdr.writeUInt32BE(errBuf.length, 8);
  process.stdout.write(Buffer.concat([hdr, metaBuf, outBuf, errBuf]), () => process.exit(0));
};
const finishKilled = (code, signal) => {
  if (finishingKill || settled) return;
  finishingKill = true;
  child.stdout.destroy();
  child.stderr.destroy();
  killGroup(child.pid);
  waitGroupGone(child.pid, (gone) => {
    const outBuf = Buffer.concat(outChunks);
    const errBuf = Buffer.concat(errChunks);
    const cause = timedOut
      ? 'step timed out after ' + cfg.timeoutMs + 'ms'
      : 'step output exceeded maxBuffer';
    const error = !gone
      ? { code: 'ECLEANUP', message: cause + ' — watchdog could not confirm process group termination (group still alive)' }
      : timedOut
        ? { code: 'ETIMEDOUT', message: cause }
        : { code: 'ENOBUFS', message: cause };
    done({ status: null, signal: timedOut ? 'SIGKILL' : signal, error }, outBuf, errBuf);
  });
};
const triggerKill = () => {
  killGroup(child.pid);
  if (!forceDoneTimer) forceDoneTimer = setTimeout(() => finishKilled(null, 'SIGKILL'), 1500);
};
const timer = setTimeout(() => {
  timedOut = true;
  triggerKill();
}, cfg.timeoutMs);
const onCancel = (sig) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  if (forceDoneTimer) clearTimeout(forceDoneTimer);
  child.stdout.destroy();
  child.stderr.destroy();
  killGroup(child.pid);
  const code = sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143;
  waitGroupGone(child.pid, () => process.exit(code));
};
process.on('SIGINT', () => onCancel('SIGINT'));
process.on('SIGTERM', () => onCancel('SIGTERM'));
process.on('SIGHUP', () => onCancel('SIGHUP'));
const collect = (chunks, lenSetter, lenGetter) => (chunk) => {
  if (overflow || timedOut) return;
  const next = lenGetter() + chunk.length;
  if (next > cfg.maxBuffer) {
    overflow = true;
    triggerKill();
    return;
  }
  lenSetter(next);
  chunks.push(chunk);
};
child.stdout.on('data', collect(outChunks, (n) => { outBytes = n; }, () => outBytes));
child.stderr.on('data', collect(errChunks, (n) => { errBytes = n; }, () => errBytes));
child.stdin.on('error', (err) => {
  if (!['EPIPE', 'ENOENT', 'ECONNRESET', 'ERR_STREAM_DESTROYED'].includes(err.code)) throw err;
});
if (input.length) child.stdin.write(input);
child.stdin.end();
child.on('error', (err) => done(
  { status: null, signal: null, error: { code: err.code ?? null, message: err.message } },
  Buffer.alloc(0),
  Buffer.alloc(0),
));
child.on('exit', (code, signal) => {
  if (timedOut || overflow) finishKilled(code, signal);
});
child.on('close', (code, signal) => {
  if (timedOut || overflow) {
    finishKilled(code, signal);
    return;
  }
  const outBuf = Buffer.concat(outChunks);
  const errBuf = Buffer.concat(errChunks);
  // Normal exit: a background worker left in the supervised process group (POSIX) is reaped before the step is
  // reported as finished. Empty group (or win32) completes immediately with zero extra delay.
  if (!posix || !groupAlive(child.pid)) {
    done({ status: code, signal, error: null }, outBuf, errBuf);
    return;
  }
  clearTimeout(timer);
  killGroup(child.pid);
  waitGroupGone(child.pid, (gone) => done(
    gone
      ? { status: code, signal, error: null }
      : { status: code, signal, error: { code: 'ECLEANUP', message: 'step exited but watchdog could not confirm detached process group termination (background worker still alive)' } },
    outBuf,
    errBuf,
  ));
});
`;

// Runs a CLI step synchronously in its own process group so watchdog timeouts SIGKILL the entire tree (no orphan workers).
// Uses raw binary framing so stdout/stderr up to maxBuffer never inflate via JSON escaping, with an outer supervisor deadline.
export function runWithGroupWatchdog(cmd, args, { cwd, env, input = '', timeoutMs, maxBuffer = MAX_BUFFER }) {
  // The inner child always gets an explicit env (caller-supplied, else the full parent env — Builder/Reviewer CLIs keep
  // proxy/CA settings) because the supervisor itself runs with loader/preload variables stripped.
  const cfgBuf = Buffer.from(JSON.stringify({ cmd, args, cwd, timeoutMs, maxBuffer, env: env ?? { ...process.env } }), 'utf8');
  const hdr = Buffer.allocUnsafe(4);
  hdr.writeUInt32BE(cfgBuf.length, 0);
  const inputBuf = Buffer.isBuffer(input) ? input : Buffer.from(input ?? '', 'utf8');
  const supInput = Buffer.concat([hdr, cfgBuf, inputBuf]);
  // Hold runner exit on terminal signals until the watchdog supervisor finishes SIGKILLing the child process group.
  let receivedSig = null;
  const holdSig = (sig) => { receivedSig = sig; };
  const sigs = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const sig of sigs) process.on(sig, holdSig);
  let sup;
  try {
    // The supervisor never sees caller env, and never inherits NODE_OPTIONS / preload variables from the parent either
    // (caller env reaches the inner child only, via the stdin config).
    sup = spawnSync(NODE_BIN, ['-e', WATCHDOG_DRIVER], {
      cwd, env: sanitizedChildEnv(), input: supInput, maxBuffer: maxBuffer * 2 + 64 * 1024, shell: false, timeout: timeoutMs + 5000, killSignal: 'SIGKILL',
    });
  } finally {
    for (const sig of sigs) process.off(sig, holdSig);
  }
  const supErrText = Buffer.isBuffer(sup.stderr) ? sup.stderr.toString('utf8') : (sup.stderr ?? '');
  if (sup.status === 130 || sup.status === 143 || sup.status === 129 || receivedSig) {
    const sig = receivedSig ?? (sup.status === 130 ? 'SIGINT' : sup.status === 129 ? 'SIGHUP' : 'SIGTERM');
    process.kill(process.pid, sig);
  }
  if (sup.error?.code === 'ETIMEDOUT') {
    const err = Object.assign(
      new Error(`step timed out after ${timeoutMs}ms — watchdog supervisor timed out before confirming process group termination`),
      { code: 'ECLEANUP' },
    );
    return { status: null, signal: 'SIGKILL', stdout: '', stderr: supErrText, error: err };
  }
  if (sup.error) {
    // Once the supervisor process started (sup.pid), any spawnSync error (e.g. ENOBUFS) means termination was unconfirmed.
    const err = sup.pid
      ? Object.assign(new Error(`watchdog supervisor error before confirming termination (${sup.error.code ?? 'ERR'}): ${sup.error.message}`), { code: 'ECLEANUP' })
      : sup.error;
    return { status: null, signal: sup.signal ?? null, stdout: '', stderr: supErrText, error: err };
  }
  if (sup.status !== 0) {
    const err = Object.assign(
      new Error(`watchdog supervisor exited ${sup.status ?? sup.signal ?? 'unknown'} before confirming termination: ${firstLine(supErrText)}`),
      { code: 'ECLEANUP' },
    );
    return { status: null, signal: sup.signal ?? null, stdout: '', stderr: supErrText, error: err };
  }
  const raw = Buffer.isBuffer(sup.stdout) ? sup.stdout : Buffer.from(sup.stdout ?? '', 'utf8');
  if (raw.length < 12) {
    const err = Object.assign(new Error('watchdog output truncated before confirming termination'), { code: 'ECLEANUP' });
    return { status: null, signal: null, stdout: '', stderr: supErrText, error: err };
  }
  const metaLen = raw.readUInt32BE(0);
  const outLen = raw.readUInt32BE(4);
  const errLen = raw.readUInt32BE(8);
  if (12 + metaLen + outLen + errLen !== raw.length) {
    const err = Object.assign(new Error('watchdog frame length mismatch before confirming termination'), { code: 'ECLEANUP' });
    return { status: null, signal: null, stdout: '', stderr: supErrText, error: err };
  }
  try {
    const meta = JSON.parse(raw.subarray(12, 12 + metaLen).toString('utf8'));
    const outStart = 12 + metaLen;
    const stdout = raw.subarray(outStart, outStart + outLen).toString('utf8');
    const stderr = raw.subarray(outStart + outLen, outStart + outLen + errLen).toString('utf8');
    const err = meta.error ? Object.assign(new Error(meta.error.message || 'step failed'), { code: meta.error.code }) : null;
    return { status: meta.status, signal: meta.signal, stdout, stderr, error: err };
  } catch (parseErr) {
    const err = Object.assign(new Error(`watchdog output malformed before confirming termination: ${parseErr.message}`), { code: 'ECLEANUP' });
    return { status: null, signal: null, stdout: '', stderr: supErrText, error: err };
  }
}

export function hasBinary(bin) {
  if (!bin) return false;
  if (bin.includes('/') || bin.includes(path.sep)) {
    // Explicit path: must be an executable regular file (directories / 0o644 files never pass), matching lib/doctor.mjs.
    try {
      const st = fs.statSync(bin);
      if (!st.isFile()) return false;
      if (process.platform !== 'win32') fs.accessSync(bin, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  const res = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

export function resolveSandbox(mode = 'auto', { srtBin = process.env.PROJECT000_SRT_BIN || 'srt', settingsPath = DEFAULT_SRT_SETTINGS } = {}) {
  if (!MODES.includes(mode)) throw new Error(`unknown sandbox mode "${mode}" (supported adapters: ${MODES.join(', ')})`);
  if (mode === 'none') return { name: 'none', available: true, settingsPath: null };

  const binOk = hasBinary(srtBin);
  const settingsOk = fs.existsSync(settingsPath);
  if (mode === 'srt') {
    if (!binOk) throw new Error(`--sandbox srt requested but srt binary not found: ${srtBin}`);
    if (!settingsOk) throw new Error(`--sandbox srt requested but settings file not found: ${settingsPath}`);
    return { name: 'srt', bin: srtBin, available: true, settingsPath };
  }

  // auto
  if (process.platform !== 'win32' && binOk && settingsOk) return { name: 'srt', bin: srtBin, available: true, settingsPath };
  const fallbackReason =
    process.platform === 'win32' ? 'srt is not supported on win32' : !binOk ? `srt binary not found: ${srtBin}` : `srt settings file not found: ${settingsPath}`;
  return { name: 'none', available: true, settingsPath: null, fallbackReason };
}

const hasTimeout = (ms) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0;

// Executed INSIDE `srt` when a caller supplies `env`: reads env + command from a 0o600 temp file so neither `srt`
// (which is `#!/usr/bin/env node`) nor its process argv ever see caller env values (including NODE_OPTIONS or secrets).
const SRT_ENV_TRAMPOLINE = `
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const cfgPath = process.argv[1];
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
try { fs.unlinkSync(cfgPath); } catch (err) {
  if (!['ENOENT', 'EACCES', 'EPERM', 'EROFS'].includes(err.code)) throw err;
}
const merged = { ...cfg.env };
for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NO_PROXY', 'no_proxy', 'ALL_PROXY', 'all_proxy']) {
  if (process.env[k] !== undefined && !(k in merged)) merged[k] = process.env[k];
}
const r = spawnSync(cfg.cmd, cfg.args, { env: merged, stdio: 'inherit', shell: false });
if (r.error) { console.error(r.error.message); process.exit(127); }
if (r.signal) { process.kill(process.pid, r.signal); process.exit(128); }
process.exit(r.status ?? 1);
`;

function sanitizeEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    const val = String(v);
    if (!k || k.includes('=') || k.includes('\0') || val.includes('\0')) {
      throw new Error(`invalid environment entry for key "${k}"`);
    }
    out[k] = val;
  }
  return out;
}

function runSrtWithIsolatedEnv(adapter, innerCmd, innerArgs, { cwd, env, input, timeoutMs, maxBuffer }) {
  const cleanEnv = sanitizeEnv(env);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-srt-env-'));
  const cfgPath = path.join(tmpDir, 'env.json');
  try {
    fs.writeFileSync(cfgPath, JSON.stringify({ cmd: innerCmd, args: innerArgs, env: cleanEnv }), { mode: 0o600 });
    const argv = ['--settings', adapter.settingsPath, NODE_BIN, '-e', SRT_ENV_TRAMPOLINE, cfgPath];
    const launcherEnv = sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(adapter.bin, argv, { cwd, env: launcherEnv, input, timeoutMs, maxBuffer });
    return spawnSync(adapter.bin, argv, { cwd, env: launcherEnv, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function resolveSrtShell() {
  // Match `srt`'s shell preference (bash on Linux / macOS when available) so Bash syntax works even if /bin/sh is Dash.
  if (hasBinary('/bin/bash')) return '/bin/bash';
  if (hasBinary('bash')) return 'bash';
  return '/bin/sh';
}

// Env policy for both runners: the watchdog supervisor and the `srt` launcher always run with loader/preload variables
// stripped. No caller `env` → the command gets that same sanitized parent env. A caller `env` applies ONLY to the
// sandboxed command (srt: via the isolated-env trampoline) — unless it already equals the sanitized parent env, in which
// case there is nothing to isolate and `srt` keeps its plain argv with no env file written to disk.
const srtNeedsIsolatedEnv = (env) => env !== undefined && !isSanitizedParentEnv(env);

// Runs an executable + argv array (never through a shell). A positive timeoutMs runs it under the process-group watchdog.
export function runSandboxed(adapter, command, args, { cwd, env, input, timeoutMs, maxBuffer = MAX_BUFFER } = {}) {
  if (adapter.name === 'srt') {
    if (srtNeedsIsolatedEnv(env)) return runSrtWithIsolatedEnv(adapter, command, args, { cwd, env, input, timeoutMs, maxBuffer });
    const argv = ['--settings', adapter.settingsPath, command, ...args];
    const launcherEnv = sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(adapter.bin, argv, { cwd, env: launcherEnv, input, timeoutMs, maxBuffer });
    return spawnSync(adapter.bin, argv, { cwd, env: launcherEnv, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  if (adapter.name === 'none') {
    const childEnv = env ?? sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(command, args, { cwd, env: childEnv, input, timeoutMs, maxBuffer });
    return spawnSync(command, args, { cwd, env: childEnv, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  throw new Error(`unsupported sandbox adapter: ${adapter.name}`);
}

// Runs a user-supplied shell command string (e.g. --test-cmd "npm test"). A positive timeoutMs runs it under the watchdog.
export function runSandboxedShell(adapter, shellCmd, { cwd, env, timeoutMs, maxBuffer = MAX_BUFFER } = {}) {
  if (adapter.name === 'srt') {
    if (srtNeedsIsolatedEnv(env)) return runSrtWithIsolatedEnv(adapter, resolveSrtShell(), ['-c', shellCmd], { cwd, env, timeoutMs, maxBuffer });
    const argv = ['--settings', adapter.settingsPath, '-c', shellCmd];
    const launcherEnv = sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(adapter.bin, argv, { cwd, env: launcherEnv, timeoutMs, maxBuffer });
    return spawnSync(adapter.bin, argv, { cwd, env: launcherEnv, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  if (adapter.name === 'none') {
    const [cmd, argv] = process.platform === 'win32' ? ['cmd', ['/c', shellCmd]] : ['sh', ['-c', shellCmd]];
    const childEnv = env ?? sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(cmd, argv, { cwd, env: childEnv, timeoutMs, maxBuffer });
    return spawnSync(cmd, argv, { cwd, env: childEnv, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  throw new Error(`unsupported sandbox adapter: ${adapter.name}`);
}
