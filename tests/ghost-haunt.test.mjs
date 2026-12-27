// Deterministic `project000 ghost haunt` tests: temp Git repos in os.tmpdir(), `--sandbox none`, zero network, zero LLM calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadAllGhostSpecs, resolveGhostRepoRoot, selectGhostsForChangedPaths } from '../lib/ghost.mjs';
import { MAX_FILE_BYTES, buildRepoIndex } from '../lib/map.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

const pagerTest = (name, body) => `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextPage } from '../lib/pager.mjs';
test('${name}', () => { ${body} });
`;
const STRONG = pagerTest('pager: next', 'assert.equal(nextPage(1), 2);');
const WEAK = pagerTest('pager: next', "assert.equal(typeof nextPage(1), 'number');");

const BASE_FILES = {
  'lib/pager.mjs': "import { ONE } from './one.mjs';\nexport function nextPage(page) {\n  return page + ONE;\n}\n",
  'lib/one.mjs': 'export const ONE = 1;\n',
  'lib/app.mjs': "import { nextPage } from './pager.mjs';\nexport const app = () => nextPage(1);\n",
  'lib/cli.mjs': "import { app } from './app.mjs';\napp();\n",
  'lib/unrelated.mjs': 'export const x = 1;\n',
  'README.md': '# demo\n',
  'tests/pager.test.mjs': STRONG,
};

const spec = (over = {}) => ({
  schema_version: 1,
  id: 'off-by-one',
  title: 'Off by one in pager',
  file: 'lib/pager.mjs',
  symbol: 'nextPage',
  fixed_snippet: 'return page + ONE;',
  bug_snippet: 'return page + ONE + 1;',
  test_file: 'tests/pager.test.mjs',
  test_pattern: '^pager: next',
  runner: 'node-test',
  captured_at: '2026-12-25T10:00:00Z',
  captured_commit: null,
  ...over,
});

function makeRepo({ files = {}, ghosts = [spec()] } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-ghost-haunt-test-')));
  tmpDirs.push(base);
  const repo = path.join(base, 'repo');
  // No inherited GIT_* variable may redirect fixture git commands into another repository.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: path.join(base, 'no-gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
  };
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  for (const [rel, text] of Object.entries({ ...BASE_FILES, ...files })) write(rel, text);
  git('add', '-A');
  for (const g of ghosts) write(`.handoff/ghosts/${g.id}.json`, JSON.stringify(g));
  const { realRoot, rootId } = resolveGhostRepoRoot(repo, env);
  return {
    base, repo, env, write, realRoot, rootId,
    haunt: (...args) => spawnSync(process.execPath, [CLI, 'ghost', 'haunt', ...args], { cwd: repo, encoding: 'utf8', env }),
    select: (changed, opts = {}) => selectGhostsForChangedPaths(realRoot, rootId, loadAllGhostSpecs(realRoot, rootId), changed, { env, ...opts }),
  };
}

function snapshot(dir) {
  const out = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }).sort()) {
    const p = path.join(dir, rel);
    const st = fs.lstatSync(p);
    out[rel] = `${st.mode}:${st.size}:${st.mtimeMs}:${st.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : ''}`;
  }
  return out;
}

const NO_COUNTS = { protected: 0, unprotected: 0, drifted: 0, broken_baseline: 0, timeout: 0, error: 0 };
const NONE_SELECTED = { selected: [], truncated: false, fallbackAll: false, fallbackReason: null, matchedBy: {} };
const ids = (sel) => sel.selected.map((g) => g.id);
const noIndex = () => assert.fail('indexBuilder must not run');

