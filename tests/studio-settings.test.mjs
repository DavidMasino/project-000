// Deterministic tests for Studio settings and OS-wide wraps: temp dirs only, zero network, zero LLM calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DEFAULT_MODEL_REVIEW, resolveBuildModel } from '../lib/runner.mjs';
import {
  ACK_SETTLE_MS, BUILDER_MODEL_PRESETS, DEFAULT_REVIEWER_MODEL, MAX_SETTINGS_BYTES, buildOsWraps, defaultProjectModelSettings, defaultStudioSettings,
  isStrictIsoTimestamp, projectSettingsFor, readStudioSettings, resolveEffectiveBuilderModel, settingsPathFor, updateProjectSettings,
  updateWrapWatermark, validateProjectModelSettings,
} from '../lib/studio-settings.mjs';

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
function tmp() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-settings-')));
  tmpDirs.push(d);
  return d;
}
function store() {
  const dir = tmp();
  const config = path.join(dir, 'studio-projects.json');
  return { dir, config, file: settingsPathFor(config) };
}
const json = (over = {}) => JSON.stringify({ version: 1, projects: {}, wrapWatermark: { lastSeenAt: null }, ...over });
const REPO = '/repos/alpha';

// ── Paths, validation, precedence ───────────────────────────────────────────────────────────────────────────────────

test('settingsPathFor gives every registry filename its own settings file', () => {
  const at = (name) => settingsPathFor(path.join('/x', name));
  assert.equal(at('studio-projects.json'), path.join('/x', 'studio-settings.json'));
  assert.equal(at('reg-a'), path.join('/x', 'reg-a.settings.json'));
  assert.equal(at('reg-a.json'), path.join('/x', 'reg-a.json.settings.json'));
  for (const bad of ['', '  ', null, undefined, 5]) assert.throws(() => settingsPathFor(bad), /non-empty string/);
});

test('protected and .handoff locations are refused on read and write, leaving nothing behind', () => {
  for (const seg of ['.handoff', '.HandOff', '.ssh']) {
    const dir = path.join(tmp(), seg);
    fs.mkdirSync(dir);
    const config = path.join(dir, 'studio-projects.json');
    assert.equal(readStudioSettings(config).status, 'error', seg);
    assert.throws(() => updateProjectSettings(config, REPO, { modelBuild: 'opus' }), /refusing/);
    assert.throws(() => updateWrapWatermark(config, '2026-09-01T00:00:00Z'), /refusing/);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
  const envConfig = path.join(tmp(), '.env');
  assert.match(readStudioSettings(envConfig).error, /protected secret path/);
  assert.equal(readStudioSettings('').status, 'error');
});

test('defaults: fixed Reviewer matches the runner, and presets are valid frozen slugs', () => {
  assert.equal(DEFAULT_REVIEWER_MODEL, DEFAULT_MODEL_REVIEW);
  assert.ok(Object.isFrozen(BUILDER_MODEL_PRESETS));
  for (const p of BUILDER_MODEL_PRESETS) {
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.lanes));
    assert.deepEqual(validateProjectModelSettings({ modelBuild: p.slug }), { value: { modelBuild: p.slug } });
  }
  assert.notEqual(defaultProjectModelSettings().laneRouting, defaultProjectModelSettings().laneRouting);
  assert.equal(Object.getPrototypeOf(defaultStudioSettings().projects), null);
});

