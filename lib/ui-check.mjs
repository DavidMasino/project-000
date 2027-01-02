// `project000 ui-check` — standalone, human-invoked, zero-dependency headless-Chrome (CDP) UI verifier (v2.4.0 Pillar 3).
// Node.js >= 22 built-ins only (fetch, globalThis.WebSocket, node:zlib, node:child_process, node:fs). Same trust boundary as
// `project000 studio`: it runs on the host, NEVER inside the Builder sandbox, and touches none of runner/queue/sandbox/studio.
// Containment: Chrome can reach ONLY loopback (resolver rules + CDP Fetch interception on Request AND Response stages across the
// page and every auto-attached target). Screenshots are structurally validated PNGs written fail-closed (no symlinks, never
// tracked/unignored Git paths). Every spawned process group is reaped with confirmed exit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { scrubbedVerificationEnv } from './sandbox.mjs';
import { lstatOrNull } from './runner.mjs';

const POSIX = process.platform !== 'win32';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────────────────── URL & containment helpers ─────────────────────────

export function assertLoopbackUrl(raw, label = 'ui_url') {
  if (typeof raw !== 'string' || !raw.trim() || /[\r\n\0]/.test(raw)) throw new Error(`${label} must be a single-line http loopback URL`);
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (u.protocol !== 'http:') throw new Error(`${label} must use http: on loopback (got ${u.protocol})`);
  if (u.username || u.password) throw new Error(`${label} must not embed credentials`);
  if (!LOOPBACK_HOSTS.has(u.hostname)) throw new Error(`${label} must be loopback (127.0.0.1, localhost, or [::1]); got ${u.hostname}`);
  return u.toString();
}

export function assertLoopbackWsUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || /[\r\n\0]/.test(raw)) throw new Error('CDP WebSocket URL must be a single-line ws loopback URL');
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('CDP WebSocket URL is not a valid URL');
  }
  if (u.protocol !== 'ws:') throw new Error(`CDP WebSocket URL must use ws: (got ${u.protocol})`);
  if (u.username || u.password) throw new Error('CDP WebSocket URL must not embed credentials');
  if (!LOOPBACK_HOSTS.has(u.hostname)) throw new Error(`CDP WebSocket URL must be loopback; got ${u.hostname}`);
  return u.toString();
}

export function isAllowedBrowserUrl(raw) {
  if (typeof raw !== 'string' || /[\r\n\0]/.test(raw)) return false;
  if (raw === 'about:blank') return true;
  if (/^data:/i.test(raw)) return true;
  if (/^blob:/i.test(raw)) {
    try {
      assertLoopbackUrl(raw.slice(5));
      return true;
    } catch {
      return false;
    }
  }
  for (const check of [assertLoopbackUrl, assertLoopbackWsUrl]) {
    try {
      check(raw);
      return true;
    } catch {
      // try the next form
    }
  }
  return false;
}

// ───────────────────────── Chrome discovery & launch args ─────────────────────────

function isExecutableFile(p) {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findChrome(env = process.env) {
  // An explicit override is authoritative: if it is set but not an executable file, discovery fails closed (no silent fallback).
  for (const key of ['PROJECT000_CHROME_BIN', 'CHROME_BIN']) {
    if (typeof env[key] === 'string' && env[key]) return isExecutableFile(env[key]) ? env[key] : null;
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const dir of String(env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(dir, 'google-chrome'), path.join(dir, 'chromium'));
  }
  for (const c of candidates) if (typeof c === 'string' && c && isExecutableFile(c)) return c;
  return null;
}

export function buildChromeArgs(userDataDir) {
  return [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE ::1',
    'about:blank',
  ];
}

// ───────────────────────── Full PNG structural + decodability validator ─────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRITICAL_OK = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);
const VALID_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const FORBIDDEN_PNG_TEXT = /Made with AI|Midjourney|DALL-E|Imagen|Adobe Firefly/i;
const MAX_RAW_BYTES = 512 * 1024 * 1024;

// Returns every string a text chunk carries (keyword AND decoded text); undecodable compressed text fails closed.
function pngTextStrings(type, data, bad) {
  const inflate = (b) => {
    try {
      return zlib.inflateSync(b, { maxOutputLength: 1 << 20 }).toString('utf8');
    } catch {
      return bad(`undecodable compressed ${type} text`);
    }
  };
  const z = data.indexOf(0);
  if (z < 0) return [data.toString('latin1')];
  const keyword = data.toString('latin1', 0, z);
  if (type === 'tEXt') return [keyword, data.toString('latin1', z + 1)];
  if (type === 'zTXt') {
    if (data[z + 1] !== 0) bad('zTXt has unknown compression method');
    return [keyword, inflate(data.subarray(z + 2))];
  }
  // iTXt: keyword\0 compFlag compMethod langTag\0 translatedKeyword\0 text
  const flag = data[z + 1];
  const l1 = data.indexOf(0, z + 3);
  const l2 = l1 < 0 ? -1 : data.indexOf(0, l1 + 1);
  if (l2 < 0) return bad('malformed iTXt');
  const textBytes = data.subarray(l2 + 1);
  const translated = data.toString('utf8', l1 + 1, l2);
  if (flag === 1) {
    if (data[z + 2] !== 0) bad('iTXt has unknown compression method');
    return [keyword, translated, inflate(textBytes)];
  }
  return [keyword, translated, textBytes.toString('utf8')];
}

export function validatePngBuffer(buf, { label = 'screenshot', expectedWidth = null, expectedHeight = null } = {}) {
  const bad = (m) => {
    throw new Error(`${label}: invalid PNG (${m})`);
  };
  if (!Buffer.isBuffer(buf)) bad('not a Buffer');
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) bad('bad PNG signature');
  let off = 8;
  let ihdr = null;
  let sawPlte = false;
  let sawIdat = false;
  let lastType = null;
  let sawIend = false;
  const idat = [];
  while (off < buf.length) {
    if (sawIend) bad('data after IEND');
    if (off + 12 > buf.length) bad('truncated chunk header');
    const len = buf.readUInt32BE(off);
    if (len > 0x7fffffff) bad('chunk length out of range');
    const end = off + 8 + len + 4;
    if (end > buf.length) bad('truncated chunk body');
    const type = buf.toString('latin1', off + 4, off + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) bad('invalid chunk type');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (crc32(buf.subarray(off + 4, off + 8 + len)) !== buf.readUInt32BE(off + 8 + len)) bad(`bad CRC32 in ${type}`);
    if (lastType === null && type !== 'IHDR') bad('IHDR must be the first chunk');
    if ((type.charCodeAt(0) & 0x20) === 0 && !CRITICAL_OK.has(type)) bad(`unknown critical chunk ${type}`);
    if (type === 'IHDR') {
      if (ihdr) bad('duplicate IHDR');
      if (len !== 13) bad('IHDR length must be 13');
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
      if (!ihdr.width || !ihdr.height || ihdr.width > 0x7fffffff || ihdr.height > 0x7fffffff) bad('bad dimensions');
      if (ihdr.compression !== 0 || ihdr.filter !== 0 || ihdr.interlace !== 0) bad('unsupported compression/filter/interlace method');
      if (!VALID_DEPTHS[ihdr.colorType]?.includes(ihdr.bitDepth)) bad(`invalid colorType/bitDepth ${ihdr.colorType}/${ihdr.bitDepth}`);
    } else if (type === 'PLTE') {
      if (sawIdat) bad('PLTE after IDAT');
      if (len === 0 || len % 3 !== 0 || len > 768) bad('bad PLTE length');
      sawPlte = true;
    } else if (type === 'IDAT') {
      if (sawIdat && lastType !== 'IDAT') bad('non-consecutive IDAT chunks');
      if (ihdr.colorType === 3 && !sawPlte) bad('colorType 3 requires PLTE before IDAT');
      sawIdat = true;
      idat.push(data);
    } else if (type === 'IEND') {
      if (len !== 0) bad('IEND must be empty');
      sawIend = true;
    } else if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      const texts = pngTextStrings(type, data, bad);
      if (texts.some((t) => FORBIDDEN_PNG_TEXT.test(t))) bad('forbidden AI-generator metadata');
    }
    lastType = type;
    off = end;
  }
  if (!ihdr) bad('missing IHDR');
  if (!sawIdat) bad('missing IDAT');
  if (!sawIend || off !== buf.length) bad('missing IEND at exact EOF');
  if (expectedWidth !== null && ihdr.width !== expectedWidth) bad(`width ${ihdr.width} != expected ${expectedWidth}`);
  if (expectedHeight !== null && ihdr.height !== expectedHeight) bad(`height ${ihdr.height} != expected ${expectedHeight}`);
  const stride = Math.ceil((ihdr.width * CHANNELS[ihdr.colorType] * ihdr.bitDepth) / 8);
  const expectedRaw = (1 + stride) * ihdr.height;
  if (expectedRaw > MAX_RAW_BYTES) bad('image too large');
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: expectedRaw + 1 });
  } catch (err) {
    bad(`IDAT does not inflate (${err.code ?? err.message})`);
  }
  if (raw.length !== expectedRaw) bad(`inflated length ${raw.length} != expected ${expectedRaw}`);
  for (let row = 0; row < ihdr.height; row++) {
    if (raw[row * (1 + stride)] > 4) bad(`invalid scanline filter byte at row ${row}`);
  }
  return { width: ihdr.width, height: ihdr.height, bytes: buf.length };
}

// ───────────────────────── Fail-closed screenshot writer ─────────────────────────

const DARWIN_ROOT_LINKS = new Map([['/tmp', '/private/tmp'], ['/var', '/private/var']]);

function defaultGitRunner(args, { cwd, env }) {
  return spawnSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, shell: false });
}

function cleanGitEnv(base = process.env) {
  const env = { ...base, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) delete env[k];
  return env;
}

function assertNoSymlinkAncestors(absDir) {
  const parsed = path.parse(absDir);
  let cur = parsed.root;
  for (const seg of absDir.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    cur = path.join(cur, seg);
    const st = lstatOrNull(cur);
    if (!st) return; // everything below here does not exist yet
    if (st.isSymbolicLink()) {
      const expected = process.platform === 'darwin' ? DARWIN_ROOT_LINKS.get(cur) : undefined;
      if (!expected || fs.realpathSync(cur) !== expected) throw new Error(`refusing screenshot path: ${cur} is a symlink`);
    } else if (!st.isDirectory()) {
      throw new Error(`refusing screenshot path: ${cur} is not a directory`);
    }
  }
}

function assertGitSafeDestination(realOutDir, filename, gitRunner) {
  const env = cleanGitEnv();
  const top = gitRunner(['rev-parse', '--show-toplevel'], { cwd: realOutDir, env });
  let ancestorGit = null;
  for (let d = realOutDir; ; d = path.dirname(d)) {
    if (lstatOrNull(path.join(d, '.git'))) {
      ancestorGit = d;
      break;
    }
    if (path.dirname(d) === d) break;
  }
  if (!top || top.error) throw new Error(`cannot verify Git state for screenshot path: ${top?.error?.message ?? 'git failed to run'}`);
  if (top.status !== 0) {
    if (/not a git repository/i.test(top.stderr ?? '') && !ancestorGit) return; // confirmed outside Git
    throw new Error(`cannot verify Git state for screenshot path (broken or unreadable repository): ${String(top.stderr ?? '').trim().split('\n')[0]}`);
  }
  const realGitRoot = fs.realpathSync(String(top.stdout).trim());
  const rel = path.relative(realGitRoot, path.join(realOutDir, filename));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('refusing screenshot path outside its Git root');
  const tracked = gitRunner(['ls-files', '--error-unmatch', '--', rel], { cwd: realGitRoot, env });
  if (!tracked || tracked.error) throw new Error(`cannot verify whether ${rel} is tracked by Git`);
  if (tracked.status === 0) throw new Error(`refusing to overwrite Git-tracked file ${rel}`);
  if (tracked.status !== 1) throw new Error(`cannot verify whether ${rel} is tracked by Git: ${String(tracked.stderr ?? '').trim().split('\n')[0]}`);
  const ign = gitRunner(['check-ignore', '-q', '--', rel], { cwd: realGitRoot, env });
  if (!ign || ign.error || ign.status !== 0) throw new Error(`refusing screenshot path ${rel}: not gitignored (or Git could not confirm it)`);
}

