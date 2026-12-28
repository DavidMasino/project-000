// project000 kaizen — Weekly Kaizen reflection (read-only, zero LLM spend).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeKaizen, analyzeKaizenAsync, canonicalModelId, classifyRun, formatKaizenReport, isReviewSkipped, hasRenewalEvidence, wilsonInterval, sampleConfidence, rankByWilsonLowerBound, CONFIDENCE_MIN_RUNS, detectCusumDrift, WILSON_Z_95, CUSUM_MIN_RUNS, CUSUM_MIN_BASELINE, CUSUM_DEFAULT_K, CUSUM_DEFAULT_H } from '../lib/kaizen.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;
const DAY = 86400_000;

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-kaizen-'));
  tmpDirs.push(d);
  return d;
}

function gitEnv(base) {
  const gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '');
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
}

const cli = (...args) => spawnSync(NODE, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });

function freshRepo() {
  const base = tmp();
  const repo = path.join(base, 'repo');
  const init = spawnSync(NODE, [CLI, 'init', repo, '--name', 'Kaizen Test'], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  return { base, repo };
}

function writeRuns(repo, lines) {
  fs.mkdirSync(path.join(repo, '.handoff'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
}

const iso = (ms) => new Date(ms).toISOString();

test('kaizen: fresh repo with no runs.jsonl → exit 0, valid JSON, friendly empty states, Layer 1 lines match check', () => {
  const { repo } = freshRepo();
  const res = cli('kaizen', repo, '--json');
  assert.equal(res.status, 0, res.stderr);
  const report = JSON.parse(res.stdout);
  assert.equal(report.window, '7d');
  assert.equal(report.total_runs, 0);
  assert.equal(report.window_runs, 0);
  assert.equal(report.malformed_lines, 0);
  assert.deepEqual(report.models, { builder: [], reviewer: [] });
  assert.deepEqual(report.drift_alerts, []);
  assert.deepEqual(report.repeated_patterns, []);
  assert.equal(report.prune_check.layer1_limit, 200);
  assert.equal(report.prune_check.custom_rule_blocks, 0, 'default placeholder slot is not a custom rule');
  assert.deepEqual(report.prune_check.stale_custom_files, []);

  const check = cli('check', repo);
  const m = check.stdout.match(/Layer 1 total lines: (\d+)/);
  assert.ok(m, check.stdout);
  assert.equal(report.prune_check.layer1_lines, Number(m[1]));

  const human = cli('kaizen', repo);
  assert.equal(human.status, 0, human.stderr);
  for (const h of ['Project 000 Kaizen', 'Planner (pre-build checks)', 'Where Your 0 Job(s) Went', 'Heads-Up Drift Alerts', 'Repeated Mistakes (2+ times — fix at the surface!)', 'Rule Hygiene (30-Day Prune Check)', 'Quick Guide']) {
    assert.match(human.stdout, new RegExp(h.replace(/[()+]/g, '\\$&')));
  }
  assert.match(human.stdout, /No jobs in this window yet/);
  assert.match(human.stdout, /None — no failure repeated 2\+ times/);
  assert.match(human.stdout, /Stale \(≥ 30d\): 0/);
  assert.equal(fs.existsSync(path.join(repo, '.handoff')), false, 'zero writes');
});

test('kaizen: --days window vs --all, malformed/non-object lines counted, undated legacy run excluded from drift', () => {
  const { repo } = freshRepo();
  const now = Date.now();
  const dated = [0, 1, 2, 3, 4, 5].map((i) => ({
    timestamp: iso(now - (3 * DAY) + i * 3600_000),
    model_build: 'm',
    model_review: 'r',
    verdict: i < 3 ? 'PASS' : 'NEEDS_DAVID',
    rounds: i < 3 ? 1 : 2,
    duration_ms: 1000,
    issue: i < 3 ? null : `reviewer FAIL: unique blocker ${i}`,
  }));
  // Non-ISO timestamp that Date.parse would accept: newest of all, so if it leaked into drift the newer half would be 4 runs at 25%.
  const nonIso = { timestamp: new Date(now - DAY).toDateString(), verdict: 'PASS', rounds: 1, model_build: 'm', model_review: 'r', duration_ms: 1000 };
  assert.ok(Number.isFinite(Date.parse(nonIso.timestamp)), 'fixture is Date.parse-able but not ISO');
  writeRuns(repo, ['{not json', 'null', { verdict: 'PASS', rounds: 1, model_build: 'm', model_review: 'r' }, nonIso, ...dated]);

  const week = JSON.parse(cli('kaizen', repo, '--days', '7', '--json').stdout);
  assert.equal(week.malformed_lines, 2);
  assert.equal(week.total_runs, 8);
  assert.equal(week.window_runs, 6, 'undated legacy run and non-ISO run skipped in windowed mode');
  assert.equal(week.models.builder[0].runs, 6);

  const all = cli('kaizen', repo, '--all', '--json');
  assert.equal(all.status, 0, all.stderr);
  const a = JSON.parse(all.stdout);
  assert.equal(a.window, 'all');
  assert.equal(a.window_runs, 8, '--all includes the undated legacy + non-ISO runs in totals');
  assert.equal(a.models.builder[0].runs, 8);
  assert.equal(a.models.builder[0].round1_pass, 5);
  assert.ok(
    a.drift_alerts.includes('builder (m): whole-run Round-1 pass rate dropped 100% → 0% (3 older vs 3 recent runs)'),
    'only the 6 dated runs drive chronological drift: ' + JSON.stringify(a.drift_alerts),
  );
  assert.deepEqual(a.repeated_patterns, [], 'unique blockers are never promoted');
});

test('kaizen: model scorecard, skipped-review isolation, and both drift alerts with whole-run labels', () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const runs = [0, 1, 2, 3, 4, 5].map((i) => ({
    timestamp: iso(nowMs - DAY + i * 60_000),
    model_build: 'b1',
    model_review: 'r1',
    verdict: i < 3 ? 'PASS' : 'NEEDS_DAVID',
    rounds: i < 3 ? 1 : 2,
    duration_ms: i < 3 ? 1000 : 3000,
    issue: i < 3 ? null : 'reviewer error (exit 1, no parseable VERDICT) — treated as FAIL',
  }));
  // Skipped-review runs: newest of all, same reviewer model — must never count against r1.
  runs.push(
    { timestamp: iso(nowMs - 1000), model_build: 'b2', model_review: 'r1', verdict: 'BUILDER_ERROR', rounds: 1, duration_ms: 50, issue: 'builder failed (exit 1): boom' },
    { timestamp: iso(nowMs - 500), model_build: 'b2', model_review: 'r1', verdict: 'NEEDS_DAVID', rounds: 1, duration_ms: 60, issue: 'local verification failed (test cmd); reviewer skipped' },
    // Unknown participation: legacy NEEDS_DAVID with failed tests and no issue text, and a pre-review snapshot error.
    { timestamp: iso(nowMs - 400), model_build: 'b2', model_review: 'r1', verdict: 'NEEDS_DAVID', rounds: 2, duration_ms: 70, tests_passed: false, issue: null },
    { timestamp: iso(nowMs - 300), model_build: 'b2', model_review: 'r1', verdict: 'SNAPSHOT_ERROR', rounds: 1, duration_ms: 80, issue: 'incomplete tamper snapshot — git status failed', reviewed_hash: null },
  );
  writeRuns(repo, runs);
  const report = analyzeKaizen(repo, { nowMs });
  assert.equal(report.window_runs, 10);
  assert.deepEqual(report.models.builder.map((r) => [r.model, r.runs]), [['b1', 6], ['b2', 4]]);
  const b1 = report.models.builder[0];
  assert.deepEqual(
    { pass: b1.pass, round1_pass: b1.round1_pass, round1_rate: b1.round1_rate, hard_stops: b1.hard_stops, median_duration_ms: b1.median_duration_ms },
    { pass: 3, round1_pass: 3, round1_rate: 50, hard_stops: 3, median_duration_ms: 2000 },
  );
  assert.equal(report.models.builder[1].median_duration_ms, 65);
  assert.equal(report.models.reviewer.length, 1);
  assert.equal(report.models.reviewer[0].model, 'r1');
  assert.equal(report.models.reviewer[0].runs, 6, 'skipped / unknown-participation runs excluded from reviewer stats');
  assert.equal(report.models.reviewer[0].hard_stops, 3);
  for (const r of runs.slice(6)) assert.equal(isReviewSkipped(r), true, JSON.stringify(r));
  assert.equal(isReviewSkipped({ verdict: 'PR_ERROR', issue: 'git push failed: rejected' }), false, 'post-PASS PR error was reviewed');
  assert.equal(isReviewSkipped({ verdict: 'NEEDS_DAVID', issue: 'reviewer FAIL: x' }), false);
  assert.deepEqual(report.drift_alerts, [
    'builder (b1): whole-run Round-1 pass rate dropped 100% → 0% (3 older vs 3 recent runs)',
    'builder (b1): end-to-end median duration jumped 1.0s → 3.0s',
    'reviewer (r1): whole-run Round-1 pass rate dropped 100% → 0% (3 older vs 3 recent runs)',
    'reviewer (r1): end-to-end median duration jumped 1.0s → 3.0s',
  ]);
  const text = formatKaizenReport(report);
  assert.match(text, /whole-run outcomes; end-to-end run duration/);
  assert.match(text, /4 stopped at Step 1–2/);
  assert.match(text, /6 passed local tests → sent to Reviewer/);
  assert.match(text, /b1 → r1/);
});

test('kaizen: repeated mistake radar clusters 2× patterns (different line refs) and never promotes 1-off failures', () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const mk = (i, verdict, issue) => ({ timestamp: iso(nowMs - i * 3600_000), model_build: 'b', model_review: 'r', verdict, rounds: 1, duration_ms: 10, issue });
  writeRuns(repo, [
    mk(1, 'NEEDS_DAVID', 'local verification failed (test cmd); reviewer skipped'),
    mk(2, 'NEEDS_DAVID', 'local verification failed (test cmd); reviewer skipped'),
    mk(3, 'NEEDS_DAVID', 'reviewer FAIL: 1. **Missing symlink guard** in `lib/foo.mjs:12` before read'),
    mk(4, 'NEEDS_DAVID', 'reviewer FAIL: 1. **Missing symlink guard** in `lib/foo.mjs:48` before read'),
    mk(5, 'PR_ERROR', 'git push failed: rejected'),
    mk(6, 'PASS', null),
    // Two distinct 1-off blockers that differ only by a dotted field name — must NOT collapse into one pattern.
    mk(7, 'NEEDS_DAVID', 'reviewer FAIL: 1. Missing validation in `order.id` for `lib/api.mjs:10`'),
    mk(8, 'NEEDS_DAVID', 'reviewer FAIL: 1. Missing validation in `user.email` for `lib/api.mjs:10`'),
    // Identical blockers citing an extensionless file at different line numbers must cluster into count 2.
    mk(9, 'NEEDS_DAVID', 'reviewer FAIL: 1. Missing target in Makefile:12'),
    mk(10, 'NEEDS_DAVID', 'reviewer FAIL: 1. Missing target in Makefile:35'),
    // Distinct 1-off blockers with ordinary slash-separated words must NOT collapse into one pattern.
    mk(11, 'NEEDS_DAVID', 'reviewer FAIL: 1. Dropped read/write permissions'),
    mk(12, 'NEEDS_DAVID', 'reviewer FAIL: 1. Dropped start/stop permissions'),
  ]);
  const { repeated_patterns: pats } = analyzeKaizen(repo, { nowMs });
  assert.deepEqual(pats.map((p) => [p.key, p.count]), [
    ['local_test_failure', 2],
    ['reviewer_fail:missing symlink guard in before read', 2],
    ['reviewer_fail:missing target in makefile', 2],
  ]);
  assert.equal(pats[0].label, 'Local test command failed');
  assert.match(pats[1].label, /^Reviewer FAIL: Missing symlink guard/);
  assert.equal(pats[0].suggestion, 'Promote to an architecture/test/lint guard first (prose rule in CLAUDE.md last)');
  // Each pattern carries its own failing runs (newest first, max 10) with a clean 1-line root cause.
  assert.deepEqual(pats.map((p) => p.runs.length), [2, 2, 2]);
  for (const p of pats) {
    assert.ok(Date.parse(p.runs[0].timestamp) >= Date.parse(p.runs[1].timestamp), `${p.key} newest first`);
    for (const x of p.runs) assert.ok(typeof x.summary === 'string' && x.summary.length > 0 && x.summary.length <= 140 && !x.summary.includes('\n'));
  }
  assert.match(pats[1].runs[0].summary, /^reviewer FAIL: 1\. \*\*Missing symlink guard\*\*/);
  assert.ok(!pats.some((p) => /missing validation/.test(p.key)), 'order.id vs user.email stay distinct 1-offs');
  assert.ok(!pats.some((p) => /dropped/.test(p.key)), 'read/write vs start/stop stay distinct 1-offs');
  assert.notEqual(classifyRun(mk(7, 'NEEDS_DAVID', 'reviewer FAIL: Missing validation in order.id')).key,
    classifyRun(mk(8, 'NEEDS_DAVID', 'reviewer FAIL: Missing validation in user.email')).key);
  assert.notEqual(classifyRun(mk(11, 'NEEDS_DAVID', 'reviewer FAIL: 1. Dropped read/write permissions')).key,
    classifyRun(mk(12, 'NEEDS_DAVID', 'reviewer FAIL: 1. Dropped start/stop permissions')).key);
});

test('kaizen: 30-day prune check flags clean stale custom rules, skips locally edited files and placeholder slots', () => {
  const { base, repo } = freshRepo();
  const env = gitEnv(base);
  const g = (args, extraEnv = {}) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...env, ...extraEnv } });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const custom = '\n<!-- PROJECT-SPECIFIC -->\n- Always run the data validator before merge.\n<!-- /PROJECT-SPECIFIC -->\n';
  for (const f of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']) fs.appendFileSync(path.join(repo, f), custom);
  const old = new Date(Date.now() - 45 * DAY).toISOString();
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init'], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });
  fs.appendFileSync(path.join(repo, 'CLAUDE.md'), '\nunstaged tweak\n');
  fs.appendFileSync(path.join(repo, 'GEMINI.md'), '\nstaged tweak\n');
  g(['add', 'GEMINI.md']);

  const res = cli('kaizen', repo, '--json');
  assert.equal(res.status, 0, res.stderr);
  const pc = JSON.parse(res.stdout).prune_check;
  assert.equal(pc.custom_rule_blocks, 3, 'placeholder slot in AGENTS.md is not counted');
  assert.equal(pc.stale_custom_files.length, 1, JSON.stringify(pc.stale_custom_files));
  assert.equal(pc.stale_custom_files[0].file, 'AGENTS.md');
  assert.equal(pc.stale_custom_files[0].custom_blocks, 1);
  assert.ok(pc.stale_custom_files[0].age_days >= 44);
  assert.deepEqual(pc.warnings, []);

  const human = cli('kaizen', repo);
  assert.match(human.stdout, /Stale: AGENTS\.md — 1 custom block\(s\), untouched \d+ days/);

  const bad = freshRepo().repo;
  fs.appendFileSync(path.join(bad, 'PROFILE.md'), '\n<!-- PROJECT-SPECIFIC -->\nunclosed rule\n');
  const badRes = cli('kaizen', bad, '--json');
  assert.equal(badRes.status, 0, badRes.stderr);
  const warnings = JSON.parse(badRes.stdout).prune_check.warnings;
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /PROFILE\.md: unclosed <!-- PROJECT-SPECIFIC -->/);
});

