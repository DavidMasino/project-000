import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { escapeXml, deriveSlug, parseMarkdown, parseInline, buildZip, buildDocx } from '../lib/workbook.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const SAMPLE = `# Demo Lab — Project Workbook

**Version:** v9.9 · **Last Updated:** 2026-01-02

> **In short.** A calm test workbook.

> **Where it stands · 2026-01-02.**
> - [x] shipped
> - [ ] open
>
> *A tick means proof.*

## Modules

| Module | Purpose | Status |
| :--- | :--- | :--- |
| **Core** | A long description of what this module does for the project | Active |
| Next | Another <script>alert(1)</script> & "quoted" 'text' | Planned |
| Last | Third row | Done |

\`\`\`
const x = 1;
\`\`\`

*Canonical source of truth in Git.*
`;

const PARTS = ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/settings.xml', 'word/footer1.xml', 'word/document.xml'];

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-wb-'));
  tmpDirs.push(d);
  return d;
}

function project(content = SAMPLE) {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'WORKBOOK.md'), content);
  return d;
}

function cli(args) {
  return spawnSync(process.execPath, [CLI, 'workbook', ...args], { encoding: 'utf8', cwd: ROOT });
}

// Pure Node.js ZIP reader: walks the central directory and inflates each entry.
function readZipEntries(buf, raw = false) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'EOCD record present');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = {};
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central directory signature');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    assert.equal(buf.readUInt32LE(local), 0x04034b50, `local header for ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const comp = buf.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(comp) : comp;
    assert.equal(data.length, usize, `size of ${name}`);
    entries[name] = raw ? data : data.toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const hasUnzip = spawnSync('unzip', ['-v'], { encoding: 'utf8' }).status === 0;

function assertValidDocx(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'PK\x03\x04', file);
  const entries = readZipEntries(buf);
  for (const part of PARTS) assert.ok(entries[part], `${file}: ${part}`);
  if (hasUnzip) {
    const r = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${file}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /No errors detected/);
  }
  return entries;
}

// 1. deriveSlug
test('deriveSlug strips "Project Workbook" suffix and sanitizes', () => {
  assert.equal(deriveSlug('# Project 000 — Project Workbook\n', 'x'), 'Project_000');
  assert.equal(deriveSlug('# Project 000 - Project Workbook', 'x'), 'Project_000');
  assert.equal(deriveSlug('# Demo Lab MVP\n\nbody', 'x'), 'Demo_Lab_MVP');
  assert.equal(deriveSlug('no heading here\n## Sub', 'crew-inventory'), 'crew_inventory');
  assert.equal(deriveSlug('# Project Workbook', '!!!'), 'Project');
});

test('deriveSlug strips a separated "Project Encyclopedia" or "Project Whitepaper" suffix but never an unseparated one', () => {
  assert.equal(deriveSlug('# Demo Lab — Project Encyclopedia\n', 'x'), 'Demo_Lab');
  assert.equal(deriveSlug('# Demo Lab – Project Encyclopedia', 'x'), 'Demo_Lab');
  assert.equal(deriveSlug('# Demo Lab - Project Encyclopedia', 'x'), 'Demo_Lab');
  assert.equal(deriveSlug('# Demo Lab — Project Whitepaper\n', 'x'), 'Demo_Lab');
  assert.equal(deriveSlug('# Demo Lab – Project Whitepaper', 'x'), 'Demo_Lab');
  assert.equal(deriveSlug('# Demo Lab - Project Whitepaper', 'x'), 'Demo_Lab');
  assert.equal(deriveSlug('# Demo Lab — Project Workbook', 'x'), 'Demo_Lab');
  // No separator: an ordinary title, kept verbatim, so it never collides with "# Demo Lab".
  assert.equal(deriveSlug('# Demo Lab Project Encyclopedia', 'x'), 'Demo_Lab_Project_Encyclopedia');
  assert.equal(deriveSlug('# Demo Lab Project Whitepaper', 'x'), 'Demo_Lab_Project_Whitepaper');
  assert.notEqual(deriveSlug('# Demo Lab Project Encyclopedia', 'x'), deriveSlug('# Demo Lab', 'x'));
});

// 2. escapeXml, parseInline, parseMarkdown
test('escapeXml escapes markup and strips illegal XML control characters', () => {
  assert.equal(escapeXml(`<script>&"'`), '&lt;script&gt;&amp;&quot;&apos;');
  assert.equal(escapeXml('a\u0000b\u0007c\u000Bd\u001Fe\tf\ng'), 'abcde\tf\ng');
  assert.equal(escapeXml(null), '');
});

test('parseInline handles bold, italic, code (literal stars), and safe links only', () => {
  assert.deepEqual(parseInline('Some **bold** and *ital* and `a **stars** b`.'), [
    { text: 'Some ' },
    { text: 'bold', bold: true },
    { text: ' and ' },
    { text: 'ital', italic: true },
    { text: ' and ' },
    { text: 'a **stars** b', code: true },
    { text: '.' },
  ]);
  assert.deepEqual(parseInline('[GitHub](https://github.com)'), [{ text: 'GitHub', link: true, url: 'https://github.com' }]);
  const unsafe = parseInline('[click](javascript:alert(1)) [x](data:text/html,hi) [f](file:///etc/passwd) [rel](docs/a.md)');
  assert.ok(unsafe.every((r) => !r.link && !r.url));
  const joined = unsafe.map((r) => r.text).join('');
  assert.ok(!/javascript:|data:|file:/i.test(joined), joined);
});

test('parseMarkdown parses headings, code, hr, tables, lists, and checklists', () => {
  const blocks = parseMarkdown(
    '# One\n## Two\n### Three\n#### Four\n\nPara **b**\nline two\n\n---\n\n```js\nconst x = "<b>" ** 2;\n\n```\n\n| A | B |\n| :--- | :--- |\n| 1 | 2 |\n| 3 |\n\n- [x] done\n- [X] done2\n- [ ] open\n- plain\n* star\n\n1. first\n2. second',
  );
  assert.deepEqual(blocks, [
    { type: 'heading', level: 1, text: 'One' },
    { type: 'heading', level: 2, text: 'Two' },
    { type: 'heading', level: 3, text: 'Three' },
    { type: 'heading', level: 3, text: 'Four' },
    { type: 'paragraph', text: 'Para **b** line two' },
    { type: 'hr' },
    { type: 'code', text: 'const x = "<b>" ** 2;\n' },
    { type: 'table', head: ['A', 'B'], rows: [['1', '2'], ['3', '']] },
    {
      type: 'ul',
      items: [
        { text: 'done', check: 'done' },
        { text: 'done2', check: 'done' },
        { text: 'open', check: 'open' },
        { text: 'plain', check: null },
        { text: 'star', check: null },
      ],
    },
    { type: 'ol', items: ['first', 'second'] },
  ]);
});

