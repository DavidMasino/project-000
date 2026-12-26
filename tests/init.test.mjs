import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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
  assert.match(agents, /^\*\*OS Version:\*\* v2\.2$/m);
  assert.match(fs.readFileSync(path.join(dir, 'STATUS.md'), 'utf8'), new RegExp(`\\*\\*Last Updated:\\*\\* ${TODAY}`));
  const workbook = fs.readFileSync(path.join(dir, 'WORKBOOK.md'), 'utf8');
  assert.match(workbook, /^# Acme Rocket — Project Whitepaper/);
  assert.match(workbook, new RegExp(`\\*\\*Last Updated:\\*\\* ${TODAY} · \\*\\*OS Version:\\*\\* v2\\.2`));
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

test('init on an existing repo with .gitignore keeps it and prints the INFO .gitignore hint (dry-run and real)', () => {
  const hint =
    'INFO  Existing .gitignore was kept — make sure it ignores .env, .env.*, and .handoff/ (tip: also add exports/ if you export Word .docx workbooks; check with: project000 check <target> --strict)';
  const dir = tmp();
  const gi = path.join(dir, '.gitignore');
  fs.writeFileSync(gi, 'node_modules/\n');
  for (const flags of [['--dry-run'], []]) {
    const res = run('init', dir, '--name', 'Existing App', ...flags);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /SKIP {2}\.gitignore \(already exists\)/);
    const lines = res.stdout.split('\n');
    const summary = lines.findIndex((l) => /Created: \d+ · Skipped: 1 {2}→/.test(l));
    assert.ok(summary >= 0, res.stdout);
    assert.equal(lines[summary + 1], hint, `hint follows the summary (${flags.join(' ') || 'real'})`);
  }
  assert.equal(fs.readFileSync(gi, 'utf8'), 'node_modules/\n', '.gitignore untouched');

  // Fresh dir and --force overwrite never print the hint.
  assert.doesNotMatch(run('init', tmp(), '--name', 'Fresh').stdout, /Existing \.gitignore was kept/);
  assert.doesNotMatch(run('init', dir, '--name', 'Existing App', '--force', '--dry-run').stdout, /Existing \.gitignore was kept/);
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
  assert.match(inRepo.stdout, /PASS {2}Git confirms ignored: \.env, \.env\.local, nested\/\.env, nested\/\.env\.local, \.handoff\/probe\.md/);

  const self = run('check', '.');
  assert.equal(self.status, 0, self.stdout);
  assert.match(self.stdout, /RESULT: PASS/);
});

test('check reports v2.2 alignment (PASS, zero warnings) on a fresh project and on Project 000, with and without --strict', () => {
  const fresh = freshProject();
  for (const target of [fresh, '.']) {
    for (const flags of [[], ['--strict']]) {
      const res = run('check', target, ...flags);
      assert.equal(res.status, 0, res.stdout);
      assert.match(res.stdout, /PASS {2}OS Revision: v\d+\.\d+\.\d+ \(current\)/);
      assert.match(res.stdout, /PASS {2}WORKBOOK\.md present/);
      assert.doesNotMatch(res.stdout, /WARN/);
      assert.match(res.stdout, /RESULT: PASS \(\d+ checks\)$/m);
    }
  }
});

test('context-rot detector: 0 dead Layer 1 paths on a fresh project and on Project 000, with and without --strict', () => {
  for (const target of [freshProject(), '.']) {
    for (const flags of [[], ['--strict']]) {
      const res = run('check', target, ...flags);
      assert.equal(res.status, 0, res.stdout);
      assert.match(res.stdout, /^PASS {2}Layer 1 path references valid \(0 dead paths\)$/m);
      assert.doesNotMatch(res.stdout, /Context rot/);
    }
  }
});