test('kaizen: symlinks and bad arguments fail closed with exit 1 + clear ERROR', () => {
  const { base, repo } = freshRepo();
  const link = path.join(base, 'link');
  fs.symlinkSync(repo, link);
  const cases = [
    [[link], /target is a symlink/],
    [[path.join(base, 'nope')], /target is not a directory/],
    [[repo, '--days', '3', '--all'], /--days and --all cannot be combined\./],
    [[repo, '--days', '0'], /--days must be an integer 1\.\.3650/],
    [[repo, '--days', 'abc'], /--days must be an integer 1\.\.3650/],
    [[repo, '--days', '3651'], /--days must be an integer 1\.\.3650/],
    [[repo, 'extra'], /kaizen takes at most one \[target-dir\]\. See --help\./],
    [[repo, '--bogus'], /Unknown option/],
  ];
  for (const [args, re] of cases) {
    const r = cli('kaizen', ...args);
    assert.equal(r.status, 1, `${args.join(' ')} → ${r.stdout}`);
    assert.match(r.stderr, /^ERROR {2}/);
    assert.match(r.stderr, re);
  }

  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside);
  const hRepo = freshRepo().repo;
  fs.symlinkSync(outside, path.join(hRepo, '.handoff'));
  const h = cli('kaizen', hRepo);
  assert.equal(h.status, 1);
  assert.match(h.stderr, /refusing to use symlinked \.handoff\//);

  const lRepo = freshRepo().repo;
  fs.mkdirSync(path.join(lRepo, '.handoff'));
  fs.writeFileSync(path.join(outside, 'runs.jsonl'), '{}\n');
  fs.symlinkSync(path.join(outside, 'runs.jsonl'), path.join(lRepo, '.handoff', 'runs.jsonl'));
  const l = cli('kaizen', lRepo);
  assert.equal(l.status, 1);
  assert.match(l.stderr, /refusing to use symlinked runs\.jsonl/);

  const dRepo = freshRepo().repo;
  fs.mkdirSync(path.join(dRepo, '.handoff', 'runs.jsonl'), { recursive: true });
  const d = cli('kaizen', dRepo);
  assert.equal(d.status, 1);
  assert.match(d.stderr, /runs\.jsonl is not a regular file/);

  const pRepo = freshRepo().repo;
  fs.mkdirSync(path.join(pRepo, '.handoff'));
  fs.writeFileSync(path.join(outside, 'plan-reviews.jsonl'), '{}\n');
  fs.symlinkSync(path.join(outside, 'plan-reviews.jsonl'), path.join(pRepo, '.handoff', 'plan-reviews.jsonl'));
  const p = cli('kaizen', pRepo);
  assert.equal(p.status, 1);
  assert.match(p.stderr, /refusing to read symlinked plan-reviews\.jsonl/);
});

