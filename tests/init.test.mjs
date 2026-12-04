import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const TEMPLATE = path.join(ROOT, 'project-template');
const TODAY = new Date().toISOString().slice(0, 10);
const MANIFEST = [
  '.github/pull_request_template.md',
  '.gitignore',
  'AGENTS.md',
  'CLAUDE.md',
  'DECISIONS.md',
  'GEMINI.md',
  'PROFILE.md',
  'README.md',
  'SECURITY.md',
  'STATUS.md',
  'TASKS.md',
  'WORKBOOK.md',
];

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-test-'));
  tmpDirs.push(d);
  return d;
}

function runWith(cli, args, env = process.env) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: ROOT, env });
}

function run(...args) {
  return runWith(CLI, args);
}

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
  }).sort();
}

function freshProject() {
  const dir = path.join(tmp(), 'proj');
  const res = run('init', dir, '--name', 'Test Project');
  assert.equal(res.status, 0, res.stderr);
  return dir;
}

function gitInit(dir) {
  const res = spawnSync('git', ['init', '-q'], { cwd: dir, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
}

// Isolated copy of the CLI + canonical template, so fixtures never touch the real project-template/.
function fakeRoot() {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'bin'));
  fs.mkdirSync(path.join(root, 'project-template'));
  fs.copyFileSync(CLI, path.join(root, 'bin', 'project000.mjs'));
  for (const f of MANIFEST) {
    const dest = path.join(root, 'project-template', f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(TEMPLATE, f), dest);
  }
  return { root, cli: path.join(root, 'bin', 'project000.mjs'), template: path.join(root, 'project-template') };
}

test('init --dry-run creates zero files and zero directories (including .github/) and exits 0', () => {
  const dir = path.join(tmp(), 'dry');
  const res = run('init', dir, '--name', 'Dry Project', '--dry-run');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.existsSync(dir), false, 'dry-run must not create the target dir');
  assert.match(res.stdout, /DRY-RUN CREATE {2}AGENTS\.md/);
  assert.match(res.stdout, /DRY-RUN CREATE {2}\.github\/pull_request_template\.md/);
  assert.match(res.stdout, /DRY-RUN CREATE {2}WORKBOOK\.md/);
  assert.match(res.stdout, new RegExp(`Created: ${MANIFEST.length} · Skipped: 0`));

  const existing = tmp();
  const again = run('init', existing, '--name', 'Dry Project', '--dry-run');
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(fs.readdirSync(existing), [], 'dry-run on an existing dir must not create .github/ or files');
});

test('init on an empty dir creates every manifest file with placeholders substituted', () => {
  const dir = tmp();
  const res = run('init', dir, '--name', 'Acme Rocket');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(MANIFEST.length, 12);
  assert.deepEqual(listFiles(dir), [...MANIFEST].sort());
  for (const rel of MANIFEST) {
    const text = fs.readFileSync(path.join(dir, rel), 'utf8');
    assert.ok(!text.includes('<Project Name>'), `${rel} still has <Project Name>`);
    assert.ok(!text.includes('YYYY-MM-DD'), `${rel} still has YYYY-MM-DD`);
  }
  const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /^# Acme Rocket — Operating Rules/);
  assert.match(agents, /^\*\*OS Version:\*\* v2\.1$/m);
  assert.match(fs.readFileSync(path.join(dir, 'STATUS.md'), 'utf8'), new RegExp(`\\*\\*Last Updated:\\*\\* ${TODAY}`));
  const workbook = fs.readFileSync(path.join(dir, 'WORKBOOK.md'), 'utf8');
  assert.match(workbook, /^# Acme Rocket — Project Workbook/);
  assert.match(workbook, new RegExp(`\\*\\*Last Updated:\\*\\* ${TODAY} · \\*\\*OS Version:\\*\\* v2\\.1`));
  assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /^exports\/$/m);
});