export function writeScreenshotSafely(outDir, filename, buf, { expectedWidth = null, expectedHeight = null, gitRunner = defaultGitRunner } = {}) {
  if (typeof filename !== 'string' || !/^[A-Za-z0-9._-]+\.png$/.test(filename)) throw new Error(`invalid screenshot filename: ${filename}`);
  validatePngBuffer(buf, { label: filename, expectedWidth, expectedHeight });
  const absDir = path.resolve(outDir);
  assertNoSymlinkAncestors(absDir);
  fs.mkdirSync(absDir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(absDir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`refusing screenshot dir ${absDir}: not a real directory`);
  const realOutDir = fs.realpathSync(absDir);
  assertGitSafeDestination(realOutDir, filename, gitRunner);
  const finalPath = path.join(realOutDir, filename);
  const existing = lstatOrNull(finalPath);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw new Error(`refusing to overwrite non-regular file ${finalPath}`);
  const tmp = path.join(realOutDir, `.p000-shot.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = fs.openSync(tmp, flags, 0o600);
    fs.writeFileSync(fd, buf);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, finalPath);
  } catch (err) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return finalPath;
}

// ───────────────────────── Owned process-group teardown ─────────────────────────

export async function terminateProcessGroup(child, { graceMs = 1000, killWaitMs = 2000, killImpl = process.kill } = {}) {
  const pid = child?.pid;
  if (!pid) return { ok: true };
  if (!POSIX) {
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', shell: false });
    return r.status === 0 || r.status === 128 ? { ok: true } : { ok: false, error: `taskkill exited ${r.status ?? r.error?.message}` };
  }
  const signal = (sig, target) => {
    try {
      killImpl(target, sig);
    } catch (err) {
      if (err.code !== 'ESRCH' && err.code !== 'EPERM') throw err;
    }
  };
  let probeErr = null;
  const alive = () => {
    try {
      killImpl(-pid, 0);
      probeErr = null;
      return true;
    } catch (err) {
      if (err.code === 'ESRCH') {
        probeErr = null;
        return false;
      }
      probeErr = err.code ?? err.message ?? 'unknown probe error';
      return true;
    }
  };
  const waitGone = async (ms) => {
    for (let t = 0; ; t += 50) {
      if (!alive()) return true;
      if (t >= ms) return false;
      await sleep(50);
    }
  };
  try {
    signal('SIGTERM', -pid);
    if (await waitGone(graceMs)) return { ok: true };
    signal('SIGKILL', -pid);
    signal('SIGKILL', pid);
    if (await waitGone(killWaitMs)) return { ok: true };
    return { ok: false, error: probeErr ? `process group ${pid} probe failed (${probeErr})` : `process group ${pid} still alive after SIGKILL` };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ───────────────────────── Native flattened-session CDP client ─────────────────────────

export async function createCdpClient(browserWsUrl, { WebSocketImpl = globalThis.WebSocket, timeoutMs = 15000, signal = null } = {}) {
  const url = assertLoopbackWsUrl(browserWsUrl);
  if (signal?.aborted) throw new Error('CDP WebSocket connect cancelled');
  if (typeof WebSocketImpl !== 'function') throw new Error('global WebSocket is unavailable (Node.js >= 22 required)');
  const ws = new WebSocketImpl(url);
  await new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      fn(v);
    };
    const onAbort = () => {
      try {
        ws.close();
      } catch {
        // ignore close failure on cancel
      }
      done(reject, new Error('CDP WebSocket connect cancelled'));
    };
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        // ignore close failure on timeout
      }
      done(reject, new Error('CDP WebSocket connect timed out'));
    }, timeoutMs);
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    ws.addEventListener('open', () => done(resolve));
    ws.addEventListener('error', () => done(reject, new Error('CDP WebSocket connection failed')));
  });
  let nextId = 1;
  const pending = new Map();
  const handlers = new Map();
  let closed = false;
  const onSignalAbort = () => {
    failAll(new Error('CDP client cancelled'));
    try {
      ws.close();
    } catch {
      // already closed
    }
  };
  const failAll = (err) => {
    closed = true;
    signal?.removeEventListener?.('abort', onSignalAbort);
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    pending.clear();
  };
  if (signal) {
    if (signal.aborted) {
      onSignalAbort();
      throw new Error('CDP WebSocket connect cancelled');
    }
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }
  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message ?? JSON.stringify(msg.error)}`));
      else p.resolve(msg.result ?? {});
    } else if (msg.method) {
      for (const fn of handlers.get(msg.method) ?? []) {
        try {
          fn(msg.params ?? {}, msg.sessionId);
        } catch {
          // a throwing listener must never break the socket
        }
      }
    }
  });
  ws.addEventListener('close', () => failAll(new Error('CDP WebSocket closed')));
  return {
    send(method, params = {}, sessionId) {
      if (closed) return Promise.reject(new Error('CDP WebSocket closed'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method}: CDP timeout after ${timeoutMs}ms`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer, method });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    on(method, fn) {
      if (!handlers.has(method)) handlers.set(method, []);
      handlers.get(method).push(fn);
    },
    close() {
      failAll(new Error('CDP client closed'));
      try {
        ws.close();
      } catch {
        // already closed
      }
    },
  };
}

const FETCH_PATTERNS = [
  { urlPattern: '*', requestStage: 'Request' },
  { urlPattern: '*', requestStage: 'Response' },
];
const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };

// Browser-wide loopback containment. Chromium dedicated workers expose no Fetch domain: their subrequests route through the owning
// page's Fetch interception, so worker sessions only get Network + Runtime (then resume via runIfWaitingForDebugger).
export async function setupContainment(cdp, pageSessionId, { onViolation = () => {}, onHttpError = () => {}, onError = null, onFatal = null } = {}) {
  const reportError = onError ?? onViolation;
  const outstanding = new Set();
  // Open 2xx loopback responses (e.g. EventSource / streaming fetch): if the client later cancels one cleanly
  // (`es.close()` / `AbortController.abort()`), Chromium fires Fetch.requestPaused with responseErrorReason `'Failed'`
  // while tearing down the interception job (`Invalid InterceptionId`) and reporting `Network.loadingFailed` with
  // `canceled: true, errorText: 'net::ERR_ABORTED'`. Only that verified combination is treated as a clean cancel.
  const openedStreams = new Map(); // `${sid}\0${networkId}` -> { requestId, url, ready, done }
  const awaitingCancel = new Set(); // `${sid}\0${networkId}` currently verifying a post-2xx cancel
  const loadingFailed = new Map(); // `${sid}\0${networkId}` -> { canceled, errorText }
  const loadWaiters = new Map(); // `${sid}\0${networkId}` -> Set<() => void>
  const deferredCleanups = new Map(); // `${sid}\0${networkId}` -> () => void
  const wakeLoad = (netKey) => {
    const waiters = loadWaiters.get(netKey);
    if (!waiters) return;
    loadWaiters.delete(netKey);
    for (const wake of waiters) wake();
  };
  const cancelDeferred = (netKey) => {
    const cancel = deferredCleanups.get(netKey);
    if (!cancel) return;
    deferredCleanups.delete(netKey);
    cancel();
  };
  const trackTask = (p) => {
    const t = Promise.resolve(p);
    outstanding.add(t);
    t.finally(() => outstanding.delete(t));
    return t;
  };
  cdp.on('Network.loadingFailed', (p, sid) => {
    if (!p?.requestId) return;
    const netKey = `${sid ?? ''}\0${p.requestId}`;
    const info = { canceled: p.canceled === true, errorText: p.errorText ?? '' };
    if (awaitingCancel.has(netKey)) {
      loadingFailed.set(netKey, info);
      wakeLoad(netKey);
      return;
    }
    const entry = openedStreams.get(netKey);
    if (!entry) return;
    if (info.canceled && info.errorText === 'net::ERR_ABORTED') {
      loadingFailed.set(netKey, info);
      wakeLoad(netKey);
      // If Fetch.requestPaused does not follow shortly, release the terminal record so nothing leaks.
      cancelDeferred(netKey);
      trackTask(new Promise((resolve) => {
        const timer = setTimeout(() => {
          deferredCleanups.delete(netKey);
          openedStreams.delete(netKey);
          loadingFailed.delete(netKey);
          resolve();
        }, 250);
        deferredCleanups.set(netKey, () => { clearTimeout(timer); resolve(); });
      }));
      return;
    }
    // Non-cancel failure (e.g. server drop mid-stream): clear openedStreams immediately so terminal records never stick;
    // if Fetch.requestPaused does not report it within 50ms, report the drop directly (even if loadingFailed arrived
    // in the same turn before the Fetch.continueResponse acknowledgement microtask flipped entry.ready).
    openedStreams.delete(netKey);
    loadingFailed.delete(netKey);
    wakeLoad(netKey);
    cancelDeferred(netKey);
    trackTask(new Promise((resolve) => {
      const timer = setTimeout(() => {
        deferredCleanups.delete(netKey);
        onHttpError(`network response error (${info.errorText || 'Failed'}) on ${entry.url}`);
        resolve();
      }, 50);
      deferredCleanups.set(netKey, () => { clearTimeout(timer); resolve(); });
    }));
  });
  cdp.on('Network.loadingFinished', (p, sid) => {
    if (!p?.requestId) return;
    const netKey = `${sid ?? ''}\0${p.requestId}`;
    cancelDeferred(netKey);
    const entry = openedStreams.get(netKey);
    if (entry) {
      entry.done = true;
      openedStreams.delete(netKey);
    }
    loadingFailed.delete(netKey);
    wakeLoad(netKey);
  });
  // Every containment command is tracked: a rejected interception/attach/resume is a recorded failure, never silently dropped.
  const track = (p, what) => trackTask(Promise.resolve(p).catch((err) => reportError(`containment command failed (${what}): ${err?.message ?? err}`)));
  cdp.on('Fetch.requestPaused', (p, sid) => {
    const { requestId, request } = p;
    const url = request?.url ?? '';
    const isResponse = p.responseStatusCode !== undefined || p.responseErrorReason !== undefined;
    const netKey = p.networkId ? `${sid ?? ''}\0${p.networkId}` : null;
    const block = (msg) => {
      onViolation(msg);
      track(cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid), `Fetch.failRequest ${url}`);
    };
    const proceed = () => track(cdp.send(isResponse ? 'Fetch.continueResponse' : 'Fetch.continueRequest', { requestId }, sid), `${isResponse ? 'Fetch.continueResponse' : 'Fetch.continueRequest'} ${url}`);
    if (!isAllowedBrowserUrl(url)) return block(`blocked non-loopback request to ${url}`);
    if (!isResponse) return proceed();
    if (p.responseErrorReason !== undefined) {
      if (netKey) cancelDeferred(netKey);
      const opened = netKey ? openedStreams.get(netKey) : null;
      if (opened && opened.ready && opened.requestId === requestId && opened.url === url
          && (p.responseErrorReason === 'Failed' || p.responseErrorReason === 'Aborted')) {
        openedStreams.delete(netKey);
        awaitingCancel.add(netKey);
        return trackTask((async () => {
          let cmdErr = null;
          try {
            await cdp.send('Fetch.continueResponse', { requestId }, sid);
          } catch (err) {
            cmdErr = err;
          }
          // Chrome may emit Network.loadingFailed right around Fetch.continueResponse rejection when a client cancels an open stream.
          let lf = loadingFailed.get(netKey);
          if (!lf) {
            await new Promise((resolve) => {
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                const ws = loadWaiters.get(netKey);
                ws?.delete(finish);
                if (ws?.size === 0) loadWaiters.delete(netKey);
                resolve();
              };
              const timer = setTimeout(finish, 250);
              if (!loadWaiters.has(netKey)) loadWaiters.set(netKey, new Set());
              loadWaiters.get(netKey).add(finish);
            });
            lf = loadingFailed.get(netKey);
          }
          awaitingCancel.delete(netKey);
          loadingFailed.delete(netKey);
          const clientCancelled = Boolean(lf && lf.canceled === true && lf.errorText === 'net::ERR_ABORTED');
          const invalidIdErr = Boolean(cmdErr && /Invalid InterceptionId/i.test(cmdErr.message ?? String(cmdErr)));
          if (cmdErr && !(clientCancelled && invalidIdErr)) {
            reportError(`containment command failed (Fetch.continueResponse ${url}): ${cmdErr?.message ?? cmdErr}`);
          }
          if (!clientCancelled) onHttpError(`network response error (${p.responseErrorReason}) on ${url}`);
        })());
      }
      if (netKey) {
        openedStreams.delete(netKey);
        loadingFailed.delete(netKey);
        wakeLoad(netKey);
      }
      onHttpError(`network response error (${p.responseErrorReason}) on ${url}`);
      return proceed();
    }
    const status = p.responseStatusCode;
    if (status >= 300 && status < 400) {
      const loc = (p.responseHeaders ?? []).find((h) => String(h.name).toLowerCase() === 'location')?.value;
      if (loc !== undefined) {
        let dest = null;
        try {
          dest = new URL(loc, url).toString();
        } catch {
          // unparseable Location is treated as disallowed below
        }
        if (dest === null || !isAllowedBrowserUrl(dest)) return block(`blocked redirect from ${url} to ${loc}`);
      }
      return proceed();
    }
    if (status >= 400) {
      onHttpError(`HTTP ${status} on ${url}`);
      return proceed();
    }
    if (netKey && status >= 200 && status < 300) {
      const entry = { requestId, url, ready: false, done: false };
      openedStreams.set(netKey, entry);
      return track(
        cdp.send('Fetch.continueResponse', { requestId }, sid).then(
          () => { if (!entry.done) entry.ready = true; },
          (err) => { if (openedStreams.get(netKey) === entry) openedStreams.delete(netKey); throw err; },
        ),
        `Fetch.continueResponse ${url}`,
      );
    }
    return proceed();
  });
  cdp.on('Target.attachedToTarget', (p) => {
    const sid = p.sessionId;
    const type = p.targetInfo?.type ?? 'target';
    track(
      (async () => {
        let contained = false;
        try {
          await cdp.send('Network.enable', {}, sid);
          await cdp.send('Runtime.enable', {}, sid);
          if (type === 'page' || type === 'iframe') await cdp.send('Fetch.enable', { patterns: FETCH_PATTERNS }, sid);
          await cdp.send('Target.setAutoAttach', AUTO_ATTACH, sid);
          contained = true;
        } catch (err) {
          const msg = `could not contain auto-attached ${type}: ${err.message}`;
          reportError(msg);
          onFatal?.(new Error(msg));
        }
        if (contained) {
          try {
            await cdp.send('Runtime.runIfWaitingForDebugger', {}, sid);
          } catch (err) {
            reportError(`could not resume auto-attached ${type}: ${err.message}`);
          }
        }
      })(),
      `attach ${type}`,
    );
  });
  await cdp.send('Page.enable', {}, pageSessionId);
  await cdp.send('Runtime.enable', {}, pageSessionId);
  await cdp.send('Network.enable', {}, pageSessionId);
  await cdp.send('Fetch.enable', { patterns: FETCH_PATTERNS }, pageSessionId);
  await cdp.send('Target.setAutoAttach', AUTO_ATTACH, pageSessionId);
  return {
    async drain() {
      while (outstanding.size) await Promise.allSettled([...outstanding]);
    },
  };
}

// ───────────────────────── Isolated Studio fixture ─────────────────────────

const FIXTURE_NAME = 'Fixture Cockpit';
const FIXTURE_REPO_URL = 'https://github.com/fixture/cockpit';
// Full commit ids of the fixture's branches. MAIN_SHA matches the stub's short HEAD `abc1234`.
const MAIN_SHA = 'abc1234abc1234abc1234abc1234abc1234abc12';
const PASS_SHA = '2222222222222222222222222222222222222222';
const FAIL_SHA = '3333333333333333333333333333333333333333';
const OPEN_SHA = '4444444444444444444444444444444444444444';
// What the Inspector must show from the fixture's STATUS.md, per data-insp-section.
const FIXTURE_INSP_TEXT = { 'coffee-brief': 'fixture is humming', 'scope-fence': 'Ship the fixture bridge cleanly' };

function stubScript(name, body) {
  return `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const sawSecrets = Object.keys(process.env).filter((k) => /TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL|SENTINEL/i.test(k));
try { fs.appendFileSync(process.env.P000_STUB_LOG || '/dev/null', JSON.stringify({ bin: ${JSON.stringify(name)}, args, sawSecrets }) + '\\n'); } catch {}
${body}
`;
}

function detectCandidateStudio(targetAbs) {
  const pkg = path.join(targetAbs, 'package.json');
  const st = lstatOrNull(pkg);
  if (!st || st.isSymbolicLink() || !st.isFile()) return false;
  try {
    return JSON.parse(fs.readFileSync(pkg, 'utf8'))?.name === 'project-000';
  } catch {
    return false;
  }
}

// The fixture's two open pull requests, in the shape `gh pr list / view --json` prints: #42 is green and reviewed, #43 is not
// mergeable. `pending` is #42 while its CI is still running (same commit, so its card stays "Ready for Decision"). Everything
// else about it stays mergeable, CLEAN included: Studio judges the merge state first, so BLOCKED would hide the CI gate.
function fixturePrs(at) {
  const open = { state: 'OPEN', isDraft: false, isCrossRepository: false, baseRefName: 'main', mergeable: 'MERGEABLE', mergedAt: null };
  const run = (name, status, conclusion) => ({ __typename: 'CheckRun', name, status, conclusion });
  const ready = {
    ...open, number: 42, title: 'Add fixture bridge', url: `${FIXTURE_REPO_URL}/pull/42`, headRefName: 'feat/fixture-pass', headRefOid: PASS_SHA,
    mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', updatedAt: at(1),
    statusCheckRollup: [run('sandbox-tests', 'COMPLETED', 'SUCCESS'), run('docs-advisory', 'COMPLETED', 'NEUTRAL'), run('live-chrome-opt-in', 'COMPLETED', 'SKIPPED')],
  };
  const pending = { ...ready, statusCheckRollup: [run('sandbox-tests', 'IN_PROGRESS', null)] };
  const blocked = {
    ...open, number: 43, title: 'Draft fixture follow-up', url: `${FIXTURE_REPO_URL}/pull/43`, headRefName: 'feat/fixture-open', headRefOid: OPEN_SHA,
    mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', updatedAt: at(3), statusCheckRollup: [run('ci-build', 'IN_PROGRESS', null)],
  };
  return { ready, pending, blocked };
}

// Everything is offline: `git` and `gh` are stubs. setPr42Pending(true) makes `gh` report #42's CI as still running.
export async function createStudioFixture(target, env = process.env, { bind = true, pr42Pending = false } = {}) {
  const targetAbs = path.resolve(target);
  let studioMod;
  let studioSource;
  let candidateStudio = false;
  if (detectCandidateStudio(targetAbs)) {
    candidateStudio = true;
    const lib = path.join(targetAbs, 'lib', 'studio.mjs');
    const st = lstatOrNull(lib);
    if (!st || st.isSymbolicLink() || !st.isFile()) throw new Error(`candidate Project 000 checkout has no regular lib/studio.mjs: ${lib}`);
    const realLib = fs.realpathSync(lib);
    const expected = path.join(fs.realpathSync(targetAbs), 'lib', 'studio.mjs');
    if (realLib !== expected) throw new Error(`candidate lib/studio.mjs resolves outside the checkout: ${realLib}`);
    studioSource = realLib;
    studioMod = await import(pathToFileURL(realLib).href);
  } else {
    studioSource = fileURLToPath(new URL('./studio.mjs', import.meta.url));
    studioMod = await import('./studio.mjs');
  }
  if (typeof studioMod.createStudioServer !== 'function') throw new Error(`Studio module has no createStudioServer export: ${studioSource}`);

  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-ui-fixture-')));
  const stubBinDir = path.join(root, 'bin');
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'home');
  const stubLog = path.join(stubBinDir, 'invocations.log');
  const pendingFile = path.join(root, 'pr42-pending');
  const setPr42Pending = (flag) => {
    if (flag) fs.writeFileSync(pendingFile, '');
    else fs.rmSync(pendingFile, { force: true });
  };
  const now = Date.now();
  const at = (h) => new Date(now - h * 3600000).toISOString();
  const prs = fixturePrs(at);
  const refs = { main: MAIN_SHA, 'feat/fixture-pass': PASS_SHA, 'feat/fixture-fail': FAIL_SHA, 'feat/fixture-open': OPEN_SHA };
  const refTime = Math.floor(now / 1000) - 8 * 3600;
  try {
    for (const d of [stubBinDir, home, path.join(repo, '.handoff', 'queue')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(stubLog, '');
    setPr42Pending(pr42Pending);
    const stubs = {
      git: `let i = 0;
while (i + 1 < args.length && args[i] === '-c') i += 2;
const a = args.slice(i).join(' ');
if (a === 'rev-parse --show-toplevel') console.log(${JSON.stringify(repo)});
else if (a === 'rev-parse --is-inside-work-tree') console.log('true');
else if (a === 'symbolic-ref --short -q HEAD') console.log('main');
else if (a === 'symbolic-ref -q HEAD') console.log('refs/heads/main');
else if (a === 'rev-parse --short HEAD') console.log('abc1234');
else if (a === 'rev-parse --verify --quiet refs/heads/main' || a === 'rev-parse --verify refs/heads/main') console.log('${MAIN_SHA}');
else if (a === 'rev-parse --git-dir' || a === 'rev-parse --git-common-dir') console.log('.git');
else if (a === 'remote') console.log('origin');
else if (a === 'remote get-url --all origin' || a === 'remote get-url --push --all origin') console.log('${FIXTURE_REPO_URL}.git');
else if (a === 'config --get-all --null remote.origin.url') process.stdout.write('${FIXTURE_REPO_URL}.git\\0');
else if (a.startsWith('config --get')) process.exit(1); // how git reports an absent key
else if (a.startsWith('rev-list ') && a.includes('--count')) console.log('4');
else if (a.startsWith('rev-list ') && a.includes('--max-count=')) console.log('${MAIN_SHA}');
else if (a.startsWith('for-each-ref ') && a.includes('--merged')) process.exit(0);
else if (a.startsWith('for-each-ref ') && a.includes('%09')) console.log(${JSON.stringify(Object.entries(refs).map(([name, sha]) => `${name}\t${sha}\t${refTime}`).join('\n'))});
else if (a.startsWith('for-each-ref ')) console.log(${JSON.stringify(Object.keys(refs).join('\n'))});
else if (a === '--version') console.log('git version 2.0.0-stub');
process.exit(0);`,
      gh: `const cmd = args.slice(0, 2).join(' ');
const pr42 = fs.existsSync(${JSON.stringify(pendingFile)}) ? ${JSON.stringify(prs.pending)} : ${JSON.stringify(prs.ready)};
const open = [pr42, ${JSON.stringify(prs.blocked)}];
if (args[0] === '--version') console.log('gh version 9.9.9-stub');
else if (cmd === 'pr list') console.log(JSON.stringify(args[args.indexOf('--state') + 1] === 'open' ? open : []));
else if (cmd === 'pr view') {
  const pr = open.find((p) => String(p.number) === args[2]);
  if (!pr) process.exit(1);
  console.log(JSON.stringify(pr));
} else if (cmd === 'pr merge') {
  console.error('stub refused unexpected pr merge');
  process.exit(1);
}
process.exit(0);`,
      claude: `console.log('1.0.0 (stub)');`,
      codex: `console.log('codex 0.0.0-stub');`,
      srt: `process.exit(0);`,
    };
    for (const [name, body] of Object.entries(stubs)) {
      fs.writeFileSync(path.join(stubBinDir, name), stubScript(name, body), { mode: 0o755 });
    }
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Rules\n\n**OS Version:** v2.2\n');
    fs.writeFileSync(path.join(repo, 'STATUS.md'), `# ${FIXTURE_NAME} — Current Status\n\n## 2-Sentence Coffee Brief\nThe fixture is humming. Next we ship the fixture bridge.\n\n## Scope Fence\n- **In scope now:** Ship the fixture bridge cleanly.\n- **Not now:** Unscheduled extras.\n`);
    fs.writeFileSync(path.join(repo, 'TASKS.md'), '# Tasks\n\n## T01 · Fixture Active Task\n- todo\n');
    fs.writeFileSync(path.join(repo, 'WORKBOOK.md'), `# ${FIXTURE_NAME} — Project Workbook\n\n## Part One\nHello **world**.\n`);
    fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.*\n.handoff/\n');
    // In-window runs with recorded model names and two repeated failure patterns, so Kaizen's Model Track Record and
    // Repeated Mistakes (2+×) rows really render (older failures share feat/fixture-fail, so the Board stays calm).
    const models = { model_build: 'claude-opus-5-5', model_review: 'gpt-6.3-astra' };
    const fail = (h, issue) => ({ timestamp: at(h), branch: 'feat/fixture-fail', verdict: 'FAIL', rounds: 2, max_rounds: 2, sandbox: 'srt', duration_ms: 90000, brief: 'fixture-fail.md', learning: null, issue, last_blockers: 'BLOCKER: fixture', ...models });
    const runs = [
      fail(6, 'reviewer FAIL: missing input guard on the fixture form'),
      fail(5, 'reviewer FAIL: missing input guard on the fixture form'),
      fail(4, 'Reviewer still FAIL after 2 rounds'),
      { timestamp: at(2), branch: 'feat/fixture-pass', verdict: 'PASS', rounds: 1, max_rounds: 2, sandbox: 'srt', duration_ms: 61000, brief: 'fixture-pass.md', learning: { what: 'Added fixture', how: 'Via stubs', why: 'Prevents drift', watch: 'Edge case' }, issue: null, last_blockers: null, commit_sha: PASS_SHA, pr_url: prs.ready.url, ...models },
      fail(1, 'Reviewer still FAIL after 2 rounds'),
    ];
    fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
    // In-window Pre-Build Plan Reviews, so the plan-review row and its badges render.
    const plans = [
      { timestamp: at(8), brief: 'fixture-pass.md', branch: 'feat/fixture-pass', model_review: 'gpt-6.3-astra', verdict: 'REVISE', duration_ms: 30000, blockers: ['add an input guard', 'name the test'] },
      { timestamp: at(7), brief: 'fixture-pass.md', branch: 'feat/fixture-pass', model_review: 'gpt-6.3-astra', verdict: 'APPROVE', duration_ms: 25000, blockers: [] },
    ];
    fs.writeFileSync(path.join(repo, '.handoff', 'plan-reviews.jsonl'), plans.map((p) => JSON.stringify(p)).join('\n') + '\n');
    // Round history for the newest failure and the PASS only: Playback binds a journal to a run by its start time, so the
    // three older failures stay "not recorded" and both states render.
    const journal = (run, rounds) => rounds.map((round, i) => ({
      schema_version: 1,
      attempt_run_id: `${new Date(Date.parse(run.timestamp) - run.duration_ms).toISOString()}-${run.branch.replace('/', '-')}-f1f1f1f1`,
      attempt: i + 1,
      max_rounds: run.max_rounds,
      timestamp: new Date(Date.parse(run.timestamp) - (rounds.length - 1 - i) * 40000).toISOString(),
      repo,
      branch: run.branch,
      queue_id: null,
      brief: run.brief,
      brief_sha256: null,
      head_sha: null,
      reviewed_hash: null,
      ...models,
      sandbox: run.sandbox,
      stage: 'reviewer',
      check_passed: true,
      tests_passed: true,
      security_alerts: [],
      radar_blocked: [],
      duration_ms: Math.floor(run.duration_ms / rounds.length),
      ...round,
    }));
    const sentBack = { outcome: 'FAIL', reason_code: 'REVIEWER_FAIL', issue: 'reviewer FAIL: missing input guard on the fixture form', blockers: 'BLOCKER: fixture' };
    const approved = { outcome: 'PASS', reason_code: 'REVIEWER_PASS', issue: null, blockers: null };
    const attempts = [
      ...journal(runs.find((r) => r.branch === 'feat/fixture-pass'), [approved]),
      ...journal(runs[runs.length - 1], [sentBack, { ...sentBack, issue: 'Reviewer still FAIL after 2 rounds' }]),
    ];
    fs.writeFileSync(path.join(repo, '.handoff', 'attempts.jsonl'), attempts.map((a) => JSON.stringify(a)).join('\n') + '\n', { mode: 0o600 });
    const ghost = {
      schema_version: 1,
      id: 'fixture-ghost',
      title: 'Fixture form accepted empty input',
      file: 'lib/fixture-form.mjs',
      symbol: 'submitFixture',
      fixed_snippet: 'if (!input) return null;',
      bug_snippet: 'if (false) return null;',
      test_file: 'tests/fixture-form.test.mjs',
      test_pattern: 'rejects empty input',
      runner: 'node-test',
      captured_at: at(3),
      captured_commit: null,
    };
    fs.mkdirSync(path.join(repo, '.handoff', 'ghosts'));
    fs.writeFileSync(path.join(repo, '.handoff', 'ghosts', `${ghost.id}.json`), `${JSON.stringify(ghost, null, 2)}\n`);
    fs.writeFileSync(
      path.join(repo, '.handoff', 'cycles.json'),
      JSON.stringify({ cycleTitle: 'Fixture Cycle', northStar: 'Ship the fixture', weeks: [{ id: 'w1', label: 'Week 1', items: [{ id: 'i1', title: 'Fixture outcome', done: false }] }] }),
    );
    fs.writeFileSync(path.join(repo, '.handoff', 'queue', '01-sample.md'), '# Sample Queued Brief\nDo the sample.\n');
    const configPath = path.join(root, 'studio-projects.json');
    // Studio reads its settings from this file beside the registry.
    fs.writeFileSync(path.join(root, 'studio-settings.json'), `${JSON.stringify({ version: 1, projects: {}, wrapWatermark: { lastSeenAt: null } }, null, 2)}\n`, { mode: 0o600 });

    const baseEnv = scrubbedVerificationEnv(env);
    const fixtureEnv = {
      ...baseEnv,
      HOME: home,
      P000_STUB_LOG: stubLog,
      PATH: `${stubBinDir}${path.delimiter}${baseEnv.PATH ?? env.PATH ?? ''}`,
      PROJECT000_GIT_BIN: path.join(stubBinDir, 'git'),
      PROJECT000_GH_BIN: path.join(stubBinDir, 'gh'),
      PROJECT000_CLAUDE_BIN: path.join(stubBinDir, 'claude'),
      PROJECT000_CODEX_BIN: path.join(stubBinDir, 'codex'),
      PROJECT000_SRT_BIN: path.join(stubBinDir, 'srt'),
    };
    // Inherited from the caller, it would switch the offline `gh` stub off.
    delete fixtureEnv.PROJECT000_STUDIO_NO_GH;
    const studio = studioMod.createStudioServer({ projects: [repo], port: 0, configPath, env: fixtureEnv });
    let port = null;
    if (bind) port = await studio.start();
    return {
      url: bind ? `http://127.0.0.1:${port}/` : null,
      server: studio.server,
      studio,
      studioSource,
      candidateStudio,
      fixtureName: FIXTURE_NAME,
      fixtureRepo: repo,
      stubBinDir,
      stubLog,
      fixtureEnv,
      setPr42Pending,
      async close() {
        try {
          if (bind) await studio.close();
        } finally {
          fs.rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (err) {
    fs.rmSync(root, { recursive: true, force: true });
    throw err;
  }
}

// ───────────────────────── Custom (--ui-cmd / --ui-url) server harness ─────────────────────────

function isConnRefused(err) {
  // Every underlying attempt must demonstrate refusal; an outer ECONNREFUSED alongside any other aggregate error is ambiguous.
  const c = err?.cause ?? err;
  if (Array.isArray(c?.errors) && c.errors.length > 0) return c.errors.every((e) => e?.code === 'ECONNREFUSED');
  return c?.code === 'ECONNREFUSED';
}

function checkRedirect(res, url) {
  if (res.status < 300 || res.status >= 400) return;
  const loc = res.headers?.get?.('location');
  if (!loc) return;
  let dest;
  try {
    dest = new URL(loc, url).toString();
  } catch {
    throw new Error(`${url} redirected to an unparseable Location`);
  }
  try {
    assertLoopbackUrl(dest, 'redirect target');
  } catch {
    throw new Error(`${url} redirects to non-loopback ${dest}`);
  }
}

async function drain(res) {
  try {
    await res.body?.cancel();
  } catch {
    // body already closed
  }
}

export async function startCustomUiServer(uiCmd, uiUrl, { cwd = process.cwd(), env = process.env, readyTimeoutMs = 15000, fetchImpl = globalThis.fetch, spawnImpl = spawn, onUnexpectedExit = null, signal = null } = {}) {
  const url = assertLoopbackUrl(uiUrl);
  if (typeof uiCmd !== 'string' || !uiCmd.trim() || /[\0]/.test(uiCmd)) throw new Error('--ui-cmd must be a non-empty command string');
  if (signal?.aborted) throw new Error('--ui-cmd startup cancelled');
  const combinedSignal = (ms) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
  // Refuse a pre-existing listener: only a clear connection-refused error proves nothing is there.
  let pre = null;
  try {
    pre = await fetchImpl(url, { redirect: 'manual', signal: combinedSignal(3000) });
  } catch (err) {
    if (signal?.aborted) throw new Error('--ui-cmd startup cancelled');
    if (!isConnRefused(err)) throw new Error(`cannot confirm ${url} is free before launch (expected connection refused): ${err?.cause?.code ?? err?.message}`);
  }
  if (pre) {
    await drain(pre);
    throw new Error(`refusing to start --ui-cmd: ${url} is already listening before launch`);
  }
  if (signal?.aborted) throw new Error('--ui-cmd startup cancelled');
  const [shell, shellArgs] = POSIX ? ['sh', ['-c', uiCmd]] : ['cmd', ['/c', uiCmd]];
  const child = spawnImpl(shell, shellArgs, { cwd, env: scrubbedVerificationEnv(env), detached: POSIX, stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true });
  let tail = '';
  for (const s of [child.stdout, child.stderr]) s?.on?.('data', (d) => { tail = (tail + d).slice(-2000); });
  let closing = false;
  const isAlive = () => child.exitCode === null && child.signalCode === null;
  child.on('error', () => {});
  child.on('exit', (code, sig) => {
    if (!closing && onUnexpectedExit) onUnexpectedExit({ code, signal: sig });
  });
  try {
    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
      if (signal?.aborted) throw new Error('--ui-cmd startup cancelled');
      if (!isAlive()) throw new Error(`--ui-cmd exited before ${url} became ready (code ${child.exitCode ?? child.signalCode})${tail ? `: ${tail.trim().split('\n').pop()}` : ''}`);
      let res = null;
      try {
        res = await fetchImpl(url, { redirect: 'manual', signal: combinedSignal(2000) });
      } catch {
        // not listening yet (or cancelled — checked right below)
      }
      if (signal?.aborted) {
        if (res) await drain(res);
        throw new Error('--ui-cmd startup cancelled');
      }
      if (res) {
        await drain(res);
        checkRedirect(res, url);
        break;
      }
      if (Date.now() > deadline) throw new Error(`--ui-cmd did not serve ${url} within ${readyTimeoutMs}ms`);
      await sleep(100);
    }
  } catch (err) {
    closing = true;
    const r = await terminateProcessGroup(child);
    if (!r.ok) err.cleanupResult = r;
    throw err;
  }
  return {
    url,
    child,
    isAlive,
    async close() {
      closing = true;
      return terminateProcessGroup(child);
    },
  };
}

async function probeExistingServer(uiUrl, fetchImpl, signal = null) {
  const url = assertLoopbackUrl(uiUrl);
  if (signal?.aborted) throw new Error('--ui-url probe cancelled');
  const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000);
  let res;
  try {
    res = await fetchImpl(url, { redirect: 'manual', signal: reqSignal });
  } catch (err) {
    if (signal?.aborted) throw new Error('--ui-url probe cancelled');
    throw new Error(`--ui-url ${url} is not reachable: ${err?.cause?.code ?? err?.message}`);
  }
  await drain(res);
  if (signal?.aborted) throw new Error('--ui-url probe cancelled');
  checkRedirect(res, url);
  return url;
}

// ───────────────────────── Chrome launcher ─────────────────────────

export async function launchChrome({ chromePath, userDataDir, env = process.env, timeoutMs = 20000, signal = null }) {
  if (signal?.aborted) throw new Error('Chrome launch cancelled');
  const child = spawn(chromePath, buildChromeArgs(userDataDir), {
    detached: POSIX,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: scrubbedVerificationEnv(env),
    shell: false,
    windowsHide: true,
  });
  child.on('error', () => {});
  let log = '';
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Chrome did not report a DevTools endpoint within ${timeoutMs}ms`)), timeoutMs);
      child.stderr.on('data', (d) => {
        log = (log + d).slice(-4000);
        const m = log.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early (code ${code}): ${log.trim().split('\n').pop() ?? ''}`));
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      signal?.addEventListener?.('abort', () => {
        clearTimeout(timer);
        reject(new Error('Chrome launch cancelled'));
      }, { once: true });
      if (signal?.aborted) {
        clearTimeout(timer);
        reject(new Error('Chrome launch cancelled'));
      }
    });
    return { child, wsUrl };
  } catch (err) {
    const r = await terminateProcessGroup(child);
    if (!r.ok) err.cleanupResult = r;
    throw err;
  }
}