// ---- 1. Outcomes ---------------------------------------------------------------------------------------------------
test('haunt: each outcome has its founder label and exit code, and the live repo is untouched', () => {
  const cases = [
    ['PROTECTED', 0, {}],
    ['UNPROTECTED', 1, { 'tests/pager.test.mjs': WEAK }],
    ['DRIFTED', 0, { 'lib/pager.mjs': 'export const nextPage = (page) => page + 1;\n' }],
    ['DRIFTED', 0, { 'tests/pager.test.mjs': pagerTest('renamed', 'assert.equal(nextPage(1), 2);') }],
    ['BROKEN_BASELINE', 1, { 'tests/pager.test.mjs': pagerTest('pager: next', 'assert.equal(nextPage(1), 99);') }],
  ];
  for (const [status, exit, files] of cases) {
    const s = makeRepo({ files });
    const before = snapshot(s.repo);
    const human = s.haunt('--sandbox', 'none');
    assert.equal(human.status, exit, `${status}: ${human.stderr}`);
    assert.match(human.stdout, new RegExp(`^${status}\\s+off-by-one: Off by one in pager$`, 'm'));
    assert.match(human.stdout, /^Summary: \d+ PROTECTED · \d+ UNPROTECTED · \d+ DRIFTED/m);
    assert.equal(/^Summary: .*BROKEN_BASELINE/m.test(human.stdout), status === 'BROKEN_BASELINE');
    assert.doesNotMatch(human.stdout, /test (?:PASS|FAIL)/);
    assert.doesNotMatch(human.stdout, /\u001b/, 'no color when stdout is not a TTY');

    const json = s.haunt(s.repo, '--sandbox', 'none', '--all', '--json');
    assert.equal(json.status, exit, json.stderr);
    const { results, ...rest } = JSON.parse(json.stdout);
    assert.deepEqual(rest, {
      target: s.repo, sandbox: 'none', truncated: false, fallback_all: false, aborted: false, abort_reason: null,
      summary: { ...NO_COUNTS, [status.toLowerCase()]: 1 },
    });
    assert.deepEqual(results.map((r) => [r.id, r.status]), [['off-by-one', status]]);
    assert.deepEqual(snapshot(s.repo), before);
  }
});

test('haunt: a passing mutated replay with trailing exit-handler output is an ERROR and exits 1', () => {
  const noisy = `${WEAK}process.on('exit', () => { if (nextPage(1) !== 2) console.log('cleanup complete'); });\n`;
  const s = makeRepo({ files: { 'tests/pager.test.mjs': noisy } });
  const r = s.haunt('--sandbox', 'none', '--json');
  assert.equal(r.status, 1, r.stderr);
  const { summary, results } = JSON.parse(r.stdout);
  assert.deepEqual(summary, { ...NO_COUNTS, error: 1 });
  assert.deepEqual([results[0].status, results[0].phase], ['ERROR', 'replay']);
});

test('haunt: a timed-out replay exits 1', () => {
  const s = makeRepo({ files: { 'tests/pager.test.mjs': pagerTest('pager: next', 'while (nextPage(1)) {}') } });
  const r = s.haunt('--sandbox', 'none', '--timeout', '1', '--json');
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).summary, { ...NO_COUNTS, timeout: 1 });
});