test('kaizen: Planner summary (plan-reviews.jsonl), Gear/Reviewer counts, 4-column tables, and Quick Guide', async () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  writeRuns(repo, [
    { timestamp: iso(nowMs - DAY), model_build: null, model_review: 'gpt-6.2-astra', verdict: 'PASS', rounds: 1, duration_ms: 2000, queue_id: null },
    { timestamp: iso(nowMs - 2 * DAY), model_build: 'opus-5.5', model_review: 'gpt-6.2-astra', verdict: 'NEEDS_DAVID', rounds: 2, duration_ms: 4000, queue_id: 'q1', issue: 'reviewer FAIL: 1. Bug' },
    { timestamp: iso(nowMs - 3 * DAY), model_build: 'opus-5.5', model_review: 'gpt-6.2-astra', verdict: 'BUILDER_ERROR', rounds: 1, duration_ms: 500, queue_id: null, issue: 'builder failed' },
  ]);
  fs.writeFileSync(
    path.join(repo, '.handoff', 'plan-reviews.jsonl'),
    [
      JSON.stringify({ timestamp: iso(nowMs - DAY), verdict: 'APPROVE', blockers: [], model_review: 'gpt-6.3-astra' }),
      JSON.stringify({ timestamp: iso(nowMs - 2 * DAY), verdict: 'REVISE', blockers: ['Trap A', 'Trap B', 'Trap C'], model_review: 'gpt-6.3-astra' }),
      JSON.stringify({ timestamp: iso(nowMs - 3 * DAY), verdict: 'PLAN_REVIEW_ERROR', blockers: [] }),
      JSON.stringify({ timestamp: iso(nowMs - 4 * DAY), verdict: 'REVISE', blockers: ['Trap D'], model_review: 'gpt-6.2-astra' }),
      JSON.stringify({ timestamp: iso(nowMs - 20 * DAY), verdict: 'REVISE', blockers: ['Old Trap'], model_review: 'old-model' }),
    ].join('\n') + '\n',
  );
  const report = analyzeKaizen(repo, { nowMs, days: 7 });
  assert.deepEqual(report.gear_counts, { gear1: 2, queue: 1 });
  assert.deepEqual(report.review_counts, { reviewed: 2, skipped_before_review: 1 });
  assert.deepEqual(report.funnel, {
    started: 3, stopped_before_review: 1, reached_reviewer: 2, approved: 1, approved_try1: 1, approved_try2_plus: 0, post_review_failed: 0, refused_by_reviewer: 0, caught_by_reviewer: 1,
  });
  assert.doesNotMatch(formatKaizenReport(report), /then a git\/PR\/guard step failed/, 'post-review line hidden when 0');
  assert.deepEqual(report.planner, {
    total_reviews: 4, approved: 1, revised: 2, errors: 1, traps_caught: 4, malformed_lines: 0,
    // Per recorded plan reviewer, most reviews first (ties by name); the out-of-window 'old-model' never appears.
    by_model: [
      { model: 'gpt-6.3-astra', reviews: 2, approved: 1, revised: 1, errors: 0, blockers: 3 },
      { model: '(not recorded)', reviews: 1, approved: 0, revised: 0, errors: 1, blockers: 0 },
      { model: 'gpt-6.2-astra', reviews: 1, approved: 0, revised: 1, errors: 0, blockers: 1 },
    ],
  });
  const asyncReport = await analyzeKaizenAsync(repo, { nowMs, days: 7 });
  assert.equal(JSON.stringify(asyncReport.planner), JSON.stringify(report.planner), 'sync/async planner parity, byte for byte');
  const text = formatKaizenReport(report);
  assert.match(text, /3 of 3 logged job\(s\) \(2 Gear 1 · 1 Queue\)/);
  assert.match(text, /4 plan\(s\) audited · 1 approved cleanly · 2 revised \(4 pre-build trap\(s\) caught\) · 1 error\(s\)/);
  assert.match(text, /1 stopped at Step 1–2 \(Builder crashed or local tests failed — saved Reviewer tokens\)/);
  assert.match(text, /2 passed local tests → sent to Reviewer/);
  assert.match(text, /PAIRING\s+REVIEWED\s+APPROVED\s+1ST TRY\s+CAUGHT\s+TYPICAL TIME/);
  assert.match(text, /\(not recorded\) → gpt-6\.2-astra/);
  assert.match(text, /claude-opus-5-5 → gpt-6\.2-astra/);
  assert.match(text, /Quick Guide/);
  assert.match(text, /lock ONE strict Reviewer/);
  assert.match(text, /Buffered gardening: park non-urgent friction notes in \.handoff\/garden\.md .*Weekly Kaizen/);
  assert.equal(fs.existsSync(path.join(repo, '.handoff', 'garden.md')), false, 'the gardening hint never creates .handoff/garden.md');
});

test('classifyRun: local watchdog timeout → local_timeout (reviewer skipped); NEEDS_HUMAN + legacy NEEDS_DAVID empty-issue → legacy_stop', () => {
  const timeout = { verdict: 'NEEDS_HUMAN', issue: 'local verification timed out after 2000ms (test cmd) — killed by watchdog; reviewer skipped' };
  assert.deepEqual(classifyRun(timeout), { key: 'local_timeout', label: 'Local check / test watchdog timeout' });
  assert.equal(isReviewSkipped(timeout), true);
  const both = { verdict: 'NEEDS_HUMAN', issue: 'local verification timed out after 5m (project000 check + test cmd) — killed by watchdog; reviewer skipped' };
  assert.equal(classifyRun(both).key, 'local_timeout');
  for (const verdict of ['NEEDS_HUMAN', 'NEEDS_DAVID']) {
    assert.equal(classifyRun({ verdict, issue: '' }).key, 'legacy_stop', verdict);
    assert.equal(classifyRun({ verdict, issue: 'local verification failed (test cmd); reviewer skipped' }).key, 'local_test_failure', verdict);
  }
});

