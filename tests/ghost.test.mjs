// Deterministic `project000 ghost` tests: temp Git repos in os.tmpdir(), zero network, zero LLM calls.
import { mock, test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  GHOST_MAX_SPEC_BYTES, GHOST_SCHEMA_VERSION, applyGhostPatch, assertPinnedRoot, isSafeGhostId, isStrictIsoTimestamp,
  loadAllGhostSpecs, normalizeRepoRelPath, prepareGhostCapture, resolveGhostRepoRoot, serializeGhostSpec, validateGhostSpec,
} from '../lib/ghost.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function mkBase() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-ghost-test-')));
  tmpDirs.push(base);
  return base;
}

// No inherited GIT_* variable may redirect fixture git commands into another repository.
function cleanEnv(base) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_')));
  return { ...inherited, GIT_CONFIG_GLOBAL: path.join(base, 'no-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
}

function gitInit(dir, base) {
  fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, encoding: 'utf8', env: cleanEnv(base) });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

function makeRepo() {
  const base = mkBase();
  const repo = gitInit(path.join(base, 'repo'), base);
  const env = cleanEnv(base);
  const ghosts = path.join(repo, '.handoff', 'ghosts');
  return {
    base, repo, env, ghosts,
    write(name, content) {
      fs.mkdirSync(ghosts, { recursive: true });
      fs.writeFileSync(path.join(ghosts, name), typeof content === 'string' ? content : JSON.stringify(content));
    },
    load() {
      const { realRoot, rootId } = resolveGhostRepoRoot(repo, env);
      return loadAllGhostSpecs(realRoot, rootId);
    },
    cli: (...args) => spawnSync(NODE, [CLI, 'ghost', ...args], { cwd: repo, encoding: 'utf8', env }),
  };
}

const spec = (over = {}) => ({
  schema_version: 1,
  id: 'off-by-one',
  title: 'Off by one in pager',
  file: 'lib/pager.mjs',
  symbol: 'nextPage',
  fixed_snippet: 'return page + 1;',
  bug_snippet: 'return page + 2;',
  test_file: 'tests/pager.test.mjs',
  test_pattern: '^pager: next',
  runner: 'node-test',
  captured_at: '2026-12-25T10:00:00Z',
  captured_commit: null,
  ...over,
});

function snapshot(dir) {
  const out = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }).sort()) {
    const p = path.join(dir, rel);
    const st = fs.lstatSync(p);
    out[rel] = `${st.mode}:${st.size}:${st.mtimeMs}:${st.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : ''}`;
  }
  return out;
}

// ---- 1. Pure schema ------------------------------------------------------------------------------------------------
test('schema: valid specs round-trip canonically; unknown fields are dropped', () => {
  assert.equal(GHOST_SCHEMA_VERSION, 1);
  for (const captured_commit of [null, 'a1'.repeat(20)]) {
    const input = spec({ captured_commit });
    assert.deepEqual(validateGhostSpec({ ...input, extra: 'x' }, 'off-by-one'), input);
    const out = serializeGhostSpec({ ...input, extra: 'x' });
    assert.deepEqual(out.spec, input);
    assert.equal(out.jsonText, `${JSON.stringify(input, null, 2)}\n`);
    assert.equal(out.bytes, Buffer.byteLength(out.jsonText));
    assert.deepEqual(serializeGhostSpec(JSON.parse(out.jsonText)), out);
  }
});

test('schema: rejects non-plain / prototype-inherited objects and reads each field once', () => {
  class Box {
    constructor(fields) {
      Object.assign(this, fields);
    }
  }
  assert.throws(() => validateGhostSpec(new Box(spec())), /must be a JSON object/);
  assert.throws(() => validateGhostSpec(new Date()), /must be a JSON object/);
  assert.throws(() => validateGhostSpec(Object.create(spec())), /must be a JSON object/);
  // Null-prototype plain objects with own properties remain valid.
  const nullProto = Object.assign(Object.create(null), spec());
  assert.deepEqual(validateGhostSpec(nullProto, 'off-by-one'), spec());
  // Inherited-only properties on a plain object must not pass validation.
  const missingOwn = spec();
  delete missingOwn.id;
  assert.throws(() => validateGhostSpec(missingOwn), /id/);
  // Mutating getters on id and captured_at must be read once so serialized output matches what was validated.
  let idReads = 0;
  let tsReads = 0;
  const tricky = { ...spec() };
  Object.defineProperty(tricky, 'id', {
    enumerable: true,
    get() {
      idReads += 1;
      return idReads === 1 ? 'pager' : '../x';
    },
  });
  Object.defineProperty(tricky, 'captured_at', {
    enumerable: true,
    get() {
      tsReads += 1;
      return tsReads === 1 ? '2026-12-25T10:00:00Z' : '12/25/2026';
    },
  });
  const out = serializeGhostSpec(tricky);
  assert.equal(idReads, 1);
  assert.equal(tsReads, 1);
  assert.equal(out.spec.id, 'pager');
  assert.equal(out.spec.captured_at, '2026-12-25T10:00:00Z');
  assert.equal(JSON.parse(out.jsonText).id, 'pager');
  assert.equal(JSON.parse(out.jsonText).captured_at, '2026-12-25T10:00:00Z');
});