test('context-rot detector: dead STATUS.md paths WARN (exit 0) and FAIL with --strict (exit 1); no false positives', () => {
  const dir = freshProject();
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'live.mjs'), '');
  const status = path.join(dir, 'STATUS.md');
  const base = fs.readFileSync(status, 'utf8');
  fs.writeFileSync(status, `${base}
- Ignored: \`src/*.js\`, \`.handoff/builder.md\`, \`~/code/\`, \`https://example.com/a.md\`, \`feat/foo\`, \`/tmp/x.md\`, \`a b/c.md\`
- Live: \`src/live.mjs\`, \`./src/live.mjs:12\`, \`src/live.mjs#L3-L9\`, \`src/\`
\`\`\`
src/in-fence.mjs \`src/fenced-ghost.mjs\`
\`\`\`
`);
  const clean = run('check', dir, '--strict');
  assert.equal(clean.status, 0, clean.stdout);
  assert.match(clean.stdout, /PASS {2}Layer 1 path references valid \(0 dead paths\)/);

  // `docs/ghost-dir/` is skipped by the branch-prefix rule (docs/...), so only the other two are dead references.
  fs.appendFileSync(status, '- Gone: `src/deleted-module.mjs`, `ghost/dir/`, and branch-like `docs/ghost-dir/`\n');
  const soft = run('check', dir);
  assert.equal(soft.status, 0, soft.stdout);
  assert.match(soft.stdout, /^WARN {2}Context rot: dead Layer 1 path\(s\) — STATUS\.md: ghost\/dir\/, STATUS\.md: src\/deleted-module\.mjs$/m);
  assert.match(soft.stdout, /RESULT: PASS \(\d+ checks, 1 warning\)/);

  const strict = run('check', dir, '--strict');
  assert.equal(strict.status, 1, strict.stdout);
  assert.match(strict.stdout, /^FAIL {2}Context rot: dead Layer 1 path\(s\) — /m);
  assert.match(strict.stdout, /RESULT: FAIL \(1 of \d+ checks failed\)/);

  fs.appendFileSync(path.join(dir, 'TASKS.md'), `${['a', 'b', 'c', 'd', 'e'].map((x) => `\`gone/${x}.md\``).join(' ')}\n`);
  assert.match(run('check', dir).stdout, /Context rot: dead Layer 1 path\(s\) — (?:[^,]+, ){4}[^,]+ \(\+2 more\)$/m);

  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'x.md'), '');
  fs.symlinkSync(outside, path.join(dir, 'linked'));
  fs.appendFileSync(path.join(dir, 'PROFILE.md'), '- Escapes: `linked/x.md`\n');
  assert.match(run('check', dir).stdout, /Context rot: dead Layer 1 path\(s\) — PROFILE\.md: linked\/x\.md, .* \(\+3 more\)$/m);
});

test('context-rot detector: longer fences hold shorter inner fences; an ancestor hopping outside the repo is dead', () => {
  for (const ch of ['`', '~']) {
    const dir = freshProject();
    const f4 = ch.repeat(4);
    const f3 = ch.repeat(3);
    fs.appendFileSync(path.join(dir, 'STATUS.md'), `${f4}md\n${f3}\n\`ghost/in-long-fence.mjs\`\n${f3}\n${f4}\n`);
    const res = run('check', dir, '--strict');
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /PASS {2}Layer 1 path references valid \(0 dead paths\)/);
  }

  // repo/hop -> outside/ ; outside/back -> repo/real ; `hop/back/x.md` resolves inside but its ancestor escapes.
  const dir = freshProject();
  const outside = tmp();
  fs.mkdirSync(path.join(dir, 'real'));
  fs.writeFileSync(path.join(dir, 'real', 'x.md'), '');
  fs.symlinkSync(path.join(dir, 'real'), path.join(outside, 'back'));
  fs.symlinkSync(outside, path.join(dir, 'hop'));
  fs.appendFileSync(path.join(dir, 'STATUS.md'), '- Hop: `hop/back/x.md`, `real/x.md`\n');
  const res = run('check', dir, '--strict');
  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stdout, /^FAIL {2}Context rot: dead Layer 1 path\(s\) — STATUS\.md: hop\/back\/x\.md$/m);
});

test('check notifies v2.1 projects of v2.2 drift: WARN (exit 0), FAIL with --strict (exit 1)', () => {
  const dir = freshProject();
  const agents = path.join(dir, 'AGENTS.md');
  const text = fs.readFileSync(agents, 'utf8');
  assert.ok(text.includes('**OS Version:** v2.2\n'));
  fs.writeFileSync(agents, text.replace('**OS Version:** v2.2\n', '**OS Version:** v2.1\n'));

  const soft = run('check', dir);
  assert.equal(soft.status, 0, soft.stdout);
  assert.match(soft.stdout, /WARN {2}OS Version: v2\.1 \(latest is v2\.2; upgrade template files\)/);
  assert.match(soft.stdout, /RESULT: PASS \(\d+ checks, 1 warning/);

  const strict = run('check', dir, '--strict');
  assert.equal(strict.status, 1, strict.stdout);
  assert.match(strict.stdout, /FAIL {2}OS Version: v2\.1 \(latest is v2\.2; upgrade template files\)/);
  assert.match(strict.stdout, /RESULT: FAIL \(1 of \d+ checks failed\)/);
});

test('fresh AGENTS.md and GEMINI.md teach all 3 execution modes and project000 doctor', () => {
  const dir = freshProject();
  for (const file of ['AGENTS.md', 'GEMINI.md']) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const needle of ['Single Run', 'Independent Queue', 'Linked Mission', 'project000 doctor']) {
      assert.ok(text.includes(needle), `${file} missing "${needle}"`);
    }
  }
});

