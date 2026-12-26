// Deterministic `project000 upgrade` tests. Zero network; temp dirs in os.tmpdir() only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ZONE1_FILES,
  extractProjectSpecificBlocks,
  extractRepoIdentity,
  findUnwrappedCustomSections,
  stripProjectSpecificBlocks,
  upgradeRepo,
} from '../lib/upgrade.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;
const ZONE2 = ['STATUS.md', 'TASKS.md', 'README.md', 'WORKBOOK.md', 'DECISIONS.md', 'SECURITY.md', '.gitignore'];

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-upgrade-'));
  tmpDirs.push(d);
  return d;
}

function baseEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  env.PROJECT000_STUDIO_CONFIG ??= path.join(tmp(), 'no-registry.json');
  return env;
}

function cli(args, env = baseEnv()) {
  return spawnSync(NODE, [CLI, ...args], { encoding: 'utf8', env });
}

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

// Every file (and symlink target) under dir, excluding .git, as a sorted { rel: content } map.
function snapshot(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (e.isSymbolicLink()) out[rel] = `symlink:${fs.readlinkSync(full)}`;
    else if (e.isDirectory()) snapshot(full, base, out);
    else out[rel] = fs.readFileSync(full, 'utf8');
  }
  return out;
}

function edit(file, fn) {
  fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
}

