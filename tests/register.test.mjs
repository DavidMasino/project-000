// Deterministic `project000 register` tests. Zero network; temp dirs in os.tmpdir() only; registry via PROJECT000_STUDIO_CONFIG.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isSensitivePath, readRegistry, writeRegistry, withRegistryLock, mutateRegistry, hasRealAgentsMd, scanProjects, isProject000AgentsMd } from '../lib/registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-register-'));
  tmpDirs.push(d);
  return d;
}

const envFor = (config) => ({ ...process.env, PROJECT000_STUDIO_CONFIG: config });

function cli(args, env, cwd = ROOT) {
  return spawnSync(NODE, [CLI, ...args], { encoding: 'utf8', env, cwd });
}

function initRepo(parent, name, { legacy = false } = {}) {
  const d = path.join(parent, name);
  const r = cli(['init', d, '--name', name], envFor(path.join(tmp(), 'unused.json')));
  assert.equal(r.status, 0, r.stderr);
  if (legacy) {
    const f = path.join(d, 'AGENTS.md');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^\*\*OS Revision:\*\*.*\n/m, ''));
  }
  return d;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const real = (p) => fs.realpathSync(p);
const rx = (prefix, p) => new RegExp(`^${prefix}${esc(p)}$`, 'm');
const projectsIn = (config) => JSON.parse(fs.readFileSync(config, 'utf8')).projects;

test('register: single + multiple repos, idempotent ALREADY, dedupe via relative paths and default "."', () => {
  const base = tmp();
  const a = initRepo(base, 'alpha');
  const b = initRepo(base, 'beta');
  const config = path.join(tmp(), 'nested', 'studio-projects.json');
  const env = envFor(config);

  let r = cli(['register', a], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, rx('REGISTERED ', real(a)));
  assert.deepEqual(projectsIn(config), [real(a)]);
  assert.equal(fs.statSync(config).mode & 0o777, 0o600);

  r = cli(['register', a, b], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, rx('ALREADY    ', real(a)));
  assert.match(r.stdout, rx('REGISTERED ', real(b)));
  assert.deepEqual(projectsIn(config), [real(a), real(b)]);

  const before = fs.readFileSync(config, 'utf8');
  r = cli(['register', './alpha', 'beta/'], env, base);
  assert.equal(r.status, 0, r.stderr);
  assert.equal((r.stdout.match(/^ALREADY /gm) ?? []).length, 2);
  r = cli(['register'], env, a);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ALREADY /m);
  assert.equal(fs.readFileSync(config, 'utf8'), before, 'no rewrite when nothing was added');

  // Existing non-realpath entry (/var vs /private/var style) still dedupes by realpath.
  fs.writeFileSync(config, JSON.stringify({ projects: [a] }));
  r = cli(['register', a, '--json'], env);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(data), ['mode', 'config_path', 'dry_run', 'added', 'already', 'removed', 'projects']);
  assert.equal(data.mode, 'register');
  assert.deepEqual(data.added, []);
  assert.deepEqual(data.already, [real(a)]);
  assert.deepEqual(projectsIn(config), [a]);
});