test('schema: captured_at is strict ISO-8601 with a real calendar date', () => {
  for (const ok of ['2026-12-25T10:00:00Z', '2026-12-25T10:00:00.123456789Z', '2024-02-29T23:59:59+05:30', '2026-01-01T00:00:00-23:59']) {
    assert.equal(isStrictIsoTimestamp(ok), true, ok);
  }
  for (const bad of ['12/25/2026', '2026-12-25', '2026-02-31T00:00:00Z', '2026-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-00-10T00:00:00Z',
    '2026-12-25T24:00:00Z', '2026-12-25T10:60:00Z', '2026-12-25T10:00:60Z', '2026-12-25T10:00:00', '2026-12-25T10:00:00+24:00',
    '2026-12-25T10:00:00+01:60', '2026-12-25T10:00:00.1234567890Z', '2026-12-25T10:00:00Z\n', 0, null]) {
    assert.equal(isStrictIsoTimestamp(bad), false, String(bad));
    assert.throws(() => validateGhostSpec(spec({ captured_at: bad })), /captured_at/);
  }
});

test('serializer: canonical UTF-8 size is capped in bytes, not characters', () => {
  const big = 32 * 1024;
  assert.throws(() => serializeGhostSpec(spec({ fixed_snippet: 'a'.repeat(big), bug_snippet: 'b'.repeat(big) })), /max 65536/);
  assert.throws(() => serializeGhostSpec(spec({ fixed_snippet: '€'.repeat(12000), bug_snippet: '€'.repeat(12001) })), /max 65536/);
  const base = serializeGhostSpec(spec({ fixed_snippet: 'a'.repeat(big), bug_snippet: 'b' })).bytes;
  const fill = GHOST_MAX_SPEC_BYTES - base + 1;
  assert.equal(serializeGhostSpec(spec({ fixed_snippet: 'a'.repeat(big), bug_snippet: 'b'.repeat(fill) })).bytes, GHOST_MAX_SPEC_BYTES);
  assert.throws(() => serializeGhostSpec(spec({ fixed_snippet: 'a'.repeat(big), bug_snippet: 'b'.repeat(fill + 1) })), /max 65536/);
});

test('schema: unsafe ids, paths, and field values are rejected', () => {
  for (const id of ['../x', '-bad', '.hidden', 'UPPER', 'credentials', 'cookies', 'id_rsa', '', 'a/b', 'a\n', 'a'.repeat(65), null, 7]) {
    assert.equal(isSafeGhostId(id), false, String(id));
    assert.throws(() => validateGhostSpec(spec({ id })), /invalid ghost spec: id/);
  }
  assert.equal(isSafeGhostId('a'.repeat(64)), true);
  assert.throws(() => validateGhostSpec(spec(), 'other'), /does not match its filename/);

  assert.equal(normalizeRepoRelPath('lib/a b.mjs'), 'lib/a b.mjs');
  for (const p of ['', '.env', 'x/.env.local', '.git/config', 'sub/.GIT/config', '.handoff/x', '.Handoff/x', '../x', 'a/../b', './a', 'a//b', 'a/',
    'a\\b', '-rf', '/etc/passwd', 'C:/x', 'a\0b', 'certs/server.pem', '.ssh/config', '.docker/config.json', null, 3]) {
    assert.throws(() => normalizeRepoRelPath(p), Error, String(p));
    assert.throws(() => validateGhostSpec(spec({ file: p })), /invalid ghost spec: file/);
    assert.throws(() => validateGhostSpec(spec({ test_file: p })), /invalid ghost spec: test_file/);
  }

  const bad = [
    ['schema_version', [0, 2, '1', undefined]],
    ['title', ['', '  ', ' x', 'a\nb', 'a\x7f', 'x'.repeat(201), null]],
    ['symbol', ['', ' ', 'a\tb', 'x'.repeat(129), undefined]],
    ['fixed_snippet', ['', 'x'.repeat(32 * 1024 + 1), null]],
    ['bug_snippet', ['', 'x'.repeat(32 * 1024 + 1), spec().fixed_snippet]],
    ['test_pattern', ['', 'a\0', 'a\nb', 'x'.repeat(513), null]],
    ['runner', ['jest', 'node', undefined]],
    ['captured_commit', [undefined, '', 'abc', 'A1'.repeat(20), 'a'.repeat(41)]],
  ];
  for (const [field, values] of bad) {
    for (const v of values) assert.throws(() => validateGhostSpec(spec({ [field]: v })), new RegExp(`invalid ghost spec: ${field}`), `${field}=${v}`);
  }
  for (const v of [null, [], 'x', 1, undefined]) assert.throws(() => validateGhostSpec(v), /must be a JSON object/);
});

