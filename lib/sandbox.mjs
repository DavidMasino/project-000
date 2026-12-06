// Pluggable OS sandbox adapter — zero dependencies (Node.js >= 22 built-ins only).
// Adapters: `srt` (Anthropic sandbox-runtime, macOS/Linux) and `none`. Future: docker, wsl2.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_SRT_SETTINGS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'srt', 'srt-settings.example.json');
const MODES = ['auto', 'srt', 'none'];
const MAX_BUFFER = 64 * 1024 * 1024;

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

// Runs an executable + argv array (never through a shell).
export function runSandboxed(adapter, command, args, { cwd, env, input, timeoutMs } = {}) {
  const opts = { cwd, env, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer: MAX_BUFFER, shell: false };
  if (adapter.name === 'srt') return spawnSync(adapter.bin, ['--settings', adapter.settingsPath, command, ...args], opts);
  if (adapter.name === 'none') return spawnSync(command, args, opts);
  throw new Error(`unsupported sandbox adapter: ${adapter.name}`);
}

// Runs a user-supplied shell command string (e.g. --test-cmd "npm test").
export function runSandboxedShell(adapter, shellCmd, { cwd, env, timeoutMs } = {}) {
  const opts = { cwd, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: MAX_BUFFER, shell: false };
  if (adapter.name === 'srt') return spawnSync(adapter.bin, ['--settings', adapter.settingsPath, '-c', shellCmd], opts);
  if (adapter.name === 'none') {
    return process.platform === 'win32' ? spawnSync('cmd', ['/c', shellCmd], opts) : spawnSync('sh', ['-c', shellCmd], opts);
  }
  throw new Error(`unsupported sandbox adapter: ${adapter.name}`);
}