// ───────────────────────── Page-side probes (tagged so test doubles can recognise them) ─────────────────────────

// Spliced into probes: "shown" means a real size and no hidden or fully transparent ancestor.
const SHOWN_JS = `const unhidden = (el) => {
    for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) <= 0) return false; }
    return true;
  };
  const shown = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && unhidden(el);
  };`;
// Spliced in after SHOWN_JS. cutBy: the nearest box from `from` upwards that hides part of `rects` for good, or null. A box
// that scrolls gives its content room to move, but only as far as its real scroll range, and every box further up still
// has to show it somewhere within that room. Both ends of a rect must be reachable; of a line of text (line = true) the full
// height and a square at each end, so a sliver of a window does not count. <body> and <html> are left out: their overflow
// belongs to the viewport. visibleText: the words of `el` that are really painted. Text in a hidden child, without a size, or
// cut off by a clipping box does not count, although textContent would still contain it.
const VISIBLE_TEXT_JS = `const cutBy = (from, rects, line = false) => {
    const scrolls = (v) => v === 'auto' || v === 'scroll', limits = (v) => v === 'hidden' || v === 'clip' || scrolls(v);
    // A span is a piece of len px that can start anywhere from lo to hi.
    const ends = (a, b, len) => [a, Math.max(a, b - len)].map((at) => ({ lo: at, hi: at, len }));
    const xs = rects.flatMap((r) => ends(r.left, r.right, line ? Math.min(r.right - r.left, r.bottom - r.top) : 0));
    const ys = rects.flatMap((r) => ends(r.top, r.bottom, line ? r.bottom - r.top : 0));
    // 0.01px only absorbs floating-point noise.
    const fits = (spans, near, far, [back, ahead]) => spans.every((p) => {
      p.lo = Math.max(p.lo - ahead, near);
      p.hi = Math.min(p.hi + back, far - p.len);
      return p.lo <= p.hi + 0.01;
    });
    // How far the content can still move back and ahead. Browsers round scroll sizes, hence 1px more where there is a range at all.
    const room = (overflow, at, full, seen) => (scrolls(overflow) && full > seen ? [at || 0, Math.max(0, full - seen + 1 - (at || 0))] : [0, 0]);
    const edge = (v) => parseFloat(v) || 0;
    for (let n = from; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n), b = n.getBoundingClientRect();
      if (limits(s.overflowX) && !fits(xs, b.left + edge(s.borderLeftWidth), b.right - edge(s.borderRightWidth), room(s.overflowX, n.scrollLeft, n.scrollWidth, n.clientWidth))) return n;
      if (limits(s.overflowY) && !fits(ys, b.top + edge(s.borderTopWidth), b.bottom - edge(s.borderBottomWidth), room(s.overflowY, n.scrollTop, n.scrollHeight, n.clientHeight))) return n;
    }
    return null;
  };
  const textNodes = (n) => (n.nodeType === 3 ? [n] : [...n.childNodes].flatMap(textNodes));
  const textRects = (t) => {
    const range = document.createRange();
    range.selectNodeContents(t);
    return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  };
  const visibleText = (el) => {
    const painted = (t) => {
      if (!shown(t.parentElement)) return false;
      if (typeof document.createRange !== 'function') return true;
      const rects = textRects(t);
      return rects.length > 0 && !cutBy(t.parentElement, rects, true);
    };
    const read = (n) => (n.nodeType === 3 ? (painted(n) ? n.textContent : '') : [...n.childNodes].map(read).join(''));
    return read(el).replace(/\\s+/g, ' ').trim();
  };`;