test('kaizen: post-PASS PR_ERROR / guard failures never inflate CAUGHT; REVIEWER_ERROR is skipped-before-review', () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const mk = (i, verdict, issue, extra = {}) => ({
    timestamp: iso(nowMs - i * 3600_000), model_build: 'b', model_review: 'r', verdict, rounds: 1, duration_ms: 10, issue, ...extra,
  });
  writeRuns(repo, [
    mk(1, 'PASS', null),
    mk(2, 'PR_ERROR', 'git push failed: rejected', { reviewed_hash: 'abc' }),
    mk(3, 'APPROVED_STATE_CHANGED', 'committed tree differs from approved bytes', { reviewed_hash: 'def' }),
    mk(4, 'NEEDS_HUMAN', 'reviewer FAIL: 1. Real bug'),
    mk(5, 'REVIEWER_ERROR', 'reviewer error (exit 1, no parseable VERDICT): model_not_found'),
  ]);
  const report = analyzeKaizen(repo, { nowMs });
  assert.deepEqual(report.funnel, {
    started: 5, stopped_before_review: 1, reached_reviewer: 4, approved: 1, approved_try1: 1, approved_try2_plus: 0, post_review_failed: 2, refused_by_reviewer: 0, caught_by_reviewer: 1,
  });
  assert.equal(report.pairings[0].hard_stops, 1, 'CAUGHT counts only the genuine reviewer FAIL');
  assert.equal(report.pairings[0].pass, 1);
  assert.equal(report.models.reviewer[0].hard_stops, 1);
  assert.equal(isReviewSkipped({ verdict: 'REVIEWER_ERROR', issue: 'reviewer error (exit 1)' }), true);
  assert.deepEqual(classifyRun({ verdict: 'REVIEWER_ERROR', issue: 'anything' }), { key: 'reviewer_error', label: 'Reviewer CLI / model error' });
  const text = formatKaizenReport(report);
  assert.match(text, /2 APPROVED, then a git\/PR\/guard step failed \(not a Reviewer catch\)/);
  assert.match(text, /1 CAUGHT & STOPPED by Reviewer/);
});

// ── Brick H1 — GPT-6.3 Astra hardening ─────────────────────────────────────────────────────────────────────────────

test('classifyRun / isReviewSkipped: BRANCH_INTEGRITY_FAILED and QUEUE_BRIEF_CHANGED are integrity hard-stops, never Reviewer outcomes', () => {
  const moved = { verdict: 'BRANCH_INTEGRITY_FAILED', issue: 'HEAD/branch moved during run: expected feat/x, found main' };
  assert.deepEqual(classifyRun(moved), { key: 'branch_integrity', label: 'Branch / HEAD integrity violation' });
  assert.equal(isReviewSkipped(moved), true);
  assert.equal(isReviewSkipped({ verdict: 'BRANCH_INTEGRITY_FAILED', issue: '', reviewed_hash: 'abc' }), true, 'never credited to the Reviewer, even post-review');
  const changed = { verdict: 'QUEUE_BRIEF_CHANGED', issue: 'queued brief changed since queue preflight (SHA-256 mismatch) — refusing to parse or run it: /q/b.md' };
  assert.deepEqual(classifyRun(changed), { key: 'queue_brief_changed', label: 'Queued brief changed after queue preflight' });
  assert.equal(isReviewSkipped(changed), true);
  // A legacy pre-H1 record (NEEDS_HUMAN + the same issue text) keeps its old bucket.
  assert.equal(classifyRun({ verdict: 'NEEDS_HUMAN', issue: moved.issue }).key, 'lock_tests_violation');
});

test("kaizen: Tony Bui's Evidence-Bearing Renewal Rule — a bare custom block is flagged even when freshly edited; a PR/incident ref or dated trigger/revisit passes", () => {
  for (const ok of [
    '- Never deploy on Fridays (PR #42).',
    '- Added after incident 7.',
    '- See Issue #123 for context.',
    '- Evidence: 2026-11-30 postmortem.',
    '- Cache the fixtures.\n- Trigger: flaky CI on 2026-12-01',
    '- Revisit: 2027-01-15 after the load test.',
  ]) assert.equal(hasRenewalEvidence(ok), true, ok);
  for (const bare of [
    '- Always run the data validator before merge.',
    '- Still relevant.',
    '- Still relevant as of 2026-12-01.', // a date without an evidence / trigger / revisit label
    '- PR 42 taught us this.', // no `#` → not a reference
    '- Revisit: soon.', // label without an ISO date
    '- Revisit:\n- 2027-01-15', // date on a different line than its label
    '',
  ]) assert.equal(hasRenewalEvidence(bare), false, bare);
  assert.equal(hasRenewalEvidence(undefined), false);

  const { base, repo } = freshRepo();
  assert.deepEqual(analyzeKaizen(repo).prune_check.unverified_custom_files, [], 'the default placeholder slot needs no evidence');
  const block = (...lines) => `\n<!-- PROJECT-SPECIFIC -->\n${lines.join('\n')}\n<!-- /PROJECT-SPECIFIC -->\n`;
  fs.appendFileSync(path.join(repo, 'AGENTS.md'), block('- Always run the data validator before merge.', '- Still relevant.'));
  fs.appendFileSync(path.join(repo, 'CLAUDE.md'), block('- Never deploy on Fridays (PR #42).'));
  fs.appendFileSync(path.join(repo, 'GEMINI.md'), block('- Cache the fixtures.', '- Revisit: 2027-01-15 after the next load test.'));
  fs.appendFileSync(path.join(repo, 'PROFILE.md'), block('- Incident 7: never skip the dry run.') + block('- Prefer short answers.'));
  const env = gitEnv(base);
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '-m', 'init']]) {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  }

  // Committed seconds ago: nothing is stale, yet the bare blocks are still flagged (one entry per file, counting bare blocks only).
  const expected = [{ file: 'AGENTS.md', custom_blocks: 1 }, { file: 'PROFILE.md', custom_blocks: 1 }];
  const pc = analyzeKaizen(repo).prune_check;
  assert.equal(pc.custom_rule_blocks, 5);
  assert.deepEqual(pc.stale_custom_files, []);
  assert.deepEqual(pc.unverified_custom_files, expected);
  const res = cli('kaizen', repo, '--json');
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).prune_check.unverified_custom_files, expected);

  const text = formatKaizenReport(analyzeKaizen(repo));
  assert.ok(text.includes('  ⚠ Renewal evidence missing (AGENTS.md): add a PR/incident ref or dated trigger/revisit (YYYY-MM-DD) — bare "still relevant" edits do not reset the 30-day clock.'), text);
  assert.match(text, /Renewal evidence missing \(PROFILE\.md\)/);
  assert.doesNotMatch(text, /Renewal evidence missing \((?:CLAUDE|GEMINI)\.md\)/);

  // A bare "still relevant" touch-up changes nothing; a dated trigger (or PR / incident ref) clears the warning.
  const agents = path.join(repo, 'AGENTS.md');
  fs.writeFileSync(agents, fs.readFileSync(agents, 'utf8').replace('- Still relevant.', '- Still relevant, reviewed again.'));
  assert.deepEqual(analyzeKaizen(repo).prune_check.unverified_custom_files, expected, 'a bare edit is not evidence');
  fs.writeFileSync(agents, fs.readFileSync(agents, 'utf8').replace('- Still relevant, reviewed again.', '- Trigger: 2026-12-01 validator outage.'));
  assert.deepEqual(analyzeKaizen(repo).prune_check.unverified_custom_files, [{ file: 'PROFILE.md', custom_blocks: 1 }]);
  assert.doesNotMatch(formatKaizenReport(analyzeKaizen(repo)), /Renewal evidence missing \(AGENTS\.md\)/);
});