test('init refuses a symlinked .github directory pointing outside <target-dir>, with and without --force', () => {
  for (const flags of [[], ['--force']]) {
    const outside = tmp();
    const dir = tmp();
    fs.symlinkSync(outside, path.join(dir, '.github'));
    const res = run('init', dir, '--name', 'Evil', ...flags);
    assert.equal(res.status, 1, `expected exit 1 for ${flags.join(' ') || 'no flags'}`);
    assert.match(res.stderr, /refusing to write through symlink: \.github/);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing written outside <target-dir>');
    assert.deepEqual(fs.readdirSync(dir), ['.github'], 'nothing else written before abort');
  }

  const file = tmp();
  fs.writeFileSync(path.join(file, '.github'), 'not a dir\n');
  const res = run('init', file, '--name', 'Blocked');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /parent path is not a directory: \.github/);
});

test('init preserves an existing README.md without --force and overwrites it with --force', () => {
  const dir = tmp();
  const readme = path.join(dir, 'README.md');
  const original = Buffer.from('# My existing README\n\nhand-written é bytes\n', 'utf8');
  fs.writeFileSync(readme, original);

  const safe = run('init', dir, '--name', 'Keep Me');
  assert.equal(safe.status, 0, safe.stderr);
  assert.match(safe.stdout, /SKIP {2}README\.md \(already exists\)/);
  assert.match(safe.stdout, new RegExp(`Created: ${MANIFEST.length - 1} · Skipped: 1`));
  assert.ok(fs.readFileSync(readme).equals(original), 'README.md must be byte-identical');

  const forced = run('init', dir, '--name', 'Keep Me', '--force');
  assert.equal(forced.status, 0, forced.stderr);
  const now = fs.readFileSync(readme, 'utf8');
  assert.notEqual(now, original.toString('utf8'));
  assert.match(now, /^# Keep Me/);
});

test('init rejects an empty --name and a file path as target', () => {
  assert.equal(run('init', path.join(tmp(), 'x'), '--name', '   ').status, 1);
  assert.equal(run('init', path.join(tmp(), 'x')).status, 1);
  const file = path.join(tmp(), 'not-a-dir.txt');
  fs.writeFileSync(file, 'x');
  assert.equal(run('init', file, '--name', 'Bad').status, 1);
});

test('init refuses destination symlinks pointing outside <target-dir>, with and without --force', () => {
  const outside = tmp();
  const victim = path.join(outside, 'victim.md');
  fs.writeFileSync(victim, 'OUTSIDE ORIGINAL\n');
  const dangling = path.join(outside, 'never-created.md');

  for (const flags of [[], ['--force']]) {
    for (const linkTo of [victim, dangling]) {
      const dir = tmp();
      fs.symlinkSync(linkTo, path.join(dir, 'README.md'));
      const res = run('init', dir, '--name', 'Evil', ...flags);
      assert.equal(res.status, 1, `expected exit 1 for ${flags.join(' ') || 'no flags'} → ${linkTo}`);
      assert.match(res.stderr, /refusing to write through symlink: README\.md/);
      assert.deepEqual(fs.readdirSync(dir), ['README.md'], 'nothing else written before abort');
    }
  }
  assert.equal(fs.readFileSync(victim, 'utf8'), 'OUTSIDE ORIGINAL\n');
  assert.equal(fs.existsSync(dangling), false);
});

test('init refuses a symlinked <target-dir>', () => {
  const real = tmp();
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(real, link);
  const res = run('init', link, '--name', 'Evil');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /target is a symlink/);
  assert.deepEqual(fs.readdirSync(real), []);
});

