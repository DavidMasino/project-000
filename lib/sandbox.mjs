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

// True for loader/preload variable names (shared with brief `pass_env` validation; win32 env names are case-insensitive).
export function isLoaderEnvVar(name) {
  return LOADER_ENV_VARS.has(process.platform === 'win32' ? String(name).toUpperCase() : String(name));
}

// Secret-shaped env var names: a KEY / TOKEN / SECRET / PASSWORD / ... word bounded by `_` or the name's start/end.
const SECRET_ENV_RE = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|CREDENTIALS|AUTH|COOKIE)(?:$|_)/i;
const EXTRA_SECRET_VARS = new Set(['SSH_AUTH_SOCK', 'GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_CONFIG_PARAMETERS']);
const GIT_CONFIG_PAIR_RE = /^GIT_CONFIG_(KEY|VALUE)_(\d+)$/i;
const SENSITIVE_GIT_KEY_RE = /extraheader|credential|password|token|auth|secret|cookie|sslkey|askpass|sshcommand|proxy/i;
const SENSITIVE_GIT_VAL_RE = /\b(?:authorization|bearer|basic)\b|https?:\/\/[^/\s:@]+:[^/\s@]+@/i;

// Filter env-injected Git config pairs (`GIT_CONFIG_COUNT` + `GIT_CONFIG_KEY_<i>` + `GIT_CONFIG_VALUE_<i>`):
// drop credential/header-bearing entries and re-index surviving safe pairs densely so child `git` never crashes or leaks.
function scrubGitConfigEnv(out, allow, fold) {
  const keysByIdx = new Map();
  const valsByIdx = new Map();
  let countKey = null;
  for (const k of Object.keys(out)) {
    if (k.toUpperCase() === 'GIT_CONFIG_COUNT') {
      countKey = k;
      continue;
    }
    const m = k.match(GIT_CONFIG_PAIR_RE);
    if (!m) continue;
    const idx = Number(m[2]);
    if (m[1].toUpperCase() === 'KEY') keysByIdx.set(idx, { name: k, val: String(out[k] ?? '') });
    else valsByIdx.set(idx, { name: k, val: String(out[k] ?? '') });
  }
  if (countKey === null && !keysByIdx.size && !valsByIdx.size) return;
  const rawCount = countKey !== null ? Number(String(out[countKey]).trim()) : 0;
  const count = Number.isInteger(rawCount) && rawCount > 0 ? rawCount : 0;
  const kept = [];
  for (let i = 0; i < count; i++) {
    const kEnt = keysByIdx.get(i);
    const vEnt = valsByIdx.get(i);
    if (!kEnt) continue;
    const keyText = kEnt.val;
    const valText = vEnt?.val ?? '';
    const explicitlyAllowed = allow.has(fold(kEnt.name)) || (vEnt && allow.has(fold(vEnt.name)));
    if (!explicitlyAllowed && (SENSITIVE_GIT_KEY_RE.test(keyText) || SENSITIVE_GIT_VAL_RE.test(keyText) || SENSITIVE_GIT_VAL_RE.test(valText))) continue;
    kept.push([keyText, vEnt ? valText : null]);
  }
  if (countKey !== null) delete out[countKey];
  for (const { name } of keysByIdx.values()) delete out[name];
  for (const { name } of valsByIdx.values()) delete out[name];
  if (!kept.length) return;
  out.GIT_CONFIG_COUNT = String(kept.length);
  kept.forEach(([kVal, vVal], idx) => {
    out[`GIT_CONFIG_KEY_${idx}`] = kVal;
    if (vVal !== null) out[`GIT_CONFIG_VALUE_${idx}`] = vVal;
  });
}

