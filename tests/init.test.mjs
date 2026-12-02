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

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-test-'));
  tmpDirs.push(d);
  return d;
}

function run(...args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: ROOT });
}

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
  }).sort();
}

const TEMPLATE_FILES = listFiles(TEMPLATE);

function freshProject() {
  const dir = path.join(tmp(), 'proj');
  const res = run('init', dir, '--name', 'Test Project');
  assert.equal(res.status, 0, res.stderr);
  return dir;
}

test('init --dry-run creates zero files and exits 0', () => {
  const dir = path.join(tmp(), 'dry');
  const res = run('init', dir, '--name', 'Dry Project', '--dry-run');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.existsSync(dir), false, 'dry-run must not create the target dir');
  assert.match(res.stdout, /DRY-RUN CREATE {2}AGENTS\.md/);
  assert.match(res.stdout, new RegExp(`Created: ${TEMPLATE_FILES.length} · Skipped: 0`));
});

test('init on an empty dir creates every template file with placeholders substituted', () => {
  const dir = tmp();
  const res = run('init', dir, '--name', 'Acme Rocket');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(TEMPLATE_FILES.length, 10, 'template = 9 Markdown files + .gitignore');
  assert.deepEqual(listFiles(dir), TEMPLATE_FILES);
  for (const rel of TEMPLATE_FILES) {
    const text = fs.readFileSync(path.join(dir, rel), 'utf8');
    assert.ok(!text.includes('<Project Name>'), `${rel} still has <Project Name>`);
    assert.ok(!text.includes('YYYY-MM-DD'), `${rel} still has YYYY-MM-DD`);
  }
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /^# Acme Rocket — Operating Rules/);
  assert.match(fs.readFileSync(path.join(dir, 'STATUS.md'), 'utf8'), new RegExp(`\\*\\*Last Updated:\\*\\* ${TODAY}`));
});

test('init preserves an existing README.md without --force and overwrites it with --force', () => {
  const dir = tmp();
  const readme = path.join(dir, 'README.md');
  const original = Buffer.from('# My existing README\n\nhand-written é bytes\n', 'utf8');
  fs.writeFileSync(readme, original);

  const safe = run('init', dir, '--name', 'Keep Me');
  assert.equal(safe.status, 0, safe.stderr);
  assert.match(safe.stdout, /SKIP {2}README\.md \(already exists\)/);
  assert.match(safe.stdout, new RegExp(`Created: ${TEMPLATE_FILES.length - 1} · Skipped: 1`));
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

test('check passes on a freshly initialized project and on Project 000 itself', () => {
  const fresh = run('check', freshProject());
  assert.equal(fresh.status, 0, fresh.stdout);
  assert.match(fresh.stdout, /RESULT: PASS/);

  const self = run('check', '.');
  assert.equal(self.status, 0, self.stdout);
  assert.match(self.stdout, /RESULT: PASS/);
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

test('check fails when a Layer 1 file is missing', () => {
  const dir = freshProject();
  fs.rmSync(path.join(dir, 'STATUS.md'));
  const res = run('check', dir);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}Layer 1 files present — missing: STATUS\.md/);
});

test('check fails when Layer 1 exceeds 200 lines', () => {
  const dir = freshProject();
  fs.appendFileSync(path.join(dir, 'TASKS.md'), '- filler\n'.repeat(201));
  const res = run('check', dir);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /FAIL {2}Layer 1 total lines: \d+ \(limit 200\)/);
});