test('haunt: mixed results are counted exactly; one UNPROTECTED ghost fails the run', () => {
  const s = makeRepo({
    files: { 'tests/weak.test.mjs': WEAK },
    ghosts: [spec({ id: 'a' }), spec({ id: 'b', test_file: 'tests/weak.test.mjs' }), spec({ id: 'c', fixed_snippet: 'gone();' })],
  });
  const json = s.haunt('--sandbox', 'none', '--json');
  assert.equal(json.status, 1, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.deepEqual(out.summary, { ...NO_COUNTS, protected: 1, unprotected: 1, drifted: 1 });
  assert.deepEqual(out.results.map((r) => [r.id, r.status]), [['a', 'PROTECTED'], ['b', 'UNPROTECTED'], ['c', 'DRIFTED']]);
  assert.match(s.haunt('--sandbox', 'none').stdout, /^Summary: 1 PROTECTED · 1 UNPROTECTED · 1 DRIFTED$/m);
});

test('haunt: on a TTY, labels are green / red / amber unless NO_COLOR is set', () => {
  const s = makeRepo({
    files: { 'tests/weak.test.mjs': WEAK },
    ghosts: [spec({ id: 'a' }), spec({ id: 'b', test_file: 'tests/weak.test.mjs' }), spec({ id: 'c', fixed_snippet: 'gone();' })],
  });
  const script = `Object.defineProperty(process.stdout, 'isTTY', { value: true });
const { runGhost } = await import(${JSON.stringify(new URL('../lib/ghost.mjs', import.meta.url).href)});
process.exitCode = runGhost(['haunt', '--sandbox', 'none']);`;
  const { NO_COLOR: _drop, ...env } = s.env;
  const run = (extra) => spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: s.repo, encoding: 'utf8', env: { ...env, ...extra } });
  const colored = run({});
  assert.equal(colored.status, 1, colored.stderr);
  const labels = [...colored.stdout.matchAll(/\u001b\[(\d+)m(\w+)\s*\u001b\[0m/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(labels, [['PROTECTED', '32'], ['UNPROTECTED', '31'], ['DRIFTED', '33']]);
  const plain = run({ NO_COLOR: '1' });
  assert.equal(plain.status, 1, plain.stderr);
  assert.doesNotMatch(plain.stdout, /\u001b/);
});

test('haunt: terminal escapes in spec text never reach the human report', () => {
  const s = makeRepo({ ghosts: [spec({ title: 'a\u009b31m\u202eb' })] });
  const r = s.haunt('--sandbox', 'none');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /[\u001b\u009b\u202e]/);
});

test('haunt: zero matching ghosts exits 0 without needing a sandbox', () => {
  for (const [s, args] of [[makeRepo({ ghosts: [] }), []], [makeRepo(), ['--changed', 'README.md']]]) {
    s.env.PROJECT000_SRT_BIN = '/nonexistent/srt';
    const human = s.haunt(...args);
    assert.equal(human.status, 0, human.stderr);
    assert.equal(human.stdout, `No matching ghosts to haunt in ${s.repo}.\n`);
    const json = s.haunt(...args, '--json');
    assert.equal(json.status, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      target: s.repo, sandbox: 'auto', truncated: false, fallback_all: false, aborted: false, abort_reason: null, summary: NO_COUNTS, results: [],
    });
  }
});

// ---- 2. Seam selection ---------------------------------------------------------------------------------------------
test('select: direct and 1-hop matches are selected; 2-hop and unrelated files are not', () => {
  const s = makeRepo();
  const cases = [
    ['lib/pager.mjs', 'direct'],
    ['tests/pager.test.mjs', 'direct'],
    ['lib/app.mjs', '1-hop-seam'], // imports the target
    ['lib/one.mjs', '1-hop-seam'], // imported by the target
    ['lib/cli.mjs', null], // 2 hops away
    ['lib/unrelated.mjs', null],
    ['README.md', null],
  ];
  for (const [changed, how] of cases) {
    const sel = s.select([changed, changed, '']);
    assert.deepEqual(sel.matchedBy, how ? { 'off-by-one': how } : {}, changed);
    assert.deepEqual(ids(sel), how ? ['off-by-one'] : [], changed);
    assert.equal(sel.fallbackAll, false, changed);
  }
  const r = s.haunt('--sandbox', 'none', '--changed', 'README.md', '--changed', 'lib/app.mjs', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).summary, { ...NO_COUNTS, protected: 1 });
});

