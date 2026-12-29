// Deterministic Studio telemetry reader tests: plain (non-git) temp dirs in os.tmpdir(), zero network, zero LLM calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIVE_PR_URL_RE } from '../lib/runner.mjs';
import {
  BLUEPRINT_SPINE_NODES, GHOST_REPLAY_DISCLAIMER, GITHUB_PR_URL_RE, MAX_ATTEMPTS_BYTES, MAX_PLAN_REVIEWS_BYTES, MAX_RUNS_BYTES,
  ROUND_HISTORY_MISSING_NOTE, parseDigestPrMeta, readAttemptsSafe, readGhostsSafe, readPlanReviewsSafe, readRunsSafe,
} from '../lib/studio-telemetry-readers.mjs';

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function mkRoot({ handoff = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-telemetry-test-')));
  tmpDirs.push(base);
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  if (handoff) fs.mkdirSync(path.join(root, '.handoff'));
  return { base, root };
}

const idOf = (p) => {
  const st = fs.lstatSync(p);
  return { dev: st.dev, ino: st.ino };
};

const MISSING = { status: 'missing', entries: [], malformed: 0, error: null };

function assertJsonlError(res, re) {
  assert.equal(res.status, 'error');
  assert.deepEqual(res.entries, []);
  assert.equal(res.malformed, 0);
  assert.match(res.error, re);
}

function assertGhostError(res, re) {
  assert.equal(res.status, 'error');
  assert.equal(res.count, 0);
  assert.deepEqual(res.specs, []);
  assert.match(res.error, re);
}

// Runs fn once, right after the first call to fs[method] that satisfies `when`.
function afterFirst(t, method, when, fn) {
  const orig = fs[method];
  let fired = false;
  t.mock.method(fs, method, (...args) => {
    const out = orig.apply(fs, args);
    if (!fired && when(...args)) {
      fired = true;
      fn();
    }
    return out;
  });
  return () => fired;
}

function swapDir(dir) {
  fs.renameSync(dir, `${dir}-old`);
  fs.mkdirSync(dir);
}

test('constants: caps, notes, PR rule, and the 10 frozen spine nodes match the blueprint', () => {
  assert.equal(MAX_RUNS_BYTES, 16 * 1024 * 1024);
  assert.equal(MAX_ATTEMPTS_BYTES, 16 * 1024 * 1024);
  assert.equal(MAX_PLAN_REVIEWS_BYTES, 2 * 1024 * 1024);
  assert.equal(ROUND_HISTORY_MISSING_NOTE, 'Round-level history not recorded');
  assert.equal(GHOST_REPLAY_DISCLAIMER, 'a selected test failed during replay');
  assert.equal(GITHUB_PR_URL_RE, LIVE_PR_URL_RE);
  assert.ok(Object.isFrozen(BLUEPRINT_SPINE_NODES) && BLUEPRINT_SPINE_NODES.every((n) => Object.isFrozen(n)));
  assert.deepEqual(BLUEPRINT_SPINE_NODES.map((n) => n.key), [
    'architect_context', 'plan_audit', 'preflight', 'builder', 'local_fence', 'diff_audit', 'logbooks', 'commit_pr', 'boss_merge', 'compounding_memory',
  ]);
  const blueprint = fs.readFileSync(new URL('../docs/BLUEPRINT.md', import.meta.url), 'utf8');
  const stations = [...blueprint.matchAll(/^\| \*\*(\d{2})\*\* \| \*\*(.+?)\*\* \|/gm)].map((m) => ({ id: m[1], title: m[2] }));
  assert.deepEqual(BLUEPRINT_SPINE_NODES.map(({ id, title }) => ({ id, title })), stations);
});

for (const [name, read, relFile, cap, newestFirst = false] of [
  ['readRunsSafe', readRunsSafe, 'runs.jsonl', MAX_RUNS_BYTES, true],
  ['readAttemptsSafe', readAttemptsSafe, 'attempts.jsonl', MAX_ATTEMPTS_BYTES],
  ['readPlanReviewsSafe', readPlanReviewsSafe, 'plan-reviews.jsonl', MAX_PLAN_REVIEWS_BYTES],
]) {
  const fileIn = (root) => path.join(root, '.handoff', relFile);

  test(`${name}: missing .handoff or file is "missing", an empty file is "ok"`, () => {
    assert.deepEqual(read(mkRoot({ handoff: false }).root), MISSING);
    const { root } = mkRoot();
    assert.deepEqual(read(root), MISSING);
    fs.writeFileSync(fileIn(root), '');
    assert.deepEqual(read(root), { status: 'ok', entries: [], malformed: 0, error: null });
  });

  test(`${name}: parses plain objects and counts malformed lines`, () => {
    const { root } = mkRoot();
    fs.writeFileSync(fileIn(root), '{"a":1}\n\n  \nnot json\n[1]\nnull\n"text"\n7\n{"b":"é🎯"}\r\n{"torn":');
    const entries = newestFirst ? [{ b: 'é🎯' }, { a: 1 }] : [{ a: 1 }, { b: 'é🎯' }];
    const expected = { status: 'ok', entries, malformed: 6, error: null };
    assert.deepEqual(read(root), expected);
    assert.deepEqual(read(root, { expectedRootId: idOf(root) }), expected);
  });

  test(`${name}: multi-byte characters survive the read chunk boundary`, () => {
    const { root } = mkRoot();
    const row = { s: '€'.repeat(100_000) };
    fs.writeFileSync(fileIn(root), `${JSON.stringify(row)}\n`);
    assert.deepEqual(read(root).entries, [row]);
  });

  test(`${name}: refuses symlinked, hard-linked, and non-regular files`, () => {
    const outside = (base) => {
      const p = path.join(base, 'outside.jsonl');
      fs.writeFileSync(p, '{"a":1}\n');
      return p;
    };
    const a = mkRoot();
    fs.symlinkSync(outside(a.base), fileIn(a.root));
    assertJsonlError(read(a.root), /symlink/);
    const b = mkRoot();
    fs.linkSync(outside(b.base), fileIn(b.root));
    assertJsonlError(read(b.root), /hard-linked/);
    const c = mkRoot();
    fs.mkdirSync(fileIn(c.root));
    assertJsonlError(read(c.root), /regular file|non-regular/);
  });

  test(`${name}: accepts a file at the byte cap, refuses one over it, and refuses growth during the read`, (t) => {
    const { root } = mkRoot();
    fs.writeFileSync(fileIn(root), Buffer.alloc(cap, 0x20));
    assert.equal(read(root).status, 'ok');
    const fired = afterFirst(t, 'readSync', () => true, () => fs.appendFileSync(fileIn(root), ' '));
    assertJsonlError(read(root), /exceeds/);
    assert.ok(fired());
    t.mock.restoreAll();
    assertJsonlError(read(root), /exceeds/);
  });

  test(`${name}: refuses invalid UTF-8`, () => {
    const { root } = mkRoot();
    fs.writeFileSync(fileIn(root), Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}\n')]));
    assertJsonlError(read(root), /not valid/);
  });

  test(`${name}: refuses a symlinked or non-directory .handoff`, () => {
    const a = mkRoot({ handoff: false });
    const real = path.join(a.base, 'elsewhere');
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, relFile), '{"a":1}\n');
    fs.symlinkSync(real, path.join(a.root, '.handoff'));
    assertJsonlError(read(a.root), /\.handoff/);
    const b = mkRoot({ handoff: false });
    fs.writeFileSync(path.join(b.root, '.handoff'), 'x');
    assertJsonlError(read(b.root), /\.handoff/);
  });

  test(`${name}: a replaced root never matches expectedRootId, even when nothing is there to read`, () => {
    const { root } = mkRoot();
    const expectedRootId = idOf(root);
    swapDir(root);
    assertJsonlError(read(root, { expectedRootId }), /expected directory/);
    fs.mkdirSync(path.join(root, '.handoff'));
    fs.writeFileSync(fileIn(root), '{"a":1}\n');
    assertJsonlError(read(root, { expectedRootId }), /expected directory/);
    assert.equal(read(root).status, 'ok');
  });

  test(`${name}: a root swapped mid-read is an error, never "missing" or "ok"`, (t) => {
    const early = mkRoot();
    const firedEarly = afterFirst(t, 'lstatSync', (p) => p === early.root, () => swapDir(early.root));
    assertJsonlError(read(early.root), /root changed/);
    assert.ok(firedEarly());
    t.mock.restoreAll();

    const absent = mkRoot({ handoff: false });
    const handoff = path.join(absent.root, '.handoff');
    const orig = fs.lstatSync;
    let swapped = false;
    t.mock.method(fs, 'lstatSync', (p, ...rest) => {
      if (p === handoff && !swapped) {
        swapped = true;
        swapDir(absent.root);
      }
      return orig.call(fs, p, ...rest);
    });
    assertJsonlError(read(absent.root), /root changed/);
    assert.ok(swapped);
    t.mock.restoreAll();

    const late = mkRoot();
    fs.writeFileSync(fileIn(late.root), '{"a":1}\n');
    const firedLate = afterFirst(t, 'readSync', () => true, () => swapDir(late.root));
    assertJsonlError(read(late.root), /root changed/);
    assert.ok(firedLate());
  });

  test(`${name}: closes its descriptor on success and on error`, (t) => {
    const { root } = mkRoot();
    fs.writeFileSync(fileIn(root), '{"a":1}\n');
    const opens = t.mock.method(fs, 'openSync');
    const closes = t.mock.method(fs, 'closeSync');
    assert.equal(read(root).status, 'ok');
    assert.equal(opens.mock.callCount(), 1);
    assert.equal(closes.mock.callCount(), 1);
    t.mock.method(fs, 'readSync', () => {
      throw new Error('disk trouble');
    });
    assertJsonlError(read(root), /disk trouble/);
    assert.equal(closes.mock.callCount(), 2);
  });
}