// Env for Step 2 Local Fence children (`project000 check` + --test-cmd): sanitizedChildEnv() minus every secret-shaped
// variable, askpass/ssh-agent hook, and sensitive GIT_CONFIG_* entry not explicitly listed in allowEnv. Loader/preload
// variables are NEVER re-allowed.
export function scrubbedVerificationEnv(baseEnv = process.env, { allowEnv = [] } = {}) {
  const win = process.platform === 'win32';
  const fold = (k) => (win ? String(k).toUpperCase() : String(k));
  const allow = new Set(allowEnv.map(fold));
  const out = sanitizedChildEnv(baseEnv);
  scrubGitConfigEnv(out, allow, fold);
  for (const k of Object.keys(out)) {
    const folded = fold(k);
    if (allow.has(folded) || GIT_CONFIG_PAIR_RE.test(k) || k.toUpperCase() === 'GIT_CONFIG_COUNT') continue;
    if (SECRET_ENV_RE.test(k) || EXTRA_SECRET_VARS.has(folded.toUpperCase())) delete out[k];
  }
  return out;
}

// Env for the headless Builder (`claude -p`): the scrubbed verification env plus ONLY Claude's own auth/transport
// variables (when set). Prefer Keychain/OAuth login (`claude auth login`, zero API key in env) so Claude's own Bash
// subprocesses cannot inherit an exported ANTHROPIC_API_KEY.
const BUILDER_ENV_ALLOW = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'];
export function scrubbedBuilderEnv(baseEnv = process.env, { allowEnv = [] } = {}) {
  return scrubbedVerificationEnv(baseEnv, { allowEnv: [...allowEnv, ...BUILDER_ENV_ALLOW] });
}

// Env for the read-only Reviewer (`codex exec`, Step 3 + plan-review): a STRICT positive allowlist. Every variable not
// listed below is dropped (DATABASE_URL, AWS_*, GIT_CONFIG_*, ANTHROPIC_API_KEY, GITHUB_TOKEN, SSH_AUTH_SOCK, ...), so a
// prompt-injected Reviewer can never read host secrets out of its own environment. Only OS/locale/temp/proxy/CA basics
// plus OpenAI/Codex auth survive. `allowEnv` extras are folded case-insensitively on win32 and can NEVER re-allow a
// loader/preload variable.
const REVIEWER_BASE_ENV_ALLOW = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR', 'TMP', 'TEMP',
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'NO_COLOR', 'FORCE_COLOR', 'CI',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH',
];
const REVIEWER_AUTH_ENV_ALLOW = [
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG_ID', 'OPENAI_ORGANIZATION', 'OPENAI_PROJECT', 'CODEX_API_KEY', 'CODEX_HOME',
  'AZURE_OPENAI_API_KEY',
];
export function scrubbedReviewerEnv(baseEnv = process.env, { allowEnv = [] } = {}) {
  const win = process.platform === 'win32';
  const fold = (k) => (win ? String(k).toUpperCase() : String(k));
  const allow = new Set([...REVIEWER_BASE_ENV_ALLOW, ...REVIEWER_AUTH_ENV_ALLOW, ...allowEnv].map(fold));
  const out = {};
  for (const [k, v] of Object.entries(baseEnv ?? {})) {
    if (v === undefined || isLoaderEnvVar(k)) continue;
    if (allow.has(fold(k))) out[k] = v;
  }
  return out;
}

// ---- Minimal TOML key scanner for the project `.codex/config.toml` guard -------------------------------------------
// Keys are DECODED exactly as a TOML parser would (basic-string escapes \b \t \n \f \r \e \" \\ \xHH \uXXXX
// \UXXXXXXXX; literal strings verbatim), so an escaped spelling such as "mcp_servers" cannot hide a definition.
// Inline tables / arrays in values are walked for nested keys too. A key containing an invalid escape is AMBIGUOUS and
// refused outright. Lines that do not parse structurally (prose inside a multi-line string, multi-line array
// continuations) are still scanned for inline tables, so a parse disagreement only ever yields a refusal.
const TOML_BARE_KEY_CHAR = /[A-Za-z0-9_-]/;
const TOML_SIMPLE_ESCAPES = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
class TomlScanError extends Error {}
class TomlAmbiguousKey extends Error {}