const jsShown = (sel) => `/*p000:shown:${encodeURIComponent(sel)}*/(() => { ${SHOWN_JS} return shown(document.querySelector(${JSON.stringify(sel)})); })()`;

// Founder View is read-only everywhere: none of these may be on screen, and neither may a command button without an id.
const PROHIBITED_FOUNDER_SEL = '.dev-only, .launcher-panel, #control-room-btn, #control-room, #runbtn, #planbtn, #syncbtn, #queue-launch, .tab[data-tab="queue"]';
const PROHIBITED_FOUNDER_BTN_RE = /^(Preview|Upgrade|Confirm upgrade|Check plan|Sync)$/i;
const COMMAND_BUTTONS_JS = `[...document.querySelectorAll('button')].filter((b) => ${PROHIBITED_FOUNDER_BTN_RE}.test((b.textContent || '').trim()))`;

// Spliced in after SHOWN_JS: everything visible that Founder View must not show, as short labels.
const FOUNDER_LEAKS_JS = `const prohibited = [...new Set([...document.querySelectorAll(${JSON.stringify(PROHIBITED_FOUNDER_SEL)}), ...${COMMAND_BUTTONS_JS}])].filter(shown)
    .map((n) => (n.id ? '#' + n.id : n.tagName.toLowerCase()) + ' "' + (n.textContent || '').trim().slice(0, 30) + '"');`;

const JS_STATE = `/*p000:state*/(() => {
  const d = document.documentElement, $ = (s) => document.querySelector(s);
  const canvas = $('.canvas'), act = $('.tab.active');
  const q = (s) => (canvas ? canvas.querySelectorAll(s).length : 0);
  // Studio names the open view on the canvas itself (the Guide has no left-rail tab); Mother Hub is not a tab.
  const view = canvas && canvas.dataset.activeTab;
  return {
    href: location.href, readyState: document.readyState,
    theme: d.dataset.theme ?? null, rail: d.dataset.rail ?? null, insp: d.dataset.insp ?? null, dev: d.dataset.dev ?? null,
    activeTab: view ? (view === 'hub' ? null : view) : (act ? act.dataset.tab : null), menuOpen: !!($('#rail') && $('#rail').classList.contains('open')),
    title: $('#ptitle') ? $('#ptitle').textContent : null, projects: document.querySelectorAll('#plist .pitem').length,
    loading: !!canvas && canvas.textContent.includes('Loading…'),
    h2: canvas && canvas.querySelector('h2') ? canvas.querySelector('h2').textContent : '',
    cards: q('.card'), weeks: q('.week'), rows: q('.row'), wbs: q('.wb'), metrics: q('.metric'),
    kaizenReport: q('[data-kaizen-window] .metric'), guideCards: q('.guide-card'),
    engineCircuits: q('.engine-circuit'), xrayToggle: q('#xray-toggle'),
    // Cycles & Weeks is folded inside Board → Future; Health merges Kaizen, Upkeep, Ghosts and Readiness.
    cyclesOpen: q('#cycles-panel'), upkeepSection: q('[data-health-section="upkeep"] .krow'),
    ghostsPanel: q('[data-tour="ghosts"]'), doctorSection: q('[data-health-section="doctor"]'),
    // Mother Hub. .wrap-summary exists only once /api/wraps has answered; .note.warn means it failed or is incomplete.
    hubCards: q('[data-hub-project]'), addBtn: document.querySelectorAll('#addbtn').length,
    wraps: q('[data-tour="wraps"]'), wrapsReady: q('[data-tour="wraps"] .wrap-summary'), wrapsWarn: q('[data-tour="wraps"] .note.warn'),
  };
})()`;

// Real computed-style contrast: every visible <select>, <textarea>, text <input>, .badge, disabled <button> and enabled
// Mother Hub action button on the canvas must reach >= 4.5:1 between its text color and the background it is ACTUALLY
// painted on (its own and every ancestor's semi-transparent fills alpha-composited down to an opaque base). Catches black-on-dark native controls and pale Day badges.
// rootSel limits the measurement to one region. A requested region that is not on the page measures nothing: it never
// falls back to the whole page, so elements outside it can never stand in for the ones that are missing.
export const pageContrastJs = (rootSel = null) => `/*p000:contrast${rootSel ? `:${rootSel.replaceAll('*/', '')}` : ''}*/(() => {
  const MIN = 4.5, bad = [];
  ${SHOWN_JS}
  ${VISIBLE_TEXT_JS}
  const alpha = (v) => (v === undefined ? 1 : String(v).endsWith('%') ? parseFloat(v) / 100 : Number(v));
  // Computed colors arrive as rgb()/rgba() or — for color-mix() tints — as color(srgb r g b / a) with 0..1 channels.
  const parse = (c) => {
    const s = String(c || '').trim();
    let m = s.match(/^color\\(srgb\\s+([-\\d.e]+)\\s+([-\\d.e]+)\\s+([-\\d.e]+)(?:\\s*\\/\\s*([-\\d.e]+%?))?\\s*\\)$/);
    if (m) return { r: Number(m[1]) * 255, g: Number(m[2]) * 255, b: Number(m[3]) * 255, a: alpha(m[4]) };
    m = s.match(/^rgba?\\(([^)]+)\\)$/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean);
    return { r: Number(p[0]), g: Number(p[1]), b: Number(p[2]), a: alpha(p[3]) };
  };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const background = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const raw = getComputedStyle(n).backgroundColor;
      const c = parse(raw);
      if (!c) return null; // an unknown color format is never assumed readable
      if (c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let base = (layers.length && layers[layers.length - 1].a >= 1) ? layers.pop() : { r: 255, g: 255, b: 255, a: 1 };
    while (layers.length) base = over(layers.pop(), base);
    return base;
  };
  // Effective opacity: the product of the element's own and every ancestor's CSS opacity, plus the outermost faded
  // ancestor (the whole group is blended over whatever sits behind IT). opacity: 0.45 on a disabled button is caught.
  const opacityOf = (el) => {
    let o = 1, top = null;
    for (let n = el; n; n = n.parentElement) {
      const raw = getComputedStyle(n).opacity;
      const v = raw === undefined || raw === '' ? 1 : parseFloat(raw);
      if (Number.isFinite(v) && v < 1) { o *= Math.max(0, v); top = n; }
    }
    return { o, top };
  };
  const visible = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && opacityOf(el).o > 0; };
  const root = ${rootSel ? `document.querySelector(${JSON.stringify(rootSel)})` : "document.querySelector('#canvas') || document.body"};
  const kinds = { select: 0, textarea: 0, badge: 0, disabled: 0, button: 0, input: 0, text: 0 };
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  if (!root) return { checked: 0, kinds, bad, scheme };
  // Founder View Mission Board text (section headings, notices, the all-clear strip, the Future plan) is measured too.
  // So is the text of the Inspector, the Control Room and the merge dialog, when one of them is the measured region.
  const BOARD_TEXT = '.bsect .bhead h3, .bnote > span, .allclear, .future .flabel, .future p, .future li, '
    + '#insp h2, #insp h3, #insp p, #insp li, #insp dt, #insp dd, [data-insp-section] h3, [data-insp-section] p, [data-insp-section] li, '
    + '#control-room h2, #control-room h3, #control-room p, #control-room li, #control-room strong, #control-room .gdesc, '
    + '#merge-modal h2, #merge-modal p, #merge-modal a, #merge-modal dt, #merge-modal dd, #merge-modal label, #merge-modal li, #merge-modal li span:not(.badge)';
  // Enabled action buttons: Mother Hub's (Open / Remove on each project card, and + Add Project), the Control Room's, and
  // Merge & Sync with its dialog.
  const HUB_BUTTONS = '.hub-card button:not(:disabled), #addbtn:not(:disabled), #control-room .gear:not(:disabled), #control-room button:not(:disabled), '
    + 'button[data-action="merge-sync"]:not(:disabled), #merge-modal button:not(:disabled)';
  const els = [...root.querySelectorAll('select, textarea, input:not([type="checkbox"]):not([type="radio"]), .badge, button:disabled, ' + HUB_BUTTONS + ', ' + BOARD_TEXT)].filter(visible);
  const words = ${JSON.stringify(Object.entries(FIXTURE_INSP_TEXT).find(([id]) => rootSel === `[data-insp-section="${id}"]`)?.[1] ?? null)};
  // A paragraph's or button's color says nothing about a child with a color of its own, so every element that paints text
  // inside sampled text or buttons is measured too. In an Inspector section that is every element that paints text at all.
  const paints = (t) => {
    const o = t.parentElement;
    return t.textContent.trim() && getComputedStyle(o).visibility !== 'hidden' && opacityOf(o).o > 0 && textRects(t).length > 0;
  };
  const nested = new Set((words ? [root] : els.filter((el) => el.matches(BOARD_TEXT) || el.matches(HUB_BUTTONS) || el.matches('button:disabled'))).flatMap(textNodes).filter(paints).map((t) => t.parentElement));
  for (const el of els) nested.delete(el);
  els.push(...nested);
  for (const el of els) {
    const tag = el.tagName.toLowerCase();
    const kind = nested.has(el) ? 'text' : tag === 'select' ? 'select' : tag === 'textarea' ? 'textarea' : tag === 'input' ? 'input' : el.matches('button:disabled') ? 'disabled' : el.matches(HUB_BUTTONS) ? 'button' : el.matches(BOARD_TEXT) ? 'text' : 'badge';
    kinds[kind]++;
    const fg = parse(getComputedStyle(el).color);
    const bg = background(el);
    if (!fg || !bg) { bad.push(kind + ' "' + (el.textContent || '').trim().slice(0, 30) + '" has a color format the check cannot read'); continue; }
    let f = fg.a < 1 ? over(fg, bg) : fg, b = bg;
    const op = opacityOf(el);
    if (op.o < 1) {
      const under = (op.top.parentElement && background(op.top.parentElement)) || { r: 255, g: 255, b: 255, a: 1 };
      f = over({ ...f, a: op.o }, under);
      b = over({ ...b, a: op.o }, under);
    }
    const r = ratio(f, b);
    if (r < MIN) bad.push(kind + ' "' + ((el.value || el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)) + '" ' + r.toFixed(2) + ':1');
  }
  // An Inspector section is measured by its own visible words: a readable heading or some other prose proves nothing.
  if (words) {
    const prose = els.filter((el) => el.matches('p, li, dt, dd')).map(visibleText).filter(Boolean);
    if (!prose.length) bad.push('no visible prose measured');
    else if (!prose.some((t) => t.includes(words))) bad.push('no visible "' + words + '" measured');
  }
  // Every required Control Room action button must actually be measured (never silently skipped if a class changes).
  if (${rootSel === '#control-room'}) {
    for (const id of ['planbtn', 'syncbtn', 'runbtn']) {
      const btn = root.querySelector('#' + id);
      if (!btn || !els.includes(btn)) bad.push('#' + id + ' was not measured');
    }
  }
  // The same for the merge dialog.
  if (${rootSel === '#merge-modal'}) {
    for (const sel of ['button[data-action="confirm-merge"]', 'button[data-action="recheck-pr"]', '#merge-modal-close']) {
      const btn = root.querySelector(sel);
      if (!btn || !els.includes(btn)) bad.push(sel + ' was not measured');
    }
  }
  return { checked: els.length, kinds, bad, scheme };
})()`;
export const PAGE_CONTRAST_JS = pageContrastJs();

// The active project's name (#ptitle) must stay on screen at every width — the founder always sees which project is active.
export const PAGE_TITLE_JS = `/*p000:title*/(() => {
  const el = document.getElementById('ptitle');
  if (!el) return { exists: false, visible: false, width: 0, text: '' };
  const r = el.getBoundingClientRect();
  let shown = r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= window.innerWidth + 1;
  for (let n = el; n && shown; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) <= 0) shown = false; }
  return { exists: true, visible: shown, width: Math.round(r.width), text: (el.textContent || '').trim() };
})()`;

// Founder View Mission Board: the visible Present · Future · Past sections (in order), zero visible Developer-only
// controls or command buttons anywhere in the document (not just the canvas), the Copy Fix Prompt buttons a founder
// needs, the top-bar ? Guide button, and #plogo as #ptitle's previous sibling (so #ptitle keeps the project name alone).
export const PAGE_BOARD_JS = `/*p000:board*/(() => {
  const d = document.documentElement, $ = (s) => document.querySelector(s);
  ${SHOWN_JS}
  const canvas = $('#canvas') || $('.canvas');
  const all = (sel) => (canvas ? [...canvas.querySelectorAll(sel)] : []);
  // A section counts only when it is on screen AND carries its own visible, non-empty heading.
  const sections = all('[data-board-section]').filter(shown).map((s) => {
    const hd = s.querySelector('h2, h3');
    return { id: s.getAttribute('data-board-section'), heading: hd && shown(hd) ? (hd.textContent || '').trim() : '' };
  });
  const devVisible = [...document.querySelectorAll('.dev-only, .launcher-panel')].filter(shown).length;
  const controlRoomVisible = shown($('#control-room-btn')) || shown($('#control-room'));
  const cliMutatorsVisible = [...new Set([...document.querySelectorAll('#runbtn, #planbtn, #syncbtn, #queue-launch'), ...${COMMAND_BUTTONS_JS}])].filter(shown).length;
  const copyFixVisible = all('[data-action="copy-fix-prompt"]').filter(shown).length;
  const plogo = $('#plogo'), ptitle = $('#ptitle'), guide = $('#guidebtn');
  // #plogo must really show a mark: a loaded local repo logo, or a monogram with visible text.
  const img = plogo && plogo.querySelector('img.repo-logo'), mono = plogo && plogo.querySelector('.repo-mono');
  const markShown = Boolean(plogo && shown(plogo) && ((img && shown(img) && img.complete && img.naturalWidth > 0) || (mono && shown(mono) && (mono.textContent || '').trim().length > 0)));
  return {
    dev: d.dataset.dev ?? null, sections, devVisible, controlRoomVisible, cliMutatorsVisible, copyFixVisible, queueNav: shown($('.tab[data-tab="queue"]')),
    guideBtn: shown(guide) && guide.getAttribute('aria-label') === 'Open Mission Studio Guide',
    plogo: Boolean(plogo && ptitle && plogo.nextElementSibling === ptitle && plogo.getAttribute('aria-hidden') === 'true'), markShown,
    titleTag: ptitle ? ptitle.tagName.toLowerCase() : null,
    title: ptitle ? ptitle.textContent : null, // exact text: no trimming, so padding or a leaked glyph is caught
  };
})()`;

// Everything a founder must never see, looked up across the whole document (top bar, rail, canvas, inspector, dialogs).
export const PAGE_FOUNDER_CLEAN_JS = `/*p000:founder-clean*/(() => {
  ${SHOWN_JS}
  ${FOUNDER_LEAKS_JS}
  return { dev: document.documentElement.dataset.dev ?? null, prohibited };
})()`;

// The Mission Orbit mark: in the top bar (Mother Hub only) and in the left rail. Each mark paints 7 shapes from 7 gradients of
// its own. Two marks that share a gradient id would take each other's colors, so ids must be unique across the page.
export const PAGE_LOGO_JS = `/*p000:logo*/(() => {
  ${SHOWN_JS}
  const idsOf = (svg) => [...svg.querySelectorAll('defs linearGradient[id], defs radialGradient[id]')].map((g) => g.getAttribute('id'));
  const marks = [];
  for (const [slot, sel] of [['top', '#plogo svg.flagship'], ['rail', '.brand svg.flagship']]) {
    const svg = document.querySelector(sel);
    if (!svg) continue;
    const r = svg.getBoundingClientRect(), gradIds = idsOf(svg), s1 = svg.querySelector('.flagship-s1');
    const fills = [...svg.querySelectorAll('path, circle')].map((n) => n.getAttribute('fill') || '').filter((f) => f.startsWith('url(#'));
    marks.push({
      slot, shown: shown(svg), width: r.width, height: r.height, paintedShapes: fills.length, gradIds,
      missingRefs: fills.map((f) => f.slice(5, f.indexOf(')'))).filter((id) => !gradIds.includes(id)),
      s1Color: s1 ? getComputedStyle(s1).stopColor : null,
    });
  }
  const all = [...document.querySelectorAll('svg.flagship')].flatMap(idsOf);
  return {
    legacyCount: document.querySelectorAll('.flagship-tile, .flagship-ring').length, marks,
    duplicateGradIds: [...new Set(all.filter((id, i) => all.indexOf(id) !== i))],
  };
})()`;

