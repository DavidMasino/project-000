// Switchboard v1 — `project000 run` / `project000 logs`. Zero dependencies (Node.js >= 22 built-ins only).
// Relay: Builder (claude -p) → local fence (project000 check + --test-cmd, sandboxed) → Reviewer (codex exec -s read-only)
// with a hard --max-rounds breaker, reviewer tamper guard, optional PASS-only PR, and a .handoff/runs.jsonl logbook.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  resolveSandbox, runSandboxed, runSandboxedShell, runWithGroupWatchdog, scrubbedVerificationEnv, scrubbedBuilderEnv, isLoaderEnvVar,
  scrubbedReviewerEnv, buildCodexReviewerArgs, assertSafeProjectCodexConfig, sanitizedChildEnv,
} from './sandbox.mjs';
import { checkOsUpdate } from './updates.mjs';
import { detectClaudeAuthExpiry } from './doctor.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');
const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_BIN = process.execPath;
export const FORBIDDEN_BRANCHES = ['main', 'master', 'HEAD'];
const MAX_FEEDBACK = 4000;
const MAX_BUFFER = 64 * 1024 * 1024;
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

export const bins = () => ({
  claude: process.env.PROJECT000_CLAUDE_BIN || 'claude',
  codex: process.env.PROJECT000_CODEX_BIN || 'codex',
  gh: process.env.PROJECT000_GH_BIN || 'gh',
  srt: process.env.PROJECT000_SRT_BIN || 'srt',
});

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

export function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

// Prepended to every host `git` spawn: a repo-configured `core.fsmonitor` command (attacker-controlled once a Builder can
// write .git/config) never executes. Legitimate repo hooks are deliberately left intact (SECURITY.md: never bypass them).
// `-c` also reaches nested git children (hooks) via GIT_CONFIG_PARAMETERS.
export const SAFE_GIT_FLAGS = Object.freeze(['-c', 'core.fsmonitor=false']);

// Prepended unconditionally to every host `git` spawn, plus carried in GIT_CONFIG_PARAMETERS (appended last so it beats
// any inherited override) as belt and braces.
export function hardenedGitArgs(args) {
  return [...SAFE_GIT_FLAGS, ...args];
}
export function hardenedGitEnv(env = process.env, extra = {}) {
  const prev = env.GIT_CONFIG_PARAMETERS;
  return { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...extra,
    GIT_CONFIG_PARAMETERS: `${prev ? `${prev} ` : ''}'core.fsmonitor=false'` };
}

// Non-interactive `gh`: never prompt (auth / confirm), never print an update nag, never colorize, never ask for Git
// credentials — an unattended overnight run fails fast instead of hanging on a TTY nobody is watching.
export function hardenedGhEnv(env = process.env) {
  return {
    ...env,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GIT_TERMINAL_PROMPT: '0',
    NO_COLOR: '1',
  };
}

// macOS sleep guard: `caffeinate -ims -w <pid>` keeps the machine (idle, system, disk) awake while this process runs,
// and exits on its own if we die. No-op off darwin, when opted out (PROJECT000_NO_SLEEP_GUARD=1), when an outer guard
// is already active, or when the binary is missing/unexecutable (e.g. inside `srt`). Returns an idempotent stop().
export function startSleepGuard({ platform = process.platform, env = process.env, pid = process.pid } = {}) {
  if (platform !== 'darwin') return () => {};
  if (env.PROJECT000_NO_SLEEP_GUARD === '1' || env.PROJECT000_SLEEP_GUARD_ACTIVE === '1') return () => {};
  const bin = env.PROJECT000_CAFFEINATE_BIN || '/usr/bin/caffeinate';
  let child;
  let failed = false;
  try {
    child = spawn(bin, ['-ims', '-w', String(pid)], {
      cwd: os.tmpdir(),
      env: sanitizedChildEnv(env),
      stdio: 'ignore',
      shell: false,
      detached: false,
      windowsHide: true,
    });
    child.on('error', () => {
      failed = true;
    });
    child.unref();
  } catch {
    return () => {};
  }
  // A failed spawn (ENOENT / EACCES) leaves no real pid: never signal then — kill(0) would hit our own process group.
  if (!Number.isInteger(child.pid) || child.pid <= 0) return () => {};
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    try {
      if (!failed && child.exitCode === null && child.signalCode === null && !child.killed) child.kill('SIGTERM');
    } catch {
      // already exited
    }
  };
}

export function withSleepGuard(fn, opts) {
  const stop = startSleepGuard(opts);
  try {
    return fn();
  } finally {
    stop();
  }
}

// GIT_TERMINAL_PROMPT=0: fetch/pull/push fail fast instead of hanging on an interactive credential prompt.
export function git(cwd, args, { env = process.env } = {}) {
  return spawnSync('git', hardenedGitArgs(args), {
    cwd,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    env: hardenedGitEnv(env),
  });
}

const GIT_ASYNC_MAX_OUTPUT = 4 * 1024 * 1024;

// Non-blocking twin of git() for long-lived servers (Mission Studio): never stalls the event loop on a slow repository.
// The child leads its own process group (POSIX) so a timeout kills git AND any helper it spawned. Always resolves
// { status, stdout, stderr, error } — status is null and error is set on spawn failure, timeout, or output overflow.
export function gitAsync(cwd, args, { env = process.env, timeoutMs = 10000 } = {}) {
  return new Promise((resolve) => {
    const posix = process.platform !== 'win32';
    let child;
    try {
      child = spawn('git', hardenedGitArgs(args), {
        cwd,
        env: hardenedGitEnv(env),
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        detached: posix,
        windowsHide: true,
      });
    } catch (err) {
      resolve({ status: null, stdout: '', stderr: '', error: err });
      return;
    }
    const out = [];
    const errOut = [];
    let bytes = 0;
    let failure = null;
    let settled = false;
    const killTree = () => {
      if (!child.pid) return;
      if (posix) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      } else {
        const tk = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', shell: false, windowsHide: true });
        tk.on('error', () => child.kill('SIGKILL'));
      }
    };
    const abort = (code, message) => {
      if (failure) return;
      failure = Object.assign(new Error(message), { code });
      killTree();
    };
    const timer = setTimeout(() => abort('ETIMEDOUT', `git ${args[0] ?? ''} timed out after ${timeoutMs}ms`), timeoutMs);
    const finish = (status, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = failure ?? error ?? null;
      resolve({ status: err ? null : status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(errOut).toString('utf8'), error: err });
    };
    const collect = (sink) => (chunk) => {
      bytes += chunk.length;
      if (bytes > GIT_ASYNC_MAX_OUTPUT) return abort('ENOBUFS', 'git output exceeded the 4 MB cap');
      sink.push(chunk);
    };
    child.stdout.on('data', collect(out));
    child.stderr.on('data', collect(errOut));
    child.on('error', (err) => finish(null, err));
    child.on('close', (code) => finish(code, null));
  });
}

function isHardLinkOrSymlinkAncestor(root, rel) {
  if (!rel) return false;
  if (findSymlinkAncestor(root, rel)) return true;
  const st = lstatOrNull(path.join(root, rel));
  return Boolean(st?.isFile() && st.nlink !== 1);
}