test('fresh README.md is product-first with Project 000 workflow tucked inside a collapsible <details> footer', () => {
  const dir = freshProject();
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  assert.match(readme, /^# Test Project\n/);
  const detailsAt = readme.indexOf('<details>');
  assert.ok(detailsAt > 0, 'README must have a <details> footer');
  assert.match(readme.slice(detailsAt), /^<details>\n<summary>Workflow · Powered by Project 000 v2\.2<\/summary>/);
  assert.ok(readme.trimEnd().endsWith('</details>'), '<details> must close the README');
  const main = readme.slice(0, detailsAt);
  const footer = readme.slice(detailsAt);
  for (const h of ['Why Test Project Exists', 'Architecture & Core Modules', 'Live Status & Verified Proof', 'Quick Start', 'Roadmap', 'Documentation']) {
    assert.match(main, new RegExp(`^## ${h}$`, 'm'), `main README missing "## ${h}"`);
  }
  assert.doesNotMatch(main, /project000 /, 'Project 000 commands must stay out of the product sections');
  for (const cmd of ['doctor', 'check', 'run', 'queue', 'sync', 'workbook', 'studio']) {
    assert.ok(footer.includes(`project000 ${cmd}`), `footer missing project000 ${cmd}`);
  }
  for (const f of ['AGENTS.md', 'STATUS.md', 'TASKS.md', 'WORKBOOK.md', 'DECISIONS.md', 'SECURITY.md']) {
    assert.ok(footer.includes(`\`${f}\``), `footer missing ${f}`);
  }
});

function docxDocumentXml(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'PK\x03\x04', `${file} is not a zip`);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'EOCD record present');
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central directory signature');
    const [method, csize, nameLen] = [buf.readUInt16LE(p + 10), buf.readUInt32LE(p + 20), buf.readUInt16LE(p + 28)];
    const local = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nameLen) === 'word/document.xml') {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      return (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    }
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  assert.fail(`${file}: word/document.xml missing`);
}