// Founder View, Present: which visible cards offer Merge & Sync.
export const PAGE_MERGE_GATING_JS = `/*p000:merge-gating*/(() => {
  ${SHOWN_JS}
  ${FOUNDER_LEAKS_JS}
  const text = (n) => (n.textContent || '').trim();
  const mergeBtns = (root) => [...root.querySelectorAll('button[data-action="merge-sync"]')].filter(shown);
  const cards = [...document.querySelectorAll('[data-board-section="present"] .card')].filter(shown).map((card) => {
    const badge = [...card.querySelectorAll('.badge')].find(shown);
    return {
      badge: badge ? text(badge) : '', needsEye: card.getAttribute('data-needs-eye') === 'true',
      hasPrLink: [...card.querySelectorAll('a')].some((a) => shown(a) && /^Open PR #\\d+$/.test(text(a))), mergeBtns: mergeBtns(card).map(text),
    };
  });
  return { dev: document.documentElement.dataset.dev ?? null, totalMergeBtns: mergeBtns(document).length, cards, prohibited };
})()`;

// The open 2-step merge dialog: its controls, the live CI checks, its geometry, and nothing a founder must never see.
export const PAGE_MERGE_MODAL_JS = `/*p000:merge-modal*/(() => {
  ${SHOWN_JS}
  ${FOUNDER_LEAKS_JS}
  const dialog = document.querySelector('#merge-modal');
  const text = (n) => (n.textContent || '').trim();
  const $ = (sel) => (dialog ? dialog.querySelector(sel) : null);
  const all = (sel) => (dialog ? [...dialog.querySelectorAll(sel)].filter(shown) : []);
  const title = $('#merge-modal-title'), confirm = $('button[data-action="confirm-merge"]'), summary = $('.merge-checks p');
  const label = (n) => '<' + n.tagName.toLowerCase() + '> "' + (text(n) || n.getAttribute('aria-label') || '').slice(0, 30) + '"';
  const layoutBad = [];
  if (shown(dialog)) {
    const dr = dialog.getBoundingClientRect();
    if (dr.left < -1 || dr.right > window.innerWidth + 1 || dr.top < -1 || dr.bottom > window.innerHeight + 1) layoutBad.push('the dialog leaves the viewport');
    if (document.documentElement.scrollWidth > window.innerWidth) layoutBad.push('the page scrolls sideways');
    for (const b of all('button')) {
      const br = b.getBoundingClientRect();
      if (br.left < dr.left - 1 || br.right > dr.right + 1) layoutBad.push(label(b) + ' overflows the dialog');
      else if (b.scrollWidth > b.clientWidth + 1) layoutBad.push(label(b) + ' clips its label');
    }
    for (const el of all('h2, p, dt, dd, li, label, select')) if (el.scrollWidth > el.clientWidth + 1) layoutBad.push(label(el) + ' overflows sideways');
  }
  const cli = dialog ? (dialog.textContent || '').match(/--match-head-commit|--admin|--auto|gh pr merge|project000\\s/gi) : null;
  return {
    dev: document.documentElement.dataset.dev ?? null, open: shown(dialog), title: shown(title) ? text(title) : '',
    confirmVisible: shown(confirm), confirmDisabled: confirm ? Boolean(confirm.disabled) : null, confirmLabel: confirm ? text(confirm) : '',
    recheckVisible: shown($('button[data-action="recheck-pr"]')), closeVisible: shown($('#merge-modal-close')),
    cancelVisible: all('.merge-actions button').some((b) => text(b) === 'Cancel'), strategySelect: shown($('#merge-method')),
    checksSummary: shown(summary) ? text(summary) : '', checkBadges: all('.merge-checks li .badge').map(text),
    prohibited, cliLeaks: [...new Set(cli || [])].map((c) => c.trim()), layoutBad,
  };
})()`;

// The open Inspector: Coffee Brief and Scope Fence are on screen with the fixture's own words, and no text in them runs
// past the inspector, the viewport or any clipping box around it, such as the Scope Fence list (by box, by scroll width, and
// by the rects the text is really painted in).
export const PAGE_INSP_JS = `/*p000:insp*/(() => {
  ${SHOWN_JS}
  ${VISIBLE_TEXT_JS}
  const want = ${JSON.stringify(FIXTURE_INSP_TEXT)}, bad = [];
  const insp = document.querySelector('#insp');
  if (!shown(insp)) return { open: false, sections: 0, bad: ['#insp is missing or hidden'] };
  const ir = insp.getBoundingClientRect();
  // Zero tolerance for what is painted; only scrollWidth, which browsers round, may differ by 1px.
  const outside = (r) => r.left < Math.max(ir.left, 0) || r.right > Math.min(ir.right, window.innerWidth);
  const box = (n) => '<' + n.tagName.toLowerCase() + '>';
  const quote = (n) => ' "' + (n.textContent || '').trim().slice(0, 30) + '"';
  let sections = 0;
  for (const id of Object.keys(want)) {
    const sec = insp.querySelector('[data-insp-section="' + id + '"]');
    if (!shown(sec)) { bad.push(id + ' section is missing or hidden'); continue; }
    sections++;
    const prose = [...sec.querySelectorAll('h2, h3, p, li, dt, dd')].filter(shown);
    // A heading never stands in for the words it introduces, and neither do words nobody can see.
    if (!prose.some((el) => !/^H[23]$/.test(el.tagName) && visibleText(el).includes(want[id]))) bad.push(id + ' does not show "' + want[id] + '"');
    for (const el of [sec, ...prose]) {
      const label = id + (el === sec ? ' section' : ' ' + box(el) + quote(el));
      const r = el.getBoundingClientRect(), cutter = cutBy(el.parentElement, [r]);
      if (outside(r)) bad.push(label + ' leaves the inspector');
      else if (cutter) bad.push(label + ' is cut off by ' + box(cutter));
      else if (el.scrollWidth > el.clientWidth + 1) bad.push(label + ' clips its text');
    }
    if (typeof document.createRange === 'function') {
      // Judged text by text, not through the prose list: words inside a box crushed to zero size are cut off too.
      const texts = textNodes(sec).filter((t) => t.textContent.trim() && unhidden(t.parentElement)).map((t) => ({ t, rects: textRects(t) }));
      if (texts.some(({ rects }) => rects.some(outside))) bad.push(id + ' paints text outside the inspector');
      for (const { t, rects } of texts) {
        const cutter = cutBy(t.parentElement, rects, true);
        if (cutter) bad.push(id + ' text' + quote(t) + ' is cut off by ' + box(cutter));
      }
    }
  }
  return { open: true, sections, bad };
})()`;

export const PAGE_MEASURE_JS = `/*p000:measure*/(() => {
  const el = document.querySelector('.canvas, #canvas, main') || document.body;
  const r = el.getBoundingClientRect(), cs = getComputedStyle(el), vw = window.innerWidth;
  const name = (n) => (n === document.body ? 'body' : n.id ? '#' + n.id : n.className ? '.' + String(n.className).split(' ')[0] : n.tagName.toLowerCase());
  const isOpaque = (n) => {
    for (let cur = n; cur; cur = cur.parentElement) {
      const s = getComputedStyle(cur);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) <= 0) return false;
    }
    return true;
  };
  const clipped = [];
  for (const b of document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')) {
    const br = b.getBoundingClientRect(), bs = getComputedStyle(b);
    if (br.width <= 0 || br.height <= 0 || bs.visibility === 'hidden' || bs.display === 'none' || parseFloat(bs.opacity) <= 0) continue;
    let bad = br.right > vw + 1 || br.left < -1;
    for (let a = b.parentElement; a && !bad && a !== document.documentElement; a = a.parentElement) {
      const as = getComputedStyle(a), ar = a.getBoundingClientRect();
      const hid = (v) => v === 'hidden' || v === 'clip', cx = hid(as.overflowX), cy = hid(as.overflowY);
      if (cx && (ar.width <= 0 || br.right > ar.right + 1 || br.left < ar.left - 1)) bad = true;
      if (cy && (ar.height <= 0 || br.bottom > ar.bottom + 1 || br.top < ar.top - 1)) bad = true;
    }
    if (bad) clipped.push(name(b) + ' "' + (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 30) + '"');
  }
  // Kaizen rows (.krow): the .grow text must never collide with a sibling badge / .kstats group. Two failure shapes:
  // the boxes themselves overlap, OR the boxes are disjoint but the .grow text overflows its box (scrollWidth >
  // clientWidth) and its rendered text rects are painted over the sibling. Both count only above a 1px overlap.
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const kids = (n) => Array.from(n.children || []);
  const has = (n, c) => Boolean(n && n.classList && n.classList.contains(c));
  const sized = (q) => Boolean(q) && q.width > 0 && q.height > 0;
  const textOf = (n) => (n.textContent || '').trim().split(/\\s+/).join(' ').slice(0, 40);
  const collisions = [];
  const krows = { model: 0, plan: 0, pattern: 0 };
  for (const row of document.querySelectorAll('.krow')) {
    if (!has(row, 'krow') || !isOpaque(row)) continue;
    const grow = kids(row).find((c) => has(c, 'grow'));
    if (!grow || !isOpaque(grow)) continue;
    const gr = grow.getBoundingClientRect();
    // A row only counts as populated when a visible, sized badge sits beside the text (the badge itself, or inside a
    // .kstats group). An empty-state message ("No plan reviews in this window yet") has no badges and never counts.
    const badged = (n) => has(n, 'badge') && isOpaque(n) && sized(n.getBoundingClientRect());
    const populated = kids(row).some((sib) => sib !== grow && isOpaque(sib) && sized(sib.getBoundingClientRect()) && (badged(sib) || kids(sib).some(badged)));
    const kind = row.getAttribute ? row.getAttribute('data-krow') : null;
    if (populated && kind && Object.prototype.hasOwnProperty.call(krows, kind)) krows[kind]++;
    // Text is examined even when the .grow box is crushed to zero width — the worst crush must not escape detection.
    let textRects = [];
    if ((!sized(gr) || grow.scrollWidth > grow.clientWidth + 1) && typeof document.createRange === 'function') {
      const range = document.createRange();
      range.selectNodeContents(grow);
      textRects = Array.from(range.getClientRects()).filter(sized);
    }
    for (const sib of kids(row)) {
      if (sib === grow || !isOpaque(sib)) continue;
      const sr = sib.getBoundingClientRect();
      if (!sized(sr)) continue;
      const label = '.krow "' + textOf(grow) + '"', other = has(sib, 'kstats') ? '.kstats' : name(sib);
      if (sized(gr) && hit(gr, sr)) collisions.push(label + ': .grow box overlaps ' + other);
      else if (textRects.some((t) => hit(t, sr))) collisions.push(label + ': .grow text overflows its box into ' + other);
    }
  }
  // Cycles & Weeks North Star: the textarea's width against the content width of the panel it sits in.
  let northStar = null;
  const ns = typeof document.getElementById === 'function' ? document.getElementById('cy-northstar') : null;
  const panel = ns && ns.closest ? ns.closest('.panel') : null;
  if (ns && panel && isOpaque(ns)) {
    const ps = getComputedStyle(panel);
    const available = panel.clientWidth - (parseFloat(ps.paddingLeft) || 0) - (parseFloat(ps.paddingRight) || 0);
    northStar = { width: Math.round(ns.getBoundingClientRect().width), available: Math.round(available) };
  }
  return { selector: name(el), width: Math.round(r.width), height: Math.round(r.height),
    visible: r.width > 0 && r.height > 0 && isOpaque(el),
    scrollWidth: document.documentElement.scrollWidth, innerWidth: vw, clipped, collisions, krows, northStar };
})()`;

// The open Control Room at an intermediate width: its 3 gears and its Check plan, Sync and Run buttons must each sit inside
// the drawer and the viewport (gears also inside their .panel) with unclipped text. Only Gear 2 launches the queue, so a
// separate #queue-launch button must not exist.
export const PAGE_GEARS_JS = `/*p000:gears*/(() => {
  ${SHOWN_JS}
  const vw = window.innerWidth, bad = [];
  const drawer = document.querySelector('#control-room'), dr = drawer ? drawer.getBoundingClientRect() : null;
  const leavesDrawer = (r) => r.left < dr.left || r.right > dr.right;
  const gears = document.querySelectorAll('#control-room .gear');
  for (const g of gears) {
    const r = g.getBoundingClientRect(), panel = g.closest('.panel'), pr = panel ? panel.getBoundingClientRect() : null;
    const label = '.gear "' + (g.textContent || '').trim().slice(0, 30) + '"';
    if (!shown(g)) bad.push(label + ' is hidden or has no size');
    // Zero tolerance: even a 1px overflow of the viewport, the panel, or the button's own text is a clip.
    else if (r.left < 0 || r.right > vw) bad.push(label + ' leaves the viewport');
    else if (!pr) bad.push(label + ' sits outside any .panel');
    else if (r.left < pr.left || r.right > pr.right) bad.push(label + ' overflows its panel');
    else if (pr.left < 0 || pr.right > vw) bad.push(label + ' panel leaves the viewport');
    else if (leavesDrawer(r)) bad.push(label + ' overflows the Control Room');
    else if (g.scrollWidth > g.clientWidth) bad.push(label + ' clips its text');
  }
  const fits = (sel) => {
    const b = drawer ? drawer.querySelector(sel) : null, r = b ? b.getBoundingClientRect() : null;
    const why = !shown(b) ? 'is missing or hidden' : r.left < 0 || r.right > vw ? 'leaves the viewport'
      : leavesDrawer(r) ? 'overflows the Control Room' : b.scrollWidth > b.clientWidth ? 'clips its label' : '';
    if (why) bad.push(sel + ' ' + why);
    return !why;
  };
  const planBtn = fits('#planbtn'), syncBtn = fits('#syncbtn'), runBtn = fits('#runbtn');
  return { drawerOpen: shown(drawer), gears: gears.length, bad, planBtn, syncBtn, runBtn,
    duplicateQueueLaunch: document.querySelectorAll('#queue-launch').length, scrollWidth: document.documentElement.scrollWidth, innerWidth: vw };
})()`;

const jsClick = (sel) => `/*p000:click:${encodeURIComponent(sel)}*/(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`;

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'narrow', width: 680, height: 900 },
];
// Between the 1100px and 760px breakpoints: where the 3 Run Engine gears used to clip (Gear 3 cut off at 842px).
const INTERMEDIATE_VIEWPORT = { name: 'intermediate', width: 842, height: 800 };
// Studio kept open side-by-side with the Antigravity chat: measurement only (no screenshot) on Health and the Cycles drawer.
const SPLIT_VIEWPORT = { name: 'split', width: 600, height: 900 };
const THEMES = ['light', 'dark'];
const TAB_EXPECT = {
  board: { h2: 'Mission Board', key: 'cards' },
  // The 5-node circuit AND the collapsed X-Ray "Peek Inside" toggle must both render (idle / replay mode included).
  engine: { h2: 'Live Engine', key: 'engineCircuits', also: 'xrayToggle' },
  workbooks: { h2: 'Project Whitepaper', key: 'wbs' },
  // `also` (one key or a list, each >= 1): metric cards alone are not proof — they must sit inside a report that was
  // really loaded for a window, beside the Upkeep, 000 / GHOSTS and Readiness sections.
  health: { h2: 'Health', key: 'metrics', also: ['kaizenReport', 'upkeepSection', 'ghostsPanel', 'doctorSection'] },
  setup: { h2: 'Setup & Updates', key: 'rows' },
  // All 6 Guide sections must render (the Guide works even with zero projects registered).
  guide: { h2: 'Mission Studio Guide', key: 'guideCards', min: 6 },
};
const TAB_ORDER = ['engine', 'workbooks', 'health', 'setup', 'guide', 'board'];
// Tabs that exist only in Developer View (none today: the queue lives in the Control Room). The check would switch
// Developer View on (via #devbtn) to visit them, then restore Founder View. The Guide has no left-rail tab in either
// view: it opens from the top-bar #guidebtn.
const DEV_ONLY_TABS = [];
const FOUNDER_SECTIONS = ['present', 'future', 'past'];
const FOUNDER_HEADINGS = { present: 'Present', future: 'Future', past: 'Past' };