test('kaizen: Tier 3 Milestone Audit counter — N / 15 commits since the last dual-vendor sweep, ⚠ DUE at ≥ 15, reset by an audit commit or audits.jsonl', () => {
  const { base, repo } = freshRepo();
  // No Git history yet → the counter is simply unavailable (never an error).
  assert.equal(analyzeKaizen(repo).milestone_audit, null);
  assert.match(formatKaizenReport(analyzeKaizen(repo)), /\nMilestone Audit \(Tier 3\)\n {2}Not available \(no countable Git history in this target\)\.\n/);

  const env = gitEnv(base);
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (msg) => g(['commit', '-q', '--allow-empty', '-m', msg]);
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init']);
  for (let i = 0; i < 13; i++) commit(`chore ${i}`); // 14 commits total, never audited
  assert.deepEqual(analyzeKaizen(repo).milestone_audit, { commits: 14, threshold: 15, due: false, last_audit: null });
  assert.match(formatKaizenReport(analyzeKaizen(repo)), /\nMilestone Audit \(Tier 3\)\n {2}14 \/ 15 commits since last dual-vendor sweep\n/);

  commit('chore 13'); // 15 total
  const json = cli('kaizen', repo, '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).milestone_audit, { commits: 15, threshold: 15, due: true, last_audit: null });
  const human = cli('kaizen', repo);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^Milestone Audit \(Tier 3\)\n {2}15 \/ 15 commits since last dual-vendor sweep {2}⚠ DUE/m);

  // An audit commit resets the counter (matched case-insensitively, P000-v2-010 included).
  commit('docs: milestone audit sweep (p000-v2-010)');
  // last_audit names the anchor that was really counted from (short SHA, subject, committer date).
  const anchorOf = (rev, source) => ({ source, sha: g(['rev-parse', '--short', rev]), subject: g(['log', '-1', '--format=%s', rev]), date: new Date(g(['log', '-1', '--format=%cI', rev])).toISOString() });
  assert.deepEqual(analyzeKaizen(repo).milestone_audit, { commits: 0, threshold: 15, due: false, last_audit: anchorOf('HEAD', 'commit') });
  assert.equal(analyzeKaizen(repo).milestone_audit.last_audit.subject, 'docs: milestone audit sweep (p000-v2-010)');
  commit('post 0');
  commit('post 1');
  commit('post 2');
  assert.equal(analyzeKaizen(repo).milestone_audit.commits, 3);

  // The newest .handoff/audits.jsonl entry wins over commit-message history.
  fs.mkdirSync(path.join(repo, '.handoff'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.handoff', 'audits.jsonl'), `${JSON.stringify({ commit: g(['rev-parse', 'HEAD~1']), models: ['astra', 'fable-5.2'] })}\n`);
  assert.deepEqual(analyzeKaizen(repo).milestone_audit, { commits: 1, threshold: 15, due: false, last_audit: anchorOf('HEAD~1', 'audits.jsonl') });
});

test('analyzeKaizenAsync: identical report to analyzeKaizen (no repo, stale custom rules, audits, every window) and honors the injected env', async () => {
  const nowMs = Date.now();
  const same = async (target, opts = {}) => {
    const a = await analyzeKaizenAsync(target, { nowMs, ...opts });
    assert.deepEqual(a, analyzeKaizen(target, { nowMs, ...opts }), `${target} ${JSON.stringify(opts)}`);
    return a;
  };
  // Not a Git repo at all.
  const bare = freshRepo().repo;
  assert.equal((await same(bare)).milestone_audit, null);

  // Real history: stale custom rule (AGENTS.md), unstaged + staged edits, receipts, plan reviews, an audit entry.
  const { base, repo } = freshRepo();
  const env = gitEnv(base);
  const g = (args, extraEnv = {}) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...env, ...extraEnv } });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const custom = '\n<!-- PROJECT-SPECIFIC -->\n- Always run the data validator before merge.\n<!-- /PROJECT-SPECIFIC -->\n';
  for (const f of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']) fs.appendFileSync(path.join(repo, f), custom);
  const old = new Date(nowMs - 45 * DAY).toISOString();
  g(['init', '-q', '-b', 'main']);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init'], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });
  for (let i = 0; i < 3; i++) g(['commit', '-q', '--allow-empty', '-m', `chore ${i}`]);
  fs.appendFileSync(path.join(repo, 'CLAUDE.md'), '\nunstaged tweak\n');
  fs.appendFileSync(path.join(repo, 'GEMINI.md'), '\nstaged tweak\n');
  g(['add', 'GEMINI.md']);
  writeRuns(repo, [
    { timestamp: iso(nowMs - 2 * DAY), branch: 'feat/a', verdict: 'PASS', rounds: 1, model_build: 'b', model_review: 'r', duration_ms: 1000 },
    { timestamp: iso(nowMs - 20 * DAY), branch: 'feat/b', verdict: 'NEEDS_HUMAN', rounds: 2, issue: 'reviewer FAIL: x', model_build: 'b', model_review: 'r' },
    { timestamp: iso(nowMs - 25 * DAY), branch: 'feat/c', verdict: 'NEEDS_HUMAN', rounds: 2, issue: 'reviewer FAIL: x', model_build: 'b', model_review: 'r' },
    'not json',
  ]);
  fs.writeFileSync(path.join(repo, '.handoff', 'plan-reviews.jsonl'), `${JSON.stringify({ timestamp: iso(nowMs - DAY), verdict: 'REVISE', blockers: ['x'] })}\n`);
  for (const opts of [{}, { days: 30 }, { all: true }, { staleDays: 10 }]) {
    const a = await same(repo, { env, ...opts });
    assert.deepEqual(a.prune_check.stale_custom_files.map((s) => s.file), ['AGENTS.md']);
    assert.deepEqual(a.milestone_audit, { commits: 4, threshold: 15, due: false, last_audit: null });
  }
  assert.equal((await same(repo, { env })).window_runs, 1);
  const allTime = await same(repo, { env, all: true });
  assert.equal(allTime.window_runs, 3);
  // Repeated-pattern drill-down rows are identical in both analyzers, newest first.
  assert.deepEqual(allTime.repeated_patterns.map((p) => p.runs.map((x) => x.branch)), [['feat/b', 'feat/c']]);
  assert.deepEqual(allTime.repeated_patterns[0].runs[0], { timestamp: iso(nowMs - 20 * DAY), branch: 'feat/b', title: null, verdict: 'NEEDS_HUMAN', summary: 'reviewer FAIL: x' });
  fs.writeFileSync(path.join(repo, '.handoff', 'audits.jsonl'), `${JSON.stringify({ commit: g(['rev-parse', 'HEAD~1']) })}\n`);
  const audited = await same(repo, { env });
  assert.equal(audited.milestone_audit.commits, 1);
  assert.deepEqual(audited.milestone_audit.last_audit, { source: 'audits.jsonl', sha: g(['rev-parse', '--short', 'HEAD~1']), subject: 'chore 1', date: new Date(g(['log', '-1', '--format=%cI', 'HEAD~1'])).toISOString() });

  // Injected env: with no usable `git` on PATH, both variants degrade the same way instead of using the host git.
  const noGit = { ...env, PATH: path.join(base, 'empty-bin') };
  fs.mkdirSync(noGit.PATH);
  const blind = await same(repo, { env: noGit });
  assert.equal(blind.milestone_audit, null);
  assert.deepEqual(blind.prune_check.stale_custom_files, []);
  assert.equal(blind.prune_check.custom_rule_blocks, 3, 'disk-only facts still reported');
});

test('[Brick D] wilsonInterval: textbook checkpoints, small-sample honesty, and fail-safe null on invalid input', () => {
  assert.equal(WILSON_Z_95, 1.959963984540054);
  const zero = wilsonInterval(0, 10);
  assert.equal(zero.low, 0);
  assert.ok(zero.high >= 0.277 && zero.high <= 0.278, String(zero.high));
  assert.equal(zero.n, 10);
  const all = wilsonInterval(10, 10);
  assert.ok(all.low >= 0.722 && all.low <= 0.723, String(all.low));
  assert.equal(all.high, 1);
  const half = wilsonInterval(50, 100);
  assert.ok(half.low >= 0.403 && half.low <= 0.405, String(half.low));
  assert.ok(half.high >= 0.595 && half.high <= 0.597, String(half.high));
  assert.equal(half.center_pct, 50);
  const three = wilsonInterval(3, 3);
  assert.equal(three.low_pct, 44, '3/3 is not "100% reliable": the honest lower bound is 44%');
  assert.equal(three.high_pct, 100);
  // A wider z widens the interval (non-tautological: the default really is 95%).
  assert.ok(wilsonInterval(5, 10, 2.5758).low < wilsonInterval(5, 10).low);
  const bad = [[0, 0], [-1, 5], [6, 5], [NaN, 5], [1, NaN], [1.5, 5], [1, 5.5], [1, 5, 1e155], [1, 5, 11], [1, 5, 0], [1, 5, -1], [1, 5, Infinity], [1, 5, '2'], ['1', 5]];
  for (const [s, n, z] of bad) assert.equal(wilsonInterval(s, n, z), null, JSON.stringify([s, n, z]));
});