test('schema: NUL bytes in either snippet are rejected', () => {
  for (const field of ['fixed_snippet', 'bug_snippet']) {
    for (const v of ['\0', 'a\0b', 'tail\0']) {
      assert.throws(() => validateGhostSpec(spec({ [field]: v })), { message: `invalid ghost spec: ${field} must not contain NUL bytes` });
    }
  }
});

// ---- 1b. Pure patch applicator -------------------------------------------------------------------------------------
const drifted = (matchCount, reason) => ({ status: 'DRIFTED', patchedText: null, offset: null, line: null, matchCount, reason });

test('patch: a unique literal match is spliced exactly, without mutating the spec', () => {
  const { fixed_snippet: fixed, bug_snippet: bug } = spec();
  const cases = [
    ['mid-file', 'function nextPage(page) {\n  ', fixed, bug, '\n}\n', 2],
    ['whole file', '', fixed, bug, '', 1],
    ['start of file', '', fixed, bug, '\nrest\n', 1],
    ['end of file', 'a\nb\n', fixed, bug, '', 3],
    ['multi-line', 'a\n\n', 'if (x) {\n  y();\n}', 'y();', '\nz\n', 3],
    ['CRLF', 'a\r\nb\r\n', 'c;\r\nd;', 'c;\r\ne;\r\nf;', '\r\ng\r\n', 3],
    ['regex metacharacters', 'x\n', 'a.*(b)[0]?', 'a+', '\n', 2],
    ['non-ASCII', '€😀\n', 'é', 'è', '\n', 2],
  ];
  for (const [label, before, fixed_snippet, bug_snippet, rest, line] of cases) {
    const input = Object.freeze(spec({ fixed_snippet, bug_snippet, symbol: 'notInTheFile' }));
    assert.deepEqual(applyGhostPatch(before + fixed_snippet + rest, input), {
      status: 'APPLIED', patchedText: before + bug_snippet + rest, offset: before.length, line, matchCount: 1, reason: null,
    }, label);
  }
});

test('patch: replacement patterns in bug_snippet are inserted literally', () => {
  for (const bug_snippet of ['$&', "$'", '$`', '$$', '$1', "x$&y$'z$`w$$v$1u"]) {
    assert.deepEqual(applyGhostPatch('top\npre FIX post', spec({ fixed_snippet: 'FIX', bug_snippet })), {
      status: 'APPLIED', patchedText: `top\npre ${bug_snippet} post`, offset: 8, line: 2, matchCount: 1, reason: null,
    }, bug_snippet);
  }
});

test('patch: an absent fixed_snippet is DRIFTED, including whitespace and line-ending differences', () => {
  const missing = drifted(0, 'fixed_snippet not found in target file');
  for (const text of ['', 'something else\n', 'return page  + 1;', spec().bug_snippet]) assert.deepEqual(applyGhostPatch(text, spec()), missing);
  assert.deepEqual(applyGhostPatch('a\r\nb', spec({ fixed_snippet: 'a\nb' })), missing);
});

test('patch: separate and overlapping duplicates are DRIFTED, never patched at the first match', () => {
  const at = (text, fixed_snippet) => applyGhostPatch(text, spec({ fixed_snippet }));
  const ambiguous = (n) => drifted(n, `fixed_snippet matched ${n} locations (ambiguous)`);
  assert.deepEqual(at('foo();\nbar();\nfoo();\n', 'foo();'), ambiguous(2));
  assert.deepEqual(at('x x x', 'x'), ambiguous(3));
  assert.deepEqual(at('aaa', 'aa'), ambiguous(2));
  assert.deepEqual(at('ababa', 'aba'), ambiguous(2));
  // Counting is capped so highly repetitive files stay cheap.
  assert.deepEqual(at('a'.repeat(99), 'a'), ambiguous(99));
  assert.deepEqual(at('a'.repeat(5000), 'a'), ambiguous(100));
});

test('patch: invalid fileText or spec throws', () => {
  for (const text of [undefined, null, 5, {}, Buffer.from(spec().fixed_snippet), 'a\0b', `${spec().fixed_snippet}\0`]) {
    assert.throws(() => applyGhostPatch(text, spec()), { message: 'fileText must be a string without NUL bytes' });
  }
  const text = spec().fixed_snippet;
  assert.throws(() => applyGhostPatch(text, null), /must be a JSON object/);
  assert.throws(() => applyGhostPatch(text, { fixed_snippet: text, bug_snippet: 'x' }), /invalid ghost spec: schema_version/);
  assert.throws(() => applyGhostPatch(text, spec({ bug_snippet: text })), /must differ from fixed_snippet/);
  assert.throws(() => applyGhostPatch(text, spec({ bug_snippet: 'a\0' })), /bug_snippet must not contain NUL bytes/);
});