// Pure verdicts over the real PAGE_BOARD_JS / PAGE_CONTRAST_JS results (exported so the rules are unit-tested on real
// probe output). Every rule fails closed: a missing measurement, a hidden or empty mark, a section without its own
// visible heading, a padded title, or a contrast pass that measured nothing is never accepted.
export function judgeFounderBoard(b, name) {
  const secs = b && Array.isArray(b.sections) ? b.sections : [];
  const ids = secs.map((x) => x && x.id);
  const sectionsOk = Boolean(b) && b.dev === 'false' && secs.length === FOUNDER_SECTIONS.length
    && FOUNDER_SECTIONS.every((x, i) => ids[i] === x && secs[i].heading === FOUNDER_HEADINGS[x]);
  const sectionsWhy = !b ? 'no measurement' : b.dev !== 'false' ? `view is not Founder View (data-dev=${b.dev})`
    : `visible sections [${secs.map((x) => (x && x.id) + (x && x.heading ? ' "' + x.heading + '"' : ' (no visible heading)')).join(', ')}]`;
  const devOk = Boolean(b) && typeof b.devVisible === 'number' && b.devVisible === 0 && b.queueNav === false
    && b.controlRoomVisible === false && typeof b.cliMutatorsVisible === 'number' && b.cliMutatorsVisible === 0;
  const flag = (v, what) => (v === false ? '' : v === true ? `${what} visible` : `${what} not measured`);
  const count = (v, what) => (typeof v === 'number' ? `${v} ${what} visible` : `${what} not measured`);
  const devWhy = !b ? 'no measurement' : [count(b.devVisible, 'Developer-only control(s)'), flag(b.queueNav, 'Queue tab'), flag(b.controlRoomVisible, 'Control Room'),
    b.cliMutatorsVisible === 0 ? '' : count(b.cliMutatorsVisible, 'command button(s)')].filter(Boolean).join(', ');
  const topOk = Boolean(b) && b.guideBtn === true && b.plogo === true && b.markShown === true && b.titleTag === 'h1' && b.title === name;
  const topWhy = !b ? 'no measurement' : [!b.guideBtn ? '#guidebtn missing or hidden' : '', !b.plogo ? '#plogo is not #ptitle\'s aria-hidden previous sibling' : '',
    !b.markShown ? '#plogo shows no visible logo or monogram' : '', b.titleTag !== 'h1' ? `#ptitle is <${b.titleTag}>, not <h1>` : '',
    b.title !== name ? `#ptitle shows ${JSON.stringify(b.title)}` : ''].filter(Boolean).join(', ');
  return [
    { key: 'sections', ok: sectionsOk, detail: sectionsWhy },
    { key: 'dev', ok: devOk, detail: devWhy },
    { key: 'top', ok: topOk, detail: topWhy },
    { key: 'copyFix', ok: Boolean(b) && b.copyFixVisible >= 1, detail: !b ? 'no measurement' : `${b.copyFixVisible ?? 0} Copy Fix Prompt button(s) visible` },
  ];
}
export function judgeBoardContrast(c, theme) {
  const schemeOk = Boolean(c) && String(c.scheme ?? '').includes(theme);
  const measured = Boolean(c) && Number(c.checked) > 0 && Number(c.kinds && c.kinds.text) > 0;
  const ok = Boolean(c) && Array.isArray(c.bad) && c.bad.length === 0 && schemeOk && measured;
  const detail = !c ? 'no measurement' : [...(Array.isArray(c.bad) ? c.bad : ['no result list']),
    ...(!measured ? [`nothing measured (${Number(c.checked) || 0} element(s), ${Number(c.kinds && c.kinds.text) || 0} text)`] : []),
    ...(!schemeOk ? [`color-scheme "${c.scheme}" is not ${theme}`] : [])].join(', ');
  return { ok, detail };
}

// [ok, why not] pairs → one verdict. As above, a missing measurement never passes.
function verdictOf(rules) {
  const why = rules.filter(([ok]) => !ok).map(([, detail]) => detail);
  return { ok: why.length === 0, detail: why.join(', ') };
}
const emptyList = (v, what) => [Array.isArray(v) && v.length === 0, Array.isArray(v) ? `${what}: ${v.join(', ')}` : `${what}: not measured`];
const isFounderView = (m) => [m.dev === 'false', `view is not Founder View (data-dev=${m.dev})`];

// The Reviewer's silver ribbon: slate in Day (#94A3B8), brushed platinum in Dark (#F8FAFC).
const SILVER = { light: [148, 163, 184], dark: [248, 250, 252] };
function isColor(raw, want) {
  const m = /^(?:rgba?\(|(color\(srgb )\s*)([^)]+)\)$/.exec(String(raw ?? '').trim());
  if (!m || !want) return false;
  const rgb = m[2].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map((v) => Number(v) * (m[1] ? 255 : 1));
  return rgb.length === 3 && rgb.every((v, i) => Math.abs(v - want[i]) < 1);
}
export function judgeMissionOrbitLogo(m, { theme, expectBoth = false } = {}) {
  if (!m) return { ok: false, detail: 'no measurement' };
  const idsOf = (k) => (Array.isArray(k?.gradIds) ? k.gradIds : []);
  const found = (expectBoth ? ['top', 'rail'] : ['rail']).map((slot) => [slot, (Array.isArray(m.marks) ? m.marks : []).find((k) => k?.slot === slot)]);
  return verdictOf([
    [m.legacyCount === 0, `legacy logo tile or ring elements: ${m.legacyCount}`],
    emptyList(m.duplicateGradIds, 'gradient ids used twice'),
    ...found.flatMap(([slot, k]) => (!k ? [[false, `${slot} mark is missing`]] : [
      [k.shown === true, `${slot} mark is hidden`],
      [k.width >= 16 && k.height >= 16, `${slot} mark is only ${k.width}x${k.height}`],
      [k.paintedShapes >= 7, `${slot} mark paints ${k.paintedShapes} of 7 shapes`],
      [idsOf(k).length >= 7, `${slot} mark has ${idsOf(k).length} of 7 gradients`],
      emptyList(k.missingRefs, `${slot} mark has no gradient for`),
      [isColor(k.s1Color, SILVER[theme]), `${slot} mark silver is ${k.s1Color}, not the ${theme} color`],
    ])),
    ...(expectBoth ? [[new Set(found.flatMap(([, k]) => idsOf(k))).size >= 14 && found.every(([slot, k]) => idsOf(k).every((id) => id.startsWith(`${slot}-`))),
      'the two marks do not each have gradient ids of their own']] : []),
  ]);
}

const READY_BADGE = /^PR #\d+ Ready for Decision$/;
// expectEligible = false: the Ready card's CI is still running, so no card at all may offer Merge & Sync.
export function judgeMergeGating(g, { expectEligible = true } = {}) {
  if (!g) return { ok: false, detail: 'no measurement' };
  const cards = Array.isArray(g.cards) ? g.cards : [];
  const isReady = (c) => c.needsEye === false && READY_BADGE.test(c.badge);
  const without = (c) => Array.isArray(c.mergeBtns) && c.mergeBtns.length === 0;
  const offering = cards.filter((c) => !without(c));
  const names = offering.map((c) => `"${c.badge}"`).join(', ') || 'no card';
  return verdictOf([
    isFounderView(g),
    emptyList(g.prohibited, 'visible'),
    [cards.some((c) => c.hasPrLink === true && !isReady(c) && without(c)), 'no other open PR card without Merge & Sync'],
    [cards.some((c) => c.needsEye === true && without(c)), 'no needs-attention card without Merge & Sync'],
    ...(expectEligible ? [
      [g.totalMergeBtns === 1, `${g.totalMergeBtns} Merge & Sync button(s) visible, expected 1`],
      [offering.length === 1 && isReady(offering[0]) && offering[0].mergeBtns?.length === 1 && offering[0].mergeBtns[0] === 'Merge & Sync',
        `Merge & Sync must be on exactly one Ready for Decision card, found on ${names}`],
    ] : [
      [g.totalMergeBtns === 0 && offering.length === 0, `${g.totalMergeBtns} Merge & Sync button(s) visible while CI is pending, on ${names}`],
      [cards.some(isReady), 'no Ready for Decision card on the Board'],
    ]),
  ]);
}