test('[Brick D] detectCusumDrift: steady stream, 1-off blip immunity + decay, exact step-drop alarm, min-run guard', () => {
  assert.deepEqual([CUSUM_MIN_RUNS, CUSUM_MIN_BASELINE, CUSUM_DEFAULT_K, CUSUM_DEFAULT_H], [6, 3, 0.1, 2.0]);
  const steady = detectCusumDrift(Array(10).fill(1));
  assert.equal(steady.triggered, false);
  assert.equal(steady.cusum_max, 0);
  assert.equal(steady.alarm_index, null);

  const blip = detectCusumDrift([1, 1, 1, 1, 0, 1, 1, 1, 1]);
  assert.equal(blip.triggered, false);
  assert.equal(blip.cusum_max, 0.9);
  assert.equal(blip.threshold, 2);
  const longTail = detectCusumDrift([1, 1, 1, 1, 0, ...Array(9).fill(1)]);
  assert.equal(longTail.triggered, false);
  assert.equal(longTail.cusum_max, 0.9);
  // Decay proof: after a blip and 9 passes S is back at 0, so a later real drop needs 3 straight failures (index 18), not 2 (index 17).
  const decayed = detectCusumDrift([...Array(6).fill(1), 0, ...Array(9).fill(1), 0, 0, 0]);
  assert.equal(decayed.baseline_runs, 6);
  assert.equal(decayed.alarm_index, 18);
  assert.equal(decayed.cusum_max, 2.7);
  // Two adjacent failures still stay under the threshold.
  assert.equal(detectCusumDrift([1, 1, 1, 1, 0, 0, 1, 1, 1]).triggered, false);

  const step = detectCusumDrift([1, 1, 1, 1, 0, 0, 0, 0]);
  assert.deepEqual(step, {
    triggered: true, runs: 8, baseline_runs: 3, baseline_rate: 1, recent_rate: 0.2,
    cusum_max: 3.6, threshold: 2, allowance: 0.1, alarm_index: 6,
  });

  const tooFew = detectCusumDrift([1, 1, 0, 0, 0]);
  assert.equal(tooFew.triggered, false);
  assert.equal(tooFew.baseline_runs, 0);
  assert.equal(tooFew.baseline_rate, null);
  assert.equal(tooFew.alarm_index, null);
  // Strict coercion: only 1 / true count as a pass.
  assert.equal(detectCusumDrift([true, '1', 1, 'PASS', 2, null, 0, 1]).baseline_rate, 0.6667);
  assert.throws(() => detectCusumDrift('1,1,1'), TypeError);
  assert.throws(() => detectCusumDrift([1], { k: 0 }), TypeError);
  assert.throws(() => detectCusumDrift([1], { h: NaN }), TypeError);
});

test('[Brick D] kaizen: Wilson CIs + CUSUM alerts end to end (chronological ties, undated/skipped exclusion, sync/async parity, report text)', async () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const T = iso(nowMs - DAY);
  const m = { model_build: 'b', model_review: 'r' };
  const pass = (timestamp) => ({ timestamp, ...m, verdict: 'PASS', rounds: 1, duration_ms: 1000 });
  const fail = (timestamp) => ({ timestamp, ...m, verdict: 'NEEDS_HUMAN', rounds: 2, duration_ms: 1000, issue: 'reviewer FAIL: missing guard' });
  const runs = [
    // Seven runs share one timestamp: log order (1,1,1,0,0,0,0) must be preserved.
    pass(T), pass(T), pass(T), fail(T), fail(T), fail(T), fail(T),
    // Logged last but dated earliest: the chronological sort puts it first.
    pass(iso(nowMs - 2 * DAY)),
    // Undated legacy failures: in the window with all: true, never in CUSUM.
    { ...m, verdict: 'NEEDS_HUMAN', rounds: 2, issue: 'reviewer FAIL: x' },
    { ...m, timestamp: 'December 10, 2026', verdict: 'NEEDS_HUMAN', rounds: 2, issue: 'reviewer FAIL: y' },
    // Skipped-review runs on the same reviewer: never part of reviewer CUSUM.
    { timestamp: iso(nowMs - 1000), model_build: 'b2', model_review: 'r', verdict: 'BUILDER_ERROR', rounds: 1, issue: 'builder failed (exit 1): boom' },
    { timestamp: iso(nowMs - 900), model_build: 'b2', model_review: 'r', verdict: 'BUILDER_ERROR', rounds: 1, issue: 'builder failed (exit 1): boom' },
  ];
  writeRuns(repo, runs);
  const report = analyzeKaizen(repo, { nowMs, all: true });
  const asyncReport = await analyzeKaizenAsync(repo, { nowMs, all: true });
  assert.deepEqual(asyncReport.cusum_alerts, report.cusum_alerts);
  assert.deepEqual(asyncReport.pairings, report.pairings);
  assert.deepEqual(asyncReport.models, report.models);
  assert.deepEqual(asyncReport.drift_alerts, report.drift_alerts);

  // Mishandled ties or the late-logged run would fire the alarm at index 5 (raw log order) instead of 6.
  const expected = (seat, model) => ({ seat, model, metric: 'round1_pass', runs: 8, baseline_runs: 3, baseline_pct: 100, recent_pct: 20, cusum_max: 3.6, threshold: 2, allowance: 0.1, alarm_index: 6, alarm_timestamp: T });
  assert.deepEqual(report.cusum_alerts.map(({ message, ...rest }) => rest), [expected('builder', 'b'), expected('reviewer', 'r')]);
  for (const c of report.cusum_alerts) {
    assert.ok(c.message.startsWith(`${c.seat} (${c.model}): CUSUM change-point drift in Round-1 pass rate (100% baseline → 20% recent, S=3.6 ≥ 2)`), c.message);
  }

  // Wilson CIs on every seat row; existing fields untouched.
  const pair = report.pairings.find((p) => p.model === 'b → r');
  assert.equal(pair.runs, 10);
  assert.equal(pair.round1_pass, 4);
  assert.equal(pair.round1_rate, 40);
  assert.deepEqual(pair.round1_ci, wilsonInterval(4, 10));
  assert.deepEqual(pair.pass_ci, wilsonInterval(4, 10));
  for (const row of [...report.pairings, ...report.models.builder, ...report.models.reviewer]) {
    assert.deepEqual(row.round1_ci, wilsonInterval(row.round1_pass, row.runs));
    assert.deepEqual(row.pass_ci, wilsonInterval(row.pass, row.runs));
  }
  assert.ok(report.drift_alerts.every((a) => typeof a === 'string'), 'legacy drift_alerts stay plain strings');

  const text = formatKaizenReport(report);
  assert.match(text, /PAIRING\s+REVIEWED\s+APPROVED\s+1ST TRY\s+CAUGHT\s+TYPICAL TIME/);
  assert.match(text, /b → r\s+10\s+4\s+4 \(40%\)/);
  assert.ok(text.includes(`95% Wilson CI (1st try): b → r ${pair.round1_ci.low_pct}–${pair.round1_ci.high_pct}% (n=10)`), text);
  assert.match(text, /⚠ \[CUSUM\] builder \(b\): CUSUM change-point drift/);
  assert.match(text, /⚠ \[CUSUM\] reviewer \(r\): CUSUM change-point drift/);
  assert.doesNotMatch(text, /None — no model shifted/);
  assert.equal(JSON.parse(JSON.stringify(report)).cusum_alerts.length, 2, 'JSON-serializable');

  // CUSUM-only still suppresses the empty-state line; neither (or a pre-CUSUM report) → empty state.
  const onlyCusum = formatKaizenReport({ ...report, drift_alerts: [] });
  assert.match(onlyCusum, /\[CUSUM\]/);
  assert.doesNotMatch(onlyCusum, /None — no model shifted/);
  assert.match(formatKaizenReport({ ...report, drift_alerts: [], cusum_alerts: [] }), /None — no model shifted/);
  assert.match(formatKaizenReport({ ...report, drift_alerts: [], cusum_alerts: undefined }), /None — no model shifted/);
});