test('D1-11: parseMarkdown splits table rows on unescaped | only and keeps escaped \\| as a literal pipe inside the cell', () => {
  const blocks = parseMarkdown([
    '| Flag | Meaning \\| Notes |',
    '| :--- | :--- |',
    '| `--on-fail stop\\|stash` | halt \\| park |',
    '| a \\| b \\| c | plain |',
    '| no trailing pipe | ends escaped \\|',
  ].join('\n'));
  assert.deepEqual(blocks, [{
    type: 'table',
    head: ['Flag', 'Meaning | Notes'],
    rows: [
      ['`--on-fail stop|stash`', 'halt | park'],
      ['a | b | c', 'plain'],
      ['no trailing pipe', 'ends escaped |'],
    ],
  }]);
  // End to end: the escaped pipe reaches the .docx as one intact cell, never split into an extra column.
  const xml = readZipEntries(buildDocx('# T\n\n| Flag |\n| :--- |\n| `--on-fail stop\\|stash` |\n', { theme: 'light', title: 'T' }))['word/document.xml'];
  assert.ok(xml.includes('--on-fail stop|stash'), 'cell text rendered intact');
  assert.ok(!xml.includes('stop\\'), 'no stray backslash left behind');
});

test('parseMarkdown maps blockquotes to calm Option B boxes', () => {
  const [short] = parseMarkdown('> **In short.** The answer first.');
  assert.deepEqual(short, { type: 'box', kind: 'in-short', blocks: [{ type: 'paragraph', text: '**In short.** The answer first.' }] });
  const [status] = parseMarkdown('> **Where it stands · 2026-12-05.**\n> - [x] shipped\n> - [ ] open\n>\n> *A tick means proof.*');
  assert.equal(status.kind, 'status');
  assert.deepEqual(status.blocks[1], { type: 'ul', items: [{ text: 'shipped', check: 'done' }, { text: 'open', check: 'open' }] });
  assert.deepEqual(status.blocks[2], { type: 'paragraph', text: '*A tick means proof.*' });
  assert.equal(parseMarkdown('> just a note')[0].kind, 'note');
});

// 3. buildZip & buildDocx
test('buildZip round-trips entries and is deterministic', () => {
  const entries = [
    { name: 'a.txt', data: 'hello ☑ world' },
    { name: 'dir/b.bin', data: Buffer.from([0, 1, 2, 255]) },
  ];
  const zip = buildZip(entries);
  assert.equal(zip.subarray(0, 4).toString('latin1'), 'PK\x03\x04');
  assert.ok(buildZip(entries).equals(zip), 'identical input → identical bytes');
  const back = readZipEntries(zip);
  assert.equal(back['a.txt'], 'hello ☑ world');
  assert.deepEqual([...Buffer.from(back['dir/b.bin'], 'utf8')].slice(0, 3), [0, 1, 2]);
  assert.equal(zip.readUInt16LE(12), 0x0021, 'DOS date 1980-01-01');
});

test('buildDocx light edition matches Word Premium Style v3.1', () => {
  const buf = buildDocx(SAMPLE);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'PK\x03\x04');
  const e = readZipEntries(buf);
  for (const part of PARTS) assert.ok(e[part], part);
  const doc = e['word/document.xml'];
  assert.ok(!doc.includes('<w:background'), 'light edition has no page background');
  for (const s of [
    '<w:pgSz w:w="11906" w:h="16838"/>',
    'w:top="1247" w:right="1247" w:bottom="1247" w:left="1247"',
    '<w:footerReference w:type="default" r:id="rId3"/>',
    'w:ascii="Georgia"', 'w:ascii="Aptos"', 'w:ascii="Courier New"',
    'DEMO LAB · PROJECT ENCYCLOPEDIA', '<w:sz w:val="56"/>', 'w:sz="8" w:space="8" w:color="3B82F6"', // eyebrow + title + accent rule
    'w:fill="EFF6FF"', '<w:left w:val="single" w:sz="24" w:space="0" w:color="3B82F6"/>', // In short box
    'w:fill="F3F4F6"', '<w:left w:val="single" w:sz="24" w:space="0" w:color="9CA3AF"/>', // Where it stands box
    '<w:color w:val="1D4ED8"/>', // In short lead-in
    '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>', 'w:fill="0B1220"', 'w:fill="F9FAFB"', // table
    '<w:tblW w:w="9412" w:type="dxa"/>', '<w:tblLayout w:type="fixed"/>',
    '☑ ', '☐ ',
    '&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot; &apos;text&apos;',
  ]) assert.ok(doc.includes(s), s);
  assert.ok(!doc.includes('<script>'));
  // 3-column grid sums to 9412 and the description column is the widest.
  const grid = [...doc.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)].map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].map((x) => Number(x[1])));
  const three = grid.find((g) => g.length === 3);
  assert.equal(three.reduce((a, b) => a + b, 0), 9412);
  assert.ok(three[1] > three[0] && three[1] > three[2], String(three));
  for (const g of grid) assert.equal(g.reduce((a, b) => a + b, 0), 9412);
  const footer = e['word/footer1.xml'];
  assert.match(footer, /Demo Lab — Project Workbook · v9\.9 · 2026-01-02 · Page /);
  assert.match(footer, /<w:instrText xml:space="preserve"> PAGE <\/w:instrText>/);
  assert.match(e['word/settings.xml'], /<w:displayBackgroundShape\/>/);
  assert.match(e['word/styles.xml'], /w:styleId="Normal".*<w:spacing w:after="120" w:line="288" w:lineRule="auto"\/>.*<w:color w:val="1F2937"\/><w:sz w:val="21"\/>/);
  assert.ok(buildDocx(SAMPLE).equals(buf), 'deterministic bytes');
});

test('buildDocx dark edition uses the Section 8 dark palette', () => {
  const e = readZipEntries(buildDocx(SAMPLE, { theme: 'dark' }));
  const doc = e['word/document.xml'];
  assert.ok(doc.includes('<w:background w:color="0E1117"/><w:body>'));
  for (const s of ['15233A', '60A5FA', '1A202A', '263042', '12171F', '171D27', '161B22']) assert.ok(doc.includes(s), s);
  assert.ok(!doc.includes('EFF6FF'));
  assert.match(e['word/settings.xml'], /<w:displayBackgroundShape\/>/);
  assert.throws(() => buildDocx(SAMPLE, { theme: 'neon' }), /unknown theme/);
});

test('buildDocx horizontal rule has thin top and bottom line borders', () => {
  const doc = readZipEntries(buildDocx('# T\n\nA\n\n---\n\nB'))['word/document.xml'];
  assert.ok(doc.includes('<w:pBdr><w:top w:val="single" w:sz="4" w:space="1" w:color="E5E7EB"/><w:bottom w:val="single" w:sz="4" w:space="1" w:color="E5E7EB"/></w:pBdr>'));
});