test('select: safe .handoff paths are skipped before indexing; unsafe paths always fail closed', () => {
  const s = makeRepo();
  assert.deepEqual(s.select(['.handoff/builder.md', '.HANDOFF/ghosts/foo.json', '.handoff', ''], { indexBuilder: noIndex }), NONE_SELECTED);
  const skipped = s.haunt('--changed', '.handoff/builder.md');
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.stderr, '');

  const bad = ['.handoff/../.env', '.handoff/../../etc/passwd', '.handoff//x', '.handoff/./x', '.handoff/a\0b', '.handoff\\..\\x', '/etc/passwd',
    'C:/x', '-rf', '../x', 'lib/', '.env', '.git/config', 'sub/.handoff/x', 'certs/server.pem', null, 7];
  for (const p of bad) {
    assert.throws(() => s.select([p], { indexBuilder: noIndex }), /path/, String(p));
    // Malformed input fails even when there is nothing to select from.
    assert.throws(() => selectGhostsForChangedPaths(s.realRoot, s.rootId, [], [p], { indexBuilder: noIndex }), /path/, String(p));
  }
  const r = s.haunt('--sandbox', 'none', '--changed', '.handoff/../.env');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /segment/);

  assert.deepEqual(selectGhostsForChangedPaths(s.realRoot, s.rootId, [], ['lib/pager.mjs'], { indexBuilder: noIndex }), NONE_SELECTED);
  assert.throws(() => selectGhostsForChangedPaths(s.realRoot, s.rootId, null, []), /ghosts must be an array/);
  assert.throws(() => s.select('lib/pager.mjs'), /changedPaths must be an array/);
});

test('select: a truncated index selects every ghost', () => {
  const s = makeRepo({ ghosts: [spec({ id: 'a' }), spec({ id: 'b' })] });
  const sel = s.select(['README.md'], { indexBuilder: () => ({ root: s.realRoot, truncated: true, graph: new Map() }) });
  assert.deepEqual({ ...sel, selected: ids(sel) }, {
    selected: ['a', 'b'], truncated: true, fallbackAll: true, fallbackReason: 'index_truncated',
    matchedBy: { a: 'index_truncated_fallback', b: 'index_truncated_fallback' },
  });
});

test('select: changed code missing from the index selects every ghost and warns', () => {
  const s = makeRepo();
  s.write('lib/new.mjs', "import './pager.mjs';\n"); // untracked
  const sel = s.select(['lib/new.mjs']);
  assert.deepEqual({ ...sel, selected: ids(sel) }, {
    selected: ['off-by-one'], truncated: false, fallbackAll: true, fallbackReason: 'unindexed_changed_code',
    matchedBy: { 'off-by-one': 'unindexed_changed_fallback' },
  });
  const human = s.haunt('--sandbox', 'none', '--changed', 'lib/new.mjs');
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^WARN .*ALL ghosts.*import graph is incomplete/m);
  const json = s.haunt('--sandbox', 'none', '--changed', 'lib/new.mjs', '--json');
  assert.equal(JSON.parse(json.stdout).fallback_all, true);
});

test('select: changed JSON and mixed-case code extensions select every ghost; docs do not', () => {
  const s = makeRepo({ files: { 'cfg.json': '{}\n', 'package.json': '{}\n' }, ghosts: [spec({ id: 'a' }), spec({ id: 'b' })] });
  for (const changed of ['cfg.json', 'package.json', 'lib/deleted.JSON', 'lib/gone.MJS']) {
    const sel = s.select(['README.md', changed]);
    assert.deepEqual({ ...sel, selected: ids(sel) }, {
      selected: ['a', 'b'], truncated: false, fallbackAll: true, fallbackReason: 'unindexed_changed_code',
      matchedBy: { a: 'unindexed_changed_fallback', b: 'unindexed_changed_fallback' },
    }, changed);
  }
  assert.deepEqual(s.select(['README.md']), NONE_SELECTED);
  const r = s.haunt('--sandbox', 'none', '--changed', 'cfg.json', '--json');
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.fallback_all, out.summary], [true, { ...NO_COUNTS, protected: 2 }]);
});

test('select: a target importing a changed file with a ?query is a 1-hop match', () => {
  const s = makeRepo({
    files: {
      'lib/cfg.mjs': 'export const ONE = 1;\n',
      'lib/pager.mjs': "import { ONE } from './cfg.mjs?v=1';\nexport function nextPage(page) {\n  return page + ONE;\n}\n",
    },
  });
  const sel = s.select(['lib/cfg.mjs']);
  assert.deepEqual([sel.matchedBy, sel.fallbackAll], [{ 'off-by-one': '1-hop-seam' }, false]);
  const r = s.haunt('--sandbox', 'none', '--changed', 'lib/cfg.mjs', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).summary, { ...NO_COUNTS, protected: 1 });
});