function tomlSkipWs(s, i) {
  while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
  return i;
}

// End index (exclusive) of the basic / literal / multi-line string opening at s[i], or -1 if it does not close on this line.
function tomlStringEnd(s, i) {
  const q = s[i];
  const delim = q.repeat(3);
  const triple = s.startsWith(delim, i);
  let j = i + (triple ? 3 : 1);
  while (j < s.length) {
    if (q === '"' && s[j] === '\\') {
      j += 2;
      continue;
    }
    if (triple ? s.startsWith(delim, j) : s[j] === q) {
      if (!triple) return j + 1;
      let end = j + 3;
      for (let extra = 0; extra < 2 && s[end] === q; extra++) end++; // """a"""" closes with up to 2 content quotes
      return end;
    }
    j++;
  }
  return -1;
}

// Index of the first `#` outside any TOML string on this line, else -1 (an unterminated string swallows the rest).
function tomlCommentIndex(line) {
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"' || c === "'") {
      const end = tomlStringEnd(line, i);
      if (end === -1) return -1;
      i = end - 1;
    } else if (c === '#') return i;
  }
  return -1;
}

function tomlDecodeEscape(s, i) {
  const c = s[i + 1];
  if (c !== undefined && Object.hasOwn(TOML_SIMPLE_ESCAPES, c)) return [TOML_SIMPLE_ESCAPES[c], i + 2];
  const len = c === 'x' ? 2 : c === 'u' ? 4 : c === 'U' ? 8 : 0;
  const hex = s.slice(i + 2, i + 2 + len);
  if (!len || hex.length !== len || !/^[0-9A-Fa-f]+$/.test(hex)) throw new TomlAmbiguousKey(s.slice(i, i + 2 + len));
  const cp = parseInt(hex, 16);
  if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new TomlAmbiguousKey(s.slice(i, i + 2 + len));
  return [String.fromCodePoint(cp), i + 2 + len];
}

// One simple key (bare / "basic" / 'literal') at s[i] → [decodedKey, nextIndex].
function tomlSimpleKey(s, i) {
  const c = s[i];
  if (c === '"') {
    if (s.startsWith('"""', i)) throw new TomlScanError('multi-line key');
    let out = '';
    for (let j = i + 1; j < s.length;) {
      if (s[j] === '"') return [out, j + 1];
      if (s[j] === '\\') {
        const [d, n] = tomlDecodeEscape(s, j);
        out += d;
        j = n;
      } else out += s[j++];
    }
    throw new TomlScanError('unterminated key');
  }
  if (c === "'") {
    if (s.startsWith("'''", i)) throw new TomlScanError('multi-line key');
    const end = s.indexOf("'", i + 1);
    if (end === -1) throw new TomlScanError('unterminated key');
    return [s.slice(i + 1, end), end + 1];
  }
  let j = i;
  while (j < s.length && TOML_BARE_KEY_CHAR.test(s[j])) j++;
  if (j === i) throw new TomlScanError('expected key');
  return [s.slice(i, j), j];
}

// Dotted key at s[i] → [segments, nextIndex (after trailing whitespace)].
function tomlDottedKey(s, i) {
  const segs = [];
  for (;;) {
    const [k, n] = tomlSimpleKey(s, tomlSkipWs(s, i));
    segs.push(k);
    i = tomlSkipWs(s, n);
    if (s[i] !== '.') return [segs, i];
    i++;
  }
}