test('validateProjectModelSettings is strict and idempotent', () => {
  const good = [
    [{}, {}],
    [{ modelBuild: null }, { modelBuild: null }],
    [{ modelBuild: 'a'.repeat(120), modelReview: DEFAULT_REVIEWER_MODEL }, { modelBuild: 'a'.repeat(120) }],
    [{ modelBuild: undefined, laneRouting: { green: 'opus', red: null }, modelReview: null }, { laneRouting: { green: 'opus', red: null } }],
  ];
  for (const [input, value] of good) {
    const res = validateProjectModelSettings(input);
    assert.deepEqual(res, { value });
    assert.deepEqual(validateProjectModelSettings(res.value), res);
  }
  const bad = [
    null, [], 'opus', new Map(), { other: 1 }, JSON.parse('{"__proto__": {}}'),
    { modelBuild: '' }, { modelBuild: '  ' }, { modelBuild: ' opus' }, { modelBuild: 'opus\n' }, { modelBuild: '--flag' },
    { modelBuild: 'a'.repeat(121) }, { modelBuild: 5 },
    { laneRouting: null }, { laneRouting: [] }, { laneRouting: { heavy: 'opus' } }, { laneRouting: { green: '-x' } }, { laneRouting: { green: undefined } },
  ];
  for (const input of bad) assert.equal(typeof validateProjectModelSettings(input).error, 'string', JSON.stringify(input));
  assert.deepEqual(validateProjectModelSettings({ modelReview: 'opus' }), { error: 'Reviewer model is fixed to gpt-6.3-astra in Studio settings' });
});

test('resolveEffectiveBuilderModel: launch > brief > project_picker > env > default, with the runner auto opt-out', () => {
  const opts = { requestModelBuild: ' m-launch ', briefModelBuild: 'm-brief', envModelBuild: 'm-env' };
  const project = { modelBuild: 'm-project' };
  assert.deepEqual(resolveEffectiveBuilderModel(project, opts), { model: 'm-launch', source: 'launch' });
  assert.deepEqual(resolveEffectiveBuilderModel(project, { ...opts, requestModelBuild: ' ' }), { model: 'm-brief', source: 'brief' });
  assert.deepEqual(resolveEffectiveBuilderModel(project, { envModelBuild: 'm-env' }), { model: 'm-project', source: 'project_picker' });
  assert.deepEqual(resolveEffectiveBuilderModel({ modelBuild: null }, { envModelBuild: 'm-env' }), { model: 'm-env', source: 'env' });
  assert.deepEqual(resolveEffectiveBuilderModel(null), resolveBuildModel(null, null, null));

  const auto = { model: null, source: 'auto' };
  for (const word of ['auto', 'AUTO', ' Auto ']) {
    assert.deepEqual(resolveBuildModel(word, null, null), auto);
    assert.deepEqual(resolveEffectiveBuilderModel(project, { requestModelBuild: word }), auto);
    assert.deepEqual(resolveEffectiveBuilderModel({ modelBuild: word }, { envModelBuild: 'm-env' }), auto);
  }
  assert.deepEqual(resolveEffectiveBuilderModel({ modelBuild: 'auto' }, { briefModelBuild: 'm-brief' }), { model: 'm-brief', source: 'brief' });
});

test('isStrictIsoTimestamp accepts only real calendar times', () => {
  for (const s of ['2026-09-01T00:00:00Z', '2024-02-29T23:59:59.123Z', '2000-02-29T00:00:00+05:30']) assert.equal(isStrictIsoTimestamp(s), true, s);
  for (const s of [
    '2026-02-30T00:00:00Z', '2026-02-29T00:00:00Z', '1900-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-00-01T00:00:00Z', '2026-01-00T00:00:00Z',
    '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z', '2026-01-01T00:00:60Z', '2026-01-01T00:00:00+24:00', '2026-01-01T00:00:00+00:60',
    '2026-01-01', '2026-01-01T00:00:00', '', null, 0,
  ]) assert.equal(isStrictIsoTimestamp(s), false, String(s));
});