test('[Brick D] kaizen: an isolated 1-off failure never raises a CUSUM alert', () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const outcomes = [1, 1, 1, 1, 0, 1, 1, 1, 1];
  writeRuns(repo, outcomes.map((o, i) => ({
    timestamp: iso(nowMs - DAY + i * 60_000), model_build: 'b', model_review: 'r',
    verdict: o ? 'PASS' : 'NEEDS_HUMAN', rounds: o ? 1 : 2, issue: o ? null : 'reviewer FAIL: one-off',
  })));
  const report = analyzeKaizen(repo, { nowMs });
  assert.deepEqual(report.cusum_alerts, []);
  assert.deepEqual(report.drift_alerts, []);
  assert.match(formatKaizenReport(report), /None — no model shifted/);
});

test('[Brick C1] canonicalModelId: builder alias slugs map to canonical IDs; blanks collapse; prototype keys never resolve', () => {
  assert.equal(canonicalModelId('opus', 'builder'), 'claude-opus-5-5');
  assert.equal(canonicalModelId('fable', 'builder'), 'claude-fable-5-2');
  assert.equal(canonicalModelId(' Fable ', 'builder'), 'claude-fable-5-2');
  assert.equal(canonicalModelId('opus'), 'claude-opus-5-5', 'builder is the default seat');
  assert.equal(canonicalModelId('opus', 'reviewer'), 'opus', 'aliases apply to the builder seat only');
  for (const id of ['claude-opus-5-5', 'claude-fable-5-2', 'sonnet', 'gpt-6.3-astra', 'b', 'r']) assert.equal(canonicalModelId(id, 'builder'), id);
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(canonicalModelId(k, 'builder'), k, `${k} is returned unchanged, never an Object.prototype member`);
  }
  for (const blank of [undefined, null, 42, {}, '', '   ', '(not recorded)', ' (NOT RECORDED) ']) {
    assert.equal(canonicalModelId(blank, 'builder'), '(not recorded)');
    assert.equal(canonicalModelId(blank, 'reviewer'), '(not recorded)');
  }
  assert.equal(canonicalModelId('  r  ', 'reviewer'), 'r');
});

test('[Brick C1] kaizen: "opus" and "claude-opus-5-5" builder logs merge into one row (n, Wilson CI, CUSUM stream) with sync/async parity', async () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const T = iso(nowMs - DAY);
  // Alternate the alias and the canonical ID: this Brick D CUSUM shape only alarms if both halves are ONE stream.
  let k = 0;
  const m = () => { k++; return { model_build: k % 2 ? 'opus' : 'claude-opus-5-5', model_review: k % 3 ? 'r' : ' r ' }; };
  const pass = (timestamp) => ({ timestamp, ...m(), verdict: 'PASS', rounds: 1, duration_ms: 1000 });
  const fail = (timestamp) => ({ timestamp, ...m(), verdict: 'NEEDS_HUMAN', rounds: 2, duration_ms: 1000, issue: 'reviewer FAIL: missing guard' });
  writeRuns(repo, [pass(T), pass(T), pass(T), fail(T), fail(T), fail(T), fail(T), pass(iso(nowMs - 2 * DAY))]);
  fs.writeFileSync(path.join(repo, '.handoff', 'plan-reviews.jsonl'), [
    { timestamp: T, model_review: 'r', verdict: 'APPROVE', blockers: [] },
    { timestamp: T, model_review: '  r ', verdict: 'REVISE', blockers: ['x'] },
    { timestamp: T, model_review: '(not recorded)', verdict: 'APPROVE', blockers: [] },
    { timestamp: T, model_review: '   ', verdict: 'APPROVE', blockers: [] },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  const report = analyzeKaizen(repo, { nowMs, all: true });
  const asyncReport = await analyzeKaizenAsync(repo, { nowMs, all: true });
  for (const key of ['pairings', 'models', 'drift_alerts', 'cusum_alerts', 'planner']) assert.deepEqual(asyncReport[key], report[key], `${key}: sync/async parity`);

  assert.deepEqual(report.pairings.map((p) => p.model), ['claude-opus-5-5 → r']);
  const pair = report.pairings[0];
  assert.equal(pair.runs, 8);
  assert.equal(pair.round1_pass, 4);
  assert.deepEqual(pair.round1_ci, wilsonInterval(4, 8));
  assert.deepEqual(report.models.builder.map((r) => [r.model, r.runs]), [['claude-opus-5-5', 8]]);
  assert.deepEqual(report.models.reviewer.map((r) => [r.model, r.runs]), [['r', 8]]);
  assert.deepEqual(report.cusum_alerts.map((c) => [c.seat, c.model, c.runs]), [['builder', 'claude-opus-5-5', 8], ['reviewer', 'r', 8]]);
  assert.ok(report.drift_alerts.every((a) => !/\(opus\)/.test(a)), 'no drift alert names the bare alias');
  assert.deepEqual(report.planner.by_model.map((r) => [r.model, r.reviews]), [['(not recorded)', 2], ['r', 2]]);
});

// The Kelvin sign looks like "K" and lowercases to an ASCII "k", but an ID containing it is a custom ID, not a GPT one.
const KELVIN = String.fromCodePoint(0x212a);

test('[Brick S1a] canonicalModelId: versioned shorthands (builder only), dated snapshots (both seats), legacy meanings frozen', () => {
  const aliases = {
    opus: 'claude-opus-5-5', fable: 'claude-fable-5-2',
    'opus-5-6': 'claude-opus-5-6', 'opus-5.6': 'claude-opus-5-6', 'sonnet-5-6': 'claude-sonnet-5-6', 'sonnet-5.6': 'claude-sonnet-5-6',
    'opus-5-5': 'claude-opus-5-5', 'opus-5.5': 'claude-opus-5-5', 'sonnet-5-5': 'claude-sonnet-5-5', 'sonnet-5.5': 'claude-sonnet-5-5',
    'fable-5-2': 'claude-fable-5-2', 'fable-5.2': 'claude-fable-5-2',
  };
  for (const [slug, id] of Object.entries(aliases)) {
    assert.equal(canonicalModelId(slug, 'builder'), id, slug);
    assert.equal(canonicalModelId(` ${slug.toUpperCase()} `, 'builder'), id, `${slug}: trimmed, case-insensitive`);
    assert.equal(canonicalModelId(slug, 'reviewer'), slug, `${slug}: aliases never apply to the reviewer seat`);
  }
  const ids = {
    'claude-opus-5-6': 'claude-opus-5-6',
    'claude-opus-5-6-20261224': 'claude-opus-5-6',
    'CLAUDE-OPUS-5.6-20261224': 'claude-opus-5-6',
    'CLAUDE-SONNET-5-6-2026-12-24': 'claude-sonnet-5-6',
    ' claude-haiku-5.5 ': 'claude-haiku-5-5',
    // Major-only IDs: the date must not be misread as a minor version.
    'claude-opus-5': 'claude-opus-5',
    'claude-opus-5-20261224': 'claude-opus-5',
    'claude-opus-5-2026-12-24': 'claude-opus-5',
    'gpt-6.3-astra': 'gpt-6.3-astra',
    'GPT-6.3-ASTRA-20261215': 'gpt-6.3-astra',
    'gpt-6.3-astra-2026-12-15': 'gpt-6.3-astra',
    'gpt-6-astra-mini-20261215': 'gpt-6-astra-mini',
    // Anything else is left exactly as logged.
    sonnet: 'sonnet', Sonnet: 'Sonnet', b: 'b', r: 'r', 'My-Custom-Model-20261224': 'My-Custom-Model-20261224',
    'claude-opus-5-6-preview': 'claude-opus-5-6-preview', 'GPT-6.3': 'GPT-6.3',
    [`gpt-6.3-32${KELVIN}-20261215`]: `gpt-6.3-32${KELVIN}-20261215`, 'GPT-6.3-32K-20261215': 'gpt-6.3-32k',
  };
  for (const seat of ['builder', 'reviewer']) {
    for (const [raw, id] of Object.entries(ids)) assert.equal(canonicalModelId(raw, seat), id, `${seat}: ${raw}`);
    for (const k of ['constructor', '__proto__', 'toString']) assert.equal(canonicalModelId(k, seat), k);
  }
});

test('[Brick S1a] kaizen: dated + undated Opus 5.6 runs merge into one row while legacy "opus" stays Opus 5.5 (sync/async parity)', async () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-28T12:00:00Z');
  const mk = (model_build, model_review, i) => ({ timestamp: iso(nowMs - i * 3600_000), model_build, model_review, verdict: 'PASS', rounds: 1, duration_ms: 1000 });
  writeRuns(repo, [
    mk('claude-opus-5-6', 'gpt-6.3-astra', 1),
    mk('claude-opus-5-6-20261224', 'GPT-6.3-ASTRA-20261215', 2),
    mk('opus-5.6', 'gpt-6.3-astra-2026-12-15', 3),
    mk('opus', 'gpt-6.3-astra', 4),
  ]);
  const report = analyzeKaizen(repo, { nowMs });
  assert.equal(JSON.stringify(await analyzeKaizenAsync(repo, { nowMs })), JSON.stringify(report));
  const rows = (xs) => xs.map((r) => [r.model, r.runs]);
  assert.deepEqual(rows(report.models.builder), [['claude-opus-5-6', 3], ['claude-opus-5-5', 1]]);
  assert.deepEqual(rows(report.models.reviewer), [['gpt-6.3-astra', 4]]);
  assert.deepEqual(rows(report.pairings), [['claude-opus-5-6 → gpt-6.3-astra', 3], ['claude-opus-5-5 → gpt-6.3-astra', 1]]);
});