test('init copies only the canonical manifest and rejects an incomplete or symlinked template', () => {
  const { cli, template } = fakeRoot();
  fs.writeFileSync(path.join(template, 'stray-ignored.txt'), 'stray\n');
  fs.mkdirSync(path.join(template, 'nested'));
  fs.writeFileSync(path.join(template, 'nested', 'extra.md'), 'extra\n');
  const dir = tmp();
  const ok = runWith(cli, ['init', dir, '--name', 'Allowlist']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(listFiles(dir), [...MANIFEST].sort());

  const missing = fakeRoot();
  fs.rmSync(path.join(missing.template, 'SECURITY.md'));
  const target = path.join(tmp(), 'never');
  const res = runWith(missing.cli, ['init', target, '--name', 'Broken']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /template file missing or not a regular file: project-template\/SECURITY\.md/);
  assert.equal(fs.existsSync(target), false);

  const linked = fakeRoot();
  fs.rmSync(path.join(linked.template, 'README.md'));
  fs.symlinkSync(path.join(TEMPLATE, 'README.md'), path.join(linked.template, 'README.md'));
  assert.equal(runWith(linked.cli, ['init', path.join(tmp(), 'never'), '--name', 'Linked']).status, 1);

  const linkedDir = fakeRoot();
  fs.rmSync(path.join(linkedDir.template, '.github'), { recursive: true });
  fs.symlinkSync(path.join(TEMPLATE, '.github'), path.join(linkedDir.template, '.github'));
  const nested = runWith(linkedDir.cli, ['init', path.join(tmp(), 'never'), '--name', 'Linked']);
  assert.equal(nested.status, 1);
  assert.match(nested.stderr, /template path is a symlink: project-template\/\.github/);
});

test('check passes on a freshly initialized project (plain and git repo) and on Project 000 itself', () => {
  const fresh = run('check', freshProject());
  assert.equal(fresh.status, 0, fresh.stdout);
  assert.match(fresh.stdout, /INFO {2}Not a Git repo/);

  const repo = freshProject();
  gitInit(repo);
  const inRepo = run('check', repo);
  assert.equal(inRepo.status, 0, inRepo.stdout);
  assert.match(inRepo.stdout, /PASS {2}Git confirms ignored: \.env, \.env\.local, \.handoff\/probe\.md/);

  const self = run('check', '.');
  assert.equal(self.status, 0, self.stdout);
  assert.match(self.stdout, /RESULT: PASS/);
});

test('check reports v2.1 alignment (PASS, zero warnings) on a fresh project and on Project 000, with and without --strict', () => {
  const fresh = freshProject();
  for (const target of [fresh, '.']) {
    for (const flags of [[], ['--strict']]) {
      const res = run('check', target, ...flags);
      assert.equal(res.status, 0, res.stdout);
      assert.match(res.stdout, /PASS {2}OS Version: v2\.1 \(current\)/);
      assert.match(res.stdout, /PASS {2}WORKBOOK\.md present/);
      assert.doesNotMatch(res.stdout, /WARN/);
      assert.match(res.stdout, /RESULT: PASS \(\d+ checks\)$/m);
    }
  }
});

test('check WARNs on legacy v2.0 projects (exit 0) and FAILs them with --strict (exit 1)', () => {
  for (const stamp of [null, '**OS Version:** v2.0']) {
    const dir = freshProject();
    fs.rmSync(path.join(dir, 'WORKBOOK.md'));
    const agents = path.join(dir, 'AGENTS.md');
    const text = fs.readFileSync(agents, 'utf8').replace('**OS Version:** v2.1\n', stamp ? `${stamp}\n` : '');
    fs.writeFileSync(agents, text);

    const soft = run('check', dir);
    assert.equal(soft.status, 0, soft.stdout);
    assert.match(soft.stdout, stamp ? /WARN {2}OS Version: v2\.0 \(latest is v2\.1/ : /WARN {2}OS Version: unstamped/);
    assert.match(soft.stdout, /WARN {2}WORKBOOK\.md missing/);
    assert.match(soft.stdout, /RESULT: PASS \(\d+ checks, 2 warnings\)/);

    const strict = run('check', dir, '--strict');
    assert.equal(strict.status, 1, strict.stdout);
    assert.match(strict.stdout, /FAIL {2}OS Version:/);
    assert.match(strict.stdout, /FAIL {2}WORKBOOK\.md missing/);
    assert.match(strict.stdout, /RESULT: FAIL \(2 of \d+ checks failed\)/);
  }
});

test('check rejects unknown flags and extra positionals cleanly', () => {
  const bad = run('check', '.', '--bogus');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^ERROR {2}/);
  assert.doesNotMatch(bad.stderr, /at .*\.mjs/);
  assert.equal(run('check', '.', '.').status, 1);
});

test('check fails when .env is missing from .gitignore', () => {
  const dir = freshProject();
  const gi = path.join(dir, '.gitignore');
  const kept = fs.readFileSync(gi, 'utf8').split('\n').filter((l) => l.trim() !== '.env');
  fs.writeFileSync(gi, kept.join('\n'));
  const res = run('check', dir);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}\.gitignore .*missing: \.env/);
});