test('one unsafe logbook does not affect the other', () => {
  const { base, root } = mkRoot();
  fs.writeFileSync(path.join(base, 'x'), '');
  fs.symlinkSync(path.join(base, 'x'), path.join(root, '.handoff', 'attempts.jsonl'));
  fs.writeFileSync(path.join(root, '.handoff', 'plan-reviews.jsonl'), '{"verdict":"PASS"}\n');
  assert.equal(readAttemptsSafe(root).status, 'error');
  assert.deepEqual(readPlanReviewsSafe(root).entries, [{ verdict: 'PASS' }]);
});

test('all filesystem readers return an error for bad, absent, file, and symlinked roots', () => {
  const { base, root } = mkRoot();
  const link = path.join(base, 'link');
  const file = path.join(base, 'file');
  fs.symlinkSync(root, link);
  fs.writeFileSync(file, '');
  for (const read of [readRunsSafe, readAttemptsSafe, readPlanReviewsSafe, readGhostsSafe]) {
    for (const bad of [undefined, null, 42, '', 'a\0b', path.join(base, 'absent'), file, link, `${link}/`, `${link}//`, `${link}/.`, `${link}/./`]) {
      const res = read(bad);
      assert.equal(res.status, 'error', `${read.name}(${JSON.stringify(bad)})`);
      assert.ok(res.error);
    }
    assert.notEqual(read(root, null).status, 'error');
  }
});