test('[Brick S1a] kaizen: a look-alike custom reviewer ID never merges with the real GPT ID (sync/async parity)', async () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-28T12:00:00Z');
  const lookAlike = `gpt-6.3-32${KELVIN}-20261215`;
  const mk = (model_review, verdict, i) => ({
    timestamp: iso(nowMs - i * 3600_000), model_build: 'b', model_review, verdict, rounds: 1, duration_ms: 1000,
    issue: verdict === 'PASS' ? null : 'reviewer FAIL: x',
  });
  writeRuns(repo, [mk('gpt-6.3-32k', 'PASS', 1), mk(lookAlike, 'NEEDS_HUMAN', 2)]);
  const report = analyzeKaizen(repo, { nowMs });
  assert.equal(JSON.stringify(await analyzeKaizenAsync(repo, { nowMs })), JSON.stringify(report));
  const rows = (xs) => xs.map((r) => [r.model, r.runs, r.pass_rate]);
  assert.deepEqual(rows(report.models.reviewer), [['gpt-6.3-32k', 1, 100], [lookAlike, 1, 0]]);
  assert.deepEqual(rows(report.pairings), [['b → gpt-6.3-32k', 1, 100], [`b → ${lookAlike}`, 1, 0]]);
});

test('[Brick S1a] sampleConfidence: null on invalid input, early below 10 runs, supported from 10', () => {
  assert.equal(CONFIDENCE_MIN_RUNS, 10);
  for (const bad of [-1, NaN, 1.5, '10', null, undefined, Infinity]) assert.equal(sampleConfidence(bad), null, String(bad));
  for (const n of [0, 1, 9]) assert.deepEqual(sampleConfidence(n), { tier: 'early', label: 'Early Sample (<10)', supported: false, min_runs: 10, n });
  for (const n of [10, 25]) assert.deepEqual(sampleConfidence(n), { tier: 'supported', label: 'Supported (10+)', supported: true, min_runs: 10, n });
});

test('[Brick S1a] rankByWilsonLowerBound: every tie-breaker in order, unrecorded models last, input never mutated', () => {
  const row = (model, round1_lb, pass_lb, runs) => ({ model, round1_lb, pass_lb, runs });
  const expected = [
    row('z-best', 0.7, 0.7, 5),
    row('y-pass', 0.5, 0.9, 5),
    row('x-runs', 0.5, 0.6, 9),
    row('B', 0.5, 0.6, 5), // ASCII order: uppercase before lowercase, whatever the locale
    row('a', 0.5, 0.6, 5),
    row('zero', 0, 0, 1),
    row('no-bound', null, 0.9, 50), // a missing bound ranks below a real 0
    row('nan-bound', NaN, null, 50),
    row('(not recorded) → r', 0.9, 0.9, 99),
    row('b → (not recorded)', 0.8, 0.9, 99),
    row('(not recorded)', 0.7, 0.9, 99),
  ];
  const input = Object.freeze([...expected].reverse());
  const snapshot = [...input];
  const ranked = rankByWilsonLowerBound(input);
  assert.deepEqual(ranked.map((r) => r.model), expected.map((r) => r.model));
  assert.notEqual(ranked, input);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(rankByWilsonLowerBound([]), []);
});

test('[Brick S1a] kaizen: 18/20 outranks a lucky 1/1, unrecorded rows sort last, and the report shows both confidence labels', async () => {
  const { repo } = freshRepo();
  const nowMs = Date.parse('2026-12-28T12:00:00Z');
  let i = 0;
  const mk = (model_build, ok, rounds = 1) => ({
    timestamp: iso(nowMs - ++i * 60_000), model_build, model_review: 'r', verdict: ok ? 'PASS' : 'NEEDS_HUMAN', rounds, duration_ms: 1000,
    issue: ok ? null : 'reviewer FAIL: x',
  });
  writeRuns(repo, [
    ...Array.from({ length: 30 }, () => mk(null, true)),
    mk('lucky', true),
    // 19 of 20 approved, 18 of them on the first try: the two bounds must not be mixed up.
    ...Array.from({ length: 20 }, (_, n) => mk('steady', n < 19, n < 18 ? 1 : 2)),
  ]);
  const report = analyzeKaizen(repo, { nowMs });
  assert.equal(JSON.stringify(await analyzeKaizenAsync(repo, { nowMs })), JSON.stringify(report), 'sync/async byte-identical');
  assert.deepEqual(report.models.builder.map((r) => [r.model, r.runs]), [['steady', 20], ['lucky', 1], ['(not recorded)', 30]]);
  assert.deepEqual(report.pairings.map((r) => r.model), ['steady → r', 'lucky → r', '(not recorded) → r']);

  const steady = report.pairings[0];
  const passCi = wilsonInterval(19, 20);
  const round1Ci = wilsonInterval(18, 20);
  assert.deepEqual(
    [steady.pass_rate, steady.pass_lb, steady.pass_lb_pct, steady.round1_rate, steady.round1_lb, steady.round1_lb_pct],
    [95, passCi.low, passCi.low_pct, 90, round1Ci.low, round1Ci.low_pct],
  );
  assert.deepEqual(steady.confidence, sampleConfidence(20));
  assert.deepEqual(report.pairings[1].confidence, sampleConfidence(1));

  const text = formatKaizenReport(report);
  const line = (r) => `  95% Wilson CI (1st try): ${r.model} ${r.round1_ci.low_pct}–${r.round1_ci.high_pct}% (n=${r.runs})`;
  const lines = text.split('\n');
  assert.ok(lines.includes(`${line(steady)} · Supported (10+)`), text);
  assert.ok(lines.includes(`${line(report.pairings[1])} · Early Sample (<10)`), text);
  // A report object without the new field still renders the original line.
  const older = formatKaizenReport({ ...report, pairings: report.pairings.map(({ confidence, ...r }) => r) });
  assert.ok(older.split('\n').includes(line(steady)), older);
});