// A customized legacy v2.2 repo (committed, clean): older pre-slot Zone 1 files + custom Zone 2/3 content.
function legacyRepo({ gitInit = true } = {}) {
  const d = path.join(tmp(), 'solar-lab');
  const r = cli(['init', d, '--name', 'Solar Lab']);
  assert.equal(r.status, 0, r.stderr);
  edit(path.join(d, 'AGENTS.md'), (t) =>
    stripProjectSpecificBlocks(t)
      .replace(/^\*\*OS Revision:\*\*.*\n/m, '')
      .replace('**Final Approver:** Human Owner.', '**Final Approver:** Ada Lovelace.')
      .replace(/^- \*\*Zero-Amnesia Capture Law:\*\*.*\n/m, ''));
  edit(path.join(d, 'PROFILE.md'), (t) => t.replace(/^# .+ — Partner Profile/m, '# Ada Lovelace — Partner Profile'));
  edit(path.join(d, 'GEMINI.md'), (t) => t.replace(/^- \*\*Plan, run, capture:\*\*.*\n/m, ''));
  edit(path.join(d, '.github', 'pull_request_template.md'), (t) => t.replace('Independent Single-Pass Review · Max 2 Attempts', 'Independent 1-round review'));
  fs.writeFileSync(path.join(d, 'STATUS.md'), '# Solar Lab — Status\n\nCustom status: panels at 92%.\n');
  fs.writeFileSync(path.join(d, 'TASKS.md'), '# Solar Lab — Tasks\n\n- [ ] Ship inverter v2\n');
  fs.writeFileSync(path.join(d, 'README.md'), '# Solar Lab\n\nOur product readme.\n');
  fs.writeFileSync(path.join(d, 'WORKBOOK.md'), '# Solar Lab — Project Workbook\n\nChapter 1.\n');
  fs.mkdirSync(path.join(d, 'src'));
  fs.writeFileSync(path.join(d, 'src', 'app.js'), 'console.log("solar");\n');
  if (gitInit) {
    git(d, 'init', '-q', '-b', 'main');
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', 'legacy');
  }
  return d;
}

test('extractRepoIdentity reads Project Name, Final Approver, and Owner Name (with safe fallbacks)', () => {
  const d = legacyRepo({ gitInit: false });
  assert.deepEqual(extractRepoIdentity(d), { projectName: 'Solar Lab', finalApprover: 'Ada Lovelace.', ownerName: 'Ada Lovelace' });
  const bare = path.join(tmp(), 'bare-name');
  fs.mkdirSync(bare);
  fs.writeFileSync(path.join(bare, 'AGENTS.md'), 'no heading\n');
  assert.deepEqual(extractRepoIdentity(bare), { projectName: 'bare-name', finalApprover: null, ownerName: null });
  const linked = path.join(tmp(), 'linked');
  fs.mkdirSync(linked);
  fs.symlinkSync(path.join(d, 'AGENTS.md'), path.join(linked, 'AGENTS.md'));
  assert.equal(extractRepoIdentity(linked).projectName, 'linked', 'symlinked AGENTS.md is never followed');
  assert.deepEqual(ZONE1_FILES, ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md']);
});

test('upgrade --dry-run on a legacy v2.2 repo previews UPDATEs with zero writes', () => {
  const d = legacyRepo();
  fs.rmSync(path.join(d, '.github'), { recursive: true });
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'drop .github');
  const before = snapshot(d);
  const r = cli(['upgrade', d, '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /v2\.2 → v2\.5\.0/);
  assert.match(r.stdout, /UPDATE\s+AGENTS\.md/);
  assert.match(r.stdout, /UPDATE\s+GEMINI\.md/);
  assert.match(r.stdout, /UP-TO-DATE\s+CLAUDE\.md/);
  assert.match(r.stdout, /UP-TO-DATE\s+PROFILE\.md/);
  assert.match(r.stdout, /CREATE\s+\.github\/pull_request_template\.md/);
  assert.match(r.stdout, /Zone 2 Project Brain & Zone 3 App Code: untouched/);
  assert.match(r.stdout, /zero files written/);
  assert.deepEqual(snapshot(d), before, 'dry-run is byte-for-byte read-only');
  assert.ok(!fs.existsSync(path.join(d, '.github')), 'dry-run never creates .github/');
});

test('upgrade applies Zone 1 only, preserves identity, never commits, is idempotent, and passes check --strict', () => {
  const d = legacyRepo();
  const head = git(d, 'rev-parse', 'HEAD');
  const before = snapshot(d);
  const r = cli(['upgrade', d]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /UPDATE\s+AGENTS\.md/);
  assert.match(r.stdout, /UPDATE\s+\.github\/pull_request_template\.md/);
  assert.match(r.stdout, /Review with: git diff \(nothing was committed automatically\)/);

  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.match(agents, /^# Solar Lab — Operating Rules$/m);
  assert.match(agents, /^\*\*OS Revision:\*\* 2\.5\.0$/m);
  assert.match(agents, /^\*\*Final Approver:\*\* Ada Lovelace\.$/m);
  assert.match(agents, /Zero-Amnesia Capture Law/);
  assert.match(fs.readFileSync(path.join(d, 'PROFILE.md'), 'utf8'), /^# Ada Lovelace — Partner Profile/);
  assert.match(fs.readFileSync(path.join(d, '.github', 'pull_request_template.md'), 'utf8'), /Single-Pass Review · Max 2 Attempts/);

  const after = snapshot(d);
  for (const rel of [...ZONE2, path.join('src', 'app.js')]) assert.equal(after[rel], before[rel], `${rel} untouched`);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), 'no files added or removed');

  assert.equal(git(d, 'rev-parse', 'HEAD'), head, 'zero commits');
  assert.equal(git(d, 'diff', '--cached', '--name-only'), '', 'nothing staged');
  assert.deepEqual(git(d, 'diff', '--name-only').trim().split('\n').sort(), ['.github/pull_request_template.md', 'AGENTS.md', 'GEMINI.md']);

  const again = cli(['upgrade', d, '--force']); // Zone 1 is now dirty (unstaged upgrade), so re-run needs --force
  assert.equal(again.status, 0, again.stderr);
  for (const rel of ZONE1_FILES) assert.match(again.stdout, new RegExp(`UP-TO-DATE\\s+${rel.replace(/\./g, '\\.')}`));
  assert.match(again.stdout, /Already up to date/);
  assert.deepEqual(snapshot(d), after, 'second run writes nothing');

  const check = cli(['check', d, '--strict']);
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.doesNotMatch(check.stdout, /update available/);
});

test('upgrade is idempotent on a clean repo (all UP-TO-DATE, status up-to-date)', () => {
  const d = legacyRepo();
  assert.equal(cli(['upgrade', d]).status, 0);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'upgrade');
  const r = upgradeRepo(d);
  assert.equal(r.status, 'up-to-date', r.error);
  assert.ok(r.files.every((f) => f.action === 'up-to-date'));
  assert.equal(r.fromVersion, '2.5.0');
});

test('idempotency compares raw bytes: invalid UTF-8 in a Zone 1 file is rewritten, never reported up-to-date', () => {
  const d = legacyRepo();
  assert.equal(cli(['upgrade', d]).status, 0);
  const file = path.join(d, 'CLAUDE.md');
  const good = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.concat([good, Buffer.from([0xff, 0xfe])]));
  const r = upgradeRepo(d, { force: true });
  assert.equal(r.status, 'upgraded', r.error);
  assert.equal(r.files.find((f) => f.rel === 'CLAUDE.md').action, 'update');
  assert.ok(fs.readFileSync(file).equals(good), 'bytes restored exactly to the rendered template');
});

const PS_A = '<!-- PROJECT-SPECIFIC -->\n## Solar Domain Rules\n- Never exceed 48V on the test bench.\n<!-- /PROJECT-SPECIFIC -->';
const PS_B = '<!-- PROJECT-SPECIFIC -->\n- Inverter firmware changes need a bench log.\n<!-- /PROJECT-SPECIFIC -->';
const PS_C = '<!-- PROJECT-SPECIFIC -->\n- Builder: run `npm run sim` before any PR.\n<!-- /PROJECT-SPECIFIC -->';

test('extractProjectSpecificBlocks: in-order blocks, inline mentions ignored, malformed markers throw naming the file', () => {
  assert.deepEqual(extractProjectSpecificBlocks('# Rules\nno markers\n'), []);
  assert.deepEqual(extractProjectSpecificBlocks(`top\n\n${PS_A}\n\nmiddle\n${PS_B}\n\n`), [PS_A, PS_B]);
  assert.deepEqual(extractProjectSpecificBlocks('Wrap rules in `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->`.\n'), []);
  assert.throws(() => extractProjectSpecificBlocks('<!-- PROJECT-SPECIFIC -->\n- x\n', 'AGENTS.md'), /AGENTS\.md: unclosed/);
  assert.throws(() => extractProjectSpecificBlocks('- x\n<!-- /PROJECT-SPECIFIC -->\n', 'CLAUDE.md'), /CLAUDE\.md: stray/);
  assert.throws(() => extractProjectSpecificBlocks(`<!-- PROJECT-SPECIFIC -->\n${PS_B}\n`, 'GEMINI.md'), /GEMINI\.md: nested/);
});

test('upgrade preserves single + multiple PROJECT-SPECIFIC blocks verbatim in AGENTS.md and CLAUDE.md; re-run is up-to-date', () => {
  const d = legacyRepo();
  edit(path.join(d, 'AGENTS.md'), (t) => t.replace('## Boundaries\n', `${PS_A}\n\n## Boundaries\n`) + `\n${PS_B}\n`);
  edit(path.join(d, 'CLAUDE.md'), (t) => `${t}\n${PS_C}\n`);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'custom rules');
  const r = cli(['upgrade', d]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /UPDATE\s+AGENTS\.md/);
  assert.match(r.stdout, /UP-TO-DATE\s+CLAUDE\.md/, 'template + already-trailing block is recognized as current');

  const tpl = (rel) => fs.readFileSync(path.join(ROOT, 'project-template', rel), 'utf8');
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  const claude = fs.readFileSync(path.join(d, 'CLAUDE.md'), 'utf8');
  assert.match(agents, /^# Solar Lab — Operating Rules$/m);
  assert.ok(agents.endsWith(`\n\n${PS_A}\n\n${PS_B}\n`), 'both AGENTS.md blocks preserved verbatim, in order');
  assert.equal(claude, `${tpl('CLAUDE.md').trimEnd()}\n\n${PS_C}\n`);
  assert.equal(agents.split('<!-- PROJECT-SPECIFIC -->').length - 1, 2 + 1, '2 blocks + 1 inline template mention, no duplicates');

  const after = snapshot(d);
  const again = upgradeRepo(d, { force: true });
  assert.equal(again.status, 'up-to-date', again.error);
  assert.ok(again.files.every((f) => f.action === 'up-to-date'));
  assert.deepEqual(snapshot(d), after, 'second run is byte-for-byte identical');
});

const PS_SLOT = '<!-- PROJECT-SPECIFIC -->\n<!-- Repo-specific rules go here — project000 upgrade always preserves this block -->\n<!-- /PROJECT-SPECIFIC -->';
const wholeLineOpens = (t) => t.split('\n').filter((l) => l.trim() === '<!-- PROJECT-SPECIFIC -->').length;

test('stripProjectSpecificBlocks removes whole-line blocks cleanly and ignores inline backtick mentions', () => {
  assert.equal(stripProjectSpecificBlocks(`# Rules\n- a\n\n${PS_A}\n\n${PS_B}\n`), '# Rules\n- a\n');
  assert.equal(stripProjectSpecificBlocks(`top\n\n${PS_A}\n\nbottom\n`), 'top\n\nbottom\n');
  const inline = 'Wrap rules in `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->`.\n';
  assert.equal(stripProjectSpecificBlocks(inline), inline);
  assert.equal(stripProjectSpecificBlocks('no markers\n'), 'no markers\n');
});

test('fresh init stamps AGENTS.md with the pre-stamped safe-box slot and passes check --strict', () => {
  const d = path.join(tmp(), 'fresh');
  assert.equal(cli(['init', d, '--name', 'Fresh']).status, 0);
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.ok(agents.endsWith(`\n\n${PS_SLOT}\n`), 'slot is the last block, after one blank line');
  assert.equal(wholeLineOpens(agents), 1);
  assert.match(agents, /Project-Specific Rules \(Auto-Wrapped\)/);
  const check = cli(['check', d, '--strict']);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test('legacy pre-slot repo receives the default slot exactly once; re-run is byte-for-byte up-to-date', () => {
  const d = legacyRepo();
  assert.equal(wholeLineOpens(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8')), 0, 'legacy fixture is genuinely pre-slot');
  const r = upgradeRepo(d);
  assert.equal(r.status, 'upgraded', r.error);
  assert.deepEqual(r.warnings, []);
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.ok(agents.endsWith(`\n\n${PS_SLOT}\n`));
  assert.equal(wholeLineOpens(agents), 1);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'upgrade');
  const after = snapshot(d);
  const again = upgradeRepo(d);
  assert.equal(again.status, 'up-to-date', again.error);
  assert.deepEqual(snapshot(d), after, 'zero duplicate slots, zero bytes changed');
});

test('untouched default slot is discarded when real custom blocks exist; only custom blocks kept, idempotent', () => {
  const d = path.join(tmp(), 'mixed');
  assert.equal(cli(['init', d, '--name', 'Mixed']).status, 0);
  edit(path.join(d, 'AGENTS.md'), (t) => t.replace('## Boundaries\n', `${PS_A}\n\n## Boundaries\n`));
  edit(path.join(d, 'CLAUDE.md'), (t) => `${t}\n${PS_SLOT}\n\n${PS_C}\n`);
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'mixed');
  const r = upgradeRepo(d);
  assert.equal(r.status, 'upgraded', r.error);
  assert.deepEqual(r.warnings, []);
  const tpl = (rel) => fs.readFileSync(path.join(ROOT, 'project-template', rel), 'utf8');
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.ok(agents.endsWith(`\n\n${PS_A}\n`), 'custom block moved to the end, placeholder dropped');
  assert.doesNotMatch(agents, /Repo-specific rules go here/);
  assert.equal(wholeLineOpens(agents), 1);
  assert.equal(fs.readFileSync(path.join(d, 'CLAUDE.md'), 'utf8'), `${tpl('CLAUDE.md').trimEnd()}\n\n${PS_C}\n`);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'upgrade');
  const after = snapshot(d);
  assert.equal(upgradeRepo(d).status, 'up-to-date');
  assert.deepEqual(snapshot(d), after);
});

test('findUnwrappedCustomSections is per-file scoped and ignores wrapped/fenced headings', () => {
  const tpl = (rel) => fs.readFileSync(path.join(ROOT, 'project-template', rel), 'utf8');
  assert.deepEqual(findUnwrappedCustomSections(`${tpl('.github/pull_request_template.md')}\n## Checklist\n`, tpl('.github/pull_request_template.md'), '.github/pull_request_template.md'), []);
  assert.deepEqual(findUnwrappedCustomSections('# PR\n## Verification\n', '# PR\n', '.github/pull_request_template.md'), [], 'historical PR heading');
  assert.deepEqual(findUnwrappedCustomSections(`${tpl('CLAUDE.md')}\n## Verification\n- x\n`, tpl('CLAUDE.md'), 'CLAUDE.md'), ['## Verification']);
  assert.deepEqual(findUnwrappedCustomSections('## Verification\n## Verification\n', '', 'CLAUDE.md'), ['## Verification'], 'unique');
  const agentsTpl = tpl('AGENTS.md');
  const legacyAgents = `${agentsTpl}\n## Core Operating Laws\n## Explicit Approval Gates\n## Security & Tone Pointers\n`;
  assert.deepEqual(findUnwrappedCustomSections(legacyAgents, agentsTpl, 'AGENTS.md'), [], 'standard + historical AGENTS headings');
  assert.deepEqual(findUnwrappedCustomSections(`${agentsTpl}\n${PS_A}\n`, agentsTpl, 'AGENTS.md'), [], 'wrapped heading ignored');
  const fenced = `${agentsTpl}\n\`\`\`md\n## Not A Heading\n\`\`\`\n~~~\n## Also Not\n~~~\n`;
  assert.deepEqual(findUnwrappedCustomSections(fenced, agentsTpl, 'AGENTS.md'), [], 'fenced headings ignored');
  assert.deepEqual(findUnwrappedCustomSections(`${agentsTpl}\n## SolQuante Domain Rules\n`, agentsTpl, 'AGENTS.md'), ['## SolQuante Domain Rules']);
  assert.deepEqual(findUnwrappedCustomSections('## Communication Style\n', '', 'AGENTS.md'), ['## Communication Style'], 'PROFILE history never exempts AGENTS');
  const nested = `${agentsTpl}\n~~~markdown\n~~~yaml\n## Example inside code\n~~~\n\n## Deployment Rules\n- Deploy only on Fridays.\n`;
  assert.deepEqual(findUnwrappedCustomSections(nested, agentsTpl, 'AGENTS.md'), ['## Deployment Rules'], 'info-string line never closes a fence');
  const claudeTpl = tpl('CLAUDE.md');
  const inlineSpan = `${claudeTpl}\n\`\`\`npm test\`\`\`\n\n## Deployment Rules\n- Never deploy on Fridays.\n`;
  assert.deepEqual(findUnwrappedCustomSections(inlineSpan, claudeTpl, 'CLAUDE.md'), ['## Deployment Rules'], 'single-line triple-backtick code span never opens a fence');
  const listFence4 = `${claudeTpl}\n10. Run checks before PR:\n    \`\`\`sh\n    ## shell comment inside list fence\n    echo ok\n    \`\`\`\n\n## Deployment Rules\n- Require staging sign-off.\n`;
  assert.deepEqual(findUnwrappedCustomSections(listFence4, claudeTpl, 'CLAUDE.md'), ['## Deployment Rules'], '4-space list-indented fence closes cleanly before custom heading');
  const listFenceDirect = `${claudeTpl}\n- \`\`\`sh\n  ## comment in direct list fence\n  echo ok\n  \`\`\`\n\n## Deployment Rules\n- Require staging sign-off.\n`;
  assert.deepEqual(findUnwrappedCustomSections(listFenceDirect, claudeTpl, 'CLAUDE.md'), ['## Deployment Rules'], 'fence starting on list-item line closes cleanly before custom heading');
  const indentedCode = `${claudeTpl}\nExample fence line:\n\n    \`\`\`sh\n\n## Deployment Rules\n- Keep this.\n`;
  assert.deepEqual(findUnwrappedCustomSections(indentedCode, claudeTpl, 'CLAUDE.md'), ['## Deployment Rules'], 'non-list 4-space indented code never opens a fence');
});

test('CLAUDE.md with single-line triple-backtick span or list-indented shell fence still blocks unforced upgrade with zero writes', () => {
  const inputs = [
    ['inline-span', '\n```npm test```\n\n## Deployment Rules\n- Never deploy on Fridays.\n'],
    ['list-shell-fence', '\n10. Run checks:\n    ```sh\n    ## shell comment\n    npm test\n    ```\n\n## Deployment Rules\n- Require staging sign-off.\n'],
    ['bullet-shell-fence', '\n- ```sh\n  ## shell comment\n  npm test\n  ```\n\n## Deployment Rules\n- Require staging sign-off.\n'],
    ['tab-indented-list-fence', '\n- ```sh\n\techo ok\n  ```\n\n## Deployment Rules\n- Require staging sign-off.\n'],
    ['fence-in-html-comment', '\n<!-- Example delimiter\n```\n-->\n\n## Deployment Rules\n- Require staging sign-off.\n'],
    ['nested-list-unclosed-fence', '\n- parent\n  - child\n  ```sh\n  echo ok\n\n## Deployment Rules\n- Require staging sign-off.\n'],
  ];
  for (const [label, snippet] of inputs) {
    const d = legacyRepo();
    edit(path.join(d, 'CLAUDE.md'), (t) => `${t}${snippet}`);
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', label);
    const before = snapshot(d);
    const r = cli(['upgrade', d]);
    assert.equal(r.status, 1, `${label}: expected fail-closed exit 1, got stdout=${r.stdout}`);
    assert.match(r.stderr, /^ERROR .*CLAUDE\.md \(## Deployment Rules\)/m, `${label}: missing heading in error`);
    assert.deepEqual(snapshot(d), before, `${label}: unforced upgrade must write zero files`);
  }
});

test('custom comment-only PROJECT-SPECIFIC block is never treated as the default placeholder', () => {
  const d = path.join(tmp(), 'comment-rule');
  assert.equal(cli(['init', d, '--name', 'CommentRule']).status, 0);
  const CUSTOM_COMMENT = '<!-- PROJECT-SPECIFIC -->\n<!-- Require two sign-offs before deployment. -->\n<!-- /PROJECT-SPECIFIC -->';
  edit(path.join(d, 'AGENTS.md'), (t) => `${t}\n${CUSTOM_COMMENT}\n`);
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'custom comment block');
  const r = upgradeRepo(d);
  assert.equal(r.status, 'upgraded', r.error);
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.ok(agents.endsWith(`\n\n${CUSTOM_COMMENT}\n`), 'custom comment-only block preserved while default slot dropped');
  assert.doesNotMatch(agents, /Repo-specific rules go here/);
  assert.equal(wholeLineOpens(agents), 1);
});

test('a visible rule between two comments is a real block, never a placeholder: both custom blocks survive verbatim', () => {
  const d = path.join(tmp(), 'signoff');
  assert.equal(cli(['init', d, '--name', 'SignOff']).status, 0);
  const SIGN = '<!-- PROJECT-SPECIFIC -->\n<!-- owner --> Require two sign-offs. <!-- required -->\n<!-- /PROJECT-SPECIFIC -->';
  edit(path.join(d, 'AGENTS.md'), (t) => `${t}\n${SIGN}\n\n${PS_B}\n`);
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'signoff');
  const r = upgradeRepo(d);
  assert.equal(r.status, 'upgraded', r.error);
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.ok(agents.endsWith(`\n\n${SIGN}\n\n${PS_B}\n`), 'both custom blocks preserved verbatim, in order');
  assert.doesNotMatch(agents, /Repo-specific rules go here/);
  assert.equal(wholeLineOpens(agents), 2);
});

test('duplicate default slots collapse to one on first upgrade; second upgrade is byte-for-byte identical', () => {
  const d = path.join(tmp(), 'dupslot');
  assert.equal(cli(['init', d, '--name', 'DupSlot']).status, 0);
  edit(path.join(d, 'AGENTS.md'), (t) => `${t}\n${PS_SLOT}\n`);
  assert.equal(wholeLineOpens(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8')), 2);
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'dup');
  const dry = upgradeRepo(d, { dryRun: true });
  assert.equal(dry.files.find((f) => f.rel === 'AGENTS.md').action, 'update', 'duplicate slots never report up-to-date');
  const r = upgradeRepo(d);
  assert.equal(r.status, 'upgraded', r.error);
  const agents = fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8');
  assert.equal(wholeLineOpens(agents), 1);
  assert.ok(agents.endsWith(`\n\n${PS_SLOT}\n`));
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'upgrade');
  const after = snapshot(d);
  assert.equal(upgradeRepo(d).status, 'up-to-date');
  assert.deepEqual(snapshot(d), after);
});

test('unwrapped custom ## sections: dry-run WARNs, real upgrade fails closed, --force applies, wrapping fixes it', () => {
  const CUSTOM = '## SolQuante Domain Rules\n- Never trade without a stop.\n';
  const d = legacyRepo();
  edit(path.join(d, 'AGENTS.md'), (t) => `${t}\n${CUSTOM}`);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'unwrapped');
  const warnRe = /^WARN {2}AGENTS\.md: custom section\(s\) outside <!-- PROJECT-SPECIFIC --> \(## SolQuante Domain Rules\)/m;

  let before = snapshot(d);
  const dry = cli(['upgrade', d, '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, warnRe);
  const dryJson = JSON.parse(cli(['upgrade', d, '--dry-run', '--json']).stdout);
  assert.deepEqual(dryJson.results[0].warnings, [{ rel: 'AGENTS.md', headings: ['## SolQuante Domain Rules'] }]);
  assert.deepEqual(snapshot(d), before, 'committed dry-run writes nothing');

  edit(path.join(d, 'CLAUDE.md'), (t) => `${t}\n## Verification\n- x\n`); // uncommitted
  before = snapshot(d);
  const dirtyDry = cli(['upgrade', d, '--dry-run']);
  assert.equal(dirtyDry.status, 0, dirtyDry.stderr);
  assert.match(dirtyDry.stdout, warnRe);
  assert.match(dirtyDry.stdout, /^WARN {2}CLAUDE\.md: .*\(## Verification\)/m);
  assert.match(dirtyDry.stdout, /^NOTE {2}uncommitted changes in Zone 1 file\(s\): CLAUDE\.md/m);
  const dirtyJson = JSON.parse(cli(['upgrade', d, '--dry-run', '--json']).stdout).results[0];
  assert.deepEqual(dirtyJson.warnings.map((w) => w.rel), ['AGENTS.md', 'CLAUDE.md']);
  assert.deepEqual(snapshot(d), before, 'uncommitted dry-run writes nothing');

  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'more unwrapped');
  before = snapshot(d);
  const real = cli(['upgrade', d]);
  assert.equal(real.status, 1, real.stdout);
  assert.match(real.stderr, /^ERROR .*AGENTS\.md \(## SolQuante Domain Rules\).*CLAUDE\.md \(## Verification\).*wrap them in <!-- PROJECT-SPECIFIC --> or pass --force/m);
  assert.deepEqual(snapshot(d), before, 'fail closed: zero Zone 1 files written');

  const forced = cli(['upgrade', d, '--force']);
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, warnRe);
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^\*\*OS Revision:\*\* 2\.5\.0$/m);

  const w = legacyRepo();
  edit(path.join(w, 'AGENTS.md'), (t) => `${t}\n<!-- PROJECT-SPECIFIC -->\n${CUSTOM}<!-- /PROJECT-SPECIFIC -->\n`);
  git(w, 'add', '-A');
  git(w, 'commit', '-q', '-m', 'wrapped');
  const ok = cli(['upgrade', w, '--json']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).results[0].warnings, []);
  assert.ok(fs.readFileSync(path.join(w, 'AGENTS.md'), 'utf8').endsWith(`\n\n<!-- PROJECT-SPECIFIC -->\n${CUSTOM}<!-- /PROJECT-SPECIFIC -->\n`), 'preserved verbatim');
});

test('malformed PROJECT-SPECIFIC markers fail closed: exit 1, zero files written (dry-run + real)', () => {
  const cases = {
    unclosed: (t) => `${t}\n<!-- PROJECT-SPECIFIC -->\n- lost rule\n`,
    stray: (t) => `${t}\n- orphan\n<!-- /PROJECT-SPECIFIC -->\n`,
    nested: (t) => `${t}\n<!-- PROJECT-SPECIFIC -->\n${PS_C}\n`,
  };
  for (const [kind, mutate] of Object.entries(cases)) {
    const d = legacyRepo(); // AGENTS.md + GEMINI.md need UPDATEs, so any partial write would show up
    edit(path.join(d, 'CLAUDE.md'), mutate);
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', kind);
    const before = snapshot(d);
    for (const args of [['upgrade', d, '--dry-run'], ['upgrade', d]]) {
      const r = cli(args);
      assert.equal(r.status, 1, `${kind} ${args.join(' ')}: ${r.stdout}`);
      assert.match(r.stderr, new RegExp(`CLAUDE\\.md: ${kind}`));
      assert.deepEqual(snapshot(d), before, `${kind}: zero files written`);
    }
  }
});

test('dirty Zone 1 blocks upgrade (unless --force); dirty Zone 2/3 never blocks', () => {
  const d = legacyRepo();
  fs.appendFileSync(path.join(d, 'PROFILE.md'), 'local tweak\n');
  const before = snapshot(d);
  const r = cli(['upgrade', d]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^ERROR .*uncommitted changes in Zone 1 file\(s\): PROFILE\.md/m);
  assert.deepEqual(snapshot(d), before, 'nothing touched');

  fs.writeFileSync(path.join(d, '.github', 'new-untracked-is-fine.txt'), 'x');
  const forced = cli(['upgrade', d, '--force']);
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /UPDATE\s+PROFILE\.md/);
  assert.doesNotMatch(fs.readFileSync(path.join(d, 'PROFILE.md'), 'utf8'), /local tweak/);

  const z = legacyRepo();
  fs.appendFileSync(path.join(z, 'STATUS.md'), 'dirty zone 2\n');
  fs.appendFileSync(path.join(z, 'src', 'app.js'), '// dirty zone 3\n');
  fs.writeFileSync(path.join(z, 'src', 'untracked.js'), '1\n');
  const ok = cli(['upgrade', z]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(fs.readFileSync(path.join(z, 'STATUS.md'), 'utf8'), /dirty zone 2/);

  const staged = legacyRepo();
  edit(path.join(staged, 'CLAUDE.md'), (t) => `${t}staged\n`);
  git(staged, 'add', 'CLAUDE.md');
  const s = cli(['upgrade', staged]);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /Zone 1 file\(s\): CLAUDE\.md/);
});

test('self-repo protection: explicit target refused; --all skips Project 000 and upgrades the rest', () => {
  const agentsBefore = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  const r = cli(['upgrade', ROOT]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^ERROR .*refusing to overwrite Project 000's own source repository/m);
  const dry = cli(['upgrade', ROOT, '--dry-run']);
  assert.equal(dry.status, 1);

  const d = legacyRepo();
  const config = path.join(tmp(), 'studio-projects.json');
  fs.writeFileSync(config, JSON.stringify({ projects: [ROOT, d] }));
  const env = baseEnv({ PROJECT000_STUDIO_CONFIG: config });
  const all = cli(['upgrade', '--all'], env);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /^SKIP {2}.* \(Project 000 source repo\)$/m);
  assert.match(all.stdout, /UPDATE\s+AGENTS\.md/);
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^\*\*OS Revision:\*\* 2\.5\.0$/m);
  assert.equal(fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8'), agentsBefore, 'Project 000 AGENTS.md untouched');

  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'upgrade');
  const json = cli(['upgrade', '--all', '--json'], env);
  assert.equal(json.status, 0, json.stderr);
  const data = JSON.parse(json.stdout);
  assert.equal(data.dry_run, false);
  assert.equal(data.cli_version, '2.5.0');
  assert.deepEqual(data.results.map((x) => x.status), ['skipped-self', 'up-to-date']);

  const empty = cli(['upgrade', '--all'], baseEnv({ PROJECT000_STUDIO_CONFIG: path.join(tmp(), 'missing.json') }));
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /No registered projects in .*\. Register with: project000 register <dir\.\.\.> \(or: project000 register --scan ~\/code\)/);
  const emptyJson = cli(['upgrade', '--all', '--json', '--dry-run'], baseEnv({ PROJECT000_STUDIO_CONFIG: path.join(tmp(), 'missing.json') }));
  assert.deepEqual(JSON.parse(emptyJson.stdout), { dry_run: true, cli_version: '2.5.0', results: [] });
});

test('security & input guards: symlinks, uninitialized dirs, bad args → exit 1 with zero writes', () => {
  const real = legacyRepo({ gitInit: false });
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(real, link);

  const linkedAgents = legacyRepo({ gitInit: false });
  const outside = path.join(tmp(), 'outside-AGENTS.md');
  fs.writeFileSync(outside, '# Outside — Operating Rules\n');
  fs.rmSync(path.join(linkedAgents, 'AGENTS.md'));
  fs.symlinkSync(outside, path.join(linkedAgents, 'AGENTS.md'));

  const linkedGithub = legacyRepo({ gitInit: false });
  const outsideDir = tmp();
  fs.rmSync(path.join(linkedGithub, '.github'), { recursive: true });
  fs.symlinkSync(outsideDir, path.join(linkedGithub, '.github'));

  const linkedClaude = legacyRepo({ gitInit: false });
  const outsideClaude = path.join(tmp(), 'outside-CLAUDE.md');
  fs.writeFileSync(outsideClaude, 'outside\n');
  fs.rmSync(path.join(linkedClaude, 'CLAUDE.md'));
  fs.symlinkSync(outsideClaude, path.join(linkedClaude, 'CLAUDE.md'));

  const uninit = tmp();
  fs.writeFileSync(path.join(uninit, 'README.md'), 'hi\n');
  const file = path.join(tmp(), 'f.txt');
  fs.writeFileSync(file, 'x');
  // Unrelated repo whose AGENTS.md is bullet-only (no `## ` headings, no Project 000 marker) — never overwritten.
  const unrelated = tmp();
  fs.writeFileSync(path.join(unrelated, 'AGENTS.md'), '- Use pnpm.\n- Run lint before commit.\n');

  const cases = [
    [[unrelated], /AGENTS\.md is not a Project 000 rules file[\s\S]*run project000 init/],
    [[link], /target is a symlink/],
    [[linkedAgents], /refusing to follow symlink: AGENTS\.md/],
    [[linkedGithub], /refusing to write through symlink: \.github/],
    [[linkedClaude], /refusing to write through symlink: CLAUDE\.md/],
    [[uninit], /not initialized with Project 000 \(missing AGENTS\.md\); run project000 init first/],
    [[file], /not a directory/],
    [[path.join(uninit, 'missing')], /does not exist/],
    [[real, '--all'], /either \[target-dir\] or --all/],
    [[real, real], /at most one \[target-dir\]/],
    [[real, '--bogus'], /Unknown option/],
    [[real, '--name', '  '], /--name must not be empty/],
  ];
  const watched = [real, linkedAgents, linkedGithub, linkedClaude, uninit, outsideDir, unrelated];
  const before = watched.map((w) => snapshot(w));
  const outsideBefore = [fs.readFileSync(outside, 'utf8'), fs.readFileSync(outsideClaude, 'utf8')];
  for (const [args, re] of cases) {
    for (const extra of [[], ['--force']]) {
      const r = cli(['upgrade', ...args, ...extra]);
      assert.equal(r.status, 1, `${args.join(' ')} ${extra.join(' ')}: ${r.stdout}`);
      assert.match(r.stderr, /^ERROR /m);
      assert.match(r.stderr, re);
      assert.equal(r.stdout, '');
    }
  }
  assert.deepEqual(watched.map((w) => snapshot(w)), before, 'zero writes');
  assert.deepEqual([fs.readFileSync(outside, 'utf8'), fs.readFileSync(outsideClaude, 'utf8')], outsideBefore);
});

test('--json single target is clean parseable JSON; --name overrides Project Name', () => {
  const d = legacyRepo();
  const dry = cli(['upgrade', d, '--dry-run', '--json']);
  assert.equal(dry.status, 0, dry.stderr);
  const data = JSON.parse(dry.stdout);
  assert.equal(data.dry_run, true);
  assert.equal(data.cli_version, '2.5.0');
  assert.equal(data.results.length, 1);
  const [res] = data.results;
  assert.equal(res.status, 'dry-run');
  assert.equal(res.projectName, 'Solar Lab');
  assert.equal(res.fromVersion, '2.2');
  assert.equal(res.toVersion, '2.5.0');
  assert.equal(res.error, null);
  assert.deepEqual(res.files.map((f) => f.rel), ZONE1_FILES);
  assert.equal(res.files.find((f) => f.rel === 'AGENTS.md').action, 'update');

  const renamed = cli(['upgrade', d, '--json', '--name', 'Solar Lab Pro']);
  assert.equal(renamed.status, 0, renamed.stderr);
  assert.equal(JSON.parse(renamed.stdout).results[0].status, 'upgraded');
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^# Solar Lab Pro — Operating Rules$/m);

  const bad = cli(['upgrade', ROOT, '--json']);
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).results[0].status, 'error');
});