test('register --dry-run previews register / scan / remove with zero registry writes', () => {
  const base = tmp();
  const a = initRepo(base, 'alpha');
  const config = path.join(tmp(), 'studio-projects.json');
  const env = envFor(config);

  let r = cli(['register', a, '--dry-run'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, rx('WOULD ADD  ', real(a)));
  assert.match(r.stdout, /DRY-RUN: zero registry writes/);
  assert.equal(fs.existsSync(config), false);

  r = cli(['register', '--scan', base, '--dry-run', '--json'], env);
  assert.equal(r.status, 0, r.stderr);
  const scan = JSON.parse(r.stdout);
  assert.equal(scan.mode, 'scan');
  assert.equal(scan.dry_run, true);
  assert.deepEqual(scan.added, [real(a)]);
  assert.equal(fs.existsSync(config), false);

  assert.equal(cli(['register', a], env).status, 0);
  const before = fs.readFileSync(config, 'utf8');
  r = cli(['register', '--remove', a, '--dry-run'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, rx('WOULD REMOVE ', a));
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('register --scan / register: an unrelated repo with a bullet-only AGENTS.md is skipped / refused (zero writes)', () => {
  const parent = tmp();
  const a = initRepo(parent, 'alpha');
  const other = path.join(parent, 'other-tool');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'AGENTS.md'), '- Use pnpm.\n- Run lint before commit.\n');

  assert.equal(isProject000AgentsMd('- Use pnpm.\n'), false);
  assert.equal(isProject000AgentsMd('# Project 000 — Operating Rules\n'), true);
  assert.equal(isProject000AgentsMd('**OS Version:** v2.2\n'), true);
  assert.equal(isProject000AgentsMd('**Parent OS:** Project 000 (`AGENTS.md`)\n'), true);
  assert.equal(hasRealAgentsMd(real(other)), false);
  assert.deepEqual(scanProjects(parent), { parent: real(parent), projects: [real(a)] });

  const config = path.join(tmp(), 'studio-projects.json');
  const env = envFor(config);
  const r = cli(['register', other], env);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /AGENTS\.md is not a Project 000 rules file/);
  assert.equal(fs.existsSync(config), false, 'zero registry writes');
  const scan = cli(['register', '--scan', parent], env);
  assert.equal(scan.status, 0, scan.stderr);
  assert.deepEqual(projectsIn(config), [real(a)]);
});

test('register --scan: finds initialized repos 1 level deep; skips dot-dirs, symlinks, files, non-Project-000 dirs', () => {
  const parent = tmp();
  const a = initRepo(parent, 'alpha');
  const b = initRepo(parent, 'beta');
  initRepo(parent, '.hidden');
  fs.mkdirSync(path.join(parent, 'deep'));
  initRepo(path.join(parent, 'deep'), 'nested'); // 2 levels deep → ignored; deep/ itself has no AGENTS.md
  fs.mkdirSync(path.join(parent, 'notes'));
  fs.writeFileSync(path.join(parent, 'readme.txt'), 'x\n');
  fs.symlinkSync(a, path.join(parent, 'linked'));
  const fake = path.join(parent, 'fake');
  fs.mkdirSync(fake);
  fs.symlinkSync(path.join(a, 'AGENTS.md'), path.join(fake, 'AGENTS.md'));

  assert.equal(hasRealAgentsMd(real(a)), true);
  assert.equal(hasRealAgentsMd(real(fake)), false);
  assert.deepEqual(scanProjects(parent), { parent: real(parent), projects: [real(a), real(b)] });

  const config = path.join(tmp(), 'studio-projects.json');
  const env = envFor(config);
  let r = cli(['register', '--scan', parent], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, rx('FOUND 2 Project 000 repo\\(s\\) in ', real(parent)));
  assert.deepEqual(projectsIn(config), [real(a), real(b)]);

  r = cli(['register', '--scan', parent], env);
  assert.equal((r.stdout.match(/^ALREADY /gm) ?? []).length, 2);

  const empty = tmp();
  const emptyConfig = path.join(tmp(), 'studio-projects.json');
  r = cli(['register', '--scan', empty], envFor(emptyConfig));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^No Project 000 repos found in /m);
  assert.equal(fs.existsSync(emptyConfig), false);

  const linkParent = path.join(tmp(), 'link-parent');
  fs.symlinkSync(parent, linkParent);
  r = cli(['register', '--scan', linkParent], envFor(emptyConfig));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /symlink/);
  assert.equal(fs.existsSync(emptyConfig), false);
});

test('register --list: up to date, update available, missing, uninitialized, and empty (human + --json, read-only)', () => {
  const base = tmp();
  const a = initRepo(base, 'current');
  const legacy = initRepo(base, 'legacy', { legacy: true });
  const gone = path.join(base, 'gone');
  const plain = path.join(base, 'plain');
  fs.mkdirSync(plain);
  const config = path.join(tmp(), 'studio-projects.json');
  fs.writeFileSync(config, JSON.stringify({ projects: [real(a), real(legacy), gone, real(plain)] }));
  const before = fs.readFileSync(config, 'utf8');
  const env = envFor(config);

  let r = cli(['register', '--list'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Registered projects \(4\)/m);
  assert.match(r.stdout, /current {2}— {2}v2\.4\.1 · up to date$/m);
  assert.match(r.stdout, /legacy {2}— {2}v2\.2 → v2\.4\.1 · update available$/m);
  assert.match(r.stdout, /gone {2}— {2}missing$/m);
  assert.match(r.stdout, /plain {2}— {2}uninitialized$/m);

  r = cli(['register', '--list', '--json'], env);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.mode, 'list');
  assert.deepEqual(data.projects.map((p) => p.status), ['up-to-date', 'update-available', 'missing', 'uninitialized']);
  assert.deepEqual(data.projects.map((p) => p.update_available), [false, true, false, false]);
  assert.equal(data.projects[1].repo_version, '2.2');
  assert.equal(fs.readFileSync(config, 'utf8'), before);

  const missing = path.join(tmp(), 'missing.json');
  r = cli(['register', '--list'], envFor(missing));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout.trim(),
    `No registered projects in ${missing}. Register with: project000 register <dir...> (or: project000 register --scan ~/code)`,
  );
  r = cli(['register', '--list', '--json'], envFor(missing));
  assert.deepEqual(JSON.parse(r.stdout).projects, []);
  assert.equal(fs.existsSync(missing), false, '--list never creates the registry');
});