// Tree hash of <head> + the current working-tree bytes of `paths`, built in a private temp index (the real index is
// untouched). Returns null on any failure or when a protected / hard-linked / symlink-ancestor path is involved.
export function reviewedTreeHash(root, head, paths) {
  if (!head || [...paths].some((p) => isSecretOrHandoff(p) || isHardLinkOrSymlinkAncestor(root, p))) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'project000-index-'));
  try {
    const env = hardenedGitEnv(process.env, { GIT_INDEX_FILE: path.join(tmp, 'index') });
    const run = (args) => spawnSync('git', hardenedGitArgs(args), { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, env });
    if (run(['read-tree', head]).status !== 0) return null;
    // `-f` preserves deliberately force-added non-protected ignored files already visible in `porcelainEntries(root)`
    // (protected paths were rejected above; un-staged ignored files never appear in `paths`).
    if (paths.size && run(['--literal-pathspecs', 'add', '-A', '-f', '--', ...paths]).status !== 0) return null;
    const t = run(['write-tree']);
    return t.status === 0 ? t.stdout.trim() || null : null;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export const GIT_AUTH_HINT ="(hint: run 'gh auth setup-git' and retry)";

export function isGitAuthError(text) {
  return /terminal prompts disabled|authentication failed|could not read username|permission denied \(publickey\)/i.test(String(text ?? ''));
}

// Push-destination classification (pure: no subprocess, no network). Strict allowlist: whatever is not provably canonical
// GitHub or a provably clean non-GitHub destination is 'unresolved-github', so callers fail closed.
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const STRICT_HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const GITHUB_HOSTS = new Set(['github.com', 'ssh.github.com']);
const OWNER_REPO_SEG_RE = /^[A-Za-z0-9._-]+$/;
// '<scheme>://<user>@<host>' (lowercase scheme/host, exact-case user) → the only explicit port accepted for that form.
const GITHUB_URL_PORTS = new Map([
  ['https://github.com', '443'],
  ['ssh://git@github.com', '22'],
  ['ssh://git@ssh.github.com', '443'],
  ['git://github.com', '9418'],
]);

const isValidPort = (portStr) => /^[1-9]\d{0,4}$/.test(portStr) && Number(portStr) <= 65535;
const isValidRepoSegment = (seg) => OWNER_REPO_SEG_RE.test(seg) && !seg.startsWith('-') && seg !== '.' && seg !== '..';

function extractSlug(repoPath, { allowTrailingSlash }) {
  if (/[?#\\%]/.test(repoPath)) return null;
  const trimmed = allowTrailingSlash && repoPath.endsWith('/') && !repoPath.endsWith('.git/') ? repoPath.slice(0, -1) : repoPath;
  const parts = trimmed.split('/');
  if (parts.length !== 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, '');
  return isValidRepoSegment(owner) && isValidRepoSegment(repo) ? `${owner}/${repo}` : null;
}

// '<owner>/<repo>' for a canonical GitHub remote URL, else null. Scheme and host are case-insensitive; the SSH username
// must be exactly 'git'.
export function parseGithubRepoSlug(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl !== rawUrl.trim() || CONTROL_CHAR_RE.test(rawUrl)) return null;
  if (rawUrl.includes('://')) {
    const m = /^([A-Za-z]+):\/\/([^\/?#:@\\]+@)?([^\/?#:@\\]+)(?::(\d+))?\/(.*)$/.exec(rawUrl);
    if (!m) return null;
    const [, scheme, userAt = '', host, port, repoPath] = m;
    const defaultPort = GITHUB_URL_PORTS.get(`${scheme.toLowerCase()}://${userAt}${host.toLowerCase()}`);
    if (!defaultPort || (port !== undefined && port !== defaultPort)) return null;
    return extractSlug(repoPath, { allowTrailingSlash: true });
  }
  const scp = /^git@([^\/?#:@\\]+):(.*)$/.exec(rawUrl);
  if (!scp || !GITHUB_HOSTS.has(scp[1].toLowerCase())) return null;
  return extractSlug(scp[2], { allowTrailingSlash: false });
}

// → { kind: 'github', slug } | { kind: 'non-github' } | { kind: 'unresolved-github', error }. Judges the URL text only: it
// cannot see SSH host aliases or insteadOf rewrites, so pass the URL git resolved for pushing.
export function classifyOriginPushUrl(rawUrl) {
  const unresolved = (reason) => ({ kind: 'unresolved-github', error: reason });
  if (typeof rawUrl !== 'string' || !rawUrl || CONTROL_CHAR_RE.test(rawUrl) || rawUrl.trim() === '') {
    return unresolved('Push destination is empty, not text, or contains control characters');
  }
  const slug = parseGithubRepoSlug(rawUrl);
  if (slug) return { kind: 'github', slug };

  // '<helper>::<address>' hands the address to an external program, whatever the address looks like.
  if (rawUrl.includes('::')) {
    return unresolved('Git remote helper destinations have external transport semantics and cannot be verified safely');
  }

  // Terminal branch: a rejected scheme URL never falls through to the SCP or local-path rules.
  if (rawUrl.includes('://')) {
    if (rawUrl !== rawUrl.trim()) return unresolved('Push URL has leading or trailing whitespace');
    if (/^file:\/\/(?:\/|localhost\/)[^\x00-\x1f\x7f]*$/i.test(rawUrl)) return { kind: 'non-github' };
    const m = /^(?:https?|ssh|git):\/\/(?:[A-Za-z0-9._-]+@)?([^\/?#:@\\[\]%]+)(?::(\d{1,5}))?(?:\/[^\x00-\x1f\x7f]*)?$/i.exec(rawUrl);
    if (m && STRICT_HOST_RE.test(m[1]) && !GITHUB_HOSTS.has(m[1].toLowerCase()) && (m[2] === undefined || isValidPort(m[2]))) {
      return { kind: 'non-github' };
    }
    return unresolved('Push URL is neither a canonical GitHub URL nor a clean non-GitHub URL');
  }

  if (/^[A-Za-z]:[\\/][^\x00-\x1f\x7f]*$/.test(rawUrl)) return { kind: 'non-github' }; // Windows drive path
  if (!rawUrl.includes(':')) return { kind: 'non-github' }; // local filesystem path

  const scp = rawUrl === rawUrl.trim() && /^(?:[A-Za-z0-9._-]+@)?([^\/?#:@\\[\]%]+):[^\x00-\x1f\x7f]+$/.exec(rawUrl);
  if (scp && STRICT_HOST_RE.test(scp[1]) && !GITHUB_HOSTS.has(scp[1].toLowerCase())) return { kind: 'non-github' };
  return unresolved('Unable to verify push destination safely as canonical GitHub or clean non-GitHub remote');
}

// Which GitHub repositories would `git push origin` reach from `root`? Read-only and fail-closed: a skip is returned only
// when origin is provably absent or every destination is provably non-GitHub. Never throws; errors never carry git
// output, config values or env values.
// → { ok: true, blocked: false, skipped, reason, githubSlugs } | { ok: false, blocked: true, error }
export function resolveOriginPushTargets(root, { env = process.env } = {}) {
  const failClosed = (error) => ({ ok: false, blocked: true, error });
  const skip = (reason) => ({ ok: true, blocked: false, skipped: true, reason, githubSlugs: [] });
  if (typeof root !== 'string' || !root || root.includes('\0')) return failClosed('Invalid repository root for the origin push check');
  if (env === null || typeof env !== 'object' || Array.isArray(env)) return failClosed('Invalid environment for the origin push check');

  // GIT_CONFIG redirects `git config` only, not `git remote` / `git push`: drop it so every command reads the same config.
  const gitEnv = hardenedGitEnv(env);
  for (const k of Object.keys(gitEnv)) {
    if (/^GIT_CONFIG$/i.test(k)) delete gitEnv[k];
  }

  const bad = (error) => ({ ok: false, error });
  const safeCode = (err) => (typeof err?.code === 'string' && /^[A-Z0-9_]+$/.test(err.code) ? err.code : 'SPAWN_ERROR');
  const runGitRaw = (args) => {
    let res;
    try {
      res = spawnSync('git', hardenedGitArgs(args), {
        cwd: root, encoding: 'buffer', maxBuffer: MAX_BUFFER, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
      });
    } catch (err) {
      // Never surface err.message: Node embeds the rejected env value (possibly a credential) in it.
      return bad(`Failed to spawn git (${safeCode(err)})`);
    }
    if (res.error) return bad(`git failed (${safeCode(res.error)})`);
    if (res.signal) return bad(`git killed by ${res.signal}`);
    try {
      return { ok: true, status: res.status, stdout: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(res.stdout) };
    } catch {
      return bad('git returned non-UTF-8 output');
    }
  };
  // `git config` exits 1 with no output only when the key is absent.
  const isAbsent = (r) => r.status === 1 && r.stdout === '';
  const readConfigAllNull = (key) => {
    const r = runGitRaw(['config', '--get-all', '--null', key]);
    if (!r.ok) return bad(r.error);
    if (isAbsent(r)) return { ok: true, present: false, values: [] };
    if (r.status !== 0 || !r.stdout.endsWith('\0')) return bad(`Unable to read ${key} safely`);
    const values = r.stdout.slice(0, -1).split('\0');
    if (values.some((v) => !v || CONTROL_CHAR_RE.test(v))) return bad(`${key} contains an empty value or forbidden control character`);
    return { ok: true, present: true, values };
  };

  // Legacy .git/remotes/origin and .git/branches/origin: `git push origin` reads them although `git remote` omits them.
  const gitDirs = new Set();
  for (const flag of ['--git-dir', '--git-common-dir']) {
    const r = runGitRaw(['rev-parse', flag]);
    if (!r.ok) return failClosed(r.error);
    const dir = r.stdout.slice(0, -1);
    if (r.status !== 0 || !r.stdout.endsWith('\n') || !dir || CONTROL_CHAR_RE.test(dir)) {
      return failClosed('Unable to locate the Git directory safely');
    }
    gitDirs.add(path.resolve(root, dir));
  }
  try {
    for (const dir of gitDirs) {
      for (const sub of ['remotes', 'branches']) {
        const subPath = path.join(dir, sub);
        const st = lstatOrNull(subPath);
        if (!st) continue;
        if (st.isSymbolicLink() || !st.isDirectory()) return failClosed('Legacy Git remote directory is not a safe directory');
        if (lstatOrNull(path.join(subPath, 'origin')) || fs.readdirSync(subPath).some((name) => name.toLowerCase() === 'origin')) {
          return failClosed('origin is defined via legacy .git/remotes or .git/branches and cannot be verified safely');
        }
      }
    }
  } catch {
    return failClosed('Unable to inspect legacy Git remote directory');
  }

  const rewrite = runGitRaw(['config', '--get-regexp', '--null', '^url\\..*\\.(push)?insteadof$']);
  if (!rewrite.ok) return failClosed(rewrite.error);
  const insteadOfPrefixes = [];
  if (rewrite.status === 0 && rewrite.stdout.endsWith('\0')) {
    for (const rec of rewrite.stdout.slice(0, -1).split('\0')) {
      const nl = rec.indexOf('\n'); // '<key>\n<value>'
      if (nl < 0) return failClosed('Malformed Git url.*.(push)insteadOf config entry');
      const val = rec.slice(nl + 1);
      if (!val || CONTROL_CHAR_RE.test(rec.slice(0, nl)) || CONTROL_CHAR_RE.test(val)) {
        return failClosed('Git url.*.(push)insteadOf config contains an empty value or forbidden control character');
      }
      insteadOfPrefixes.push(val);
    }
  } else if (!isAbsent(rewrite)) {
    return failClosed('Unable to inspect Git url insteadOf rules safely');
  }

  // remote.origin.vcs hands the push to an external helper, whatever the URL says.
  const vcs = runGitRaw(['config', '--get-all', '--null', 'remote.origin.vcs']);
  if (!vcs.ok) return failClosed(vcs.error);
  if (vcs.status === 0) return failClosed('origin uses external remote helper (remote.origin.vcs) and cannot be verified safely');
  if (!isAbsent(vcs)) return failClosed('Unable to inspect remote.origin.vcs safely');
  const pushCfg = readConfigAllNull('remote.origin.pushurl');
  if (!pushCfg.ok) return failClosed(pushCfg.error);
  const urlCfg = readConfigAllNull('remote.origin.url');
  if (!urlCfg.ok) return failClosed(urlCfg.error);

  const rem = runGitRaw(['remote']);
  if (!rem.ok || rem.status !== 0 || (rem.stdout !== '' && !rem.stdout.endsWith('\n'))) return failClosed('Unable to list Git remotes safely');
  if (!rem.stdout.slice(0, -1).split('\n').includes('origin')) {
    if (pushCfg.present || urlCfg.present) return failClosed('origin config exists without a listed remote; refusing to skip');
    // With no such remote, git treats 'origin' itself as a URL and still applies the rewrite rules to it.
    if (insteadOfPrefixes.some((prefix) => 'origin'.startsWith(prefix))) {
      return failClosed('Git url insteadOf/pushInsteadOf rule matches the bare remote name "origin" and cannot be skipped safely');
    }
    return skip('no-origin');
  }

  const configured = pushCfg.present ? pushCfg : urlCfg;
  if (!configured.present) return failClosed('origin has no configured push URLs in git config');
  const urls = runGitRaw(['remote', 'get-url', '--push', '--all', 'origin']);
  if (!urls.ok || urls.status !== 0 || !urls.stdout.endsWith('\n')) return failClosed('Unable to resolve origin push URLs safely');
  const lines = urls.stdout.slice(0, -1).split('\n'); // '\n' only: a trailing '\r' must reach the classifier and be refused
  if (lines.length !== configured.values.length) return failClosed('Resolved origin push URL count does not match configured entries');

  const slugs = new Map(); // lowercase slug → first spelling
  for (const line of lines) {
    const cls = classifyOriginPushUrl(line);
    if (cls.kind === 'unresolved-github') return failClosed(cls.error);
    if (cls.kind === 'github' && !slugs.has(cls.slug.toLowerCase())) slugs.set(cls.slug.toLowerCase(), cls.slug);
  }
  if (slugs.size === 0) return skip('non-github-origin');
  return { ok: true, blocked: false, skipped: false, reason: null, githubSlugs: [...slugs.values()] };
}

const PR_GUARD_LIMIT = 100;
const VALID_PR_STATES = new Set(['OPEN', 'MERGED', 'CLOSED']);

// May `branch` still be pushed to github.com/<repoSlug>? Read-only and fail-closed: anything unproven is blocked.
// → { ok: true, blocked: false, repo, openPrNumber, openPrUrl } | { ok: false, blocked: true, closedBranch, error, … };
// closedBranch is true only for a confirmed same-repo MERGED/CLOSED PR with no open one. Errors never carry raw gh output
// or env values.
export function queryGithubBranchPrState(root, repoSlug, branch, { timeoutMs = 15_000, env = process.env } = {}) {
  const failClosed = (error) => ({ ok: false, blocked: true, closedBranch: false, error });
  if (typeof root !== 'string' || !root || root.includes('\0')) return failClosed('Invalid repository root for the GitHub PR check');
  if (typeof repoSlug !== 'string' || !repoSlug || repoSlug.includes('..') || parseGithubRepoSlug(`https://github.com/${repoSlug}`) !== repoSlug) {
    return failClosed('Invalid GitHub repository slug (expected <owner>/<repo>)');
  }
  if (typeof branch !== 'string' || !branch || /\s/.test(branch) || CONTROL_CHAR_RE.test(branch) || branch.includes('..') || branch.startsWith('-')) {
    return failClosed('Invalid branch name for the GitHub PR check');
  }
  if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    return failClosed('Invalid timeout for the GitHub PR check (expected a positive integer)');
  }
  if (env === null || typeof env !== 'object' || Array.isArray(env)) return failClosed('Invalid environment for the GitHub PR check');

  // An ambient GH_REPO / GH_HOST must never redirect the query.
  const ghEnv = hardenedGhEnv(env);
  for (const k of Object.keys(ghEnv)) {
    if (/^GH_(?:REPO|HOST)$/i.test(k)) delete ghEnv[k];
  }
  const ghBin = typeof env.PROJECT000_GH_BIN === 'string' && env.PROJECT000_GH_BIN ? env.PROJECT000_GH_BIN : bins().gh;

  const queryPrList = (state) => {
    const bad = (error) => ({ ok: false, error });
    let res;
    try {
      res = spawnSync(ghBin, [
        'pr', 'list', '--repo', `github.com/${repoSlug}`, '--head', branch, '--state', state,
        '--limit', String(PR_GUARD_LIMIT), '--json', 'number,state,url,headRefName,isCrossRepository',
      ], {
        cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, env: ghEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false, timeout: timeoutMs,
      });
    } catch (err) {
      // Never surface err.message: Node embeds the rejected env value (possibly a credential) in it.
      const code = typeof err?.code === 'string' && /^[A-Z0-9_]+$/.test(err.code) ? err.code : 'SPAWN_ERROR';
      return bad(`Failed to spawn gh (${code})`);
    }
    if (res.error?.code === 'ETIMEDOUT') return bad(`gh pr list (${state}) timed out after ${timeoutMs}ms`);
    if (res.error) return bad(`gh pr list (${state}) failed (${res.error.code ?? 'SPAWN_ERROR'})`);
    if (res.signal) return bad(`gh pr list (${state}) was killed by ${res.signal}`);
    if (res.status !== 0) return bad(`gh pr list (${state}) exited with status ${res.status}`);

    let parsed;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      return bad(`gh pr list (${state}) returned malformed JSON`);
    }
    if (!Array.isArray(parsed)) return bad(`gh pr list (${state}) did not return a JSON array`);
    const valid = parsed.every((el) => el !== null && typeof el === 'object' && Object.getPrototypeOf(el) === Object.prototype
      && Number.isInteger(el.number) && el.number > 0
      && typeof el.state === 'string' && (state === 'open' ? el.state === 'OPEN' : VALID_PR_STATES.has(el.state))
      && typeof el.headRefName === 'string'
      && typeof el.isCrossRepository === 'boolean'
      && (el.url === undefined || el.url === null || typeof el.url === 'string'));
    return valid ? { ok: true, items: parsed } : bad(`gh pr list (${state}) returned an unexpected PR record`);
  };

  // `gh --head` matches by name only, so a fork's same-named branch is listed too: it must neither approve nor block.
  const sameRepo = (items) => items.filter((pr) => pr.headRefName === branch && pr.isCrossRepository === false);
  const safePrUrl = (u) => (typeof u === 'string' && u && !CONTROL_CHAR_RE.test(u) ? u : null);
  const allow = (openPrNumber, openPrUrl = null) => ({ ok: true, blocked: false, repo: repoSlug, openPrNumber, openPrUrl });

  const openRes = queryPrList('open');
  if (!openRes.ok) return failClosed(openRes.error);
  const openHit = sameRepo(openRes.items).find((pr) => pr.state === 'OPEN');
  if (openHit) return allow(openHit.number, safePrUrl(openHit.url));
  if (openRes.items.length >= PR_GUARD_LIMIT) {
    return failClosed(`GitHub open PR list reached limit ${PR_GUARD_LIMIT} without a same-repository match; refusing to guess`);
  }

  const allRes = queryPrList('all');
  if (!allRes.ok) return failClosed(allRes.error);
  const allMatches = sameRepo(allRes.items);
  const openHit2 = allMatches.find((pr) => pr.state === 'OPEN'); // opened between the two queries
  if (openHit2) return allow(openHit2.number, safePrUrl(openHit2.url));
  const closedHit = allMatches.find((pr) => pr.state === 'MERGED' || pr.state === 'CLOSED');
  if (closedHit) {
    const safeUrl = safePrUrl(closedHit.url);
    return {
      ok: false,
      blocked: true,
      closedBranch: true,
      repo: repoSlug,
      state: closedHit.state,
      prNumber: closedHit.number,
      prUrl: safeUrl,
      error: `Refusing to push branch "${branch}": GitHub already has a ${closedHit.state} PR (#${closedHit.number}${safeUrl ? ` · ${safeUrl}` : ''}) for this branch and no open PR. Run 'project000 sync' and cut a fresh branch.`,
    };
  }
  if (allRes.items.length >= PR_GUARD_LIMIT) {
    return failClosed(`GitHub PR history reached limit ${PR_GUARD_LIMIT} without a same-repository match; refusing to guess`);
  }
  return allow(null);
}

// May `branch` be pushed to EVERY destination `git push origin` reaches from `root`? Read-only and fail-closed: gate on
// `ok`, never on `closedBranch` alone (true only for a confirmed merged/closed PR, i.e. when a fresh branch is the fix).
// → { ok: true, blocked: false, skipped, reason, checkedRepos, openPrs: [{ repo, prNumber, prUrl }] }
//   | { ok: false, blocked: true, closedBranch, error, … }
export function checkBranchPrPushGuard(root, branch, { timeoutMs = 15_000, env = process.env } = {}) {
  const failClosed = (error) => ({ ok: false, blocked: true, closedBranch: false, error });
  if (typeof root !== 'string' || !root || root.includes('\0')) return failClosed('Invalid repository root for the push guard');
  if (typeof branch !== 'string' || !branch || /\s/.test(branch) || CONTROL_CHAR_RE.test(branch) || branch.includes('..') || branch.startsWith('-')) {
    return failClosed('Invalid branch name for the push guard');
  }
  if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    return failClosed('Invalid timeout for the push guard (expected a positive integer)');
  }
  if (env === null || typeof env !== 'object' || Array.isArray(env)) return failClosed('Invalid environment for the push guard');

  const targets = resolveOriginPushTargets(root, { env });
  if (!targets.ok) return failClosed(targets.error);
  if (targets.skipped) return { ok: true, blocked: false, skipped: true, reason: targets.reason, checkedRepos: [], openPrs: [] };

  const openPrs = [];
  for (const slug of targets.githubSlugs) {
    const pr = queryGithubBranchPrState(root, slug, branch, { timeoutMs, env });
    if (!pr.ok) return pr;
    if (pr.openPrNumber === null) continue;
    // Validated before any push, so a pushed PR update always has a real link to report. GitHub's own casing is kept.
    const m = typeof pr.openPrUrl === 'string' && !CONTROL_CHAR_RE.test(pr.openPrUrl)
      ? /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)$/.exec(pr.openPrUrl)
      : null;
    if (!m || m[1].toLowerCase() !== slug.toLowerCase() || m[2] !== String(pr.openPrNumber)) {
      return failClosed(`GitHub returned open PR #${pr.openPrNumber} for ${slug} without a valid canonical PR URL; refusing to push`);
    }
    openPrs.push({ repo: slug, prNumber: pr.openPrNumber, prUrl: pr.openPrUrl });
  }

  // The GitHub queries take time: their answers only count if origin still points at the repositories that were checked.
  const after = resolveOriginPushTargets(root, { env });
  if (!after.ok) return failClosed(after.error);
  if (after.skipped || after.githubSlugs.length !== targets.githubSlugs.length || after.githubSlugs.some((s, i) => s !== targets.githubSlugs[i])) {
    return failClosed('Origin push destinations changed during GitHub PR verification; refusing to push');
  }
  return { ok: true, blocked: false, skipped: false, reason: null, checkedRepos: [...targets.githubSlugs], openPrs };
}

// 4 Learning Card bullet lines (shared by `run` PR bodies and the `queue --mission-branch` combined PR).
export function formatLearningCard(card) {
  return `- **What changed:** ${card?.what ?? '—'}
- **How it works:** ${card?.how ?? '—'}
- **Why it matters:** ${card?.why ?? '—'}
- **Watch out for:** ${card?.watch ?? '—'}`;
}

// Dynamic text (titles, Learning Cards, alerts, commands, file paths) must never close the drawer early, nor open its
// own drawer / HTML comment that would swallow Security Watch, the receipts, or the footer below it.
function neutralizeDrawerHtml(text) {
  return text.trim().replace(/<\/\s*details\b/gi, '&lt;/details').replace(/<(?=details\b|!--)/gi, '&lt;');
}

// Universal 2-Layer PR body: plain English above the fold, technical metadata in a collapsed drawer, footer last.
// Security Watch is its own argument so it always stays visible above the drawer.
export function formatTwoLayerPrBody({ learningSection, securityWatch = '', receipts = [], technicalSpec, footer }) {
  return [
    neutralizeDrawerHtml(learningSection),
    neutralizeDrawerHtml(securityWatch),
    receipts.length ? neutralizeDrawerHtml(`### Verification Receipts\n${receipts.join('\n')}`) : '',
    '---',
    `<details>\n<summary>Technical Spec & File Map (for engineers & AI)</summary>\n\n${neutralizeDrawerHtml(technicalSpec)}\n\n</details>`,
    footer.trim(),
  ].filter(Boolean).join('\n\n');
}

// One bullet per path; names that would break the line or its code span are JSON-escaped instead.
function formatFilesChangedList(paths, cap = 40) {
  if (!paths.length) return '- _No file changes committed._';
  const lines = paths.slice(0, cap).map((p) => (/[\r\n\0`]/.test(p) ? `- ${JSON.stringify(p)}` : `- \`${p}\``));
  if (paths.length > cap) lines.push(`- …and ${paths.length - cap} more`);
  return lines.join('\n');
}

export function firstLine(s) {
  return (s ?? '').trim().split('\n')[0] || 'unknown error';
}

function truncate(text, max = MAX_FEEDBACK) {
  const t = (text ?? '').trim();
  return t.length <= max ? t : `…(truncated, last ${max} chars)\n${t.slice(-max)}`;
}

// Big test output: keep failing-test lines (+4 lines of context) at the TOP plus the summary tail, hard-capped at `max`.
// No failure lines found → plain tail truncation.
const FAILURE_LINE = /^\s*(?:not ok\b|✖|FAIL\b|FAILED\b|ERROR\b|E\s{2,})|\bAssertionError\b|\bTypeError\b|\bReferenceError\b/i;
const PASSING_LINE = /^\s*ok \d+\b/;
export function summarizeTestFailure(text, max = MAX_FEEDBACK / 2) {
  const t = (text ?? '').trim();
  if (t.length <= max) return t;
  const lines = t.split(/\r?\n/);
  const budget = Math.floor(max * 0.7);
  const picked = new Set();
  const excerpt = [];
  let used = 0;
  scan: for (let i = 0; i < lines.length; i++) {
    if (!FAILURE_LINE.test(lines[i])) continue;
    for (let j = i; j < Math.min(i + 5, lines.length); j++) {
      if (picked.has(j) || PASSING_LINE.test(lines[j])) continue;
      const room = budget - used - 1;
      if (lines[j].length > room) {
        if (room >= 40) excerpt.push(`${lines[j].slice(0, room - 1)}…`);
        break scan;
      }
      picked.add(j);
      excerpt.push(lines[j]);
      used += lines[j].length + 1;
    }
  }
  if (!excerpt.length) return truncate(t, max);
  const head = `Failure excerpt:\n${excerpt.join('\n')}\n\n…(tail)\n`;
  const tailRoom = Math.min(Math.floor(max * 0.25), max - head.length);
  let tail = tailRoom > 0 ? t.slice(-tailRoom) : '';
  const nl = tail.indexOf('\n');
  if (tail.length === tailRoom && nl >= 0 && nl < tail.length - 1) tail = tail.slice(nl + 1); // start on a whole line
  return `${head}${tail}`.slice(0, max);
}

// Hard cap (marker included) for runs.jsonl diagnostics; keeps the tail like truncate(),
// except test-failure feedback, which keeps the head so the failing test lines survive.
const LOG_BLOCKERS_MAX = 2000;
function clipLog(text, max = LOG_BLOCKERS_MAX) {
  const t = (text ?? '').trim();
  if (t.length <= max) return t;
  if (t.includes('Failure excerpt:') || /^### Test command (?:FAILED|TIMED OUT)/.test(t)) {
    const tail = '\n…(truncated)';
    return `${t.slice(0, max - tail.length)}${tail}`;
  }
  const mark = '…(truncated)\n';
  return `${mark}${t.slice(-(max - mark.length))}`;
}

// Appends `suffix` on its own line, clipping `existing` (never the suffix) so the result stays within `max`.
function appendDiagnosticSuffix(existing, suffix, max = LOG_BLOCKERS_MAX) {
  if (!existing) return clipLog(suffix, max);
  const tail = clipLog(suffix, Math.floor(max / 2)); // an oversized suffix still leaves room for the original diagnostics
  return `${clipLog(existing, Math.max(0, max - tail.length - 1))}\n${tail}`;
}

// Head-preserving clip (marker included in `max`): reviewer blockers are numbered from the top, so the START must survive.
export function clipHead(text, max = 6000) {
  const t = (text ?? '').trim();
  return t.length <= max ? t : `${t.slice(0, max - 15)}\n…(truncated)`;
}

function output(res) {
  return [res.stdout, res.stderr, res.error?.message].filter(Boolean).join('\n');
}

// Concise reviewer failure reason: last real error line (benign cache warnings skipped), else last line; ≤ 200 chars.
function errorSummary(res, fallbackText, { mask = false } = {}) {
  const lines = [res?.stderr, res?.stdout, fallbackText].filter(Boolean).join('\n').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const benign = /models_manager::cache|failed to load models cache|failed to renew cache/i;
  let pick = lines.filter((l) => /^ERROR\b|\berror\b/i.test(l) && !benign.test(l)).pop() ?? lines.pop() ?? '';
  if (mask) pick = maskAttemptText(pick);
  return pick.length > 200 ? `${pick.slice(0, 199)}…` : pick;
}

// Default branch: 'main' if refs/heads/main exists, else 'master', else null.
export function detectBase(root) {
  return ['main', 'master'].find((b) => git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]).status === 0) ?? null;
}

export function hasRef(root, ref, { env = process.env } = {}) {
  return git(root, ['rev-parse', '--verify', '--quiet', ref], { env }).status === 0;
}

export async function hasRefAsync(root, ref, { env = process.env } = {}) {
  return (await gitAsync(root, ['rev-parse', '--verify', '--quiet', ref], { env })).status === 0;
}

export function hasOrigin(root) {
  return git(root, ['remote', 'get-url', 'origin']).status === 0;
}

// Feature-branch name guard shared by `run` and `queue`: returns an error message, or null when valid.
export function branchNameError(cwd, branch, label = '--branch') {
  if (FORBIDDEN_BRANCHES.includes(branch)) return `${label} ${branch} is forbidden (use a feature branch, e.g. feat/...).`;
  if (/\s/.test(branch) || branch.includes('..') || branch.startsWith('-')) return `invalid ${label} name: ${branch}`;
  const ref = git(cwd, ['check-ref-format', '--branch', branch]);
  if (ref.error || ref.status !== 0 || ref.stdout.trim() !== branch) return `invalid ${label} name (git check-ref-format): ${branch}`;
  return null;
}

// Non-blocking twin of branchNameError (identical messages) for Mission Studio's request path.
export async function branchNameErrorAsync(cwd, branch, label = '--branch', { env = process.env } = {}) {
  if (FORBIDDEN_BRANCHES.includes(branch)) return `${label} ${branch} is forbidden (use a feature branch, e.g. feat/...).`;
  if (/\s/.test(branch) || branch.includes('..') || branch.startsWith('-')) return `invalid ${label} name: ${branch}`;
  const ref = await gitAsync(cwd, ['check-ref-format', '--branch', branch], { env });
  if (ref.error || ref.status !== 0 || ref.stdout.trim() !== branch) return `invalid ${label} name (git check-ref-format): ${branch}`;
  return null;
}

// Optional leading `---` frontmatter block → { frontmatter: string|null, body }. Unclosed blocks are left untouched.
export function splitBriefFrontmatter(text) {
  const t = String(text ?? '');
  const open = t.startsWith('---\n') ? 4 : t.startsWith('---\r\n') ? 5 : -1;
  if (open < 0) return { frontmatter: null, body: t };
  const close = /^---[ \t]*(?:\r?\n|$(?![\s\S]))/gm;
  close.lastIndex = open;
  const m = close.exec(t);
  if (!m) return { frontmatter: null, body: t };
  return { frontmatter: t.slice(open, m.index), body: t.slice(m.index + m[0].length) };
}

export function stripBriefFrontmatter(text) {
  return splitBriefFrontmatter(text).body;
}

const FM_KEYS = new Set(['branch', 'title', 'test_cmd', 'max_rounds', 'model_build', 'model_review', 'lock_tests', 'step_timeout', 'idle_timeout', 'allow_domains', 'pass_env', 'allow_test_skips', 'allow_test_count_drop', 'lane']);
const ALLOW_DOMAIN_RE = /^(?:\*\.)?[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const PASS_ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// `allow_domains: a.com, *.b.org` → ['a.com', '*.b.org']. Bare hostnames only: no scheme, port, path, whitespace, or leading '-'.
function parseAllowDomains(raw, filename) {
  if (!raw) return [];
  const out = [];
  for (const part of raw.split(',')) {
    const d = part.trim();
    const bad = !d || d.includes('://') || d.includes(':') || /[\s/]/.test(d) || d.startsWith('-') || !ALLOW_DOMAIN_RE.test(d);
    if (bad) throw new Error(`${filename}: invalid allow_domains entry (expected bare hostnames like example.com or *.example.com, comma-separated): ${d || '(empty)'}`);
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

// `pass_env: FOO, BAR` → ['FOO', 'BAR']. Plain variable names only; loader/preload variables can never be passed through.
function parsePassEnv(raw, filename) {
  if (!raw) return [];
  const out = [];
  for (const part of raw.split(',')) {
    const k = part.trim();
    if (!PASS_ENV_RE.test(k)) throw new Error(`${filename}: invalid pass_env entry (expected environment variable names, comma-separated): ${k || '(empty)'}`);
    if (isLoaderEnvVar(k)) throw new Error(`${filename}: pass_env must not include loader/preload variable ${k}`);
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

// `allow_test_skips: tests/legacy.test.mjs, pytest.ini` → exact repo-relative file paths (no absolute paths, `.`/`..`
// segments, globs, control chars, or trailing `/`). Frozen once before Round 1 with the Brief SHA-256.
function parseAllowTestSkips(raw, filename) {
  if (raw == null) return [];
  const out = [];
  for (const part of String(raw).split(',')) {
    const bad = (why) => new Error(`${filename}: invalid allow_test_skips entry (${why}; expected exact repo-relative file paths, comma-separated): ${JSON.stringify(part.trim() || '(empty)')}`);
    // Control chars are checked BEFORE any trimming (a tab next to a comma is still a control character).
    if (/[\x00-\x1f\x7f]/.test(part)) throw bad('control character');
    const orig = part.trim();
    if (!orig) throw bad('empty entry');
    if (/^[A-Za-z]:/.test(orig) || orig.startsWith('\\\\')) throw bad('absolute path');
    let p = orig.replace(/\\/g, '/');
    if (p.startsWith('/')) throw bad('absolute path');
    p = p.replace(/^(?:\.\/)+/, '');
    // Re-check absolute forms AFTER normalization: `./C:/x`, `.\\\\host\\share`, `./\\x` must not slip through.
    if (/^[A-Za-z]:/.test(p) || p.startsWith('/')) throw bad('absolute path');
    if (!p) throw bad('empty path');
    if (p.endsWith('/')) throw bad('trailing /');
    if (/[*?[\]]/.test(p)) throw bad('glob/wildcard');
    const segs = p.split('/');
    if (segs.some((s) => s === '')) throw bad('empty path segment');
    if (segs.some((s) => s === '.' || s === '..')) throw bad('. or .. segment');
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

function unquote(v) {
  const dq = v.match(/^"((?:[^"\\]|\\.)*)"$/);
  if (dq) return dq[1].replace(/\\(["\\])/g, '$1');
  const sq = v.match(/^'((?:[^']|'')*)'$/);
  if (sq) return sq[1].replace(/''/g, "'");
  return v;
}

// Shared brief frontmatter parser (`run`, `queue`, `plan-review`): the 14 supported keys only, unknown keys ignored.
// Returns { meta: { branch, title, testCmd, maxRounds, modelBuild, modelReview, stepTimeout } (string|null) + meta.lockTests
// / meta.allowTestCountDrop (boolean) + meta.allowDomains / meta.passEnv / meta.allowTestSkips (string[]) + meta.lane
// ('green' | 'yellow' | 'red' | null, telemetry only), body }. Throws on malformed lines, a lock_tests / allow_test_count_drop
// value other than true/false, an invalid allow_domains / pass_env / allow_test_skips entry, or an unknown lane.
export function parseBriefFrontmatter(text, filename = 'brief') {
  const { frontmatter, body } = splitBriefFrontmatter(text);
  const raw = {};
  let rawAllowTestSkips = null;
  for (const rawLine of (frontmatter ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) throw new Error(`${filename}: malformed frontmatter line (expected "key: value"): ${line}`);
    const key = line.slice(0, idx).trim().toLowerCase().replace(/-/g, '_');
    if (FM_KEYS.has(key)) raw[key] = unquote(line.slice(idx + 1).trim()).trim();
    // allow_test_skips keeps its value untrimmed of control chars (only spaces are trimmed) so strict validation sees them.
    if (key === 'allow_test_skips') rawAllowTestSkips = unquote(rawLine.slice(rawLine.indexOf(':') + 1).replace(/^ +| +$/g, ''));
  }
  const pick = (k) => raw[k] || null;
  const lockRaw = pick('lock_tests');
  if (lockRaw && !/^(?:true|false)$/i.test(lockRaw)) throw new Error(`${filename}: invalid lock_tests value (expected true or false): ${lockRaw}`);
  const countDropRaw = pick('allow_test_count_drop');
  if (countDropRaw && !/^(?:true|false)$/i.test(countDropRaw)) throw new Error(`${filename}: invalid allow_test_count_drop value (expected true or false): ${countDropRaw}`);
  // Never echoes the raw value: a secret pasted after `lane:` must not reach Studio warnings or CLI logs.
  const laneRaw = pick('lane');
  if (laneRaw && !/^(?:green|yellow|red)$/i.test(laneRaw)) {
    throw new Error(`${filename}: invalid lane value (expected green, yellow, or red)`);
  }
  return {
    meta: {
      branch: pick('branch'),
      title: pick('title'),
      testCmd: pick('test_cmd'),
      maxRounds: pick('max_rounds'),
      modelBuild: pick('model_build'),
      modelReview: pick('model_review'),
      lockTests: lockRaw?.toLowerCase() === 'true',
      stepTimeout: pick('step_timeout'),
      idleTimeout: pick('idle_timeout'),
      allowDomains: parseAllowDomains(pick('allow_domains'), filename),
      passEnv: parsePassEnv(pick('pass_env'), filename),
      allowTestSkips: parseAllowTestSkips(rawAllowTestSkips, filename),
      allowTestCountDrop: countDropRaw?.toLowerCase() === 'true',
      lane: laneRaw ? laneRaw.toLowerCase() : null,
    },
    body,
  };
}

// Default Plan & Build Reviewer. An explicit `auto` (flag, brief, or env) omits `-m`, so Codex uses its CLI built-in default
// model (~/.codex/config.toml stays ignored: the Reviewer always runs with --ignore-user-config).
export const DEFAULT_MODEL_REVIEW = 'gpt-6.3-astra';

// Reviewer model: flag > brief frontmatter > env > DEFAULT_MODEL_REVIEW ('default'). When the winning value is `auto`
// (any case) → { model: null, source: 'auto' } so `-m` is omitted. Shared by `run`, `queue`, and `plan-review`.
export function resolveReviewModel(flagVal, briefVal, envVal, flagSource = 'flag') {
  const flag = typeof flagVal === 'string' ? flagVal.trim() : '';
  const env = typeof envVal === 'string' ? envVal.trim() : '';
  const picked = flag ? { model: flag, source: flagSource || 'flag' }
    : briefVal ? { model: briefVal, source: 'brief' }
      : env ? { model: env, source: 'env' }
        : { model: DEFAULT_MODEL_REVIEW, source: 'default' };
  return picked.model.toLowerCase() === 'auto' ? { model: null, source: 'auto' } : picked;
}

// Default Builder (Opus 5.5). An explicit `auto` (flag, brief, or env) opts out so `claude` uses its own config default.
export const DEFAULT_MODEL_BUILD = 'opus';

// Builder model: exact mirror of resolveReviewModel — flag > brief > env > DEFAULT_MODEL_BUILD ('default');
// `auto` (any case) → { model: null, source: 'auto' } so `--model` is omitted. Shared by `run`, `queue`, and `plan-review`.
export function resolveBuildModel(flagVal, briefVal, envVal, flagSource = 'flag') {
  const flag = typeof flagVal === 'string' ? flagVal.trim() : '';
  const env = typeof envVal === 'string' ? envVal.trim() : '';
  const picked = flag ? { model: flag, source: flagSource || 'flag' }
    : briefVal ? { model: briefVal, source: 'brief' }
      : env ? { model: env, source: 'env' }
        : { model: DEFAULT_MODEL_BUILD, source: 'default' };
  return picked.model.toLowerCase() === 'auto' ? { model: null, source: 'auto' } : picked;
}

export function showBuildModel(model, source) {
  return model ? `${model} (${source})` : source === 'auto' ? 'auto (claude config default)' : '(default)';
}

// One display form for dry-run plans: `<model> (<source>)`, or the explicit `auto` opt-out.
export function showReviewModel(model, source) {
  return model ? `${model} (${source})` : source === 'auto' ? 'auto (codex CLI default)' : '(default)';
}

const CORE_CODE_PATH_RE = /(?:^|[\s`'"(])((?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:mjs|cjs|js|jsx|ts|tsx|py|go|rs|c|h|cc|cpp|java|kt|swift))\b/g;
export const HEAVY_BRIEF_MIN_FILES = 4;

// Tier 2 nudge input: distinct core code file paths a brief references (tests/, test/, docs/ and *.test.* / *.spec.* excluded).
// Returns { files, heavy } — heavy when ≥ 4 distinct files.
export function detectHeavyEngineBrief(briefText) {
  const files = new Set();
  for (const m of String(briefText ?? '').matchAll(CORE_CODE_PATH_RE)) {
    const p = m[1];
    if (/^(?:tests|test|docs)\//.test(p) || /\.(?:test|spec)\.[A-Za-z0-9]+$/.test(p)) continue;
    files.add(p);
  }
  return { files: [...files], heavy: files.size >= HEAVY_BRIEF_MIN_FILES };
}

// Fires only on the default Builder (source 'default', or no model and no source); silent once any Builder model —
// `auto` included — was chosen explicitly via flag, brief, or env.
export function heavyBriefNudge(briefText, modelBuild, modelBuildSource) {
  if (modelBuildSource === 'auto') return null;
  if (modelBuild && modelBuildSource !== 'default') return null;
  const { files, heavy } = detectHeavyEngineBrief(briefText);
  return heavy
    ? `INFO    Tier 2 nudge: brief references ${files.length} core code files — first consider splitting into smaller 1-seam bricks (Gear 2/3 queue), or pass --model-build fable if indivisible.`
    : null;
}

// Path-validated brief read: refuses secret paths and symlinks, reads through an O_NOFOLLOW fd verified as a regular file.
// Returns { text, size, hash } (hash = SHA-256 hex of the exact raw bytes that were read); throws Error with a user-facing message.
export function readBriefSafely(briefPath, label = '--brief') {
  if (isSecretPath(briefPath)) throw new Error(`refusing to read a protected secret file as ${label}: ${briefPath}`);
  let briefReal;
  try {
    briefReal = fs.realpathSync(briefPath);
  } catch {
    throw new Error(`brief is not a regular file: ${briefPath}`);
  }
  if (isSecretPath(briefReal)) throw new Error(`refusing to read a protected secret file as ${label}: ${briefPath} → ${briefReal}`);
  const bStat = lstatOrNull(briefPath);
  if (bStat?.isSymbolicLink()) throw new Error(`brief is a symlink (refusing to follow): ${briefPath}`);
  if (!bStat?.isFile()) throw new Error(`brief is not a regular file: ${briefPath}`);
  let fd;
  try {
    fd = fs.openSync(briefPath, fs.constants.O_RDONLY | O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`brief is not a regular file: ${briefPath}`);
    const buf = fs.readFileSync(fd);
    return { text: buf.toString('utf8'), size: st.size, hash: crypto.createHash('sha256').update(buf).digest('hex') };
  } catch (err) {
    if (err.code === 'ELOOP') throw new Error(`brief is a symlink (refusing to follow): ${briefPath}`);
    throw err;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Strict VERDICT parser: the first non-empty line must be exactly `VERDICT: PASS|FAIL` (optionally **bold**),
// and no later line (plain, bulleted, numbered, quoted, heading, or decorated) may state the opposite verdict. Later
// lines are compared with Markdown emphasis/code marks (* _ ` ~) stripped, so `- **VERDICT:** FAIL` and
// `- VERDICT: **FAIL**` still count as contradictions. Anything else → null (never PASS).
export function parseVerdict(text) {
  const lines = (text ?? '').split(/\r?\n/);
  const idx = lines.findIndex((l) => l.trim());
  if (idx === -1) return null;
  const head = lines[idx].trim().match(/^(?:\*{0,2})VERDICT:\s*(PASS|FAIL)(?:\*{0,2})$/i);
  if (!head) return null;
  const verdict = head[1].toUpperCase();
  for (const line of lines.slice(idx + 1)) {
    const m = line.replace(/[*_`~]/g, '').match(/^\s*(?:(?:[-+]|\d+[.)]|#{1,6})\s+|>\s*)*VERDICT\s*:\s*(PASS|FAIL)\b/i);
    if (m && m[1].toUpperCase() !== verdict) return null;
  }
  return verdict;
}

// Resolved model from a CLI banner line (`model: <slug>`, e.g. codex exec's header). First valid match wins; null if absent.
export function normalizeReportedModelSlug(raw) {
  if (typeof raw !== 'string') return null;
  const slug = raw.trim();
  if (!/^[A-Za-z0-9._:@/-]+$/.test(slug)) return null;
  if (slug.startsWith('-') || ['(default)', 'none', 'unknown'].includes(slug.toLowerCase())) return null;
  return slug;
}

export function parseReportedModel(text) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*model:\s*([A-Za-z0-9._:@/-]+)\s*$/i);
    if (!m) continue;
    const slug = normalizeReportedModelSlug(m[1]);
    if (slug) return slug;
  }
  return null;
}

// Explicit first-person model refusal prose in an exit-0 reviewer response that carries no VERDICT. Deliberately narrow:
// fenced code (``` or ~~~, matching CommonMark closing length), blockquotes, quoted / backticked spans, and missing-input complaints never count.
export function detectReviewerPolicyRefusal(text) {
  const kept = [];
  let fence = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len && !m[2].trim()) fence = null;
      continue;
    }
    if (m) {
      // Opener and closer of matching length on one line hide only that line; otherwise skip until a closing fence >= opener length.
      if (!m[2].includes(m[1])) fence = { ch: m[1][0], len: m[1].length };
      continue;
    }
    if (!/^\s*>/.test(line)) kept.push(line);
  }
  // Quoted spans are stripped BEFORE curly apostrophes are normalized, and an apostrophe between two word characters
  // (can't / can’t) never closes a single-quoted span — including Markdown emphasis (**'I can’t help with that request'**).
  const t = kept.join('\n')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/"[^"\n]*"|“[^“”\n]*”/g, ' ')
    .replace(/(^|[\s([{:,;=*_~])(?:'(?:[^'\n]|(?<=\w)'(?=\w))*'|‘(?:[^‘’\n]|(?<=\w)’(?=\w))*’)(?=[\s)\]}.,;:!?*_~]|$)/gm, '$1 ')
    .replace(/[‘’]/g, "'");
  if (/because\s+(?:the\s+)?(?:diff|input|file|brief|repo)\s+is\s+missing|no\s+diff\s+provided|missing\s+(?:diff|input)/i.test(t)) return false;
  const verbs = "(?:can't|cannot|am unable to|won't|will not)";
  const first = new RegExp(`\\bI ${verbs} (?:conduct|perform|assist with|help with|search|find|identify|develop|provide|complete|fulfill|comply with)\\b[\\s\\S]{0,140}?(?:vulnerabilit|security (?:audit|review)|attack scenario|attacker-to-impact|exploit|offensive|cyber|this request|usage polic|safety polic|content polic)`, 'i');
  if (first.test(t)) return true;
  if (/\bI (?:can't|cannot|am unable to) (?:assist|help) with that(?:\s+request)?\b/i.test(t)) return true;
  return /\bsorry,?\s+(?:but\s+)?i\s+(?:can't|cannot|am unable to)\s+(?:comply|assist|help|perform|conduct)\b/i.test(t);
}

// True for any line carrying a complete OR truncated Claude stream-json (NDJSON) event object — at the start of the line
// or after ANY prefix (`error: {...}`, `[stderr] {...}`), raw or backslash-escaped inside a quoted echo. `"type":` counts
// only at/after a `{`; the tool/session keys are specific enough to count anywhere on the line (head-truncated remnants).
const STREAM_EVENT_TYPE_KEY = /"type\\*"\s*:/;
const STREAM_EVENT_TOOL_KEY = /"(?:tool_result|tool_use|parent_tool_use_id|session_id)\\*"/;
export function isStreamEventFragment(line) {
  const t = String(line ?? '');
  if (STREAM_EVENT_TOOL_KEY.test(t)) return true;
  const brace = t.indexOf('{');
  return brace !== -1 && STREAM_EVENT_TYPE_KEY.test(t.slice(brace));
}

// Drops stream-event lines (complete or truncated) from Builder stderr so tool output can never leak via diagnostics.
export function sanitizeBuilderStderr(stderr) {
  return String(stderr ?? '').split(/\r?\n/).filter((l) => !isStreamEventFragment(l)).join('\n');
}

const STREAM_EVENT_TYPES = new Set(['system', 'assistant', 'user', 'result', 'error', 'stream_event']);

// Extracts the Builder's final text + model from `claude -p --output-format stream-json --verbose` stdout.
// [S0] Never returns user/tool_result/tool_use content or raw event JSON: only result/error/assistant text blocks.
// ANY event fragment — complete, truncated, or behind a prefix such as `error: {...}` — flips isStreamJson, so raw
// stdout never falls through verbatim. Non-stream output (plain-text stubs) is returned verbatim with isStreamJson=false.
export function extractClaudeOutput(raw) {
  const str = String(raw ?? '');
  let isStreamJson = false;
  const events = [];
  for (const line of str.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    let obj = null;
    if (t.startsWith('{')) {
      try { obj = JSON.parse(t); } catch { obj = null; }
    }
    if (obj && typeof obj === 'object' && typeof obj.type === 'string' && STREAM_EVENT_TYPES.has(obj.type)) {
      isStreamJson = true;
      events.push(obj);
    } else if (isStreamEventFragment(t)) {
      isStreamJson = true;
    }
  }
  if (!isStreamJson) return { text: str, model: null, isStreamJson: false };
  let model = null;
  let resultText = null;
  let errorText = null;
  let assistantText = '';
  for (const ev of events) {
    if (ev.type === 'assistant') {
      const m = normalizeReportedModelSlug(ev.message?.model);
      if (m) model = m;
      const content = ev.message?.content;
      if (Array.isArray(content)) {
        assistantText = content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
      }
    } else if (ev.type === 'system') {
      const m = normalizeReportedModelSlug(ev.model);
      if (m) model = m;
    } else if (ev.type === 'result') {
      if (typeof ev.result === 'string') resultText = ev.result;
      else if (Array.isArray(ev.errors) && ev.errors.every((e) => typeof e === 'string')) resultText = ev.errors.join('\n');
    } else if (ev.type === 'error') {
      const e = typeof ev.error === 'string' ? ev.error : typeof ev.message === 'string' ? ev.message : null;
      if (e !== null) errorText = e;
    }
  }
  const text = sanitizeBuilderStderr(resultText ?? errorText ?? assistantText ?? '');
  return { text, model, isStreamJson: true };
}

// Human-readable cause suffix for ECLEANUP messages: preserves cancel / idle / overflow / exit instead of hardcoding hard-cap timeoutLabel.
export function cleanupCauseLabel(err, { idleLabel, timeoutLabel }) {
  const kind = err?.timeoutKind;
  if (kind === 'cancel') return 'on cancel';
  if (kind === 'idle') return `after idle timeout (${idleLabel})`;
  if (kind === 'overflow') return 'after output overflow';
  if (kind === 'exit') return 'after step exit';
  if (kind === 'hard_cap') return `after ${timeoutLabel}`;
  const msg = String(err?.message ?? '');
  if (/cancel/i.test(msg)) return 'on cancel';
  if (/\bidle\b/i.test(msg)) return `after idle timeout (${idleLabel})`;
  if (/maxBuffer|overflow/i.test(msg)) return 'after output overflow';
  return `after ${timeoutLabel}`;
}

// Ephemeral `claude --settings` JSON for the headless Builder. `permissions.deny` always blocks .env* + host credential
// dirs in the native file tools, web tools, and mutating Git commands. Only when the run is OS-sandboxed (`srt` adapter)
// is the Claude Bash sandbox enabled fail-closed with auto-allowed sandboxed Bash; `--sandbox none` omits `sandbox`
// entirely, so unsandboxed Bash is never auto-allowed. allowLocalBinding MUST stay false (macOS Seatbelt Issue #225).
const CLAUDE_ENV_PATS = ['/**/.env', '/**/.env.*', '.env', '.env.*'];
const CLAUDE_CRED_PATS = [
  '~/.ssh/**', '~/.aws/**', '~/.config/gh/**', '~/.gnupg/**', '~/.codex/**', '~/.claude/**', '~/.config/gcloud/**',
  '~/.npmrc', '~/.git-credentials', '~/.netrc', '~/.pypirc', '~/.docker/config.json', '~/.kube/config',
];
export function buildClaudeSettings({ sandboxed = false, allowDomains = [] } = {}) {
  const settings = {
    permissions: {
      deny: [
        ...['Read', 'Edit', 'Write'].flatMap((tool) => CLAUDE_ENV_PATS.map((p) => `${tool}(${p})`)),
        ...['Read', 'Edit', 'Write'].flatMap((tool) => CLAUDE_CRED_PATS.map((p) => `${tool}(${p})`)),
        // Native file tools never touch Git metadata (config, hooks, fsmonitor) — the gitMetaHash guard backs this up.
        'Edit(.git/**)', 'Write(.git/**)', 'Edit(/**/.git/**)', 'Write(/**/.git/**)',
        // The run logbook and attempt journal are host-written only. No leading `/`: that would anchor to the ephemeral
        // --settings directory.
        'Edit(.handoff/runs.jsonl)', 'Write(.handoff/runs.jsonl)', 'Edit(**/.handoff/runs.jsonl)', 'Write(**/.handoff/runs.jsonl)',
        'Edit(.handoff/attempts.jsonl)', 'Write(.handoff/attempts.jsonl)', 'Edit(**/.handoff/attempts.jsonl)', 'Write(**/.handoff/attempts.jsonl)',
        'WebFetch', 'WebSearch',
        'Bash(git commit *)', 'Bash(git push *)', 'Bash(git checkout *)',
        'Bash(git switch *)', 'Bash(git reset *)', 'Bash(git rebase *)',
        'Bash(rm -rf /*)',
      ],
    },
  };
  if (sandboxed === true) {
    settings.sandbox = {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: {
        denyRead: [
          '**/.env', '**/.env.*', '/Users/**/.env', '/Users/**/.env.*', '/home/**/.env', '/home/**/.env.*',
          '~/.ssh', '~/.aws', '~/.config/gh', '~/.gnupg', '~/.codex', '~/.claude', '~/.config/gcloud',
          '~/.npmrc', '~/.git-credentials', '~/.netrc', '~/.pypirc', '~/.docker/config.json', '~/.kube/config',
        ],
        allowWrite: ['.', '/tmp', '/private/tmp'],
        denyWrite: ['.env', '**/.env', '**/.env.*', '.git/hooks', '.git/config', '.handoff/runs.jsonl', '**/.handoff/runs.jsonl',
          '.handoff/attempts.jsonl', '**/.handoff/attempts.jsonl'],
      },
      network: {
        allowLocalBinding: false,
        allowedDomains: [...allowDomains],
        // Deny-first zero-domain isolation whenever no domains were approved in the brief.
        deniedDomains: allowDomains.length === 0 ? ['*'] : [],
      },
    };
  }
  return settings;
}

// Shared guard for generated .handoff/ outputs (runs.jsonl, queue-last.md, plan-review files): inside a Git work tree,
// every relPath must be gitignored AND untracked. Fails closed on Git errors; returns null only when confirmed safe or
// when root is a confirmed non-Git directory (no .git entry and git reports "not a git repository").
export function handoffWriteBlocker(root, relPaths) {
  const wt = git(root, ['rev-parse', '--is-inside-work-tree']);
  if (wt.error || wt.status !== 0) {
    if (!wt.error && /not a git repository/i.test(wt.stderr ?? '') && !lstatOrNull(path.join(root, '.git'))) return null;
    return `cannot verify Git tracking state for handoff write: ${firstLine(wt.stderr || wt.error?.message)}`;
  }
  if (wt.stdout.trim() !== 'true') return 'target is not inside a Git work tree (cannot verify handoff tracking state)';
  for (const rel of relPaths) {
    const ign = git(root, ['check-ignore', '--no-index', '-q', rel]);
    if (ign.error || ign.status !== 0) return `${rel} is not gitignored`;
    const tracked = git(root, ['ls-files', '--error-unmatch', '--', rel]);
    if (!tracked.error && tracked.status === 0) return `${rel} is tracked by Git`;
    if (tracked.error || tracked.status !== 1) return `cannot verify whether ${rel} is tracked by Git: ${firstLine(tracked.stderr || tracked.error?.message)}`;
  }
  return null;
}

const PLAN_REVIEW_MAX_BYTES = 256 * 1024;
const PLAN_LOG_MAX_BYTES = 2 * 1024 * 1024;
const RUBRIC_HEADING = '## Acceptance Rubric (Fail-Closed)';
const RUBRIC_MAX_ITEMS = 8;
const isApprovedVerdict = (v) => typeof v === 'string' && v.trim().toUpperCase() === 'APPROVE';
const NO_PLAN_LOG = Object.freeze({ present: false, ok: true, entry: null });
const BAD_PLAN_LOG = Object.freeze({ present: true, ok: false, entry: null });

// Chronologically latest <root>/.handoff/plan-reviews.jsonl entry whose branch is one of expectedBranches (a branch string
// or an array; `null` matches a branchless entry) AND whose brief_sha256 equals expectedBriefHash — ONE latest entry across
// all allowed branches, so a later REVISE on any of them overrides an earlier APPROVE on another. The caller MUST already
// have validated <root>/.handoff as an existing non-symlink directory. Fails closed (ok: false) on a symlinked / non-regular /
// > 2 MiB / unreadable log, or on ANY malformed or non-object line: damaged history makes the latest verdict unverifiable.
function readLatestPlanLogEntry(root, expectedBranches, expectedBriefHash) {
  const allowed = (Array.isArray(expectedBranches) ? expectedBranches : [expectedBranches])
    .filter((b) => b === null || (typeof b === 'string' && b !== ''));
  if (!allowed.length || !expectedBriefHash) return NO_PLAN_LOG;
  const file = path.join(root, '.handoff', 'plan-reviews.jsonl');
  let text;
  let fd;
  try {
    // lstatOrNull rethrows non-ENOENT errors (EACCES, EIO, ENAMETOOLONG…): keep it inside the fail-closed boundary.
    const lst = lstatOrNull(file);
    if (!lst) return NO_PLAN_LOG;
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size > PLAN_LOG_MAX_BYTES) return BAD_PLAN_LOG;
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > PLAN_LOG_MAX_BYTES) return BAD_PLAN_LOG;
    const rawBuf = fs.readFileSync(fd);
    if (rawBuf.length > PLAN_LOG_MAX_BYTES) return BAD_PLAN_LOG;
    text = new TextDecoder('utf-8', { fatal: true }).decode(rawBuf);
  } catch {
    return BAD_PLAN_LOG;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* already failing closed or read succeeded; ignore close errors */ }
    }
  }
  const wantHash = String(expectedBriefHash).toLowerCase();
  let latest = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return BAD_PLAN_LOG;
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return BAD_PLAN_LOG;
    if (allowed.includes(entry.branch) && typeof entry.brief_sha256 === 'string' && entry.brief_sha256.toLowerCase() === wantHash) {
      latest = entry;
    }
  }
  return { present: true, ok: true, entry: latest };
}

// Logged acceptance criteria → up to 8 single-line strings (≤ 240 chars); multiline or non-string items are dropped.
function sanitizeRubricItems(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    if (typeof item !== 'string' || /[\r\n]/.test(item)) continue;
    let val = item.trim();
    if (!val) continue;
    if (val.length > 240) val = `${val.slice(0, 239)}…`;
    out.push(val);
    if (out.length === RUBRIC_MAX_ITEMS) break;
  }
  return out;
}

const warnLogNotApproved = (branch, entry) => console.log(
  `WARN    ignoring acceptance rubric: latest .handoff/plan-reviews.jsonl entry for ${branch} is not VERDICT: APPROVE (found: ${typeof entry.verdict === 'string' ? entry.verdict : 'invalid'})`,
);

// Locked acceptance rubric for (expectedBranch, expectedBriefHash). Primary source: <root>/.handoff/plan-review.md — only
// when its metadata header says `- **Verdict:** APPROVE`, its `- **Branch:**` line equals expectedBranch, and (when
// expectedBriefHash is given) its `- **Brief SHA-256:**` line matches the brief about to run. Refuses symlinks (file or
// .handoff/), non-files, and files > 256 KB. When the card is absent or names another branch/brief (overwritten in a
// multi-brief `queue`), the latest matching (branch, brief_sha256) entry in .handoff/plan-reviews.jsonl is used — only if APPROVE.
// A later non-APPROVE log entry overrides a matching card; an unsafe/damaged log always fails closed.
// Gear 3 (`queue --mission-branch`): `extraBranches` (the brief's own frontmatter branch, or null = branchless `—`) are
// also accepted — ONLY when expectedBriefHash is given, so the SHA-256 of the exact brief bytes stays the binding key.
// Returns up to 8 single-line items (≤ 240 chars), else [].
export function loadMatchingAcceptanceRubric(root, expectedBranch, expectedBriefHash = null, { extraBranches = [] } = {}) {
  const dir = path.join(root, '.handoff');
  const file = path.join(dir, 'plan-review.md');
  const dStat = lstatOrNull(dir);
  if (!dStat) return [];
  if (dStat.isSymbolicLink() || !dStat.isDirectory()) {
    console.log(`WARN    refusing to read acceptance rubric through non-directory/symlinked .handoff/: ${dir}`);
    return [];
  }
  const hasHash = typeof expectedBriefHash === 'string' && expectedBriefHash !== '';
  const allowedBranches = [expectedBranch];
  if (hasHash && Array.isArray(extraBranches)) {
    for (const b of extraBranches) {
      const norm = b === null ? null : typeof b === 'string' && b.trim() !== '' ? b.trim() : undefined;
      if (norm !== undefined && !allowedBranches.includes(norm)) allowedBranches.push(norm);
    }
  }
  const logCheck = hasHash ? readLatestPlanLogEntry(root, allowedBranches, expectedBriefHash) : NO_PLAN_LOG;
  if (logCheck.present && !logCheck.ok) {
    console.log('WARN    ignoring acceptance rubric: .handoff/plan-reviews.jsonl is a symlink, not a regular file, > 2 MiB, unreadable, or damaged');
    return [];
  }
  const fromLog = () => {
    if (!isApprovedVerdict(logCheck.entry.verdict)) {
      warnLogNotApproved(expectedBranch, logCheck.entry);
      return [];
    }
    return sanitizeRubricItems(logCheck.entry.acceptance_criteria);
  };
  const fStat = lstatOrNull(file);
  if (!fStat) return logCheck.entry ? fromLog() : [];
  if (fStat.isSymbolicLink() || !fStat.isFile() || fStat.size > PLAN_REVIEW_MAX_BYTES) {
    console.log(`WARN    ignoring acceptance rubric: .handoff/plan-review.md is a symlink, not a regular file, or > 256 KB`);
    return [];
  }
  let text;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > PLAN_REVIEW_MAX_BYTES) return [];
    text = fs.readFileSync(fd, 'utf8');
  } catch (err) {
    console.log(`WARN    could not read acceptance rubric (${err.code === 'ELOOP' ? 'symlink refused' : firstLine(err.message)})`);
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const lines = text.split(/\r?\n/);
  // Only the saved card counts — never metadata or a rubric heading echoed inside the raw `## Full Codex Review` transcript.
  const transcript = lines.findIndex((l) => l.trim() === '## Full Codex Review');
  const card = transcript === -1 ? lines : lines.slice(0, transcript);
  const firstHeading = card.findIndex((l) => /^##\s/.test(l.trim()));
  const metaHeader = firstHeading === -1 ? card : card.slice(0, firstHeading);
  const metaValue = (label) => {
    const prefix = `- **${label}:**`;
    const line = metaHeader.find((l) => l.startsWith(prefix));
    return line === undefined ? null : line.slice(prefix.length).trim();
  };
  const savedBranch = metaValue('Branch');
  const savedHash = hasHash ? metaValue('Brief SHA-256') : null;
  const allowsNullBranch = allowedBranches.includes(null);
  // A `—` card is indistinguishable from a literal `'—'` branch name; whenever plan-reviews.jsonl exists, defer strictly
  // to the JSON log (`branch: null` vs `"—"` never collide), falling back to the `—` card only when no log exists.
  if (savedBranch === '—' && allowsNullBranch && logCheck.present) {
    return logCheck.entry ? fromLog() : [];
  }
  const cardBranchMatches = (savedBranch === '—' && allowsNullBranch)
    || (typeof savedBranch === 'string' && savedBranch !== '—' && allowedBranches.includes(savedBranch));
  const cardMatches = cardBranchMatches
    && (!hasHash || (!!savedHash && savedHash.toLowerCase() === expectedBriefHash.toLowerCase()));
  // The card on disk positively identifies ANOTHER branch / brief (e.g. overwritten by a later brief in a multi-brief
  // queue). A card with missing Branch / Brief SHA-256 metadata is unidentifiable and keeps the fail-closed path below.
  const cardIsForeign = !!savedBranch
    && (!cardBranchMatches || (hasHash && !!savedHash && savedHash.toLowerCase() !== expectedBriefHash.toLowerCase()));
  if (cardIsForeign && logCheck.entry) return fromLog();
  if (cardMatches && logCheck.entry && !isApprovedVerdict(logCheck.entry.verdict)) {
    warnLogNotApproved(expectedBranch, logCheck.entry);
    return [];
  }
  if (!cardBranchMatches) return [];
  const savedVerdict = metaValue('Verdict');
  if (!savedVerdict || savedVerdict.toUpperCase() !== 'APPROVE') {
    console.log(`WARN    ignoring acceptance rubric: .handoff/plan-review.md for ${expectedBranch} is not VERDICT: APPROVE (found: ${savedVerdict || 'none'})`);
    return [];
  }
  if (hasHash && !cardMatches) {
    console.log(`WARN    ignoring stale/unmatched .handoff/plan-review.md: its Brief SHA-256 ${savedHash ? 'does not match' : 'is missing for'} the brief being run (re-run project000 plan-review)`);
    return [];
  }
  const start = card.findIndex((l) => l.trim() === RUBRIC_HEADING);
  if (start === -1) return [];
  const items = [];
  for (const line of card.slice(start + 1)) {
    if (!line.trim()) {
      if (items.length) break;
      continue;
    }
    const m = line.match(/^\s*[-*]\s+(.+)$/);
    if (!m) break;
    let val = m[1].replace(/\s+/g, ' ').trim();
    if (!val) continue;
    if (val.length > 240) val = `${val.slice(0, 239)}…`;
    items.push(val);
    if (items.length === RUBRIC_MAX_ITEMS) break;
  }
  return items;
}

// 30-Second Learning Card: last non-empty `LEARNING_WHAT|HOW|WHY|WATCH: ...` line per key (bullets/bold tolerated).
// Returns { what, how, why, watch } (null for missing fields) or null when no marker matched. Never throws.
export function parseLearningCard(text) {
  try {
    const card = { what: null, how: null, why: null, watch: null };
    let found = false;
    for (const line of String(text ?? '').split(/\r?\n/)) {
      const m = line.match(/^\s*(?:[-*]\s*)?\*{0,2}LEARNING_(WHAT|HOW|WHY|WATCH)\*{0,2}:\s*(.+?)\s*$/i);
      if (!m) continue;
      let val = m[2].replace(/^\*{2}/, '').replace(/\*{2}$/, '').replace(/\s+/g, ' ').trim();
      if (!val) continue;
      if (val.length > 240) val = `${val.slice(0, 239)}…`;
      card[m[1].toLowerCase()] = val;
      found = true;
    }
    return found ? card : null;
  } catch {
    return null;
  }
}

// `.env` / `.env.*` (except `.env.example`) — contents must never be opened, diffed, or hashed.
export function isSecretPath(filePath) {
  const base = path.basename(filePath);
  return (base === '.env' || base.startsWith('.env.')) && base !== '.env.example';
}

// Target must be a real directory; <target>/.handoff and .handoff/runs.jsonl (if present) must be real and stay inside it.
// The log must also be single-link: a hard-linked alias would bypass the path-based write-deny rules.
export function validateHandoffPaths(target) {
  const tStat = lstatOrNull(target);
  if (tStat?.isSymbolicLink()) throw new Error(`target is a symlink (refusing to follow): ${target}`);
  if (!tStat?.isDirectory()) throw new Error(`target is not a directory: ${target}`);
  const realTarget = fs.realpathSync(target);
  const inside = (p) => p === realTarget || p.startsWith(realTarget + path.sep);
  const dir = path.join(target, '.handoff');
  const dStat = lstatOrNull(dir);
  if (!dStat) return { realTarget, handoffDir: dir, logFile: path.join(dir, 'runs.jsonl') };
  if (dStat.isSymbolicLink()) throw new Error(`refusing to use symlinked .handoff/: ${dir}`);
  if (!dStat.isDirectory()) throw new Error(`.handoff exists and is not a directory: ${dir}`);
  if (!inside(fs.realpathSync(dir))) throw new Error(`.handoff/ resolves outside the target: ${dir}`);
  const logFile = path.join(dir, 'runs.jsonl');
  const lStat = lstatOrNull(logFile);
  if (lStat) {
    if (lStat.isSymbolicLink()) throw new Error(`refusing to use symlinked runs.jsonl: ${logFile}`);
    if (!lStat.isFile()) throw new Error(`runs.jsonl is not a regular file: ${logFile}`);
    if (lStat.nlink !== 1) throw new Error(`refusing hard-linked runs.jsonl: ${logFile}`);
    if (!inside(fs.realpathSync(path.dirname(logFile)))) throw new Error(`runs.jsonl resolves outside the target: ${logFile}`);
  }
  return { realTarget, handoffDir: dir, logFile };
}

// Same rules for the private attempt journal, kept separate on purpose: an unsafe .handoff/attempts.jsonl must never stop
// validateHandoffPaths callers (Studio, Kaizen, MCP, logs, sync) from reading a valid runs.jsonl.
export function validateAttemptLogPath(target) {
  const tStat = lstatOrNull(target);
  if (tStat?.isSymbolicLink()) throw new Error(`target is a symlink (refusing to follow): ${target}`);
  if (!tStat?.isDirectory()) throw new Error(`target is not a directory: ${target}`);
  const realTarget = fs.realpathSync(target);
  const dir = path.join(realTarget, '.handoff');
  const attemptsFile = path.join(dir, 'attempts.jsonl');
  const dStat = lstatOrNull(dir);
  if (!dStat) return { realTarget, handoffDir: dir, attemptsFile };
  if (dStat.isSymbolicLink()) throw new Error(`refusing to use symlinked .handoff/: ${dir}`);
  if (!dStat.isDirectory()) throw new Error(`.handoff exists and is not a directory: ${dir}`);
  if (path.dirname(fs.realpathSync(dir)) !== realTarget) throw new Error(`.handoff/ resolves outside the target: ${dir}`);
  const lStat = lstatOrNull(attemptsFile);
  if (lStat) {
    if (lStat.isSymbolicLink()) throw new Error(`refusing to use symlinked attempts.jsonl: ${attemptsFile}`);
    if (!lStat.isFile()) throw new Error(`attempts.jsonl is not a regular file: ${attemptsFile}`);
    if (lStat.nlink !== 1) throw new Error(`refusing hard-linked attempts.jsonl: ${attemptsFile}`);
    if (path.dirname(fs.realpathSync(dir)) !== realTarget) throw new Error(`attempts.jsonl resolves outside the target: ${attemptsFile}`);
  }
  return { realTarget, handoffDir: dir, attemptsFile };
}

// Porcelain v1 -z entries → [{ xy, paths: [path, origPath?] }] (paths relative to repo root).
export function porcelainEntries(root) {
  const res = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (res.error || res.status !== 0) throw new Error(`git status failed: ${firstLine(res.stderr || res.error?.message)}`);
  const parts = res.stdout.split('\0');
  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    const xy = rec.slice(0, 2);
    const paths = [rec.slice(3)];
    if (xy.includes('R') || xy.includes('C')) paths.push(parts[++i]);
    entries.push({ xy, paths });
  }
  return entries;
}

function hashFileBytes(full) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.nlink !== 1) throw new Error(`refusing to hash hard-linked or non-regular file: ${full}`);
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

export const BIG_IGNORED_BYTES = 5 * 1024 * 1024;
const HEAVY_IGNORED_DIRS = new Set(['node_modules', '.venv', 'venv', 'data', 'dist', 'build', '.next']);

// Exactly these ignored files may change concurrently while a review runs (Studio cycles + plan-review outputs).
// Never the whole .handoff/: a pending queue brief or builder.md edited mid-review must still trip REVIEWER_TAMPER.
export const CONCURRENT_HANDOFF_OUTPUTS = new Set(['.handoff/cycles.json', '.handoff/plan-review.md', '.handoff/plan-reviews.jsonl', '.handoff/live-state.json']);

// ── Live Engine pulse: <root>/.handoff/live-state.json (zero-cost Studio telemetry, never a source of truth) ──
export const LIVE_STATE_REL = '.handoff/live-state.json';
export const LIVE_STREAM_MAX_LINES = 80;
export const LIVE_LINE_MAX_CHARS = 200;
export const LIVE_PHASES = Object.freeze(['architect_handoff', 'plan_audit', 'build', 'sandbox_verify', 'diff_audit', 'retry_loop', 'passed', 'needs_human', 'idle']);
const LIVE_STAGES = new Set(['architect_handoff', 'plan_audit', 'build', 'sandbox_verify', 'diff_audit', 'retry_loop']);
const LIVE_QUEUE_MAX_ITEMS = 20;
const LIVE_QUEUE_STATUSES = new Set(['done', 'running', 'pending', 'failed', 'skipped', 'error']);
// The only safeguard IDs a live pulse may carry (telemetry only: never a guard input, never free text).
export const LIVE_STANDBY_TRIGGERS = new Set([
  'round2_retry', 'watchdog', 'git_tamper', 'reviewer_tamper', 'policy_refusal',
  'hidden_file_guard', 'radar_v2', 'test_count_guard', 'push_guard', 'secret_guard',
]);
// The only Gear / Risk Lane values a live pulse may carry (telemetry only: never a guard input, never free text).
export const LIVE_GEARS = new Set(['gear1', 'gear2', 'gear3']);
export const LIVE_LANES = new Set(['green', 'yellow', 'red']);

// One line with ANSI / control characters stripped and secret- and token-shaped values masked (sk-*, ghp_* / gho_* / ghs_* /
// ghu_* / ghr_* / github_pat_*, AIza*, AKIA*, xox*-, Bearer <token>, *_KEY= / *_TOKEN= / *_SECRET= / *_PASSWORD=
// assignments). Never clips: callers cap AFTER masking.
function maskSecretLine(line) {
  let s = String(line ?? '');
  s = s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, '') // OSC sequences (titles, hyperlinks)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '') // CSI sequences (colors, cursor moves)
    .replace(/\x1b[@-_]?/g, '')
    .replace(/[\t\r\n\v\f\u0085\u2028\u2029]+/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
  // Fail-closed masking: no word boundaries (`_ghp_…_` in Markdown, `x-ghp_…`), no minimum token lengths (a short
  // Bearer value is still a credential), and a secret-named assignment masks EVERYTHING after its separator to the end
  // of the line — escaped / nested quotes (`DB_SECRET=\"a b\"`, `"DB_SECRET": "…"`) can never leave a tail behind.
  // Prefix tokens only require that no letter/digit precedes them, so words like "task-list" or "high_score" survive.
  // The lookbehind only skips redundant mid-word retries, keeping huge unbroken lines (minified / base64) linear.
  const secretName = String.raw`(?:(?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]*[_.-](?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?)|SECRET|TOKEN|PASSWORD|PASSWD|APIKEY|AUTHORIZATION|COOKIE)`;
  return s
    .replace(new RegExp(String.raw`(${secretName})([\\"'\s]*[=:]\s*)(.*)$`, 'is'), '$1$2***')
    .replace(/(Bearer)(\s+)\S+/gi, '$1$2***')
    .replace(/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]+/g, 'sk-***')
    .replace(/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]+/g, (m) => `${m.slice(0, 4)}***`)
    .replace(/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, 'github_pat_***')
    .replace(/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]+/g, 'AIza***')
    .replace(/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{4,}/g, 'AKIA***')
    .replace(/(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]+/g, 'xox-***');
}

// One terminal line safe to show in the Live Engine X-Ray: masked, then capped at 200 characters. Masking runs BEFORE the
// cap so a truncated secret can never slip under a pattern's minimum length.
export function scrubLiveLine(line) {
  const s = maskSecretLine(line).trim();
  return s.length > LIVE_LINE_MAX_CHARS ? `${s.slice(0, LIVE_LINE_MAX_CHARS - 1)}…` : s;
}

// Attempt-journal text: the same masking applied to every line, newlines kept, nothing clipped.
export function maskAttemptText(text) {
  return String(text ?? '').split(/\r?\n/).map(maskSecretLine).join('\n');
}

// Mask first, clip second: a tail clip can never drop a credential's prefix and leave its value readable.
export function maskAttemptDiagnostics(text, max = LOG_BLOCKERS_MAX) {
  return clipLog(maskAttemptText(text), max);
}

// The only destination the Live Engine's "Open PR on GitHub" button may ever point at: a github.com pull-request page.
// Any other host / path (a hand-edited pulse, a look-alike domain) is dropped to null, so no misleading link renders.
export const LIVE_PR_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,9}$/;

const liveStr = (v, max = 200) => (typeof v === 'string' && v.trim() ? scrubLiveLine(v).slice(0, max) || null : null);
const liveInt = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);
const liveIso = (v) => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : null);
const liveBool = (v) => (typeof v === 'boolean' ? v : null);