// ── Store ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('store: missing file, then a private round trip that merges patches and leaves no temp or lock files', () => {
  const { dir, config, file } = store();
  assert.deepEqual(readStudioSettings(config), { status: 'missing', path: file, settings: defaultStudioSettings(), error: null });

  const first = updateProjectSettings(config, REPO, { modelBuild: 'claude-opus-5-6', laneRouting: { green: 'opus' } });
  assert.equal(first.settings.modelBuild, 'claude-opus-5-6');
  assert.ok(isStrictIsoTimestamp(first.settings.updatedAt));
  const second = updateProjectSettings(config, REPO, { laneRouting: { red: null } });
  assert.deepEqual(second.settings.laneRouting, { green: 'opus', yellow: 'claude-opus-5-6', red: null });
  assert.equal(second.settings.modelBuild, 'claude-opus-5-6');
  assert.equal(second.settings.reviewerModel, DEFAULT_REVIEWER_MODEL);
  assert.equal(updateProjectSettings(config, REPO, { modelBuild: null }).settings.modelBuild, null);

  assert.deepEqual(updateWrapWatermark(config, '2026-09-01T02:00:00+02:00'), { lastSeenAt: '2026-09-01T00:00:00.000Z' });
  const other = updateProjectSettings(config, '/repos/beta', { modelBuild: 'auto' });
  const read = readStudioSettings(config);
  assert.equal(read.status, 'ok');
  assert.deepEqual(read.settings, other.full);
  assert.equal(read.settings.wrapWatermark.lastSeenAt, '2026-09-01T00:00:00.000Z');
  assert.deepEqual(Object.keys(read.settings.projects), [REPO, '/repos/beta']);
  assert.deepEqual(projectSettingsFor(read.settings, '/repos/none'), defaultProjectModelSettings());
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['studio-settings.json']);
});