test('select: a ghost whose own code is missing from the index is selected conservatively', () => {
  const s = makeRepo({
    files: { 'lib/big.mjs': `// ${'x'.repeat(MAX_FILE_BYTES)}\n` },
    ghosts: [spec(), spec({ id: 'big-target', file: 'lib/big.mjs' }), spec({ id: 'untracked-test', test_file: 'tests/new.test.mjs' })],
  });
  s.write('tests/new.test.mjs', STRONG);
  const sel = s.select(['lib/unrelated.mjs']);
  assert.deepEqual({ ...sel, selected: ids(sel) }, {
    selected: ['big-target', 'untracked-test'], truncated: false, fallbackAll: false, fallbackReason: null,
    matchedBy: { 'big-target': 'unindexed_ghost_fallback', 'untracked-test': 'unindexed_ghost_fallback' },
  });
});

test('select: a root swapped or mismatched during indexing fails closed', () => {
  const s = makeRepo();
  assert.throws(() => s.select(['README.md'], { indexBuilder: () => null }), /root changed/);
  assert.throws(() => s.select(['README.md'], { indexBuilder: () => ({ root: s.base, truncated: false, graph: new Map() }) }), /root changed/);
  const swap = (root, opts) => {
    fs.renameSync(s.repo, path.join(s.base, 'moved'));
    fs.cpSync(path.join(s.base, 'moved'), s.repo, { recursive: true });
    return buildRepoIndex(root, opts);
  };
  assert.throws(() => s.select(['README.md'], { indexBuilder: swap }), /root changed/);
});

// ---- 3. CLI arguments ----------------------------------------------------------------------------------------------
test('haunt: --id selects exact ghosts in spec order and fails closed on unknown or unsafe ids', () => {
  const s = makeRepo({ ghosts: ['a', 'b', 'c'].map((id) => spec({ id })) });
  const r = s.haunt('--sandbox', 'none', '--id', 'c', '--id', 'a', '--id', 'c', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).results.map((x) => x.id), ['a', 'c']);
  for (const [id, re] of [['nope', /no ghost with id "nope"/], ['../x', /invalid ghost id/], ['', /invalid ghost id/]]) {
    const bad = s.haunt('--sandbox', 'none', '--id', 'a', '--id', id);
    assert.equal(bad.status, 1, id);
    assert.equal(bad.stdout, '', id);
    assert.match(bad.stderr, re, id);
  }
});

test('haunt: invalid or contradictory arguments fail closed even with zero ghosts', () => {
  const s = makeRepo({ ghosts: [] });
  const cases = [
    [['--all', '--id', 'x'], /cannot be combined/],
    [['--all', '--changed', 'README.md'], /cannot be combined/],
    [['--id', 'x', '--changed', 'README.md'], /cannot be combined/],
    [['--sandbox', 'docker'], /--sandbox must be one of/],
    [['--sandbox', ''], /--sandbox must be one of/],
    ...['0', '301', '1.5', '1e1', '-5', '', 'abc', '9'.repeat(400)].map((t) => [[`--timeout=${t}`], /--timeout must be/]),
    [['.', 'extra'], /at most one/],
    [['--nope'], /--nope/],
    [['--id', 'x'], /no ghost with id/],
    [['--changed', '../x'], /segment/],
  ];
  for (const [args, re] of cases) {
    const r = s.haunt(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.equal(r.stdout, '', args.join(' '));
    assert.match(r.stderr, re, args.join(' '));
  }
});

test('haunt: --sandbox auto refuses to run unsandboxed when srt is missing', () => {
  const s = makeRepo();
  s.env.PROJECT000_SRT_BIN = '/nonexistent/srt';
  for (const args of [[], ['--sandbox', 'auto'], ['--sandbox', 'srt']]) {
    const r = s.haunt(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.equal(r.stdout, '', args.join(' '));
    assert.match(r.stderr, /srt/, args.join(' '));
  }
});