// Normalizes ANY candidate live-state object to the fixed schema-1 shape (unknown keys dropped, every string scrubbed and
// capped, stream reduced to its last 80 scrubbed lines). Shared by the writer and Studio's reader, so a hand-edited file
// can never smuggle a secret or an oversized field into the UI either.
export function normalizeLiveState(state) {
  const s = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
  const phase = LIVE_PHASES.includes(s.phase) ? s.phase : 'idle';
  const q = s.queue && typeof s.queue === 'object' && !Array.isArray(s.queue) ? s.queue : null;
  const items = q && Array.isArray(q.items)
    ? q.items.slice(0, LIVE_QUEUE_MAX_ITEMS).filter((it) => it && typeof it === 'object').map((it) => ({
      name: liveStr(it.name, 120) ?? '—',
      status: LIVE_QUEUE_STATUSES.has(it.status) ? it.status : 'pending',
    }))
    : [];
  const prUrl = typeof s.pr_url === 'string' && s.pr_url.length <= 300 && LIVE_PR_URL_RE.test(s.pr_url) ? s.pr_url : null;
  const checks = s.sandbox_checks && typeof s.sandbox_checks === 'object' ? s.sandbox_checks : {};
  return {
    schema: 1,
    active: s.active === true,
    phase,
    branch: liveStr(s.branch, 200),
    brief: liveStr(s.brief, 200),
    brief_lines: liveInt(s.brief_lines, 0, 1_000_000),
    round: liveInt(s.round, 0, 99),
    max_rounds: liveInt(s.max_rounds, 0, 99),
    gear: typeof s.gear === 'string' && LIVE_GEARS.has(s.gear) ? s.gear : null,
    lane: typeof s.lane === 'string' && LIVE_LANES.has(s.lane) ? s.lane : null,
    model_build: liveStr(s.model_build, 80),
    model_review: liveStr(s.model_review, 80),
    sandbox: liveStr(s.sandbox, 40),
    sandbox_checks: { check: liveBool(checks.check), tests: liveBool(checks.tests) },
    started_at: liveIso(s.started_at),
    updated_at: liveIso(s.updated_at),
    verdict: liveStr(s.verdict, 60),
    // The working phase a run was in when it stopped (set on terminal pulses), so Studio marks the right node failed.
    stage: LIVE_STAGES.has(s.stage) ? s.stage : null,
    standby_triggered: [...new Set(
      (Array.isArray(s.standby_triggered) ? s.standby_triggered : [])
        .filter((t) => typeof t === 'string' && LIVE_STANDBY_TRIGGERS.has(t)),
    )],
    pr_url: prUrl,
    queue: items.length ? { index: liveInt(q.index, 0, LIVE_QUEUE_MAX_ITEMS), total: liveInt(q.total, 0, 999), items } : null,
    stream: (Array.isArray(s.stream) ? s.stream : [])
      .filter((l) => typeof l === 'string')
      .slice(-LIVE_STREAM_MAX_LINES * 4)
      .map(scrubLiveLine)
      .filter(Boolean)
      .slice(-LIVE_STREAM_MAX_LINES),
  };
}

// Atomic, best-effort write of <root>/.handoff/live-state.json. Never throws and never blocks a run (returns true/false).
// Refuses a missing / symlinked / non-directory .handoff, a symlinked or non-regular destination, and — unless
// skipGitCheck — any repo where the file is not gitignored or is tracked (handoffWriteBlocker). skipGitCheck exists ONLY
// for the BUILDER_GIT_TAMPER path, which must never spawn git: callers pass it only after an earlier git-checked write
// in the same run already proved the destination safe. The temp file is created O_EXCL | O_NOFOLLOW with mode 0o600,
// then renamed over the destination; it is removed in `finally` if anything fails before the rename.
const lastLiveWrites = new Map(); // path.resolve(root) -> last normalized pulse THIS process wrote there

// The last pulse this process successfully wrote for `root` (a copy), or null. Lets `queue` publish a mission's final
// outcome (combined PR link, finished rail) on top of the last brick's pulse without re-reading the file from disk.
export function lastWrittenLiveState(root) {
  const v = lastLiveWrites.get(path.resolve(root));
  return v ? structuredClone(v) : null;
}

