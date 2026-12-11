// project000 kaizen — Weekly Kaizen reflection (read-only, zero LLM spend).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeKaizen, classifyRun, formatKaizenReport, isReviewSkipped } from '../lib/kaizen.mjs';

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
  assert.equal(pats[0].suggestion, 'Promote to a hard CLI/test check or 1 crisp line in CLAUDE.md');
  assert.ok(!pats.some((p) => p.key === 'pr_error'), '1-off PR_ERROR is not promoted');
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

test('kaizen: Planner summary (plan-reviews.jsonl), Gear/Reviewer counts, 4-column tables, and Quick Guide', () => {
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
      JSON.stringify({ timestamp: iso(nowMs - DAY), verdict: 'APPROVE', blockers: [] }),
      JSON.stringify({ timestamp: iso(nowMs - 2 * DAY), verdict: 'REVISE', blockers: ['Trap A', 'Trap B', 'Trap C'] }),
      JSON.stringify({ timestamp: iso(nowMs - 20 * DAY), verdict: 'REVISE', blockers: ['Old Trap'] }),
    ].join('\n') + '\n',
  );
  const report = analyzeKaizen(repo, { nowMs, days: 7 });
  assert.deepEqual(report.gear_counts, { gear1: 2, queue: 1 });
  assert.deepEqual(report.review_counts, { reviewed: 2, skipped_before_review: 1 });
  assert.deepEqual(report.funnel, {
    started: 3, stopped_before_review: 1, reached_reviewer: 2, approved: 1, approved_try1: 1, approved_try2_plus: 0, post_review_failed: 0, caught_by_reviewer: 1,
  });
  assert.doesNotMatch(formatKaizenReport(report), /then a git\/PR\/guard step failed/, 'post-review line hidden when 0');
  assert.deepEqual(report.planner, { total_reviews: 2, approved: 1, revised: 1, errors: 0, traps_caught: 3, malformed_lines: 0 });
  const text = formatKaizenReport(report);
  assert.match(text, /3 of 3 logged job\(s\) \(2 Gear 1 · 1 Queue\)/);
  assert.match(text, /2 plan\(s\) audited · 1 approved cleanly · 1 revised \(3 pre-build trap\(s\) caught\)/);
  assert.match(text, /1 stopped at Step 1–2 \(Builder crashed or local tests failed — saved Reviewer tokens\)/);
  assert.match(text, /2 passed local tests → sent to Reviewer/);
  assert.match(text, /PAIRING\s+REVIEWED\s+APPROVED\s+1ST TRY\s+CAUGHT\s+TYPICAL TIME/);
  assert.match(text, /\(not recorded\) → gpt-6\.2-astra/);
  assert.match(text, /opus-5\.5 → gpt-6\.2-astra/);
  assert.match(text, /Quick Guide/);
  assert.match(text, /lock ONE strict Reviewer/);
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
    started: 5, stopped_before_review: 1, reached_reviewer: 4, approved: 1, approved_try1: 1, approved_try2_plus: 0, post_review_failed: 2, caught_by_reviewer: 1,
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