test('all filesystem readers check the root path exactly as supplied, before any lexical cleanup', (t) => {
  const { base, root } = mkRoot();
  const file = path.join(base, 'file');
  fs.writeFileSync(file, '');
  fs.mkdirSync(path.join(root, 'sub'));
  for (const read of [readRunsSafe, readAttemptsSafe, readPlanReviewsSafe, readGhostsSafe]) {
    // Each of these cleans up to a real directory, but the filesystem itself refuses the path.
    for (const [bad, code] of [
      [`${file}/..`, /ENOTDIR/], [`${file}/../repo`, /ENOTDIR/], [`${root}/absent/..`, /ENOENT/], [`${base}/absent/../repo`, /ENOENT/],
    ]) {
      const res = read(bad);
      assert.equal(res.status, 'error', `${read.name}(${bad})`);
      assert.match(res.error, code);
    }
    for (const good of [`${root}/`, `${root}/.`, `${root}/sub/..`, path.relative(process.cwd(), root)]) {
      const lstat = t.mock.method(fs, 'lstatSync');
      const res = read(good);
      assert.equal(lstat.mock.calls[0].arguments[0], good);
      t.mock.restoreAll();
      assert.notEqual(res.status, 'error', `${read.name}(${good}): ${res.error}`);
    }
  }
});

const GHOST = {
  schema_version: 1,
  id: 'off-by-one',
  title: 'Off by one in sum',
  file: 'lib/sum.mjs',
  symbol: 'sum',
  fixed_snippet: 'i < n',
  bug_snippet: 'i <= n',
  test_file: 'tests/sum.test.mjs',
  test_pattern: 'sum adds',
  runner: 'node-test',
  captured_at: '2026-12-01T10:00:00.000Z',
  captured_commit: null,
};