export function judgeMergeModal(m) {
  if (!m) return { ok: false, detail: 'no measurement' };
  if (m.open !== true) return { ok: false, detail: 'the merge dialog is not open' };
  const badges = Array.isArray(m.checkBadges) ? m.checkBadges : [];
  const controls = { recheckVisible: 'Re-check GitHub', closeVisible: 'the close button', cancelVisible: 'Cancel', strategySelect: 'the merge strategy' };
  return verdictOf([
    isFounderView(m),
    [/^Merge PR #42$/.test(m.title), `the title is "${m.title}"`],
    [m.confirmVisible === true, 'the confirm button is missing or hidden'],
    [m.confirmDisabled === false, 'the confirm button is not enabled'],
    [m.confirmLabel === 'Confirm Merge & Sync', `the confirm button says "${m.confirmLabel}"`],
    ...Object.entries(controls).map(([key, what]) => [m[key] === true, `${what} is missing or hidden`]),
    [/neutral or skipped/i.test(m.checksSummary ?? ''), `the checks summary says "${m.checksSummary}"`],
    ...['Passed', 'Neutral', 'Skipped'].map((b) => [badges.includes(b), `no visible ${b} check badge`]),
    emptyList(m.prohibited, 'visible'),
    emptyList(m.cliLeaks, 'command text'),
    emptyList(m.layoutBad, 'layout'),
  ]);
}
const MIN_CANVAS = 320;

// ───────────────────────── Main orchestrator ─────────────────────────

async function defaultStartTarget({ mode, targetDir, uiUrl, uiCmd, env, fetchImpl, onUnexpectedExit, readyTimeoutMs, signal }) {
  if (mode === 'studio') {
    const fx = await createStudioFixture(targetDir, env, { bind: true });
    return { url: fx.url, studioSource: fx.studioSource, candidateStudio: fx.candidateStudio, serverOwned: true, stubLog: fx.stubLog, setPr42Pending: fx.setPr42Pending, isAlive: () => true, close: async () => { await fx.close(); return { ok: true }; } };
  }
  if (uiCmd !== undefined && uiCmd !== null) {
    const srv = await startCustomUiServer(uiCmd, uiUrl, { cwd: targetDir, env, fetchImpl, onUnexpectedExit, readyTimeoutMs, signal });
    return { url: srv.url, studioSource: null, candidateStudio: false, serverOwned: true, isAlive: srv.isAlive, close: () => srv.close() };
  }
  const url = await probeExistingServer(uiUrl, fetchImpl, signal);
  return { url, studioSource: null, candidateStudio: false, serverOwned: false, isAlive: () => true, close: async () => ({ ok: true }) };
}

export async function verifyUi(options = {}, deps = {}) {
  const d = { findChrome, launchChrome, connectCdp: createCdpClient, startTarget: defaultStartTarget, fetchImpl: globalThis.fetch, sleep, ...deps };
  const env = options.env ?? process.env;
  const targetDir = path.resolve(options.targetDir ?? '.');
  const hasUiUrl = options.uiUrl !== undefined && options.uiUrl !== null;
  const hasUiCmd = options.uiCmd !== undefined && options.uiCmd !== null;
  const mode = hasUiUrl || hasUiCmd ? 'custom' : 'studio';
  const t0 = Date.now();
  const timeoutMs = options.timeoutMs ?? 60000;
  const result = {
    completed: false, ok: false, mode, url: null, studio_source: null, candidate_studio: false, server_owned: false,
    chrome: null, checks: [], failures: [], screenshots: [], cleanup_ok: true, duration_ms: 0,
  };
  const failSet = new Set();
  const fail = (msg) => {
    if (!failSet.has(msg)) {
      failSet.add(msg);
      result.failures.push(msg);
    }
  };
  const check = (name, ok, detail = '') => {
    result.checks.push({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) });
    if (!ok) fail(`${name}${detail ? `: ${detail}` : ''}`);
    return Boolean(ok);
  };
  let cancelled = false;
  const cancelAc = new AbortController();
  let interrupt;
  const interrupted = new Promise((_, rej) => {
    interrupt = (err) => {
      cancelled = true;
      cancelAc.abort(err);
      rej(err);
    };
  });
  interrupted.catch(() => {});
  const deadlineTimer = setTimeout(() => interrupt(new Error(`ui-check timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
  const onAbort = () => interrupt(new Error(`ui-check aborted (${options.signal?.reason?.message ?? options.signal?.reason ?? 'signal'})`));
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  let target = null;
  let chrome = null;
  let cdp = null;
  let userDataDir = null;
  // Startup resources are acquired through here so a timeout/abort mid-startup can never orphan them: late arrivals are still
  // assigned, and the finally block waits for every in-flight acquisition before tearing down.
  const pendingStarts = [];
  const acquire = (make, assign) => {
    if (cancelled) throw new Error('ui-check cancelled before startup step');
    const p = make().then(
      (v) => {
        assign(v);
        return v;
      },
      (err) => {
        if (err?.cleanupResult) trackCleanup('startup process group', err.cleanupResult);
        throw err;
      },
    );
    pendingStarts.push(p.catch(() => {}));
    return p;
  };
  const trackCleanup = (label, r) => {
    if (!r || r.ok === false) {
      result.cleanup_ok = false;
      fail(`cleanup failed: ${label}${r?.error ? ` (${r.error})` : ''}`);
    }
  };

  const work = async () => {
    const chromePath = d.findChrome(env);
    if (!chromePath) {
      fail('Chrome not found: set PROJECT000_CHROME_BIN (or CHROME_BIN) to a Chrome/Chromium executable');
      return;
    }
    result.chrome = { path: chromePath };
    await acquire(() => d.startTarget({
      signal: cancelAc.signal,
      mode, targetDir, uiUrl: options.uiUrl, uiCmd: options.uiCmd, env, fetchImpl: d.fetchImpl,
      onUnexpectedExit: ({ code, signal }) => {
        fail(`--ui-cmd server exited unexpectedly (code ${code}, signal ${signal})`);
        interrupt(new Error('custom UI server crashed mid-run'));
      },
    }), (t) => {
      target = t;
    });
    if (cancelled) return;
    result.url = target.url;
    result.studio_source = target.studioSource ?? null;
    result.candidate_studio = Boolean(target.candidateStudio);
    result.server_owned = Boolean(target.serverOwned);
    assertLoopbackUrl(target.url);

    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-ui-chrome-'));
    await acquire(() => d.launchChrome({ chromePath, userDataDir, env, signal: cancelAc.signal }), (c) => {
      chrome = c;
    });
    if (cancelled) return;
    // Connect CDP with cancellation awareness: if a timeout/abort fires while a connection is pending, do not wait for a
    // slow/unresponsive connect promise in finally — close any late-arriving socket immediately when it settles.
    const cdpConn = Promise.resolve(d.connectCdp(chrome.wsUrl, { signal: cancelAc.signal })).then((rawCdp) => {
      if (cancelled) {
        try {
          rawCdp?.close?.();
        } catch {
          // already closed
        }
        throw new Error('ui-check cancelled before CDP ready');
      }
      // Wrap send so no further CDP commands can ever be dispatched after timeout/cancellation.
      cdp = {
        send(method, params, sessionId) {
          if (cancelled || cancelAc.signal.aborted) return Promise.reject(new Error('ui-check cancelled'));
          return rawCdp.send(method, params, sessionId);
        },
        on: (...a) => rawCdp.on(...a),
        close: () => rawCdp.close(),
      };
      return cdp;
    });
    cdpConn.catch(() => {});
    await Promise.race([cdpConn, interrupted]);
    if (cancelled) return;

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const fmtArg = (a) => String(a?.value ?? a?.description ?? a?.type ?? '');
    cdp.on('Runtime.exceptionThrown', (p) => fail(`uncaught page exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'unknown'}`));
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') fail(`console.error: ${(p.args ?? []).map(fmtArg).join(' ').slice(0, 300)}`);
    });
    let mainFrameId = null;
    let mainFrameFailed = false;
    cdp.on('Network.responseReceived', (p, s) => {
      if (s === sid && p.type === 'Document' && (mainFrameId === null || p.frameId === mainFrameId) && p.response?.status >= 400) {
        mainFrameFailed = true;
        fail(`main-frame HTTP ${p.response.status} on ${p.response.url}`);
      }
    });
    const containment = await setupContainment(cdp, sid, {
      onViolation: (m) => fail(`containment: ${m}`),
      onHttpError: (m) => fail(m),
      onError: (m) => fail(`containment: ${m}`),
      onFatal: (err) => interrupt(err),
    });

    const ev = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid);
      if (r.exceptionDetails) throw new Error(`page evaluation failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result?.value;
    };
    const waitFor = async (fn, timeout = 8000) => {
      for (const start = Date.now(); ; ) {
        const v = await fn();
        if (v) return v;
        if (Date.now() - start > timeout * (options.waitScale ?? 1)) return null;
        await d.sleep(100);
      }
    };
    const setView = async (vp, theme) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 2, mobile: false }, sid);
      if (theme) await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }, sid);
    };
    const measure = async () => {
      let prev = null;
      let m = await ev(PAGE_MEASURE_JS);
      for (let i = 0; i < 8; i++) {
        prev = m;
        await d.sleep(50);
        m = await ev(PAGE_MEASURE_JS);
        if (m && prev && m.width === prev.width && m.scrollWidth === prev.scrollWidth && m.clipped.length === prev.clipped.length
          && (m.collisions ?? []).length === (prev.collisions ?? []).length) break;
      }
      return m;
    };
    const geometry = async (label) => {
      const m = await measure();
      if (!m) return check(`${label}: geometry`, false, 'no measurement');
      const ok1 = check(`${label}: ${m.selector} visible with width >= ${MIN_CANVAS}`, m.visible && m.width >= MIN_CANVAS, `width ${m.width}`);
      const ok2 = check(`${label}: no horizontal overflow`, m.scrollWidth <= m.innerWidth, `scrollWidth ${m.scrollWidth} > innerWidth ${m.innerWidth}`);
      const ok3 = check(`${label}: no clipped buttons`, m.clipped.length === 0, m.clipped.join(', '));
      const collisions = m.collisions ?? [];
      const ok4 = check(`${label}: no text/badge collisions`, collisions.length === 0, collisions.join(', '));
      return ok1 && ok2 && ok3 && ok4;
    };
    const click = async (sel) => {
      const hit = await ev(jsClick(sel));
      if (!hit) check(`control ${sel} exists`, false, 'selector not found');
      return Boolean(hit);
    };
    // click, then require the DOM state to flip (disconnected handlers fail here, before geometry is trusted)
    const flipCheck = async (label, sel, read, expected) => {
      if (!(await click(sel))) return false;
      const got = await waitFor(async () => (read(await ev(JS_STATE)) === expected ? true : null), 3000);
      return check(label, got, `expected ${JSON.stringify(expected)} after clicking ${sel}`);
    };
    const shot = async (vp, theme) => {
      if (options.noScreenshots) return;
      const name = `${mode}-${vp.name}-${theme}.png`;
      try {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
        const buf = Buffer.from(data, 'base64');
        const dims = { expectedWidth: vp.width * 2, expectedHeight: vp.height * 2 };
        const info = validatePngBuffer(buf, { label: name, ...dims });
        const outDir = options.outDir ?? path.join(targetDir, '.handoff', 'ui-check');
        const file = writeScreenshotSafely(outDir, name, buf, { ...dims, ...(deps.gitRunner ? { gitRunner: deps.gitRunner } : {}) });
        result.screenshots.push({ name, path: file, width: info.width, height: info.height, bytes: info.bytes });
        check(`${vp.name}/${theme}: screenshot ${name}`, true);
      } catch (err) {
        check(`${vp.name}/${theme}: screenshot ${name}`, false, err.message);
      }
    };

    // ── navigate ──
    await setView(VIEWPORTS[0], 'light');
    const nav = await cdp.send('Page.navigate', { url: target.url }, sid);
    mainFrameId = nav.frameId ?? null;
    if (nav.errorText) {
      check('navigation', false, nav.errorText);
      return;
    }
    await containment.drain();
    if (mainFrameFailed) return;
    const loaded = await waitFor(async () => ((await ev(JS_STATE))?.readyState === 'complete' ? true : null), 15000);
    check('page load', loaded, 'document did not reach readyState=complete');
    const st0 = await ev(JS_STATE);
    if (!loaded || /^chrome-error:/.test(st0?.href ?? '')) {
      check('page is a real document', !/^chrome-error:/.test(st0?.href ?? ''), st0?.href);
      return;
    }

    const logoCheck = async (prefix, theme, expectBoth) => {
      const v = judgeMissionOrbitLogo(await ev(PAGE_LOGO_JS), { theme, expectBoth });
      check(`${prefix}: Mission Orbit logo renders cleanly in the ${expectBoth ? 'top bar and rail' : 'rail'}`, v.ok, v.detail);
    };
    if (mode === 'studio') {
      // Studio always lands on Mother Hub: verify it in Light and Dark, then open the fixture project from there.
      // `last` is the newest polled state, so a failure reports what was on screen when the wait gave up.
      let last = st0;
      const waitForState = (ready) => waitFor(async () => {
        const s = await ev(JS_STATE);
        last = s;
        return s && ready(s) ? s : null;
      }, 15000);
      const hubReady = await waitForState((s) => s.title === 'Mission Hub' && s.h2 === 'Mission Hub' && s.projects >= 1 && s.hubCards >= 1
        && s.addBtn === 1 && s.wraps >= 1 && s.wrapsReady >= 1 && s.wrapsWarn === 0 && !s.loading);
      if (!check('studio loaded Mother Hub', Boolean(hubReady), `#ptitle="${last?.title}" h2="${last?.h2}" #plist .pitem=${last?.projects} hubCards=${last?.hubCards} addBtn=${last?.addBtn} wraps=${last?.wraps} wrapsReady=${last?.wrapsReady} wrapsWarn=${last?.wrapsWarn} loading=${last?.loading}`)) return;
      const hubContrast = async (prefix, theme) => {
        const c = await ev(PAGE_CONTRAST_JS);
        const missing = !c ? ['no measurement'] : ['badge', 'button'].filter((k) => !(c.kinds?.[k] >= 1)).map((k) => `no visible ${k} measured`);
        const schemeOk = Boolean(c) && String(c.scheme ?? '').includes(theme);
        check(`${prefix}: Mother Hub badges & controls contrast >= 4.5:1`, Boolean(c) && missing.length === 0 && c.bad.length === 0 && schemeOk,
          [...missing, ...(c?.bad ?? []), ...(c && !schemeOk ? [`color-scheme "${c.scheme}" is not ${theme}`] : [])].join(', '));
      };
      await geometry('hub/light');
      await hubContrast('hub/light', 'light');
      await logoCheck('hub/light', 'light', true);
      // Each flip waits for Studio's 150ms color transition to settle before anything is measured.
      await flipCheck('hub: theme light → dark', '#themebtn', (s) => s.theme, 'dark');
      await d.sleep(200);
      await geometry('hub/dark');
      await hubContrast('hub/dark', 'dark');
      await logoCheck('hub/dark', 'dark', true);
      await flipCheck('hub: theme dark → light', '#themebtn', (s) => s.theme, 'light');
      await d.sleep(200);
      // Not flipCheck: opening a project loads its data, which may take longer than flipCheck's 3s.
      const opened = (await click('#plist .pitem')) && (await waitForState((s) => s.title === FIXTURE_NAME && s.projects >= 1 && !s.loading));
      if (!check('studio loaded fixture data', Boolean(opened), `#ptitle="${last?.title}" h2="${last?.h2}" #plist .pitem=${last?.projects} loading=${last?.loading}`)) return;
      // The first GitHub answer arrives after the Board has rendered. Nothing about merging is judged before it is in.
      const answered = await waitFor(async () => ((await ev(PAGE_MERGE_GATING_JS))?.totalMergeBtns >= 1 ? true : null), 8000);
      check('studio fixture: Board shows the GitHub answer', answered, 'no Merge & Sync button appeared');
    }

    // Native controls, badges and disabled buttons inside the open Cycles & Weeks drawer (never the Board around it): real
    // rendered contrast (incl. effective CSS opacity) >= 4.5:1 in this theme, at 1440px, 842px and 680px.
    const cyclesContrast = async (prefix, theme) => {
      const c = await ev(pageContrastJs('#cycles-panel'));
      const missing = !c ? ['no measurement'] : ['select', 'textarea', 'badge', 'disabled'].filter((k) => !(c.kinds?.[k] >= 1)).map((k) => `no visible ${k} measured`);
      const schemeOk = Boolean(c) && String(c.scheme ?? '').includes(theme);
      check(`${prefix}: Board Cycles controls, badges & disabled buttons contrast >= 4.5:1`, Boolean(c) && missing.length === 0 && c.bad.length === 0 && schemeOk,
        [...missing, ...(c?.bad ?? []), ...(c && !schemeOk ? [`color-scheme "${c.scheme}" is not ${theme}`] : [])].join(', '));
    };
    // Opens the folded Cycles & Weeks drawer on the Board, runs `fn` inside it, then always folds it away again so every
    // other Board check sees the calm default. A drawer that never opened has nothing to measure and nothing to close.
    const withCyclesDrawer = async (prefix, fn) => {
      const opened = await flipCheck(`${prefix}: Cycles drawer opens`, '#cycles-toggle', (s) => s.cyclesOpen >= 1 && s.weeks >= 1, true);
      try {
        if (opened) await fn();
      } finally {
        if (opened || (await ev(JS_STATE))?.cyclesOpen >= 1) await flipCheck(`${prefix}: Cycles drawer closes`, '#cycles-toggle', (s) => s.cyclesOpen === 0, true);
      }
    };
    const cyclesDrawerCheck = (prefix, theme) => withCyclesDrawer(prefix, async () => {
      await geometry(`${prefix}: Board Cycles drawer`);
      await cyclesContrast(prefix, theme);
    });
    // Switches to `tab` as a real transition (on narrow: open #menu → click the tab → close #menu), then requires the
    // tab's loaded content and clean geometry. Returns false when the tab could not be reached.
    // Developer View on / off through the real #devbtn, with the view flip verified (data-dev on <html>).
    const setDevView = (prefix, on, why) => flipCheck(`${prefix}: ${on ? `Developer View on ${why}` : `Founder View restored ${why}`}`, '#devbtn', (s) => s.dev, on ? 'true' : 'false');
    const tabVisitor = (prefix, narrow) => async (tab) => {
      const select = async (name, label) => {
        // The Guide opens from the top-bar ? button in both views, so the narrow left rail is not involved.
        if (name === 'guide') return flipCheck(label, '#guidebtn', (s) => s.activeTab, name);
        if (narrow && !(await flipCheck(`${prefix}: #menu opens rail for tab ${name}`, '#menu', (s) => s.menuOpen, true))) return false;
        const ok = await flipCheck(label, `.tab[data-tab="${name}"]`, (s) => s.activeTab, name);
        if (narrow && !(await flipCheck(`${prefix}: #menu closes rail after tab ${name}`, '#menu', (s) => s.menuOpen, false))) return false;
        return ok;
      };
      if ((await ev(JS_STATE))?.activeTab === tab) {
        const other = tab === 'health' ? 'board' : 'health';
        if (!(await select(other, `${prefix}: tab ${other} becomes active (pre-switch)`))) return false;
      }
      // A Developer-only tab is visited in Developer View, then Founder View is restored (which lands on the board).
      const devFor = DEV_ONLY_TABS.includes(tab) && (await ev(JS_STATE))?.dev !== 'true';
      if (devFor && !(await setDevView(prefix, true, `for tab ${tab}`))) return false;
      try {
        if (!(await select(tab, `${prefix}: tab ${tab} becomes active`))) return false;
        const exp = TAB_EXPECT[tab];
        const min = exp.min ?? 1;
        const also = [exp.also ?? []].flat();
        let seen = null;
        const content = await waitFor(async () => {
          seen = await ev(JS_STATE);
          return seen.h2 === exp.h2 && seen[exp.key] >= min && also.every((k) => seen[k] >= 1) ? seen : null;
        }, 5000);
        check(`${prefix}: tab ${tab} shows loaded content`, content, `expected "${exp.h2}" with ${exp.key} >= ${min}${also.length ? ` inside a loaded report (${also.map((k) => `${k} >= 1`).join(', ')})` : ''}; found "${seen?.h2}" with ${[exp.key, ...also].map((k) => `${k}=${seen?.[k]}`).join(', ')}`);
        await geometry(`${prefix}: tab ${tab}`);
        return true;
      } finally {
        if (devFor) await setDevView(prefix, false, `after tab ${tab}`);
      }
    };
    // Founder View Mission Board: Present · Future · Past, no Developer-only controls on screen, Copy Fix Prompt on cards
    // that need attention, the ? Guide button and #plogo beside an exact #ptitle, and readable board text / badges
    // (>= 4.5:1) in this theme.
    const founderBoardCheck = async (prefix, theme) => {
      const [sec, dev, top, copyFix] = judgeFounderBoard(await ev(PAGE_BOARD_JS), FIXTURE_NAME);
      check(`${prefix}: Founder View Mission Board shows Present · Future · Past`, sec.ok, sec.detail);
      check(`${prefix}: Founder View hides Developer-only controls`, dev.ok, dev.detail);
      check(`${prefix}: top bar shows #guidebtn and #plogo beside an exact #ptitle`, top.ok, top.detail);
      check(`${prefix}: Founder View shows Copy Fix Prompt on needs-attention cards`, copyFix.ok, copyFix.detail);
      const con = judgeBoardContrast(await ev(PAGE_CONTRAST_JS), theme);
      check(`${prefix}: Founder View Mission Board text & badges contrast >= 4.5:1`, con.ok, con.detail);
      const gating = judgeMergeGating(await ev(PAGE_MERGE_GATING_JS));
      check(`${prefix}: Merge & Sync is offered on the verified green PR card only`, gating.ok, gating.detail);
    };
    // Re-reads a probe until it is ready to be judged (a click renders a moment later); otherwise the newest answer is judged.
    const settled = async (expression, ready, timeout = 3000) => (await waitFor(async () => { const v = await ev(expression); return ready(v) ? v : null; }, timeout)) ?? (await ev(expression));
    const founderCleanCheck = async (prefix, where) => {
      const clean = (c) => Boolean(c && c.dev === 'false' && Array.isArray(c.prohibited) && c.prohibited.length === 0);
      // Only the switch to Founder View is waited for. Its first confirmed reading is final: a control on screen then is a
      // failure, even when it is gone a moment later.
      const c = await settled(PAGE_FOUNDER_CLEAN_JS, (v) => Boolean(v && v.dev === 'false'));
      check(`${prefix}: Founder View is read-only ${where}`, clean(c),
        !c ? 'no measurement' : c.dev !== 'false' ? `view is not Founder View (data-dev=${c.dev})` : Array.isArray(c.prohibited) ? `visible: ${c.prohibited.join(', ')}` : 'no result list');
    };
    // Step 1 of a merge only: opens the dialog, waits for its live pre-check, and always closes it again. Step 2 (the
    // confirm button) is measured but NEVER clicked.
    const mergeModalCheck = async (prefix, theme) => {
      const isShown = async () => (await ev(jsShown('#merge-modal'))) === true;
      if (!(await click('button[data-action="merge-sync"]'))) return;
      try {
        const m = await settled(PAGE_MERGE_MODAL_JS, (v) => Boolean(v && v.open === true && v.confirmVisible === true && v.confirmDisabled === false), 8000);
        const v = judgeMergeModal(m);
        check(`${prefix}: MergeModal shows the live pre-check and an enabled confirm step`, v.ok, v.detail);
        await d.sleep(200); // the confirm button has just been enabled: let its color transition finish
        const c = await ev(pageContrastJs('#merge-modal'));
        const con = judgeBoardContrast(c, theme);
        const missing = ['button', 'badge', 'select', 'text'].filter((k) => !(c?.kinds?.[k] > 0)).map((k) => `no visible ${k} measured`);
        check(`${prefix}: MergeModal text, badges & buttons contrast >= 4.5:1`, con.ok && missing.length === 0, [con.detail, ...missing].filter(Boolean).join(', '));
        await founderCleanCheck(prefix, 'with MergeModal open');
      } finally {
        if (await isShown()) await click('#merge-modal-close');
        const gone = await waitFor(async () => ((await isShown()) ? null : true), 3000);
        check(`${prefix}: MergeModal closes without merging`, gone, '#merge-modal is still on screen');
      }
    };
    // PR #42's CI is flipped to "still running" on the fixture server: its card must stay Ready for Decision, without the button.
    const pendingCiCheck = async () => {
      const get = async (route) => {
        // These requests run outside Chrome's interception, so a redirect is refused here, never followed.
        const res = await d.fetchImpl(new URL(route, target.url).toString(), { redirect: 'manual', signal: AbortSignal.any([cancelAc.signal, AbortSignal.timeout(15000)]) });
        if (!res.ok) throw new Error(`HTTP ${res.status} on /${route}`);
        return res.json();
      };
      // → why the Board could not be brought to the pending state, or null.
      const reopenPending = async () => {
        try {
          const list = await get('api/projects');
          const route = `api/projects/${encodeURIComponent(list.projects[0].id)}/state`;
          // refresh=1 is required: awaitGh=1 alone only waits for a refresh already under way, and the cached answer is fresh.
          let query = 'refresh=1&awaitGh=1';
          let reason = null;
          // Only `ci_pending` counts: a card blocked for any other reason says nothing about the CI gate.
          const flipped = await waitFor(async () => {
            const state = await get(`${route}?${query}`);
            query = 'awaitGh=1';
            const readiness = (state.activeRuns ?? []).find((r) => r.board?.pr?.number === 42)?.board.mergeReadiness;
            reason = readiness?.reasonCode ?? null;
            return readiness?.eligible === false && reason === 'ci_pending' ? true : null;
          });
          if (!flipped) return `the fixture server never reported pending CI for PR #42 (last reason: ${reason ?? 'none'})`;
        } catch (err) {
          return `could not refresh the fixture server: ${err.message}`;
        }
        // Through Mother Hub, so the project is really loaded again.
        if (!(await click('#hubbtn')) || !(await waitFor(async () => ((await ev(JS_STATE))?.title === 'Mission Hub' ? true : null)))) return 'Mother Hub did not open';
        return (await click('#plist .pitem')) ? null : 'the fixture project did not open again';
      };
      try {
        target.setPr42Pending(true);
        const problem = await reopenPending();
        const v = problem ? { ok: false, detail: problem } : judgeMergeGating(
          await settled(PAGE_MERGE_GATING_JS, (g) => Array.isArray(g?.cards) && g.cards.some((c) => c.badge === 'PR #42 Ready for Decision'), 8000), { expectEligible: false });
        check('studio fixture: pending-CI Ready card hides Merge & Sync', v.ok, v.detail);
      } finally {
        target.setPr42Pending(false);
      }
    };
    // Every `gh` call of this run is in the stub's log. A log that cannot be read proves nothing, so it fails.
    const noMergeCallsCheck = () => {
      let merges = null;
      let detail;
      try {
        const calls = fs.readFileSync(target.stubLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        merges = calls.filter((c) => c.bin === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge').length;
        detail = `${merges} call(s) recorded`;
      } catch (err) {
        detail = `the gh stub log could not be read: ${err.message}`;
      }
      check('studio fixture: zero gh pr merge calls', merges === 0, detail);
    };
    // The open Inspector beside an open project. Each section's contrast is judged alone, so neither can stand in for the other.
    const inspectorCheck = async (prefix, theme) => {
      const good = (i) => Boolean(i && i.open === true && i.sections === 2 && Array.isArray(i.bad) && i.bad.length === 0);
      const i = await settled(PAGE_INSP_JS, good);
      check(`${prefix}: inspector shows an unclipped Coffee Brief and Scope Fence`, good(i), !i ? 'no measurement' : Array.isArray(i.bad) ? i.bad.join(', ') : 'no result list');
      for (const [id, label] of [['coffee-brief', 'Coffee Brief'], ['scope-fence', 'Scope Fence']]) {
        const con = judgeBoardContrast(await ev(pageContrastJs(`[data-insp-section="${id}"]`)), theme);
        check(`${prefix}: inspector ${label} text contrast >= 4.5:1`, con.ok, con.detail);
      }
    };
    // Developer View → #control-room-btn → the drawer is measured → Founder View again, with nothing left behind.
    const controlRoomCheck = async (prefix, theme) => {
      const inDev = (await ev(JS_STATE))?.dev === 'true' || (await setDevView(prefix, true, 'for the Control Room'));
      const btn = inDev && (await waitFor(async () => ((await ev(jsShown('#control-room-btn'))) === true ? true : null), 3000));
      if (check(`${prefix}: #control-room-btn is visible in Developer View`, btn, 'missing or hidden')) await click('#control-room-btn');
      const isOpen = (v) => Boolean(v && v.drawerOpen === true);
      let g = await settled(PAGE_GEARS_JS, (v) => isOpen(v) && v.gears === 3);
      // Without the drawer this would only measure the page behind it. The checks below fail in that case.
      if (isOpen(g)) {
        await geometry(`${prefix}: Developer Control Room`);
        g = await ev(PAGE_GEARS_JS); // geometry waits for the layout to settle, so only a reading taken after it counts
      }
      const open = isOpen(g);
      const bad = g && Array.isArray(g.bad) ? g.bad : ['no result list'];
      check(`${prefix}: Control Room gears & action buttons fit inside the drawer and viewport`,
        open && g.gears === 3 && bad.length === 0 && g.planBtn === true && g.syncBtn === true && g.runBtn === true && g.duplicateQueueLaunch === 0 && g.scrollWidth <= g.innerWidth,
        !g ? 'no measurement' : !open ? 'the Control Room is not open' : g.gears !== 3 ? `expected 3 .gear buttons, found ${g.gears}` : bad.length ? bad.join(', ')
          : g.duplicateQueueLaunch !== 0 ? `duplicate #queue-launch buttons: ${g.duplicateQueueLaunch}` : `scrollWidth ${g.scrollWidth}, innerWidth ${g.innerWidth}`);
      const c = await ev(pageContrastJs('#control-room'));
      const con = judgeBoardContrast(c, theme);
      const buttons = (Number(c?.kinds?.button) || 0) + (Number(c?.kinds?.disabled) || 0);
      check(`${prefix}: Control Room text & buttons contrast >= 4.5:1`, con.ok && buttons > 0, [con.detail, buttons > 0 ? '' : 'no visible button measured'].filter(Boolean).join(', '));
      if ((await ev(JS_STATE))?.dev === 'true') await setDevView(prefix, false, 'after the Control Room');
      await founderCleanCheck(prefix, 'after the Control Room');
    };
    const exerciseStudioControls = async (vp, theme) => {
      const prefix = `${vp.name}/${theme}`;
      const narrow = vp.name !== 'desktop';
      const visitTab = tabVisitor(prefix, narrow);
      // The calm, folded Board is judged first, then the Cycles & Weeks drawer inside it.
      const boardChecks = async () => {
        await founderBoardCheck(prefix, theme);
        if (!narrow) await mergeModalCheck(prefix, theme);
        await cyclesDrawerCheck(prefix, theme);
      };
      if (!narrow) {
        for (const [key, btn, label] of [['rail', '#toggle-rail', 'left rail'], ['insp', '#toggle-insp', 'inspector']]) {
          const from = (await ev(JS_STATE))?.[key];
          const to = from === 'open' ? 'closed' : 'open';
          for (const [was, now] of [[from, to], [to, from]]) {
            if (!(await flipCheck(`${prefix}: ${label} ${was} → ${now}`, btn, (s) => s[key], now))) continue;
            await geometry(`${prefix}: ${label} ${now}`);
            if (key === 'insp' && now === 'open') await inspectorCheck(prefix, theme);
          }
        }
        // 'board' is the initial tab, so it is verified LAST as a real transition back from another tab.
        for (const tab of TAB_ORDER) {
          if (!(await visitTab(tab))) continue;
          if (tab === 'board') await boardChecks();
          if (tab === 'setup') await founderCleanCheck(prefix, 'on Setup & Updates');
          if (tab !== 'health') continue;
          // The collapsed-rail layout must also hold on a non-board tab (the canvas stays in its own grid track).
          const from = (await ev(JS_STATE))?.rail;
          const to = from === 'open' ? 'closed' : 'open';
          if (await flipCheck(`${prefix}: tab health left rail ${from} → ${to}`, '#toggle-rail', (s) => s.rail, to)) await geometry(`${prefix}: tab health with left rail ${to}`);
          if (await flipCheck(`${prefix}: tab health left rail ${to} → ${from}`, '#toggle-rail', (s) => s.rail, from)) await geometry(`${prefix}: tab health with left rail ${from}`);
        }
      } else {
        const open0 = (await ev(JS_STATE))?.menuOpen;
        if (await flipCheck(`${prefix}: #menu opens rail`, '#menu', (s) => s.menuOpen, !open0)) await geometry(`${prefix}: rail open`);
        if (await flipCheck(`${prefix}: #menu closes rail`, '#menu', (s) => s.menuOpen, open0)) await geometry(`${prefix}: rail closed`);
        // Every tab is also verified at the narrow width (zero overflow, zero clipped buttons), and Cycles & Weeks'
        // native controls, badges and disabled buttons keep >= 4.5:1 contrast at 680px too.
        for (const tab of TAB_ORDER) {
          if (!(await visitTab(tab))) continue;
          if (tab === 'board') await boardChecks();
          if (tab === 'setup') await founderCleanCheck(prefix, 'on Setup & Updates');
        }
      }
    };
    const titleCheck = async (prefix) => {
      const t = await ev(PAGE_TITLE_JS);
      check(`${prefix}: active project title #ptitle stays visible`, Boolean(t && t.visible && t.text === FIXTURE_NAME),
        !t ? 'no measurement' : !t.exists ? '#ptitle missing' : !t.visible ? `#ptitle hidden or clipped (width ${t.width})` : `#ptitle shows "${t.text}"`);
    };

    for (const vp of VIEWPORTS) {
      const tag = vp.name;
      if (mode === 'studio') {
        for (const theme of THEMES) {
          await setView(vp, theme);
          const themeNow = (await ev(JS_STATE))?.theme;
          if (themeNow !== theme) await flipCheck(`${tag}: theme ${themeNow} → ${theme}`, '#themebtn', (s) => s.theme, theme);
          await geometry(`${tag}/${theme}`);
          await titleCheck(`${tag}/${theme}`);
          if (tag === 'desktop') await logoCheck(`${tag}/${theme}`, theme, false); // below 760px the rail is folded away
          await shot(vp, theme);
          await exerciseStudioControls(vp, theme);
        }
      } else {
        for (const theme of THEMES) {
          await setView(vp, theme);
          await geometry(`${tag}/${theme}`);
          await shot(vp, theme);
        }
      }
    }
    if (mode === 'studio') {
      // 842px sits between the 1100px and 760px breakpoints: Board, Control Room (all 3 gears) and Cycles drawer in BOTH themes.
      const vp = INTERMEDIATE_VIEWPORT;
      for (const theme of THEMES) {
        const prefix = `${vp.name}/${theme}`;
        await setView(vp, theme);
        const themeNow = (await ev(JS_STATE))?.theme;
        if (themeNow !== theme) {
          await flipCheck(`${prefix}: theme ${themeNow} → ${theme}`, '#themebtn', (s) => s.theme, theme);
          // Let Studio's 150ms body background/color theme transition settle before measuring board contrast.
          await d.sleep(200);
        }
        await titleCheck(prefix);
        if ((await ev(JS_STATE))?.activeTab !== 'board') await flipCheck(`${prefix}: tab board becomes active`, '.tab[data-tab="board"]', (s) => s.activeTab, 'board');
        await geometry(`${prefix}: tab board`);
        await founderBoardCheck(prefix, theme);
        await controlRoomCheck(prefix, theme);
        await cyclesDrawerCheck(prefix, theme);
      }
      // 600px split-screen: Kaizen rows must be really populated (model, plan-review AND repeated-mistake rows) before
      // their collision measurement is trusted, and the North Star textarea must fill its panel. Measurement only.
      const split = SPLIT_VIEWPORT;
      const sTheme = 'light';
      const sPrefix = `${split.name}/${sTheme}`;
      await setView(split, sTheme);
      const sThemeNow = (await ev(JS_STATE))?.theme;
      if (sThemeNow !== sTheme) await flipCheck(`${sPrefix}: theme ${sThemeNow} → ${sTheme}`, '#themebtn', (s) => s.theme, sTheme);
      await titleCheck(sPrefix);
      const visitSplit = tabVisitor(sPrefix, true);
      const populated = (m) => Boolean(m && m.krows && m.krows.model >= 1 && m.krows.plan >= 1 && m.krows.pattern >= 1);
      const nsFills = (m) => Boolean(m && m.northStar && m.northStar.available > 0 && m.northStar.width >= m.northStar.available - 2);
      if (await visitSplit('health')) {
        const m = (await waitFor(async () => { const x = await ev(PAGE_MEASURE_JS); return populated(x) ? x : null; }, 5000)) ?? (await ev(PAGE_MEASURE_JS));
        const k = m?.krows ?? {};
        if (check(`${sPrefix}: tab health shows populated model, plan-review & repeated-mistake rows`, populated(m),
          `model rows ${k.model ?? 0}, plan-review rows ${k.plan ?? 0}, repeated-mistake rows ${k.pattern ?? 0}`)) {
          check(`${sPrefix}: tab health populated rows have no text/badge collisions`, (m.collisions ?? []).length === 0, (m.collisions ?? []).join(', '));
        }
      }
      if (await visitSplit('board')) {
        await withCyclesDrawer(sPrefix, async () => {
          const m = (await waitFor(async () => { const x = await ev(PAGE_MEASURE_JS); return nsFills(x) ? x : null; }, 3000)) ?? (await ev(PAGE_MEASURE_JS));
          const ns = m?.northStar;
          check(`${sPrefix}: Board Cycles North Star textarea fills the panel width`, nsFills(m),
            !ns ? 'North Star textarea not found' : `textarea width ${ns.width} < available panel width ${ns.available}`);
          await geometry(`${sPrefix}: Board Cycles drawer`);
        });
      }
      // 600px Founder View Mission Board in BOTH Day and Dark: Present · Future · Past, zero overflow / clipped buttons.
      for (const theme of THEMES) {
        const bPrefix = `${split.name}/${theme}`;
        await setView(split, theme);
        const now = (await ev(JS_STATE))?.theme;
        if (now !== theme) await flipCheck(`${bPrefix}: theme ${now} → ${theme}`, '#themebtn', (s) => s.theme, theme);
        if (theme !== sTheme) await titleCheck(bPrefix);
        // Live Engine at 600px: circuit + X-Ray toggle render, zero overflow / clipped buttons (stacked circuit layout).
        await tabVisitor(bPrefix, true)('engine');
        if (await tabVisitor(bPrefix, true)('board')) {
          await founderBoardCheck(bPrefix, theme);
          await mergeModalCheck(bPrefix, theme);
        }
      }
      if (typeof target.setPr42Pending === 'function') {
        await setView(VIEWPORTS[0], 'light');
        const now = (await ev(JS_STATE))?.theme;
        if (now !== 'light') await flipCheck(`studio fixture: theme ${now} → light`, '#themebtn', (s) => s.theme, 'light');
        await pendingCiCheck();
      }
      if (target.stubLog) noMergeCallsCheck();
    }
    await containment.drain();
    result.completed = true;
  };

  try {
    const w = work();
    w.catch(() => {});
    await Promise.race([w, interrupted]);
  } catch (err) {
    fail(`ui-check error: ${err.message}`);
  } finally {
    clearTimeout(deadlineTimer);
    cancelled = true;
    cancelAc.abort();
    options.signal?.removeEventListener?.('abort', onAbort);
    await Promise.allSettled(pendingStarts);
    try {
      cdp?.close();
    } catch {
      // already closed
    }
    if (chrome) trackCleanup('Chrome process group', await (chrome.terminate ? chrome.terminate() : terminateProcessGroup(chrome.child)));
    let alive = true;
    if (target) {
      alive = target.isAlive();
      try {
        trackCleanup('UI target', await target.close());
      } catch (err) {
        trackCleanup('UI target', { ok: false, error: err.message });
      }
    }
    if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
    if (target && !alive) fail('custom UI server is no longer running at the end of the run');
    result.ok = result.completed && result.failures.length === 0;
    result.duration_ms = Date.now() - t0;
  }
  return result;
}