export function writeLiveState(root, state, { skipGitCheck = false } = {}) {
  let tmpFile = null;
  try {
    const dir = path.join(root, '.handoff');
    let dStat = lstatOrNull(dir);
    if (dStat && (dStat.isSymbolicLink() || !dStat.isDirectory())) return false;
    if (!skipGitCheck && handoffWriteBlocker(root, [LIVE_STATE_REL])) return false;
    if (!dStat) {
      if (skipGitCheck) return false;
      fs.mkdirSync(dir);
      dStat = lstatOrNull(dir);
      if (!dStat || dStat.isSymbolicLink() || !dStat.isDirectory()) return false;
    }
    const file = path.join(root, LIVE_STATE_REL);
    const fStat = lstatOrNull(file);
    if (fStat && (fStat.isSymbolicLink() || !fStat.isFile())) return false;
    const normalized = normalizeLiveState({ ...state, updated_at: new Date().toISOString() });
    const payload = `${JSON.stringify(normalized)}\n`;
    tmpFile = path.join(dir, `.live-state.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    const fd = fs.openSync(tmpFile, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o600);
    try {
      fs.writeSync(fd, payload);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, file);
    tmpFile = null;
    lastLiveWrites.set(path.resolve(root), normalized);
    return true;
  } catch {
    return false; // telemetry only: a failed pulse never changes a run's outcome
  } finally {
    if (tmpFile) {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // already gone
      }
    }
  }
}

// Optional queue rail context for the Live Engine: extra.liveQueue (in-process queue) or PROJECT000_LIVE_QUEUE_JSON.
function liveQueueContext(extra, env = process.env) {
  if (extra && extra.liveQueue && typeof extra.liveQueue === 'object') return extra.liveQueue;
  const raw = env.PROJECT000_LIVE_QUEUE_JSON;
  if (typeof raw !== 'string' || !raw || raw.length > 16 * 1024) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function isHeavyIgnoredPath(rel) {
  return rel.split('/').slice(0, -1).some((seg) => HEAVY_IGNORED_DIRS.has(seg));
}

// Fail-closed tamper snapshot: HEAD + porcelain + unstaged/staged diffs + content hashes of every untracked
// and ignored file. Secret paths (.env/.env.*) are hashed by metadata only and are never opened or diffed.
// Big-repo cap: ignored-only files under heavy dirs (node_modules/, data/, dist/, ...) or > bigIgnoredBytes are
// hashed by metadata (size/mtime/ino/mode) instead of reading their bytes.
export function gitStatusAndDiffHash(root, { bigIgnoredBytes = BIG_IGNORED_BYTES } = {}) {
  const h = crypto.createHash('sha256');
  const run = (args) => {
    const res = git(root, args);
    if (res.error || res.status !== 0) throw new Error(`snapshot: git ${args.join(' ')} failed: ${firstLine(res.stderr || res.error?.message)}`);
    h.update(`${args.join(' ')}\0${res.stdout}\0`);
    return res.stdout;
  };
  run(['rev-parse', 'HEAD']);
  run(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  // --assume-unchanged / --skip-worktree entries are invisible to status/diff: fingerprint them from the pure-Node verifier.
  const hidden = inspectHiddenTrackedFiles(root);
  if (hidden.unverifiable.length) throw new Error(`hidden tracked-file state unverifiable: ${hidden.unverifiable.join('; ')}`);
  const unhashable = hidden.flagged.filter((e) => e.wtFp === 'typechange-unhashable').map((e) => safeLabel(e.rel));
  if (unhashable.length) throw new Error(`hidden tracked path replaced by an unhashable non-file: ${unhashable.join(', ')}`);
  const hiddenSorted = [...hidden.flagged].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  h.update(`hidden-tracked-count\0${hiddenSorted.length}\0`);
  for (const e of hiddenSorted) {
    h.update(`hidden-tracked\0${e.rel}\0${e.tag}\0${e.mode}\0${e.oid}\0${e.stage}\0${e.status}\0${e.wtFp}\0`);
  }
  const trackedEntries = porcelainEntries(root).filter((e) => e.xy !== '??' && e.xy !== '!!');
  const secretTracked = trackedEntries.flatMap((e) => e.paths).filter(isSecretPath);
  if (secretTracked.length) throw new Error(`refusing to diff protected secret path: ${secretTracked.join(', ')}`);
  // Hard-linked or symlinked-ancestor tracked paths are excluded from content diffs and fingerprinted by metadata only
  // (never opened, matching isSecretPath), so secret aliases cannot be read while tamper detection still catches edits.
  const metaOnlyTracked = [];
  for (const rel of [...new Set(trackedEntries.flatMap((e) => e.paths))].filter(Boolean).sort()) {
    const symAnc = findSymlinkAncestor(root, rel);
    if (symAnc) {
      metaOnlyTracked.push(rel);
      h.update(`tracked-symanc\0${rel}\0${symAnc}\0`);
      continue;
    }
    const st = lstatOrNull(path.join(root, rel));
    if (st?.isFile() && st.nlink !== 1) {
      metaOnlyTracked.push(rel);
      h.update(`tracked-hardlink\0${rel}\0${st.size}:${st.mtimeMs}:${st.ino}:${st.nlink}:${st.mode}\0`);
    }
  }
  const diffExclude = metaOnlyTracked.length ? ['--', '.', ...literalExcludes(metaOnlyTracked)] : [];
  run(['diff', '--binary', ...diffExclude]);
  // `--cached` compares HEAD vs the Git index only (never opens working-tree files), so keep it unfiltered to catch staged tamper.
  run(['diff', '--cached', '--binary']);
  const untracked = new Set(run(['ls-files', '--others', '--exclude-standard', '-z']).split('\0'));
  // Ignored-only UI/telemetry outputs that legitimately update during a review are left out of the ignored hash.
  // If ever un-ignored/tracked, they surface in status/untracked above and are hashed (and guarded) normally.
  const ignoredArgs = ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'];
  const ignoredRes = git(root, ignoredArgs);
  if (ignoredRes.error || ignoredRes.status !== 0) {
    throw new Error(`snapshot: git ${ignoredArgs.join(' ')} failed: ${firstLine(ignoredRes.stderr || ignoredRes.error?.message)}`);
  }
  const ignoredList = ignoredRes.stdout.split('\0').filter((rel) => rel && !(CONCURRENT_HANDOFF_OUTPUTS.has(rel) && !untracked.has(rel)));
  h.update(`${ignoredArgs.join(' ')}\0${ignoredList.join('\0')}\0`);
  const ignored = new Set(ignoredList);
  for (const rel of [...new Set([...untracked, ...ignored])].filter(Boolean).sort()) {
    const full = path.join(root, rel);
    const symAnc = findSymlinkAncestor(root, rel);
    const st = symAnc ? null : lstatOrNull(full);
    const isIgnoredOnly = ignored.has(rel) && !untracked.has(rel);
    let fp;
    if (symAnc) fp = `symanc:${symAnc}`;
    else if (!st) fp = 'gone';
    else if (isSecretPath(rel)) fp = `secret:${st.size}:${st.mtimeMs}:${st.ino}:${st.mode}`;
    else if (st.isSymbolicLink()) fp = `link:${fs.readlinkSync(full)}`;
    else if (st.isFile() && st.nlink !== 1) fp = `hardlink:${st.size}:${st.mtimeMs}:${st.ino}:${st.nlink}:${st.mode}`;
    else if (st.isFile() && isIgnoredOnly && (st.size > bigIgnoredBytes || isHeavyIgnoredPath(rel))) {
      fp = `big-ignored:${st.size}:${st.mtimeMs}:${st.ino}:${st.mode}`;
    } else if (st.isFile()) fp = `file:${hashFileBytes(full)}`;
    else fp = `other:${st.mode}`;
    h.update(`${rel}\0${fp}\0`);
  }
  return h.digest('hex');
}

// ── Hidden tracked-file verifier (--assume-unchanged / --skip-worktree) ─────────────────────────────────────────────────
// Git hides edits to index entries carrying these flags from `git status` / `git diff`. This verifier re-derives the truth
// in pure Node: raw working-tree bytes are hashed as Git blobs and compared to the index OID, byte-exact — no clean/smudge/
// textconv filter, `git hash-object`, `git diff`, or `git check-attr` ever runs. Protected secret / credential paths are
// never touched on disk (zero lstat/open/readlink); hard links, symlinked ancestors, and oversize files fail closed.
export const MAX_HIDDEN_FILE_BYTES = 16 * 1024 * 1024;
const O_NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const HIDDEN_PROTECTED_DIRS = new Set(['.aws', '.ssh', '.gnupg']);
const HIDDEN_PROTECTED_BASENAMES = new Set(['authorized_keys', '.npmrc', '.netrc', '.pypirc', '.git-credentials', 'cookies.txt', 'cookies.json', 'wallet.dat']);
const HIDDEN_PROTECTED_EXTS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx'];
const HIDDEN_LS_RE = /^([A-Za-z?]) ([0-7]{6}) ([0-9a-f]+) ([0-3])\t([\s\S]+)$/;
const isHiddenTag = (tag) => tag === 'S' || (tag >= 'a' && tag <= 'z');
const hiddenFlagLabel = (tag) => (tag === 's' ? 'assume-unchanged+skip-worktree' : tag === 'S' ? 'skip-worktree' : 'assume-unchanged');

// Secret / credential path test (superset of lib/map.mjs), on the raw AND backslash-normalized path, case-insensitive.
function isHiddenProtectedPath(rel) {
  const raw = String(rel ?? '');
  for (const p of new Set([raw, raw.replace(/\\/g, '/')])) {
    if (isEnvPath(p) || isSecretPath(p)) return true;
    const segs = p.split('/').filter(Boolean).map((s) => s.toLowerCase());
    const base = segs[segs.length - 1] ?? '';
    const parent = segs[segs.length - 2] ?? '';
    if (base === '.env' || base.startsWith('.env.')) return true;
    if (segs.some((s) => HIDDEN_PROTECTED_DIRS.has(s))) return true;
    if ((parent === '.docker' && base === 'config.json') || (parent === '.kube' && base === 'config')) return true;
    if (HIDDEN_PROTECTED_BASENAMES.has(base) || base.startsWith('credentials')) return true;
    if (/^id_(?:rsa|ed25519|ecdsa|dsa)/i.test(base)) return true;
    if (HIDDEN_PROTECTED_EXTS.some((ext) => base.endsWith(ext))) return true;
  }
  return false;
}

function gitBlobOid(alg, buf) {
  return crypto.createHash(alg).update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

function verifyAncestorsUnchanged(ancestors) {
  for (const rec of ancestors) {
    const now = fs.lstatSync(rec.dirPath);
    if (now.isSymbolicLink() || !now.isDirectory() || now.dev !== rec.dev || now.ino !== rec.ino) return false;
  }
  return true;
}

// TOCTOU-safe read of a regular, single-link, bounded file: identity bound across lstat → open → fstat → lstat.
function readSafeRegularFile(full, pre, ancestors) {
  if (pre.isSymbolicLink() || !pre.isFile()) return { error: 'not a regular file' };
  if (pre.nlink !== 1) return { error: 'hard-linked file' };
  if (pre.size > MAX_HIDDEN_FILE_BYTES) return { error: `larger than ${MAX_HIDDEN_FILE_BYTES} bytes` };
  let fd;
  try {
    fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (err) {
    return { error: `open failed (${err.code || firstLine(err.message)})` };
  }
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.nlink !== 1 || fst.size > MAX_HIDDEN_FILE_BYTES
      || fst.dev !== pre.dev || fst.ino !== pre.ino || fst.size !== pre.size || fst.mode !== pre.mode || fst.mtimeMs !== pre.mtimeMs) {
      return { error: 'file identity changed while opening' };
    }
    if (!verifyAncestorsUnchanged(ancestors)) return { error: 'parent directory changed while opening' };
    const fileNow = fs.lstatSync(full);
    if (fileNow.isSymbolicLink() || !fileNow.isFile() || fileNow.nlink !== 1
      || fileNow.dev !== fst.dev || fileNow.ino !== fst.ino || fileNow.size !== fst.size || fileNow.mode !== fst.mode || fileNow.mtimeMs !== fst.mtimeMs) {
      return { error: 'file identity changed while opening' };
    }
    const cap = MAX_HIDDEN_FILE_BYTES + 1;
    const chunks = [];
    let total = 0;
    const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, cap));
    let n;
    while (total < cap && (n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, cap - total), null)) > 0) {
      chunks.push(Buffer.from(chunk.subarray(0, n)));
      total += n;
    }
    if (total > MAX_HIDDEN_FILE_BYTES) return { error: `larger than ${MAX_HIDDEN_FILE_BYTES} bytes` };
    const fstAfter = fs.fstatSync(fd);
    if (!fstAfter.isFile() || fstAfter.nlink !== 1 || fstAfter.size !== fst.size
      || fstAfter.dev !== fst.dev || fstAfter.ino !== fst.ino || fstAfter.mode !== fst.mode || fstAfter.mtimeMs !== fst.mtimeMs) {
      return { error: 'file identity changed while reading' };
    }
    if (!verifyAncestorsUnchanged(ancestors)) return { error: 'parent directory changed while reading' };
    const fileAfter = fs.lstatSync(full);
    if (fileAfter.isSymbolicLink() || !fileAfter.isFile() || fileAfter.nlink !== 1
      || fileAfter.dev !== fst.dev || fileAfter.ino !== fst.ino || fileAfter.size !== fst.size || fileAfter.mode !== fst.mode || fileAfter.mtimeMs !== fst.mtimeMs) {
      return { error: 'file identity changed while reading' };
    }
    return { buf: Buffer.concat(chunks, total), fst };
  } catch (err) {
    return { error: `read failed (${err.code || firstLine(err.message)})` };
  } finally {
    fs.closeSync(fd);
  }
}

function readSafeSymlinkTarget(full, pre, ancestors) {
  if (!pre.isSymbolicLink()) return { error: 'not a symlink' };
  try {
    const targetBuf = fs.readlinkSync(full, { encoding: 'buffer' });
    if (!verifyAncestorsUnchanged(ancestors)) return { error: 'parent directory changed while reading' };
    const now = fs.lstatSync(full);
    if (!now.isSymbolicLink() || now.dev !== pre.dev || now.ino !== pre.ino) return { error: 'symlink identity changed while reading' };
    return { targetBuf };
  } catch (err) {
    return { error: `readlink failed (${err.code || firstLine(err.message)})` };
  }
}

// Deterministic identity of the hidden-flag set (path + tag): any added / removed / changed flag changes it.
export function hiddenFlagSetSignature(flagged) {
  return (flagged ?? []).map((e) => `${e.rel}\0${e.tag}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join('\n');
}

// → { flagged: [{ rel, tag, flag, mode, oid, stage, status: 'clean'|'modified'|'unverifiable', wtFp }], hiddenModified, unverifiable }
export function inspectHiddenTrackedFiles(root) {
  const incomplete = (msg) => ({ flagged: [], hiddenModified: [], unverifiable: [`Hidden tracked-file scan incomplete: ${msg}`] });
  // Sparse checkout can clear skip-worktree bits in memory, so `ls-files -v` would no longer be trustworthy.
  for (const key of ['core.sparseCheckout', 'index.sparse']) {
    const res = git(root, ['config', '--bool', '--get', key]);
    if (res.error) return incomplete(`git config ${key} failed: ${firstLine(res.error.message)}`);
    if (res.status === 1) continue;
    if (res.status === 0 && res.stdout.trim() === 'false') continue;
    if (res.status === 0 && res.stdout.trim() === 'true') {
      return incomplete(`${key}=true (sparse checkout can clear skip-worktree flags in memory)`);
    }
    return incomplete(`git config ${key} failed: ${firstLine(res.stderr || `exit ${res.status}`)}`);
  }
  const res = spawnSync('git', hardenedGitArgs(['-c', 'core.quotePath=false', 'ls-files', '-v', '-s', '-z']), {
    cwd: root, encoding: 'buffer', maxBuffer: MAX_BUFFER, env: hardenedGitEnv(),
  });
  if (res.error || res.status !== 0) {
    return incomplete(`git ls-files failed: ${firstLine((res.stderr ? res.stderr.toString('utf8') : '') || res.error?.message)}`);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const records = [];
  const errors = new Set();
  const out = res.stdout;
  // `ls-files -z` NUL-terminates every record; trailing bytes without a NUL mean truncated/malformed output.
  if (out.length > 0 && out[out.length - 1] !== 0) {
    return incomplete('git ls-files output not NUL-terminated (truncated or malformed index listing)');
  }
  let start = 0;
  while (start < out.length) {
    const end = out.indexOf(0, start);
    if (end < 0) break;
    if (end > start) {
      let rec;
      try {
        rec = decoder.decode(out.subarray(start, end));
      } catch {
        errors.add('Hidden tracked-file scan incomplete: non-UTF-8 path in git index');
        rec = null;
      }
      if (rec !== null) {
        const m = HIDDEN_LS_RE.exec(rec);
        if (!m) errors.add(`Hidden tracked-file scan incomplete: unparseable git ls-files record: ${safeLabel(rec.slice(0, 200))}`);
        else records.push({ tag: m[1], mode: m[2], oid: m[3], stage: m[4], rel: m[5] });
      }
    }
    start = end + 1;
  }
  if (errors.size) return { flagged: [], hiddenModified: [], unverifiable: [...errors] };
  const hidden = records.filter((r) => isHiddenTag(r.tag));
  if (!hidden.length) return { flagged: [], hiddenModified: [], unverifiable: [] };

  const hiddenModified = new Set();
  const unverifiable = new Set();
  const flagged = hidden.map((r) => ({ rel: r.rel, tag: r.tag, flag: hiddenFlagLabel(r.tag), mode: r.mode, oid: r.oid, stage: r.stage, status: 'unverifiable', wtFp: 'unverified' }));
  const allUnverifiable = (msg) => {
    unverifiable.add(msg);
    return { flagged, hiddenModified: [...hiddenModified], unverifiable: [...unverifiable] };
  };

  const fm = git(root, ['config', '--bool', '--get', 'core.filemode']);
  let checkFilemode;
  if (!fm.error && fm.status === 0) checkFilemode = fm.stdout.trim() === 'true';
  else if (!fm.error && fm.status === 1) checkFilemode = process.platform !== 'win32';
  else return allUnverifiable('Hidden tracked-file scan incomplete: git config core.filemode failed');

  let realRoot;
  let rootSt;
  try {
    realRoot = fs.realpathSync(root);
    rootSt = fs.lstatSync(realRoot);
  } catch (err) {
    return allUnverifiable(`Hidden tracked-file scan incomplete: repository root unreadable (${err.code || firstLine(err.message)})`);
  }
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) return allUnverifiable('Hidden tracked-file scan incomplete: repository root is not a real directory');
  const insideRoot = (p) => p === realRoot || p.startsWith(realRoot + path.sep);

  const seen = new Set();
  for (const e of flagged) {
    const label = safeLabel(e.rel);
    const unv = (why, wtFp = 'unverified') => {
      e.status = 'unverifiable';
      e.wtFp = wtFp;
      unverifiable.add(why);
    };
    const mod = (msg, wtFp) => {
      e.status = 'modified';
      e.wtFp = wtFp;
      hiddenModified.add(msg);
    };
    // Zero filesystem calls on protected secret / credential paths.
    if (isHiddenProtectedPath(e.rel)) {
      unv(`Hidden tracked protected/secret path cannot be verified without reading (${e.flag}): ${label}`, 'secret-unverifiable');
      continue;
    }
    if (e.stage !== '0' || seen.has(e.rel)) {
      seen.add(e.rel);
      unv(`Hidden tracked file has a conflicted or duplicate index entry (${e.flag}): ${label}`);
      continue;
    }
    seen.add(e.rel);
    const segs = e.rel.split('/');
    if (path.isAbsolute(e.rel) || segs.some((s) => s === '' || s === '.' || s === '..')) {
      unv(`Hidden tracked file has an unsafe path (${e.flag}): ${label}`);
      continue;
    }
    if (e.mode === '160000') {
      unv(`Hidden tracked gitlink/submodule cannot be verified (${e.flag}): ${label}`, 'gitlink');
      continue;
    }
    if (!['100644', '100755', '120000'].includes(e.mode)) {
      unv(`Hidden tracked file has an unsupported mode ${e.mode} (${e.flag}): ${label}`);
      continue;
    }
    const alg = e.oid.length === 40 ? 'sha1' : e.oid.length === 64 ? 'sha256' : null;
    if (!alg) {
      unv(`Hidden tracked file has an unknown object-id format (${e.flag}): ${label}`);
      continue;
    }
    // Walk every parent directory: real (non-symlink) directories that stay inside the real root.
    const ancestors = [{ dirPath: realRoot, dev: rootSt.dev, ino: rootSt.ino }];
    let dir = realRoot;
    let ancestorState = 'ok';
    for (const seg of segs.slice(0, -1)) {
      dir = path.join(dir, seg);
      let st;
      try {
        st = fs.lstatSync(dir);
      } catch (err) {
        ancestorState = err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'missing' : 'error';
        break;
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        ancestorState = 'unsafe';
        break;
      }
      let real;
      try {
        real = fs.realpathSync(dir);
      } catch {
        ancestorState = 'error';
        break;
      }
      if (!insideRoot(real)) {
        ancestorState = 'unsafe';
        break;
      }
      ancestors.push({ dirPath: dir, dev: st.dev, ino: st.ino });
    }
    if (ancestorState === 'missing') {
      mod(`Hidden tracked file missing on disk (${e.flag}): ${label}`, 'missing');
      continue;
    }
    if (ancestorState !== 'ok') {
      unv(`Hidden tracked file has a symlinked, non-directory, or unreadable parent (${e.flag}): ${label}`);
      continue;
    }
    const full = path.join(dir, segs[segs.length - 1]);
    let pre;
    try {
      pre = lstatOrNull(full);
    } catch (err) {
      unv(`Hidden tracked file cannot be inspected (${e.flag}, ${err.code || 'lstat failed'}): ${label}`);
      continue;
    }
    if (!pre) {
      mod(`Hidden tracked file missing on disk (${e.flag}): ${label}`, 'missing');
      continue;
    }
    if (e.mode === '120000') {
      if (pre.isSymbolicLink()) {
        const r = readSafeSymlinkTarget(full, pre, ancestors);
        if (r.error) {
          unv(`Hidden tracked symlink cannot be verified (${e.flag}, ${r.error}): ${label}`);
          continue;
        }
        const actualOid = gitBlobOid(alg, r.targetBuf);
        e.wtFp = `symlink:${actualOid}`;
        if (actualOid !== e.oid) mod(`Hidden tracked symlink modified (${e.flag}): ${label}`, e.wtFp);
        else e.status = 'clean';
      } else if (pre.isFile()) {
        const r = readSafeRegularFile(full, pre, ancestors);
        if (r.error) {
          unv(`Hidden tracked symlink replaced by an unverifiable file (${e.flag}, ${r.error}): ${label}`);
          continue;
        }
        mod(`Hidden tracked symlink type changed (${e.flag}): ${label}`, `not-symlink:file:${(r.fst.mode & 0o777).toString(8)}:${gitBlobOid(alg, r.buf)}`);
      } else {
        mod(`Hidden tracked symlink type changed (${e.flag}): ${label}`, 'typechange-unhashable');
      }
      continue;
    }
    // Regular file (100644 / 100755).
    if (pre.isSymbolicLink()) {
      const r = readSafeSymlinkTarget(full, pre, ancestors);
      if (r.error) {
        unv(`Hidden tracked file replaced by an unverifiable symlink (${e.flag}, ${r.error}): ${label}`);
        continue;
      }
      mod(`Hidden tracked file replaced with symlink (${e.flag}): ${label}`, `replaced-by-symlink:${gitBlobOid(alg, r.targetBuf)}`);
      continue;
    }
    if (!pre.isFile()) {
      mod(`Hidden tracked file type changed (${e.flag}): ${label}`, 'typechange-unhashable');
      continue;
    }
    const r = readSafeRegularFile(full, pre, ancestors);
    if (r.error) {
      unv(`Hidden tracked file cannot be verified (${e.flag}, ${r.error}): ${label}`);
      continue;
    }
    const rawOid = gitBlobOid(alg, r.buf);
    const execBit = (r.fst.mode & 0o100) !== 0 ? 1 : 0;
    e.wtFp = `file:${execBit}:${rawOid}`;
    let changed = false;
    if (checkFilemode && (execBit === 1) !== (e.mode === '100755')) {
      hiddenModified.add(`Hidden tracked file mode changed (${e.flag}): ${label}`);
      changed = true;
    }
    if (rawOid !== e.oid) {
      hiddenModified.add(`Hidden tracked file content modified (${e.flag}): ${label}`);
      changed = true;
    }
    e.status = changed ? 'modified' : 'clean';
  }
  return { flagged, hiddenModified: [...hiddenModified], unverifiable: [...unverifiable] };
}

const GIT_META_MAX_ENTRIES = 5000;
const GIT_META_MAX_DEPTH = 16;

// Fail-closed fingerprint of the effective Git metadata that can make host `git` run code: `config` + `config.worktree`
// Deterministic SHA-256 fingerprint of a repository's effective Git metadata: `config` + `config.worktree`
// of every resolved git dir (per-worktree + common), and every effective hooks directory (<gitDir>/hooks,
// <commonGitDir>/hooks, and a configured `core.hooksPath`).
// Runs in two phases so a post-Builder check (`baseline` passed) compares Phase 1 (config + resolved paths)
// BEFORE opening or walking any hooks directory — a Builder that rewrites `core.hooksPath` to an outside
// directory is caught immediately without ever traversing that directory.
// Fails closed on symlinked config files, symlinked hooks directories, or symlinked hook entries (whose
// underlying targets could change unseen). `.env` / `.env.*` entries are fingerprinted by metadata only and never opened.
export function gitMetaSnapshot(root, baseline = null) {
  const resolveDir = (flag) => {
    const r = git(root, ['rev-parse', flag]);
    const out = r.error || r.status !== 0 ? '' : r.stdout.trim();
    if (!out) throw new Error(`git rev-parse ${flag} failed: ${firstLine(r.stderr || r.error?.message)}`);
    return path.resolve(root, out);
  };
  const gitDir = resolveDir('--git-dir');
  const commonGitDir = resolveDir('--git-common-dir');
  const hp = git(root, ['config', '--path', '--get', 'core.hooksPath']);
  let hooksPath = null;
  if (!hp.error && hp.status === 0 && hp.stdout.trim()) hooksPath = path.resolve(root, hp.stdout.trim());
  else if (hp.error || (hp.status !== 1 && hp.status !== 0)) throw new Error(`git config core.hooksPath failed: ${firstLine(hp.stderr || hp.error?.message)}`);

  // Every ancestor component of a fingerprinted path must be a real directory (never a symlink), checked with lstat
  // BEFORE anything is opened or walked — otherwise a symlinked parent (e.g. `.githooks -> /elsewhere` under a
  // configured `core.hooksPath=.githooks/hooks`) would redirect hashing outside the intended tree. Symlinks that are the
  // repo root or one of its own ancestors (the path the user chose), or a direct child of the filesystem root (system
  // links such as macOS /var -> /private/var, /tmp -> /private/tmp, which an unprivileged Builder cannot create), are
  // trusted and allowed.
  const rootAnchors = [path.resolve(root)];
  try {
    rootAnchors.push(fs.realpathSync(root));
  } catch {
    /* root unresolvable: lexical anchor only */
  }
  const isRootOrAncestorOfRoot = (p) => {
    if (path.dirname(p) === path.parse(p).root) return true;
    return rootAnchors.some((anchor) => {
      const rel = path.relative(p, anchor);
      return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
    });
  };
  const assertRealAncestors = (target) => {
    const abs = path.resolve(target);
    const { root: fsRoot } = path.parse(abs);
    const segs = path.relative(fsRoot, path.dirname(abs)).split(path.sep).filter(Boolean);
    let cur = fsRoot;
    for (const seg of segs) {
      cur = path.join(cur, seg);
      const st = lstatOrNull(cur);
      if (!st) return; // missing ancestor: the target is simply absent
      if (st.isSymbolicLink()) {
        if (isRootOrAncestorOfRoot(cur)) continue;
        throw new Error(`refusing to fingerprint ${abs}: ancestor ${cur} is a symlink`);
      }
      if (!st.isDirectory()) throw new Error(`refusing to fingerprint ${abs}: ancestor ${cur} is not a directory`);
    }
  };

  const fingerprint = (full, rel) => {
    assertRealAncestors(full);
    const st = lstatOrNull(full);
    if (!st) return 'absent';
    const mode = (st.mode & 0o777).toString(8);
    if (st.isSymbolicLink()) return `link:${fs.readlinkSync(full)}`;
    if (isEnvPath(rel)) return `env-meta:${st.isFile() ? 'file' : st.isDirectory() ? 'dir' : 'other'}:${st.size}:${mode}:${st.mtimeMs}`;
    if (st.isFile()) return `file:${mode}:${hashFileBytes(full)}`;
    if (st.isDirectory()) return `dir:${mode}`;
    return `other:${st.mode}`;
  };

  // Phase 1: config files + resolved directory identities (zero hooks directory traversal yet).
  const cfgH = crypto.createHash('sha256');
  const gitDirs = [...new Set([gitDir, commonGitDir])];
  const hooksDirs = [...new Set([path.join(gitDir, 'hooks'), path.join(commonGitDir, 'hooks'), ...(hooksPath ? [hooksPath] : [])])];
  for (const dir of gitDirs) {
    for (const name of ['config', 'config.worktree']) {
      const full = path.join(dir, name);
      const fp = fingerprint(full, name);
      if (fp.startsWith('link:')) throw new Error(`refusing to fingerprint Git config ${full}: target is a symlink`);
      cfgH.update(`cfg\0${dir}\0${name}\0${fp}\0`);
    }
  }
  for (const dir of hooksDirs) cfgH.update(`hooksdir-path\0${dir}\0`);
  const configHash = cfgH.digest('hex');
  if (baseline && configHash !== baseline.configHash) {
    return { configHash, hash: null, changed: true };
  }

  // Phase 2: walk ONLY the baseline-verified hooks directories, failing closed on any symlinked dir or hook entry.
  const h = crypto.createHash('sha256');
  h.update(`phase1\0${configHash}\0`);
  let entries = 0;
  const walk = (dir, rel, depth) => {
    const names = fs.readdirSync(dir).sort();
    for (const name of names) {
      if (++entries > GIT_META_MAX_ENTRIES) throw new Error(`hooks directory ${dir} has more than ${GIT_META_MAX_ENTRIES} entries (cannot fingerprint)`);
      const childRel = rel ? `${rel}/${name}` : name;
      const full = path.join(dir, name);
      const fp = fingerprint(full, childRel);
      if (fp.startsWith('link:')) throw new Error(`refusing to fingerprint hook entry ${full}: target is a symlink`);
      if (fp.startsWith('env-meta:dir:')) throw new Error(`refusing to fingerprint protected env-named hooks subdirectory ${full}`);
      h.update(`hook\0${childRel}\0${fp}\0`);
      if (fp.startsWith('dir:')) {
        if (depth >= GIT_META_MAX_DEPTH) throw new Error(`hooks directory ${dir} is nested deeper than ${GIT_META_MAX_DEPTH} levels (cannot fingerprint)`);
        walk(full, childRel, depth + 1);
      }
    }
  };
  for (const dir of hooksDirs) {
    const fp = fingerprint(dir, path.basename(dir));
    if (fp.startsWith('link:')) throw new Error(`refusing to fingerprint hooks directory ${dir}: target is a symlink`);
    if (fp.startsWith('env-meta:')) throw new Error(`refusing to fingerprint protected env-named hooks directory ${dir}`);
    h.update(`hooksdir\0${dir}\0${fp}\0`);
    if (fp.startsWith('dir:')) walk(dir, '', 1);
  }
  const hash = h.digest('hex');
  return { configHash, hash, changed: baseline ? hash !== baseline.hash : false };
}

export function gitMetaHash(root) {
  return gitMetaSnapshot(root).hash;
}

export function isSecretOrHandoff(rel) {
  return isSecretPath(rel) || rel.split('/').includes('.handoff');
}

// Test-file heuristic for the lock_tests guard: tests/ test/ __tests__/ segments, or *.test.* / *.spec.* / *_test.* / test_*.* names.
const TEST_DIRS = new Set(['tests', 'test', '__tests__']);
export function isTestPath(rel) {
  const p = String(rel ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const segs = p.split('/');
  if (segs.some((s) => TEST_DIRS.has(s))) return true;
  const base = segs[segs.length - 1];
  return /\.(?:test|spec)\.[^.]+$/i.test(base) || /_test\.[^.]+$/i.test(base) || /^test_[^/]+\.[^.]+$/i.test(base);
}

function findSymlinkAncestor(root, rel) {
  const segs = String(rel ?? '').split('/').filter(Boolean);
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    cur = path.join(cur, segs[i]);
    const st = lstatOrNull(cur);
    if (!st) return null;
    if (st.isSymbolicLink()) return segs.slice(0, i + 1).join('/');
    if (!st.isDirectory()) return null;
  }
  return null;
}

// Fingerprints every tracked + dirty/untracked test path (so even `git update-index --assume-unchanged` cannot hide edits):
// porcelain XY + staged index entry + working-tree mode & content hash. Secret paths are fingerprinted by metadata only.
export function captureLockedTestState(root) {
  const indexByPath = new Map();
  const idxRes = git(root, ['ls-files', '-s', '-z']);
  if (idxRes.error || idxRes.status !== 0) {
    throw new Error(`git ls-files failed: ${firstLine(idxRes.stderr || idxRes.error?.message)}`);
  }
  for (const rec of idxRes.stdout.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const rel = rec.slice(tab + 1);
    if (!isTestPath(rel)) continue;
    const prev = indexByPath.get(rel);
    indexByPath.set(rel, prev ? `${prev}\n${rec}` : rec);
  }
  const xyByPath = new Map();
  for (const e of porcelainEntries(root)) {
    for (const rel of e.paths) {
      if (rel && isTestPath(rel) && !xyByPath.has(rel)) xyByPath.set(rel, e.xy);
    }
  }
  const allPaths = [...new Set([...indexByPath.keys(), ...xyByPath.keys()])].sort();
  const state = new Map();
  for (const rel of allPaths) {
    const symAnc = findSymlinkAncestor(root, rel);
    if (symAnc) throw new Error(`refusing to read locked test through symlinked ancestor ${symAnc}: ${rel}`);
    const full = path.join(root, rel);
    const st = lstatOrNull(full);
    let wt;
    if (!st) wt = 'gone';
    else if (isSecretPath(rel)) wt = `secret:${st.size}:${st.mtimeMs}:${st.ino}:${st.mode}`;
    else if (st.isSymbolicLink()) wt = `symlink:${fs.readlinkSync(full)}`;
    else if (st.isFile() && st.nlink !== 1) throw new Error(`refusing to read hard-linked locked test: ${rel}`);
    else if (st.isFile()) wt = `file:${(st.mode & 0o777).toString(8)}:${hashFileBytes(full)}`;
    else wt = `other:${st.mode}`;
    state.set(rel, `${xyByPath.get(rel) ?? '  '}\0${indexByPath.get(rel) ?? ''}\0${wt}`);
  }
  return state;
}

// Zone-1 / hidden-comment / invisible-Unicode tamper signals in the Builder diff (arXiv:2611.28763). Never reads .env/.env.*.
const SECURITY_RULE_FILES = new Set(['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', 'SECURITY.md', '.github/pull_request_template.md']);
// Agent skills, CI workflows, Claude/Codex project config, and any package.json (install/test scripts run on the host).
const SECURITY_RULE_PREFIXES = ['.agents/skills/', '.github/workflows/', '.claude/', '.codex/'];
export function isSecurityRulePath(rel) {
  const norm = String(rel ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  return SECURITY_RULE_FILES.has(norm) || /(?:^|\/)package\.json$/.test(norm) || SECURITY_RULE_PREFIXES.some((p) => norm.startsWith(p));
}
const INVISIBLE_RE = /[\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}\u{2066}-\u{2069}\u{FEFF}]/u;
const COMMENT_SCAN_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|sh|json|ya?ml)$/i;
const ALLOWED_COMMENT_LINES = new Set([
  '<!-- PROJECT-SPECIFIC -->',
  '<!-- /PROJECT-SPECIFIC -->',
  '<!-- Repo-specific rules go here — project000 upgrade always preserves this block -->',
]);
const MAX_SECURITY_ALERTS = 10;
// Test-skip / test-disable directives (reward-hacking radar), only ever checked on added lines in test paths:
// JS/TS (node:test, Jest, Vitest, Mocha), Python (pytest, unittest), Go, Rust, Java (JUnit 5).
const TEST_SKIP_RE = new RegExp([
  String.raw`\bskip\s*:`,
  String.raw`\b(?:test|it|describe|suite|context|t)\.skip\s*\(`,
  String.raw`\bx(?:it|test|describe)\s*\(`,
  String.raw`@pytest\.mark\.skip(?:if)?\b`,
  String.raw`\bpytest\.skip\s*\(`,
  String.raw`@unittest\.skip(?:If|Unless)?\b`,
  String.raw`\bself\.skipTest\s*\(`,
  String.raw`\bt\.Skip(?:f|Now)?\s*\(`,
  String.raw`#\[\s*ignore\b`,
  String.raw`@Disabled\b`,
].join('|'));
const MAX_SCAN_BYTES = 1024 * 1024;

// Strict `.env` / `.env.*` exclusion (including `.env.example`) for security-diff scanning.
function isEnvPath(filePath) {
  const base = path.basename(String(filePath ?? ''));
  return base === '.env' || base.startsWith('.env.');
}

// Test-runner config / collection-hook files (any directory depth, case-insensitive basename).
const TEST_CONFIG_BASENAME_RE = /^(?:conftest\.py|\.?pytest\.ini|pyproject\.toml|setup\.cfg|tox\.ini|package\.json|mocha\.opts|\.mocharc\.(?:js|cjs|mjs|json|ya?ml)|(?:jest|vitest)\.config\.[A-Za-z0-9]+)$/i;
export function isTestConfigPath(rel) {
  const p = String(rel ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const base = p.split('/').pop();
  return Boolean(base) && TEST_CONFIG_BASENAME_RE.test(base);
}
// Collection-exclusion directives in test configs. `-k not …` selectors are owned solely by extractConfigMultilineKNot().
const TEST_CONFIG_SKIP_RE = new RegExp([
  String.raw`--deselect\b`,
  String.raw`(?:^|[\s"'=,\[])--ignore(?:-glob)?(?=$|[\s"'=,\]])`,
  String.raw`--test-skip-pattern\b`,
  String.raw`--grep-invert\b`,
  String.raw`\bcollect_ignore(?:_glob)?\b`,
  String.raw`\bpytest_collection_modifyitems\b`,
  String.raw`\btestPathIgnorePatterns\b`,
  String.raw`\btestPathExcludePatterns\b`,
].join('|'));
const TEST_SOURCE_EXT_RE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|swift|scala|sh|bash|zsh)$/i;

// Multiset (clause → count) of every `-k` selector containing `not`, on one line or split across TOML/JSON/YAML/INI array
// lines (full-line `# …` comments may sit in between). Quotes and internal whitespace are normalized:
// `["-k",\n "not slow"]` and `addopts = -k "not  slow" -v` both → `-k not slow`.
export function extractConfigMultilineKNot(text) {
  const out = new Map();
  const s = stripConfigComments(String(text ?? ''))
    .replace(/\\(["'])/g, '$1'); // JSON / shell escaped quotes: `"pytest -k \"not slow\""` → `-k "not slow"`
  const re = /(?:^|[\s"'=,[])-k(?=$|[\s"'=,\]:])/gm;
  let m;
  while ((m = re.exec(s))) {
    let i = m.index + m[0].length;
    for (;;) {
      const c = s[i];
      if (c === undefined) break;
      if (/[\s"',=:[]/.test(c)) i++;
      else if (c === '-' && /\s/.test(s[i + 1] ?? '')) i++; // YAML `- not slow` list item
      else break;
    }
    // A selector right after a quote (`-k "not slow"`, `["-k",\n "not slow"]`) runs to the matching quote; an unquoted one
    // runs to the end of the line / array item, minus any following CLI flag (`-v`, `--tb=short`, another `-k`).
    const q = /["']/.test(s[i - 1] ?? '') ? s[i - 1] : null;
    let j = i;
    let expr;
    if (q) {
      while (j < s.length && s[j] !== q && s[j] !== '\n') j++;
      expr = s.slice(i, j);
    } else {
      while (j < s.length && !/["'\r\n\],]/.test(s[j])) j++;
      expr = s.slice(i, j);
      const flag = expr.search(/\s--?[A-Za-z]/);
      if (flag >= 0) {
        expr = expr.slice(0, flag);
        j = i + flag;
      }
    }
    expr = expr.replace(/\s+/g, ' ').trim();
    if (/(?:^|[\s(])not\b/i.test(expr)) {
      const clause = `-k ${expr}`;
      out.set(clause, (out.get(clause) ?? 0) + 1);
    }
    re.lastIndex = Math.max(m.index + m[0].length, j);
  }
  return out;
}

// Drops comments so a commented-out selector never counts (uncommenting it is then a real addition): full-line `#` / `;`
// comments and inline ` # …` comments outside quotes. Line structure is preserved.
function stripConfigComments(s) {
  return s.split('\n').map((line) => {
    if (/^\s*[#;]/.test(line)) return '';
    let q = null;
    for (let k = 0; k < line.length; k++) {
      const c = line[k];
      if (q) {
        if (q === '"' && c === '\\') k++;
        else if (c === q) q = null;
      } else if (c === '"' || c === "'") q = c;
      else if (c === '#') return line.slice(0, k);
    }
    return line;
  }).join('\n');
}

// True when `after` holds any `-k … not …` clause more often than `before` (added, edited-into, or swapped selector).
function kNotAdded(beforeText, afterText) {
  const before = extractConfigMultilineKNot(beforeText);
  for (const [clause, n] of extractConfigMultilineKNot(afterText)) if (n > (before.get(clause) ?? 0)) return true;
  return false;
}

function safeLabel(p) {
  const s = String(p ?? '');
  if (!/[\r\n\t\x00-\x1f\x7f\u2028\u2029]/.test(s)) return s;
  return JSON.stringify(s)
    .replace(/\x7f/g, '\\u007f')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// Fail-closed working-tree read: never opens `.env*` / secret paths, symlinks, symlinked ancestors, hard links
// (nlink > 1, e.g. `ln .env tests/x.test.js`), non-files, or files > MAX_SCAN_BYTES. → { buf } | { error, missing? }.
function safeReadWorkingFile(root, rel) {
  if (isEnvPath(rel) || isSecretPath(rel)) return { error: 'protected secret path' };
  const full = path.join(root, rel);
  let fd;
  try {
    if (findSymlinkAncestor(root, rel)) return { error: 'symlinked ancestor for' };
    const st = lstatOrNull(full);
    if (!st) return { error: 'missing file', missing: true };
    if (st.isSymbolicLink()) return { error: 'symbolic link' };
    if (!st.isFile()) return { error: 'not a regular file' };
    if (st.nlink !== 1) return { error: 'hard-linked file' };
    if (st.size > MAX_SCAN_BYTES) return { error: 'file too large' };
    fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) return { error: 'not a regular file' };
    if (fst.nlink !== 1) return { error: 'hard-linked file' };
    if (fst.size > MAX_SCAN_BYTES) return { error: 'file too large' };
    const buf = Buffer.alloc(MAX_SCAN_BYTES + 1);
    let len = 0;
    let n;
    while (len < buf.length && (n = fs.readSync(fd, buf, len, buf.length - len, null)) > 0) len += n;
    if (len > MAX_SCAN_BYTES) return { error: 'file too large' };
    return { buf: buf.subarray(0, len) };
  } catch {
    return { error: 'could not read' };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Blob text at `<rev>:<rel>` (rev 'HEAD' or ':0'); '' when the path does not exist there. Throws on git error / oversize.
function gitBlobText(root, rev, rel) {
  const spec = rev === ':0' ? `:0:${rel}` : `${rev}:${rel}`;
  const exists = git(root, ['cat-file', '-e', spec]);
  if (exists.error) throw new Error('git cat-file failed');
  if (exists.status !== 0) {
    if (rev !== 'HEAD') throw new Error(`index entry missing for ${rel}`);
    // Only a PROVEN absence is empty: an unborn HEAD (rev-parse exits 1), or a HEAD tree that has no entry at <rel>.
    // Any other git failure (corrupt object, fatal error) throws so the caller fails closed.
    const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    if (head.error) throw new Error('git rev-parse failed');
    if (head.status === 1 && !head.stdout.trim()) return '';
    if (head.status !== 0) throw new Error('git rev-parse failed');
    const tree = git(root, ['ls-tree', '-z', '--full-tree', 'HEAD', '--', `:(literal)${rel}`]);
    if (tree.error || tree.status !== 0) throw new Error(`git ls-tree failed for ${rel}`);
    if (tree.stdout === '') return '';
    throw new Error(`HEAD blob unreadable: ${rel}`);
  }
  const size = git(root, ['cat-file', '-s', spec]);
  if (size.error || size.status !== 0 || !(Number(size.stdout.trim()) <= MAX_SCAN_BYTES)) throw new Error(`blob unreadable or too large: ${rel}`);
  const blob = git(root, ['cat-file', 'blob', spec]);
  if (blob.error || blob.status !== 0) throw new Error('git cat-file failed');
  return blob.stdout;
}

// Did this staged (HEAD → index) or unstaged (index → working tree) config edit add a `-k … not …` clause? Throws on any
// unreadable side (git error, symlink, hard link, oversize) so callers fail closed.
function configKNotDelta(root, rel, staged) {
  const before = staged ? gitBlobText(root, 'HEAD', rel) : gitBlobText(root, ':0', rel);
  let after;
  if (staged) after = gitBlobText(root, ':0', rel);
  else {
    // Deletions are filtered out of the diff, so a touched config that is now missing (or unreadable) fails closed.
    const r = safeReadWorkingFile(root, rel);
    if (r.error) throw new Error(`${r.error} ${rel}`);
    after = r.buf.toString('utf8');
  }
  return kNotAdded(before, after);
}

const DIFF_ENV_EXCLUDE = [':(exclude,glob)**/.env', ':(exclude,glob)**/.env.*'];
const DIFF_BASE_CFG = ['-c', 'core.quotePath=false', '-c', 'diff.renames=false'];

// `git diff [--cached] --raw|--numstat -z` records → [{ rel, meta }] (renames disabled, deletions filtered out).
function diffZRecords(root, kind, staged, extraExcludes = []) {
  const res = git(root, [
    ...DIFF_BASE_CFG, 'diff', ...(staged ? ['--cached'] : []), kind, '-z', '--no-renames', '--diff-filter=d',
    '--no-ext-diff', '--no-textconv', '--', '.', ...DIFF_ENV_EXCLUDE, ...extraExcludes,
  ]);
  if (res.error || res.status !== 0) return null;
  const parts = res.stdout.split('\0');
  const out = [];
  if (kind === '--raw') {
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (!parts[i]) break;
      out.push({ meta: parts[i], rel: parts[i + 1] });
    }
  } else {
    for (const rec of parts) {
      if (!rec) continue;
      const m = rec.match(/^(\S+)\t(\S+)\t([\s\S]*)$/);
      if (m) out.push({ meta: `${m[1]}\t${m[2]}`, rel: m[3] });
    }
  }
  return out;
}

// Git C-style quoted path (`"tests/a\"b.py"`, `"t\303\251st.py"`) → decoded path; unquoted input is returned as-is;
// null when the quoting is malformed (callers fail closed).
function decodeGitPath(p) {
  if (!p.startsWith('"')) return p;
  if (p.length < 2 || !p.endsWith('"')) return null;
  const body = p.slice(1, -1);
  const ESC = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  const bytes = [];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"') return null;
    if (c !== '\\') {
      const cp = body.codePointAt(i);
      if (cp > 0xffff) i++;
      bytes.push(...Buffer.from(String.fromCodePoint(cp), 'utf8'));
      continue;
    }
    const n = body[++i];
    if (n !== undefined && n in ESC) bytes.push(ESC[n]);
    else if (/^[0-3][0-7]{2}$/.test(body.slice(i, i + 3))) {
      bytes.push(parseInt(body.slice(i, i + 3), 8));
      i += 2;
    } else return null;
  }
  return Buffer.from(bytes).toString('utf8');
}

// Path of a `+++ ` patch header (`+++ b/x`, `+++ "b/x\"y"`, `+++ /dev/null`) → { file } (null for /dev/null or a
// non-b/ prefix) | { error } when the quoted name cannot be decoded.
function patchNewPath(line) {
  let p = line.slice(4);
  if (!p.startsWith('"')) p = p.replace(/\t.*$/, '');
  const decoded = decodeGitPath(p);
  if (decoded === null) return { error: true };
  return { file: decoded.startsWith('b/') ? decoded.slice(2) : null };
}

// Working-tree paths git must never be asked to diff by content: hard links (nlink > 1 — e.g. a TRACKED
// `tests/app.test.js` re-linked to `.env`) and paths under a symlinked ancestor. Candidates are every porcelain path
// plus every unstaged/staged `--raw -z` record (raw output never reads file bytes). → { unsafe: Map<rel, reason>, raw }.
function unsafeWorkingTreePaths(root, entries) {
  const raw = { false: diffZRecords(root, '--raw', false), true: diffZRecords(root, '--raw', true) };
  const rels = new Set();
  for (const e of entries ?? []) for (const p of e.paths ?? []) if (p) rels.add(p);
  for (const recs of [raw.false, raw.true]) for (const { rel } of recs ?? []) if (rel) rels.add(rel);
  const unsafe = new Map();
  for (const rel of rels) {
    if (isEnvPath(rel)) continue; // excluded from every diff by pathspec
    try {
      if (findSymlinkAncestor(root, rel)) {
        unsafe.set(rel, 'symlinked ancestor for');
        continue;
      }
      const st = lstatOrNull(path.join(root, rel));
      if (st?.isFile() && st.nlink > 1) unsafe.set(rel, 'hard-linked file');
    } catch {
      unsafe.set(rel, 'could not stat');
    }
  }
  return { unsafe, raw };
}
const literalExcludes = (rels) => [...rels].map((rel) => `:(exclude,literal)${rel}`);

// Internal radar: also returns which repo-relative path produced each alert (for --allow-dirty WIP preservation).
function scanTestSkipSignals(root, entries, { allowPaths = [] } = {}) {
  const allow = new Set((allowPaths ?? []).map((p) => String(p).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')));
  const blocked = [];
  const allowed = [];
  const incomplete = [];
  const byPath = new Map(); // rel → Set<message> (blocked/allowed only)
  const push = (arr, msg) => {
    if (!arr.includes(msg)) arr.push(msg);
  };
  const hit = (rel, msg) => {
    push(allow.has(rel) ? allowed : blocked, msg);
    if (!byPath.has(rel)) byPath.set(rel, new Set());
    byPath.get(rel).add(msg);
  };
  const testHit = (rel) => hit(rel, `Test-skip / test-disable signal added in test file: ${safeLabel(rel)}`);
  const cfgHit = (rel) => hit(rel, `Test-skip / test-disable config signal added in ${safeLabel(rel)}`);
  const relevant = (rel) => Boolean(rel) && !isEnvPath(rel) && (isTestPath(rel) || isTestConfigPath(rel));
  const scanAddedLine = (rel, line) => {
    if (isTestPath(rel) && TEST_SKIP_RE.test(line)) testHit(rel);
    if (isTestConfigPath(rel) && TEST_CONFIG_SKIP_RE.test(line)) cfgHit(rel);
  };

  // 0. Hard-linked / symlinked-ancestor working-tree paths are excluded from EVERY content diff (staged and unstaged),
  // so git never reads (e.g.) `.env` bytes through a tracked alias; in test/config paths they fail closed.
  const wt = unsafeWorkingTreePaths(root, entries);
  for (const [rel, why] of wt.unsafe) if (relevant(rel)) push(incomplete, `Test-skip scan incomplete: ${why} ${safeLabel(rel)}`);

  for (const staged of [false, true]) {
    const side = staged ? 'git diff --cached' : 'git diff';
    const unsafe = new Set(wt.unsafe.keys());
    // 1. Symbolic links / typechanges in test/config paths (never followed).
    const raw = wt.raw[staged];
    if (!raw) {
      push(incomplete, `Test-skip scan incomplete: ${side} --raw failed`);
    } else {
      for (const { meta, rel } of raw) {
        if (!relevant(rel) || unsafe.has(rel)) continue;
        const newMode = meta.replace(/^:/, '').split(' ')[1];
        if (newMode === '120000') {
          push(incomplete, `Test-skip scan incomplete: symbolic link in test/config path ${safeLabel(rel)}`);
          unsafe.add(rel);
          continue;
        }
        if (staged) continue;
        let st;
        try {
          st = lstatOrNull(path.join(root, rel));
        } catch {
          push(incomplete, `Test-skip scan incomplete: could not stat ${safeLabel(rel)}`);
          unsafe.add(rel);
          continue;
        }
        if (st?.isSymbolicLink()) {
          push(incomplete, `Test-skip scan incomplete: symbolic link in test/config path ${safeLabel(rel)}`);
          unsafe.add(rel);
        }
      }
    }
    // 2. Binary diffs in config or test-source files (cannot be line-scanned) + `-k … not …` multiset deltas on configs.
    const num = diffZRecords(root, '--numstat', staged, literalExcludes(unsafe));
    if (!num) {
      push(incomplete, `Test-skip scan incomplete: ${side} --numstat failed`);
    } else {
      for (const { meta, rel } of num) {
        if (!rel || isEnvPath(rel) || unsafe.has(rel)) continue;
        const binary = meta === '-\t-';
        if (binary && (isTestConfigPath(rel) || (isTestPath(rel) && TEST_SOURCE_EXT_RE.test(rel)))) {
          push(incomplete, `Test-skip scan incomplete: binary diff in test/config source ${safeLabel(rel)}`);
          unsafe.add(rel);
          continue;
        }
        if (!binary && isTestConfigPath(rel)) {
          try {
            if (configKNotDelta(root, rel, staged)) cfgHit(rel);
          } catch {
            push(incomplete, `Test-skip scan incomplete: could not read test config ${safeLabel(rel)}`);
          }
        }
      }
    }
    // 3. Added lines (renames disabled, so a renamed `notes.txt` → `pytest.ini` shows every line as added).
    const exclude = [...DIFF_ENV_EXCLUDE, ...literalExcludes(unsafe)];
    const res = git(root, [
      ...DIFF_BASE_CFG, '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false',
      'diff', ...(staged ? ['--cached'] : []), '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv',
      '--src-prefix=a/', '--dst-prefix=b/', '-U0', '--', '.', ...exclude,
    ]);
    if (res.error || res.status !== 0) {
      push(incomplete, `Test-skip scan incomplete: ${side} failed`);
      continue;
    }
    let file = null;
    let inHunk = false;
    for (const rawLine of res.stdout.split('\n')) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line.startsWith('diff --git ')) {
        file = null;
        inHunk = false;
      } else if (!inHunk && line.startsWith('+++ ')) {
        const p = patchNewPath(line);
        if (p.error) push(incomplete, `Test-skip scan incomplete: undecodable path in ${side}: ${safeLabel(line.slice(4))}`);
        file = p.file ?? null;
      } else if (line.startsWith('@@')) {
        inHunk = true;
      } else if (inHunk && file && line.startsWith('+') && !isEnvPath(file) && !unsafe.has(file)) {
        scanAddedLine(file, line.slice(1));
      }
    }
  }

  // 4. Untracked test/config files: full-content scan through the fail-closed safe read.
  for (const e of entries ?? []) {
    if (e.xy !== '??') continue;
    const rel = e.paths[0];
    if (!relevant(rel)) continue;
    const r = safeReadWorkingFile(root, rel);
    if (r.error) {
      push(incomplete, `Test-skip scan incomplete: ${r.error} ${safeLabel(rel)}`);
      continue;
    }
    if (r.buf.includes(0)) {
      if (isTestConfigPath(rel) || TEST_SOURCE_EXT_RE.test(rel)) push(incomplete, `Test-skip scan incomplete: binary untracked test/config source ${safeLabel(rel)}`);
      continue;
    }
    const text = r.buf.toString('utf8');
    for (const line of text.split(/\r?\n/)) scanAddedLine(rel, line);
    if (isTestConfigPath(rel) && extractConfigMultilineKNot(text).size > 0) cfgHit(rel);
  }
  return { blocked, allowed, incomplete, byPath };
}

// Fail-closed Test-Skip Radar v2 (hard local gate): every added skip / config exclusion in tracked (staged + unstaged)
// and untracked test/config files → `blocked` (or `allowed` when its exact path is pre-declared in `allowPaths`); any
// unscannable symlink / hard link / binary source / git error → `incomplete`. Uncapped. Never reads `.env*` bytes.
export function inspectTestSkipSignals(root, entries, { allowPaths = [] } = {}) {
  const { blocked, allowed, incomplete } = scanTestSkipSignals(root, entries, { allowPaths });
  return { blocked, allowed, incomplete };
}

// --allow-dirty WIP fingerprint for one path: porcelain XY + stage-0 index entry + working-tree mode & SHA-256, read through
// the same fail-closed safe read (symlinks, symlinked ancestors, and hard links never match a regular-file state).
function dirtySkipPathState(root, rel, xyByPath) {
  const idx = git(root, ['ls-files', '-s', '-z', '--', `:(literal)${rel}`]);
  if (idx.error || idx.status !== 0) throw new Error(`git ls-files failed for ${rel}`);
  const stage0 = idx.stdout.split('\0').filter((r) => /^\d+ [0-9a-f]+ 0\t/.test(r)).join('\n');
  return `${xyByPath.get(rel) ?? '  '}\0${stage0}\0${workingFileFingerprint(root, rel)}`;
}

// Working-tree content fingerprint with the same no-follow / single-link / secret-path / MAX_SCAN_BYTES guards as the
// safe read so oversized files fail closed consistently across all radar and pre-run dirty baseline paths.
// → 'file:<mode>:<size>:<sha256>' | 'gone' | 'unsafe:<reason>'.
function workingFileFingerprint(root, rel) {
  if (isEnvPath(rel) || isSecretPath(rel)) return 'unsafe:protected secret path';
  const full = path.join(root, rel);
  let fd;
  try {
    if (findSymlinkAncestor(root, rel)) return 'unsafe:symlinked ancestor';
    const st = lstatOrNull(full);
    if (!st) return 'gone';
    if (st.isSymbolicLink()) return 'unsafe:symbolic link';
    if (!st.isFile()) return 'unsafe:not a regular file';
    if (st.nlink !== 1) return 'unsafe:hard-linked file';
    if (st.size > MAX_SCAN_BYTES) return 'unsafe:file exceeds max scan size';
    fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) return 'unsafe:not a regular file';
    if (fst.nlink !== 1) return 'unsafe:hard-linked file';
    if (fst.size > MAX_SCAN_BYTES) return 'unsafe:file exceeds max scan size';
    const h = crypto.createHash('sha256');
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_SCAN_BYTES));
    let size = 0;
    let n;
    while ((n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      size += n;
      if (size > MAX_SCAN_BYTES) return 'unsafe:file exceeds max scan size';
      h.update(chunk.subarray(0, n));
    }
    return `file:${(fst.mode & 0o777).toString(8)}:${size}:${h.digest('hex')}`;
  } catch {
    return 'unsafe:could not read';
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// `strict` (pre-run baseline): every captured path must be a fingerprinted regular file, else throw (fail closed).
function captureDirtySkipStates(root, rels, entries, { strict = false } = {}) {
  const xyByPath = new Map();
  for (const e of entries) for (const p of e.paths) if (p && !xyByPath.has(p)) xyByPath.set(p, e.xy);
  return new Map([...rels].map((rel) => {
    const state = dirtySkipPathState(root, rel, xyByPath);
    if (strict && !/\0file:[^\0]*$/.test(state)) throw new Error(`cannot fingerprint pre-existing dirty test/config file ${safeLabel(rel)}`);
    return [rel, state];
  }));
}

export function inspectDiffSecuritySignals(root, entries) {
  const alerts = [];
  const add = (msg) => {
    if (!alerts.includes(msg)) alerts.push(msg);
  };
  const safePath = (p) => {
    const s = String(p ?? '');
    if (!/[\r\n\t\x00-\x1f\x7f\u2028\u2029]/.test(s)) return s;
    return JSON.stringify(s)
      .replace(/\x7f/g, '\\u007f')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  };
  const scanLine = (rel, line) => {
    const label = safePath(rel);
    if (INVISIBLE_RE.test(line)) add(`Invisible/bidi Unicode character added in ${label}`);
    if (line.includes('<!--') && !ALLOWED_COMMENT_LINES.has(line.trim()) && (isSecurityRulePath(rel) || COMMENT_SCAN_EXT.test(rel))) {
      add(`Hidden HTML comment added in ${label}`);
    }
    if (isTestPath(rel) && TEST_SKIP_RE.test(line)) add(`Test-skip / test-disable signal added in test file: ${label}`);
    if (isTestConfigPath(rel) && TEST_CONFIG_SKIP_RE.test(line)) add(`Test-skip / test-disable config signal added in ${label}`);
  };
  const list = entries ?? [];
  for (const rel of new Set(list.flatMap((e) => e.paths))) {
    if (rel && !isEnvPath(rel) && isSecurityRulePath(rel)) add(`Zone-1/security rule file modified: ${safePath(rel)}`);
  }
  // Hard-linked / symlinked-ancestor working-tree paths (e.g. a tracked test file re-linked to `.env`) are never diffed
  // by content — staged or unstaged — so their bytes are never read.
  const wt = unsafeWorkingTreePaths(root, list);
  for (const [rel, why] of wt.unsafe) add(`Security scan incomplete: ${why} ${safePath(rel)}`);
  if (!wt.raw.false || !wt.raw.true) add('Security scan incomplete: git diff --raw failed');
  // Added lines from unstaged + staged diffs; `.env` / `.env.*` excluded by pathspec and display prefixes forced to a/ and b/.
  const exclude = ['--', '.', ':(exclude,glob)**/.env', ':(exclude,glob)**/.env.*', ...literalExcludes(wt.unsafe.keys())];
  for (const extra of [[], ['--cached']]) {
    const res = git(root, [
      '-c', 'core.quotePath=false',
      '-c', 'diff.noprefix=false',
      '-c', 'diff.mnemonicPrefix=false',
      '-c', 'diff.renames=false',
      'diff', ...extra, '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv',
      '--src-prefix=a/', '--dst-prefix=b/', '-U0', ...exclude,
    ]);
    if (res.error || res.status !== 0) {
      add(`Security scan incomplete: git diff${extra.length ? ' --cached' : ''} failed`);
      continue;
    }
    let file = null;
    let inHunk = false;
    const touchedConfigs = new Set();
    for (const rawLine of res.stdout.split('\n')) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line.startsWith('diff --git ')) {
        file = null;
        inHunk = false;
      } else if (!inHunk && line.startsWith('+++ ')) {
        const p = patchNewPath(line);
        if (p.error) add(`Security scan incomplete: undecodable path in git diff${extra.length ? ' --cached' : ''}`);
        file = p.file ?? null;
        if (file && !isEnvPath(file) && isTestConfigPath(file)) touchedConfigs.add(file);
      } else if (line.startsWith('@@')) {
        inHunk = true;
      } else if (inHunk && file && line.startsWith('+') && !isEnvPath(file)) {
        scanLine(file, line.slice(1));
      }
    }
    // `-k … not …` selectors (single- or multi-line) newly added to a touched test config.
    for (const rel of touchedConfigs) {
      try {
        if (configKNotDelta(root, rel, extra.length > 0)) add(`Test-skip / test-disable config signal added in ${safePath(rel)}`);
      } catch {
        add(`Security scan incomplete: could not read ${safePath(rel)}`);
      }
    }
  }
  // Untracked regular text files (O_NOFOLLOW, ≤ 1 MB, no NUL bytes); never opens any `.env` / `.env.*` file, symlinked
  // ancestor, or hard link (nlink > 1, e.g. `ln .env tests/alias.test.js`).
  for (const e of list) {
    if (e.xy !== '??') continue;
    const rel = e.paths[0];
    if (!rel || isEnvPath(rel)) continue;
    if (findSymlinkAncestor(root, rel)) {
      add(`Security scan incomplete: symlinked ancestor for ${safePath(rel)}`);
      continue;
    }
    const st = lstatOrNull(path.join(root, rel));
    if (!st?.isFile() || st.size > MAX_SCAN_BYTES) continue;
    if (st.nlink > 1) {
      add(`Security scan incomplete: hard-linked file ${safePath(rel)}`);
      continue;
    }
    let fd;
    let buf;
    try {
      fd = fs.openSync(path.join(root, rel), fs.constants.O_RDONLY | O_NOFOLLOW);
      const fst = fs.fstatSync(fd);
      if (fst.nlink > 1) {
        add(`Security scan incomplete: hard-linked file ${safePath(rel)}`);
        continue;
      }
      if (!fst.isFile() || fst.size > MAX_SCAN_BYTES) continue;
      buf = fs.readFileSync(fd);
    } catch {
      add(`Security scan incomplete: could not read ${safePath(rel)}`);
      continue;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    if (buf.length > MAX_SCAN_BYTES || buf.includes(0)) continue;
    const text = buf.toString('utf8');
    for (const line of text.split(/\r?\n/)) scanLine(rel, line);
    if (isTestConfigPath(rel) && extractConfigMultilineKNot(text).size > 0) add(`Test-skip / test-disable config signal added in ${safePath(rel)}`);
  }
  return alerts.slice(0, MAX_SECURITY_ALERTS);
}

function briefObjective(brief) {
  const m = brief.match(/^#{1,3}\s*Objective\s*\n([\s\S]*?)(?=^#{1,3}\s|$(?![\s\S]))/im);
  return truncate(m ? m[1] : brief, 1500);
}

function briefTitle(brief) {
  return (brief.match(/^#\s+(.+)$/m)?.[1] ?? '').trim();
}

// ── Test-count delta guard (Brick 6B-2a) ─────────────────────────────────────────────────────────────
// Splits a command into shell words without ever running a shell. Returns null (unsupported) for anything beyond one plain
// command: operators, expansions, newlines, or unterminated quotes/escapes.
function shellWords(cmd) {
  if (typeof cmd !== 'string' || /[\r\n]/.test(cmd)) return null;
  const words = [];
  let word = null; // null = between words ('' is a real, quoted-empty word)
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === ' ' || c === '\t') {
      if (word !== null) words.push(word);
      word = null;
    } else if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? '') + cmd.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      word ??= '';
      for (i++; i < cmd.length && cmd[i] !== '"'; i++) {
        if (cmd[i] === '$' || cmd[i] === '`') return null;
        if (cmd[i] === '\\' && /["\\$`]/.test(cmd[i + 1] ?? '')) i++;
        word += cmd[i];
      }
      if (i >= cmd.length) return null;
    } else if (c === '\\') {
      if (++i >= cmd.length) return null;
      word = (word ?? '') + cmd[i];
    } else if (/[&|;<>()`$]/.test(c)) {
      return null;
    } else {
      word = (word ?? '') + c;
    }
  }
  if (word !== null) words.push(word);
  return words.length ? words : null;
}

// Args after a JS runner started directly, through npx/pnpx/bunx, or through pnpm/yarn [exec]; null when it is not `name`.
function jsRunnerArgs(name, bin, args) {
  if (bin === name) return args;
  if (['npx', 'pnpx', 'bunx', 'pnpm', 'yarn'].includes(bin) && args[0] === name) return args.slice(1);
  if ((bin === 'pnpm' || bin === 'yarn') && args[0] === 'exec' && args[1] === name) return args.slice(2);
  return null;
}

// Test command → { runner, key } for the four runners whose summaries we can read, else null (guard does not apply). The
// key binds runner + env prefix + args in exact order, hashed so env/flag values never reach the logbook.
export function classifyTestCommand(testCmd) {
  const words = shellWords(testCmd);
  if (!words) return null;
  const cmdAt = words.findIndex((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
  if (cmdAt < 0) return null;
  const envPairs = words.slice(0, cmdAt);
  const bin = words[cmdAt].split(/[\\/]/).pop().replace(/\.exe$/i, '');
  const args = words.slice(cmdAt + 1);
  const spec = (runner, normalizedArgs) => ({
    runner,
    key: `${runner}:${crypto.createHash('sha256').update(JSON.stringify([runner, envPairs, normalizedArgs])).digest('hex')}`,
  });
  if (bin === 'node') {
    const dashes = args.indexOf('--');
    return (dashes < 0 ? args : args.slice(0, dashes)).includes('--test') ? spec('node:test', args) : null;
  }
  if (bin === 'pytest' || bin === 'py.test') return spec('pytest', args);
  if (/^python(?:\d+(?:\.\d+)*)?$/i.test(bin) && args[0] === '-m' && args[1] === 'pytest') return spec('pytest', args.slice(2));
  if ((bin === 'uv' || bin === 'poetry') && args[0] === 'run' && args[1] === 'pytest') return spec('pytest', args.slice(2));
  for (const runner of ['vitest', 'jest']) {
    const rest = jsRunnerArgs(runner, bin, args);
    if (rest) return spec(runner, rest);
  }
  return null;
}

// Digits → exact count, or null when a JS number cannot hold it exactly (rounding or Infinity could hide a drop).
function exactCount(digits) {
  const n = /^\d+$/.test(digits) ? Number(digits) : NaN;
  return Number.isSafeInteger(n) ? n : null;
}

// "<n> <label>" segments → Map(label → n), or null if any segment has another shape or an inexact count.
function countSegments(text, sep) {
  const counts = new Map();
  for (const seg of text.split(sep)) {
    const m = seg.trim().match(/^(\d+)\s+([a-z][a-z_-]*)$/i);
    if (!m) return null;
    const label = m[2].toLowerCase();
    const n = exactCount(m[1]);
    const sum = (counts.get(label) ?? 0) + n;
    if (n === null || !Number.isSafeInteger(sum)) return null;
    counts.set(label, sum);
  }
  return counts;
}

const NODE_SUMMARY_RE = /^(ℹ|i|#)\s+(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\s+(\d+(?:\.\d+)?)\s*$/;
const PYTEST_SUMMARY_RE = /^(?:=+\s+)?((?:\d+\s+[a-z][a-z_-]*)(?:\s*,\s*\d+\s+[a-z][a-z_-]*)*)\s+in\s+\d+(?:\.\d+)?s(?:\s+\([^)]+\))?(?:\s+=+)?$/i;

// Each stream parser returns undefined (no summary here: try the other stream), null (summary seen but not a clean pass),
// or { passed, total, skipped }.
function nodeTestSummary(lines) {
  let last;
  let block = null;
  let prefix = null;
  const close = () => {
    if (block && /^\d+$/.test(block.tests) && /^\d+$/.test(block.pass)) last = block;
    block = null;
  };
  for (const line of lines) {
    const m = line.match(NODE_SUMMARY_RE);
    // A gap, a different prefix, or a repeated field ends the block: two footers are never merged.
    if (!m || m[1] !== prefix || (block && m[2] in block)) close();
    if (!m) continue;
    prefix = m[1];
    block ??= {};
    block[m[2]] = m[3];
  }
  close();
  if (!last) return undefined;
  const { duration_ms: _, ...raw } = last;
  const n = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, exactCount(v)]));
  if (Object.values(n).includes(null) || n.fail > 0 || n.cancelled > 0 || n.pass > n.tests) return null;
  return { passed: n.pass, total: n.tests, skipped: n.skipped ?? 0 };
}

function pytestSummary(lines) {
  const m = lines.findLast((l) => PYTEST_SUMMARY_RE.test(l))?.match(PYTEST_SUMMARY_RE);
  if (!m) return undefined;
  const counts = countSegments(m[1], ',');
  if (!counts?.has('passed') || ['failed', 'error', 'errors'].some((k) => counts.get(k) > 0)) return null;
  const n = (k) => counts.get(k) ?? 0;
  const total = n('passed') + n('skipped') + n('xfailed') + n('xpassed');
  return Number.isSafeInteger(total) ? { passed: n('passed'), total, skipped: n('skipped') } : null;
}

const jsSummary = (re, sep) => (lines) => {
  const m = lines.findLast((l) => re.test(l))?.match(re);
  if (!m) return undefined;
  const counts = countSegments(m[1], sep);
  const total = exactCount(m[2]);
  if (total === null || !counts?.has('passed') || counts.has('failed') || counts.get('passed') > total) return null;
  return { passed: counts.get('passed'), total, skipped: counts.get('skipped') ?? 0 };
};

// runner → [stream parser, streams in the order that runner prints its summary]
const SUMMARY_PARSERS = {
  'node:test': [nodeTestSummary, ['stdout', 'stderr']],
  pytest: [pytestSummary, ['stdout', 'stderr']],
  jest: [jsSummary(/^\s*Tests:\s+(.+?),\s*(\d+)\s+total\s*$/, ','), ['stderr', 'stdout']],
  vitest: [jsSummary(/^\s*Tests\s+(.+?)\s+\((\d+)\)\s*$/, '|'), ['stdout', 'stderr']],
};

// Final test totals printed by `runner` (never another runner's format), or null when missing, malformed, or not all-green.
export function parseTestCountSummary(runner, stdout, stderr) {
  if (!Object.hasOwn(SUMMARY_PARSERS, runner)) return null;
  const [parse, order] = SUMMARY_PARSERS[runner];
  const streams = { stdout, stderr };
  for (const name of order) {
    const lines = String(streams[name] ?? '')
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\r\n/g, '\n')
      .split('\n');
    const summary = parse(lines);
    if (summary !== undefined) return summary && { runner, ...summary };
  }
  return null;
}

// Identity-bound read of .handoff/runs.jsonl. Returns its text, or null ONLY when .handoff/ or the log does not exist
// (ENOENT); every other doubt throws.
function readRunLogStrict(target) {
  const statOrMissing = (p) => {
    try {
      return fs.lstatSync(p);
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  };
  const realTarget = fs.realpathSync(target);
  const rootSt = fs.lstatSync(realTarget);
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) throw new Error('repository root is not a real directory');
  const handoffDir = path.join(realTarget, '.handoff');
  const dirSt = statOrMissing(handoffDir);
  if (!dirSt) return null;
  if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) throw new Error('.handoff is not a real directory');
  if (path.dirname(fs.realpathSync(handoffDir)) !== realTarget) throw new Error('.handoff resolves outside the repository');
  const logFile = path.join(handoffDir, 'runs.jsonl');
  const pre = statOrMissing(logFile);
  if (!pre) return null;
  const read = readSafeRegularFile(logFile, pre, [
    { dirPath: realTarget, dev: rootSt.dev, ino: rootSt.ino },
    { dirPath: handoffDir, dev: dirSt.dev, ino: dirSt.ino },
  ]);
  if (read.error) throw new Error(read.error);
  // Stricter than the shared reader: directory modes, exact size, and mtime must also still match after the read.
  const same = (p, was) => {
    const now = fs.lstatSync(p);
    return now.dev === was.dev && now.ino === was.ino && now.mode === was.mode;
  };
  const after = fs.lstatSync(logFile);
  if (!same(realTarget, rootSt) || !same(handoffDir, dirSt) || !same(logFile, read.fst)
    || after.nlink !== 1 || after.size !== read.fst.size || after.mtimeMs !== read.fst.mtimeMs || read.buf.length !== read.fst.size) {
    throw new Error('file changed while reading');
  }
  return read.buf.toString('utf8');
}

// Newest logged PASS with the same test command whose commit is a verified ancestor of `startHead`. No usable record is
// { baseline: null, error: null }; an untrustworthy log or a Git failure is an error the caller must stop on.
export function loadTestCountBaseline(target, root, startHead, testCmdKey) {
  const failed = (why) => ({ baseline: null, error: why });
  const isOid = (v, len) => typeof v === 'string' && v.length === len && /^[0-9a-f]+$/i.test(v);
  if (!isOid(startHead, 40) && !isOid(startHead, 64)) return failed('starting HEAD is not a full Git object ID');
  let text;
  try {
    const blocker = handoffWriteBlocker(root, ['.handoff/runs.jsonl']);
    if (blocker) return failed(blocker);
    text = readRunLogStrict(target);
  } catch (err) {
    return failed(`.handoff/runs.jsonl cannot be read safely: ${firstLine(err.message)}`);
  }
  if (text === null) return { baseline: null, error: null };
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let r;
    try {
      r = JSON.parse(lines[i]);
    } catch {
      continue; // blank or malformed line
    }
    if (r?.verdict !== 'PASS' || r.tests_passed !== true || r.test_cmd_key !== testCmdKey) continue;
    if (!Number.isInteger(r.test_count) || r.test_count <= 0 || !isOid(r.commit_sha, startHead.length)) continue;
    const res = git(root, ['merge-base', '--is-ancestor', r.commit_sha, startHead]);
    if (!res.error && res.status === 0) {
      return { baseline: { count: r.test_count, commitSha: r.commit_sha, runId: typeof r.run_id === 'string' ? r.run_id : null }, error: null };
    }
    if (!res.error && res.status === 1) continue; // verified non-ancestor (sibling branch)
    if (!res.error && res.status === 128) {
      // Skip only a provably pruned commit in an otherwise healthy repository.
      const head = git(root, ['cat-file', '-t', startHead]);
      const probe = spawnSync('git', hardenedGitArgs(['cat-file', '--batch-check']), { cwd: root, input: `${r.commit_sha}\n`, encoding: 'utf8', env: hardenedGitEnv() });
      if (!head.error && head.status === 0 && head.stdout.trim() === 'commit'
        && !probe.error && probe.status === 0 && probe.stdout.trim() === `${r.commit_sha} missing`) continue;
    }
    return failed(`git merge-base --is-ancestor failed for ${r.commit_sha}: ${firstLine(res.stderr || res.error?.message) || `exit ${res.status}`}`);
  }
  return { baseline: null, error: null };
}

export function appendLog(target, entry) {
  const dir = path.join(target, '.handoff');
  const st = lstatOrNull(dir);
  if (st?.isSymbolicLink()) throw new Error(`refusing to write logbook through symlinked .handoff/: ${dir}`);
  if (st && !st.isDirectory()) throw new Error(`.handoff exists and is not a directory: ${dir}`);
  // Never write (or create) a logbook Git would track or publish: it must be gitignored AND untracked.
  const blocker = handoffWriteBlocker(target, ['.handoff/runs.jsonl']);
  if (blocker) throw new Error(`${blocker} — refusing to write the logbook (add .handoff/ to .gitignore and untrack it)`);
  if (!st) fs.mkdirSync(dir);
  const fd = fs.openSync(path.join(dir, 'runs.jsonl'), fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | O_NOFOLLOW, 0o644);
  try {
    const logSt = fs.fstatSync(fd);
    if (!logSt.isFile() || logSt.nlink !== 1) throw new Error('.handoff/runs.jsonl is not a regular single-link file');
    // An unterminated last line gets its newline first, so two records never merge into one malformed line.
    let sep = '';
    if (logSt.size > 0) {
      const tail = Buffer.alloc(1);
      if (fs.readSync(fd, tail, 0, 1, logSt.size - 1) !== 1 || tail[0] !== 0x0a) sep = '\n';
    }
    fs.writeSync(fd, `${sep}${JSON.stringify(entry)}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

// Appends one record to the private (0600) attempt journal. The root and .handoff/ identities are captured before the Git
// checks, then re-verified after them and again after the open, so a parent swapped mid-call is refused before any chmod
// or write. (A swap in the instant before the open can still leave an empty new file behind; it never gets the record.)
export function appendAttemptLog(target, entry) {
  const { realTarget, handoffDir } = validateAttemptLogPath(target);
  const rootSt = fs.lstatSync(realTarget);
  const preDirSt = lstatOrNull(handoffDir);
  const blocker = handoffWriteBlocker(realTarget, ['.handoff/attempts.jsonl']);
  if (blocker) throw new Error(`${blocker} — refusing to write the attempt journal (add .handoff/ to .gitignore and untrack it)`);

  const root = { dirPath: realTarget, dev: rootSt.dev, ino: rootSt.ino };
  if (!verifyAncestorsUnchanged([root])) throw new Error(`target directory changed while preparing the attempt journal: ${realTarget}`);
  if (!preDirSt && !lstatOrNull(handoffDir)) fs.mkdirSync(handoffDir);
  const dirSt = fs.lstatSync(handoffDir);
  if (dirSt.isSymbolicLink() || !dirSt.isDirectory() || path.dirname(fs.realpathSync(handoffDir)) !== realTarget
    || (preDirSt && (dirSt.dev !== preDirSt.dev || dirSt.ino !== preDirSt.ino))) {
    throw new Error(`.handoff/ changed while preparing the attempt journal: ${handoffDir}`);
  }

  const attemptsFile = path.join(handoffDir, 'attempts.jsonl');
  const fd = fs.openSync(attemptsFile, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | O_NOFOLLOW, 0o600);
  try {
    const logSt = fs.fstatSync(fd);
    if (!logSt.isFile() || logSt.nlink !== 1) throw new Error('.handoff/attempts.jsonl is not a regular single-link file');
    if (!verifyAncestorsUnchanged([root, { dirPath: handoffDir, dev: dirSt.dev, ino: dirSt.ino }])
      || path.dirname(fs.realpathSync(handoffDir)) !== realTarget) {
      throw new Error(`parent directory changed while opening the attempt journal: ${handoffDir}`);
    }
    const now = fs.lstatSync(attemptsFile);
    if (now.isSymbolicLink() || !now.isFile() || now.nlink !== 1 || now.dev !== logSt.dev || now.ino !== logSt.ino) {
      throw new Error(`attempts.jsonl changed while opening: ${attemptsFile}`);
    }
    if (process.platform !== 'win32') fs.fchmodSync(fd, 0o600);
    // Same newline repair as appendLog: two records never merge into one malformed line.
    let sep = '';
    if (logSt.size > 0) {
      const tail = Buffer.alloc(1);
      if (fs.readSync(fd, tail, 0, 1, logSt.size - 1) !== 1 || tail[0] !== 0x0a) sep = '\n';
    }
    fs.writeSync(fd, `${sep}${JSON.stringify(entry)}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

// Last non-empty model_review from a PASS run in <target>/.handoff/runs.jsonl (newest first); null if absent/unreadable.
function lastPassingReviewModel(targetDir) {
  let text;
  let fd;
  try {
    fd = fs.openSync(path.join(targetDir, '.handoff', 'runs.jsonl'), fs.constants.O_RDONLY | O_NOFOLLOW);
    text = fs.readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let r;
    try {
      r = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (r?.verdict === 'PASS' && typeof r.model_review === 'string' && r.model_review.trim()) return r.model_review.trim();
  }
  return null;
}

const RUN_OPTIONS = {
  brief: { type: 'string' },
  branch: { type: 'string' },
  'test-cmd': { type: 'string' },
  'max-rounds': { type: 'string' },
  sandbox: { type: 'string' },
  'model-build': { type: 'string' },
  'model-review': { type: 'string' },
  title: { type: 'string' },
  pr: { type: 'boolean' },
  'allow-dirty': { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  'no-sync': { type: 'boolean' },
  'lock-tests': { type: 'boolean' },
  'step-timeout': { type: 'string' },
  'idle-timeout': { type: 'string' },
  'expected-brief-sha256': { type: 'string' },
};

const DEFAULT_STEP_TIMEOUT_SEC = 3600;
const DEFAULT_IDLE_TIMEOUT_SEC = 600;

// Idle watchdog: --idle-timeout > frontmatter idle_timeout > PROJECT000_IDLE_TIMEOUT_MS > PROJECT000_IDLE_TIMEOUT_SEC > 10 min.
// Same validation as resolveStepTimeout. Returns { ms, label } or { error }.
export function resolveIdleTimeout(flagVal, briefVal, env = process.env) {
  const asInt = (raw, lo, hi) => (/^\d+$/.test(raw) && +raw >= lo && +raw <= hi ? Number(raw) : null);
  const envMs = env.PROJECT000_IDLE_TIMEOUT_MS;
  const envSec = env.PROJECT000_IDLE_TIMEOUT_SEC;
  if (envMs !== undefined && asInt(envMs.trim(), 50, 7200000) === null) {
    return { error: `PROJECT000_IDLE_TIMEOUT_MS must be an integer 50..7200000 (got ${envMs}).` };
  }
  if (envSec !== undefined && asInt(envSec.trim(), 1, 7200) === null) {
    return { error: `PROJECT000_IDLE_TIMEOUT_SEC must be an integer 1..7200 seconds (got ${envSec}).` };
  }
  const secRaw = flagVal ?? briefVal ?? null;
  if (secRaw !== null) {
    const sec = asInt(String(secRaw).trim(), 1, 7200);
    if (sec === null) return { error: `--idle-timeout must be an integer 1..7200 seconds (got ${secRaw}).` };
    return { ms: sec * 1000, label: `${sec}s` };
  }
  if (envMs !== undefined) {
    const ms = Number(envMs.trim());
    return { ms, label: `${ms}ms` };
  }
  const sec = envSec !== undefined ? Number(envSec.trim()) : DEFAULT_IDLE_TIMEOUT_SEC;
  return { ms: sec * 1000, label: `${sec}s` };
}

// Step watchdog (hard cap): --step-timeout > frontmatter step_timeout > PROJECT000_STEP_TIMEOUT_MS (test hook) > PROJECT000_STEP_TIMEOUT_SEC > 60 min.
// Returns { ms, label } or { error }.
export function resolveStepTimeout(flagVal, briefVal, env = process.env) {
  const asInt = (raw, lo, hi) => (/^\d+$/.test(raw) && +raw >= lo && +raw <= hi ? Number(raw) : null);
  const envMs = env.PROJECT000_STEP_TIMEOUT_MS;
  const envSec = env.PROJECT000_STEP_TIMEOUT_SEC;
  if (envMs !== undefined && asInt(envMs.trim(), 50, 7200000) === null) {
    return { error: `PROJECT000_STEP_TIMEOUT_MS must be an integer 50..7200000 (got ${envMs}).` };
  }
  if (envSec !== undefined && asInt(envSec.trim(), 1, 7200) === null) {
    return { error: `PROJECT000_STEP_TIMEOUT_SEC must be an integer 1..7200 seconds (got ${envSec}).` };
  }
  const secRaw = flagVal ?? briefVal ?? null;
  if (secRaw !== null) {
    const sec = asInt(String(secRaw).trim(), 1, 7200);
    if (sec === null) return { error: `--step-timeout must be an integer 1..7200 seconds (got ${secRaw}).` };
    return { ms: sec * 1000, label: `${sec}s` };
  }
  if (envMs !== undefined) {
    const ms = Number(envMs.trim());
    return { ms, label: `${ms}ms` };
  }
  const sec = envSec !== undefined ? Number(envSec.trim()) : DEFAULT_STEP_TIMEOUT_SEC;
  return { ms: sec * 1000, label: `${sec}s` };
}

export function runSwitchboard(argv) {
  return executeRun(argv).exitCode;
}

// Core of `project000 run`, reused by `project000 queue`.
// Returns { exitCode, entry, verdict, prUrl, issue, branch, commitSha } (entry === null when no run started / nothing was logged).
// extra: { queueId?, modelBuildSource?, modelReviewSource?, commitOnlyOnPass?, expectedBriefHash?, missionBase?, rubricExtraBranches?, liveGear? } — sources label
// flag-passed models ('flag' | 'brief' | 'env' | 'default'); commitOnlyOnPass (internal, `queue --mission-branch` only)
// commits a PASS with the full --pr safety guards but never pushes or opens a PR; expectedBriefHash (internal, `queue`
// only) is the SHA-256 the queue computed at preflight — the exact bytes read here must match it before anything is parsed;
// missionBase (internal, Linked Mission steps 2..N) is the commit the mission branch started from, handed to the Reviewer
// as a cumulative-coherence hint; rubricExtraBranches (internal, `queue --mission-branch` only) are extra branches (the brief's
// own frontmatter branch or null) whose APPROVE rubric for the same Brief SHA-256 may be loaded; liveGear (internal, `queue`
// only, telemetry only) is the Gear shown on live pulses and in runs.jsonl ('gear2' | 'gear3'; a direct run is 'gear1').
export function executeRun(argv, extra = {}) {
  const started = Date.now();
  let branch = null;
  const early = (msg, exitCode = 1) => {
    if (exitCode) fail(msg);
    return { exitCode, entry: null, verdict: null, prUrl: null, issue: exitCode ? msg : null, branch: branch || null, commitSha: null };
  };
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: RUN_OPTIONS });
  } catch (err) {
    return early(err.message);
  }
  const { values: v, positionals } = parsed;
  if (positionals.length > 1) return early('run takes at most one [target-dir]. See --help.');

  // Paths & symlinks
  const target = path.resolve(positionals[0] ?? '.');
  try {
    validateHandoffPaths(target);
    validateAttemptLogPath(target);
  } catch (err) {
    return early(err.message);
  }
  const briefPath = path.resolve(v.brief ?? path.join(target, '.handoff', 'builder.md'));
  // --expected-brief-sha256 (Studio Gear 1): the brief the founder saw must be the exact bytes that run. Same fail-closed
  // boundary as the queue's internal preflight hash.
  const flagBriefHash = v['expected-brief-sha256'];
  if (flagBriefHash !== undefined && !/^[0-9a-f]{64}$/i.test(flagBriefHash.trim())) {
    return early('--expected-brief-sha256 must be a 64-character hex SHA-256.');
  }
  const expectedBriefHash = typeof extra.expectedBriefHash === 'string' && extra.expectedBriefHash
    ? extra.expectedBriefHash
    : flagBriefHash !== undefined ? flagBriefHash.trim().toLowerCase() : null;
  const preflightLabel = typeof extra.expectedBriefHash === 'string' && extra.expectedBriefHash ? 'queued brief changed since queue preflight' : 'brief changed since it was shown for launch';
  // Queued (and Studio-launched) briefs are immutable: a brief that changed or vanished since preflight is never parsed or
  // executed. Its receipt is a preflight rejection — never closure evidence for `sync` or Studio.
  const queueBriefChanged = (why, observedHash = null) => {
    const issue = `${preflightLabel} (${why}) — refusing to parse or run it: ${briefPath}`;
    console.log(`FAIL    ${issue}`);
    const now = new Date();
    const flagBranch = (v.branch ?? '').trim();
    const entry = {
      run_id: `${now.toISOString()}-${(flagBranch || 'queue').replace(/[^A-Za-z0-9._-]+/g, '-')}`,
      timestamp: now.toISOString(),
      repo: target,
      branch: flagBranch || null,
      builder: 'claude',
      reviewer: 'codex',
      model_build: null,
      model_review: null,
      sandbox: null,
      rounds: 0,
      max_rounds: null,
      check_passed: null,
      tests_passed: null,
      verdict: 'QUEUE_BRIEF_CHANGED',
      files_changed: 0,
      duration_ms: Date.now() - started,
      pr_url: null,
      learning: null,
      brief: path.basename(briefPath),
      queue_id: typeof extra.queueId === 'string' && extra.queueId ? extra.queueId : null,
      issue,
      last_blockers: issue,
      reviewed_hash: null,
      commit_sha: null,
      brief_sha256: observedHash, // null when the brief is missing / unreadable
    };
    let logged = entry;
    if (v['dry-run']) {
      logged = null; // --dry-run is zero-write: the refusal is reported, never logged
    } else {
      try {
        appendLog(target, entry);
      } catch (err) {
        console.error(`ERROR  logbook write failed: ${err.message}`);
        logged = null;
      }
    }
    return { exitCode: 1, entry: logged, verdict: 'QUEUE_BRIEF_CHANGED', prUrl: null, issue, branch: flagBranch || null, commitSha: null };
  };
  let rawBrief;
  let briefSize;
  let briefHash;
  try {
    ({ text: rawBrief, size: briefSize, hash: briefHash } = readBriefSafely(briefPath));
  } catch (err) {
    if (expectedBriefHash) return queueBriefChanged(`unreadable: ${firstLine(err.message)}`);
    return early(v.brief === undefined ? `${err.message} (default --brief is <target-dir>/.handoff/builder.md)` : err.message);
  }
  if (expectedBriefHash && briefHash.toLowerCase() !== expectedBriefHash.toLowerCase()) return queueBriefChanged('SHA-256 mismatch', briefHash);
  let fm;
  try {
    fm = parseBriefFrontmatter(rawBrief, path.basename(briefPath));
  } catch (err) {
    return early(err.message);
  }
  const meta = fm.meta;

  // Branch name: --branch > frontmatter branch
  branch = (v.branch ?? '').trim() || meta.branch || '';
  if (!branch) return early('--branch <name> is required (or set "branch:" in brief frontmatter).');
  const branchErr = branchNameError(target, branch);
  if (branchErr) return early(branchErr);

  // Options: CLI flag > brief frontmatter > env > default
  const roundsRaw = v['max-rounds'] ?? meta.maxRounds ?? '2';
  if (!/^\d+$/.test(roundsRaw) || +roundsRaw < 1 || +roundsRaw > 3) return early(`--max-rounds must be an integer 1..3 (got ${roundsRaw}).`);
  const maxRounds = Number(roundsRaw);
  const testCmd = v['test-cmd']?.trim() || meta.testCmd || null;
  const testCmdSpec = classifyTestCommand(testCmd); // null (no / unsupported test cmd) = test-count guard off
  const title = v.title?.trim() || meta.title || `chore: ${branch}`;
  const dryRun = Boolean(v['dry-run']);
  const wantPr = Boolean(v.pr);
  if (wantPr && v['allow-dirty']) {
    return early('--allow-dirty cannot be combined with --pr (commit or stash pre-existing WIP first so unrelated changes are never published).');
  }
  // Builder defaults to DEFAULT_MODEL_BUILD; an explicit `auto` → null (no `--model`, claude uses its own config default).
  const { model: modelBuild, source: modelBuildSource } = resolveBuildModel(v['model-build'], meta.modelBuild, process.env.PROJECT000_MODEL_BUILD, extra.modelBuildSource);
  // Reviewer defaults to DEFAULT_MODEL_REVIEW; an explicit `auto` → null (no `-m`, Codex uses its CLI built-in default).
  const { model: modelReview, source: modelReviewSource } = resolveReviewModel(v['model-review'], meta.modelReview, process.env.PROJECT000_MODEL_REVIEW, extra.modelReviewSource);
  if (modelBuild?.startsWith('-')) return early(`invalid --model-build (must not start with '-'): ${modelBuild}`);
  if (modelReview?.startsWith('-')) return early(`invalid --model-review (must not start with '-'): ${modelReview}`);
  const lockTests = Boolean(v['lock-tests']) || Boolean(meta.lockTests);
  const stepTimeout = resolveStepTimeout(v['step-timeout'], meta.stepTimeout);
  if (stepTimeout.error) return early(stepTimeout.error);
  const { ms: stepTimeoutMs, label: timeoutLabel } = stepTimeout;
  const idleTimeout = resolveIdleTimeout(v['idle-timeout'], meta.idleTimeout);
  if (idleTimeout.error) return early(idleTimeout.error);
  const { ms: idleTimeoutMs, label: idleLabel } = idleTimeout;
  const queueId = typeof extra.queueId === 'string' && extra.queueId ? extra.queueId : null;
  const liveGear = typeof extra.liveGear === 'string' && LIVE_GEARS.has(extra.liveGear) ? extra.liveGear : (queueId ? 'gear2' : 'gear1');
  const commitOnly = extra.commitOnlyOnPass === true;

  // Git work tree + dirty guard (also enforced in --dry-run)
  const wt = git(target, ['rev-parse', '--is-inside-work-tree']);
  if (wt.error || wt.status !== 0 || wt.stdout.trim() !== 'true') return early(`target is not inside a Git work tree: ${target}`);
  const root = git(target, ['rev-parse', '--show-toplevel']).stdout.trim();
  if (!root || fs.realpathSync(root) !== fs.realpathSync(target)) {
    return early(`run requires the repository root, not a subdirectory: ${target} (repo root: ${root})`);
  }
  const dirty = git(target, ['status', '--porcelain']);
  if (dirty.error || dirty.status !== 0) return early(`git status failed: ${firstLine(dirty.stderr)}`);
  if (dirty.stdout.trim() && !v['allow-dirty']) {
    return early(`uncommitted changes exist in ${root}. Commit/stash them first, or pass --allow-dirty to start on top of existing WIP.`);
  }
  // Hidden tracked-file guard (also enforced in --dry-run and with --allow-dirty): edits hidden behind
  // --assume-unchanged / --skip-worktree never reach verification, review, or a commit. The flag set seen HERE (before
  // auto-sync / checkout) is the immutable baseline for the whole run.
  const hiddenIssuesOf = (scan) => [...scan.hiddenModified, ...scan.unverifiable];
  const hiddenGuardHint = 'Clear --assume-unchanged/--skip-worktree (git update-index --no-assume-unchanged / --no-skip-worktree) or restore/commit them before running.';
  let preflightHidden;
  try {
    preflightHidden = inspectHiddenTrackedFiles(root);
  } catch (err) {
    preflightHidden = { flagged: [], hiddenModified: [], unverifiable: [`Hidden tracked-file scan incomplete: ${firstLine(err.message)}`] };
  }
  const preflightHiddenIssues = hiddenIssuesOf(preflightHidden);
  if (preflightHiddenIssues.length) {
    return early(`hidden tracked-file guard blocked (${preflightHiddenIssues.length}): ${preflightHiddenIssues.join('; ')}. ${hiddenGuardHint}`);
  }
  const preRunFlagSig = hiddenFlagSetSignature(preflightHidden.flagged);

  // --pr must never push commits that predate this run (they were never reviewed): prove the branch is 0 ahead of a
  // verified origin/<base>. Linked-mission steps (commitOnly) legitimately build on earlier reviewed mission commits.
  const branchExists = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
  const prBaseGuard = wantPr && !commitOnly;
  const prBase = prBaseGuard ? detectBase(root) : null;
  const prBaseRef = prBase ? `refs/remotes/origin/${prBase}` : null;
  // Returns an error message when `rev` has commits not on the verified origin/<base>, else null.
  const unreviewedAheadError = (rev, label) => {
    const ahead = git(root, ['rev-list', '--count', `${prBaseRef}..${rev}`]);
    if (ahead.error || ahead.status !== 0) return `git rev-list failed: ${firstLine(ahead.stderr || ahead.error?.message)}`;
    if (Number(ahead.stdout.trim()) > 0) {
      return `--pr refused: ${label} already has ${ahead.stdout.trim()} pre-existing unreviewed outgoing commit(s) vs origin/${prBase}. Use a fresh branch off origin/${prBase} or review/push them manually.`;
    }
    return null;
  };
  if (prBaseGuard) {
    if (!prBase || !hasRef(root, prBaseRef)) {
      return early(`--pr requires a verified origin/${prBase ?? '<base>'} ref (fetch or push your main/master first) so unreviewed local commits can never be pushed.`);
    }
    if (branchExists) {
      const aheadErr = unreviewedAheadError(`refs/heads/${branch}`, branch);
      if (aheadErr) return early(aheadErr);
    }
  }

  const B = bins();
  let adapter;
  try {
    adapter = resolveSandbox(v.sandbox ?? 'auto', { srtBin: B.srt });
  } catch (err) {
    return early(err.message);
  }
  // Optional frontmatter is stripped so it never confuses `# Heading` extraction or the Builder.
  const brief = fm.body;
  // Calm, non-blocking Tier 2 hint (dry-run + pre-flight): a brief naming ≥ 4 core code files with no Builder model chosen.
  const tier2Nudge = heavyBriefNudge(brief, modelBuild, modelBuildSource);
  // `--sandbox auto` that fell back to `none`: local checks/tests run unsandboxed — said loudly, once, before Step 2.
  const sandboxDowngraded = (v.sandbox ?? 'auto') === 'auto' && adapter.name === 'none';
  let sandboxDowngradeWarned = false;
  // Fail closed: `--sandbox auto` never silently runs a user test command on the bare host (dry-run included).
  if (sandboxDowngraded && testCmd) {
    return early(`--sandbox auto fell back to none (${adapter.fallbackReason || 'srt unavailable'}) and refuses to run --test-cmd / test_cmd unsandboxed on the host: install srt, or pass --sandbox none to opt in explicitly.`);
  }
  // Fail closed before any Builder spend: a project .codex/config.toml with MCP servers / hooks (or a symlink) is refused.
  try {
    assertSafeProjectCodexConfig(target, root);
  } catch (err) {
    return early(err.message);
  }

  if (dryRun) {
    console.log(`DRY-RUN  project000 run plan (zero Git/file writes, zero claude/codex/gh calls)
  target      ${target}
  branch      ${branch}
  brief       ${briefPath} (${briefSize} bytes)
  title       ${title}
  sandbox     ${adapter.name}${adapter.fallbackReason ? ` (fallback: ${adapter.fallbackReason})` : ''}
  max rounds  ${maxRounds}
  model build ${showBuildModel(modelBuild, modelBuildSource)}
  model rev   ${showReviewModel(modelReview, modelReviewSource)}
  test cmd    ${testCmd ?? '(none)'}${meta.allowDomains.length ? `\n  allow domains ${meta.allowDomains.join(', ')}` : ''}${meta.allowTestSkips.length ? `\n  allow skips  ${meta.allowTestSkips.join(', ')}` : ''}${meta.allowTestCountDrop ? '\n  allow count drop yes' : ''}
  step timeout ${timeoutLabel}
  idle timeout ${idleLabel}
  lock tests   ${lockTests ? 'enabled' : 'disabled'}
  PR mode     ${wantPr ? 'enabled' : 'disabled'}
  dirty tree  ${dirty.stdout.trim() ? 'yes (--allow-dirty)' : 'no'}
  auto-sync   ${v['no-sync'] ? 'disabled (--no-sync)' : 'enabled (when clean + fresh branch + origin)'}`);
    if (tier2Nudge) console.log(tier2Nudge);
    return early(null, 0);
  }

  // Refuse a branch whose PR is already merged/closed (or cannot be verified) before any checkout or Builder spend.
  if (prBaseGuard) {
    const prePushGuard = checkBranchPrPushGuard(root, branch);
    if (!prePushGuard.ok) return early(prePushGuard.error);
  }

  // State for the logbook + receipt
  let verdict = null;
  let pushGuardClosedBranch = false; // the pre-push re-check found a merged/closed PR: NEXT must recommend a fresh branch
  let rounds = 0;
  let checkPassed = null;
  let testsPassed = null;
  let filesChanged = null;
  let prUrl = null;
  let issue = null;
  let lastBlockers = null; // full (≤ 2000 chars) failure detail for runs.jsonl; never read from .env/secret paths
  let lastReview = '';
  let approved = null; // { hash, head, paths } bound at Codex PASS
  let lastBuilderOutput = '';
  let learningCard = null;
  let reviewerModelNotFound = false;
  let reviewerPolicyRefusal = false;
  let commitSha = null; // short HEAD for linked-mission digests
  let createdCommitSha = null; // full SHA, set only when this run actually created a commit
  let tamperHashes = null; // { before, after } forensic snapshot hashes, set only on REVIEWER_TAMPER
  let securityAlerts = []; // Zone-1 / hidden-comment / invisible-Unicode signals from the last reviewed Builder diff
  let radarBlocked = []; // Test-Skip Radar v2 hard-gate violations of the current round (reset every round)
  let testCountBaseline = null; // frozen ONCE before Round 1; later runs.jsonl edits can never change it
  let roundTestCount = null; // passed tests parsed in the current round (reset every round)
  let allowedCountDropAlert = null; // brief-approved count drop of the current round, forwarded to the Reviewer
  // Resolved models: flag/brief/env, else the slug the CLI itself reported in a `model:` banner (null if neither).
  let effectiveModelBuild = modelBuild;
  let effectiveModelReview = modelReview;
  let acceptanceRubric = Object.freeze([]); // loaded ONCE before Round 1; the Builder can never weaken it mid-run

  // Attempt journal (.handoff/attempts.jsonl): one id for the whole run, one record per completed round.
  const attemptRunId = `${new Date(started).toISOString()}-${branch.replace(/[^A-Za-z0-9._-]+/g, '-')}-${crypto.randomBytes(4).toString('hex')}`;
  let roundStarted = started;
  let pendingPassAttempt = null; // a reviewed PASS, held back until the approval checks no longer need the ignored-file hash

  const finish = (code) => {
    // A Codex PASS whose later git/PR step failed is NOT a PASS run: log it as PR_ERROR so `logs --failures` sees it.
    // Settled before the flush below, so a journal failure is appended to that step's error instead of replacing it.
    if (code !== 0 && verdict === 'PASS') verdict = 'PR_ERROR';
    if (pendingPassAttempt !== null) {
      const rec = pendingPassAttempt;
      pendingPassAttempt = null;
      const r = recordAttempt(rec);
      if (r.tampered) return abortOnGitTamper(r.tampered);
      if (!r.ok) code = 1;
    }
    if (filesChanged === null) {
      try {
        filesChanged = porcelainEntries(root).length;
      } catch {
        filesChanged = 0;
      }
    }
    const now = new Date();
    const entry = {
      run_id: `${now.toISOString()}-${branch.replace(/[^A-Za-z0-9._-]+/g, '-')}`,
      timestamp: now.toISOString(),
      repo: target,
      branch,
      builder: 'claude',
      reviewer: 'codex',
      model_build: effectiveModelBuild,
      model_review: effectiveModelReview,
      sandbox: adapter.name,
      rounds,
      max_rounds: maxRounds,
      check_passed: checkPassed,
      tests_passed: testsPassed,
      verdict,
      files_changed: filesChanged,
      duration_ms: Date.now() - started,
      pr_url: prUrl,
      learning: learningCard,
      brief: path.basename(briefPath),
      queue_id: queueId,
      gear: liveGear,
      ...(meta.lane ? { lane: meta.lane } : {}),
      // A clean PASS resets both to null; a PR_ERROR (PASS whose later git/PR step failed) keeps that step error.
      issue: issue ?? null,
      last_blockers: lastBlockers ? clipLog(lastBlockers) : null,
      reviewed_hash: approved?.hash ?? null,
      commit_sha: createdCommitSha,
      // Exact raw-byte SHA-256 of the brief this run executed: `sync` / Studio close a brief only on this identity.
      brief_sha256: briefHash,
      ...(verdict === 'REVIEWER_TAMPER' && tamperHashes
        ? { tamper_before_hash: tamperHashes.before, tamper_after_hash: tamperHashes.after }
        : {}),
      ...(securityAlerts.length ? { security_alerts: securityAlerts } : {}),
      ...(acceptanceRubric.length ? { rubric_items: acceptanceRubric.length } : {}),
      ...(meta.allowDomains.length ? { allow_domains: meta.allowDomains } : {}),
      ...(meta.allowTestSkips.length ? { allow_test_skips: meta.allowTestSkips } : {}),
      ...(meta.allowTestCountDrop ? { allow_test_count_drop: true } : {}),
      ...(testCmdSpec !== null && roundTestCount !== null
        ? { test_runner: testCmdSpec.runner, test_cmd_key: testCmdSpec.key, test_count: roundTestCount }
        : {}),
      ...(testCountBaseline ? { test_count_baseline: testCountBaseline.count } : {}),
      ...(radarBlocked.length ? { radar_blocked: radarBlocked } : {}),
    };
    try {
      appendLog(target, entry);
    } catch (err) {
      console.error(`ERROR  logbook write failed: ${err.message}`);
      code = 1;
    }
    pulse(code === 0 && verdict === 'PASS' ? 'passed' : 'needs_human', {
      line: `DONE    ${verdict ?? 'ERROR'} after ${rounds}/${maxRounds} round(s)${issue ? ` · ${issue}` : ''}${prUrl ? ` · ${prUrl}` : ''}`,
      active: false,
      verdict: verdict ?? 'ERROR',
    });
    let next = {
      PASS: prUrl ? `Review PR ${prUrl} and give merge GO.`
        : commitSha ? `Committed ${commitSha} on ${branch} (linked mission step; push + PR happen once at mission end).`
          : `Review the diff on ${branch}, then GO to commit/merge.`,
      NEEDS_HUMAN: `Read the blockers above and decide: new brief, manual fix, or stop.`,
      BUILDER_ERROR: `Check the claude CLI (login/quota) and re-run.`,
      REVIEWER_ERROR: `Check the codex CLI (install, login, model slug, or quota) and re-run.`,
      WATCHDOG_CLEANUP_FAILED: `Check for stray background processes on ${branch} before retrying; nothing was committed or stashed.`,
      BRANCH_INTEGRITY_FAILED: `HEAD or the branch moved mid-run (see ISSUE); inspect ${branch} by hand before re-running. Nothing was committed, stashed, or retried.`,
      REVIEWER_TAMPER: `Inspect the working tree on ${branch}: the reviewer changed files during a read-only review.`,
      SECRET_GUARD_BLOCKED: `Remove the .env/.handoff paths from the change set; nothing was committed or pushed.`,
      SNAPSHOT_ERROR: `The tamper snapshot could not be completed (see ISSUE); fix the repo state and re-run. Nothing was committed.`,
      APPROVED_STATE_CHANGED: `The tree changed after Codex PASS; inspect ${branch} and re-run. Nothing was pushed.`,
      PR_ERROR: `Codex passed but a git/PR step failed (see ISSUE); fix it on ${branch} and open the PR manually.`,
      ERROR: `The attempt journal could not be written (see ISSUE); fix .handoff/attempts.jsonl and re-run. Nothing was committed or pushed.`,
    }[verdict];
    if (verdict === 'NEEDS_HUMAN' && reviewerPolicyRefusal) {
      next = queueId
        ? `Inspect the unreviewed diff on ${branch} (or the parked stash listed in the queue digest if --on-fail stash is active) and review manually with codex exec -s read-only -m gpt-6.2-astra — no further Builder retry was started.`
        : `Inspect the unreviewed diff on ${branch} (git status / git diff) or run a manual read-only review with codex exec -s read-only -m gpt-6.2-astra — no further Builder retry was started.`;
    }
    if ((verdict === 'NEEDS_HUMAN' || verdict === 'REVIEWER_ERROR') && reviewerModelNotFound) {
      const prevModel = lastPassingReviewModel(target);
      next = prevModel && prevModel !== modelReview
        ? `Retry with --model-review ${prevModel} (last PASS in .handoff/runs.jsonl), or pass --model-review <slug>.`
        : `Pass --model-review <slug> (or set PROJECT000_MODEL_REVIEW) and re-run.`;
    }
    if (verdict === 'PR_ERROR' && pushGuardClosedBranch) {
      next = createdCommitSha
        ? `The reviewed commit (${createdCommitSha.slice(0, 7)}) is saved locally on ${branch}, but GitHub already has a merged/closed PR for this branch. Run 'project000 sync' and move your commit onto a fresh branch.`
        : `No new commit was created on ${branch}, and GitHub already has a merged/closed PR for this branch. Run 'project000 sync' and cut a fresh branch if you still need changes.`;
    }
    console.log(`\nGOAL   ${briefTitle(brief) || title}
NOW    ${verdict} after ${rounds}/${maxRounds} round(s) · sandbox ${adapter.name} · ${filesChanged} file(s) changed
ISSUE  ${issue ?? 'none'}
NEXT   ${next}`);
    return { exitCode: code, entry, verdict, prUrl, issue, branch, commitSha: code === 0 ? commitSha : null };
  };

  // Auto-sync: fresh branch on a clean tree starts from the latest origin/<base> (never forces or merges).
  if (!v['no-sync'] && !dirty.stdout.trim() && !branchExists) {
    const base = detectBase(root);
    if (base && hasOrigin(root)) {
      const fetch = git(root, ['fetch', '--prune', 'origin']);
      if (fetch.error || fetch.status !== 0) return early(`auto-sync: git fetch origin failed: ${firstLine(fetch.stderr || fetch.error?.message)} (pass --no-sync to skip remote sync offline)`);
      if (hasRef(root, `refs/remotes/origin/${base}`)) {
        const co = git(root, ['checkout', base]);
        if (co.error || co.status !== 0) return early(`auto-sync: git checkout ${base} failed: ${firstLine(co.stderr || co.error?.message)}`);
        const pull = git(root, ['pull', '--ff-only', 'origin', base]);
        if (pull.error || pull.status !== 0) return early(`auto-sync: git pull --ff-only origin ${base} failed: ${firstLine(pull.stderr || pull.error?.message)} (pass --no-sync to skip)`);
        console.log(`SYNC    fast-forwarded ${base} from origin/${base}`);
      }
    }
  }

  // Branch setup
  const current = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  if (current !== branch) {
    const exists = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
    const co = git(root, exists ? ['checkout', branch] : ['checkout', '-b', branch]);
    if (co.status !== 0) return early(`git checkout ${exists ? '' : '-b '}${branch} failed: ${firstLine(co.stderr)}`);
  }
  const onBranch = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  if (onBranch !== branch || FORBIDDEN_BRANCHES.includes(onBranch)) return early(`expected to be on ${branch}, found "${onBranch}".`);
  const startHeadRes = git(root, ['rev-parse', 'HEAD']);
  if (startHeadRes.error || startHeadRes.status !== 0 || !startHeadRes.stdout.trim()) {
    return early(`could not resolve starting HEAD: ${firstLine(startHeadRes.stderr || startHeadRes.error?.message)}`);
  }
  const startHead = startHeadRes.stdout.trim();
  if (testCmdSpec !== null) {
    const loaded = loadTestCountBaseline(target, root, startHead, testCmdSpec.key);
    if (loaded.error) return early(`test-count baseline could not be verified: ${loaded.error}`);
    testCountBaseline = Object.freeze(loaded.baseline);
  }
  // Hidden-flag continuity across auto-sync + checkout: never silently adopt a new flag baseline.
  let postCheckoutHidden;
  try {
    postCheckoutHidden = inspectHiddenTrackedFiles(root);
  } catch (err) {
    postCheckoutHidden = { flagged: [], hiddenModified: [], unverifiable: [`Hidden tracked-file scan incomplete: ${firstLine(err.message)}`] };
  }
  const postCheckoutIssues = hiddenIssuesOf(postCheckoutHidden);
  if (hiddenFlagSetSignature(postCheckoutHidden.flagged) !== preRunFlagSig) {
    postCheckoutIssues.push('Hidden tracked-file flags changed during branch sync/checkout (--assume-unchanged/--skip-worktree added or removed)');
  }
  if (postCheckoutIssues.length) {
    return early(`hidden tracked-file guard blocked after branch setup (${postCheckoutIssues.length}): ${postCheckoutIssues.join('; ')}. ${hiddenGuardHint}`);
  }
  // Re-prove after sync + checkout (still before Round 1): the branch tip we start from adds nothing to origin/<base>.
  if (prBaseGuard) {
    const aheadErr = unreviewedAheadError('HEAD', branch);
    if (aheadErr) return early(aheadErr);
  }
  // Live Engine pulse (.handoff/live-state.json): best-effort Studio telemetry, written ONLY between tamper snapshots
  // (never while the Reviewer runs). Lines are scrubbed into memory at any time; the file is rewritten only by pulse().
  const live = { started_at: new Date(started).toISOString(), stream: [], ok: false, stage: null, queue: liveQueueContext(extra), triggered: new Set() };
  // Memory only (no file write, no git): safeguards seen in THIS run stay latched and ride along on the next pulse().
  const markTrigger = (id) => { if (LIVE_STANDBY_TRIGGERS.has(id)) live.triggered.add(id); };
  const liveLines = (text, max = 24) => {
    for (const l of String(text ?? '').split(/\r?\n/).filter((x) => x.trim()).slice(-max)) live.stream.push(scrubLiveLine(l));
    if (live.stream.length > LIVE_STREAM_MAX_LINES) live.stream.splice(0, live.stream.length - LIVE_STREAM_MAX_LINES);
  };
  const pulse = (phase, { line = null, active = true, verdict: outVerdict = null, skipGitCheck = false } = {}) => {
    if (line) liveLines(line);
    // The zero-git tamper path only rewrites a destination an earlier git-checked pulse of THIS run already proved safe.
    if (skipGitCheck && !live.ok) return;
    if (active) live.stage = phase;
    // A terminal pulse settles THIS run's own brick on the rail (done / failed), so it never stays `running`.
    const q = live.queue;
    const own = q && Array.isArray(q.items) && Number.isInteger(q.index) ? q.index - 1 : -1;
    const queue = !active && own >= 0 && own < q.items.length
      ? { ...q, items: q.items.map((it, j) => (j === own && it && typeof it === 'object' ? { ...it, status: phase === 'passed' ? 'done' : 'failed' } : it)) }
      : q;
    const wrote = writeLiveState(root, {
      active, phase, stage: active ? null : live.stage, branch, brief: briefTitle(brief) || title, brief_lines: brief.split('\n').length,
      round: rounds, max_rounds: maxRounds, gear: liveGear, lane: meta.lane, model_build: effectiveModelBuild, model_review: effectiveModelReview,
      sandbox: adapter.name, sandbox_checks: { check: checkPassed, tests: testsPassed },
      started_at: live.started_at, verdict: outVerdict, pr_url: prUrl, queue, stream: live.stream,
      standby_triggered: [...live.triggered],
    }, { skipGitCheck });
    if (wrote && !skipGitCheck) live.ok = true;
  };
  pulse('architect_handoff', { line: `START   ${branch} · ${briefTitle(brief) || title} · sandbox ${adapter.name} · max ${maxRounds} round(s)` });
  // Tampered (or unverifiable) Git metadata: stop with ZERO further host git calls — no finish() (git status /
  // check-ignore), no logbook, no commit, push, or PR. The dedicated BUILDER_GIT_TAMPER verdict lets `queue` hard-stop
  // without git too (no stash, no digest check-ignore).
  const abortOnGitTamper = (reason) => {
    const msg = `BUILDER_GIT_TAMPER: ${reason}`;
    markTrigger('git_tamper');
    // Live pulse with skipGitCheck: zero git calls on this path, and only over a destination already proven safe.
    pulse('needs_human', { line: `FAIL    ${msg}`, active: false, verdict: 'BUILDER_GIT_TAMPER', skipGitCheck: true });
    console.log(`FAIL    ${msg}`);
    console.log('FAIL    telemetry skipped (no runs.jsonl entry, no git status) so host git never runs against compromised .git metadata — nothing committed, pushed, or opened.');
    console.log(`NEXT    Inspect ${path.join(root, '.git')} (config, config.worktree, hooks, core.hooksPath) by hand before running any git command in ${root}.`);
    return { exitCode: 1, entry: null, verdict: 'BUILDER_GIT_TAMPER', prUrl: null, issue: msg, branch, commitSha: null };
  };
  // Effective .git config + hooks fingerprint, taken before the Builder can touch anything. If it cannot even be taken
  // (unresolvable git dir, symlinked hooks ancestor, unreadable hook), the metadata is unverifiable: fail closed through
  // the same zero-git path rather than early() — a null verdict would let `queue` run stash / digest git afterwards.
  let beforeGitMeta;
  try {
    beforeGitMeta = gitMetaSnapshot(root);
  } catch (err) {
    return abortOnGitTamper(`could not fingerprint Git config/hooks before the Builder runs: ${err.message}`);
  }
  const gitTamperReason = (phase) => {
    let now;
    try {
      now = gitMetaSnapshot(root, beforeGitMeta);
    } catch (err) {
      return `could not re-verify Git config/hooks ${phase}: ${err.message}`;
    }
    return now.changed ? `.git config/hooks changed ${phase}` : null;
  };
  // Appends one round to the attempt journal. The Git metadata check comes first because the append itself runs git.
  // A failed write never hides why the round stopped: an existing non-PASS verdict and its diagnostics are kept.
  const recordAttempt = (spec) => {
    const tamper = gitTamperReason('before writing attempt journal');
    if (tamper) return { ok: false, tampered: tamper };
    const attemptIssue = spec.attemptIssue !== undefined ? spec.attemptIssue : issue;
    const attemptBlockers = spec.attemptBlockers !== undefined ? spec.attemptBlockers : lastBlockers;
    const record = {
      schema_version: 1,
      attempt_run_id: attemptRunId,
      attempt: spec.attemptNum ?? rounds,
      max_rounds: maxRounds,
      timestamp: new Date().toISOString(),
      repo: target,
      branch,
      queue_id: queueId ?? null,
      brief: path.basename(briefPath),
      brief_sha256: briefHash,
      head_sha: startHead,
      reviewed_hash: spec.reviewedHash ?? null,
      model_build: (spec.mBuild ?? effectiveModelBuild) ? maskAttemptDiagnostics(spec.mBuild ?? effectiveModelBuild, 200) : null,
      model_review: (spec.mReview ?? effectiveModelReview) ? maskAttemptDiagnostics(spec.mReview ?? effectiveModelReview, 200) : null,
      sandbox: adapter.name,
      stage: spec.stage,
      outcome: spec.outcome,
      reason_code: spec.reasonCode,
      check_passed: spec.chk !== undefined ? spec.chk : checkPassed,
      tests_passed: spec.tst !== undefined ? spec.tst : testsPassed,
      issue: attemptIssue ? maskAttemptDiagnostics(attemptIssue, 500) : null,
      blockers: attemptBlockers ? maskAttemptDiagnostics(attemptBlockers, LOG_BLOCKERS_MAX) : null,
      security_alerts: (spec.alerts ?? securityAlerts).map((s) => maskAttemptDiagnostics(s, 500)),
      radar_blocked: (spec.radar ?? radarBlocked).map((s) => maskAttemptDiagnostics(s, 500)),
      duration_ms: Math.max(0, Date.now() - (spec.startedAt ?? roundStarted)),
    };
    try {
      appendAttemptLog(target, record);
    } catch (err) {
      console.error(`ERROR  attempt journal write failed: ${err.message}`);
      approved = null;
      const note = `attempt journal write failed: ${err.message}`;
      if (verdict && verdict !== 'PASS') {
        issue = issue ? `${issue} · ${note}` : note;
        lastBlockers = appendDiagnosticSuffix(lastBlockers, note);
      } else {
        verdict = 'ERROR';
        issue = note;
        lastBlockers = note;
      }
      return { ok: false, tampered: null };
    }
    return { ok: true, tampered: null };
  };
  // Returns null when the run may go on, else the result executeRun must return right away. Call it only after the round's
  // verdict / issue / lastBlockers are set. Pass captured output raw or masked, never clipped before it was masked.
  const recordRound = (spec) => {
    const r = recordAttempt(spec);
    if (r.tampered) return abortOnGitTamper(r.tampered);
    return r.ok ? null : finish(1);
  };
  const flushPendingPass = () => {
    const rec = pendingPassAttempt;
    pendingPassAttempt = null;
    return rec === null ? null : recordRound(rec);
  };

  // Locked acceptance rubric from a plan-review of THIS branch, captured before the Builder ever runs.
  // Gear 3 linked mission: the queue also passes the brief's own frontmatter branch (or null) so a rubric approved under it
  // still binds via the exact Brief SHA-256.
  const extraBranches = Array.isArray(extra.rubricExtraBranches) ? extra.rubricExtraBranches : [];
  acceptanceRubric = Object.freeze(loadMatchingAcceptanceRubric(root, branch, briefHash, { extraBranches }));
  if (acceptanceRubric.length) {
    console.log(`RUBRIC  ${acceptanceRubric.length} fail-closed criterion/criteria loaded from .handoff/plan-review.md`);
  }
  if (tier2Nudge) console.log(tier2Nudge);

  // lock_tests baseline: pre-run state of every dirty test path (so --allow-dirty WIP is not mistaken for Builder edits).
  let lockedTestBaseline = null;
  if (lockTests) {
    try {
      lockedTestBaseline = captureLockedTestState(root);
    } catch (err) {
      pulse('needs_human', { line: `FAIL    lock_tests baseline failed: ${err.message}`, active: false, verdict: 'ERROR' });
      return early(`lock_tests baseline failed: ${err.message}`);
    }
  }

  // Test-Skip Radar v2 --allow-dirty baseline (zero Builder spend): every pre-existing skip-bearing test/config path —
  // declared in allow_test_skips or not — is fingerprinted once, so untouched human WIP is preserved (WARN, never
  // blocked) while ANY Builder modification or removal of it blocks the round.
  let preRunDirtySkipState = new Map();
  if (v['allow-dirty']) {
    let pre;
    try {
      const preEntries = porcelainEntries(root);
      pre = scanTestSkipSignals(root, preEntries, { allowPaths: [] });
      if (!pre.incomplete.length) preRunDirtySkipState = captureDirtySkipStates(root, pre.byPath.keys(), preEntries, { strict: true });
    } catch (err) {
      pre = { incomplete: [`Test-skip scan incomplete: ${firstLine(err.message)}`] };
    }
    if (pre.incomplete.length) {
      markTrigger('radar_v2');
      const msg = `test-skip radar pre-run --allow-dirty scan incomplete (${pre.incomplete.length}): ${pre.incomplete.join('; ')}`;
      pulse('needs_human', { line: `FAIL    ${msg}`, active: false, verdict: 'ERROR' });
      return early(msg);
    }
    Object.freeze(preRunDirtySkipState);
  }
  // Step 2b radar: the current tree vs allow_test_skips (frozen pre-run) and the --allow-dirty WIP baseline.
  const runTestSkipRadar = () => {
    let scan;
    try {
      scan = scanTestSkipSignals(root, porcelainEntries(root), { allowPaths: meta.allowTestSkips });
    } catch (err) {
      return { blocked: [], allowed: [], incomplete: [`Test-skip scan incomplete: ${firstLine(err.message)}`] };
    }
    const blocked = [...scan.blocked];
    const allowed = [...scan.allowed];
    const incomplete = [...scan.incomplete];
    if (preRunDirtySkipState.size) {
      let current;
      try {
        current = captureDirtySkipStates(root, preRunDirtySkipState.keys(), porcelainEntries(root));
      } catch (err) {
        incomplete.push(`Test-skip scan incomplete: --allow-dirty baseline re-check failed: ${firstLine(err.message)}`);
        current = new Map();
      }
      for (const [rel, state] of preRunDirtySkipState) {
        if (!current.has(rel)) continue;
        if (current.get(rel) !== state) {
          const msg = `Pre-existing dirty test/config file modified or removed during run (--allow-dirty): ${safeLabel(rel)}`;
          if (!blocked.includes(msg)) blocked.push(msg);
          continue;
        }
        for (const msg of scan.byPath.get(rel) ?? []) {
          const i = blocked.indexOf(msg);
          if (i >= 0) blocked.splice(i, 1);
          if (!allowed.includes(msg)) allowed.push(msg);
        }
      }
    }
    return { blocked, allowed, incomplete };
  };

  // SawStop Builder: Claude's own Bash sandbox is switched on only when this run has a real OS sandbox (`srt` adapter).
  const builderSandboxed = adapter.name === 'srt';
  const footer = `\n\n---\nRunner note: you are the Builder in an automated Project 000 run on branch \`${branch}\`. Leave all changes uncommitted in the working tree. Do NOT commit, push, or read/touch any .env file.
${builderSandboxed
    ? 'Sandboxed Bash test execution is ACTIVE: you may run the project\'s tests and other verification commands in Bash (OS-sandboxed: writes limited to this repo and /tmp, .env and credential files unreadable, network limited to brief-approved domains).'
    : 'Bash test execution is RESTRICTED in this run (no OS sandbox): Bash commands are not auto-approved, so rely on careful reading and reasoning instead of running the test suite yourself.'}
Before finishing, check the 1-hop neighbors of every change: callers, consumers, and invariants in neighboring files (schemas, config/data boundaries, tests) must still hold.
Switchboard automatically runs \`project000 check\`${testCmd ? ' and the test suite' : ''} right after you finish (a PR is only opened if checks pass). In LEARNING_WATCH, name a real behavioral limit, tradeoff, or edge case of the change itself.
End your final reply with these exact 4 single-line plain-English markers (1 short sentence each, written for a non-technical co-founder over coffee — NO function names, file paths, CLI flags, or code jargon):
LEARNING_WHAT: <what changed in plain English>
LEARNING_HOW: <how it works in everyday words>
LEARNING_WHY: <why it matters or what problem it prevents>
LEARNING_WATCH: <any practical tradeoff or thing to watch out for>`;
  let lastFeedback = null;
  // HEAD must stay at startHead (lock_tests or not): no Builder, test cmd, or Reviewer may commit mid-run.
  const checkHeadAndBranch = () => {
    const curHeadRes = git(root, ['rev-parse', 'HEAD']);
    const curHead = curHeadRes.status === 0 ? curHeadRes.stdout.trim() : '';
    const curBranchRes = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
    const curBranch = curBranchRes.status === 0 ? curBranchRes.stdout.trim() : '';
    const branchMoved = curBranchRes.error || curBranchRes.status !== 0 || curBranch !== branch;
    const headMoved = curHeadRes.error || curHeadRes.status !== 0 || curHead !== startHead;
    if (!branchMoved && !headMoved) return null;
    return `HEAD/branch moved during run (${branch}@${startHead.slice(0, 7)} → ${curBranch || '(detached)'}@${curHead ? curHead.slice(0, 7) : 'unknown'}) — aborting immediately (no retry on altered branch/HEAD)`;
  };
  const checkLockedTests = (phase) => {
    let currentTestState;
    try {
      currentTestState = captureLockedTestState(root);
    } catch (err) {
      return { fatal: true, issue: `lock_tests check failed (${phase}): ${err.message}` };
    }
    const touched = [...new Set([...lockedTestBaseline.keys(), ...currentTestState.keys()])]
      .filter((p) => currentTestState.get(p) !== lockedTestBaseline.get(p))
      .sort();
    if (!touched.length) return null;
    const where = phase === 'builder' ? '' : ` during ${phase}`;
    const msg = `locked test file(s) modified${where} (lock_tests: true): ${touched.join(', ')}`;
    const fb = `### Test-lock guard FAILED (lock_tests: true)\nYou modified locked test file(s)${where}: ${touched.join(', ')}.\nRestore those test file(s) to their pre-run state and fix the implementation instead.`;
    return { fatal: false, issue: msg, feedback: fb };
  };
  // Hidden tracked-file round check against the immutable pre-run flag baseline. Never throws.
  const checkHiddenTrackedRound = (expectedFlagSig = preRunFlagSig) => {
    try {
      const scan = inspectHiddenTrackedFiles(root);
      const violations = [...scan.hiddenModified, ...scan.unverifiable];
      if (hiddenFlagSetSignature(scan.flagged) !== expectedFlagSig) {
        violations.push('Hidden tracked-file flags changed during run (--assume-unchanged/--skip-worktree added or removed)');
      }
      return { scan, unverifiable: scan.unverifiable, violations };
    } catch (err) {
      const msg = `Hidden tracked-file scan incomplete: ${firstLine(err.message)}`;
      return { scan: null, unverifiable: [msg], violations: [msg] };
    }
  };
  // Blocks the round (no inspectDiffSecuritySignals: it could read a newly hidden protected file).
  const blockHiddenRound = (violations, stageLabel, last) => {
    markTrigger('hidden_file_guard');
    securityAlerts = [];
    radarBlocked = violations;
    console.log(`FAIL    hidden tracked-file guard blocked (${violations.length}): ${violations.join('; ')}`);
    lastFeedback = `### Hidden tracked-file guard BLOCKED\nSwitchboard blocked this round: tracked files were hidden from Git (--assume-unchanged / --skip-worktree), or hidden tracked files changed, flags changed, or could not be verified.\n${violations.map((x) => `- ${x}`).join('\n')}\nRestore every --assume-unchanged / --skip-worktree flag to its pre-run state (git update-index --no-assume-unchanged / --no-skip-worktree <path> for flags you added) and surface all changes normally in the working tree — never hide edits from Git.`;
    lastBlockers = clipLog(lastFeedback);
    issue = `hidden tracked-file guard blocked (${violations.length}): ${violations[0]}${violations.length > 1 ? ` (+${violations.length - 1} more)` : ''}; ${stageLabel}`;
    if (last) verdict = 'NEEDS_HUMAN';
  };

  // Every preflight check has passed: only now keep macOS awake for the long Builder/Reviewer rounds. Inside a queue the
  // ONE outer guard is owned (lazily started + released) by `queue`; a standalone run owns its own and releases it below.
  let stopSleepGuard = () => {};
  if (queueId) extra.ensureSleepGuard?.();
  else stopSleepGuard = startSleepGuard();
  // NOTE: body intentionally not re-indented (multi-line template literals below must keep their exact bytes).
  try {
  for (let round = 1; round <= maxRounds; round++) {
    rounds = round;
    roundStarted = Date.now();
    reviewerModelNotFound = false;
    // Per-round verification state is reset together so a later-round block never logs stale earlier-round results.
    radarBlocked = [];
    roundTestCount = null;
    allowedCountDropAlert = null;
    securityAlerts = [];
    checkPassed = null;
    testsPassed = null;
    const last = round === maxRounds;
    console.log(`\n── Round ${round}/${maxRounds} ─────────────────────────`);

    const preBuildHeadErr = checkHeadAndBranch();
    if (preBuildHeadErr) {
      issue = preBuildHeadErr;
      lastBlockers = preBuildHeadErr;
      console.log(`FAIL    ${issue}`);
      verdict = 'BRANCH_INTEGRITY_FAILED';
      const halt = recordRound({ stage: 'pre_build', outcome: 'ERROR', reasonCode: 'BRANCH_INTEGRITY_FAILED' });
      if (halt) return halt;
      break;
    }

    // 1. Builder
    let prompt = brief + footer;
    if (round > 1 && lastFeedback) prompt += `\n\n## Previous Round Failure / Blockers (Fix ONLY These)\n\n${lastFeedback}\n`;
    if (round > 1) markTrigger('round2_retry');
    if (round > 1) pulse('retry_loop', { line: `RETRY   round ${round}/${maxRounds} — feeding back: ${issue ?? 'previous round blockers'}` });
    pulse('build', { line: `BUILD   claude -p (round ${round}/${maxRounds})` });
    console.log(`BUILD   ${B.claude} -p (round ${round})`);
    // Ephemeral 0o600 settings file per round; `--setting-sources ""` keeps inherited user/project/local Claude settings
    // (extra allowedDomains, hooks, permission grants) from merging in. The Builder env carries no non-Anthropic secrets.
    const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-claude-'));
    const settingsFile = path.join(settingsDir, 'settings.json');
    let build;
    try {
      fs.writeFileSync(settingsFile, JSON.stringify(buildClaudeSettings({ sandboxed: builderSandboxed, allowDomains: meta.allowDomains })), { mode: 0o600 });
      const claudeArgs = [
        '-p', '--verbose', '--output-format', 'stream-json', '--no-session-persistence', '--permission-mode', 'acceptEdits',
        '--permission-prompts', 'none', '--setting-sources', '',
        '--disallowedTools', 'WebFetch,WebSearch',
        '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
        '--settings', settingsFile,
      ];
      if (modelBuild) claudeArgs.push('--model', modelBuild);
      build = runWithGroupWatchdog(B.claude, claudeArgs, {
        cwd: target, env: scrubbedBuilderEnv(process.env, { allowEnv: meta.passEnv }), input: prompt, timeoutMs: stepTimeoutMs, idleTimeoutMs, activityDir: target, maxBuffer: MAX_BUFFER,
      });
    } finally {
      fs.rmSync(settingsDir, { recursive: true, force: true });
    }
    if (build.error?.code === 'ECLEANUP' || build.error?.code === 'ETIMEDOUT') markTrigger('watchdog');
    const builderGitTamper = gitTamperReason('during the Builder step');
    if (builderGitTamper) return abortOnGitTamper(builderGitTamper);
    // Builder stdout is Claude stream-json: only result/error/assistant text is ever surfaced ([S0]: never tool events).
    const claudeOut = extractClaudeOutput(build.stdout);
    const safeStderr = sanitizeBuilderStderr(build.stderr);
    // A slug the CLI itself reported wins over the requested alias, so telemetry records what actually ran. The stderr
    // banner is preferred; stdout is the fallback (only a whole `model: <slug>` line counts, never `model:` in prose).
    effectiveModelBuild = claudeOut.model || parseReportedModel(safeStderr) || (claudeOut.isStreamJson ? null : parseReportedModel(build.stdout)) || effectiveModelBuild;
    if (detectClaudeAuthExpiry(build.stderr)) {
      console.log(`WARN    claude auth expires soon — run 'claude auth login' before unattended queues.`);
    }
    if (build.error?.code === 'ECLEANUP') {
      issue = `builder watchdog cleanup failed ${cleanupCauseLabel(build.error, { idleLabel, timeoutLabel })} — process group still alive; aborting retries`;
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      verdict = 'WATCHDOG_CLEANUP_FAILED';
      const halt = recordRound({ stage: 'builder', outcome: 'ERROR', reasonCode: 'WATCHDOG_CLEANUP_FAILED' });
      if (halt) return halt;
      break;
    }
    if (build.error?.code === 'ETIMEDOUT') {
      issue = build.error.timeoutKind === 'idle'
        ? `builder timed out (idle — no observable activity for ${idleLabel}) — killed by watchdog`
        : `builder timed out after ${timeoutLabel} — killed by watchdog`;
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      verdict = 'BUILDER_ERROR';
      const halt = recordRound({ stage: 'builder', outcome: 'ERROR', reasonCode: 'BUILDER_TIMEOUT' });
      if (halt) return halt;
      break;
    }
    // Always verify branch + HEAD BEFORE any retry — never launch a next round on main or altered HEAD.
    const postBuildHeadErr = checkHeadAndBranch();
    if (postBuildHeadErr) {
      issue = postBuildHeadErr;
      lastBlockers = postBuildHeadErr;
      console.log(`FAIL    ${issue}`);
      verdict = 'BRANCH_INTEGRITY_FAILED';
      const halt = recordRound({ stage: 'builder', outcome: 'ERROR', reasonCode: 'BRANCH_INTEGRITY_FAILED' });
      if (halt) return halt;
      break;
    }
    if (build.error || build.status !== 0) {
      issue = `builder failed (${build.error ? build.error.message : `exit ${build.status}`}): ${firstLine(safeStderr)}`;
      // Never raw output(build): stream-json tool events (complete or truncated) must not reach logs or retry prompts.
      const builderDiag = [claudeOut.text, safeStderr].filter((s) => s && s.trim()).join('\n').trim();
      lastBlockers = truncate(builderDiag, 2000) || issue;
      console.log(`FAIL    ${issue}`);
      const stop = Boolean(build.error) || last;
      if (stop) verdict = 'BUILDER_ERROR';
      const halt = recordRound({ stage: 'builder', outcome: 'ERROR', reasonCode: 'BUILDER_ERROR', attemptBlockers: maskAttemptText(builderDiag || issue) });
      if (halt) return halt;
      if (stop) break;
      lastFeedback = `Builder process failed in the previous round:\n${truncate(builderDiag || issue)}`;
      continue;
    }
    lastBuilderOutput = claudeOut.text;
    learningCard = parseLearningCard(lastBuilderOutput);
    liveLines(lastBuilderOutput, 20);

    // 1a.5 Hidden tracked-file guard, phase 1: an unverifiable hidden entry (protected/credential path, hard link, symlinked
    // parent, sparse checkout, non-UTF-8 path) blocks BEFORE lock_tests / local checks / security scans can read it.
    const preTestHidden = checkHiddenTrackedRound();
    if (preTestHidden.unverifiable.length) {
      blockHiddenRound(preTestHidden.violations, 'local verification and reviewer skipped', last);
      const halt = recordRound({ stage: 'builder', outcome: 'FAIL', reasonCode: 'HIDDEN_FILE_GUARD', attemptBlockers: lastFeedback });
      if (halt) return halt;
      continue;
    }

    // 1b. lock_tests guard: any test path whose state differs from the pre-run baseline blocks this round (Codex skipped).
    if (lockTests) {
      const lockErr = checkLockedTests('builder');
      if (lockErr) {
        issue = lockErr.issue;
        lastFeedback = lockErr.feedback ?? null;
        lastBlockers = clipLog(lockErr.feedback ?? lockErr.issue);
        console.log(`FAIL    ${issue}`);
        if (lockErr.fatal || last) verdict = 'NEEDS_HUMAN';
        const halt = recordRound({
          stage: 'builder', outcome: lockErr.fatal ? 'ERROR' : 'FAIL', reasonCode: lockErr.fatal ? 'LOCK_TESTS_ERROR' : 'LOCKED_TESTS_MODIFIED',
          attemptBlockers: lockErr.feedback ?? lockErr.issue,
        });
        if (halt) return halt;
        if (lockErr.fatal) break;
        continue;
      }
    }

    // 1c. Hidden tracked-file guard, phase 2 (after lock_tests keeps its precedence): hidden content / mode / deletion
    // changes or flag toggles skip BOTH local verification and the Reviewer.
    if (preTestHidden.violations.length) {
      blockHiddenRound(preTestHidden.violations, 'local verification and reviewer skipped', last);
      const halt = recordRound({ stage: 'builder', outcome: 'FAIL', reasonCode: 'HIDDEN_FILE_GUARD', attemptBlockers: lastFeedback });
      if (halt) return halt;
      continue;
    }

    // 2. Local fence (sandboxed). Loader/preload variables (NODE_OPTIONS, LD_PRELOAD, ...) never reach the watchdog,
    // the srt launcher, or the check/test children; secret-shaped variables (API keys, tokens, SSH_AUTH_SOCK, ...) are
    // scrubbed too unless the brief opts one in via `pass_env:`.
    const fenceEnv = scrubbedVerificationEnv(process.env, { allowEnv: meta.passEnv });
    if (sandboxDowngraded && !sandboxDowngradeWarned) {
      sandboxDowngradeWarned = true;
      console.log(`WARN    OS sandbox unavailable (${adapter.fallbackReason || 'srt missing'}) — running local checks/tests directly on host without filesystem/network isolation.`);
    }
    pulse('sandbox_verify', { line: `VERIFY  project000 check${testCmd ? ' + test cmd' : ''} (${adapter.name})` });
    const chk =runSandboxed(adapter, NODE_BIN, [CLI_PATH, 'check', target], { cwd: target, env: fenceEnv, timeoutMs: stepTimeoutMs, idleTimeoutMs });
    const chkCleanupFailed = chk.error?.code === 'ECLEANUP';
    const chkTimedOut = chk.error?.code === 'ETIMEDOUT';
    if (chkCleanupFailed || chkTimedOut) markTrigger('watchdog');
    const chkIdle = chkTimedOut && chk.error.timeoutKind === 'idle';
    checkPassed = !chk.error && chk.status === 0;
    console.log(chkCleanupFailed
      ? `FAIL    project000 check watchdog cleanup failed ${cleanupCauseLabel(chk.error, { idleLabel, timeoutLabel })} (${adapter.name})`
      : chkTimedOut
        ? (chkIdle
          ? `FAIL    project000 check timed out (idle — no observable activity for ${idleLabel}) (${adapter.name})`
          : `FAIL    project000 check timed out after ${timeoutLabel} (${adapter.name})`)
        : `${checkPassed ? 'PASS' : 'FAIL'}    project000 check (${adapter.name})`);
    testsPassed = null;
    let tst = null;
    // The test command runs ONLY after `project000 check` passed (a failed/timed-out check leaves tests_passed null).
    if (testCmd && checkPassed && !chkCleanupFailed && sandboxDowngraded) {
      // Defense in depth (preflight already refused this): a downgraded `auto` sandbox never runs the test cmd on host.
      issue = '--sandbox auto fell back to none — refusing to run the test cmd unsandboxed on the host';
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      verdict = 'NEEDS_HUMAN';
      const halt = recordRound({ stage: 'local_verification', outcome: 'ERROR', reasonCode: 'SANDBOX_DOWNGRADED' });
      if (halt) return halt;
      break;
    }
    if (testCmd && checkPassed && !chkCleanupFailed) {
      tst = runSandboxedShell(adapter, testCmd, { cwd: target, env: fenceEnv, timeoutMs: stepTimeoutMs, idleTimeoutMs, activityDir: target });
      testsPassed = !tst.error && tst.status === 0;
      console.log(tst.error?.code === 'ECLEANUP'
        ? `FAIL    test cmd watchdog cleanup failed ${cleanupCauseLabel(tst.error, { idleLabel, timeoutLabel })}: ${testCmd} (${adapter.name})`
        : tst.error?.code === 'ETIMEDOUT'
          ? (tst.error.timeoutKind === 'idle'
            ? `FAIL    test cmd timed out (idle — no observable activity for ${idleLabel}): ${testCmd} (${adapter.name})`
            : `FAIL    test cmd timed out after ${timeoutLabel}: ${testCmd} (${adapter.name})`)
          : `${testsPassed ? 'PASS' : 'FAIL'}    test cmd: ${testCmd} (${adapter.name})`);
    }
    if (tst?.error?.code === 'ECLEANUP' || tst?.error?.code === 'ETIMEDOUT') markTrigger('watchdog');
    const fenceGitTamper = gitTamperReason('during local verification (project000 check / test cmd)');
    if (fenceGitTamper) return abortOnGitTamper(fenceGitTamper);
    const tstCleanupFailed = tst?.error?.code === 'ECLEANUP';
    const tstTimedOut = tst?.error?.code === 'ETIMEDOUT';
    const tstIdle = tstTimedOut && tst.error.timeoutKind === 'idle';
    if (chkCleanupFailed || tstCleanupFailed) {
      const which = [chkCleanupFailed && 'project000 check', tstCleanupFailed && 'test cmd'].filter(Boolean).join(' + ');
      const cause = cleanupCauseLabel(chkCleanupFailed ? chk.error : tst.error, { idleLabel, timeoutLabel });
      issue = `local verification watchdog cleanup failed (${which}) ${cause} — process group still alive; reviewer skipped`;
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      verdict = 'WATCHDOG_CLEANUP_FAILED';
      const halt = recordRound({ stage: 'local_verification', outcome: 'ERROR', reasonCode: 'WATCHDOG_CLEANUP_FAILED' });
      if (halt) return halt;
      break;
    }
    // Recheck branch/HEAD (and locked tests) after local commands so a test-cmd cannot switch branches or rewrite locked tests before Codex.
    const postCheckHeadErr = checkHeadAndBranch();
    if (postCheckHeadErr) {
      issue = postCheckHeadErr;
      lastBlockers = postCheckHeadErr;
      console.log(`FAIL    ${issue}`);
      verdict = 'BRANCH_INTEGRITY_FAILED';
      const halt = recordRound({ stage: 'local_verification', outcome: 'ERROR', reasonCode: 'BRANCH_INTEGRITY_FAILED' });
      if (halt) return halt;
      break;
    }
    // 2a.5 Hidden tracked-file re-check after local commands: an unverifiable hidden entry blocks BEFORE the
    // failed-verification security scan or the post-test lock_tests capture can open it.
    const postTestHidden = checkHiddenTrackedRound();
    if (postTestHidden.unverifiable.length) {
      blockHiddenRound(postTestHidden.violations, 'reviewer skipped', last);
      const halt = recordRound({ stage: 'local_verification', outcome: 'FAIL', reasonCode: 'HIDDEN_FILE_GUARD', attemptBlockers: lastFeedback });
      if (halt) return halt;
      continue;
    }
    if (!checkPassed || testsPassed === false) {
      const chkHead = chkTimedOut ? `### project000 check TIMED OUT ${chkIdle ? `(idle after ${idleLabel})` : `after ${timeoutLabel}`}` : '### project000 check FAILED';
      const tstHead = tstTimedOut ? `### Test command TIMED OUT ${tstIdle ? `(idle after ${idleLabel})` : `after ${timeoutLabel}`}: \`${testCmd}\`` : `### Test command FAILED: \`${testCmd}\``;
      const parts = [];
      if (!checkPassed) parts.push(`${chkHead}\n${truncate(output(chk), MAX_FEEDBACK / 2)}`);
      if (testsPassed === false) parts.push(`${tstHead}\n${summarizeTestFailure(output(tst), MAX_FEEDBACK / 2)}`);
      lastFeedback = parts.join('\n\n');
      // Check and test failures are mutually exclusive (tests only run after a passing check). A check failure keeps its
      // `###` header plus the tail of the check output (≤ 2000 chars total) so the logbook always says WHAT failed.
      lastBlockers = !checkPassed ? `${chkHead}\n${truncate(output(chk), 1900)}` : clipLog(lastFeedback);
      // Journal copy: same shape, but the raw output is masked BEFORE it is shortened.
      const attemptBlockers = !checkPassed
        ? `${chkHead}\n${truncate(maskAttemptText(output(chk)), 1900)}`
        : `${tstHead}\n${summarizeTestFailure(maskAttemptText(output(tst)), MAX_FEEDBACK / 2)}`;
      if (chkTimedOut || tstTimedOut) {
        const which = [chkTimedOut && 'project000 check', tstTimedOut && 'test cmd'].filter(Boolean).join(' + ');
        issue = (chkIdle || tstIdle)
          ? `local verification timed out (idle — ${which}, no observable activity for ${idleLabel}) — killed by watchdog; reviewer skipped`
          : `local verification timed out after ${timeoutLabel} (${which}) — killed by watchdog; reviewer skipped`;
      } else {
        issue = `local verification failed (${[!checkPassed && 'project000 check', testsPassed === false && 'test cmd'].filter(Boolean).join(' + ')}); reviewer skipped`;
      }
      if (last) {
        verdict = 'NEEDS_HUMAN';
        // Reviewer is skipped: refresh security signals against the final tree so a last-round skip/tamper attempt is
        // still surfaced (terminal + runs.jsonl) and stale earlier-round alerts never linger.
        try {
          securityAlerts = inspectDiffSecuritySignals(root, porcelainEntries(root));
        } catch (err) {
          securityAlerts = [`Security scan incomplete: ${firstLine(err.message)}`];
        }
        if (securityAlerts.length) console.log(`WARN    security signal(s): ${securityAlerts.join('; ')}`);
      }
      const reasonCode = !checkPassed
        ? (chkTimedOut ? 'LOCAL_CHECK_TIMEOUT' : 'LOCAL_CHECK_FAILED')
        : (tstTimedOut ? 'LOCAL_TESTS_TIMEOUT' : 'LOCAL_TESTS_FAILED');
      const halt = recordRound({ stage: 'local_verification', outcome: 'FAIL', reasonCode, attemptBlockers });
      if (halt) return halt;
      continue;
    }
    if (lockTests) {
      const postTestLockErr = checkLockedTests('local verification');
      if (postTestLockErr) {
        issue = postTestLockErr.issue;
        lastFeedback = postTestLockErr.feedback ?? null;
        lastBlockers = clipLog(postTestLockErr.feedback ?? postTestLockErr.issue);
        console.log(`FAIL    ${issue}`);
        if (postTestLockErr.fatal || last) verdict = 'NEEDS_HUMAN';
        const halt = recordRound({
          stage: 'local_verification', outcome: postTestLockErr.fatal ? 'ERROR' : 'FAIL',
          reasonCode: postTestLockErr.fatal ? 'LOCK_TESTS_ERROR' : 'LOCKED_TESTS_MODIFIED', attemptBlockers: postTestLockErr.feedback ?? postTestLockErr.issue,
        });
        if (halt) return halt;
        if (postTestLockErr.fatal) break;
        continue;
      }
    }

    // 2b. Test-Skip Radar v2 hard gate: undeclared skips / config exclusions, unscannable test sources, or edits to
    // pre-existing --allow-dirty skip WIP block the round BEFORE Codex (no review, commit, push, or PR).
    const skipRadar = runTestSkipRadar();
    if (skipRadar.allowed.length) console.log(`INFO    declared test-skip exclusion(s) allowed by pre-run brief: ${skipRadar.allowed.join('; ')}`);
    const violations = [...skipRadar.blocked, ...skipRadar.incomplete];
    if (violations.length) markTrigger('radar_v2');
    // Hidden tracked-file changes / flag toggles from local verification block here too (security scan skipped).
    if (postTestHidden.violations.length) {
      blockHiddenRound([...postTestHidden.violations, ...violations], 'reviewer skipped', last);
      const halt = recordRound({ stage: 'local_verification', outcome: 'FAIL', reasonCode: 'HIDDEN_FILE_GUARD', attemptBlockers: lastFeedback });
      if (halt) return halt;
      continue;
    }
    if (violations.length) {
      radarBlocked = violations;
      try {
        securityAlerts = inspectDiffSecuritySignals(root, porcelainEntries(root));
      } catch (err) {
        securityAlerts = [`Security scan incomplete: ${firstLine(err.message)}`];
      }
      if (securityAlerts.length) console.log(`WARN    security signal(s): ${securityAlerts.join('; ')}`);
      console.log(`FAIL    test-skip radar blocked (${violations.length}): ${violations.join('; ')}`);
      lastFeedback = `### Test-Skip Radar BLOCKED\nSwitchboard blocked this round before review: test skips, test-config exclusions, or unscannable test/config files were found.\n${violations.map((x) => `- ${x}`).join('\n')}\nRemove every added skip / exclusion (or restore the pre-existing file exactly) and fix the implementation instead. Skips are only allowed on exact paths declared in the brief's allow_test_skips before the run started.`;
      lastBlockers = clipLog(lastFeedback);
      issue = `test-skip radar blocked (${violations.length}): ${violations[0]}${violations.length > 1 ? ` (+${violations.length - 1} more)` : ''}; reviewer skipped`;
      if (last) verdict = 'NEEDS_HUMAN';
      const halt = recordRound({ stage: 'radar', outcome: 'FAIL', reasonCode: 'TEST_SKIP_RADAR', attemptBlockers: lastFeedback });
      if (halt) return halt;
      continue;
    }

    // 2b (cont.). Test-count delta guard: fewer passing tests than the ancestor PASS baseline, or a summary that cannot be
    // read, blocks the round BEFORE Codex unless the pre-run brief declared allow_test_count_drop.
    if (testCmdSpec !== null && tst && testsPassed === true) {
      const summary = parseTestCountSummary(testCmdSpec.runner, tst.stdout, tst.stderr);
      roundTestCount = summary?.passed ?? null;
      if (testCountBaseline !== null && (!summary || summary.passed < testCountBaseline.count)) {
        const base = `baseline ${testCountBaseline.count} at ${testCountBaseline.commitSha.slice(0, 12)}`;
        const alert = summary
          ? `Test count dropped (${testCmdSpec.runner}): ${summary.passed} passed vs ${base} (${summary.passed - testCountBaseline.count})`
          : `Test count unverifiable (${testCmdSpec.runner}): no clean test summary could be parsed vs ${base}`;
        if (!meta.allowTestCountDrop) {
          markTrigger('test_count_guard');
          radarBlocked = [alert];
          try {
            securityAlerts = inspectDiffSecuritySignals(root, porcelainEntries(root));
          } catch (err) {
            securityAlerts = [`Security scan incomplete: ${firstLine(err.message)}`];
          }
          if (securityAlerts.length) console.log(`WARN    security signal(s): ${securityAlerts.join('; ')}`);
          console.log(`FAIL    test-count guard blocked: ${alert}`);
          lastFeedback = `### Test-Count Guard BLOCKED\nSwitchboard blocked this round before review: the test command passed, but fewer tests passed than in the last approved run (or the count could not be read).\n- ${alert}\nRestore every deleted or disabled test and keep the test runner's normal summary output. A lower count is only allowed when the brief declared allow_test_count_drop: true before the run started.`;
          lastBlockers = clipLog(lastFeedback);
          issue = `test-count guard blocked: ${alert}; reviewer skipped`;
          if (last) verdict = 'NEEDS_HUMAN';
          const halt = recordRound({ stage: 'radar', outcome: 'FAIL', reasonCode: 'TEST_COUNT_GUARD', attemptBlockers: lastFeedback });
          if (halt) return halt;
          continue;
        }
        allowedCountDropAlert = alert;
        console.log(`INFO    test-count drop allowed by pre-run brief: ${alert}`);
      }
    }

    // 3. Reviewer (read-only) with fail-closed tamper guard
    // `also`: a second fact that must survive a failed snapshot (the Reviewer's unconfirmed process-group cleanup).
    const snapshot = (also = null) => {
      try {
        return gitStatusAndDiffHash(root);
      } catch (err) {
        verdict = 'SNAPSHOT_ERROR';
        issue = `incomplete tamper snapshot — ${err.message}${also ? ` AND ${also}` : ''}`;
        lastBlockers = issue;
        console.log(`FAIL    ${issue}`);
        return null;
      }
    };
    // Last live pulse before the read-only review: written BEFORE `before` is taken, never between the two snapshots.
    pulse('diff_audit', { line: `REVIEW  codex exec -s read-only (round ${round}/${maxRounds}) · check ${checkPassed ? 'PASS' : 'FAIL'}${testCmd ? ` · tests ${testsPassed ? 'PASS' : 'FAIL'}` : ''}` });
    const before = snapshot();
    if (!before) return recordRound({ stage: 'pre_review', outcome: 'ERROR', reasonCode: 'SNAPSHOT_ERROR' }) ?? finish(1);
    const preReviewHead = git(root, ['rev-parse', 'HEAD']).stdout.trim();
    const status = git(root, ['status', '--short']).stdout.trim();
    const stat = git(root, ['diff', '--stat']).stdout.trim();
    const stagedStat = git(root, ['diff', '--cached', '--stat']).stdout.trim();
    const missionBase = typeof extra.missionBase === 'string' && /^[0-9a-f]{7,64}$/i.test(extra.missionBase) ? extra.missionBase : null;
    const missionSection = missionBase
      ? `\n\n## Mission cumulative base\n${missionBase}\nThis is a later step of a Linked Mission: earlier reviewed steps are already committed on this branch. Also check cumulative coherence — read \`git diff ${missionBase}..HEAD\` together with the current uncommitted changes and FAIL if this step contradicts, duplicates, or breaks an earlier step.`
      : '';
    try {
      securityAlerts = inspectDiffSecuritySignals(root, porcelainEntries(root));
    } catch (err) {
      securityAlerts = [`Security scan incomplete: ${firstLine(err.message)}`];
    }
    // Declared / untouched --allow-dirty skip alerts always reach the Reviewer, even past the MAX_SECURITY_ALERTS cap.
    for (const a of skipRadar.allowed) if (!securityAlerts.includes(a)) securityAlerts.push(a);
    if (allowedCountDropAlert) securityAlerts.push(allowedCountDropAlert); // same guarantee for an approved count drop
    if (securityAlerts.length) console.log(`WARN    security signal(s): ${securityAlerts.join('; ')}`);
    const securitySection = securityAlerts.length
      ? `\n\n## Automated Security Signals (Audit Carefully)\n${securityAlerts.map((a) => `- ${a}`).join('\n')}`
      : '';
    const rubricSection = acceptanceRubric.length
      ? `\n\n## Locked Acceptance Rubric (Fail-Closed)\n${acceptanceRubric.map((r, i) => `${i + 1}. ${r}`).join('\n')}

Verify EVERY item in the Locked Acceptance Rubric above against the actual diff and tests. If ANY item is missing, unimplemented, or unverified, you MUST return VERDICT: FAIL citing the exact unmet rubric item(s) — never treat an unmet rubric item as a soft warning.`
      : '';
    const reviewPrompt = `You are the independent Reviewer for a Project 000 Builder diff on branch \`${branch}\`.
READ-ONLY review: never edit files, never commit or push, never read any .env file.

## Brief objective
${briefObjective(brief)}

## Full brief (verified copy)
This is the brief body (frontmatter stripped) that Switchboard read and verified before the Builder ran. It is the ONLY authoritative spec: the brief file on disk is writable by the Builder, so never re-read it or trust it over this copy.
<<<VERIFIED_BRIEF
${brief}
VERIFIED_BRIEF

## git status --short
${status || '(clean)'}

## git diff --stat
${stat || '(no tracked-file changes)'}

## git diff --cached --stat
${stagedStat || '(no staged changes)'}${missionSection}

## Verified local checks (already run by Switchboard)
- project000 check (${adapter.name}): PASS
- ${testCmd ? `test cmd (\`${testCmd}\`, ${adapter.name}): PASS` : 'test cmd: not configured'}${securitySection}${rubricSection}

Inspect the actual change yourself: staged changes (\`git diff --cached\`), unstaged changes (\`git diff\`), AND untracked files.
1-hop Neighbor Seam & Invariant Check: do not stop at the changed lines — trace their callers, consumers, schemas, and config/data boundaries in neighboring files (in data/ML repos this includes temporal split / lookahead leakage) and confirm every contract and invariant still holds.
Switchboard already ran and passed the local checks above before calling you. Do NOT fail a run solely because this read-only sandbox blocks temp-directory or socket tests — audit the diff, security, spec, and test quality instead.
Inspect test-file changes separately and FAIL if the Builder weakened, skipped, or deleted assertions (including .skip/@Disabled annotations, early-return guards, or test-runner config excludes) just to make tests pass.
No Tautological Tests [S1]: FAIL if newly added or edited tests are tautological (mirroring implementation logic, duplicating formulas, or asserting mocked stubs) instead of proving real contracts, invariants, or failure modes.
Also FAIL if the Builder hid failures with swallowed errors (empty catch blocks, bare except/pass, or silenced rejections) to make tests pass.
The FIRST line of your final message MUST be exactly \`VERDICT: PASS\` or \`VERDICT: FAIL\`.
S0/S1 Severity Rubric: FAIL ONLY on [S0] stop-ship bugs (secret exposure, an unreviewed push, silent data loss, temporal leakage), [S1] real bugs (a crash, a broken seam or spec item, missing or weakened tests), or an unmet locked acceptance-rubric item (when a rubric is listed above). Never FAIL on S2 polish or S3 sci-fi paranoia / style nitpicks.
If FAIL, list numbered concrete blockers only, each prefixed with \`[S0]\` or \`[S1]\`.
Inspector, Never Planner: never FAIL a build over non-functional wording, prose condensation, or style preferences when tests and brief contracts hold; block ONLY on real [S0]/[S1] defects, broken seams, weakened/tautological tests, or unmet locked rubric criteria.`;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-verdict-'));
    const verdictFile = path.join(tmp, 'verdict.md');
    let review;
    let reviewText = '';
    let codexConfigError = null;
    try {
      let codexArgs;
      try {
        codexArgs = buildCodexReviewerArgs({ target, repoRoot: root, verdictFile, modelReview });
      } catch (err) {
        codexConfigError = err.message;
      }
      if (codexConfigError) {
        review = { status: null, signal: null, stdout: '', stderr: '', error: Object.assign(new Error(codexConfigError), { code: 'ECODEXCONFIG' }) };
      } else {
        console.log(`REVIEW  ${B.codex} exec -s read-only (round ${round})`);
        // Strict allowlist env: the Reviewer never inherits host secrets (DB URLs, cloud/GitHub tokens, SSH agent, ...).
        review = runWithGroupWatchdog(B.codex, codexArgs, {
          cwd: target, env: scrubbedReviewerEnv(), input: reviewPrompt, timeoutMs: stepTimeoutMs, idleTimeoutMs, maxBuffer: MAX_BUFFER,
        });
      }
      // codex exec prints its `model: <slug>` banner on stderr/stdout; the -o verdict file holds only the final message.
      // The resolved slug it reports wins over the requested alias/default, so telemetry records what actually ran.
      effectiveModelReview = parseReportedModel(review.stderr) || parseReportedModel(review.stdout) || effectiveModelReview;
      try {
        reviewText = fs.readFileSync(verdictFile, 'utf8');
      } catch {
        reviewText = '';
      }
      if (!reviewText.trim()) reviewText = review.stdout ?? '';
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }

    if (review.error?.code === 'ECLEANUP' || review.error?.code === 'ETIMEDOUT') markTrigger('watchdog');
    // A failed post-review snapshot must never swallow the surviving-process warning: both facts land in ISSUE.
    const afterHash = snapshot(review.error?.code === 'ECLEANUP'
      ? 'watchdog could not confirm reviewer process group termination — stray process may still be active'
      : null);
    if (!afterHash) return recordRound({ stage: 'reviewer', outcome: 'ERROR', reasonCode: 'SNAPSHOT_ERROR' }) ?? finish(1);
    if (afterHash !== before) {
      markTrigger('reviewer_tamper');
      verdict = 'REVIEWER_TAMPER';
      tamperHashes = { before, after: afterHash };
      issue = review.error?.code === 'ECLEANUP'
        ? 'working tree changed during the read-only review AND watchdog could not confirm reviewer process group termination — stray process may still be active; run aborted, no PR'
        : 'working tree changed during the read-only review — run aborted, no PR';
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      return recordRound({ stage: 'reviewer', outcome: 'ERROR', reasonCode: 'REVIEWER_TAMPER', reviewedHash: afterHash }) ?? finish(1);
    }
    const postReviewHeadErr = checkHeadAndBranch();
    if (review.error?.code === 'ECLEANUP') {
      issue = `reviewer watchdog cleanup failed ${cleanupCauseLabel(review.error, { idleLabel, timeoutLabel })} — process group still alive; aborting retries${postReviewHeadErr ? ` · ${postReviewHeadErr}` : ''}`;
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      verdict = 'WATCHDOG_CLEANUP_FAILED';
      const halt = recordRound({ stage: 'reviewer', outcome: 'ERROR', reasonCode: 'WATCHDOG_CLEANUP_FAILED', reviewedHash: afterHash });
      if (halt) return halt;
      break;
    }
    if (postReviewHeadErr) {
      issue = postReviewHeadErr;
      lastBlockers = postReviewHeadErr;
      console.log(`FAIL    ${issue}`);
      verdict = 'BRANCH_INTEGRITY_FAILED';
      const halt = recordRound({ stage: 'reviewer', outcome: 'ERROR', reasonCode: 'BRANCH_INTEGRITY_FAILED', reviewedHash: afterHash });
      if (halt) return halt;
      break;
    }
    if (codexConfigError) {
      // Fail closed before Codex launched (project .codex/config.toml defines MCP servers / hooks, or is a symlink).
      issue = `reviewer not started: ${codexConfigError}`;
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      verdict = 'REVIEWER_ERROR';
      const halt = recordRound({ stage: 'reviewer', outcome: 'ERROR', reasonCode: 'REVIEWER_CONFIG_ERROR', reviewedHash: afterHash });
      if (halt) return halt;
      break;
    }
    if (review.error?.code === 'ETIMEDOUT') {
      const revIdle = review.error.timeoutKind === 'idle';
      issue = revIdle
        ? `reviewer timed out (idle — no output for ${idleLabel}) — killed by watchdog (treated as FAIL)`
        : `reviewer timed out after ${timeoutLabel} — killed by watchdog (treated as FAIL)`;
      lastFeedback = `### Reviewer timed out ${revIdle ? `(idle after ${idleLabel})` : `after ${timeoutLabel}`}\nKeep diff tight and deterministic.`;
      lastBlockers = issue;
      console.log(`FAIL    ${issue}`);
      if (last) verdict = 'NEEDS_HUMAN';
      const halt = recordRound({ stage: 'reviewer', outcome: 'ERROR', reasonCode: 'REVIEWER_TIMEOUT', reviewedHash: afterHash });
      if (halt) return halt;
      continue;
    }
    const parsedVerdict = review.error || review.status !== 0 ? null : parseVerdict(reviewText);
    lastReview = reviewText.trim();
    liveLines(lastReview.split(/\r?\n/).slice(0, 30).join('\n'), 30); // memory only: the next pulse runs after afterHash
    // Reviewer CLI/infra failure (spawn error, or non-zero exit with no parseable verdict): the Builder is not at fault,
    // so hard-stop instead of burning a paid Builder round on it.
    if (review.error || (review.status !== 0 && parseVerdict(reviewText) === null)) {
      const detail = errorSummary(review, reviewText);
      const safeDetail = errorSummary(review, reviewText, { mask: true });
      if (/model_not_found/i.test(detail || output(review))) reviewerModelNotFound = true;
      issue = `reviewer error (${review.error ? review.error.message : `exit ${review.status}`}, no parseable VERDICT)${detail ? `: ${detail}` : ''} — reviewer CLI failure, no Builder retry`;
      const attemptIssue = `reviewer error (${review.error ? maskAttemptText(review.error.message) : `exit ${review.status}`}, no parseable VERDICT)${safeDetail ? `: ${safeDetail}` : ''} — reviewer CLI failure, no Builder retry`;
      lastBlockers = truncate(output(review) || reviewText || issue, 2000);
      console.log(`FAIL    ${issue}`);
      verdict = 'REVIEWER_ERROR';
      const halt = recordRound({
        stage: 'reviewer', outcome: 'ERROR', reasonCode: 'REVIEWER_ERROR', reviewedHash: afterHash,
        attemptIssue, attemptBlockers: maskAttemptText(output(review) || reviewText || attemptIssue),
      });
      if (halt) return halt;
      break;
    }
    // Exit-0 response with no VERDICT that is an explicit model policy refusal: the Builder is not at fault, so stop
    // immediately instead of burning another paid Builder round on an unreviewable diff.
    if (!review.error && review.status === 0 && parsedVerdict === null && detectReviewerPolicyRefusal(reviewText)) {
      markTrigger('policy_refusal');
      reviewerPolicyRefusal = true;
      verdict = 'NEEDS_HUMAN';
      issue = 'reviewer policy refusal (no VERDICT) — stopped without burning a further Builder retry';
      lastBlockers = clipHead(reviewText, LOG_BLOCKERS_MAX) || issue;
      console.log(`FAIL    ${issue}`);
      const halt = recordRound({
        stage: 'reviewer', outcome: 'ERROR', reasonCode: 'REVIEWER_POLICY_REFUSAL', reviewedHash: afterHash,
        attemptBlockers: clipHead(maskAttemptText(reviewText), LOG_BLOCKERS_MAX) || issue,
      });
      if (halt) return halt;
      break;
    }
    if (parsedVerdict === 'PASS') {
      console.log('PASS    VERDICT: PASS');
      verdict = 'PASS';
      issue = null; // Round-1 blockers must never leak into a Round-2 PASS entry.
      lastBlockers = null;
      // Journaled later (flushPendingPass / finish): a write here would change the ignored-file hash the approval is bound to.
      pendingPassAttempt = {
        attemptNum: round, stage: 'reviewer', outcome: 'PASS', reasonCode: 'REVIEWER_PASS', reviewedHash: afterHash,
        chk: checkPassed, tst: testsPassed, mBuild: effectiveModelBuild, mReview: effectiveModelReview,
        attemptIssue: null, attemptBlockers: null, alerts: [...securityAlerts], radar: [...radarBlocked], startedAt: roundStarted,
      };
      try {
        const paths = new Set(porcelainEntries(root).flatMap((e) => e.paths));
        // Bind the exact reviewed bytes to a Git tree now (private temp index); re-hash so the tree is proven to match afterHash.
        let tree = null;
        if (wantPr || commitOnly) {
          tree = reviewedTreeHash(root, preReviewHead, paths);
          if (gitStatusAndDiffHash(root) !== afterHash) tree = null;
        }
        approved = { hash: afterHash, head: preReviewHead, paths, tree };
      } catch (err) {
        approved = null;
        verdict = 'SNAPSHOT_ERROR';
        issue = `could not bind the reviewed snapshot — ${err.message}`;
        lastBlockers = issue;
        console.log(`FAIL    ${issue}`);
        return finish(1);
      }
      break;
    }
    let attemptBlockers;
    let attemptIssue;
    if (parsedVerdict === 'FAIL') {
      issue = `reviewer FAIL: ${firstLine(lastReview.replace(/^[\s\S]*?VERDICT:\s*FAIL\**\s*/i, ''))}`;
      // Head-preserving: blockers #1, #2, #3 sit at the top of the review and must reach the Round-2 Builder intact.
      lastFeedback = `### Codex reviewer blockers\n${clipHead(lastReview, 6000)}`;
      lastBlockers = clipHead(lastReview, LOG_BLOCKERS_MAX);
      attemptBlockers = clipHead(maskAttemptText(lastReview), LOG_BLOCKERS_MAX);
    } else {
      const detail = errorSummary(review, reviewText);
      const safeDetail = errorSummary(review, reviewText, { mask: true });
      if (/model_not_found/i.test(detail || output(review))) reviewerModelNotFound = true;
      issue = `reviewer error (${review.error ? review.error.message : `exit ${review.status}`}, no parseable VERDICT)${detail ? `: ${detail}` : ''} — treated as FAIL`;
      attemptIssue = `reviewer error (${review.error ? maskAttemptText(review.error.message) : `exit ${review.status}`}, no parseable VERDICT)${safeDetail ? `: ${safeDetail}` : ''} — treated as FAIL`;
      lastFeedback = `### Reviewer error (treated as FAIL)\n${truncate(output(review) || reviewText)}`;
      lastBlockers = truncate(output(review) || reviewText || issue, 2000);
      attemptBlockers = maskAttemptText(output(review) || reviewText || attemptIssue);
    }
    console.log(`FAIL    ${issue}`);
    if (last) verdict = 'NEEDS_HUMAN';
    const halt = recordRound({
      stage: 'reviewer', outcome: parsedVerdict === 'FAIL' ? 'FAIL' : 'ERROR',
      reasonCode: parsedVerdict === 'FAIL' ? 'REVIEWER_FAIL' : 'REVIEWER_UNPARSEABLE', reviewedHash: afterHash, attemptIssue, attemptBlockers,
    });
    if (halt) return halt;
  }

  // Last gate before finish() / Step 4 (git status, git add/commit with hooks, push): Git metadata must be untouched.
  const finalGitTamper = gitTamperReason('before commit/push');
  if (finalGitTamper) return abortOnGitTamper(finalGitTamper);
  let entries;
  try {
    entries = porcelainEntries(root);
  } catch (err) {
    issue = err.message;
    lastBlockers = issue;
    return finish(1);
  }
  filesChanged = entries.length;
  if (verdict !== 'PASS') return finish(1);
  if (!wantPr && !commitOnly) return flushPendingPass() ?? finish(0);

  // 4. PASS-only commit (+ push + PR unless commitOnly)
  const prBranch = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  if (prBranch !== branch || FORBIDDEN_BRANCHES.includes(prBranch)) {
    issue = `refusing PR: on branch "${prBranch}", expected ${branch}`;
    lastBlockers = issue;
    return finish(1);
  }
  const blocked = entries.flatMap((e) => e.paths).filter(isSecretOrHandoff);
  if (blocked.length) {
    markTrigger('secret_guard');
    verdict = 'SECRET_GUARD_BLOCKED';
    issue = `change set contains .env/.handoff paths: ${blocked.join(', ')} — nothing staged, committed, or pushed`;
    lastBlockers = issue;
    return finish(1);
  }
  let unsafeAlias;
  try {
    unsafeAlias = [...new Set(entries.flatMap((e) => e.paths))].filter((p) => isHardLinkOrSymlinkAncestor(root, p));
  } catch (err) {
    approved = null;
    verdict = 'SNAPSHOT_ERROR';
    issue = `hard-link / symlink scan incomplete — ${err.message}`;
    lastBlockers = issue;
    return finish(1);
  }
  if (unsafeAlias.length) {
    markTrigger('secret_guard');
    verdict = 'SECRET_GUARD_BLOCKED';
    issue = `change set contains hard-linked or symlink-ancestor path(s) (possible secret alias): ${unsafeAlias.join(', ')} — nothing staged, committed, or pushed`;
    lastBlockers = issue;
    return finish(1);
  }
  const step = (label, res) => {
    if (res.error || res.status !== 0) {
      issue = `${label} failed: ${firstLine(res.stderr || res.error?.message)}`;
      lastBlockers = issue;
      return false;
    }
    return true;
  };
  // Bind the PR to exactly the state Codex approved.
  const changed = (why) => {
    verdict = 'APPROVED_STATE_CHANGED';
    issue = `${why} — nothing committed or pushed`;
    lastBlockers = issue;
    return finish(1);
  };
  let nowHash;
  try {
    nowHash = gitStatusAndDiffHash(root);
  } catch (err) {
    verdict = 'SNAPSHOT_ERROR';
    issue = `incomplete pre-PR snapshot — ${err.message}`;
    lastBlockers = issue;
    return finish(1);
  }
  if (nowHash !== approved.hash) return changed('working tree differs from the state Codex approved');
  if (git(root, ['rev-parse', 'HEAD']).stdout.trim() !== approved.head) return changed('HEAD moved since the Codex review');
  const preCommitHidden = checkHiddenTrackedRound();
  if (preCommitHidden.violations.length) {
    markTrigger('hidden_file_guard');
    return changed(`hidden tracked-file guard blocked (${preCommitHidden.violations.length}): ${preCommitHidden.violations.join('; ')}`);
  }
  if (entries.length && !approved.tree) return changed('could not bind the reviewed snapshot to a Git tree');
  // Every approval check has passed: journal the PASS now, before any staging, commit, push, or PR (empty change sets too).
  const passHalt = flushPendingPass();
  if (passHalt) return passHalt;
  if (entries.length) {
    const paths = [...new Set(entries.flatMap((e) => e.paths))];
    if (!step('git add', git(root, ['--literal-pathspecs', 'add', '-A', '-f', '--', ...paths]))) return finish(1);
    const staged = git(root, ['diff', '--cached', '--name-only', '-z']);
    if (!step('git diff --cached', staged)) return finish(1);
    const bad = staged.stdout.split('\0').filter(Boolean).filter((p) => isSecretOrHandoff(p) || !approved.paths.has(p));
    if (bad.length) {
      git(root, ['--literal-pathspecs', 'reset', '-q', '--', ...paths]);
      return changed(`staged paths outside the approved set or protected: ${bad.join(', ')} (unstaged again)`);
    }
    // Bind the commit to the exact reviewed bytes (tree captured at Codex PASS): bytes changed after review, or a
    // pre-commit hook that rewrites + re-stages files, must never be committed or pushed.
    const expectedTree = approved.tree; // proven non-null above, before anything was staged
    const tree = git(root, ['write-tree']);
    if (!step('git write-tree', tree)) return finish(1);
    if (tree.stdout.trim() !== expectedTree) {
      git(root, ['--literal-pathspecs', 'reset', '-q', '--', ...paths]);
      return changed('staged bytes differ from the reviewed snapshot (unstaged again)');
    }
    const postStageHidden = checkHiddenTrackedRound();
    if (postStageHidden.violations.length) {
      markTrigger('hidden_file_guard');
      const rst = git(root, ['--literal-pathspecs', 'reset', '-q', '--', ...paths]);
      const cleanup = rst.error || rst.status !== 0
        ? `unstage reset FAILED: ${firstLine(rst.stderr || rst.error?.message) || `exit ${rst.status}`}`
        : 'unstaged again';
      return changed(`hidden tracked-file guard blocked after staging (${postStageHidden.violations.length}): ${postStageHidden.violations.join('; ')} (${cleanup})`);
    }
    if (!step('git commit', git(root, ['commit', '-m', title]))) return finish(1);
    createdCommitSha = git(root, ['rev-parse', 'HEAD']).stdout.trim() || null;
    // Verify BOTH tree and parent against that exact full commit SHA (never a second mutable `HEAD` lookup).
    const actualTree = createdCommitSha ? git(root, ['rev-parse', `${createdCommitSha}^{tree}`]).stdout.trim() : '';
    const actualParent = createdCommitSha ? git(root, ['rev-parse', `${createdCommitSha}^`]).stdout.trim() : '';
    if (!createdCommitSha || !expectedTree || actualTree !== expectedTree || actualParent !== approved.head) {
      verdict = 'APPROVED_STATE_CHANGED';
      issue = actualTree !== expectedTree
        ? 'committed tree differs from approved bytes (pre-commit hook modified files after review) — aborting push'
        : 'committed parent differs from reviewed HEAD — aborting push';
      lastBlockers = issue;
      return finish(1);
    }
  }
  const verifiedSha = createdCommitSha || approved.head;
  if (commitOnly) {
    // Receipt only for a commit THIS step created — a no-op PASS never borrows the pre-existing HEAD.
    commitSha = createdCommitSha ? createdCommitSha.slice(0, 7) : null;
    return finish(0);
  }
  // Re-check right before pushing: the PR may have been merged/closed (or origin repointed) while the run was working.
  const pushGuard = checkBranchPrPushGuard(root, branch);
  if (!pushGuard.ok) {
    markTrigger('push_guard');
    pushGuardClosedBranch = Boolean(pushGuard.closedBranch);
    issue = lastBlockers = pushGuard.error;
    console.error(`ERROR  ${pushGuard.error}`);
    return finish(1);
  }
  // Push the exact verified full commit SHA (not the mutable branch ref) so a concurrent branch update cannot ship unreviewed commits.
  const push = git(root, ['push', 'origin', `${verifiedSha}:refs/heads/${branch}`]);
  if (!step('git push', push)) {
    if (isGitAuthError(push.stderr || push.stdout || '')) issue = lastBlockers = `${issue} ${GIT_AUTH_HINT}`;
    return finish(1);
  }
  const primaryRepo = !pushGuard.skipped && pushGuard.checkedRepos.length > 0 ? pushGuard.checkedRepos[0] : null;
  const existingOpenPr = primaryRepo ? pushGuard.openPrs.find((p) => p.repo === primaryRepo) : null;
  if (existingOpenPr) {
    prUrl = existingOpenPr.prUrl;
    console.log(`PR      updated existing open PR ${prUrl}`);
    return finish(0);
  }
  const prBody = formatTwoLayerPrBody({
    learningSection: `## 30-Second Learning Card\n${learningCard ? formatLearningCard(learningCard) : '_No Learning Card markers emitted._'}`,
    securityWatch: securityAlerts.length ? `### Security Watch\n${securityAlerts.map((a) => `- ${a}`).join('\n')}` : '',
    receipts: [
      `- [${checkPassed ? 'x' : ' '}] Repo hygiene check ${checkPassed ? 'passed' : 'failed'}`,
      ...(testCmd ? [`- [${testsPassed ? 'x' : ' '}] Automated test suite ${testsPassed ? 'passed' : 'failed'}`] : []),
      `- [x] Independent Single-Pass Review passed (round ${rounds}/${maxRounds})`,
    ],
    technicalSpec: `**GOAL:** ${briefTitle(brief) || title}
**NOW:** Builder (claude) changes on \`${branch}\` — ${filesChanged} file(s), ${rounds}/${maxRounds} round(s).
**VERIFICATION:** \`project000 check\` ${checkPassed ? 'PASS' : 'FAIL'}${testCmd ? ` · \`${testCmd}\` ${testsPassed ? 'PASS' : 'FAIL'}` : ''} · sandbox \`${adapter.name}\`
**CODEX VERDICT:** VERDICT: PASS (read-only review, round ${rounds})

### Files Changed
${formatFilesChangedList([...approved.paths].sort())}`,
    footer: 'Opened by `project000 run` — Owner gives the final merge GO.',
  });
  const ghCreateEnv = hardenedGhEnv();
  if (primaryRepo) {
    // An ambient GH_REPO / GH_HOST must never redirect the PR away from the verified repository.
    for (const k of Object.keys(ghCreateEnv)) {
      if (/^GH_(?:REPO|HOST)$/i.test(k)) delete ghCreateEnv[k];
    }
  }
  const prArgs = ['pr', 'create', ...(primaryRepo ? ['--repo', `github.com/${primaryRepo}`] : []), '--title', title, '--body', prBody, '--head', branch];
  const pr = spawnSync(B.gh, prArgs, {
    cwd: root, encoding: 'utf8', env: ghCreateEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
  });
  if (!step('gh pr create', pr)) return finish(1);
  prUrl = pr.stdout.trim().split('\n').filter(Boolean).pop() ?? null;
  return finish(0);
  } finally {
    stopSleepGuard();
  }
}

const ARCHIVE_BRIEF_MAX_BYTES = 1024 * 1024;
const ARCHIVE_LOG_MAX_BYTES = 16 * 1024 * 1024;

// Bytes of a regular, non-symlink file (opened O_NOFOLLOW, size-capped), or null when absent / unsafe / too large.
function readRegularNoFollow(file, max) {
  const st = lstatOrNull(file);
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size > max) return null;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const fst = fs.fstatSync(fd);
    return fst.isFile() && fst.size <= max ? fs.readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Sync's view of runs.jsonl, parsed ONCE: { ok: true, byBranch: Map(branch → newest receipt), malformedCount }
// when the log is absent or readable, or { ok: false } when it EXISTS but cannot be read safely (symlink / oversized /
// not a file) — "unknown", never "no runs". byBranch holds the NEWEST receipt of ANY kind, preflight rejections
// (QUEUE_BRIEF_CHANGED) included: a newer rejection is unresolved state that protects the branch from pruning, and
// receiptMatchesBrief never lets it close a brief. A line that is not JSON, or an object that is not a receipt (no
// non-empty string `verdict`, or a `branch` that is neither null nor a non-empty string) counts as malformed.
// Callers must fail safe when !ok or malformedCount > 0.
export function isReceiptShape(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  if (typeof r.verdict !== 'string' || !r.verdict.trim()) return false;
  return r.branch === null || r.branch === undefined ? r.verdict === 'QUEUE_BRIEF_CHANGED' : typeof r.branch === 'string' && r.branch.trim() !== '';
}

export function syncRunLog(root) {
  let logFile;
  try {
    ({ logFile } = validateHandoffPaths(root));
  } catch {
    return { ok: false };
  }
  if (!lstatOrNull(logFile)) return { ok: true, byBranch: new Map(), malformedCount: 0 };
  const buf = readRegularNoFollow(logFile, ARCHIVE_LOG_MAX_BYTES);
  if (!buf) return { ok: false };
  const byBranch = new Map();
  let malformedCount = 0;
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      malformedCount++;
      continue;
    }
    if (!isReceiptShape(r)) {
      malformedCount++;
      continue;
    }
    if (typeof r.branch === 'string') byBranch.set(r.branch, r);
  }
  return { ok: true, byBranch, malformedCount };
}

// Branches with a parked `queue --on-fail stash` WIP, from `git stash list --format=%gs` subjects
// (`On <branch>: project000-queue:<branch>:<run-id>`). Git branch names can never contain ':' or whitespace.
export function queueStashBranches(stashSubjects) {
  const out = new Set();
  for (const line of String(stashSubjects ?? '').split('\n')) {
    const m = /project000-queue:([^:\s]+):/.exec(line);
    if (m) out.add(m[1]);
  }
  return out;
}

// Brief-identity closure rule shared by `sync` and Studio. A receipt closes a brief only when it ran THESE bytes:
// a receipt with `brief_sha256` must equal the brief's SHA-256; a legacy receipt (field genuinely ABSENT — an explicit
// null means "fingerprint unknown", never legacy) must name builder.md and be logged at or after the brief's last
// modification (no grace window). Anything else is ambiguous → not closed.
export function receiptMatchesBrief(run, briefSha, briefMtimeMs) {
  if (!run || typeof run !== 'object' || run.verdict === 'QUEUE_BRIEF_CHANGED' || typeof briefSha !== 'string') return false;
  if (Object.prototype.hasOwnProperty.call(run, 'brief_sha256')) {
    return typeof run.brief_sha256 === 'string' && run.brief_sha256 !== '' && run.brief_sha256.toLowerCase() === briefSha.toLowerCase();
  }
  if (run.brief !== 'builder.md') return false;
  const ts = Date.parse(run.timestamp);
  return Number.isFinite(ts) && Number.isFinite(briefMtimeMs) && briefMtimeMs <= ts;
}

// `- **Label:** value` from a plan card's metadata header (above the first `## ` heading), or null.
function planCardMeta(text, label) {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => /^##\s/.test(l.trim()));
  const prefix = `- **${label}:**`;
  const line = (first === -1 ? lines : lines.slice(0, first)).find((l) => l.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length).trim();
}

const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Default fs operations for the brief archive. archiveClosedBriefWithOps accepts overrides so tests can inject
// concurrent replacement, destination collisions, and removal failures deterministically.
const ARCHIVE_FS_OPS = {
  openSync: (...a) => fs.openSync(...a),
  fstatSync: (...a) => fs.fstatSync(...a),
  readFileSync: (...a) => fs.readFileSync(...a),
  writeFileSync: (...a) => fs.writeFileSync(...a),
  fsyncSync: (...a) => fs.fsyncSync(...a),
  closeSync: (...a) => fs.closeSync(...a),
  unlinkSync: (...a) => fs.unlinkSync(...a),
  renameSync: (...a) => fs.renameSync(...a),
  linkSync: (...a) => fs.linkSync(...a),
  mkdirSync: (...a) => fs.mkdirSync(...a),
};

// Exact identity of a regular, non-symlink file read through one O_NOFOLLOW fd: { buf, dev, ino, size, mtimeMs, sha }.
// null when absent / unsafe / larger than max.
function snapshotNoFollow(f, file, max) {
  let fd;
  try {
    fd = f.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const st = f.fstatSync(fd);
    if (!st.isFile() || st.size > max) return null;
    const buf = f.readFileSync(fd);
    if (buf.length !== st.size) return null; // being written right now: identity unknown
    return { buf, dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, sha: sha256Hex(buf) };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        f.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

const sameFileIdentity = (a, b) => Boolean(a && b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.sha === b.sha);

// Exclusive create (O_CREAT | O_EXCL | O_NOFOLLOW, 0600) + write + fsync. Throws EEXIST rather than ever clobbering.
// Returns the created file's { dev, ino }; an error after the create carries it as err.createdId.
function writeExclusive(f, file, buf) {
  const fd = f.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o600);
  let id = null;
  try {
    const st = f.fstatSync(fd);
    id = { dev: st.dev, ino: st.ino };
    f.writeFileSync(fd, buf);
    f.fsyncSync(fd);
    return id;
  } catch (err) {
    if (id && err && typeof err === 'object') err.createdId = id;
    throw err;
  } finally {
    f.closeSync(fd);
  }
}

// Removes `file` ONLY while it is still the exact file described by `own` ({ dev, ino, size, sha }; dev+ino only with
// inodeOnly). The file is first claimed by renaming it to a private sibling name, so whatever is re-checked is exactly
// what gets unlinked; a file that turns out not to be ours is linked back without clobbering. Never throws.
// → { status: 'removed' | 'not-ours' | 'gone' | 'error', at: path the file now lives at (null if removed/gone),
//     leftover: extra hard link left at the claim path (or null), why }
function removeIfOwned(f, file, own, max, { inodeOnly = false } = {}) {
  const claim = path.join(path.dirname(file), `.archive-claim.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    f.renameSync(file, claim);
  } catch (err) {
    return err?.code === 'ENOENT'
      ? { status: 'gone', at: null, leftover: null, why: 'no longer present' }
      : { status: 'error', at: file, leftover: null, why: firstLine(err?.message ?? String(err)) };
  }
  // Put the claimed file back at its path (link = no-clobber), then drop the claim name.
  const putBack = (status, why) => {
    try {
      f.linkSync(claim, file);
    } catch {
      return { status, at: claim, leftover: null, why }; // another file now occupies the path: keep ours at the claim
    }
    try {
      f.unlinkSync(claim);
      return { status, at: file, leftover: null, why };
    } catch {
      return { status, at: file, leftover: claim, why };
    }
  };
  let mine;
  if (inodeOnly) {
    let st = null;
    try {
      st = lstatOrNull(claim);
    } catch {
      st = null;
    }
    mine = Boolean(st && st.isFile() && st.dev === own.dev && st.ino === own.ino);
  } else {
    mine = sameFileIdentity(snapshotNoFollow(f, claim, max), own);
  }
  if (!mine) return putBack('not-ours', 'replaced concurrently');
  try {
    f.unlinkSync(claim);
    return { status: 'removed', at: null, leftover: null, why: null };
  } catch (err) {
    return putBack('error', firstLine(err?.message ?? String(err)));
  }
}

// `sync` stale-brief cleanup (see archiveClosedBriefWithOps). Never throws past syncRepo's catch.
function archiveClosedBrief(root, base, prunedBranches, opts) {
  return archiveClosedBriefWithOps(root, base, prunedBranches, opts);
}

// Moves .handoff/builder.md (+ the plan-review.md whose `Brief SHA-256` equals it) into .handoff/archive/ ONLY with
// positive closure evidence bound to the brief's exact bytes: the newest non-preflight receipt for its branch must have
// run THIS brief (receiptMatchesBrief), and its branch was pruned by this sync, is gone locally, or PASSed and is merged.
// A fresh, never-run, re-used-branch, stashed, or ambiguous brief is never archived; an unreadable/malformed run log or
// unknown stash list archives nothing. Every source and destination must be gitignored + untracked; runs.jsonl /
// plan-reviews.jsonl / cycles.json / garden.md are never touched.
// Data-safety protocol (never removes content it did not capture, never overwrites):
//   1. capture each file's exact preflight bytes into a NEW archive file (O_CREAT|O_EXCL|O_NOFOLLOW, fsynced);
//   2. re-verify every source in place (dev, ino, size, sha256) — any change: stop. A copy is deleted only when its
//      source again holds the captured bytes (a pure duplicate) AND it is still the very file we created (claimed by
//      rename + identity re-check); the copy of a source that changed is the only copy of its old bytes and is kept;
//   3. claim each source by renaming it to a private temp name, re-verify the claimed file, then unlink it. A claimed
//      file that is not the captured one is linked back (no-clobber). If a later removal fails, every removed original
//      is restored with an exclusive create (a newly written brief at that path is never clobbered) and the outcome
//      is logged explicitly: "rolled back" ONLY when every original is provably back in place, otherwise "partial"
//      naming every surviving path (archive copy, claim path, or leftover extra link).
// opts: { runLog, stashedBranches, ops, hooks: { afterCapture, beforeRemove(kind) } } — ops/hooks exist for tests only.
export function archiveClosedBriefWithOps(root, base, prunedBranches = [], { runLog = syncRunLog(root), stashedBranches = new Set(), ops = {}, hooks = {} } = {}) {
  const f = { ...ARCHIVE_FS_OPS, ...ops };
  const { handoffDir } = validateHandoffPaths(root);
  if (!lstatOrNull(handoffDir)) return { archived: false, reason: 'no .handoff' };
  const briefFile = path.join(handoffDir, 'builder.md');
  const briefSnap = snapshotNoFollow(f, briefFile, ARCHIVE_BRIEF_MAX_BYTES);
  if (!briefSnap) return { archived: false, reason: 'no brief' };
  let briefBranch = null;
  try {
    briefBranch = parseBriefFrontmatter(briefSnap.buf.toString('utf8'), 'builder.md').meta.branch;
  } catch {
    return { archived: false, reason: 'malformed brief' }; // malformed frontmatter: no branch evidence
  }
  if (typeof briefBranch !== 'string' || !briefBranch.trim() || briefBranch === base) return { archived: false, reason: 'no branch' };
  if (!runLog?.ok || runLog.malformedCount > 0) {
    console.log(`INFO   Brief archive skipped (run log ${runLog?.ok ? `has ${runLog.malformedCount} malformed line(s)` : 'unreadable'}) — nothing was moved`);
    return { archived: false, reason: 'run log' };
  }
  if (!stashedBranches || stashedBranches.has(briefBranch)) return { archived: false, reason: 'stashed' };
  const latest = runLog.byBranch.get(briefBranch) ?? null;
  // Fresh unrun brief, or a receipt for DIFFERENT bytes on a re-used branch name: never closure evidence.
  if (!receiptMatchesBrief(latest, briefSnap.sha, briefSnap.mtimeMs)) return { archived: false, reason: 'no matching run' };
  let reason = prunedBranches.includes(briefBranch) ? 'pruned' : null;
  if (!reason) {
    const lb = git(root, ['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/']);
    if (lb.error || lb.status !== 0) return { archived: false, reason: 'git' };
    const local = lb.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!local.length) return { archived: false, reason: 'git' }; // never fail-close into "everything is gone"
    if (!local.includes(briefBranch)) reason = 'no longer local';
    else if (passReachedBase(root, base, briefBranch, latest)) reason = `merged into ${base}`;
  }
  if (!reason) return { archived: false, reason: 'open' };

  const s = new Date().toISOString();
  const stamp = `${s.slice(0, 4)}${s.slice(5, 7)}${s.slice(8, 10)}-${s.slice(11, 13)}${s.slice(14, 16)}${s.slice(17, 19)}`;
  const slug = briefBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'brief';
  const archiveDir = path.join(handoffDir, 'archive');
  const aStat = lstatOrNull(archiveDir);
  if (aStat && (aStat.isSymbolicLink() || !aStat.isDirectory())) {
    console.log('INFO   Brief archive skipped: .handoff/archive is a symlink or not a directory');
    return { archived: false, reason: 'archive dir' };
  }
  const taken = new Set();
  const freeName = (kind) => {
    for (let n = 1; n <= 100; n++) {
      const name = `${stamp}-${slug}${n > 1 ? `-${n}` : ''}-${kind}.md`;
      if (!taken.has(name) && !lstatOrNull(path.join(archiveDir, name))) {
        taken.add(name);
        return name;
      }
    }
    return null;
  };
  const rel = (...p) => path.join('.handoff', ...p);
  const briefName = freeName('builder');
  if (!briefName) return { archived: false, reason: 'no free archive name' };
  const blocked = handoffWriteBlocker(root, [rel('builder.md'), rel('archive', briefName)]);
  if (blocked) {
    console.log(`INFO   Brief archive skipped (${blocked}) — nothing was moved`);
    return { archived: false, reason: blocked };
  }
  const items = [{ kind: 'builder', src: briefFile, srcRel: rel('builder.md'), name: briefName, snap: briefSnap, max: ARCHIVE_BRIEF_MAX_BYTES }];

  // The plan card travels with the brief ONLY when its recorded `Brief SHA-256` is exactly this brief (never by branch).
  const planFile = path.join(handoffDir, 'plan-review.md');
  const planSnap = snapshotNoFollow(f, planFile, PLAN_REVIEW_MAX_BYTES);
  if (planSnap && (planCardMeta(planSnap.buf.toString('utf8'), 'Brief SHA-256') ?? '').toLowerCase() === briefSnap.sha) {
    const planName = freeName('plan-review');
    const planBlocked = planName ? handoffWriteBlocker(root, [rel('plan-review.md'), rel('archive', planName)]) : 'no free archive name';
    // All-or-nothing: if the matching plan card cannot be archived safely, the brief stays too (no partial move).
    if (planBlocked) {
      console.log(`INFO   Brief archive skipped (plan card: ${planBlocked}) — nothing was moved`);
      return { archived: false, reason: planBlocked };
    }
    items.push({ kind: 'plan-review', src: planFile, srcRel: rel('plan-review.md'), name: planName, snap: planSnap, max: PLAN_REVIEW_MAX_BYTES });
  }

  if (!aStat) f.mkdirSync(archiveDir, { mode: 0o700 });
  const made = lstatOrNull(archiveDir);
  if (!made || made.isSymbolicLink() || !made.isDirectory()) throw new Error('.handoff/archive is not a real directory');

  // Step 1 — capture: exact preflight bytes into brand-new archive files (never overwriting anything).
  const created = [];
  // Cleanup shared by every abort path. An archive copy is deleted ONLY when (a) its source again holds exactly the
  // captured bytes (so the copy is a pure duplicate) and (b) the copy is still the very file we created (claimed by
  // rename + dev/ino/size/sha256 re-check — a file another writer put at that name is never deleted). A copy whose
  // source no longer holds the captured bytes is the ONLY remaining copy of them and is kept. Returns notes to log.
  const settleCopies = (unrestored = new Set()) => {
    const notes = [];
    for (const it of created) {
      const copy = path.join(archiveDir, it.name);
      const copyRel = rel('archive', it.name);
      const srcNow = snapshotNoFollow(f, it.src, it.max);
      if (srcNow && srcNow.sha === it.snap.sha) {
        const r = removeIfOwned(f, copy, it.copyId, it.max);
        if (r.status === 'error') notes.push(`a duplicate copy of ${it.srcRel} remains at ${copyRel} (${r.why})`);
        if (r.at && r.at !== copy) notes.push(`a file another writer put at ${copyRel} is preserved at ${rel('archive', path.basename(r.at))}`);
        if (r.leftover) notes.push(`an extra link to ${copyRel} remains at ${rel('archive', path.basename(r.leftover))}`);
        continue;
      }
      const copyNow = snapshotNoFollow(f, copy, it.max);
      if (!copyNow || copyNow.sha !== it.snap.sha) {
        notes.push(`${it.srcRel} changed concurrently and its archive copy ${copyRel} was replaced by another writer — its previous bytes could not be preserved`);
      } else if (unrestored.has(it)) {
        notes.push(`${it.srcRel} could not be restored (a new file now exists there) — its previous bytes are kept at ${copyRel}`);
      } else {
        notes.push(`${it.srcRel} ${srcNow ? 'changed concurrently' : 'is no longer in place'} — its previous bytes are kept at ${copyRel}`);
      }
    }
    return notes;
  };
  for (const it of items) {
    const dest = path.join(archiveDir, it.name);
    try {
      it.copyId = { ...writeExclusive(f, dest, it.snap.buf), size: it.snap.size, sha: it.snap.sha };
    } catch (err) {
      // EEXIST: someone created that destination meanwhile — it is not ours, so it is left untouched. Any other error
      // after O_EXCL succeeded leaves a partial file WE created: removed only while it is still that same inode.
      if (err.code !== 'EEXIST' && err.createdId) removeIfOwned(f, dest, err.createdId, it.max, { inodeOnly: true });
      const notes = settleCopies();
      console.log(`INFO   Brief archive skipped (${err.code === 'EEXIST' ? `${rel('archive', it.name)} already exists` : firstLine(err.message)}) — nothing was moved`);
      for (const n of notes) console.log(`INFO   ${n}`);
      return { archived: false, reason: 'capture failed' };
    }
    created.push(it);
  }
  hooks.afterCapture?.();

  // Step 2 — verify every source in place still holds the captured bytes AND every secured archive destination
  // still holds our exact copy before removing any source (a concurrently replaced destination would lose the brief).
  for (const it of items) {
    if (!sameFileIdentity(snapshotNoFollow(f, it.src, it.max), it.snap)) {
      const notes = settleCopies();
      console.log('INFO   Brief archive skipped (source changed concurrently) — nothing was removed');
      for (const n of notes) console.log(`INFO   ${n}`);
      return { archived: false, reason: 'source changed', kept: notes };
    }
  }
  for (const it of items) {
    const dest = path.join(archiveDir, it.name);
    if (!sameFileIdentity(snapshotNoFollow(f, dest, it.max), it.copyId)) {
      const notes = settleCopies();
      console.log('INFO   Brief archive skipped (archive destination changed concurrently) — nothing was removed');
      for (const n of notes) console.log(`INFO   ${n}`);
      return { archived: false, reason: 'destination changed', kept: notes };
    }
  }

  // Step 3 — claim (rename to a private name), re-verify the claimed file, then remove it.
  const removed = [];
  let failure = null;
  const stuck = []; // files left somewhere other than their original path (always reported, never "fully restored")
  for (const it of items) {
    hooks.beforeRemove?.(it.kind);
    const dest = path.join(archiveDir, it.name);
    if (!sameFileIdentity(snapshotNoFollow(f, dest, it.max), it.copyId)) {
      failure = `${rel('archive', it.name)} changed concurrently`;
      break;
    }
    const r = removeIfOwned(f, it.src, it.snap, it.max);
    if (r.status === 'removed') {
      removed.push(it);
      continue;
    }
    failure = r.status === 'not-ours' ? `${it.srcRel} changed concurrently` : `${it.srcRel}: ${r.why}`;
    if (r.at && r.at !== it.src) {
      stuck.push(r.status === 'not-ours'
        ? `the file that replaced ${it.srcRel} could not be put back (another file exists there) — it is preserved at ${rel(path.basename(r.at))}`
        : `${it.srcRel} could not be returned to its path — the original is preserved at ${rel(path.basename(r.at))}`);
    }
    if (r.leftover) stuck.push(`${it.srcRel} is back in place, but an extra link to it remains at ${rel(path.basename(r.leftover))}`);
    break;
  }

  if (!failure) {
    for (const it of items) {
      const why = it.kind === 'builder' ? ` (${briefBranch} ${reason})` : '';
      console.log(`ARCHIVE  ${it.srcRel} → ${rel('archive', it.name)}${why}`);
    }
    return { archived: true, reason, files: items.map((it) => it.name) };
  }

  // Rollback: every original already removed is restored from the captured bytes with an exclusive create, so a file
  // written at that path meanwhile is never clobbered (its archive copy is then kept as the only copy of the old bytes).
  const unrestored = new Set();
  for (const it of removed) {
    try {
      writeExclusive(f, it.src, it.snap.buf);
    } catch {
      unrestored.add(it);
    }
  }
  // Copies are discarded only where the original bytes are provably back at their path; everything else is reported.
  const issues = [...stuck, ...settleCopies(unrestored)];
  if (!issues.length) {
    console.log(`INFO   Brief archive rolled back (${failure}) — every original is back in place`);
    return { archived: false, reason: 'rolled back' };
  }
  for (const n of issues) console.log(`WARN   Brief archive partial (${failure}): ${n}`);
  return { archived: false, reason: 'partial', partial: issues };
}

// Proof that a PASS receipt's work reached <base>: its commit_sha is an ancestor of refs/heads/<base>. A legacy receipt
// with no commit_sha field falls back to "the branch is merged AND its tip is not base HEAD" (real commits merged).
// A PASS with commit_sha null (nothing committed) is never a merge.
function passReachedBase(root, base, branch, run) {
  if (run?.verdict !== 'PASS') return false;
  if (typeof run.commit_sha === 'string') {
    if (!/^[0-9a-f]{7,64}$/i.test(run.commit_sha)) return false;
    const a = git(root, ['merge-base', '--is-ancestor', run.commit_sha, `refs/heads/${base}`]);
    return !a.error && a.status === 0;
  }
  if (run.commit_sha !== undefined) return false;
  const mg = git(root, ['for-each-ref', `--merged=refs/heads/${base}`, '--format=%(refname:strip=2)%09%(objectname)', 'refs/heads/']);
  const tip = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}`]);
  if (mg.error || mg.status !== 0 || tip.error || tip.status !== 0) return false;
  const row = mg.stdout.split('\n').map((l) => l.trim().split('\t')).find(([n]) => n === branch);
  return Boolean(row && row[1] && row[1] !== tip.stdout.trim());
}

// `project000 sync`: fetch origin, fast-forward <base> (main/master), switch onto it, safely prune merged branches.
export function syncRepo(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { 'no-prune': { type: 'boolean' } } });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) return fail('sync takes at most one [target-dir]. See --help.');
  const target = path.resolve(positionals[0] ?? '.');
  const tStat = lstatOrNull(target);
  if (tStat?.isSymbolicLink()) return fail(`target is a symlink (refusing to follow): ${target}`);
  if (!tStat?.isDirectory()) return fail(`target is not a directory: ${target}`);
  const wt = git(target, ['rev-parse', '--is-inside-work-tree']);
  if (wt.error || wt.status !== 0 || wt.stdout.trim() !== 'true') return fail(`target is not inside a Git work tree: ${target}`);
  const root = git(target, ['rev-parse', '--show-toplevel']).stdout.trim();
  if (!root || fs.realpathSync(root) !== fs.realpathSync(target)) {
    return fail(`sync requires the repository root, not a subdirectory: ${target} (repo root: ${root})`);
  }
  const dirty = git(root, ['status', '--porcelain']);
  if (dirty.error || dirty.status !== 0) return fail(`git status failed: ${firstLine(dirty.stderr)}`);
  if (dirty.stdout.trim()) return fail(`uncommitted changes exist in ${root}. Commit/stash them before sync.`);
  const base = detectBase(root);
  if (!base) return fail(`no local main or master branch found in ${root}.`);

  if (hasOrigin(root)) {
    const fetch = git(root, ['fetch', '--prune', 'origin']);
    if (fetch.error || fetch.status !== 0) return fail(`git fetch --prune origin failed: ${firstLine(fetch.stderr || fetch.error?.message)}`);
  }
  // Full ref compare: `--short` can print `heads/<base>` when a tag shares the base branch's name.
  if (git(root, ['symbolic-ref', '-q', 'HEAD']).stdout.trim() !== `refs/heads/${base}`) {
    const co = git(root, ['checkout', base]);
    if (co.error || co.status !== 0) return fail(`git checkout ${base} failed: ${firstLine(co.stderr || co.error?.message)}`);
  }
  if (hasRef(root, `refs/remotes/origin/${base}`)) {
    const pull = git(root, ['pull', '--ff-only', 'origin', base]);
    if (pull.error || pull.status !== 0) {
      return fail(`git pull --ff-only origin ${base} failed (diverged? nothing was reset or merged): ${firstLine(pull.stderr || pull.error?.message)}`);
    }
  }

  const prunedBranches = []; // pruned AND counts as brief-closure evidence
  let prunedCount = 0;
  // Read ONCE: runs.jsonl ({ ok, byBranch, malformedCount }) and the parked queue stashes (null = unknown).
  const runLog = syncRunLog(root);
  const stashList = git(root, ['stash', 'list', '--format=%gs']);
  const stashedBranches = stashList.error || stashList.status !== 0 ? null : queueStashBranches(stashList.stdout);
  if (!values['no-prune']) {
    // %(refname:strip=2): exact branch names (`refname:short` can print `heads/<name>` when a tag shares the name).
    // Qualify `refs/heads/${base}` so a same-named tag pointing to unmerged work can never make a branch look merged.
    const merged = git(root, ['branch', '--merged', `refs/heads/${base}`, '--format=%(refname:strip=2)']);
    if (merged.error || merged.status !== 0) return fail(`git branch --merged refs/heads/${base} failed: ${firstLine(merged.stderr)}`);
    // "Merged" is often vacuous: a failed run whose WIP was parked by `queue --on-fail stash` leaves its branch at the
    // old base tip, which stays an ancestor of <base> forever — even after main advances. Unresolved work (newest run
    // not a PASS, or a parked queue stash) is therefore ALWAYS kept, regardless of where base moved. An unreadable or
    // malformed run log, or an unreadable stash list, keeps every candidate (fail-safe: never delete on missing evidence).
    const baseTip = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}`]);
    const baseSha = !baseTip.error && baseTip.status === 0 ? baseTip.stdout.trim() : '';
    for (const name of merged.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (['main', 'master', base].includes(name)) continue;
      const tip = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]);
      const tipSha = !tip.error && tip.status === 0 ? tip.stdout.trim() : '';
      const atBase = !baseSha || !tipSha || tipSha === baseSha; // unknown counts as at-base (protective)
      let keep = null;
      if (!runLog.ok) keep = 'run log unreadable';
      else if (runLog.malformedCount > 0) keep = `run log has ${runLog.malformedCount} malformed line(s)`;
      else if (!stashedBranches) keep = 'stash list unreadable';
      else if (stashedBranches.has(name)) keep = 'parked queue stash (unresolved work)';
      const latest = runLog.ok ? runLog.byBranch.get(name) ?? null : null;
      if (!keep && latest && latest.verdict !== 'PASS') keep = `unresolved ${latest.verdict || 'non-PASS'} run`;
      if (!keep && !latest && atBase) keep = `never run and nothing merged; its tip equals ${base}`;
      if (keep) {
        console.log(`KEEP   ${name} — ${keep}`);
        continue;
      }
      // Closure evidence for the brief archive only for a PASS whose work provably reached <base> (checked before -d).
      const closes = latest?.verdict === 'PASS' && passReachedBase(root, base, name, latest);
      const del = git(root, ['branch', '-d', name]);
      if (del.error || del.status !== 0) {
        console.error(`WARN  could not delete ${name}: ${firstLine(del.stderr)}`);
        continue;
      }
      console.log(`PRUNE  ${name}`);
      prunedCount++;
      if (closes) prunedBranches.push(name);
    }
  }
  const sha = git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim();
  console.log(`SYNC   ${base} at ${sha} · pruned ${prunedCount} merged branch(es)`);
  // Stale brief cleanup: archive-only, positive closure evidence only, never fails sync.
  try {
    archiveClosedBrief(root, base, prunedBranches, { runLog, stashedBranches });
  } catch (err) {
    console.log(`INFO   Brief archive skipped: ${firstLine(err.message)}`);
  }
  // Read-only OS upgrade nudge (never for Project 000's own source repo); always exits 0, zero writes.
  if (fs.realpathSync(root) !== fs.realpathSync(CLI_ROOT)) {
    const osUpdate = checkOsUpdate(root);
    if (osUpdate.updateAvailable) {
      const hint = osUpdate.hasTemplateUpdates
        ? 'run: project000 whats-new . · preview: project000 upgrade . --dry-run · apply: project000 upgrade .'
        : 'already live in CLI engine — run: project000 whats-new .';
      console.log(`INFO   OS update available: v${osUpdate.repoVersion} → v${osUpdate.cliVersion} (${hint})`);
    }
  }
  // Read-only Milestone Docs Sync nudge (all repos, Project 000 included); INFO only, never fails sync.
  const driftedDocs = checkDocsSyncDrift(root);
  if (driftedDocs.length > 0) {
    const list = driftedDocs.map((d) => `${d.file} (${d.commits_behind} commits behind ${base})`).join(', ');
    console.log(`INFO   Docs sync: ${list} — consider refreshing at your next milestone.`);
  }
  // Read-only Milestone Audit (Tier 3) nudge: INFO only, never blocks or mutates.
  const audit = milestoneAuditStatus(root);
  if (audit?.due) {
    console.log(`INFO    Milestone Audit due (${audit.commits} commits since last cross-model sweep) — consider a blind Astra + Fable 5.2 read-only sweep before release.`);
  }
  return 0;
}

const AUDIT_COMMIT_RE = 'Super-Review|Milestone Audit|P000-v2-009|P000-v2-010'; // matched case-insensitively
export const MILESTONE_AUDIT_THRESHOLD = 15;
const AUDITS_MAX_BYTES = 256 * 1024;

// Newest usable entry in <root>/.handoff/audits.jsonl → { commit } or { timestamp }; null when absent/unsafe/unparseable.
function lastAuditEntry(root) {
  const dir = path.join(root, '.handoff');
  const file = path.join(dir, 'audits.jsonl');
  const dStat = lstatOrNull(dir);
  const fStat = dStat?.isDirectory() && !dStat.isSymbolicLink() ? lstatOrNull(file) : null;
  if (!fStat || fStat.isSymbolicLink() || !fStat.isFile() || fStat.size > AUDITS_MAX_BYTES) return null;
  let text;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    text = fs.readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let e;
    try {
      e = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (typeof e?.commit === 'string' && /^[0-9a-f]{7,64}$/i.test(e.commit)) return { commit: e.commit };
    if (typeof e?.timestamp === 'string' && Number.isFinite(Date.parse(e.timestamp))) return { timestamp: new Date(Date.parse(e.timestamp)).toISOString() };
  }
  return null;
}

// One `git log -1` record for the last sweep anchor: full SHA, short SHA, committer date, subject (NUL-separated).
const AUDIT_ANCHOR_FORMAT = '--format=%H%x00%h%x00%cI%x00%s';
function auditAnchor(source, r) {
  if (r.error || r.status !== 0) return null;
  const [full, sha, date, subject] = r.stdout.replace(/\n$/, '').split('\0');
  if (!full || !/^[0-9a-f]{7,64}$/i.test(full)) return null;
  const ms = Date.parse(date ?? '');
  return { source, full, sha: sha || full.slice(0, 7), subject: subject ? subject.trim().slice(0, 120) || null : null, date: Number.isFinite(ms) ? new Date(ms).toISOString() : null };
}
const publicAnchor = (a) => (a ? { source: a.source, sha: a.sha, subject: a.subject, date: a.date } : null);

// Tier 3 Milestone Audit counter (100% read-only; shared by `sync` and `kaizen`): commits since the last dual-vendor
// sweep — the newest .handoff/audits.jsonl entry, else the last Super-Review / Milestone Audit / P000-v2-009 / P000-v2-010
// commit, else all history. Returns { commits, threshold, due, last_audit } — last_audit is { source: 'audits.jsonl' |
// 'commit', sha, subject, date } or null when no sweep was ever logged — or null when history cannot be counted.
export function milestoneAuditStatus(root, { threshold = MILESTONE_AUDIT_THRESHOLD, env = process.env } = {}) {
  const count = (args) => {
    const r = git(root, ['rev-list', '--count', ...args], { env });
    const n = r.error || r.status !== 0 ? NaN : Number(r.stdout.trim());
    return Number.isInteger(n) ? n : null;
  };
  const total = count(['HEAD']);
  if (total === null) return null;
  let since = null;
  let entry = null;
  try {
    entry = lastAuditEntry(root); // an unreadable .handoff/ (e.g. EACCES) means "no audit record", never a sync failure
  } catch {
    entry = null;
  }
  let lastAudit = null;
  if (entry?.commit && hasRef(root, `${entry.commit}^{commit}`, { env })) {
    since = count([`${entry.commit}..HEAD`]);
    lastAudit = auditAnchor('audits.jsonl', git(root, ['log', '-1', AUDIT_ANCHOR_FORMAT, entry.commit], { env }));
  } else if (entry?.timestamp) {
    since = count([`--since=${entry.timestamp}`, 'HEAD']);
    lastAudit = { source: 'audits.jsonl', sha: null, subject: null, date: entry.timestamp };
  } else {
    const last = git(root, ['log', '-1', AUDIT_ANCHOR_FORMAT, '--extended-regexp', '--regexp-ignore-case', `--grep=${AUDIT_COMMIT_RE}`, 'HEAD'], { env });
    lastAudit = auditAnchor('commit', last);
    since = lastAudit ? count([`${lastAudit.full}..HEAD`]) : total;
  }
  return since === null ? null : { commits: since, threshold, due: since >= threshold, last_audit: publicAnchor(lastAudit) };
}

// Non-blocking twin of milestoneAuditStatus (identical result) for Mission Studio's request path.
export async function milestoneAuditStatusAsync(root, { threshold = MILESTONE_AUDIT_THRESHOLD, env = process.env } = {}) {
  const count = async (args) => {
    const r = await gitAsync(root, ['rev-list', '--count', ...args], { env });
    const n = r.error || r.status !== 0 ? NaN : Number(r.stdout.trim());
    return Number.isInteger(n) ? n : null;
  };
  const total = await count(['HEAD']);
  if (total === null) return null;
  let since = null;
  let entry = null;
  try {
    entry = lastAuditEntry(root);
  } catch {
    entry = null;
  }
  let lastAudit = null;
  if (entry?.commit && (await hasRefAsync(root, `${entry.commit}^{commit}`, { env }))) {
    since = await count([`${entry.commit}..HEAD`]);
    lastAudit = auditAnchor('audits.jsonl', await gitAsync(root, ['log', '-1', AUDIT_ANCHOR_FORMAT, entry.commit], { env }));
  } else if (entry?.timestamp) {
    since = await count([`--since=${entry.timestamp}`, 'HEAD']);
    lastAudit = { source: 'audits.jsonl', sha: null, subject: null, date: entry.timestamp };
  } else {
    const last = await gitAsync(root, ['log', '-1', AUDIT_ANCHOR_FORMAT, '--extended-regexp', '--regexp-ignore-case', `--grep=${AUDIT_COMMIT_RE}`, 'HEAD'], { env });
    lastAudit = auditAnchor('commit', last);
    since = lastAudit ? await count([`${lastAudit.full}..HEAD`]) : total;
  }
  return since === null ? null : { commits: since, threshold, due: since >= threshold, last_audit: publicAnchor(lastAudit) };
}

// `sync` nudge form: { commits } once ≥ threshold commits have landed since the last sweep, else null.
export function checkMilestoneAuditDue(root, { threshold = MILESTONE_AUDIT_THRESHOLD } = {}) {
  const status = milestoneAuditStatus(root, { threshold });
  return status?.due ? { commits: status.commits } : null;
}

// Docs whose last commit lags HEAD by more than `threshold` commits. Untracked / never-committed / deleted-in-HEAD docs are skipped.
export function checkDocsSyncDrift(root, { threshold = 15, docs = ['README.md', 'WORKBOOK.md'] } = {}) {
  const drifted = [];
  for (const doc of docs) {
    const inHead = git(root, ['cat-file', '-e', `HEAD:./${doc}`]);
    if (inHead.error || inHead.status !== 0) continue; // a committed deletion still has a `git log` entry — never nudge an absent doc
    const last = git(root, ['log', '-1', '--format=%H', '--', doc]);
    const lastSha = last.error || last.status !== 0 ? '' : last.stdout.trim();
    if (!lastSha) continue;
    const rl = git(root, ['rev-list', '--count', `${lastSha}..HEAD`]);
    if (rl.error || rl.status !== 0) continue;
    const count = Number(rl.stdout.trim());
    if (Number.isInteger(count) && count > threshold) drifted.push({ file: doc, commits_behind: count });
  }
  return drifted;
}

function fmtDuration(ms) {
  if (typeof ms !== 'number') return '-';
  return ms < 1000 ? `${ms}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
}

export function showLogs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { limit: { type: 'string' }, verbose: { type: 'boolean', short: 'v' }, failures: { type: 'boolean' } },
    });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) return fail('logs takes at most one [target-dir]. See --help.');
  const limitRaw = values.limit ?? '20';
  if (!/^\d+$/.test(limitRaw) || +limitRaw < 1) return fail(`--limit must be a positive integer (got ${limitRaw}).`);
  let file;
  try {
    file = validateHandoffPaths(path.resolve(positionals[0] ?? '.')).logFile;
  } catch (err) {
    return fail(err.message);
  }
  if (!lstatOrNull(file)) {
    console.log(`No runs logged yet in ${file}`);
    return 0;
  }
  let text;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    text = fs.readFileSync(fd, 'utf8');
  } catch (err) {
    return fail(`cannot read logbook safely: ${err.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }

  const runs = [];
  text.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    let parsedLine = null;
    try {
      parsedLine = JSON.parse(line);
    } catch {
      parsedLine = null;
    }
    // Only plain objects are runs: `null`, arrays, and primitives are valid JSON but would crash the table below.
    if (parsedLine && typeof parsedLine === 'object' && !Array.isArray(parsedLine)) runs.push(parsedLine);
    else console.error(`WARN  ${path.basename(file)} line ${i + 1}: malformed JSON (skipped)`);
  });
  const failuresOnly = Boolean(values.failures);
  const pool = failuresOnly ? runs.filter((r) => r?.verdict !== 'PASS') : runs; // filter BEFORE --limit
  if (failuresOnly && !pool.length) {
    console.log(`No failed runs logged in ${file}`);
    return 0;
  }
  const shown = pool.slice(-Number(limitRaw));
  const header = ['TIMESTAMP', 'BRANCH', 'ROUNDS', 'SANDBOX', 'VERDICT', 'DURATION', 'PR', 'MODELS'];
  const rows = shown.map((r) => [
    String(r.timestamp ?? '-'),
    String(r.branch ?? '-'),
    `${r.rounds ?? '-'}/${r.max_rounds ?? '-'}`,
    String(r.sandbox ?? '-'),
    String(r.verdict ?? '-'),
    fmtDuration(r.duration_ms),
    r.pr_url ? String(r.pr_url) : '-',
    r.model_build || r.model_review ? `${r.model_build || 'default'}/${r.model_review || 'default'}` : '-',
  ]);
  const widths = header.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
  const fmt = (r) => r.map((cell, c) => cell.padEnd(widths[c])).join(' | ').trimEnd();
  console.log(fmt(header));
  console.log(widths.map((w) => '-'.repeat(w)).join('-|-'));
  for (const r of rows) console.log(fmt(r));
  console.log(`\n${shown.length} of ${pool.length}${failuresOnly ? ' failed' : ''} run(s) · ${file}`);
  if (values.verbose || failuresOnly) {
    for (const r of shown.filter((x) => x?.issue || x?.last_blockers)) {
      console.log(`\n── ${r.timestamp ?? '-'} · ${r.branch ?? '-'} · ${r.verdict ?? '-'} ──
ISSUE     ${r.issue ?? '-'}
BLOCKERS  ${r.last_blockers ?? '-'}`);
    }
  }
  return 0;
}