// 4. Dry run
test('--dry-run plans default, --dark, --both with zero writes', () => {
  const d = project();
  const exp = path.join(d, 'exports');

  let r = cli([d, '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `DRY-RUN EXPORT  light  →  ${path.join(exp, 'Demo_Lab_Workbook.docx')}`);

  r = cli([d, '--dark', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `DRY-RUN EXPORT  dark  →  ${path.join(exp, 'Demo_Lab_Workbook_dark.docx')}`);

  r = cli([d, '--both', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRY-RUN EXPORT  light  →  .*Demo_Lab_Workbook\.docx\nDRY-RUN EXPORT  dark  →  .*Demo_Lab_Workbook_dark\.docx/);

  assert.ok(!fs.existsSync(exp));
  assert.deepEqual(fs.readdirSync(d), ['WORKBOOK.md']);
});

// 5. Validation & safety
test('validation errors exit 1', () => {
  const empty = tmp();
  let r = cli([empty]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ERROR  WORKBOOK\.md not found in /);

  const d = project();
  r = cli([d, '--dark', '--both']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /choose either --dark or --both, not both/);

  r = cli([d, '--bogus']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ERROR  .*--bogus/);

  r = cli([d, d]);
  assert.equal(r.status, 1);

  r = cli([d, '--out', '   ']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--out must not be empty/);

  r = cli([d, '--out', d]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /existing directory/);

  r = cli([d, '--out', path.join(d, 'WORKBOOK.md')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing to overwrite the source/);
  assert.deepEqual(fs.readdirSync(d), ['WORKBOOK.md']);
});

test('symlinked WORKBOOK.md, exports dir, --out, dark sibling, and ancestor are refused with zero writes', () => {
  const outside = tmp();
  const secret = path.join(outside, 'secret.md');
  fs.writeFileSync(secret, '# Secret\n');

  const a = tmp();
  fs.symlinkSync(secret, path.join(a, 'WORKBOOK.md'));
  let r = cli([a]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /WORKBOOK\.md is a symlink/);

  const b = project();
  const outsideDir = tmp();
  fs.symlinkSync(outsideDir, path.join(b, 'exports'));
  r = cli([b]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /exports is a symlink/);
  assert.deepEqual(fs.readdirSync(outsideDir), []);

  const c = project();
  const victim = path.join(outside, 'victim.docx');
  fs.writeFileSync(victim, 'ORIGINAL');
  const link = path.join(c, 'out.docx');
  fs.symlinkSync(victim, link);
  r = cli([c, '--out', link]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /output is a symlink/);
  r = cli([c, '--both', '--out', path.join(c, 'out')]); // light "out" + dark "out_dark.docx" are fine
  assert.equal(r.status, 0, r.stderr);
  assertValidDocx(path.join(c, 'out'));
  assertValidDocx(path.join(c, 'out_dark.docx'));
  fs.symlinkSync(victim, path.join(c, 'x_dark.docx'));
  r = cli([c, '--both', '--out', path.join(c, 'x.docx')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /output is a symlink/);
  assert.ok(!fs.existsSync(path.join(c, 'x.docx')), 'no light file written when dark sibling is refused');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIGINAL');
  assert.equal(fs.readFileSync(secret, 'utf8'), '# Secret\n');

  // Symlinked ancestor above a not-yet-existing parent: recursive mkdir must not follow it.
  const escapeDir = tmp();
  const ancLink = path.join(c, 'anc');
  fs.symlinkSync(escapeDir, ancLink);
  r = cli([c, '--out', path.join(ancLink, 'new', 'deeper', 'x.docx')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /output parent is a symlink \(refusing to follow\): .*anc$/m);
  assert.deepEqual(fs.readdirSync(escapeDir), []);
});

test('P1-13: --out that reaches WORKBOOK.md through a symlinked parent alias or a hard link is refused in --dry-run and real export', () => {
  // realParent/proj/WORKBOOK.md is also reachable as alias/proj/WORKBOOK.md (like /tmp/... vs /private/tmp/... on macOS).
  const realParent = fs.realpathSync(tmp());
  const proj = path.join(realParent, 'proj');
  fs.mkdirSync(proj);
  const direct = path.join(proj, 'WORKBOOK.md');
  fs.writeFileSync(direct, SAMPLE);
  const alias = path.join(fs.realpathSync(tmp()), 'alias');
  fs.symlinkSync(realParent, alias);
  const viaAlias = path.join(alias, 'proj', 'WORKBOOK.md');
  assert.notEqual(viaAlias, direct, 'control: the two spellings differ as strings');

  // Both directions: real target + aliased --out, and aliased target + real --out.
  for (const [target, out] of [[proj, viaAlias], [path.join(alias, 'proj'), direct]]) {
    for (const extra of [['--dry-run'], []]) {
      const r = cli([target, '--out', out, ...extra]);
      assert.equal(r.status, 1, `${target} → ${out} ${extra}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /refusing to overwrite the source WORKBOOK\.md/);
      assert.equal(r.stdout, '', 'no DRY-RUN EXPORT / EXPORT line');
      assert.equal(fs.readFileSync(direct, 'utf8'), SAMPLE, 'source bytes untouched');
    }
  }

  // Same device + inode under a different name (hard link) is the same file too.
  const hard = path.join(proj, 'copy.docx');
  fs.linkSync(direct, hard);
  for (const extra of [['--dry-run'], []]) {
    const r = cli([proj, '--out', hard, ...extra]);
    assert.equal(r.status, 1, `${extra}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /refusing to overwrite the source WORKBOOK\.md/);
  }
  assert.equal(fs.readFileSync(direct, 'utf8'), SAMPLE);
  assert.deepEqual(fs.readdirSync(proj).sort(), ['WORKBOOK.md', 'copy.docx'], 'zero writes');

  // Control: an ordinary new output next to the source is still planned normally.
  const sibling = cli([proj, '--out', path.join(proj, 'out.docx'), '--dry-run']);
  assert.equal(sibling.status, 0, sibling.stderr);
});

// 6. Real exports
test('default, --dark, --both, and nested --out write valid native .docx files', () => {
  const d = project();
  const exp = path.join(d, 'exports');
  const light = path.join(exp, 'Demo_Lab_Workbook.docx');
  const dark = path.join(exp, 'Demo_Lab_Workbook_dark.docx');

  let r = cli([d]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `EXPORT  light  →  ${light} (${fs.statSync(light).size} bytes)`);
  assert.ok(!fs.existsSync(dark));
  assertValidDocx(light);

  r = cli([d, '--dark']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(readZipEntries(fs.readFileSync(dark))['word/document.xml'].includes('w:color="0E1117"'));

  fs.rmSync(exp, { recursive: true, force: true });
  r = cli([d, '--both']);
  assert.equal(r.status, 0, r.stderr);
  assertValidDocx(light);
  assertValidDocx(dark);

  const outDir = path.join(tmp(), 'nested', 'dir');
  r = cli([d, '--both', '--out', path.join(outDir, 'Book.DOCX')]);
  assert.equal(r.status, 0, r.stderr);
  assertValidDocx(path.join(outDir, 'Book.DOCX'));
  assertValidDocx(path.join(outDir, 'Book_dark.DOCX'));
});

test('real project-000 WORKBOOK.md exports valid light & dark editions', () => {
  const out = tmp();
  const r = spawnSync(process.execPath, [CLI, 'workbook', '.', '--both', '--out', path.join(out, 'Project_000_Workbook.docx')], { encoding: 'utf8', cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  const lightFile = path.join(out, 'Project_000_Workbook.docx');
  const darkFile = path.join(out, 'Project_000_Workbook_dark.docx');
  const light = assertValidDocx(lightFile);
  const dark = assertValidDocx(darkFile);
  const doc = light['word/document.xml'];
  for (const s of ['Project 000 — The Zero Layer', 'Master-Teacher Whitepaper · One human in command of AI crews.', '>Contents</w:t>', '<w:br w:type="page"/>', 'PROJECT ENCYCLOPEDIA']) assert.ok(doc.includes(s), s);
  const ch13 = doc.slice(doc.lastIndexOf('Plain-English Tech Stack'));
  assert.ok(doc.includes('Plain-English Tech Stack &amp; Glossary'), 'Chapter 13 heading');
  for (const term of ['Plain-English Tech Stack', 'Rubric', 'Sandbox', 'SHA-256']) assert.ok(ch13.includes(term), `Chapter 13 term ${term}`);
  for (let n = 1; n <= 13; n++) {
    const num = String(n).padStart(2, '0');
    assert.ok(doc.includes(`<w:t xml:space="preserve">${num}</w:t>`), `TOC ${num}`);
  }
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(light['word/footer1.xml'], new RegExp(`Project 000 — The Zero Layer · v${pkgVer} · \\d{4}-\\d{2}-\\d{2} · Page `));
  assert.ok(dark['word/document.xml'].includes('<w:background w:color="0E1117"/>'));
  // All 3 diagrams embed in both editions; dark swaps to the byte-identical *_dark.png siblings.
  const lightMedia = readZipEntries(fs.readFileSync(lightFile), true);
  const darkMedia = readZipEntries(fs.readFileSync(darkFile), true);
  ['01-zero-layer-seats', '02-one-job-end-to-end', '03-two-layer-brain'].forEach((name, i) => {
    const media = `word/media/img${i + 1}.png`;
    assert.ok(lightMedia[media]?.equals(fs.readFileSync(path.join(ROOT, 'assets', 'diagrams', `${name}.png`))), `light ${media}`);
    assert.ok(darkMedia[media]?.equals(fs.readFileSync(path.join(ROOT, 'assets', 'diagrams', `${name}_dark.png`))), `dark ${media}`);
  });
});

// 6b. Page flow: intro paragraphs stay glued to the content under their `## ` heading.
function paraWith(doc, t) {
  const seg = doc.split('<w:p>').find((s) => s.includes(`>${t}</w:t>`));
  assert.ok(seg, `paragraph "${t}" present`);
  return seg.slice(0, seg.indexOf('</w:pPr>'));
}

test('intro paragraphs after ## headings get keepNext; standalone, EOF, and in-box paragraphs do not', () => {
  const md = '# T\n\n## 1. With List\nIntro one.\n\n- item 1\n\n## 2. With Italic\n*Italic subtitle*\n\n> **In short.** Box\n\n## 3. Standalone\nStandalone three.\n\n## 4. End\nFinal four.\n';
  const doc = readZipEntries(buildDocx(md, { cover: false }))['word/document.xml'];
  assert.ok(paraWith(doc, 'Intro one.').includes('<w:keepNext/>'), 'intro before list');
  assert.ok(paraWith(doc, 'Italic subtitle').includes('<w:keepNext/>'), 'italic subtitle before box');
  assert.ok(!paraWith(doc, 'Standalone three.').includes('<w:keepNext/>'), 'never chains into the next chapter');
  assert.ok(!paraWith(doc, 'Final four.').includes('<w:keepNext/>'), 'last paragraph at EOF');
  const boxed = readZipEntries(buildDocx('# T\n\n> **In short.**\n> ## Inner\n> Inner para\n> - item\n', { cover: false }))['word/document.xml'];
  assert.ok(!paraWith(boxed, 'Inner para').includes('<w:keepNext/>'), 'callout paragraphs are untouched');
});

test('inline code in dark table header inherits header ink with no light shading box', () => {
  const md = '# T\n\n| Col `v2.1` | Body |\n| :--- | :--- |\n| cell `ok` | x |\n';
  const doc = readZipEntries(buildDocx(md, { cover: false }))['word/document.xml'];
  assert.match(doc, /<w:b\/><w:bCs\/><w:noProof\/><w:color w:val="FFFFFF"\/><w:sz w:val="18"\/><w:szCs w:val="18"\/><\/w:rPr><w:t xml:space="preserve">v2\.1<\/w:t>/);
  assert.match(doc, /<w:noProof\/><w:color w:val="0B1220"\/><w:sz w:val="18"\/><w:szCs w:val="18"\/><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"\/><\/w:rPr><w:t xml:space="preserve">ok<\/w:t>/);
});

// 7. Zero Word squiggles
test('code runs carry <w:noProof/> and settings hide spelling & grammar marks', () => {
  const e = readZipEntries(buildDocx('# T\n\nRun `npm test` now.\n\n```\nconst x = 1;\nconst y = 2;\n```\n'));
  assert.match(e['word/settings.xml'], /<w:displayBackgroundShape\/><w:hideSpellingErrors\/><w:hideGrammaticalErrors\/><w:defaultTabStop/);
  const doc = e['word/document.xml'];
  assert.match(doc, /<w:noProof\/><w:color[^>]*\/><w:sz[^]*?<w:t xml:space="preserve">npm test<\/w:t>/);
  assert.match(doc, /<w:noProof\/><w:color[^>]*\/><w:sz[^>]*\/><w:szCs[^>]*\/><\/w:rPr><w:t xml:space="preserve">const x = 1;<\/w:t>/);
  assert.equal((doc.match(/<w:noProof\/>/g) ?? []).length, 3, 'inline code + 2 fenced lines');
});

// 8. Executive cover page + Table of Contents
const MULTI = `# Demo Lab — Project Workbook

**Version:** v3.2 · **Last Updated:** 2026-12-05 · **OS Version:** v2.1 · **Prepared for:** Board & crew

> **In short.** Cover-page summary.

---

## 1. Alpha
Alpha body.

## Beta
Beta body.
`;

test('multi-section workbook gets a cover page, metadata table, page break, and Contents', () => {
  const doc = readZipEntries(buildDocx(MULTI))['word/document.xml'];
  const [cover, rest] = doc.split('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  assert.ok(rest, 'explicit page break present');
  assert.equal(doc.split('<w:br w:type="page"/>').length, 2, 'exactly one page break');
  for (const s of ['DEMO LAB · PROJECT ENCYCLOPEDIA', '<w:sz w:val="64"/>', 'w:sz="8" w:space="8" w:color="3B82F6"', 'Cover-page summary.', 'w:fill="EFF6FF"', '<w:cantSplit/>']) {
    assert.ok(cover.includes(s), s);
  }
  for (const [k, v] of [['Prepared for', 'Board &amp; crew'], ['Version', 'v3.2'], ['OS Version', 'v2.1'], ['As of', '2026-12-05']]) {
    assert.match(cover, new RegExp(`>${k}</w:t>.*?>${v}</w:t>`), k);
  }
  assert.ok(!cover.includes('Alpha body.'), 'sections start after the break');
  assert.ok(!rest.includes('Cover-page summary.'), 'In short is not repeated');
  assert.ok(!cover.includes('<w:top w:val="single" w:sz="4" w:space="1"'), 'leading hr skipped on cover');
  assert.ok(rest.indexOf('>Contents</w:t>') < rest.indexOf('Alpha body.'));
  const num = (n) => `<w:b/><w:bCs/><w:color w:val="3B82F6"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">${n}</w:t>`;
  assert.ok(rest.includes(`${num('01')}</w:r><w:r><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos" w:eastAsia="Aptos" w:cs="Aptos"/><w:color w:val="1F2937"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">  Alpha</w:t>`));
  assert.ok(rest.includes(num('02')) && rest.includes('>  Beta</w:t>'));
  // Defaults when metadata is absent.
  const bare = readZipEntries(buildDocx('# Plain\n\n## A\nx\n\n## B\ny\n'))['word/document.xml'];
  for (const v of ['Founders, partners, and crew', 'v1.0', 'v2.1', 'Current']) assert.ok(bare.includes(`>${v}</w:t>`), v);
});

test('compact single-section doc and cover:false keep the single-flow layout', () => {
  for (const doc of [readZipEntries(buildDocx(SAMPLE))['word/document.xml'], readZipEntries(buildDocx(MULTI, { cover: false }))['word/document.xml']]) {
    assert.ok(!doc.includes('<w:br w:type="page"/>'));
    assert.ok(!doc.includes('>Contents</w:t>'));
    assert.ok(!doc.includes('>Prepared for</w:t>'));
  }
});

// 9. Native PNG diagrams
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makePng(w, h, shade = 0) {
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8-bit grayscale, deflate, no filter, no interlace
  const rows = Buffer.alloc((w + 1) * h, shade);
  for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0; // per-row filter byte: none
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('eyebrow recognizes both "Project Encyclopedia" and legacy "Project Workbook" headings (single-flow + cover)', () => {
  for (const suffix of ['Project Encyclopedia', 'Project Workbook']) {
    for (const sep of ['—', '–', '-']) {
      const single = readZipEntries(buildDocx(SAMPLE.replace('# Demo Lab — Project Workbook', `# Demo Lab ${sep} ${suffix}`)))['word/document.xml'];
      assert.ok(single.includes('DEMO LAB · PROJECT ENCYCLOPEDIA'), `single-flow ${sep} ${suffix}`);
      const cover = readZipEntries(buildDocx(MULTI.replace('# Demo Lab — Project Workbook', `# Demo Lab ${sep} ${suffix}`)))['word/document.xml'];
      assert.ok(cover.includes('DEMO LAB · PROJECT ENCYCLOPEDIA'), `cover ${sep} ${suffix}`);
    }
  }
  const plainTitle = readZipEntries(buildDocx('# Demo Lab\n\nBody.\n'))['word/document.xml'];
  assert.ok(plainTitle.includes('>PROJECT ENCYCLOPEDIA<'), 'no suffix → bare eyebrow');
  assert.ok(!plainTitle.includes('DEMO LAB · PROJECT'), 'no suffix → no name prefix');
});

const DIAGRAM_MD = '# Demo Lab — Project Workbook\n\n## Architecture\n\n![Architecture diagram](diagrams/arch.png)\n\nAfter.\n';

function diagramProject(md = DIAGRAM_MD) {
  const d = project(md);
  fs.mkdirSync(path.join(d, 'diagrams'));
  const light = makePng(800, 400, 0x20);
  fs.writeFileSync(path.join(d, 'diagrams', 'arch.png'), light);
  return { d, light };
}

test('parseMarkdown emits image blocks', () => {
  assert.deepEqual(parseMarkdown('Text\n![ Cap ](a/b.png)\nMore'), [
    { type: 'paragraph', text: 'Text' },
    { type: 'image', alt: 'Cap', src: 'a/b.png' },
    { type: 'paragraph', text: 'More' },
  ]);
});

test('PNG diagrams embed natively with exact aspect ratio, keepNext, caption, and package wiring', () => {
  const { d, light } = diagramProject();
  const buf = buildDocx(DIAGRAM_MD, { baseDir: d });
  const e = readZipEntries(buf);
  assert.ok(readZipEntries(buf, true)['word/media/img1.png'].equals(light), 'byte-identical PNG');
  assert.ok(e['[Content_Types].xml'].includes('<Default Extension="png" ContentType="image/png"/>'));
  assert.ok(e['word/_rels/document.xml.rels'].includes('<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img1.png"/>'));
  const doc = e['word/document.xml'];
  for (const ns of ['xmlns:wp=', 'xmlns:a=', 'xmlns:pic=']) assert.ok(doc.includes(ns), ns);
  assert.match(doc, /<w:pPr><w:keepNext\/><w:spacing[^>]*\/><w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="5976000" cy="2988000"\/>/);
  assert.ok(doc.includes('<a:ext cx="5976000" cy="2988000"/>'));
  assert.ok(doc.includes('<a:blip r:embed="rId4"/>'));
  assert.ok(doc.includes('<wp:docPr id="1" name="Diagram 1" descr="Architecture diagram"/>'));
  assert.match(doc, /<\/w:drawing><\/w:r><\/w:p><w:p><w:pPr><w:spacing w:before="40" w:after="180"[^>]*\/><w:jc w:val="center"\/><\/w:pPr><w:r><w:rPr><w:rFonts[^>]*\/><w:i\/><w:iCs\/><w:color w:val="6B7280"\/><w:sz w:val="17"\/><w:szCs w:val="17"\/><\/w:rPr><w:t xml:space="preserve">Architecture diagram<\/w:t>/);
  // Tall diagrams are capped at 16.5 cm and scaled proportionally.
  fs.writeFileSync(path.join(d, 'diagrams', 'tall.png'), makePng(100, 400));
  const tall = readZipEntries(buildDocx('![](diagrams/tall.png)', { baseDir: d }))['word/document.xml'];
  assert.ok(tall.includes('<wp:extent cx="1485000" cy="5940000"/>'));
  // An uncaptioned image at EOF has nothing to glue to: no dangling keepNext.
  assert.match(tall, /<w:p><w:pPr><w:spacing w:before="120" w:after="180"[^>]*\/><w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing>/);
  // No images → no png content type.
  assert.ok(!readZipEntries(buildDocx(SAMPLE))['[Content_Types].xml'].includes('png'));
});

test('dark edition auto-swaps to the _dark.png sibling; CLI export passes unzip -t', () => {
  const { d, light } = diagramProject();
  const dark = makePng(800, 400, 0xe0);
  fs.writeFileSync(path.join(d, 'diagrams', 'arch_dark.png'), dark);
  assert.ok(readZipEntries(buildDocx(DIAGRAM_MD, { baseDir: d, theme: 'dark' }), true)['word/media/img1.png'].equals(dark));
  assert.ok(readZipEntries(buildDocx(DIAGRAM_MD, { baseDir: d, theme: 'light' }), true)['word/media/img1.png'].equals(light));
  const r = cli([d, '--both']);
  assert.equal(r.status, 0, r.stderr);
  const lightFile = path.join(d, 'exports', 'Demo_Lab_Workbook.docx');
  const darkFile = path.join(d, 'exports', 'Demo_Lab_Workbook_dark.docx');
  assertValidDocx(lightFile);
  assertValidDocx(darkFile);
  assert.ok(readZipEntries(fs.readFileSync(lightFile), true)['word/media/img1.png'].equals(light));
  assert.ok(readZipEntries(fs.readFileSync(darkFile), true)['word/media/img1.png'].equals(dark));
});

test('diagram security guards reject escapes, URLs, symlinks, and corrupt PNGs', () => {
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'real.png'), makePng(10, 10));
  const cases = [
    { src: '../escape.png', re: /escapes the project/ },
    { src: '/tmp/abs.png', re: /relative path inside the project/ },
    { src: 'https://example.com/a.png', re: /relative path inside the project/ },
    { src: 'diagrams/arch.svg', re: /must be a \.png file/ },
    { src: 'diagrams/missing.png', re: /diagram not found/ },
    { src: 'diagrams/link.png', re: /symlink/, setup: (d) => fs.symlinkSync(path.join(outside, 'real.png'), path.join(d, 'diagrams', 'link.png')) },
    { src: 'linkdir/real.png', re: /symlink/, setup: (d) => fs.symlinkSync(outside, path.join(d, 'linkdir')) },
    { src: 'diagrams/not-a-png.png', re: /not a valid PNG/, setup: (d) => fs.writeFileSync(path.join(d, 'diagrams', 'not-a-png.png'), 'hello, definitely not a PNG file') },
    { src: 'diagrams/arch.png', re: /symlink/, theme: 'dark', setup: (d) => fs.symlinkSync(path.join(outside, 'real.png'), path.join(d, 'diagrams', 'arch_dark.png')) },
  ];
  for (const { src, re, theme = 'light', setup } of cases) {
    const md = `# T\n\n![x](${src})\n`;
    const { d } = diagramProject(md);
    setup?.(d);
    assert.throws(() => buildDocx(md, { baseDir: d, theme }), re, src);
    const r = cli(theme === 'dark' ? [d, '--both'] : [d]);
    assert.equal(r.status, 1, `${src}: ${r.stdout}`);
    assert.match(r.stderr, /^ERROR {2}diagram/m, src);
    assert.ok(!/\n\s+at /.test(r.stderr), `no stack trace: ${r.stderr}`);
    assert.ok(!fs.existsSync(path.join(d, 'exports')), `${src}: zero writes`);
  }
  assert.throws(() => buildDocx(DIAGRAM_MD), /baseDir is required/);
  // A symlinked dark sibling does not affect the light edition.
  const { d } = diagramProject();
  fs.symlinkSync(path.join(outside, 'real.png'), path.join(d, 'diagrams', 'arch_dark.png'));
  assert.doesNotThrow(() => buildDocx(DIAGRAM_MD, { baseDir: d }));
});

// 10. Brick 1B-1: publication-grade layout & navigation (strict ECMA-376 child order)
function hyperlinkBodies(doc) {
  return [...doc.matchAll(/<w:hyperlink [^>]*>(.*?)<\/w:hyperlink>/g)].map((m) => m[1]);
}

test('1B-1: multi-chapter ## headings start on a new page via pageBreakBefore and carry Word Navigation outline levels', () => {
  const md = `${MULTI}\n### Sub\nSub body.\n\n> **In short.** Boxed.\n> ## Boxed H2\n> ### Boxed H3\n`;
  const doc = readZipEntries(buildDocx(md))['word/document.xml'];
  assert.equal(doc.split('<w:br w:type="page"/>').length, 2, 'still exactly one manual page break (the cover)');
  // Exact CT_PPr order: keepNext → pageBreakBefore → pBdr → spacing → outlineLvl.
  assert.match(doc, /<w:pPr><w:keepNext\/><w:pageBreakBefore\/><w:pBdr><w:bottom [^>]*\/><\/w:pBdr><w:spacing w:before="0" w:after="100" w:line="240" w:lineRule="auto"\/><w:outlineLvl w:val="1"\/><\/w:pPr><w:bookmarkStart w:id="1" w:name="sec_1"\/>/);
  assert.equal((doc.match(/<w:pageBreakBefore\/>/g) ?? []).length, 2, 'one per top-level ## chapter');
  assert.match(paraWith(doc, 'Demo Lab — Project Workbook'), /<w:outlineLvl w:val="0"\/>$/, 'cover H1 → level 0');
  assert.match(paraWith(doc, 'Sub'), /<w:outlineLvl w:val="2"\/>$/, 'top-level H3 → level 2');
  for (const t of ['Boxed H2', 'Boxed H3']) {
    const pPr = paraWith(doc, t);
    assert.ok(!pPr.includes('<w:outlineLvl') && !pPr.includes('<w:pageBreakBefore/>'), `${t}: callout headings stay out of the outline`);
  }
  assert.ok(!doc.includes('w:name="sec_3"'), 'boxed H2 gets no TOC bookmark');

  // Single-flow (cover: false) keeps the flowing layout: no chapter breaks, before=280, but outline levels stay.
  const flow = readZipEntries(buildDocx(md, { cover: false }))['word/document.xml'];
  assert.ok(!flow.includes('<w:pageBreakBefore/>') && !flow.includes('<w:br w:type="page"/>'));
  assert.ok(!flow.includes('<w:bookmarkStart'), 'no bookmarks without a TOC');
  assert.match(paraWith(flow, '1. Alpha'), /^<w:pPr><w:keepNext\/><w:pBdr>.*<w:spacing w:before="280" w:after="100"[^>]*\/><w:outlineLvl w:val="1"\/>$/);
  assert.match(paraWith(flow, 'Demo Lab — Project Workbook'), /<w:outlineLvl w:val="0"\/>$/, 'single-flow H1 → level 0');
});

test('1B-1: compact tables (<= 6 rows) glue row to row; long and header-only tables never leave a dangling keepNext', () => {
  const table = (n, tag) => `| H${tag} | V |\n| :--- | :--- |\n${Array.from({ length: n }, (_, i) => `| ${tag}r${i + 1} | v |`).join('\n')}\n`;
  const doc = readZipEntries(buildDocx(`# T\n\n${table(3, 'c')}\n${table(7, 'l')}\n${table(0, 'z')}`, { cover: false }))['word/document.xml'];
  const GLUE = '<w:pPr><w:keepNext/><w:keepLines/><w:spacing';
  const LINES = '<w:pPr><w:keepLines/><w:spacing';
  assert.ok(paraWith(doc, 'Hc').startsWith(GLUE), 'compact header');
  assert.ok(paraWith(doc, 'cr1').startsWith(GLUE) && paraWith(doc, 'cr2').startsWith(GLUE), 'compact body rows');
  assert.ok(paraWith(doc, 'cr3').startsWith(LINES), 'compact last row: keepLines only');
  assert.ok(paraWith(doc, 'Hl').startsWith(GLUE), 'long-table header still glues to row 1');
  for (let n = 1; n <= 7; n++) assert.ok(paraWith(doc, `lr${n}`).startsWith(LINES), `long table row ${n}: no keepNext`);
  assert.ok(paraWith(doc, 'Hz').startsWith(LINES), 'header-only table: no keepNext');
  assert.equal((doc.match(/<w:trPr><w:tblHeader\/><w:cantSplit\/><\/w:trPr>/g) ?? []).length, 3, 'repeating header rows intact');
  assert.equal((doc.match(/<w:trPr><w:cantSplit\/><\/w:trPr>/g) ?? []).length, 10, 'body rows never split');

  // Cover metadata table: rows 0..2 glue, the last row (As of) does not.
  const cover = readZipEntries(buildDocx(MULTI))['word/document.xml'];
  for (const k of ['Prepared for', 'Version', 'OS Version']) assert.ok(paraWith(cover, k).startsWith(GLUE), k);
  assert.ok(paraWith(cover, 'As of').startsWith(LINES), 'As of');
});

test('1B-1: Contents entries are clickable links to bookmarked ## headings, glued except the last', () => {
  const doc = readZipEntries(buildDocx(MULTI))['word/document.xml'];
  const sec = (n) => `<w:bookmarkStart w:id="${n}" w:name="sec_${n}"/>`;
  assert.ok(doc.includes(sec(1)) && doc.includes(sec(2)) && !doc.includes('sec_3'), 'one bookmark per top-level ##');
  assert.match(doc, /<w:bookmarkStart w:id="1" w:name="sec_1"\/><w:r>(?:(?!<\/w:p>).)*>1\. Alpha<\/w:t><\/w:r><w:bookmarkEnd w:id="1"\/><\/w:p>/);
  assert.match(doc, /<w:bookmarkStart w:id="2" w:name="sec_2"\/><w:r>(?:(?!<\/w:p>).)*>Beta<\/w:t><\/w:r><w:bookmarkEnd w:id="2"\/><\/w:p>/);
  assert.match(doc, /<w:pPr><w:keepNext\/><w:keepLines\/><w:spacing w:before="0" w:after="50"[^>]*\/><\/w:pPr><w:hyperlink w:anchor="sec_1" w:history="1"><w:r>(?:(?!<\/w:p>).)*>01<\/w:t><\/w:r><w:r>(?:(?!<\/w:p>).)*>  Alpha<\/w:t><\/w:r><\/w:hyperlink><\/w:p>/);
  assert.match(doc, /<w:pPr><w:keepLines\/><w:spacing w:before="0" w:after="50"[^>]*\/><\/w:pPr><w:hyperlink w:anchor="sec_2" w:history="1"><w:r>(?:(?!<\/w:p>).)*>02<\/w:t><\/w:r><w:r>(?:(?!<\/w:p>).)*>  Beta<\/w:t><\/w:r><\/w:hyperlink><\/w:p>/);
  // A linked chapter title still yields plain TOC text: hyperlinks never nest.
  const linked = readZipEntries(buildDocx(MULTI.replace('## Beta', '## [Beta](https://beta.dev)')))['word/document.xml'];
  for (const inner of hyperlinkBodies(linked)) assert.ok(!inner.includes('<w:hyperlink'), 'no nested hyperlink');
  assert.match(linked, /<w:hyperlink w:anchor="sec_2" w:history="1">(?:(?!<\/w:p>).)*>  Beta<\/w:t><\/w:r><\/w:hyperlink>/);
});

test('1B-1: safe https:// links become clickable external hyperlinks (escaped, deduplicated, grouped); unsafe schemes stay plain', () => {
  const U = 'https://ex.com/a?x=1&y=2';
  const md = [
    '# T', '',
    `See [Docs](${U}) and [**bold** docs](${U}) and [Other](https://other.dev).`, '',
    `- [List](${U})`, '',
    '| L |', '| :--- |', '| [Cell](https://cell.dev) |', '',
    '> **In short.** [Box](https://box.dev)', '',
    'Bad [js](javascript:alert(1)) [d](data:text/html,hi) [f](file:///etc/passwd) [rel](docs/x.md)', '',
  ].join('\n');
  const e = readZipEntries(buildDocx(md, { cover: false }));
  const rels = e['word/_rels/document.xml.rels'];
  const H = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
  assert.ok(rels.includes(`<Relationship Id="rIdH1" Type="${H}" Target="https://ex.com/a?x=1&amp;y=2" TargetMode="External"/>`), 'escaped & + dedup');
  assert.ok(rels.includes(`<Relationship Id="rIdH2" Type="${H}" Target="https://other.dev" TargetMode="External"/>`));
  assert.ok(rels.includes(`<Relationship Id="rIdH3" Type="${H}" Target="https://cell.dev" TargetMode="External"/>`), 'table cell link');
  assert.ok(rels.includes(`<Relationship Id="rIdH4" Type="${H}" Target="https://box.dev" TargetMode="External"/>`), 'callout link');
  assert.equal((rels.match(/\/hyperlink"/g) ?? []).length, 4, 'one relationship per distinct URL');
  assert.ok(!/javascript:|data:|file:|docs\/x\.md/.test(rels), 'unsafe or relative targets never reach the package');
  const doc = e['word/document.xml'];
  assert.equal((doc.match(/<w:hyperlink r:id="rIdH1" w:history="1">/g) ?? []).length, 3, 'paragraph ×2 + list item');
  assert.equal((doc.match(/<w:hyperlink r:id="/g) ?? []).length, 6);
  // Exact CT_RPr order: color → sz/szCs → u.
  assert.match(doc, /<w:hyperlink r:id="rIdH1" w:history="1"><w:r><w:rPr><w:rFonts[^>]*\/><w:color w:val="1D4ED8"\/><w:sz w:val="21"\/><w:szCs w:val="21"\/><w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve">Docs<\/w:t><\/w:r><\/w:hyperlink>/);
  const grouped = hyperlinkBodies(doc).find((b) => b.includes('>bold</w:t>'));
  assert.equal((grouped.match(/<w:r>/g) ?? []).length, 2, 'bold + plain runs of one link share one hyperlink');
  assert.ok(grouped.includes('> docs</w:t>'));
  assert.ok(!doc.slice(doc.indexOf('>Bad </w:t>')).includes('<w:hyperlink'), 'unsafe links render as plain text');
  for (const t of ['js', 'd', 'f', 'rel']) assert.ok(doc.includes(`>${t}</w:t>`), t);
});

test('1B-1: link URLs with balanced parentheses stay whole, and linked code runs use the link colour in both editions', () => {
  assert.deepEqual(parseInline('[Page](https://example.org/wiki/Item_(topic)) end'), [
    { text: 'Page', link: true, url: 'https://example.org/wiki/Item_(topic)' },
    { text: ' end' },
  ]);
  const md = '# T\n\nSee [Page](https://example.org/wiki/Item_(topic)) now.\n\nRun [the `init` cmd](https://x.dev) today.\n';
  for (const [theme, link] of [['light', '1D4ED8'], ['dark', '60A5FA']]) {
    const e = readZipEntries(buildDocx(md, { cover: false, theme }));
    const rels = e['word/_rels/document.xml.rels'];
    assert.ok(rels.includes('Target="https://example.org/wiki/Item_(topic)" TargetMode="External"'), `${theme}: full URL`);
    const doc = e['word/document.xml'];
    assert.ok(doc.includes('<w:t xml:space="preserve"> now.</w:t>'), `${theme}: no stray parenthesis`);
    assert.ok(!doc.includes('>) now.</w:t>'), `${theme}: no stray parenthesis`);
    const body = hyperlinkBodies(doc).find((b) => b.includes('>init</w:t>'));
    const colors = [...body.matchAll(/<w:color w:val="([0-9A-F]{6})"\/>/g)].map((m) => m[1]);
    assert.equal(colors.length, 3, `${theme}: text + code + text runs`);
    assert.ok(colors.every((c) => c === link), `${theme}: every linked run uses ${link}, got ${colors}`);
  }
});

test('1B-1: external links coexist with diagrams: img1.png keeps rId4 and links dedupe across cover and chapters', () => {
  const md = '# Demo Lab — Project Workbook\n\n> **In short.** See [site](https://a.dev).\n\n## One\n\n[Again](https://a.dev)\n\n![Arch](diagrams/arch.png)\n\n## Two\n\n[B](https://b.dev)\n';
  const { d } = diagramProject(md);
  const e = readZipEntries(buildDocx(md, { baseDir: d }));
  const rels = e['word/_rels/document.xml.rels'];
  const ids = [...rels.matchAll(/Id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['rId1', 'rId2', 'rId3', 'rId4', 'rIdH1', 'rIdH2']);
  assert.match(rels, /Id="rId4" Type="[^"]*\/image" Target="media\/img1\.png"/);
  assert.match(rels, /Id="rIdH1" Type="[^"]*\/hyperlink" Target="https:\/\/a\.dev" TargetMode="External"/);
  const doc = e['word/document.xml'];
  assert.ok(doc.includes('<a:blip r:embed="rId4"/>'));
  assert.equal((doc.match(/<w:hyperlink r:id="rIdH1"/g) ?? []).length, 2, 'cover + chapter share one relationship');
});

test('1B-1: diagrams inside callout boxes shrink to the box width; top-level diagrams keep the full 16.6 cm', () => {
  const md = '# T\n\n![Top](diagrams/arch.png)\n\nText.\n\n> **In short.** Look.\n>\n> ![Boxed](diagrams/arch.png)\n';
  const { d } = diagramProject(md);
  const doc = readZipEntries(buildDocx(md, { baseDir: d, cover: false }))['word/document.xml'];
  assert.ok(doc.includes('<wp:extent cx="5976000" cy="2988000"/>'), 'top-level 9412 dxa → 5976000 EMU');
  assert.ok(doc.includes('<wp:extent cx="5722620" cy="2861310"/>'), 'box 9012 dxa → 5722620 EMU');
});

test('1B-1: "How to read it." glues under its diagram and caption in muted helper style', () => {
  const md = '# Demo Lab — Project Workbook\n\n## Architecture\n\n![Architecture diagram](diagrams/arch.png)\n\n**How to read it.** Left to right.\n\nAfter.\n';
  const { d } = diagramProject(md);
  const doc = readZipEntries(buildDocx(md, { baseDir: d }))['word/document.xml'];
  assert.match(doc, /<w:pPr><w:keepNext\/><w:spacing w:before="120" w:after="0"[^>]*\/><w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing>/, 'image → caption');
  assert.ok(paraWith(doc, 'Architecture diagram').startsWith('<w:pPr><w:keepNext/><w:spacing w:before="40" w:after="80"'), 'caption → How to read it');
  assert.equal(paraWith(doc, 'How to read it.'), '<w:pPr><w:spacing w:before="0" w:after="120" w:line="288" w:lineRule="auto"/>');
  assert.match(doc, /<w:b\/><w:bCs\/><w:color w:val="0B1220"\/><w:sz w:val="18"\/><w:szCs w:val="18"\/><\/w:rPr><w:t xml:space="preserve">How to read it\.<\/w:t>/);
  assert.match(doc, /<w:color w:val="6B7280"\/><w:sz w:val="18"\/><w:szCs w:val="18"\/><\/w:rPr><w:t xml:space="preserve"> Left to right\.<\/w:t>/);
  assert.match(doc, /<w:sz w:val="21"\/><w:szCs w:val="21"\/><\/w:rPr><w:t xml:space="preserve">After\.<\/w:t>/, 'normal prose after it is untouched');

  // Uncaptioned diagram + case-insensitive lead-in without the dot: the image itself glues.
  const md2 = '# T\n\n![](diagrams/arch.png)\n\n**HOW TO READ IT** Top down.\n';
  const { d: d2 } = diagramProject(md2);
  const doc2 = readZipEntries(buildDocx(md2, { baseDir: d2, cover: false }))['word/document.xml'];
  assert.match(doc2, /<w:pPr><w:keepNext\/><w:spacing w:before="120" w:after="180"[^>]*\/><w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing>/);
  assert.match(doc2, /<w:sz w:val="18"\/><w:szCs w:val="18"\/><\/w:rPr><w:t xml:space="preserve">HOW TO READ IT<\/w:t>/);

  // Not right after an image: ordinary body paragraph.
  const doc3 = readZipEntries(buildDocx('# T\n\nIntro.\n\n**How to read it.** Plain.\n', { cover: false }))['word/document.xml'];
  assert.match(doc3, /<w:sz w:val="21"\/><w:szCs w:val="21"\/><\/w:rPr><w:t xml:space="preserve">How to read it\.<\/w:t>/);
});