// ───────────────────────── CLI entrypoint ─────────────────────────

export async function runUiCheck(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'ui-url': { type: 'string' },
        'ui-cmd': { type: 'string' },
        'out-dir': { type: 'string' },
        'no-screenshots': { type: 'boolean' },
        json: { type: 'boolean' },
        timeout: { type: 'string' },
      },
    });
  } catch (err) {
    console.error(`ERROR  ${err.message}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) {
    console.error('ERROR  ui-check takes at most one [target-dir]');
    return 1;
  }
  const targetDir = path.resolve(positionals[0] ?? '.');
  const tst = lstatOrNull(targetDir);
  if (!tst || !tst.isDirectory()) {
    console.error(`ERROR  target-dir is not a directory: ${targetDir}`);
    return 1;
  }
  if (values['ui-url'] !== undefined && !values['ui-url'].trim()) {
    console.error('ERROR  --ui-url must be a non-empty loopback URL');
    return 1;
  }
  if (values['ui-cmd'] !== undefined && !values['ui-cmd'].trim()) {
    console.error('ERROR  --ui-cmd must be a non-empty command string');
    return 1;
  }
  if (values['ui-cmd'] !== undefined && values['ui-url'] === undefined) {
    console.error('ERROR  --ui-cmd requires --ui-url (the loopback URL the command will serve)');
    return 1;
  }
  const timeoutRaw = values.timeout ?? '60';
  if (!/^\d+$/.test(timeoutRaw) || Number(timeoutRaw) < 5 || Number(timeoutRaw) > 600) {
    console.error('ERROR  --timeout must be an integer 5..600 (seconds)');
    return 1;
  }
  if (values['ui-url'] !== undefined) {
    try {
      assertLoopbackUrl(values['ui-url'], '--ui-url');
    } catch (err) {
      console.error(`ERROR  ${err.message}`);
      return 1;
    }
  }
  const ac = new AbortController();
  const onSig = (sig) => () => ac.abort(new Error(sig));
  const hInt = onSig('SIGINT');
  const hTerm = onSig('SIGTERM');
  process.on('SIGINT', hInt);
  process.on('SIGTERM', hTerm);
  let result;
  try {
    result = await verifyUi({
      targetDir,
      uiUrl: values['ui-url'],
      uiCmd: values['ui-cmd'],
      outDir: values['out-dir'] ? path.resolve(values['out-dir']) : path.join(targetDir, '.handoff', 'ui-check'),
      noScreenshots: Boolean(values['no-screenshots']),
      timeoutMs: Number(timeoutRaw) * 1000,
      signal: ac.signal,
    });
  } catch (err) {
    console.error(`ERROR  ${err.message}`);
    return 1;
  } finally {
    process.off('SIGINT', hInt);
    process.off('SIGTERM', hTerm);
  }
  const pass = result.ok === true && result.cleanup_ok === true;
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
    return pass ? 0 : 1;
  }
  console.log(`Project 000 ui-check  →  ${result.url ?? '(no target started)'}  [${result.mode}${result.candidate_studio ? ', candidate Studio' : ''}]\n`);
  for (const c of result.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.ok || !c.detail ? '' : ` — ${c.detail}`}`);
  for (const f of result.failures) if (!result.checks.some((c) => !c.ok && f.startsWith(c.name))) console.log(`FAIL  ${f}`);
  for (const s of result.screenshots) console.log(`SHOT  ${s.path} (${s.width}×${s.height})`);
  if (!result.cleanup_ok) console.log('FAIL  cleanup: a spawned process group did not confirm exit');
  console.log(`\nRESULT: ${pass ? 'PASS' : 'FAIL'} (${result.checks.filter((c) => c.ok).length} passed, ${result.failures.length} failed, ${result.duration_ms}ms)`);
  return pass ? 0 : 1;
}