test('register --remove: unregisters live and already-deleted repos; never touches repo files', () => {
  const base = tmp();
  const a = initRepo(base, 'alpha');
  const b = initRepo(base, 'beta');
  const config = path.join(tmp(), 'studio-projects.json');
  const env = envFor(config);
  assert.equal(cli(['register', a, b], env).status, 0);
  const agentsBefore = fs.readFileSync(path.join(a, 'AGENTS.md'), 'utf8');
  fs.rmSync(b, { recursive: true });

  const r = cli(['register', '--remove', './alpha', b, path.join(base, 'nope')], env, base);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^REMOVED {6}\/.*\/alpha$/m);
  assert.match(r.stdout, rx('REMOVED {6}', b));
  assert.match(r.stdout, /^NOT FOUND {4}.*nope$/m);
  assert.deepEqual(projectsIn(config), []);
  assert.equal(fs.readFileSync(path.join(a, 'AGENTS.md'), 'utf8'), agentsBefore, 'repo files untouched');

  const before = fs.readFileSync(config, 'utf8');
  const none = cli(['register', '--remove', a, '--json'], env);
  assert.equal(none.status, 0, none.stderr);
  assert.deepEqual(JSON.parse(none.stdout).removed, []);
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('register security & validation guards → exit 1 with zero registry writes', () => {
  const base = tmp();
  const a = initRepo(base, 'alpha');
  const config = path.join(tmp(), 'studio-projects.json');
  const env = envFor(config);
  const refused = (args, re, e = env, cwd) => {
    const r = cli(['register', ...args], e, cwd);
    assert.equal(r.status, 1, `${args.join(' ')}: ${r.stdout}`);
    if (re) assert.match(r.stderr, re);
  };

  // Symlinked project dir and symlinked AGENTS.md.
  const link = path.join(base, 'link');
  fs.symlinkSync(a, link);
  refused([link], /symlink/);
  const fake = path.join(base, 'fake');
  fs.mkdirSync(fake);
  fs.symlinkSync(path.join(a, 'AGENTS.md'), path.join(fake, 'AGENTS.md'));
  refused([fake], /not initialized with Project 000 \(missing AGENTS\.md\).*run project000 init first/);

  // Uninitialized dir; a valid target listed first is still not written (pre-validation).
  const plain = path.join(base, 'plain');
  fs.mkdirSync(plain);
  refused([a, plain], /missing AGENTS\.md/);

  // Sensitive project dirs.
  for (const seg of ['.ssh', '.aws', '.gnupg']) {
    const d = path.join(base, seg, 'proj');
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(path.join(a, 'AGENTS.md'), path.join(d, 'AGENTS.md'));
    refused([d], /protected secret path/);
  }
  const envDir = path.join(base, '.env');
  fs.mkdirSync(envDir);
  refused([envDir], /protected secret path/);
  assert.equal(isSensitivePath(path.join(os.homedir(), '.ssh')), true);
  assert.equal(isSensitivePath('/x/.aws/y'), true);
  assert.equal(isSensitivePath('/x/.env.local'), true);
  assert.equal(isSensitivePath('/x/.env.example'), false);
  assert.equal(isSensitivePath(a), false);

  // Invalid flag combos.
  refused(['--list', '--scan', base]);
  refused(['--list', '--remove', a]);
  refused(['--list', '--dry-run']);
  refused(['--list', a]);
  refused(['--scan', base, a]);
  refused(['--scan', base, '--remove']);
  refused(['--scan', '']);
  refused(['--remove'], /--remove requires/);
  refused(['--bogus']);
  assert.equal(fs.existsSync(config), false, 'no registry written by any refused call');

  // Symlinked registry file (read + write refused; target untouched).
  const realReg = path.join(tmp(), 'real.json');
  fs.writeFileSync(realReg, '{"projects":[]}\n');
  const linkReg = path.join(tmp(), 'link.json');
  fs.symlinkSync(realReg, linkReg);
  refused([a], /not a regular file/, envFor(linkReg));
  refused(['--list'], /not a regular file/, envFor(linkReg));
  assert.equal(fs.readFileSync(realReg, 'utf8'), '{"projects":[]}\n');

  // Symlinked registry parent dir, and nested missing subpath under a symlinked ancestor.
  const realDir = tmp();
  const linkDir = path.join(tmp(), 'linkdir');
  fs.symlinkSync(realDir, linkDir);
  refused([a], /symlinked ancestor/, envFor(path.join(linkDir, 'reg.json')));
  refused([a], /symlinked ancestor/, envFor(path.join(linkDir, 'x', 'y', 'reg.json')));
  assert.deepEqual(fs.readdirSync(realDir), [], 'nothing created through the symlinked dir');

  // .env as registry config path: read + write both refused, never created.
  const envConfig = path.join(tmp(), '.env');
  refused([a], /refusing to read a protected secret file as studio registry/, envFor(envConfig));
  assert.throws(() => readRegistry(envConfig), /refusing to read a protected secret file as studio registry/);
  assert.throws(() => writeRegistry(envConfig, [a]), /refusing to write a protected secret file as studio registry/);
  assert.equal(fs.existsSync(envConfig), false);

  // Invalid JSON registry fails closed.
  const bad = path.join(tmp(), 'bad.json');
  fs.writeFileSync(bad, '{nope');
  refused([a], /not valid JSON/, envFor(bad));
  assert.equal(fs.readFileSync(bad, 'utf8'), '{nope');
});

// On macOS /tmp is the OS-owned symlink /tmp → /private/tmp (allowed); on Linux it is a real dir — same expectations.
test('registry directly under /tmp works; user symlinks under /tmp (missing or existing child dir) are refused', () => {
  const base = tmp();
  const a = initRepo(base, 'alpha');
  const tag = `p000-reg-${process.pid}-${Date.now()}`;
  const regFile = path.join('/tmp', `${tag}.json`);
  const link = path.join('/tmp', `${tag}-link`);
  const target = tmp();
  fs.mkdirSync(path.join(target, 'existing-sub'));
  try {
    const ok = cli(['register', a], envFor(regFile));
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(projectsIn(regFile), [real(a)]);

    fs.symlinkSync(target, link);
    for (const cfg of [path.join(link, 'sub', 'reg.json'), path.join(link, 'existing-sub', 'reg.json')]) {
      const r = cli(['register', a], envFor(cfg));
      assert.equal(r.status, 1, `${cfg}: ${r.stdout}`);
      assert.match(r.stderr, new RegExp(`symlinked ancestor: ${esc(link)}$`, 'm'));
      assert.throws(() => writeRegistry(cfg, [a]), /symlinked ancestor/);
    }
    assert.deepEqual(fs.readdirSync(target), ['existing-sub'], 'nothing created through the user symlink');
    assert.deepEqual(fs.readdirSync(path.join(target, 'existing-sub')), [], 'zero writes in the existing child dir');
  } finally {
    fs.rmSync(regFile, { force: true });
    if (fs.lstatSync(link, { throwIfNoEntry: false })) fs.unlinkSync(link);
  }
});

test('end-to-end: register --scan → upgrade --all --dry-run → upgrade --all upgrades legacy repos', () => {
  const parent = tmp();
  const one = initRepo(parent, 'one', { legacy: true });
  const two = initRepo(parent, 'two', { legacy: true });
  fs.mkdirSync(path.join(parent, 'not-a-project'));
  const config = path.join(tmp(), 'studio-projects.json');
  const env = envFor(config);

  let r = cli(['register', '--scan', parent], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^FOUND 2 Project 000 repo\(s\)/m);

  const before = [one, two].map((d) => fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'));
  r = cli(['upgrade', '--all', '--dry-run'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.equal((r.stdout.match(/^DRY-RUN Project 000 upgrade/gm) ?? []).length, 2);
  assert.deepEqual([one, two].map((d) => fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8')), before);

  r = cli(['upgrade', '--all'], env);
  assert.equal(r.status, 0, r.stderr);
  for (const d of [one, two]) assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^\*\*OS Revision:\*\* 2\.4\.1$/m);

  r = cli(['register', '--list', '--json'], env);
  assert.deepEqual(JSON.parse(r.stdout).projects.map((p) => p.status), ['up-to-date', 'up-to-date']);
});

// ───────── Shared registry: lock + atomic write + read-modify-write under the lock (PR-B2) ─────────

function markerRepo(parent, name) {
  const d = path.join(parent, name);
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'AGENTS.md'), '# Rules\n\n**OS Version:** v2.2\n');
  return real(d);
}

test('registry concurrency: parallel CLI registers + in-process mutations (Studio path) never lose an update', async () => {
  const base = tmp();
  const cfgDir = tmp();
  const config = path.join(cfgDir, 'studio-projects.json');
  const env = envFor(config);
  const seed = markerRepo(base, 'seed');
  writeRegistry(config, [seed]);
  const cliRepos = Array.from({ length: 8 }, (_, i) => markerRepo(base, `cli-${i}`));
  const studioRepos = Array.from({ length: 12 }, (_, i) => markerRepo(base, `studio-${i}`));

  // 8 CLI processes race each other (each does read → modify → write) while this process mutates in a loop.
  const procs = cliRepos.map((repo) => new Promise((resolve) => {
    const child = spawn(NODE, [CLI, 'register', repo], { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ repo, code, err }));
  }));
  for (const repo of studioRepos) {
    mutateRegistry(config, (existing) => [...existing, repo]);
    await new Promise((r) => setTimeout(r, 5)); // let the CLI children interleave
  }
  mutateRegistry(config, (existing) => existing.filter((p) => p !== studioRepos[0])); // a Studio-style DELETE in the mix
  const results = await Promise.all(procs);
  for (const res of results) assert.equal(res.code, 0, `${res.repo}: ${res.err}`);

  const final = projectsIn(config);
  assert.equal(new Set(final).size, final.length, 'no duplicates');
  assert.deepEqual([...final].sort(), [seed, ...cliRepos, ...studioRepos.slice(1)].sort(), 'every registration survived; only the deleted entry is gone');
  assert.deepEqual(fs.readdirSync(cfgDir), ['studio-projects.json'], 'no lock, temp, or stale files left behind');
  assert.equal(fs.statSync(config).mode & 0o777, 0o600);
});

test('mutateRegistry: fail-closed on malformed / symlinked registries, no-op mutators write nothing, errors release the lock', () => {
  const dir = tmp();
  const config = path.join(dir, 'reg.json');
  const a = '/x/a';

  // Missing file → mutator sees []; null / undefined → no write at all.
  assert.deepEqual(mutateRegistry(config, (existing) => { assert.deepEqual(existing, []); return null; }), []);
  assert.equal(fs.existsSync(config), false, 'a no-op never creates the registry');
  assert.deepEqual(mutateRegistry(config, () => [a]), [a]);
  assert.deepEqual(projectsIn(config), [a]);
  const before = fs.statSync(config);
  assert.deepEqual(mutateRegistry(config, () => undefined), [a], 'returns the existing list on a no-op');
  assert.equal(fs.statSync(config).ino, before.ino, 'no-op: the file was not replaced');
  mutateRegistry(config, (existing) => [...existing, '/x/b']);
  assert.notEqual(fs.statSync(config).ino, before.ino, 'a real change is an atomic replace (temp file + rename), never an in-place truncate');
  assert.deepEqual(projectsIn(config), [a, '/x/b']);

  // A throwing mutator leaves the registry untouched and the lock released.
  assert.throws(() => mutateRegistry(config, () => { throw new Error('boom'); }), /boom/);
  assert.deepEqual(projectsIn(config), [a, '/x/b']);
  assert.deepEqual(fs.readdirSync(dir), ['reg.json']);

  // Malformed JSON: the mutator is never called and the bytes are never replaced with an empty list.
  fs.writeFileSync(config, '{"projects": [');
  let called = false;
  assert.throws(() => mutateRegistry(config, () => { called = true; return []; }), /not valid JSON/);
  assert.equal(called, false);
  assert.equal(fs.readFileSync(config, 'utf8'), '{"projects": [');
  assert.deepEqual(fs.readdirSync(dir), ['reg.json'], 'lock released after the failure');
  const env = envFor(config);
  const repo = markerRepo(tmp(), 'alpha');
  for (const args of [[repo], ['--remove', repo], ['--scan', path.dirname(repo)]]) {
    const r = cli(['register', ...args], env);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /not valid JSON/);
  }
  assert.equal(fs.readFileSync(config, 'utf8'), '{"projects": [', 'the CLI never wipes a malformed registry either');

  // Symlinked registry and secret-shaped paths are refused by the lock path as well.
  const target = path.join(tmp(), 'real.json');
  fs.writeFileSync(target, '{"projects":["/keep"]}\n');
  const link = path.join(tmp(), 'link.json');
  fs.symlinkSync(target, link);
  assert.throws(() => mutateRegistry(link, () => []), /not a regular file/);
  assert.equal(fs.readFileSync(target, 'utf8'), '{"projects":["/keep"]}\n');
  assert.throws(() => withRegistryLock(path.join(tmp(), '.env'), () => 1), /protected secret file/);
  const realDir = tmp();
  const linkDir = path.join(tmp(), 'linkdir');
  fs.symlinkSync(realDir, linkDir);
  assert.throws(() => withRegistryLock(path.join(linkDir, 'reg.json'), () => 1), /symlinked ancestor/);
  assert.deepEqual(fs.readdirSync(realDir), [], 'no lock file was created through the symlinked dir');
});

test('withRegistryLock: exclusive, times out on a live holder, recovers stale locks (dead PID or too old), never follows a symlinked lock', () => {
  const dir = tmp();
  const config = path.join(dir, 'reg.json');
  const lock = `${config}.lock`;

  // While held: the lock file names this PID, and a nested attempt times out with a clear message.
  const out = withRegistryLock(config, () => {
    assert.match(fs.readFileSync(lock, 'utf8'), new RegExp(`^${process.pid}\\n\\d+\\n[0-9a-f]{24}\\n$`));
    assert.equal(fs.statSync(lock).mode & 0o777, 0o600);
    const t0 = Date.now();
    assert.throws(() => withRegistryLock(config, () => 'never', { timeoutMs: 150 }), /timed out after 150ms waiting for the studio registry lock/);
    assert.ok(Date.now() - t0 >= 140, 'waited for the bounded retry window');
    return 'done';
  });
  assert.equal(out, 'done');
  assert.equal(fs.existsSync(lock), false, 'released');

  // A lock held by another LIVE process (fresh) is respected: bounded wait, then a clear error; the lock is not stolen.
  fs.writeFileSync(lock, `${process.ppid}\n${Date.now()}\n`);
  assert.throws(() => withRegistryLock(config, () => 1, { timeoutMs: 120 }), /timed out/);
  assert.equal(fs.existsSync(lock), true, 'a live holder keeps its lock');

  // Dead PID → stale → recovered immediately.
  const dead = spawnSync(NODE, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  fs.writeFileSync(lock, `${Number(dead.stdout.trim())}\n${Date.now()}\n`);
  assert.equal(withRegistryLock(config, () => 'recovered', { timeoutMs: 500 }), 'recovered');
  assert.equal(fs.existsSync(lock), false);

  // A LIVE PID lock is NEVER stolen solely on clock age (even > staleMs), preventing displaced live writers.
  // An empty (half-written) FRESH lock is not stolen, while an empty lock older than staleMs IS recovered.
  fs.writeFileSync(lock, `${process.ppid}\n1\nlive-old-token\n`);
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, past, past);
  assert.throws(() => withRegistryLock(config, () => 'never', { timeoutMs: 120, staleMs: 30_000 }), /timed out/);
  assert.equal(fs.readFileSync(lock, 'utf8').split('\n')[2], 'live-old-token', 'live PID lock kept even past staleMs');
  fs.writeFileSync(lock, '');
  assert.throws(() => withRegistryLock(config, () => 1, { timeoutMs: 100 }), /timed out/);
  fs.utimesSync(lock, past, past);
  assert.equal(withRegistryLock(config, () => 'old empty lock recovered', { timeoutMs: 500, staleMs: 30_000 }), 'old empty lock recovered');

  // A symlink planted at the lock path is refused (fail closed) and its target is never touched.
  const victim = path.join(tmp(), 'victim.txt');
  fs.writeFileSync(victim, 'keep\n');
  fs.symlinkSync(victim, lock);
  assert.throws(() => withRegistryLock(config, () => 1, { timeoutMs: 100 }), /lock is not a regular file/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep\n');
  fs.unlinkSync(lock);
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing left behind');

  // writeRegistry alone is atomic too: a pre-existing symlink / directory at the target is refused, temp files are cleaned up.
  fs.mkdirSync(config);
  assert.throws(() => writeRegistry(config, ['/x']), /not a regular file/);
  fs.rmdirSync(config);
  writeRegistry(config, ['/x']);
  assert.deepEqual(readRegistry(config), ['/x']);
  assert.deepEqual(fs.readdirSync(dir), ['reg.json']);
});

test('readRegistry / mutateRegistry: valid JSON with a damaged structure fails closed — the mutator never runs and the original bytes survive', () => {
  const dir = tmp();
  const config = path.join(dir, 'reg.json');
  const repo = markerRepo(tmp(), 'alpha');
  const env = envFor(config);
  for (const [raw, re] of [
    ['{"projects": {"a": "/x/a"}}', /invalid structure \(expected \{"projects": \[\.\.\.\]\}\)/],
    ['{"project": ["/x/a"]}', /invalid structure/],
    ['["/x/a"]', /invalid structure/],
    ['null', /invalid structure/],
    ['{"projects": ["/x/a", 7, "/x/b"]}', /projects\[1\] is not a path string/],
    ['{"projects": ["/x/a", {"path": "/x/b"}]}', /projects\[1\] is not a path string/],
    ['{"projects": ["/x/a", ""]}', /projects\[1\] is not a path string/],
  ]) {
    fs.writeFileSync(config, raw);
    assert.throws(() => readRegistry(config), re, raw);
    let called = false;
    assert.throws(() => mutateRegistry(config, () => { called = true; return ['/x/new']; }), re, raw);
    assert.equal(called, false, `mutator must not run for ${raw}`);
    for (const args of [[repo], ['--remove', '/x/a'], ['--scan', path.dirname(repo)], ['--list']]) {
      const r = cli(['register', ...args], env);
      assert.equal(r.status, 1, `${raw} ${args.join(' ')}: ${r.stdout}`);
      assert.match(r.stderr, /invalid structure/);
    }
    assert.equal(fs.readFileSync(config, 'utf8'), raw, 'the damaged registry is byte-for-byte untouched');
    assert.deepEqual(fs.readdirSync(dir), ['reg.json'], 'lock + guard released, no temp files');
  }
  fs.writeFileSync(config, '{"projects": []}');
  assert.deepEqual(readRegistry(config), [], 'an empty list is still a valid registry');
});

test('withRegistryLock: competing stale-lock recoveries stay mutually exclusive — crashed owners are recovered and no update is lost', async () => {
  const dir = tmp();
  const config = path.join(dir, 'reg.json');
  const lock = `${config}.lock`;
  const inside = path.join(dir, 'inside.marker');
  const dead = Number(spawnSync(NODE, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim());

  // A lock that is live by the time a waiter may recover is never removed.
  fs.writeFileSync(lock, `${process.ppid}\n${Date.now()}\nlive-owner-token\n`);
  assert.throws(() => withRegistryLock(config, () => 1, { timeoutMs: 120 }), /timed out/);
  assert.equal(fs.readFileSync(lock, 'utf8').split('\n')[2], 'live-owner-token');
  // An owner whose lock was recovered and re-acquired by someone else never releases the new owner's lock.
  fs.rmSync(lock);
  withRegistryLock(config, () => {
    fs.writeFileSync(lock, `${process.ppid}\n${Date.now()}\nsomeone-else\n`); // simulates: broken as stale, then re-acquired
  });
  assert.equal(fs.readFileSync(lock, 'utf8').split('\n')[2], 'someone-else', 'release is by owner token, never by path');
  fs.rmSync(lock);
  // A held recovery guard blocks recovery (fail closed) instead of being stolen: the stale lock stays put.
  fs.writeFileSync(lock, `${dead}\n${Date.now()}\n`);
  fs.writeFileSync(`${lock}.recover`, `${process.ppid}\n${Date.now()}\n`);
  assert.throws(() => withRegistryLock(config, () => 1, { timeoutMs: 120 }), /recovery guard: .*\.lock\.recover \(if no project000 process is running, delete this file by hand/);
  assert.equal(fs.existsSync(lock), true, 'a lock is only ever removed under the guard');
  fs.rmSync(`${lock}.recover`);

  // 6 processes × 20 appends. Every 4th round a worker "crashes" while owning the lock (really acquired with O_EXCL,
  // then abandoned under a dead PID), so the others race to recover the same stale lock again and again.
  const script = `
    import fs from 'node:fs';
    import { mutateRegistry } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'lib', 'registry.mjs')).href)};
    const [config, inside, id, dead] = process.argv.slice(1);
    let overlaps = 0;
    for (let i = 0; i < 20; i++) {
      if (i % 4 === 1) {
        try { fs.writeFileSync(config + '.lock', dead + '\\n' + Date.now() + '\\n', { flag: 'wx' }); } catch { /* someone holds it */ }
      }
      mutateRegistry(config, (cur) => {
        try { fs.writeFileSync(inside, id, { flag: 'wx' }); } catch { overlaps++; }
        const end = Date.now() + 2;
        while (Date.now() < end); // hold the critical section long enough for a second writer to show up
        try { fs.rmSync(inside); } catch { overlaps++; }
        return [...cur, '/w/' + id + '/' + i];
      });
    }
    console.log(JSON.stringify({ overlaps }));
  `;
  fs.writeFileSync(lock, `${dead}\n${Date.now()}\n`); // start from a crashed owner too
  const results = await Promise.all(Array.from({ length: 6 }, (_, w) => new Promise((resolve) => {
    const child = spawn(NODE, ['--input-type=module', '-e', script, config, inside, String(w), String(dead)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err }));
  })));
  for (const r of results) {
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(r.out).overlaps, 0, 'two writers were never inside the critical section together');
  }
  const final = readRegistry(config);
  assert.equal(final.length, 120, 'zero lost updates');
  assert.equal(new Set(final).size, 120);
  assert.deepEqual(fs.readdirSync(dir), ['reg.json'], 'no lock, guard, or temp files left behind');
});

test('mutateRegistry: displaced writer cannot commit over a newer writer (fenced lock ownership)', () => {
  const dir = tmp();
  const config = path.join(dir, 'reg.json');
  const lock = `${config}.lock`;
  writeRegistry(config, ['/base']);

  // Writer A begins a mutation; while A is mid-mutation, its lock is externally removed and Writer B acquires & commits [/base, /B].
  // When A resumes and tries to commit [/base, /A], the fenced commit check MUST refuse and preserve [/base, /B].
  assert.throws(() => {
    mutateRegistry(config, (existing) => {
      assert.deepEqual(existing, ['/base']);
      // Simulate external displacement: A's lock removed, B takes lock and saves ['/base', '/B'].
      fs.rmSync(lock);
      mutateRegistry(config, (cur) => [...cur, '/B']);
      return [...existing, '/A'];
    });
  }, /studio registry lock was lost before commit/);

  assert.deepEqual(readRegistry(config), ['/base', '/B'], 'displaced writer A did not clobber writer B');
  assert.deepEqual(fs.readdirSync(dir), ['reg.json'], 'no stray lock or temp files');
});

test('readRegistry / mutateRegistry: invalid UTF-8 bytes fail closed and stay untouched byte-for-byte', () => {
  const dir = tmp();
  const config = path.join(dir, 'reg.json');
  const bad = Buffer.concat([Buffer.from('{"projects":["/ok/', 'utf8'), Buffer.from([0xff]), Buffer.from('"]}\n', 'utf8')]);
  fs.writeFileSync(config, bad);
  assert.throws(() => readRegistry(config), /not valid JSON/);
  assert.throws(() => mutateRegistry(config, (cur) => [...cur, '/new']), /not valid JSON/);
  assert.equal(Buffer.compare(fs.readFileSync(config), bad), 0, 'invalid UTF-8 registry preserved byte-for-byte');
});