function writeGhost(root, spec) {
  const dir = path.join(root, '.handoff', 'ghosts');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${spec.id}.json`);
  fs.writeFileSync(file, JSON.stringify(spec));
  return file;
}

test('readGhostsSafe: no ghosts directory is an honest zero', () => {
  const none = { status: 'ok', count: 0, specs: [], error: null };
  assert.deepEqual(readGhostsSafe(mkRoot().root), none);
  assert.deepEqual(readGhostsSafe(mkRoot({ handoff: false }).root), none);
});

test('readGhostsSafe: valid ghosts load in a non-git dir as captured cards with no verdict', () => {
  const { root } = mkRoot();
  assert.equal(fs.existsSync(path.join(root, '.git')), false);
  writeGhost(root, GHOST);
  writeGhost(root, { ...GHOST, id: 'zz-second', captured_commit: 'a'.repeat(40), last_verdict: 'PROTECTED' });
  const res = readGhostsSafe(root, { expectedRootId: idOf(root) });
  assert.equal(res.status, 'ok');
  assert.equal(res.count, 2);
  assert.equal(res.error, null);
  assert.deepEqual(res.specs[0], {
    id: 'off-by-one',
    title: 'Off by one in sum',
    file: 'lib/sum.mjs',
    symbol: 'sum',
    test_file: 'tests/sum.test.mjs',
    test_pattern: 'sum adds',
    runner: 'node-test',
    captured_at: '2026-12-01T10:00:00.000Z',
    captured_commit: null,
    status: 'captured',
    last_verdict: null,
    disclaimer: 'a selected test failed during replay',
  });
  assert.equal(res.specs[1].captured_commit, 'a'.repeat(40));
  assert.equal(res.specs[1].last_verdict, null);
});

test('readGhostsSafe: one corrupt or symlinked ghost fails the whole load', () => {
  const a = mkRoot();
  writeGhost(a.root, GHOST);
  fs.writeFileSync(path.join(a.root, '.handoff', 'ghosts', 'broken.json'), '{nope');
  assertGhostError(readGhostsSafe(a.root), /not valid JSON/);
  const b = mkRoot();
  const good = writeGhost(b.root, GHOST);
  const outside = path.join(b.base, 'outside.json');
  fs.renameSync(good, outside);
  fs.symlinkSync(outside, good);
  assertGhostError(readGhostsSafe(b.root), /symlink/);
});

test('readGhostsSafe: a replaced root is an error, before or during the load', (t) => {
  const { root } = mkRoot();
  const expectedRootId = idOf(root);
  swapDir(root);
  assertGhostError(readGhostsSafe(root, { expectedRootId }), /expected directory/);

  const mid = mkRoot();
  writeGhost(mid.root, GHOST);
  const fired = afterFirst(t, 'readdirSync', () => true, () => swapDir(mid.root));
  assertGhostError(readGhostsSafe(mid.root), /changed/);
  assert.ok(fired());
});

const digest = (pr, mode = 'linked mission (`feat/m`)') => `# Morning Coffee Digest — project000 queue

- **Queue ID:** \`q-20261228-1\`
- **Mode:** ${mode}
- **Combined PR:** ${pr}
- **Finished:** 2026-12-28T21:28:00.000Z
- **Counts:** PASS 2 · FAIL/NEEDS_HUMAN 0
`;

test('parseDigestPrMeta: reads a linked mission digest with its combined PR', () => {
  const url = 'https://github.com/acme/widgets/pull/112';
  const expected = { finishedAt: '2026-12-28T21:28:00.000Z', queueId: 'q-20261228-1', mode: 'mission', prUrl: url };
  for (const pr of [url, `\`${url}\``, `<${url}>`]) assert.deepEqual(parseDigestPrMeta(digest(pr)), expected, pr);
  assert.deepEqual(parseDigestPrMeta(digest(url).replaceAll('\n', '\r\n')), expected);
  const tenDigits = 'https://github.com/acme/widgets/pull/9999999999';
  assert.equal(parseDigestPrMeta(digest(tenDigits)).prUrl, tenDigits);
});

test('parseDigestPrMeta: anything but a real GitHub PR link becomes null', () => {
  for (const pr of [
    'https://gitlab.com/acme/widgets/pull/1', 'http://github.com/acme/widgets/pull/1', 'https://github.com.evil.test/acme/widgets/pull/1',
    'https://github.com/acme/widgets/pull/0', 'https://github.com/acme/widgets/pull/12345678901', 'https://github.com/acme/widgets/pull/1/files',
    'javascript:alert(1)', 'FAILED — see https://github.com/acme/widgets/pull/1', 'not requested (no --pr)', '',
  ]) assert.equal(parseDigestPrMeta(digest(pr)).prUrl, null, pr);
});

test('parseDigestPrMeta: empty input, defaults, and length caps', () => {
  for (const bad of [undefined, null, '', 42, {}]) assert.equal(parseDigestPrMeta(bad), null);
  assert.deepEqual(parseDigestPrMeta('# nothing here\n'), { finishedAt: null, queueId: null, mode: 'queue', prUrl: null });
  assert.equal(parseDigestPrMeta(digest('x', 'm'.repeat(80))).mode, 'm'.repeat(60));
  assert.equal(parseDigestPrMeta(`- **Queue ID:** \`${'q'.repeat(200)}\``).queueId, 'q'.repeat(120));
  for (const bad of ['yesterday', '2026-13-40T00:00:00Z', '2026-02-30T00:00:00Z']) {
    assert.equal(parseDigestPrMeta(`- **Finished:** ${bad}`).finishedAt, null, bad);
  }
});