test('store: invalid updates are refused before anything is written', () => {
  const { dir, config } = store();
  for (const bad of [undefined, null, '', 'yesterday', '2026-02-30T00:00:00Z', '0000-01-01T00:00:00+01:00', '9999-12-31T23:59:59-01:00']) {
    assert.throws(() => updateWrapWatermark(config, bad), /timestamp must be a valid ISO-8601 string/);
  }
  assert.throws(() => updateProjectSettings(config, REPO, { modelReview: 'opus' }), /Reviewer model is fixed/);
  for (const key of ['', 'relative', '__proto__', null]) assert.throws(() => updateProjectSettings(config, key, {}), /absolute path/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('store: damaged content fails closed and is never overwritten', () => {
  const entry = (e) => json({ projects: { [REPO]: e } });
  const cases = [
    '{ nope', '', '[]', 'null', json({ version: 2 }), json({ projects: [] }), json({ wrapWatermark: null }), json({ wrapWatermark: { lastSeenAt: 'soon' } }),
    json({ extra: 1 }), entry(null), entry({ modelBuild: '--flag' }), entry({ modelBuild: 'opus', updatedAt: 'soon' }), entry({ reviewerModel: 'opus' }),
    Buffer.from([0x22, 0xff, 0xfe, 0x22]), `${json()}${' '.repeat(MAX_SETTINGS_BYTES)}`,
  ];
  for (const content of cases) {
    const { dir, config, file } = store();
    fs.writeFileSync(file, content);
    const before = fs.readFileSync(file);
    const read = readStudioSettings(config);
    const label = String(content).slice(0, 80);
    assert.equal(read.status, 'error', label);
    assert.ok(read.error, label);
    assert.deepEqual(read.settings, defaultStudioSettings(), label);
    assert.throws(() => updateProjectSettings(config, REPO, { modelBuild: 'opus' }), /left untouched/, label);
    assert.throws(() => updateWrapWatermark(config, '2026-09-01T00:00:00Z'), /left untouched/, label);
    assert.ok(before.equals(fs.readFileSync(file)), label);
    assert.deepEqual(fs.readdirSync(dir), ['studio-settings.json'], label);
  }
});

test('store: symlinks, hard links, directories, and symlinked ancestors are refused', () => {
  const target = path.join(tmp(), 'target.json');
  fs.writeFileSync(target, json());
  for (const place of [(f) => fs.symlinkSync(target, f), (f) => fs.linkSync(target, f), (f) => fs.mkdirSync(f)]) {
    const { config, file } = store();
    place(file);
    assert.equal(readStudioSettings(config).status, 'error');
    assert.throws(() => updateProjectSettings(config, REPO, { modelBuild: 'opus' }), /left untouched/);
    fs.rmSync(file, { recursive: true });
  }
  const real = tmp();
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(real, link);
  const config = path.join(link, 'studio-projects.json');
  assert.match(readStudioSettings(config).error, /symlinked ancestor/);
  assert.throws(() => updateProjectSettings(config, REPO, { modelBuild: 'opus' }), /symlinked ancestor/);
  assert.deepEqual(fs.readdirSync(real), []);
  assert.equal(fs.readFileSync(target, 'utf8'), json());
});

test('store: a write that would exceed the size limit keeps the existing file', () => {
  const { dir, config, file } = store();
  updateProjectSettings(config, REPO, { modelBuild: 'opus' });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => updateProjectSettings(config, `/${'x'.repeat(MAX_SETTINGS_BYTES)}`, { modelBuild: 'opus' }), /size limit/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(dir), ['studio-settings.json']);
});

test('store: a dead owner lock is recovered, a live owner lock is preserved', () => {
  const { config, file } = store();
  const lock = `${file}.lock`;
  const dead = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(lock, `${dead}\n${Date.now()}\ntoken\n`);
  updateProjectSettings(config, REPO, { modelBuild: 'opus' });
  assert.equal(fs.existsSync(lock), false);

  const before = fs.readFileSync(file, 'utf8');
  const live = `${process.pid}\n0\nother-owner\n`;
  fs.writeFileSync(lock, live);
  assert.throws(() => updateProjectSettings(config, REPO, { modelBuild: 'sonnet' }), /timed out/);
  assert.equal(fs.readFileSync(lock, 'utf8'), live);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('store: concurrent writers lose no update, and unlocked reads never see a damaged file', async () => {
  const { config } = store();
  const lib = pathToFileURL(path.resolve(import.meta.dirname, '../lib/studio-settings.mjs')).href;
  const code = `import { updateProjectSettings } from ${JSON.stringify(lib)};
    for (let i = 0; i < 8; i++) updateProjectSettings(process.argv[1], '/repos/' + process.argv[2] + i, { modelBuild: 'opus' });`;
  let running = 3;
  const exits = ['a', 'b', 'c'].map((id) => new Promise((resolve) => {
    spawn(process.execPath, ['--input-type=module', '-e', code, config, id], { stdio: 'inherit' }).on('close', (status) => {
      running--;
      resolve(status);
    });
  }));
  try {
    while (running) {
      assert.equal(readStudioSettings(config).error, null);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  } finally {
    await Promise.all(exits); // no writer may outlive the temp directory, even when a read assertion fails
  }
  assert.deepEqual(await Promise.all(exits), [0, 0, 0]);
  assert.equal(Object.keys(readStudioSettings(config).settings.projects).length, 24);
});

test('store: a file replaced mid-read is retried, and is an error only when it never settles', (t) => {
  const { config, file } = store();
  updateProjectSettings(config, REPO, { modelBuild: 'opus' });
  const realLstat = fs.lstatSync;
  const realOpen = fs.openSync;
  let races = 0;
  const unlinkedStat = (p, ...rest) => {
    const st = realLstat(p, ...rest);
    if (p === file && races > 0) {
      races--;
      st.nlink = 0;
    }
    return st;
  };
  const vanishedOpen = (p, ...rest) => {
    if (p === file && races > 0) {
      races--;
      throw Object.assign(new Error('ENOENT: replaced'), { code: 'ENOENT' });
    }
    return realOpen(p, ...rest);
  };
  for (const [method, fake] of [['lstatSync', unlinkedStat], ['openSync', vanishedOpen]]) {
    const mocked = t.mock.method(fs, method, fake);
    races = 6;
    const read = readStudioSettings(config);
    assert.equal(read.error, null, method);
    assert.equal(read.settings.projects[REPO].modelBuild, 'opus', method);
    assert.equal(races, 0, `${method} was exercised`);
    races = Infinity;
    const unsettled = readStudioSettings(config);
    assert.equal(unsettled.status, 'error', method);
    assert.match(unsettled.error, /changed while reading/, method);
    mocked.mock.restore();
  }
});

test('store: prototype keys in the file never reach Object.prototype', () => {
  const { config, file } = store();
  fs.writeFileSync(file, `{"version":1,"projects":{"__proto__":{"modelBuild":"evil"},"constructor":{"modelBuild":"evil"},"${REPO}":{"modelBuild":"opus"}},"wrapWatermark":{"lastSeenAt":null}}`);
  const { status, settings } = readStudioSettings(config);
  assert.equal(status, 'ok');
  assert.deepEqual(Object.keys(settings.projects), [REPO]);
  assert.equal({}.modelBuild, undefined);
  for (const key of ['__proto__', 'constructor', 'toString']) {
    assert.deepEqual(projectSettingsFor(settings, key), defaultProjectModelSettings());
    assert.deepEqual(projectSettingsFor({ projects: {} }, key), defaultProjectModelSettings());
  }
  assert.deepEqual(projectSettingsFor(null, REPO), defaultProjectModelSettings());
});

// ── Wraps ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const NOW = Date.parse('2026-09-02T12:00:00.000Z');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const ago = (ms) => iso(NOW - ms);
const url = (n) => `https://github.com/acme/app/pull/${n}`;
const sha = (c) => c.repeat(40);
const mkRun = (over = {}) => ({
  run_id: `run-${over.timestamp ?? 'x'}`, timestamp: ago(10 * MIN), branch: 'feat/a', verdict: 'PASS', rounds: 1, duration_ms: MIN, pr_url: null,
  commit_sha: sha('a'), queue_id: null, learning: { what: 'Ran `foo()` in lib/a.mjs --fast', how: null, why: 'Because', watch: null }, ...over,
});
const mkPr = (n, over = {}) => ({ url: url(n), state: 'MERGED', headRefName: 'feat/a', headRefOid: sha('a'), mergedAt: ago(5 * MIN), updatedAt: ago(5 * MIN), ...over });
const gh = (...closedPrs) => ({ status: 'ok', openPrs: [], closedPrs });
const snap = (name, over = {}) => ({ id: name, name, root: `/repos/${name}`, runs: [], attempts: [], planReviews: [], github: null, digestMeta: null, git: null, ...over });
const wrap = (snaps, watermarkIso = null) => buildOsWraps(snaps, { watermarkIso, now: NOW });

test('wraps: exact window boundaries across projects', () => {
  const at = (ms, branch) => mkRun({ timestamp: iso(ms), branch });
  const mark = NOW - 60 * MIN;
  const snaps = [
    snap('beta', { runs: [at(NOW - DAY, 'day-edge'), at(NOW - DAY - 1, 'too-old'), at(mark, 'mark-edge')] }),
    snap('alpha', { runs: [at(mark + 1, 'fresh'), at(NOW, 'now-edge'), at(NOW + 1, 'future'), mkRun({ timestamp: 'soon', branch: 'undated' })] }),
    snap('gamma'),
  ];
  const w = wrap(snaps, iso(mark));
  assert.equal(w.generated_at, iso(NOW));
  assert.deepEqual(w.watermark, { lastSeenAt: iso(mark), initialized: true });
  const branches = (win) => win.projects.map((p) => [p.name, p.technical_receipts.branches]);
  assert.deepEqual(branches(w.delta), [['alpha', ['now-edge', 'fresh']], ['beta', []], ['gamma', []]]);
  assert.deepEqual(branches(w.fullDay), [['alpha', ['now-edge', 'fresh']], ['beta', ['mark-edge', 'day-edge']], ['gamma', []]]);
  assert.deepEqual([w.delta.runs, w.fullDay.runs], [2, 4]);
  assert.deepEqual([w.delta.since, w.fullDay.since, w.fullDay.until], [iso(mark), ago(DAY), iso(NOW)]);
  // A watermark older than a day widens the delta beyond the full-day window.
  assert.equal(wrap(snaps, ago(2 * DAY)).delta.runs, 5);
});

test('wraps: without a usable watermark the delta is the last 24 hours', () => {
  const snaps = [snap('a', { runs: [mkRun({ timestamp: ago(DAY) }), mkRun({ timestamp: ago(DAY + 1) })] })];
  for (const mark of [null, 'junk', '2026-02-30T00:00:00Z', iso(NOW + 1)]) {
    const w = wrap(snaps, mark);
    assert.deepEqual(w.watermark, { lastSeenAt: null, initialized: false });
    assert.equal(w.delta.runs, 1);
    assert.deepEqual(w.delta, w.fullDay);
  }
  assert.equal(wrap(snaps, iso(NOW)).watermark.initialized, true);
  assert.equal(buildOsWraps().delta.runs, 0);
});

test('wraps: outcome, plan review, and duration totals', () => {
  const runs = [
    mkRun(), mkRun({ rounds: 2 }), mkRun({ rounds: 3 }), mkRun({ verdict: 'NEEDS_HUMAN', rounds: 2 }), mkRun({ verdict: 'NEEDS_DAVID' }),
    mkRun({ verdict: 'BUILDER_ERROR', duration_ms: null }), mkRun({ verdict: 'ERROR', duration_ms: -5 }), mkRun({ verdict: 'DRY_RUN' }),
  ];
  const planReviews = [
    { timestamp: ago(MIN), verdict: 'REVISE', blockers: ['x', 'y'] }, { timestamp: ago(MIN), verdict: 'APPROVE', blockers: ['ignored'] },
    { timestamp: ago(MIN), verdict: 'REVISE' }, { timestamp: ago(2 * DAY), verdict: 'REVISE', blockers: ['old'] },
  ];
  const { fullDay } = wrap([snap('a', { runs, planReviews }), snap('b', { runs: [mkRun()] })]);
  const { runs: total, passed, round1_passed, round2_healed, needs_human, hard_stops, plan_reviews, plan_traps_caught, total_duration_ms } = fullDay;
  assert.deepEqual({ total, passed, round1_passed, round2_healed, needs_human, hard_stops, plan_reviews, plan_traps_caught, total_duration_ms }, {
    total: 9, passed: 4, round1_passed: 2, round2_healed: 1, needs_human: 2, hard_stops: 2, plan_reviews: 3, plan_traps_caught: 2, total_duration_ms: 7 * MIN,
  });
  assert.equal(fullDay.projects[0].highlights.length, 5);
});

test('wraps: a linked mission counts its shared PR once, and stashed or future merges get no credit', () => {
  const runs = [
    mkRun({ branch: 'feat/m', queue_id: 'q1', timestamp: ago(30 * MIN) }),
    mkRun({ branch: 'feat/m', queue_id: 'q1', timestamp: ago(20 * MIN), commit_sha: sha('b') }),
  ];
  const pr = (over) => mkPr(9, { headRefName: 'feat/m', headRefOid: sha('b'), ...over });
  const mission = (over = {}) => snap('m', { runs, github: gh(pr()), digestMeta: { finishedAt: ago(19 * MIN), queueId: 'q1', mode: 'mission', prUrl: url(9) }, ...over });
  const facts = (s) => {
    const { fullDay } = wrap(s);
    return [fullDay.prs_linked, fullDay.merged_prs];
  };
  assert.deepEqual(facts([mission()]), [1, 1]);
  assert.deepEqual(facts([mission(), mission()]), [1, 1], 'deduplicated across projects too');
  assert.deepEqual(wrap([mission()]).fullDay.projects[0].highlights.map((h) => [h.pr_url, h.pr_state]), [[url(9), 'MERGED'], [url(9), 'MERGED']]);
  assert.deepEqual(facts([mission({ git: { stashedBranches: ['feat/m'] } })]), [1, 0]);
  const future = mission({ github: gh(pr({ mergedAt: iso(NOW + 1) })) });
  assert.deepEqual(facts([future]), [1, 0]);
  assert.equal(future.github.closedPrs.length, 1, 'inputs are not mutated');
  // A mission step after the cutoff must not move the mission past its merge.
  const later = mkRun({ branch: 'feat/m', queue_id: 'q1', timestamp: iso(NOW + MIN), commit_sha: sha('c') });
  assert.deepEqual(facts([mission({ runs: [...runs, later] })]), [1, 1]);
});

test('wraps: a mission digest finished after the cutoff gives no PR credit in either window', () => {
  const step = (ms, c) => mkRun({ branch: 'feat/m', queue_id: 'q1', timestamp: iso(ms), commit_sha: sha(c) });
  const runs = [step(NOW - 30 * MIN, 'a'), step(NOW - 20 * MIN, 'b')];
  const facts = (finishedAt, missionRuns = runs) => {
    const digestMeta = { finishedAt, queueId: 'q1', mode: 'mission', prUrl: url(9) };
    const { delta, fullDay } = wrap([snap('m', { runs: missionRuns, digestMeta })], ago(60 * MIN));
    return [delta, fullDay].map((w) => [w.runs, w.prs_linked, w.projects[0].technical_receipts.pr_urls, w.projects[0].highlights[0].pr_url]);
  };
  const credited = [2, 1, [url(9)], url(9)];
  const uncredited = [2, 0, [], null];
  assert.deepEqual(facts(iso(NOW)), [credited, credited], 'finished exactly at the cutoff');
  assert.deepEqual(facts(iso(NOW + 1)), [uncredited, uncredited]);
  assert.deepEqual(facts(iso(NOW + 2 * MIN), [...runs, step(NOW + MIN, 'c')]), [uncredited, uncredited], 'the final step also ran after the cutoff');
  for (const undated of [null, undefined, 'soon']) assert.deepEqual(facts(undated), [uncredited, uncredited], 'an undated digest proves nothing');
});

test('wraps: ack_timestamp is the newest event seen, and null when nothing was seen', () => {
  for (const snaps of [[], [snap('a')], [snap('a', { runs: [mkRun({ timestamp: iso(NOW + 1) }), mkRun({ timestamp: 'soon' })] })]]) {
    const w = wrap(snaps);
    assert.deepEqual([w.ack_timestamp, w.latest_observed_at, w.incomplete, w.read_errors_count], [null, null, false, 0]);
    assert.match(w.delta.plain_english_summary[0], /^All quiet/);
  }
  const runs = [mkRun({ timestamp: ago(3 * DAY) }), mkRun({ timestamp: ago(2 * DAY) })];
  assert.equal(wrap([snap('a', { runs })]).ack_timestamp, ago(2 * DAY), 'events outside both windows count too');
  const w = wrap([snap('a', { runs }), snap('b', { planReviews: [{ timestamp: ago(MIN), verdict: 'APPROVE' }] })]);
  assert.deepEqual([w.ack_timestamp, w.latest_observed_at, w.generated_at], [ago(MIN), ago(MIN), iso(NOW)], 'plan reviews count too');
});

test('wraps: a run stamped before the wrap but written after it survives the acknowledgement', () => {
  const first = mkRun({ run_id: 'run-1', timestamp: ago(60 * MIN) });
  const delayed = mkRun({ run_id: 'run-delayed', timestamp: ago(50) });
  const { ack_timestamp } = wrap([snap('a', { runs: [first] })]);
  assert.equal(ack_timestamp, first.timestamp);
  const next = buildOsWraps([snap('a', { runs: [delayed, first] })], { watermarkIso: ack_timestamp, now: NOW + MIN });
  assert.deepEqual(next.delta.projects[0].technical_receipts.run_ids, ['run-delayed']);
});

test('wraps: a fresh event in one project never lets the acknowledgement hide a delayed run in another', () => {
  const seen = mkRun({ run_id: 'run-a', timestamp: ago(60 * MIN) });
  const fresh = { runs: [mkRun({ run_id: 'run-b', timestamp: ago(20) })], planReviews: [{ timestamp: ago(10), verdict: 'APPROVE' }] };
  const delayed = mkRun({ run_id: 'run-delayed', timestamp: ago(50) });
  const w = wrap([snap('a', { runs: [seen] }), snap('b', fresh)]);
  assert.deepEqual([w.latest_observed_at, w.ack_timestamp], [ago(10), seen.timestamp]);
  const next = buildOsWraps([snap('a', { runs: [delayed, seen] }), snap('b', fresh)], { watermarkIso: w.ack_timestamp, now: NOW + MIN });
  assert.deepEqual(next.delta.projects.flatMap((p) => p.technical_receipts.run_ids).sort(), ['run-b', 'run-delayed']);
  assert.equal(next.ack_timestamp, ago(10), 'once settled, the fresh events can be acknowledged');

  const onlyFresh = wrap([snap('b', fresh)]);
  assert.deepEqual([onlyFresh.ack_timestamp, onlyFresh.incomplete, onlyFresh.delta.runs], [null, false, 1]);
  for (const [age, expected] of [[ACK_SETTLE_MS, ago(ACK_SETTLE_MS)], [ACK_SETTLE_MS - 1, null]]) {
    assert.equal(wrap([snap('a', { runs: [mkRun({ timestamp: ago(age) })] })]).ack_timestamp, expected, String(age));
  }
});

test('wraps: an error outside every project also makes the wrap incomplete', () => {
  const w = buildOsWraps([snap('a', { runs: [mkRun()] })], { now: NOW, readErrors: [{ source: 'registry', error: 'x' }] });
  for (const part of [w, w.delta, w.fullDay]) assert.deepEqual([part.incomplete, part.read_errors_count], [true, 1]);
  assert.deepEqual([w.ack_timestamp, w.latest_observed_at], [null, ago(10 * MIN)]);
  assert.match(w.delta.plain_english_summary[0], /could not be read cleanly/);
});

test('wraps: unreadable history makes the wrap incomplete, never quiet, and impossible to acknowledge', () => {
  const readErrors = [{ source: 'runs', error: 'refusing .handoff/runs.jsonl' }, { source: 'attempts', error: 'x' }];
  const broken = snap('broken', { readErrors });
  const empty = wrap([broken]);
  const busy = wrap([broken, snap('b', { runs: [mkRun()], readErrors: [] })]);
  for (const w of [empty, busy]) {
    for (const part of [w, w.delta, w.fullDay]) assert.deepEqual([part.incomplete, part.read_errors_count], [true, 2]);
    assert.equal(w.ack_timestamp, null);
    for (const win of [w.delta, w.fullDay]) {
      assert.deepEqual(win.projects.find((p) => p.name === 'broken').read_errors, readErrors);
      assert.match(win.plain_english_summary[0], /could not be read cleanly.*incomplete/);
      for (const line of win.plain_english_summary) assert.doesNotMatch(line, /[Qq]uiet|[/\\`_()]|\.\w|--|[a-z][A-Z]/);
    }
  }
  assert.equal(empty.latest_observed_at, null);
  assert.equal(busy.latest_observed_at, ago(10 * MIN));
  assert.match(busy.delta.plain_english_summary[1], /1 build ran across 1 project/);
  assert.deepEqual(busy.delta.projects.find((p) => p.name === 'b').read_errors, []);
});

test('wraps: summaries stay plain English while details live in the receipts', () => {
  const busy = snap('lib/evil.mjs --force', {
    runs: [
      mkRun({ pr_url: url(1) }), mkRun({ rounds: 2, branch: 'feat/b' }),
      mkRun({ verdict: 'NEEDS_HUMAN', branch: 'feat/c', issue: 'lib/x.mjs' }), mkRun({ verdict: 'PR_ERROR', branch: 'feat/d', issue: 'run --pr' }),
    ],
    planReviews: [{ timestamp: ago(MIN), verdict: 'REVISE', blockers: ['fix parse() in lib/a.mjs'] }],
    github: gh(mkPr(1)),
  });
  const { fullDay } = wrap([busy]);
  const idle = wrap([snap('a')]).fullDay.plain_english_summary;
  assert.equal(idle.length, 1);
  assert.match(idle[0], /quiet/i);
  assert.equal(fullDay.plain_english_summary.length, 4);
  for (const line of [...fullDay.plain_english_summary, ...idle]) {
    assert.doesNotMatch(line, /\b[0-9a-f]{7,40}\b|[/\\`_()]|\.\w|--|[a-z][A-Z]/, line);
  }
  const [project] = fullDay.projects;
  assert.deepEqual(project.technical_receipts.pr_urls, [url(1)]);
  assert.deepEqual(project.technical_receipts.commit_shas, [sha('a')]);
  assert.deepEqual(project.highlights[0], { what: 'Ran `foo()` in lib/a.mjs --fast', why: 'Because', verdict: 'PASS', rounds: 1, pr_url: url(1), pr_state: 'MERGED' });
});