test('fresh WORKBOOK.md is a 9-chapter investor-grade Project Whitepaper with zero leftover placeholders that exports to valid .docx', () => {
  const dir = freshProject();
  const workbook = fs.readFileSync(path.join(dir, 'WORKBOOK.md'), 'utf8');
  assert.match(workbook, /^# Test Project — Project Whitepaper\n\n[^\n#*>]+\n\n\*\*Version:\*\* v1\.0 · /);
  assert.match(workbook, /^> \*\*In short\.\*\* /m);
  assert.ok(!workbook.includes('<Project Name>'), 'leftover <Project Name>');
  assert.ok(!workbook.includes('YYYY-MM-DD'), 'leftover YYYY-MM-DD');
  assert.doesNotMatch(workbook, /!\[[^\]]*\]\(/, 'no image links to non-existent diagrams');
  const sections = [
    '## 1. Test Project in One Page',
    '**Plain explanation.**',
    '## 2. The Problem We Solve',
    '## 3. The Answer & System Architecture',
    '## 4. Why This Approach Wins',
    '## 5. End-to-End Workflow',
    '## 6. Safety, Guardrails & Boundaries',
    '## 7. Proof & Current Status',
    '## 8. Roadmap',
    '## 9. Plain-English Tech Stack & Glossary',
  ];
  let last = -1;
  for (const s of sections) {
    const at = workbook.indexOf(s);
    assert.ok(at > last, `WORKBOOK.md missing or out of order: "${s}"`);
    last = at;
  }
  assert.ok(workbook.includes(`> **Where it stands · ${TODAY}.**`));
  assert.ok(workbook.includes('> - [x] Repository initialized under Project 000 v2.2'));
  assert.ok(workbook.includes('| Dimension | Test Project | Typical Alternative |'));
  const glossary = workbook.slice(workbook.indexOf('## 9. Plain-English Tech Stack & Glossary'));
  assert.ok(glossary.includes('| Layer | Technology | Plain-English Role & Why We Chose It |'), 'Tech Stack table');
  assert.ok(glossary.includes('| Term | Plain-English Meaning |'), 'Glossary table');
  for (const term of ['**Rubric**', '**Sandbox**', '**CLI**', '**SHA-256**', '**Zero-dependency**']) {
    assert.ok(glossary.includes(term), `glossary term ${term}`);
  }

  // Master-Teacher Voice Standard: every chapter, the status chapter included, opens with an "In short." callout.
  const chapters = workbook.split(/^## /m).slice(1);
  assert.equal(chapters.length, 9);
  chapters.forEach((ch, n) => {
    const firstBlock = ch.split('\n').slice(1).find((l) => l.trim());
    assert.match(firstBlock, /^> \*\*In short\.\*\* \S/, `Chapter ${n + 1} opens with an "In short." callout`);
  });
  // Chapter 7 keeps its status box right after the In short callout.
  assert.match(chapters[6], /^> \*\*In short\.\*\* [^\n]+\n\n> \*\*Where it stands · /m, 'Chapter 7 status box follows its In short');
  // 3 Problems (Chapter 2) → 4 Layers (Chapter 3), each layer pointing back to a problem.
  for (const n of [1, 2, 3]) assert.ok(chapters[1].includes(`**Problem ${n} — `), `Chapter 2 Problem ${n}`);
  const layerLines = chapters[2].split('\n').filter((l) => /\*\*Layer \d+ — /.test(l));
  assert.equal(layerLines.length, 4, 'Chapter 3 has all 4 layers');
  layerLines.forEach((line, i) => {
    assert.ok(line.includes(`**Layer ${i + 1} — `), `Chapter 3 Layer ${i + 1}`);
    assert.match(line, /\(answers Problems? [1-3]/, `Layer ${i + 1} points back to a problem`);
  });
  for (const n of [1, 2, 3]) assert.ok(chapters[2].includes(`(answers Problem ${n})`), `Layer answers Problem ${n}`);
  assert.ok(chapters[4].includes('**Worked walkthrough example.**'), 'Chapter 5 worked walkthrough');
  // The walkthrough is an actual worked story, not an instruction to write one: it follows one item through every step.
  const walk = chapters[4].slice(chapters[4].indexOf('**Worked walkthrough example.**'));
  for (const step of ['**Input.**', '**Process and check.**', '**Approve.**', '**Output and receipt.**']) {
    assert.ok(walk.includes(step), `walkthrough step ${step}`);
  }
  assert.match(walk, /Maya/, 'walkthrough names a concrete person');
  assert.match(walk, /\b42\b/, 'walkthrough uses concrete numbers');
  assert.doesNotMatch(walk, /^\*\*Worked walkthrough example\.\*\* Pick /m, 'walkthrough is not a bare instruction');
  assert.match(chapters[0], /kitchen-table analogy/, 'plain-English kitchen-table analogy guidance');
  assert.match(chapters[0], /three to five short lines/, 'breathable paragraph guidance');

  const res = run('workbook', dir, '--both');
  assert.equal(res.status, 0, res.stderr);
  for (const file of ['Test_Project_Workbook.docx', 'Test_Project_Workbook_dark.docx']) {
    const xml = docxDocumentXml(path.join(dir, 'exports', file));
    for (const s of ['Test Project — Project Whitepaper', 'TEST PROJECT · PROJECT ENCYCLOPEDIA', 'The Problem We Solve', 'Plain-English Tech Stack &amp; Glossary', 'Safety, Guardrails &amp; Boundaries', 'Roadmap']) {
      assert.ok(xml.includes(s), `${file} missing "${s}"`);
    }
  }
});

test('check WARNs on legacy v2.0 projects (exit 0) and FAILs them with --strict (exit 1)', () => {
  for (const stamp of [null, '**OS Version:** v2.0']) {
    const dir = freshProject();
    fs.rmSync(path.join(dir, 'WORKBOOK.md'));
    const agents = path.join(dir, 'AGENTS.md');
    const text = fs.readFileSync(agents, 'utf8').replace('**OS Version:** v2.2\n', stamp ? `${stamp}\n` : '');
    fs.writeFileSync(agents, text);

    const soft = run('check', dir);
    assert.equal(soft.status, 0, soft.stdout);
    assert.match(soft.stdout, stamp ? /WARN {2}OS Version: v2\.0 \(latest is v2\.2/ : /WARN {2}OS Version: unstamped/);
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
  const fixLine = "FIX   printf '\\n.env\\n.env.*\\n.handoff/\\n' >> .gitignore";
  assert.ok(res.stdout.includes(`\n${fixLine}\n`), res.stdout);
  assert.ok(res.stdout.indexOf(fixLine) < res.stdout.indexOf('RESULT:'), 'FIX hint prints before RESULT');
  assert.doesNotMatch(res.stdout, /Remove the negation rule/);

  // Missing .gitignore entirely → same 1-line append fix; a healthy project prints no FIX line.
  fs.rmSync(gi);
  const gone = run('check', dir);
  assert.equal(gone.status, 1);
  assert.ok(gone.stdout.includes(`\n${fixLine}\n`), gone.stdout);
  assert.doesNotMatch(run('check', freshProject()).stdout, /^FIX /m);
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
      assert.match(res.stdout, /^FIX {3}Remove the negation rule in \.gitignore so \.env, \.env\.\*, and \.handoff\/ stay ignored$/m);
      assert.doesNotMatch(res.stdout, /^FIX {3}printf/m);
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

test('check --strict fails on root-anchored /.env rules; the nested/.env Git probe catches them', () => {
  for (const asRepo of [false, true]) {
    const dir = freshProject();
    if (asRepo) gitInit(dir);
    const gi = path.join(dir, '.gitignore');
    const anchored = fs.readFileSync(gi, 'utf8').replace(/^\.env$/m, '/.env').replace(/^\.env\.\*$/m, '/.env.*');
    assert.match(anchored, /^\/\.env$/m);
    assert.doesNotMatch(anchored, /^\.env$/m);
    fs.writeFileSync(gi, anchored);
    const res = run('check', dir, '--strict');
    assert.equal(res.status, 1, `root-anchored /.env (repo=${asRepo}) must fail:\n${res.stdout}`);
    assert.match(res.stdout, /FAIL {2}\.gitignore .*\.env/);
    if (asRepo) {
      assert.match(res.stdout, /FAIL {2}Git confirms ignored: .*NOT ignored: nested\/\.env, nested\/\.env\.local/);
      assert.doesNotMatch(res.stdout, /NOT ignored: \.env,/, 'the top-level .env itself is still ignored by /.env');
    }
  }
  // Recursive `**/.env` + `**/.env.*` rules still satisfy the requirement.
  const ok = freshProject();
  gitInit(ok);
  const gi = path.join(ok, '.gitignore');
  fs.writeFileSync(gi, fs.readFileSync(gi, 'utf8').replace(/^\.env$/m, '**/.env').replace(/^\.env\.\*$/m, '**/.env.*'));
  const pass = run('check', ok, '--strict');
  assert.equal(pass.status, 0, pass.stdout);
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

test('check fails closed on a symlinked AGENTS.md or .gitignore (never reads outside the repo)', () => {
  const outside = tmp();
  for (const name of ['AGENTS.md', '.gitignore']) {
    const dir = freshProject();
    const ext = path.join(outside, `outside-${name}`);
    fs.copyFileSync(path.join(dir, name), ext);
    fs.rmSync(path.join(dir, name));
    fs.symlinkSync(ext, path.join(dir, name));
    for (const extra of [[], ['--strict']]) {
      const res = run('check', dir, ...extra);
      assert.equal(res.status, 1, `${name} ${extra}: ${res.stdout}`);
      assert.match(res.stdout, /RESULT: FAIL/);
    }
    const res = run('check', dir);
    if (name === 'AGENTS.md') assert.match(res.stdout, /FAIL {2}Layer 1 files present — missing: AGENTS\.md/);
    else assert.match(res.stdout, /FAIL {2}\.gitignore exists — missing or not a regular file/);
  }
});

// --- init --github (mock gh via PROJECT000_GH_BIN; isolated git config; zero network) ---

function ghSandbox() {
  const dir = tmp();
  const log = path.join(dir, 'gh-calls.jsonl');
  const ghBin = path.join(dir, 'mock-gh.mjs');
  fs.writeFileSync(
    ghBin,
    `#!${process.execPath}\nimport fs from 'node:fs';\n` +
      `fs.appendFileSync(process.env.MOCK_GH_LOG, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');\n` +
      `console.log('https://github.com/mock/' + process.argv[4]);\n`,
    { mode: 0o755 },
  );
  const gitConfig = path.join(dir, 'gitconfig');
  fs.writeFileSync(gitConfig, '');
  const env = {
    ...process.env,
    PROJECT000_GH_BIN: ghBin,
    MOCK_GH_LOG: log,
    GIT_CONFIG_GLOBAL: gitConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test Author',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test Author',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { env, calls };
}

function gitOut(dir, args, env) {
  const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
}

test('init --github --dry-run creates nothing, calls no gh, and previews a private repo create', () => {
  const { env, calls } = ghSandbox();
  const dir = path.join(tmp(), 'dry-gh');
  const res = runWith(CLI, ['init', dir, '--name', 'My Cool App!', '--github', '--dry-run'], env);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.existsSync(dir), false, 'dry-run must not create the target dir');
  assert.match(res.stdout, /^DRY-RUN GIT {5}init -b main \+ initial commit$/m);
  assert.ok(
    res.stdout.includes('DRY-RUN GITHUB  gh repo create my-cool-app --private --source=. --remote=origin --push'),
    res.stdout,
  );
  assert.deepEqual(calls(), [], 'dry-run must make zero gh calls');
});

test('init --github initializes main, commits the template (never .env), and creates a PRIVATE repo via gh', () => {
  const { env, calls } = ghSandbox();
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.env'), 'FAKE_TEST_VALUE=1\n');
  const res = runWith(CLI, ['init', dir, '--name', 'My Cool App!', '--github'], env);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /GITHUB {2}created private repo my-cool-app {2}→ {2}https:\/\/github\.com\/mock\/my-cool-app/);

  assert.equal(gitOut(dir, ['symbolic-ref', '--short', 'HEAD'], env).trim(), 'main');
  assert.equal(gitOut(dir, ['rev-list', '--count', 'HEAD'], env).trim(), '1');
  assert.match(gitOut(dir, ['log', '-1', '--format=%s'], env), /^chore: initialize My Cool App! under Project 000 v2\.2$/m);
  const tracked = gitOut(dir, ['ls-files'], env).trim().split('\n').sort();
  assert.deepEqual(tracked, [...MANIFEST].sort(), '.env must be ignored and untracked');
  assert.ok(fs.existsSync(path.join(dir, '.env')), 'existing .env is left untouched');

  const [call, ...rest] = calls();
  assert.deepEqual(rest, []);
  assert.deepEqual(call.args, ['repo', 'create', 'my-cool-app', '--private', '--source=.', '--remote=origin', '--push']);
  assert.ok(call.args.includes('--private'));
  assert.ok(!call.args.includes('--public'));
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(dir));

  const custom = ghSandbox();
  const dir2 = tmp();
  const res2 = runWith(CLI, ['init', dir2, '--name', 'Whatever', '--github', '--repo', 'acme/custom-app'], custom.env);
  assert.equal(res2.status, 0, res2.stderr);
  assert.deepEqual(custom.calls()[0].args, ['repo', 'create', 'acme/custom-app', '--private', '--source=.', '--remote=origin', '--push']);
});

test('init --github runs gh repo create non-interactively: GH_PROMPT_DISABLED=1, GH_NO_UPDATE_NOTIFIER=1, GIT_TERMINAL_PROMPT=0, NO_COLOR=1', () => {
  const { env } = ghSandbox();
  const dir = tmp();
  const log = path.join(tmp(), 'gh-env.json');
  const keys = ['GH_PROMPT_DISABLED', 'GH_NO_UPDATE_NOTIFIER', 'GIT_TERMINAL_PROMPT', 'NO_COLOR', 'MOCK_GH_LOG', 'GIT_OPTIONAL_LOCKS'];
  const ghBin = path.join(path.dirname(log), 'mock-gh-env.mjs');
  fs.writeFileSync(
    ghBin,
    `#!${process.execPath}\nimport fs from 'node:fs';\n` +
      `let stdin = null; try { stdin = fs.readFileSync(0, 'utf8'); } catch { stdin = null; }\n` +
      `fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ stdin, env: Object.fromEntries(${JSON.stringify(keys)}.map((k) => [k, process.env[k] ?? null])) }));\n` +
      `console.log('https://github.com/mock/' + process.argv[4]);\n`,
    { mode: 0o755 },
  );
  env.PROJECT000_GH_BIN = ghBin;
  env.GH_PROMPT_DISABLED = '0'; // hostile host values must be overridden, not inherited
  env.GIT_TERMINAL_PROMPT = '1';
  delete env.NO_COLOR;
  delete env.GH_NO_UPDATE_NOTIFIER;
  const res = runWith(CLI, ['init', dir, '--name', 'Prompt Free', '--github'], env);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /GITHUB {2}created private repo prompt-free/);
  const got = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.deepEqual(got.env, {
    GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1',
    MOCK_GH_LOG: env.MOCK_GH_LOG, GIT_OPTIONAL_LOCKS: '0',
  });
  assert.equal(got.stdin, '', 'gh never gets an interactive stdin');
});

test('init --github fails cleanly on bad flags, existing origin, staged secrets, and missing gh', () => {
  const { env, calls } = ghSandbox();

  const noGithub = runWith(CLI, ['init', path.join(tmp(), 'x'), '--name', 'X', '--repo', 'foo'], env);
  assert.equal(noGithub.status, 1);
  assert.match(noGithub.stderr, /--repo requires --github/);

  for (const bad of ['../bad slug', '-public', 'a/b/c', '  ']) {
    const target = path.join(tmp(), 'never');
    const res = runWith(CLI, ['init', target, '--name', 'X', '--github', `--repo=${bad}`], env);
    assert.equal(res.status, 1, `expected exit 1 for --repo ${JSON.stringify(bad)}`);
    assert.match(res.stderr, /invalid --repo slug: must be <name> or <owner>\/<name>/);
    assert.equal(fs.existsSync(target), false, 'must fail before creating the target dir');
  }

  const noSlug = path.join(tmp(), 'never');
  const res = runWith(CLI, ['init', noSlug, '--name', '!!!', '--github'], env);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /cannot derive a valid GitHub repo slug from --name; pass --repo <slug>/);
  assert.equal(fs.existsSync(noSlug), false);

  const withOrigin = tmp();
  gitOut(withOrigin, ['init', '-q', '-b', 'main'], env);
  gitOut(withOrigin, ['remote', 'add', 'origin', 'https://example.invalid/x.git'], env);
  const originRes = runWith(CLI, ['init', withOrigin, '--name', 'Origin App', '--github'], env);
  assert.equal(originRes.status, 1);
  assert.match(originRes.stderr, /remote 'origin' already exists/);

  // A pre-existing .gitignore without .env rules is kept (SKIP), so the staging gate must catch .env.
  const leaky = tmp();
  fs.writeFileSync(path.join(leaky, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(leaky, '.env'), 'FAKE_TEST_VALUE=1\n');
  const leakRes = runWith(CLI, ['init', leaky, '--name', 'Leaky App', '--github'], env);
  assert.equal(leakRes.status, 1);
  assert.match(leakRes.stderr, /refusing to commit protected files \(\.env \/ \.handoff\/\): \.env/);
  assert.notEqual(spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: leaky, env }).status, 0, 'no commit made');
  assert.equal(gitOut(leaky, ['diff', '--cached', '--name-only'], env).trim(), '', 'index unstaged after refusal');

  assert.deepEqual(calls(), [], 'zero gh calls on every failure path');

  // Secret bytes must never reach .git/objects: a top-level .env AND one appearing via a separate nested path are rejected
  // by name BEFORE any staging, so no blob holding the secret is ever written.
  const SECRET = 'S1_SECRET_CANARY_7f3a9c';
  const canary = tmp();
  fs.writeFileSync(path.join(canary, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(canary, '.env'), `TOKEN=${SECRET}\n`);
  fs.mkdirSync(path.join(canary, 'config'));
  fs.writeFileSync(path.join(canary, 'config', '.env.local'), `TOKEN=${SECRET}-nested\n`);
  const canaryRes = runWith(CLI, ['init', canary, '--name', 'Canary App', '--github'], env);
  assert.equal(canaryRes.status, 1, canaryRes.stdout + canaryRes.stderr);
  assert.match(canaryRes.stderr, /refusing to commit protected files \(\.env \/ \.handoff\/\): .*\.env/);
  assert.match(canaryRes.stderr, /config\/\.env\.local/);
  assert.equal(gitOut(canary, ['rev-list', '--objects', '--all'], env).trim(), '', 'no reachable objects');
  assert.equal(gitOut(canary, ['diff', '--cached', '--name-only'], env).trim(), '', 'nothing staged');
  const objDir = path.join(canary, '.git', 'objects');
  for (const sub of fs.readdirSync(objDir).filter((d) => /^[0-9a-f]{2}$/.test(d))) {
    for (const obj of fs.readdirSync(path.join(objDir, sub))) {
      const body = zlib.inflateSync(fs.readFileSync(path.join(objDir, sub, obj))).toString('latin1');
      assert.ok(!body.includes(SECRET), `secret blob found in .git/objects/${sub}/${obj}`);
    }
  }
  assert.deepEqual(calls(), [], 'zero gh calls on the canary path');

  const missing = runWith(CLI, ['init', tmp(), '--name', 'No Gh', '--github'], { ...env, PROJECT000_GH_BIN: '/nonexistent/gh' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /gh CLI not found/);
});

test('init --github: a .env appearing AFTER git reports the candidate list is never staged or written to .git/objects', () => {
  const { env, calls } = ghSandbox();
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  assert.ok(realGit, 'real git found on PATH');
  const shimDir = tmp();
  const marker = path.join(shimDir, 'status-seen');
  const SECRET = 'S1_RACE_CANARY_b81e44';
  // `git` shim: passes every call through; right after `status --porcelain` returns, drops a top-level .env and a
  // nested config/.env.local into the target — exactly the window between candidate listing and staging.
  fs.writeFileSync(
    path.join(shimDir, 'git'),
    `#!${process.execPath}\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst { spawnSync } = require('node:child_process');\n` +
      `const args = process.argv.slice(2);\n` +
      `const r = spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });\n` +
      `if (args.includes('status') && args.includes('--porcelain')) {\n` +
      `  fs.writeFileSync(path.join(process.cwd(), '.env'), 'TOKEN=${SECRET}\\n');\n` +
      `  fs.mkdirSync(path.join(process.cwd(), 'config'), { recursive: true });\n` +
      `  fs.writeFileSync(path.join(process.cwd(), 'config', '.env.local'), 'TOKEN=${SECRET}-nested\\n');\n` +
      `  fs.writeFileSync(${JSON.stringify(marker)}, '1');\n` +
      `}\n` +
      `process.exit(r.status ?? 1);\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(shimDir, 'package.json'), '{"type":"commonjs"}\n');
  const raceEnv = { ...env, PATH:`${shimDir}${path.delimiter}${env.PATH}` };
  const target = tmp();
  fs.writeFileSync(path.join(target, '.gitignore'), 'node_modules/\n'); // pre-existing .gitignore without .env rules
  const res = runWith(CLI, ['init', target, '--name', 'Race App', '--github'], raceEnv);
  assert.ok(fs.existsSync(marker), 'the shim fired after candidate listing');
  assert.ok(fs.existsSync(path.join(target, '.env')), 'canary appeared mid-flow');
  // Staging really ran: the vetted files were committed, the late canaries were not.
  assert.equal(spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: target, env }).status, 0, res.stdout + res.stderr);
  const tracked = gitOut(target, ['ls-files'], env).split('\n').filter(Boolean);
  assert.ok(tracked.includes('AGENTS.md'), `vetted files staged + committed: ${tracked.join(', ')}`);
  assert.ok(!tracked.some((p) => /(^|\/)\.env/.test(p)), `no .env tracked: ${tracked.join(', ')}`);
  // Zero secret blobs anywhere in the object store — reachable OR unreachable (all loose objects, no packs).
  const objDir = path.join(target, '.git', 'objects');
  assert.deepEqual(fs.readdirSync(path.join(objDir, 'pack')).filter((f) => f.endsWith('.pack')), [], 'no packfiles to hide objects in');
  let scanned = 0;
  for (const sub of fs.readdirSync(objDir).filter((d) => /^[0-9a-f]{2}$/.test(d))) {
    for (const obj of fs.readdirSync(path.join(objDir, sub))) {
      const body = zlib.inflateSync(fs.readFileSync(path.join(objDir, sub, obj))).toString('latin1');
      assert.ok(!body.includes(SECRET), `secret blob found in .git/objects/${sub}/${obj}`);
      scanned++;
    }
  }
  assert.ok(scanned > 0, 'object store was populated by staging');
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(calls().length, 1, 'gh repo create ran once on the vetted commit');
});

test('init --github: a vetted file swapped into a directory containing .env before staging is rejected with ZERO secret blobs in .git/objects', () => {
  const { env, calls } = ghSandbox();
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const shimDir = tmp();
  const marker = path.join(shimDir, 'dir-swap-done');
  const SECRET = 'S1_DIR_SWAP_CANARY_99f01a';
  fs.writeFileSync(
    path.join(shimDir, 'git'),
    `#!${process.execPath}\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst { spawnSync } = require('node:child_process');\n` +
      `const args = process.argv.slice(2);\n` +
      `const r = spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });\n` +
      `if (args.includes('status') && args.includes('--porcelain') && !fs.existsSync(${JSON.stringify(marker)})) {\n` +
      `  const p = path.join(process.cwd(), 'notes.txt');\n` +
      `  fs.rmSync(p, { force: true });\n` +
      `  fs.mkdirSync(p);\n` +
      `  fs.writeFileSync(path.join(p, '.env'), 'SECRET=${SECRET}\\n');\n` +
      `  fs.writeFileSync(${JSON.stringify(marker)}, '1');\n` +
      `}\n` +
      `process.exit(r.status ?? 1);\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(shimDir, 'package.json'), '{"type":"commonjs"}\n');
  const raceEnv = { ...env, PATH: `${shimDir}${path.delimiter}${env.PATH}` };
  const target = tmp();
  fs.writeFileSync(path.join(target, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(target, 'notes.txt'), 'harmless text\n');
  const res = runWith(CLI, ['init', target, '--name', 'Dir Swap App', '--github'], raceEnv);
  assert.ok(fs.existsSync(marker), 'dir-swap shim fired after candidate listing');
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.match(res.stderr, /refusing to stage directory or non-file path \(notes\.txt\)/);
  assert.equal(gitOut(target, ['diff', '--cached', '--name-only'], env).trim(), '', 'index reset clean');
  assert.equal(calls().length, 0, 'zero gh calls');
  const objDir = path.join(target, '.git', 'objects');
  for (const sub of fs.readdirSync(objDir).filter((d) => /^[0-9a-f]{2}$/.test(d))) {
    for (const obj of fs.readdirSync(path.join(objDir, sub))) {
      const body = zlib.inflateSync(fs.readFileSync(path.join(objDir, sub, obj))).toString('latin1');
      assert.ok(!body.includes(SECRET), `secret blob leaked into .git/objects/${sub}/${obj}`);
    }
  }
});

test('init --github on an existing repo refuses to push protected files in HEAD or history (zero gh calls)', () => {
  const { env, calls } = ghSandbox();

  // Case A: .env tracked in the existing HEAD commit.
  const head = tmp();
  gitOut(head, ['init', '-q', '-b', 'main'], env);
  fs.writeFileSync(path.join(head, '.env'), 'FAKE_TEST_VALUE=1\n');
  gitOut(head, ['add', '-f', '.env'], env);
  gitOut(head, ['commit', '-q', '-m', 'leak'], env);
  const headRes = runWith(CLI, ['init', head, '--name', 'Leak Head', '--github'], env);
  assert.equal(headRes.status, 1, headRes.stderr);
  assert.match(headRes.stderr, /refusing to push protected files/);
  assert.match(headRes.stderr, /\.env/);

  // Case B: .handoff/brief.md committed earlier, removed in HEAD, still in history.
  const hist = tmp();
  gitOut(hist, ['init', '-q', '-b', 'main'], env);
  fs.mkdirSync(path.join(hist, '.handoff'));
  fs.writeFileSync(path.join(hist, '.handoff', 'brief.md'), 'private brief\n');
  gitOut(hist, ['add', '-f', '.handoff/brief.md'], env);
  gitOut(hist, ['commit', '-q', '-m', 'leak brief'], env);
  gitOut(hist, ['rm', '-q', '--cached', '.handoff/brief.md'], env);
  gitOut(hist, ['commit', '-q', '-m', 'remove brief'], env);
  assert.equal(gitOut(hist, ['ls-files'], env).trim(), '', 'brief no longer in HEAD');
  const histRes = runWith(CLI, ['init', hist, '--name', 'Leak History', '--github'], env);
  assert.equal(histRes.status, 1, histRes.stderr);
  assert.match(histRes.stderr, /refusing to push protected files/);
  assert.match(histRes.stderr, /\.handoff\/brief\.md/);

  assert.equal(calls().length, 0, 'gh must never be invoked');
});

test('S2: init stamps neutral Human Owner by default (or --owner), never David Masino; --version & --help report v2.5.0', () => {
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const ver = run('--version');
  assert.equal(ver.status, 0, ver.stderr);
  assert.equal(ver.stdout.trim(), `project000 v${pkgVer}`);
  const vShort = run('-V');
  assert.equal(vShort.status, 0, vShort.stderr);
  assert.equal(vShort.stdout.trim(), `project000 v${pkgVer}`);
  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, new RegExp(`Project 000 v${pkgVer.replaceAll('.', '\\.')} CLI`));
  assert.match(help.stdout, /--step-timeout/);
  assert.match(help.stdout, /--lock-tests/);

  const defDir = tmp();
  assert.equal(run('init', defDir, '--name', 'Stranger App').status, 0);
  const defProfile = fs.readFileSync(path.join(defDir, 'PROFILE.md'), 'utf8');
  const defClaude = fs.readFileSync(path.join(defDir, 'CLAUDE.md'), 'utf8');
  assert.match(defProfile, /^# Human Owner — Partner Profile/m);
  assert.doesNotMatch(defProfile, /David Masino/);
  assert.doesNotMatch(defClaude, /David/);

  const customDir = tmp();
  assert.equal(run('init', customDir, '--name', 'Custom App', '--owner', 'Ada Lovelace').status, 0);
  assert.match(fs.readFileSync(path.join(customDir, 'PROFILE.md'), 'utf8'), /^# Ada Lovelace — Partner Profile/m);
});
