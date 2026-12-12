// Deterministic `project000 register` tests. Zero network; temp dirs in os.tmpdir() only; registry via PROJECT000_STUDIO_CONFIG.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isSensitivePath, readRegistry, writeRegistry, hasRealAgentsMd, scanProjects, isProject000AgentsMd } from '../lib/registry.mjs';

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
  assert.match(r.stdout, /current {2}— {2}v2\.3\.3 · up to date$/m);
  assert.match(r.stdout, /legacy {2}— {2}v2\.2 → v2\.3\.3 · update available$/m);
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
  for (const d of [one, two]) assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^\*\*OS Revision:\*\* 2\.3\.3$/m);

  r = cli(['register', '--list', '--json'], env);
  assert.deepEqual(JSON.parse(r.stdout).projects.map((p) => p.status), ['up-to-date', 'up-to-date']);
});