// Walks one value at s[i], reporting every key path (with its raw value text) defined inside inline tables.
function tomlScanValue(s, i, keyPath, onKey) {
  i = tomlSkipWs(s, i);
  const c = s[i];
  if (c === '{') {
    i++;
    for (;;) {
      i = tomlSkipWs(s, i);
      if (i >= s.length) return s.length; // continues on a later line (TOML 1.1)
      if (s[i] === '}') return i + 1;
      const [segs, n] = tomlDottedKey(s, i);
      if (s[n] !== '=') throw new TomlScanError('expected =');
      const full = [...keyPath, ...segs];
      const vStart = n + 1;
      const inner = []; // report the outer key first (shortest path names the definition), then its children
      let end = s.length;
      try {
        end = tomlScanValue(s, vStart, full, (p, v) => inner.push([p, v]));
      } finally {
        onKey(full, s.slice(vStart, end).trim()); // reported even when the value turns out malformed
        for (const [p, v] of inner) onKey(p, v);
      }
      i = end;
      i = tomlSkipWs(s, i);
      if (s[i] === ',') i++;
      else if (s[i] === '}') return i + 1;
      else if (i >= s.length) return s.length;
      else throw new TomlScanError('expected , or }');
    }
  }
  if (c === '[') {
    i++;
    for (;;) {
      i = tomlSkipWs(s, i);
      if (i >= s.length) return s.length;
      if (s[i] === ']') return i + 1;
      i = tomlSkipWs(s, tomlScanValue(s, i, keyPath, onKey));
      if (s[i] === ',') i++;
      else if (s[i] === ']') return i + 1;
      else if (i >= s.length) return s.length;
      else throw new TomlScanError('expected , or ]');
    }
  }
  if (c === '"' || c === "'") {
    const end = tomlStringEnd(s, i);
    return end === -1 ? s.length : end;
  }
  while (i < s.length && !/[,\]}\s]/.test(s[i])) i++;
  return i;
}

const UNSAFE_CODEX_KEYS = new Set(['mcp_servers', 'hooks']);
const normTomlKey = (k) => String(k).trim().toLowerCase();

// First `mcp_servers` / `hooks` definition in a Codex config.toml (table header, dotted key, or inline-table key at any
// nesting; escaped spellings decoded), else null. `features.hooks = <bool>` is a feature toggle, not a hook definition;
// an empty `= {}` / `= []` defines nothing. Returns `{ key }` for a definition or `{ ambiguous }` for an undecodable key.
function findUnsafeCodexConfigKey(text) {
  let table = [];
  let found = null;
  const check = (segs, value) => {
    if (found) return;
    const norm = segs.map(normTomlKey);
    const hit = norm.findIndex((s, i) => UNSAFE_CODEX_KEYS.has(s) && !(s === 'hooks' && norm[i - 1] === 'features'));
    if (hit === -1) return;
    if (value !== null && hit === norm.length - 1 && /^(?:\{\s*\}|\[\s*\])$/.test(value)) return;
    found = { key: segs.join('.') };
  };
  const guarded = (fn) => {
    try {
      fn();
      return true;
    } catch (err) {
      if (err instanceof TomlAmbiguousKey) {
        found ??= { ambiguous: err.message };
        return true;
      }
      if (err instanceof TomlScanError) return false;
      throw err;
    }
  };
  for (const rawLine of String(text).split(/\r?\n/)) {
    const hash = tomlCommentIndex(rawLine);
    const line = (hash === -1 ? rawLine : rawLine.slice(0, hash)).trim();
    if (!line) continue;
    let parsed = false;
    guarded(() => {
      if (line[0] === '[') {
        const arr = line.startsWith('[[');
        const [segs, n] = tomlDottedKey(line, arr ? 2 : 1);
        const close = arr ? ']]' : ']';
        if (line.startsWith(close, n) && tomlSkipWs(line, n + close.length) === line.length) {
          table = segs;
          check(segs, null);
          parsed = true;
        }
      } else {
        const [segs, n] = tomlDottedKey(line, 0);
        if (line[n] === '=') {
          const full = [...table, ...segs];
          parsed = true;
          const vStart = n + 1;
          const inner = [];
          let end = line.length;
          try {
            end = tomlScanValue(line, vStart, full, (p, v) => inner.push([p, v]));
          } finally {
            check(full, line.slice(vStart, end).trim()); // the key (and any nested keys seen) count even if the value is malformed
            for (const [p, v] of inner) check(p, v);
          }
        }
      }
    });
    if (!parsed && !found) {
      // Not a header / key line: still walk every `{` for inline-table keys (e.g. multi-line array elements).
      for (let i = line.indexOf('{'); i !== -1 && !found; i = line.indexOf('{', i + 1)) {
        guarded(() => tomlScanValue(line, i, [...table, '?'], check));
      }
    }
    if (found) return found;
  }
  return found;
}