// A clean committed repo whose AGENTS.md is stamped by a NEWER CLI (v9.9.9) than this one.
function aheadRepo() {
  const d = legacyRepo();
  edit(path.join(d, 'AGENTS.md'), (t) => t.replace(/^(# .+ — Operating Rules\n)/m, '$1\n**OS Revision:** 9.9.9\n'));
  edit(path.join(d, 'GEMINI.md'), (t) => `${t}\n- newer-cli rule\n`);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'stamped by newer cli');
  return d;
}

test('downgrade guard: a repo stamped by a newer CLI is refused (zero writes); dry-run WARNs; --force overrides', () => {
  const d = aheadRepo();
  const before = snapshot(d);

  const r = upgradeRepo(d);
  assert.equal(r.status, 'error');
  assert.equal(r.ahead, true);
  assert.equal(r.fromVersion, '9.9.9');
  assert.match(r.error, /refusing to downgrade repo from v9\.9\.9 to older CLI v2\.5\.0 \(upgrade the CLI first, or pass --force\)/);
  assert.deepEqual(snapshot(d), before, 'refused downgrade writes nothing');

  const human = cli(['upgrade', d]);
  assert.equal(human.status, 1);
  assert.match(human.stderr, /^ERROR .*refusing to downgrade repo from v9\.9\.9/m);
  assert.deepEqual(snapshot(d), before);

  const dry = cli(['upgrade', d, '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /^WARN {2}repo is v9\.9\.9 \(newer than CLI v2\.5\.0\) — a real upgrade will refuse to downgrade unless --force is passed$/m);
  const dryJson = JSON.parse(cli(['upgrade', d, '--dry-run', '--json']).stdout);
  assert.equal(dryJson.results[0].ahead, true);
  assert.equal(dryJson.results[0].status, 'dry-run');
  assert.deepEqual(snapshot(d), before, 'dry-run stays read-only');

  const forced = upgradeRepo(d, { force: true });
  assert.equal(forced.status, 'upgraded', forced.error);
  assert.equal(forced.ahead, true);
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /^\*\*OS Revision:\*\* 2\.5\.0$/m);

  // Equal or older repos are never flagged ahead.
  assert.equal(upgradeRepo(legacyRepo(), { dryRun: true }).ahead, false);
});

test('dirtyZone1 fails closed: a broken Git repo is never assumed clean (zero writes, even when dry-run)', () => {
  const d = legacyRepo();
  edit(path.join(d, 'GEMINI.md'), (t) => `${t}\n- uncommitted local rule\n`);
  // Point .git at a missing gitdir: git reports "not a git repository", but a .git entry exists → must throw.
  fs.rmSync(path.join(d, '.git'), { recursive: true, force: true });
  fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.join(tmp(), 'missing-gitdir')}\n`);
  const before = snapshot(d);
  for (const opts of [{}, { dryRun: true }]) {
    const r = upgradeRepo(d, opts);
    assert.equal(r.status, 'error', JSON.stringify(opts));
    assert.match(r.error, /^git rev-parse failed \(refusing to assume clean Zone 1\): /);
  }
  const res = cli(['upgrade', d]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /refusing to assume clean Zone 1/);
  assert.deepEqual(snapshot(d), before, 'zero writes on a broken repo');

  // A genuine non-repo (no .git entry) is still upgradable.
  assert.equal(upgradeRepo(legacyRepo({ gitInit: false })).status, 'upgraded');
});

test('atomic writes: sibling temp file + rename, AGENTS.md (OS Revision stamp) written LAST, failures leave dest intact', (t) => {
  const d = legacyRepo();
  fs.rmSync(path.join(d, '.github'), { recursive: true });
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'drop .github');
  const realRename = fs.renameSync;
  const renames = [];
  t.mock.method(fs, 'renameSync', (from, to) => {
    renames.push({ from, to });
    return realRename(from, to);
  });
  const r = upgradeRepo(d);
  assert.equal(r.status, 'upgraded', r.error);
  const rels = renames.map(({ to }) => path.relative(d, to));
  assert.deepEqual([...rels].sort(), ['.github/pull_request_template.md', 'AGENTS.md', 'GEMINI.md'].sort());
  assert.equal(rels.at(-1), 'AGENTS.md', 'AGENTS.md is renamed into place last');
  for (const { from, to } of renames) {
    assert.equal(path.dirname(from), path.dirname(to), 'temp file is a sibling (same filesystem, atomic rename)');
    assert.match(path.basename(from), /^\..+\.p000-[0-9a-f]{12}\.tmp$/);
    assert.ok(!fs.existsSync(from), 'temp file consumed by rename');
  }
  assert.equal(fs.statSync(path.join(d, 'GEMINI.md')).mode & 0o777, 0o644);

  // A failure mid-pass (GEMINI.md rename throws) leaves GEMINI.md + AGENTS.md untouched and no temp litter.
  const d2 = legacyRepo();
  const before = snapshot(d2);
  t.mock.restoreAll();
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(to) === 'GEMINI.md') throw Object.assign(new Error('simulated disk full'), { code: 'ENOSPC' });
    return realRename(from, to);
  });
  const fail = upgradeRepo(d2);
  assert.equal(fail.status, 'error');
  assert.match(fail.error, /upgrade failed on GEMINI\.md: simulated disk full/);
  const after = snapshot(d2);
  assert.equal(after['GEMINI.md'], before['GEMINI.md'], 'dest never truncated in place');
  assert.equal(after['AGENTS.md'], before['AGENTS.md'], 'OS Revision stamp not moved: AGENTS.md is written last');
  assert.deepEqual(Object.keys(after).filter((k) => k.endsWith('.tmp')), [], 'no temp files left behind');
});

// ── upgrade --commit ──

const COMMIT_MSG = 'chore(os): upgrade Project 000 OS rules to v2.5.0';
const WRITTEN = ['.github/pull_request_template.md', 'AGENTS.md', 'GEMINI.md']; // what legacyRepo() needs updated
const lines = (s) => s.split('\n').filter(Boolean).sort();
const stagedNames = (d) => git(d, 'diff', '--cached', '--name-only');

// Repo-local identity and hooks path, so the CLI's own git commit never depends on the machine's global Git config.
function configureRepo(d) {
  git(d, 'config', 'user.name', 'Test');
  git(d, 'config', 'user.email', 'test@example.invalid');
  git(d, 'config', 'commit.gpgsign', 'false');
  git(d, 'config', 'core.hooksPath', path.join(d, '.git', 'hooks'));
  return d;
}
const commitRepo = () => configureRepo(legacyRepo());

function unbornRepo() {
  const d = legacyRepo({ gitInit: false });
  git(d, 'init', '-q', '-b', 'main');
  return configureRepo(d);
}

function preCommitHook(d, body) {
  const hook = path.join(d, '.git', 'hooks', 'pre-commit');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

// Refused with exit 1 and zero writes, for both the real run and the dry-run; HEAD and the index stay as they were.
function assertRefused(d, re, { env = baseEnv(), extra = [], isRepo = true } = {}) {
  const state = () => [snapshot(d), ...(isRepo ? [git(d, 'rev-parse', 'HEAD'), git(d, 'ls-files', '-s', '-v')] : [])];
  const before = state();
  for (const mode of [[], ['--dry-run']]) {
    const r = cli(['upgrade', d, '--commit', ...extra, ...mode], env);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, re);
    assert.deepEqual(state(), before, 'zero writes, zero commits, index untouched');
  }
}

test('upgrade --commit: commits ONLY the written Zone 1 files, leaves dirty app code alone, and is idempotent', () => {
  const d = commitRepo();
  const app = path.join(d, 'src', 'app.js');
  fs.appendFileSync(app, '// work in progress\n');
  const appBefore = fs.readFileSync(app, 'utf8');
  const parent = git(d, 'rev-parse', 'HEAD');
  const r = cli(['upgrade', d, '--commit']);
  assert.equal(r.status, 0, r.stderr);
  const head = git(d, 'rev-parse', 'HEAD').trim();
  assert.ok(r.stdout.includes(`Committed ${head.slice(0, 7)}: ${COMMIT_MSG}`), r.stdout);
  assert.doesNotMatch(r.stdout, /nothing was committed automatically/);
  assert.equal(git(d, 'rev-parse', 'HEAD^'), parent, 'exactly one new commit');
  assert.equal(git(d, 'log', '-1', '--format=%B').trim(), COMMIT_MSG);
  assert.deepEqual(lines(git(d, 'show', '--format=', '--name-only', 'HEAD')), WRITTEN);
  assert.equal(git(d, 'status', '--porcelain'), ' M src/app.js\n', 'Zone 1 clean; app.js still dirty and unstaged');
  assert.equal(fs.readFileSync(app, 'utf8'), appBefore);

  const again = cli(['upgrade', d, '--commit']);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Already up to date — nothing written or committed\./);
  const res = JSON.parse(cli(['upgrade', d, '--commit', '--json']).stdout).results[0];
  assert.deepEqual([res.status, res.committed, res.commitSha], ['up-to-date', false, null]);
  const dry = cli(['upgrade', d, '--commit', '--dry-run']);
  assert.match(dry.stdout, /DRY-RUN: already up to date — nothing would be written or committed\./);
  assert.equal(git(d, 'rev-parse', 'HEAD').trim(), head, 'zero new commits');
});

test('upgrade --commit --json reports the full commit SHA; without --commit it reports committed: false', () => {
  const d = commitRepo();
  const r = cli(['upgrade', d, '--commit', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const [res] = JSON.parse(r.stdout).results;
  assert.equal(res.committed, true);
  assert.match(res.commitSha, /^[0-9a-f]{40}$/);
  assert.equal(res.commitSha, git(d, 'rev-parse', 'HEAD').trim());

  const plain = upgradeRepo(commitRepo());
  assert.deepEqual([plain.status, plain.committed, plain.commitSha], ['upgraded', false, null]);
});

test('upgrade --force --commit that only restores Zone 1 back to HEAD creates no empty commit', () => {
  const d = commitRepo();
  assert.equal(cli(['upgrade', d, '--commit']).status, 0);
  const head = git(d, 'rev-parse', 'HEAD');
  fs.appendFileSync(path.join(d, 'GEMINI.md'), 'local tweak\n');
  const r = cli(['upgrade', d, '--force', '--commit']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /No staged diff vs HEAD — nothing committed\./);
  assert.equal(git(d, 'rev-parse', 'HEAD'), head);
  assert.equal(git(d, 'status', '--porcelain'), '');
});

test('upgrade --dry-run --commit previews files and message with zero writes and a safely quoted command', () => {
  const plain = commitRepo();
  const d = path.join(path.dirname(plain), "it's solar");
  fs.renameSync(plain, d);
  const before = snapshot(d);
  const head = git(d, 'rev-parse', 'HEAD');
  const r = cli(['upgrade', d, '--dry-run', '--commit']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /UPDATE\s+AGENTS\.md/);
  const quoted = `'${path.dirname(d)}/it'\\''s solar'`;
  assert.ok(r.stdout.includes(`project000 upgrade ${quoted} --commit (message: "${COMMIT_MSG}")`), r.stdout);
  assert.deepEqual(snapshot(d), before);
  assert.equal(git(d, 'rev-parse', 'HEAD'), head);
  assert.equal(git(d, 'status', '--porcelain'), '');
});

test('--commit refuses pre-existing staged changes (including renames), even behind a poisoned Git environment', () => {
  const d = commitRepo();
  fs.appendFileSync(path.join(d, 'src', 'app.js'), '// staged\n');
  git(d, 'add', 'src/app.js');
  assertRefused(d, /refusing --commit: repository already has staged changes/);
  assertRefused(d, /already has staged changes/, { extra: ['--force'] });
  assert.equal(stagedNames(d), 'src/app.js\n', 'still staged');

  // A decoy index / repo with nothing staged must not hide the real staged file or receive the commit.
  const decoy = commitRepo();
  const decoyHead = git(decoy, 'rev-parse', 'HEAD');
  const cleanIndex = path.join(tmp(), 'index');
  fs.copyFileSync(path.join(decoy, '.git', 'index'), cleanIndex);
  assertRefused(d, /already has staged changes/, { env: baseEnv({ GIT_INDEX_FILE: cleanIndex }) });
  assertRefused(d, /already has staged changes/, { env: baseEnv({ GIT_DIR: path.join(decoy, '.git'), GIT_WORK_TREE: decoy }) });
  const ok = commitRepo();
  const r = cli(['upgrade', ok, '--commit'], baseEnv({ GIT_DIR: path.join(decoy, '.git'), GIT_INDEX_FILE: cleanIndex }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(git(ok, 'log', '-1', '--format=%s').trim(), COMMIT_MSG, 'commit landed in the real target');
  assert.equal(git(decoy, 'rev-parse', 'HEAD'), decoyHead, 'decoy repo untouched');

  const renamed = commitRepo();
  git(renamed, 'mv', 'src/app.js', 'src/main.js');
  assertRefused(renamed, /already has staged changes/);
});

test('--commit refuses detached HEAD, non-Git dirs, subdirectories of a parent repo, and in-progress Git operations', () => {
  const detached = commitRepo();
  git(detached, 'checkout', '-q', '--detach');
  assertRefused(detached, /refusing --commit: .*detached HEAD/);

  assertRefused(legacyRepo({ gitInit: false }), /refusing --commit: target is not a usable Git work tree/, { isRepo: false });

  const sub = legacyRepo({ gitInit: false });
  const parent = path.dirname(sub);
  git(parent, 'init', '-q', '-b', 'main');
  configureRepo(parent);
  git(parent, 'add', '-A');
  git(parent, 'commit', '-q', '-m', 'monorepo');
  assertRefused(sub, /refusing --commit: target is not the root of its Git repository/);

  const merging = commitRepo();
  fs.writeFileSync(path.join(merging, '.git', 'MERGE_HEAD'), git(merging, 'rev-parse', 'HEAD'));
  assertRefused(merging, /Git operation is in progress \(MERGE_HEAD\)/);
  const sequencing = commitRepo();
  fs.mkdirSync(path.join(sequencing, '.git', 'sequencer'));
  assertRefused(sequencing, /Git operation is in progress \(sequencer\)/);
});

test('--commit refuses a corrupt branch ref instead of treating it as a brand-new repo', () => {
  const d = commitRepo();
  fs.writeFileSync(path.join(d, '.git', 'refs', 'heads', 'main'), 'garbage\n');
  const before = snapshot(d);
  const r = cli(['upgrade', d, '--force', '--commit']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^ERROR /m);
  assert.deepEqual(snapshot(d), before, 'zero writes');
});

test('hidden index flags and gitignored Zone 1 files are refused; a hidden edit is never overwritten without --commit either', () => {
  for (const flag of ['--assume-unchanged', '--skip-worktree']) {
    const d = commitRepo();
    git(d, 'update-index', flag, 'GEMINI.md');
    fs.appendFileSync(path.join(d, 'GEMINI.md'), 'hidden local rule\n');
    assert.equal(git(d, 'status', '--porcelain'), '', 'fixture: git status hides the edit');
    assertRefused(d, /hidden Git index flags .*GEMINI\.md/);
    assertRefused(d, /hidden Git index flags/, { extra: ['--force'] });
    const plain = cli(['upgrade', d]);
    assert.equal(plain.status, 1);
    assert.match(plain.stderr, /uncommitted changes in Zone 1 file\(s\): GEMINI\.md/);
    assert.match(fs.readFileSync(path.join(d, 'GEMINI.md'), 'utf8'), /hidden local rule/);
  }

  const ignored = commitRepo();
  git(ignored, 'rm', '-q', '--cached', 'GEMINI.md');
  fs.appendFileSync(path.join(ignored, '.gitignore'), '\nGEMINI.md\n');
  git(ignored, 'add', '.gitignore');
  git(ignored, 'commit', '-q', '-m', 'ignore GEMINI.md');
  assertRefused(ignored, /Zone 1 file\(s\) are gitignored: GEMINI\.md/);
});

test('--all --commit is refused before touching any registered repo', () => {
  const d = commitRepo();
  const config = path.join(tmp(), 'studio-projects.json');
  fs.writeFileSync(config, JSON.stringify({ projects: [d] }));
  const before = snapshot(d);
  const head = git(d, 'rev-parse', 'HEAD');
  for (const extra of [[], ['--dry-run'], ['--force']]) {
    const r = cli(['upgrade', '--all', '--commit', ...extra], baseEnv({ PROJECT000_STUDIO_CONFIG: config }));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^ERROR {2}--commit cannot be combined with --all/m);
  }
  assert.deepEqual(snapshot(d), before);
  assert.equal(git(d, 'rev-parse', 'HEAD'), head);
});

test('rejecting pre-commit hook: files stay written but unstaged, no commit, honest error', () => {
  const d = commitRepo();
  preCommitHook(d, 'echo "lint says no" >&2\nexit 1');
  const head = git(d, 'rev-parse', 'HEAD');
  const r = cli(['upgrade', d, '--commit', '--json']);
  assert.equal(r.status, 1);
  const [res] = JSON.parse(r.stdout).results;
  assert.deepEqual([res.status, res.committed, res.commitSha], ['error', false, null]);
  for (const rel of WRITTEN) assert.ok(res.error.includes(rel), res.error);
  assert.match(res.error, /git commit failed: lint says no \(written files were unstaged; review with git diff\)/);
  assert.equal(stagedNames(d), '');
  assert.deepEqual(lines(git(d, 'diff', '--name-only')), WRITTEN);
  assert.equal(git(d, 'rev-parse', 'HEAD'), head);
});

test('failed cleanup is reported honestly, never as a successful unstage', () => {
  const d = commitRepo();
  // A leftover index lock (here a directory, so Git cannot clear it on exit) makes the follow-up unstage fail.
  preCommitHook(d, 'rm -f .git/index.lock\nmkdir .git/index.lock\nexit 1');
  const r = cli(['upgrade', d, '--commit']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unstage FAILED \(.+\); inspect git status/);
  assert.doesNotMatch(r.stderr, /written files were unstaged/);
});

test('unrelated file staged concurrently, before the commit: nothing committed, only our own files are unstaged', () => {
  const d = commitRepo();
  const head = git(d, 'rev-parse', 'HEAD');
  fs.appendFileSync(path.join(d, 'src', 'app.js'), '// concurrent\n');
  // post-index-change fires right after our git add: a deterministic stand-in for another process staging a file.
  const hook = path.join(d, '.git', 'hooks', 'post-index-change');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, '#!/bin/sh\n[ -f .git/once ] && exit 0\ntouch .git/once\ngit add src/app.js\n', { mode: 0o755 });
  const r = cli(['upgrade', d, '--commit']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /unrelated path\(s\) were staged concurrently: src\/app\.js .*preserved untouched \(written files were unstaged/);
  assert.equal(stagedNames(d), 'src/app.js\n', 'the other process keeps its staged file');
  assert.equal(git(d, 'rev-parse', 'HEAD'), head);
});

test('hooks that tamper and exit 0 are caught after the commit: never reported as success, commit SHA named', () => {
  const tampers = {
    'modify + re-stage a Zone 1 file': 'echo tampered >> GEMINI.md\ngit add GEMINI.md',
    'stage an unrelated file': 'echo "// swept" >> src/app.js\ngit add src/app.js',
    'rename an unrelated file': 'git mv src/app.js src/moved.js',
    'modify a Zone 1 file on disk only': 'echo tampered >> GEMINI.md',
    'swap .github for a symlink': 'mv .github .github-real\nln -s .github-real .github',
  };
  for (const [label, body] of Object.entries(tampers)) {
    const d = commitRepo();
    preCommitHook(d, body);
    const r = cli(['upgrade', d, '--commit', '--json']);
    assert.equal(r.status, 1, label);
    const [res] = JSON.parse(r.stdout).results;
    assert.deepEqual([res.status, res.committed, res.commitSha], ['error', false, null], label);
    const short = git(d, 'rev-parse', 'HEAD').slice(0, 7);
    assert.equal(git(d, 'log', '-1', '--format=%s').trim(), COMMIT_MSG, label);
    assert.ok(res.error.includes(`commit ${short} differs from the verified Zone 1 upgrade`), `${label}: ${res.error}`);
  }
});

test('submodule pointer changes are never hidden by ignoreSubmodules config: refused, blocked, or caught after the commit', () => {
  const [oldSha, newSha] = ['1'.repeat(40), '2'.repeat(40)];
  const pointerArgs = (sha) => ['update-index', '--add', '--cacheinfo', `160000,${sha},vendor/sub`];
  const movePointer = `git ${pointerArgs(newSha).join(' ')}`;
  const ignoreModes = {
    'diff.ignoreSubmodules=all': (d) => git(d, 'config', 'diff.ignoreSubmodules', 'all'),
    'submodule.<name>.ignore=all': (d) => {
      git(d, 'config', 'submodule.sub.path', 'vendor/sub');
      git(d, 'config', 'submodule.sub.ignore', 'all');
    },
  };
  const withSubmodule = (hide) => {
    const d = commitRepo();
    fs.writeFileSync(path.join(d, '.gitmodules'), '[submodule "sub"]\n\tpath = vendor/sub\n\turl = ./nowhere\n');
    fs.mkdirSync(path.join(d, 'vendor', 'sub'), { recursive: true });
    git(d, 'add', '.gitmodules');
    git(d, ...pointerArgs(oldSha));
    git(d, 'commit', '-q', '-m', 'add submodule');
    hide(d);
    return d;
  };
  const assertCaught = (d, label) => {
    const r = cli(['upgrade', d, '--force', '--commit', '--json']);
    assert.equal(r.status, 1, `${label}: ${r.stdout}`);
    const [res] = JSON.parse(r.stdout).results;
    assert.deepEqual([res.status, res.committed, res.commitSha], ['error', false, null], label);
    const short = git(d, 'rev-parse', 'HEAD').slice(0, 7);
    assert.ok(res.error.includes(`commit ${short} differs from the verified Zone 1 upgrade`), `${label}: ${res.error}`);
    assert.ok(git(d, 'ls-tree', 'HEAD', 'vendor/sub').includes(newSha), `${label}: fixture really committed the pointer`);
  };

  for (const [label, hide] of Object.entries(ignoreModes)) {
    const clean = withSubmodule(hide);
    const ok = cli(['upgrade', clean, '--commit']);
    assert.equal(ok.status, 0, `${label}: an unchanged submodule never blocks the upgrade: ${ok.stderr}`);

    const hooked = withSubmodule(hide);
    preCommitHook(hooked, movePointer);
    assertCaught(hooked, label);

    const unborn = unbornRepo();
    hide(unborn);
    preCommitHook(unborn, movePointer);
    assertCaught(unborn, `unborn, ${label}`);

    const staged = withSubmodule(hide);
    git(staged, ...pointerArgs(newSha));
    assertRefused(staged, /already has staged changes/);

    const concurrent = withSubmodule(hide);
    const head = git(concurrent, 'rev-parse', 'HEAD');
    const hook = path.join(concurrent, '.git', 'hooks', 'post-index-change');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, `#!/bin/sh\n[ -f .git/once ] && exit 0\ntouch .git/once\n${movePointer}\n`, { mode: 0o755 });
    const r = cli(['upgrade', concurrent, '--commit']);
    assert.equal(r.status, 1, `${label}: ${r.stdout}`);
    assert.match(r.stderr, /unrelated path\(s\) were staged concurrently: vendor\/sub /, label);
    assert.equal(git(concurrent, 'rev-parse', 'HEAD'), head, label);
  }
});

test('unborn branch: refused without --force; --force --commit creates a root commit of Zone 1 only', () => {
  const d = unbornRepo();
  const before = snapshot(d);
  const refused = cli(['upgrade', d, '--commit']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /uncommitted changes in Zone 1 file\(s\)/);
  assert.deepEqual(snapshot(d), before);

  const r = cli(['upgrade', d, '--force', '--commit', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const [res] = JSON.parse(r.stdout).results;
  assert.equal(res.committed, true);
  assert.equal(git(d, 'rev-list', '--parents', 'HEAD').trim(), res.commitSha, 'single root commit');
  assert.deepEqual(lines(git(d, 'ls-tree', '-r', '--name-only', 'HEAD')), WRITTEN);
});

test('unborn branch: a rejecting hook that also edits a written file still ends with an empty index', () => {
  const d = unbornRepo();
  preCommitHook(d, 'echo tampered >> GEMINI.md\nexit 1');
  const r = cli(['upgrade', d, '--force', '--commit']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /git commit failed: .*\(written files were unstaged; review with git diff\)/);
  assert.equal(stagedNames(d), '');
  assert.match(fs.readFileSync(path.join(d, 'GEMINI.md'), 'utf8'), /tampered/, 'cleanup never touches files on disk');
});