// ---- 2. Root resolver ----------------------------------------------------------------------------------------------
test('resolver: credential directories are refused in any case BEFORE git is ever invoked', () => {
  const base = mkBase();
  const bin = path.join(base, 'bin');
  const sentinel = path.join(base, 'git-called');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho called >> '${sentinel}'\nexit 1\n`, { mode: 0o755 });
  const env = { ...cleanEnv(base), PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const names = ['.ssh', '.aws', '.gnupg', '.docker', '.kube'];
  for (const name of [...names, ...names.map((n) => n.toUpperCase())]) {
    const holder = fs.mkdtempSync(path.join(base, 'h-')); // own parent: .ssh and .SSH collide on case-insensitive disks
    const nested = path.join(holder, name, 'nested');
    fs.mkdirSync(nested, { recursive: true });
    for (const dir of [path.dirname(nested), nested]) assert.throws(() => resolveGhostRepoRoot(dir, env), /refusing a credential directory/, dir);
    // A symlinked ANCESTOR hides the segment from the typed path; the real path still exposes it.
    fs.symlinkSync(path.dirname(nested), path.join(holder, 'innocent'));
    assert.throws(() => resolveGhostRepoRoot(path.join(holder, 'innocent', 'nested'), env), /refusing a credential directory/);
  }
  assert.throws(() => resolveGhostRepoRoot(os.homedir(), env), /home directory|symlink/);
  assert.throws(() => resolveGhostRepoRoot('/', env), /filesystem root/);
  assert.equal(fs.existsSync(sentinel), false, 'git must not run for refused targets');
  // Positive control: the fake git IS what an accepted path would reach.
  const plain = path.join(base, 'plain');
  fs.mkdirSync(plain);
  assert.throws(() => resolveGhostRepoRoot(plain, env), /not a Git work tree/);
  assert.equal(fs.existsSync(sentinel), true);
});

test('resolver: refuses non-Git dirs, symlinks, files, subdirectories, and bad arguments; returns the pinned identity', () => {
  const s = makeRepo();
  const st = fs.lstatSync(s.repo);
  assert.deepEqual(resolveGhostRepoRoot(s.repo, s.env), { root: s.repo, realRoot: s.repo, rootId: { dev: st.dev, ino: st.ino } });

  const plain = path.join(s.base, 'plain');
  const link = path.join(s.base, 'link');
  const sub = path.join(s.repo, 'sub');
  fs.mkdirSync(plain);
  fs.mkdirSync(sub);
  fs.symlinkSync(s.repo, link);
  fs.writeFileSync(path.join(s.base, 'file'), '');
  assert.throws(() => resolveGhostRepoRoot(plain, s.env), /not a Git work tree/);
  assert.throws(() => resolveGhostRepoRoot(link, s.env), /symlink/);
  assert.throws(() => resolveGhostRepoRoot(sub, s.env), /not a subdirectory/);
  assert.throws(() => resolveGhostRepoRoot(path.join(s.base, 'file'), s.env), /not a directory/);
  assert.throws(() => resolveGhostRepoRoot(path.join(s.base, 'missing'), s.env), /does not exist/);
  for (const bad of ['', '  ', 'a\0b', null, 5]) assert.throws(() => resolveGhostRepoRoot(bad, s.env), /target/);
});

test('resolver: poisoned GIT_* env neither redirects the root nor writes trace files', () => {
  const s = makeRepo();
  const other = gitInit(path.join(s.base, 'other'), s.base);
  const traces = path.join(s.base, 'traces');
  fs.mkdirSync(traces);
  const poisoned = {
    ...s.env,
    GIT_DIR: path.join(other, '.git'),
    GIT_WORK_TREE: other,
    GIT_INDEX_FILE: path.join(traces, 'index'),
    GIT_TRACE: path.join(traces, 'trace'),
    GIT_TRACE_SETUP: path.join(traces, 'setup'),
    GIT_TRACE2: path.join(traces, 'trace2'),
    GIT_TRACE2_EVENT: path.join(traces, 'event'),
    GIT_TRACE2_PERF: path.join(traces, 'perf'),
  };
  // Positive control: unsanitized, this env really does redirect git and write traces.
  const raw = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: s.repo, encoding: 'utf8', env: poisoned });
  assert.equal(raw.stdout.trim(), other);
  assert.ok(fs.readdirSync(traces).length > 0);
  for (const f of fs.readdirSync(traces)) fs.rmSync(path.join(traces, f));

  assert.equal(resolveGhostRepoRoot(s.repo, poisoned).realRoot, s.repo);
  s.write('off-by-one.json', spec());
  const r = spawnSync(NODE, [CLI, 'ghost', 'list', s.repo, '--json'], { encoding: 'utf8', env: poisoned });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).target, s.repo);
  assert.deepEqual(fs.readdirSync(traces), []);
});

test('loader: a missing, mismatched, or swapped root identity fails closed', () => {
  const s = makeRepo();
  const { realRoot, rootId } = resolveGhostRepoRoot(s.repo, s.env);
  for (const bad of [undefined, null, {}, { dev: rootId.dev }, { dev: '1', ino: '2' }]) assert.throws(() => loadAllGhostSpecs(realRoot, bad), /rootId/);
  assert.throws(() => loadAllGhostSpecs(realRoot, { ...rootId, ino: rootId.ino + 1 }), /root changed/);
  assert.deepEqual(loadAllGhostSpecs(realRoot, rootId), []);
  assert.doesNotThrow(() => assertPinnedRoot(realRoot, rootId));
  assert.throws(() => assertPinnedRoot(realRoot, { ...rootId, ino: rootId.ino + 1 }), /root changed/);

  fs.renameSync(s.repo, path.join(s.base, 'moved'));
  gitInit(s.repo, s.base);
  assert.throws(() => loadAllGhostSpecs(realRoot, rootId), /root changed/);
  fs.rmSync(s.repo, { recursive: true });
  fs.symlinkSync(path.join(s.base, 'moved'), s.repo);
  assert.throws(() => loadAllGhostSpecs(realRoot, rootId), /root changed/);
});

// ---- 3. Loader + `ghost list` --------------------------------------------------------------------------------------
test('ghost list: empty repos exit 0 (human and --json)', () => {
  const s = makeRepo();
  const check = () => {
    const human = s.cli('list');
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout, /No ghosts captured yet/);
    const json = s.cli('list', s.repo, '--json');
    assert.equal(json.status, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), { target: s.repo, ghosts: [] });
  };
  check();
  fs.mkdirSync(path.join(s.repo, '.handoff'));
  check();
  fs.mkdirSync(s.ghosts);
  check();
});

test('ghost list: lists specs in code-unit order with zero writes; ignores dotfiles and non-.json entries', () => {
  const s = makeRepo();
  const ids = ['b', 'a_b', 'a-b', 'a.b', 'a10', 'a2'];
  for (const id of ids) s.write(`${id}.json`, spec({ id, title: `Title ${id}` }));
  s.write('.draft.json', 'not json');
  s.write('notes.txt', 'not json');
  s.write('x.JSON', 'not json');
  // Order of the filenames (with .json), by code unit.
  const expected = ids.map((id) => `${id}.json`).sort().map((n) => n.slice(0, -5));
  const before = snapshot(s.repo);

  const json = s.cli('list', '--json');
  assert.equal(json.status, 0, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.deepEqual(out.ghosts.map((g) => g.id), expected);
  assert.deepEqual(out.ghosts.find((g) => g.id === 'b'), spec({ id: 'b', title: 'Title b' }));

  const human = s.cli('list', s.repo);
  assert.equal(human.status, 0, human.stderr);
  const lines = human.stdout.split('\n');
  assert.match(lines[0], /^ID\s+FILE\s+SYMBOL\s+TITLE$/);
  assert.deepEqual(lines.slice(1, 1 + ids.length).map((l) => l.split(/\s+/)[0]), expected);
  assert.match(lines[1], /lib\/pager\.mjs\s+nextPage\s+Title /);
  assert.deepEqual(snapshot(s.repo), before);
});

test('ghost list: terminal escapes in spec text never reach the human table', () => {
  const s = makeRepo();
  s.write('off-by-one.json', spec({ file: 'lib/\u001b[2Jx.mjs', title: 'a\u009b31m\u202eb' }));
  const r = s.cli('list');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /[\u001b\u009b\u202e]/);
});

test('loader: any unsafe or invalid spec file fails the whole load', () => {
  const cases = [
    ['cookies', (s) => s.write('cookies.json', spec()), /protected filename/],
    ['credentials', (s) => s.write('credentials.json', spec()), /protected filename/],
    ['credentials, uppercase', (s) => s.write('Credentials.json', spec()), /protected filename/],
    ['symlink', (s) => {
      fs.writeFileSync(path.join(s.base, 'out.json'), JSON.stringify(spec()));
      fs.symlinkSync(path.join(s.base, 'out.json'), path.join(s.ghosts, 'off-by-one.json'));
    }, /symlinked file/],
    ['hard link', (s) => {
      fs.writeFileSync(path.join(s.base, 'out.json'), JSON.stringify(spec()));
      fs.linkSync(path.join(s.base, 'out.json'), path.join(s.ghosts, 'off-by-one.json'));
    }, /hard-linked/],
    ['directory', (s) => fs.mkdirSync(path.join(s.ghosts, 'off-by-one.json')), /non-regular/],
    ['oversized', (s) => s.write('off-by-one.json', JSON.stringify(spec()) + ' '.repeat(GHOST_MAX_SPEC_BYTES)), /exceeds 65536 bytes/],
    ['malformed', (s) => s.write('off-by-one.json', '{"id":'), /not valid JSON/],
    ['non-object', (s) => s.write('off-by-one.json', '[]'), /must be a JSON object/],
    ['id mismatch', (s) => s.write('other.json', spec()), /does not match its filename/],
  ];
  for (const [label, arrange, expected] of cases) {
    const s = makeRepo();
    s.write('good.json', spec({ id: 'good' }));
    arrange(s);
    assert.throws(() => s.load(), expected, label);
    const r = s.cli('list', '--json');
    assert.equal(r.status, 1, label);
    assert.equal(r.stdout, '', label);
    assert.match(r.stderr, expected, label);
  }
});

test('loader: symlinked or non-directory .handoff and .handoff/ghosts fail closed', () => {
  for (const rel of ['.handoff', '.handoff/ghosts']) {
    for (const kind of ['symlink', 'dangling symlink', 'file']) {
      const s = makeRepo();
      const { realRoot, rootId } = resolveGhostRepoRoot(s.repo, s.env);
      const p = path.join(s.repo, rel);
      const outside = path.join(s.base, 'outside');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      if (kind === 'symlink') fs.mkdirSync(path.join(outside, 'ghosts'), { recursive: true });
      if (kind === 'file') fs.writeFileSync(p, '');
      else fs.symlinkSync(outside, p);
      assert.throws(() => loadAllGhostSpecs(realRoot, rootId), /symlinked directory|not a directory/, `${rel} ${kind}`);
      assert.equal(s.cli('list').status, 1, `${rel} ${kind}`);
    }
  }
});

// ---- 4. CLI --------------------------------------------------------------------------------------------------------
test('CLI: help, unimplemented and unknown subcommands, and bad arguments', () => {
  const s = makeRepo();
  const help = spawnSync(NODE, [CLI, '--help'], { encoding: 'utf8', env: s.env });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /project000 ghost <list\|capture\|haunt> \[target-dir\] \[options\]/);
  const sub = s.cli('--help');
  assert.equal(sub.status, 0);
  assert.match(sub.stdout, /Usage:/);

  const expectFail = (r, re) => {
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, re);
  };
  expectFail(s.cli('capture'), /not yet implemented/);
  for (const flag of ['--changed', '--sandbox', '--timeout']) expectFail(s.cli('haunt', flag, '--help'), new RegExp(flag));
  for (const flag of ['--id', '--file', '--symbol', '--fixed', '--bug', '--test-file', '--test-pattern', '--changed']) {
    expectFail(s.cli('capture', flag, '--help'), /not yet implemented/); // a flag's value is never a help request
  }
  expectFail(s.cli(), /missing ghost subcommand.*usage: project000 ghost/);
  expectFail(s.cli('boo'), /unknown ghost subcommand: boo.*usage: project000 ghost/);
  expectFail(s.cli('list', '--nope'), /--nope/);
  expectFail(s.cli('list', '.', 'extra'), /at most one/);
  assert.deepEqual(fs.readdirSync(s.repo), ['.git']);
});

// ---- 5. Capture preparation ----------------------------------------------------------------------------------------
const TARGET = spec().file;
const TEST_FILE = spec().test_file;
const SOURCE = `// café\nexport function nextPage(page) {\n  ${spec().fixed_snippet}\n}\n`;

// A repo with an untracked target + test file (no commit yet). HOME is the fixture, so no user-level gitignore applies.
function makeCaptureRepo() {
  const s = makeRepo();
  const env = { ...s.env, HOME: s.base, XDG_CONFIG_HOME: s.base };
  const abs = (rel) => path.join(s.repo, ...rel.split('/'));
  const put = (rel, content) => {
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), content);
  };
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { cwd: s.repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const commit = () => {
    git('add', '-A');
    git('commit', '-q', '-m', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const prepare = (over = {}, opts = {}) => {
    const input = spec(over);
    if (!Object.hasOwn(over, 'captured_commit')) delete input.captured_commit;
    return prepareGhostCapture(s.repo, input, { env, ...opts });
  };
  put(TARGET, SOURCE);
  put(TEST_FILE, '// pager test\n');
  return { ...s, env, abs, put, commit, prepare };
}

// Asserts the refusal and returns every path inside the repo that was opened along the way.
function openedDuringRefusal(s, fn, expected) {
  const opens = mock.method(fs, 'openSync');
  let opened;
  try {
    assert.throws(fn, expected);
    opened = opens.mock.calls.map((c) => String(c.arguments[0]));
  } finally {
    mock.restoreAll();
  }
  return opened.filter((p) => p.startsWith(s.repo + path.sep));
}

const assertNothingOpened = (s, fn, expected) => assert.deepEqual(openedDuringRefusal(s, fn, expected), []);
// The other file may legitimately have been read first; `rel` itself must never be.
const assertNotOpened = (s, rel, expected) => assert.equal(openedDuringRefusal(s, () => s.prepare(), expected).includes(s.abs(rel)), false);

test('modules: lib/ghost.mjs and lib/ghost-replay.mjs load in either order', () => {
  const url = (name) => JSON.stringify(pathToFileURL(path.join(path.dirname(CLI), '..', 'lib', name)).href);
  for (const order of [['ghost.mjs', 'ghost-replay.mjs'], ['ghost-replay.mjs', 'ghost.mjs']]) {
    const code = `${order.map((n) => `await import(${url(n)});`).join('\n')}\nconsole.log('loaded');`;
    const r = spawnSync(NODE, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${order[0]} first: ${r.stderr}`);
    assert.equal(r.stdout, 'loaded\n');
  }
});

test('capture: a committed repo yields the canonical spec at HEAD with zero writes', () => {
  const s = makeCaptureRepo();
  const sha = s.commit();
  const before = snapshot(s.repo);
  const out = s.prepare({ schema_version: undefined, runner: undefined, extra: 'dropped' });
  assert.deepEqual(snapshot(s.repo), before);
  assert.equal(fs.existsSync(path.join(s.repo, '.handoff')), false);

  assert.match(sha, /^[0-9a-f]{40}$/);
  const expected = spec({ captured_commit: sha });
  const jsonText = `${JSON.stringify(expected, null, 2)}\n`;
  const st = fs.lstatSync(s.repo);
  assert.deepEqual(out, {
    realRoot: s.repo,
    rootId: { dev: st.dev, ino: st.ino },
    spec: expected,
    jsonText,
    bytes: Buffer.byteLength(jsonText),
    patch: applyGhostPatch(SOURCE, expected),
  });
  assert.equal(out.patch.status, 'APPLIED');
  assert.equal(s.prepare({ captured_commit: null }).spec.captured_commit, null, 'an explicit null is kept');

  const early = Date.now();
  const stamped = Date.parse(s.prepare({ captured_at: undefined }).spec.captured_at);
  assert.ok(stamped >= early && stamped <= Date.now());
});

test('capture: unborn repos, literal glob characters, and a BOM are supported', () => {
  const s = makeCaptureRepo();
  assert.equal(s.prepare().spec.captured_commit, null);
  s.put('src/[id]/ok.mjs', SOURCE);
  assert.equal(s.prepare({ file: 'src/[id]/ok.mjs' }).spec.file, 'src/[id]/ok.mjs');
  s.put(TARGET, `\uFEFF${SOURCE}`);
  assert.equal(s.prepare().patch.offset, SOURCE.indexOf(spec().fixed_snippet));
});

test('capture: invalid options and specs are refused', () => {
  const s = makeCaptureRepo();
  for (const maxFileBytes of [0, -1, 1.5, NaN, '10', null, 16 * 1024 * 1024 + 1]) {
    assert.throws(() => s.prepare({}, { maxFileBytes }), /maxFileBytes must be an integer/);
  }
  for (const timeoutMs of [0, -1, 1.5, '10', null]) assert.throws(() => s.prepare({}, { timeoutMs }), /timeoutMs must be a positive integer/);
  for (const bad of [undefined, null, {}, [], 'x']) assert.throws(() => prepareGhostCapture(s.repo, bad, { env: s.env }), /invalid ghost spec: id/);
  assert.throws(() => s.prepare({ captured_commit: 'abc' }), /invalid ghost spec: captured_commit/);
  assertNothingOpened(s, () => s.prepare({ test_pattern: '/foo/xyz' }), /Invalid flags/);
  assertNothingOpened(s, () => s.prepare({ bug_snippet: '\uD800' }), /unpaired UTF-16 surrogates/);
  assertNothingOpened(s, () => s.prepare({ fixed_snippet: '\uDC00' }), /unpaired UTF-16 surrogates/);
});

test('capture: protected, missing, and ignored files are refused before either file is opened', () => {
  const s = makeCaptureRepo();
  s.put('.gitignore', 'ignored-*\n');
  s.put('ignored-small.mjs', SOURCE);
  s.put('ignored-big.mjs', SOURCE + ' '.repeat(1024 * 1024));
  const excluded = ['.env.example', 'credentials-prod.json', '.key'];
  for (const rel of excluded) s.put(rel, SOURCE);
  for (const field of ['file', 'test_file']) {
    for (const rel of excluded) assertNothingOpened(s, () => s.prepare({ [field]: rel }), /protected/);
    for (const rel of ['lib/none.mjs', 'lib', 'ignored-small.mjs', 'ignored-big.mjs']) {
      assertNothingOpened(s, () => s.prepare({ [field]: rel }), new RegExp(`missing or ignored by Git: ${rel}$`));
    }
  }
  // Still in the index, but gone from disk.
  fs.rmSync(s.abs('.env.example'));
  s.commit();
  fs.rmSync(s.abs(TEST_FILE));
  assert.throws(() => s.prepare(), /file does not exist: tests\/pager\.test\.mjs/);
});

test('capture: a target that replay could not patch is refused', () => {
  const s = makeCaptureRepo();
  const cases = [
    ['rewritten\n', /^cannot capture ghost "off-by-one": fixed_snippet not found in target file$/],
    [SOURCE + SOURCE, /^cannot capture ghost "off-by-one": fixed_snippet matched 2 locations \(ambiguous\)$/],
    [`${SOURCE}\0`, /NUL bytes \(binary\)/],
    [Buffer.concat([Buffer.from(SOURCE), Buffer.from([0xff, 0xfe])]), /not valid UTF-8/],
  ];
  for (const [content, message] of cases) {
    s.put(TARGET, content);
    assert.throws(() => s.prepare(), { message });
  }
});

test('capture: the size cap applies to both files at the exact boundary', () => {
  const cap = 1024 * 1024;
  for (const rel of [TARGET, TEST_FILE]) {
    const s = makeCaptureRepo();
    const pad = cap - Buffer.byteLength(SOURCE);
    s.put(rel, SOURCE + ' '.repeat(pad));
    assert.equal(s.prepare().patch.status, 'APPLIED');
    s.put(rel, SOURCE + ' '.repeat(pad + 1));
    assertNotOpened(s, rel, /file exceeds 1048576 bytes/);
    assert.equal(s.prepare({}, { maxFileBytes: cap + 1 }).patch.status, 'APPLIED');
  }
});

test('capture: linked files and unsafe parent directories are refused', () => {
  for (const [rel, dir] of [[TARGET, 'lib'], [TEST_FILE, 'tests']]) {
    const nested = makeCaptureRepo();
    nested.commit(); // tracked first, so Git still lists the file and the ancestor check is what refuses it
    fs.mkdirSync(nested.abs(`${dir}/.git`));
    assertNotOpened(nested, rel, /its own Git repository/);

    if (process.platform !== 'win32') {
      const hard = makeCaptureRepo();
      fs.linkSync(hard.abs(rel), path.join(hard.base, 'alias'));
      assertNotOpened(hard, rel, /hard-linked file/);

      const soft = makeCaptureRepo();
      fs.renameSync(soft.abs(rel), path.join(soft.base, 'real'));
      fs.symlinkSync(path.join(soft.base, 'real'), soft.abs(rel));
      assertNotOpened(soft, rel, /symlinked file/);

      const linkedDir = makeCaptureRepo();
      linkedDir.commit();
      fs.renameSync(linkedDir.abs(dir), path.join(linkedDir.base, 'moved'));
      fs.symlinkSync(path.join(linkedDir.base, 'moved'), linkedDir.abs(dir));
      assertNotOpened(linkedDir, rel, /parent directory is missing, symlinked/);
    }
  }
});

test('capture: Git gets literal pathspecs, and a malformed or failing listing is refused', () => {
  if (process.platform !== 'win32') {
    const s = makeCaptureRepo();
    const bin = path.join(s.base, 'fake-bin');
    const argLog = path.join(s.base, 'ls-args');
    fs.mkdirSync(bin);
    // Only the listing is faked; root resolution must still succeed to reach it.
    const run = (script, over = {}) => {
      fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in\n*' ls-files '*) printf '%s\\n' "$@" > '${argLog}'; ${script} ;;\n*' --show-toplevel '*) echo '${s.repo}' ;;\n*) exit 1 ;;\nesac\n`, { mode: 0o755 });
      return s.prepare(over, { env: { ...s.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
    };
    assertNothingOpened(s, () => run(`printf '${TARGET}\\000${TEST_FILE}'`), /not NUL-terminated/);
    assertNothingOpened(s, () => run("printf 'bad\\377name\\000'"), /not valid UTF-8/);
    assertNothingOpened(s, () => run('echo boom >&2; exit 3'), /git ls-files failed: boom/);
    assertNothingOpened(s, () => run('exit 0', { file: 'src/[id]/*.mjs' }), /missing or ignored by Git/);
    const args = fs.readFileSync(argLog, 'utf8').trimEnd().split('\n');
    assert.deepEqual(args.slice(args.indexOf('--')), ['--', ':(literal)src/[id]/*.mjs', `:(literal)${TEST_FILE}`]);
    // Positive control: the same stub with a well-formed listing succeeds.
    assert.equal(run(`printf '${TARGET}\\000${TEST_FILE}\\000'`).patch.status, 'APPLIED');
  }
});