// Fail-closed guard before ANY Codex launch: walks every directory from repoRoot down to targetDir (targetDir alone when
// it is outside repoRoot) and refuses a symlinked `.codex` / `.codex/config.toml`, a non-regular config.toml, or one that
// defines any `mcp_servers` / `hooks` entry (project-scoped MCP servers and hooks would run with the Reviewer's auth).
// lstat-only + O_NOFOLLOW read: never follows a symlink. Throws Error with a user-facing message.
export function assertSafeProjectCodexConfig(targetDir, repoRoot) {
  const target = path.resolve(targetDir);
  const root = path.resolve(repoRoot ?? targetDir);
  const rel = path.relative(root, target);
  const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  const dirs = [];
  if (inside) {
    let cur = root;
    dirs.push(cur);
    for (const seg of rel.split(path.sep).filter(Boolean)) {
      cur = path.join(cur, seg);
      dirs.push(cur);
    }
  } else dirs.push(target);
  const lst = (p) => {
    try {
      return fs.lstatSync(p);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
      throw err;
    }
  };
  for (const dir of dirs) {
    const codexDir = path.join(dir, '.codex');
    const dStat = lst(codexDir);
    if (!dStat) continue;
    if (dStat.isSymbolicLink()) throw new Error(`refusing to launch Codex: ${codexDir} is a symlink (project Codex config must be a real directory)`);
    if (!dStat.isDirectory()) continue;
    const cfg = path.join(codexDir, 'config.toml');
    const cStat = lst(cfg);
    if (!cStat) continue;
    if (cStat.isSymbolicLink()) throw new Error(`refusing to launch Codex: ${cfg} is a symlink`);
    if (!cStat.isFile()) throw new Error(`refusing to launch Codex: ${cfg} is not a regular file`);
    let text;
    const fd = fs.openSync(cfg, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      text = fs.readFileSync(fd, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    const hit = findUnsafeCodexConfigKey(text);
    if (hit?.ambiguous) {
      throw new Error(`refusing to launch Codex against untrusted project config: ${cfg} has an ambiguous key escape \`${hit.ambiguous}\` (cannot prove it defines no MCP servers / hooks — fix that key)`);
    }
    if (hit) {
      throw new Error(`refusing to launch Codex against untrusted project config: ${cfg} defines \`${hit.key}\` (project MCP servers / hooks are not allowed for the read-only Reviewer — remove that entry)`);
    }
  }
}

// Reviewer argv shared by `run` (Step 3) and `plan-review`. User config (~/.codex/config.toml: MCP servers, profiles),
// execpolicy rules, hooks, plugins, and apps are all switched off; project `.codex/config.toml` is vetted fail-closed
// first. `modelReview` null (explicit `auto`) omits `-m`, so the Codex CLI built-in default model is used.
export function buildCodexReviewerArgs({ target, repoRoot, verdictFile, modelReview = null }) {
  assertSafeProjectCodexConfig(target, repoRoot ?? target);
  return [
    'exec', '-s', 'read-only', '-C', target, '--ephemeral', '--color', 'never', '-o', verdictFile,
    '--ignore-user-config', '--ignore-rules', '--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps',
    '-c', 'model_reasoning_effort=high',
    ...(modelReview ? ['-m', modelReview] : []), '-',
  ];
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
let killCause = null;
let settled = false;
let finishingKill = false;
let forceDoneTimer = null;
let idleTimer = null;
let hardTimer = null;
let watcher = null;
const idleMs = (typeof cfg.idleTimeoutMs === 'number' && cfg.idleTimeoutMs > 0 && cfg.idleTimeoutMs < cfg.timeoutMs) ? cfg.idleTimeoutMs : 0;
const child = spawn(cfg.cmd, cfg.args, {
  cwd: cfg.cwd, detached: posix, stdio: ['pipe', 'pipe', 'pipe'], shell: false, ...(cfg.env ? { env: cfg.env } : {}),
});
const closeWatcher = () => {
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
};
const disarmTimers = () => {
  if (hardTimer) clearTimeout(hardTimer);
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  closeWatcher();
};
const done = (meta, outBuf, errBuf) => {
  if (settled) return;
  settled = true;
  disarmTimers();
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
  disarmTimers();
  child.stdout.destroy();
  child.stderr.destroy();
  killGroup(child.pid);
  waitGroupGone(child.pid, (gone) => {
    const outBuf = Buffer.concat(outChunks);
    const errBuf = Buffer.concat(errChunks);
    const timedOut = killCause === 'idle' || killCause === 'hard_cap';
    const cause = killCause === 'idle'
      ? 'step timed out (idle — no observable activity for ' + idleMs + 'ms)'
      : killCause === 'hard_cap'
        ? 'step timed out after ' + cfg.timeoutMs + 'ms'
        : 'step output exceeded maxBuffer';
    const kind = killCause === 'idle' ? 'idle' : 'hard_cap';
    const error = !gone
      ? { code: 'ECLEANUP', timeoutKind: killCause, message: cause + ' — watchdog could not confirm process group termination (group still alive)' }
      : timedOut
        ? { code: 'ETIMEDOUT', timeoutKind: kind, message: cause }
        : { code: 'ENOBUFS', message: cause };
    done({ status: null, signal: timedOut ? 'SIGKILL' : signal, error }, outBuf, errBuf);
  });
};
const triggerKill = (cause) => {
  if (killCause || settled) return;
  killCause = cause;
  disarmTimers();
  killGroup(child.pid);
  if (!forceDoneTimer) forceDoneTimer = setTimeout(() => finishKilled(null, 'SIGKILL'), 1500);
};
const resetIdle = () => {
  if (!idleMs || killCause || settled) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => triggerKill('idle'), idleMs);
};
hardTimer = setTimeout(() => triggerKill('hard_cap'), cfg.timeoutMs);
if (idleMs) {
  resetIdle();
  if (cfg.activityDir) {
    try {
      watcher = fs.watch(cfg.activityDir, { recursive: true }, () => resetIdle());
      watcher.on('error', () => {});
      if (watcher.unref) watcher.unref();
    } catch { watcher = null; }
  }
}
const onCancel = (sig) => {
  if (settled) return;
  settled = true;
  disarmTimers();
  if (forceDoneTimer) clearTimeout(forceDoneTimer);
  child.stdout.destroy();
  child.stderr.destroy();
  killGroup(child.pid);
  const code = sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143;
  waitGroupGone(child.pid, (gone) => {
    if (gone) process.exit(code);
    process.stderr.write('watchdog cancel could not confirm process group termination (group still alive)\\n', () => process.exit(70));
  });
};
process.on('SIGINT', () => onCancel('SIGINT'));
process.on('SIGTERM', () => onCancel('SIGTERM'));
process.on('SIGHUP', () => onCancel('SIGHUP'));
const collect = (chunks, lenSetter, lenGetter) => (chunk) => {
  if (killCause || settled) return;
  resetIdle();
  const next = lenGetter() + chunk.length;
  if (next > cfg.maxBuffer) {
    triggerKill('overflow');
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
  if (killCause) finishKilled(code, signal);
});
child.on('close', (code, signal) => {
  if (killCause) {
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
  disarmTimers();
  killGroup(child.pid);
  waitGroupGone(child.pid, (gone) => done(
    gone
      ? { status: code, signal, error: null }
      : { status: code, signal, error: { code: 'ECLEANUP', timeoutKind: 'exit', message: 'step exited but watchdog could not confirm detached process group termination (background worker still alive)' } },
    outBuf,
    errBuf,
  ));
});
`;

// Runs a CLI step synchronously in its own process group so watchdog timeouts SIGKILL the entire tree (no orphan workers).
// Uses raw binary framing so stdout/stderr up to maxBuffer never inflate via JSON escaping, with an outer supervisor deadline.
export function runWithGroupWatchdog(cmd, args, { cwd, env, input = '', timeoutMs, idleTimeoutMs, activityDir, maxBuffer = MAX_BUFFER }) {
  // The inner child always gets an explicit env (caller-supplied, else the full parent env — Builder/Reviewer CLIs keep
  // proxy/CA settings) because the supervisor itself runs with loader/preload variables stripped.
  const cfgBuf = Buffer.from(JSON.stringify({ cmd, args, cwd, timeoutMs, idleTimeoutMs, activityDir, maxBuffer, env: env ?? { ...process.env } }), 'utf8');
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
  if (sup.status === 70) {
    const err = Object.assign(
      new Error(firstLine(supErrText) || 'watchdog cancel could not confirm process group termination (group still alive)'),
      { code: 'ECLEANUP', timeoutKind: 'cancel' },
    );
    return { status: null, signal: receivedSig ?? sup.signal ?? null, stdout: '', stderr: supErrText, error: err };
  }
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
    if (err && meta.error.timeoutKind) err.timeoutKind = meta.error.timeoutKind;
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
if (cfg.preserveProxyEnv !== false) {
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NO_PROXY', 'no_proxy', 'ALL_PROXY', 'all_proxy']) {
    if (process.env[k] !== undefined && !(k in merged)) merged[k] = process.env[k];
  }
}
// Temp-dir policy belongs to the sandbox: the caller's host TMPDIR/TMP/TEMP (e.g. macOS /var/folders/...) is usually
// outside srt's allowWrite, so validate every temp var with writable() and fall back to srt's writable TMPDIR or /tmp.
const writable = (dir) => {
  if (!dir) return false;
  try { fs.rmdirSync(fs.mkdtempSync(require('node:path').join(dir, 'p000-tmp-probe-'))); return true; } catch { return false; }
};
if (process.env.TMPDIR !== undefined) merged.TMPDIR = process.env.TMPDIR;
if (merged.TMPDIR !== undefined && !writable(merged.TMPDIR)) merged.TMPDIR = '/tmp';
const safeTmp = writable(merged.TMPDIR) ? merged.TMPDIR : '/tmp';
for (const k of ['TMP', 'TEMP']) {
  if (process.env[k] !== undefined) merged[k] = writable(process.env[k]) ? process.env[k] : safeTmp;
  else if (merged[k] !== undefined && !writable(merged[k])) merged[k] = safeTmp;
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

function runSrtWithIsolatedEnv(adapter, innerCmd, innerArgs, { cwd, env, input, timeoutMs, idleTimeoutMs, activityDir, maxBuffer, preserveProxyEnv = true }) {
  const cleanEnv = sanitizeEnv(env);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-srt-env-'));
  const cfgPath = path.join(tmpDir, 'env.json');
  let res;
  try {
    fs.writeFileSync(cfgPath, JSON.stringify({ cmd: innerCmd, args: innerArgs, env: cleanEnv, preserveProxyEnv }), { mode: 0o600 });
    const argv = ['--settings', adapter.settingsPath, NODE_BIN, '-e', SRT_ENV_TRAMPOLINE, cfgPath];
    const launcherEnv = sanitizedChildEnv();
    res = hasTimeout(timeoutMs)
      ? runWithGroupWatchdog(adapter.bin, argv, { cwd, env: launcherEnv, input, timeoutMs, idleTimeoutMs, activityDir, maxBuffer })
      : spawnSync(adapter.bin, argv, { cwd, env: launcherEnv, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  } catch (err) {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      throw new AggregateError(
        [err, cleanupErr],
        `srt launch failed (${err?.message ?? err}) and isolated-env cleanup of ${tmpDir} also failed (${cleanupErr?.message ?? cleanupErr})`,
      );
    }
    throw err;
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (cleanupErr) {
    // A possibly-surviving process outranks a leftover temp dir: callers must still see ECLEANUP and stop.
    if (res?.error?.code !== 'ECLEANUP') throw cleanupErr;
    res.error.message += `; isolated-env cleanup of ${tmpDir} also failed: ${cleanupErr.message}`;
  }
  return res;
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
// `preserveProxyEnv: false` always takes the trampoline, the only place that can drop the proxy variables `srt` sets.
const srtNeedsIsolatedEnv = (env, preserveProxyEnv = true) =>
  preserveProxyEnv === false || (env !== undefined && !isSanitizedParentEnv(env));

// Runs an executable + argv array (never through a shell). A positive timeoutMs runs it under the process-group watchdog.
export function runSandboxed(adapter, command, args, { cwd, env, input, timeoutMs, idleTimeoutMs, activityDir, maxBuffer = MAX_BUFFER, preserveProxyEnv = true } = {}) {
  // Falling back to the inherited env here would write parent credentials into the trampoline's env file.
  if (preserveProxyEnv === false && (env === undefined || env === null)) {
    throw new Error('preserveProxyEnv: false requires an explicit scrubbed env object');
  }
  if (adapter.name === 'srt') {
    if (srtNeedsIsolatedEnv(env, preserveProxyEnv)) {
      return runSrtWithIsolatedEnv(adapter, command, args, { cwd, env, input, timeoutMs, idleTimeoutMs, activityDir, maxBuffer, preserveProxyEnv });
    }
    const argv = ['--settings', adapter.settingsPath, command, ...args];
    const launcherEnv = sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(adapter.bin, argv, { cwd, env: launcherEnv, input, timeoutMs, idleTimeoutMs, activityDir, maxBuffer });
    return spawnSync(adapter.bin, argv, { cwd, env: launcherEnv, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  if (adapter.name === 'none') {
    const childEnv = env ?? sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(command, args, { cwd, env: childEnv, input, timeoutMs, idleTimeoutMs, activityDir, maxBuffer });
    return spawnSync(command, args, { cwd, env: childEnv, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  throw new Error(`unsupported sandbox adapter: ${adapter.name}`);
}

// Runs a user-supplied shell command string (e.g. --test-cmd "npm test"). A positive timeoutMs runs it under the watchdog.
export function runSandboxedShell(adapter, shellCmd, { cwd, env, timeoutMs, idleTimeoutMs, activityDir, maxBuffer = MAX_BUFFER } = {}) {
  if (adapter.name === 'srt') {
    if (srtNeedsIsolatedEnv(env)) return runSrtWithIsolatedEnv(adapter, resolveSrtShell(), ['-c', shellCmd], { cwd, env, timeoutMs, idleTimeoutMs, activityDir, maxBuffer });
    const argv = ['--settings', adapter.settingsPath, '-c', shellCmd];
    const launcherEnv = sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(adapter.bin, argv, { cwd, env: launcherEnv, timeoutMs, idleTimeoutMs, activityDir, maxBuffer });
    return spawnSync(adapter.bin, argv, { cwd, env: launcherEnv, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  if (adapter.name === 'none') {
    const [cmd, argv] = process.platform === 'win32' ? ['cmd', ['/c', shellCmd]] : ['sh', ['-c', shellCmd]];
    const childEnv = env ?? sanitizedChildEnv();
    if (hasTimeout(timeoutMs)) return runWithGroupWatchdog(cmd, argv, { cwd, env: childEnv, timeoutMs, idleTimeoutMs, activityDir, maxBuffer });
    return spawnSync(cmd, argv, { cwd, env: childEnv, encoding: 'utf8', timeout: timeoutMs, maxBuffer, shell: false });
  }
  throw new Error(`unsupported sandbox adapter: ${adapter.name}`);
}