test('check fails when a later .gitignore rule negates .env or .handoff/ (plain and git repo)', () => {
  for (const negation of ['!.env', '!.handoff/']) {
    for (const asRepo of [false, true]) {
      const dir = freshProject();
      if (asRepo) gitInit(dir);
      fs.appendFileSync(path.join(dir, '.gitignore'), `${negation}\n`);
      const res = run('check', dir);
      assert.equal(res.status, 1, `${negation} (repo=${asRepo}) must fail:\n${res.stdout}`);
      assert.match(res.stdout, /FAIL {2}\.gitignore .*negated by later rule/);
      if (asRepo) assert.match(res.stdout, /FAIL {2}Git confirms ignored: .*NOT ignored/);
    }
  }
  // .env.example stays allowed.
  const ok = freshProject();
  assert.equal(run('check', ok).status, 0);

  // A negation the static parser cannot see is still caught by git check-ignore.
  const repo = freshProject();
  gitInit(repo);
  fs.appendFileSync(path.join(repo, '.gitignore'), '!.env.local\n');
  const res = run('check', repo);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}Git confirms ignored: .*NOT ignored: \.env\.local/);
});

test('check fails when a Layer 1 file is missing', () => {
  const dir = freshProject();
  fs.rmSync(path.join(dir, 'STATUS.md'));
  const res = run('check', dir);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}Layer 1 files present — missing: STATUS\.md/);
});

test('check fails cleanly (no crash) when a directory sits where SECURITY.md or STATUS.md belongs', () => {
  for (const [file, layer] of [['SECURITY.md', 'Layer 2'], ['STATUS.md', 'Layer 1']]) {
    const dir = freshProject();
    fs.rmSync(path.join(dir, file));
    fs.mkdirSync(path.join(dir, file));
    const res = run('check', dir);
    assert.equal(res.status, 1);
    assert.match(res.stdout, new RegExp(`FAIL {2}${layer} files present — missing: ${file.replace('.', '\\.')}`));
    assert.doesNotMatch(res.stderr, /EISDIR|at .*\.mjs/);
  }
});

test('check fails when Layer 1 exceeds 200 lines', () => {
  const dir = freshProject();
  fs.appendFileSync(path.join(dir, 'TASKS.md'), '- filler\n'.repeat(201));
  const res = run('check', dir);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}Layer 1 total lines: \d+ \(limit 200\)/);
});

test('check fails (never silently passes) when git cannot run or the repo is broken', () => {
  const noGit = runWith(CLI, ['check', freshProject()], { ...process.env, PATH: '' });
  assert.equal(noGit.status, 1);
  assert.match(noGit.stdout, /FAIL {2}Git binary unavailable — cannot verify tracked files/);

  const broken = freshProject();
  fs.mkdirSync(path.join(broken, '.git'));
  const res = run('check', broken);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}Git error — cannot verify tracked files/);
});
