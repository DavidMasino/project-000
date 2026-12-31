// Deterministic tests for the pure PR linker and PR Playback: in-memory records only, zero I/O, zero network, zero LLM calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as readers from '../lib/studio-telemetry-readers.mjs';
import * as telemetry from '../lib/studio-telemetry.mjs';
import { isVerifiedMerge } from '../lib/studio.mjs';

const { buildPrPlayback, resolveLinkedPrs, BLUEPRINT_SPINE_NODES, ROUND_HISTORY_MISSING_NOTE } = telemetry;

const T0 = Date.parse('2026-09-01T10:00:00.000Z');
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const url = (n) => `https://github.com/acme/app/pull/${n}`;
const sha = (c) => c.repeat(40);
const HASH = 'b'.repeat(64);

// A one-minute run that ends at T0 unless overridden.
const mkRun = (over = {}) => ({
  timestamp: iso(T0), branch: 'feat/a', verdict: 'PASS', rounds: 1, max_rounds: 2, duration_ms: MIN,
  pr_url: null, commit_sha: sha('a'), queue_id: null, brief: 'a.md', brief_sha256: HASH, issue: null, last_blockers: null, ...over,
});
const mkPr = (n, over = {}) => ({
  number: n, url: url(n), state: 'MERGED', headRefName: 'feat/a', headRefOid: sha('a'), mergedAt: iso(T0 + 5 * MIN), updatedAt: iso(T0 + 5 * MIN), ...over,
});
const gh = (...prs) => ({ status: 'ok', openPrs: prs.filter((p) => p.state === 'OPEN'), closedPrs: prs.filter((p) => p.state !== 'OPEN') });
const openPr = (n, over = {}) => mkPr(n, { state: 'OPEN', mergedAt: null, ...over });
const linkOne = (run, opts) => resolveLinkedPrs([run], opts).get(run);
const facts = (l) => [l.pr_url, l.pr_state, l.pr_source];

const mkAttempt = (startMs, endMs, over = {}) => ({
  attempt_run_id: `${iso(startMs)}-feat-a-0badcafe`, attempt: 1, timestamp: iso(endMs), branch: 'feat/a', queue_id: null, brief_sha256: HASH,
  stage: 'reviewer', outcome: 'PASS', reason_code: 'REVIEWER_PASS', reviewed_hash: null, issue: null, ...over,
});
const mkReview = (ms, over = {}) => ({ timestamp: iso(ms), branch: 'feat/a', brief_sha256: HASH, verdict: 'APPROVE', acceptance_criteria: ['x', 'y'], ...over });
const playOne = (run, opts = {}) => buildPrPlayback({ runs: [run], ...opts }).items[0];
const statusOf = (item, id) => item.spine_nodes.find((n) => n.id === id).status;

// Two-brick mission on one branch whose last step changed nothing.
const mkMission = (last = {}, first = {}) => [
  mkRun({ branch: 'feat/m', queue_id: 'q1', timestamp: iso(T0 - 10 * MIN), ...first }),
  mkRun({ branch: 'feat/m', queue_id: 'q1', commit_sha: null, ...last }),
];
const missionPr = (n, over = {}) => mkPr(n, { headRefName: 'feat/m', ...over });
const DIGEST = { queueId: 'q1', mode: 'mission', combinedPrUrl: url(9) };

test('re-exports every reader and constant unchanged', () => {
  for (const [name, value] of Object.entries(readers)) assert.equal(telemetry[name], value, name);
});

test('Gear 1: direct link and branch-head match', () => {
  const direct = mkRun({ pr_url: url(1) });
  assert.deepEqual(linkOne(direct, { github: gh(mkPr(1)) }), {
    pr_url: url(1), pr_state: 'MERGED', pr_number: 1, pr_source: 'direct', is_linked_mission: false, queue_id: null, queue_brick_index: null, queue_brick_total: null,
  });
  assert.deepEqual(facts(linkOne(direct, { github: gh(openPr(1)) })), [url(1), 'OPEN', 'direct']);
  assert.deepEqual(facts(linkOne(direct, { github: gh(mkPr(1, { state: 'CLOSED', mergedAt: null })) })), [url(1), 'CLOSED', 'direct']);
  for (const github of [null, { status: 'error', closedPrs: [mkPr(1)] }, gh(mkPr(2))]) {
    assert.deepEqual(facts(linkOne(direct, { github })), [url(1), null, 'direct']);
  }

  const head = mkRun({ commit_sha: 'AAAAAAA' });
  assert.deepEqual(facts(linkOne(head, { github: gh(mkPr(2)) })), [url(2), 'MERGED', 'github_head']);
  assert.deepEqual(facts(linkOne(head, { github: gh(mkPr(2), openPr(3)) })), [url(3), 'OPEN', 'github_head']);
  assert.deepEqual(facts(linkOne(head, { github: gh(mkPr(2, { state: 'CLOSED', updatedAt: iso(T0 + 90 * MIN) }), mkPr(4)) })), [url(4), 'MERGED', 'github_head']);
  assert.deepEqual(facts(linkOne(head, { github: gh(mkPr(2, { headRefName: 'feat/other' })) })), [null, null, null]);
  assert.deepEqual(facts(linkOne(mkRun({ commit_sha: null }), { github: gh(mkPr(2)) })), [null, null, null]);
});

test('a recorded but invalid link never falls back to a branch-head guess', () => {
  assert.deepEqual(facts(linkOne(mkRun({ pr_url: 'https://evil.example/pull/1' }), { github: gh(mkPr(1)) })), [null, null, null]);
});

test('Gear 2: a shared queue id over several branches keeps individual PRs', () => {
  const a = mkRun({ queue_id: 'q', pr_url: url(1) });
  const b = mkRun({ queue_id: 'q', branch: 'feat/b', commit_sha: sha('c'), timestamp: iso(T0 + MIN) });
  const github = gh(mkPr(1), openPr(2, { headRefName: 'feat/b', headRefOid: sha('c') }));
  const map = resolveLinkedPrs([b, a], { github, digestMeta: { ...DIGEST, queueId: 'q' } });
  assert.deepEqual([facts(map.get(a)), facts(map.get(b))], [[url(1), 'MERGED', 'direct'], [url(2), 'OPEN', 'github_head']]);
  assert.equal(map.get(a).queue_id, 'q');
  assert.equal(buildPrPlayback({ runs: [b, a], github }).counts.linkedGear3Bricks, 0);
  // One branch, but a direct link: still independent.
  const c = mkRun({ queue_id: 'q', timestamp: iso(T0 + MIN) });
  assert.equal(resolveLinkedPrs([c, a]).get(c).is_linked_mission, false);
});

test('a changed-brief rejection gets no PR and never bounds an earlier merge window', () => {
  const run = mkRun();
  const rejected = mkRun({ verdict: 'QUEUE_BRIEF_CHANGED', rounds: 0, pr_url: url(1), queue_id: 'q', timestamp: iso(T0 + MIN) });
  const map = resolveLinkedPrs([rejected, run], { github: gh(mkPr(1)) });
  assert.deepEqual(map.get(rejected), {
    pr_url: null, pr_state: null, pr_number: null, pr_source: null, is_linked_mission: false, queue_id: 'q', queue_brick_index: null, queue_brick_total: null,
  });
  assert.equal(map.get(run).pr_state, 'MERGED');
  assert.equal(resolveLinkedPrs([mkRun({ timestamp: iso(T0 + MIN) }), run], { github: gh(mkPr(1)) }).get(run).pr_state, null, 'a real newer run does bound it');

  const [first, last] = mkMission();
  const later = (verdict) => mkRun({ branch: 'feat/m', queue_id: 'q2', verdict, timestamp: iso(T0 + MIN) });
  assert.equal(resolveLinkedPrs([first, last, later('QUEUE_BRIEF_CHANGED')], { github: gh(missionPr(9)) }).get(last).pr_state, 'MERGED');
  assert.equal(resolveLinkedPrs([first, last, later('PASS')], { github: gh(missionPr(9)) }).get(last).pr_state, null);
});

test('Gear 3: a final no-change step resolves through the preceding commit', () => {
  const [first, last] = mkMission();
  for (const [digestMeta, source] of [[null, 'github_head'], [DIGEST, 'queue_digest'], [{ queueId: 'q1', mode: 'mission', prUrl: url(9) }, 'queue_digest']]) {
    const map = resolveLinkedPrs([last, first], { github: gh(missionPr(9)), digestMeta });
    for (const [run, index] of [[first, 1], [last, 2]]) {
      assert.deepEqual(map.get(run), {
        pr_url: url(9), pr_state: 'MERGED', pr_number: 9, pr_source: source, is_linked_mission: true, queue_id: 'q1', queue_brick_index: index, queue_brick_total: 2,
      });
    }
  }
  assert.equal(buildPrPlayback({ runs: [last, first] }).counts.linkedGear3Bricks, 2);
});

test('Gear 3: a mission without commits gets no merge credit, and one brick needs the digest', () => {
  const noChange = mkMission({}, { commit_sha: null });
  assert.deepEqual(facts(resolveLinkedPrs(noChange, { github: gh(missionPr(9)) }).get(noChange[1])), [null, null, null]);
  const single = mkMission()[0];
  assert.equal(linkOne(single, { digestMeta: DIGEST }).is_linked_mission, true);
  assert.equal(linkOne(single, { digestMeta: { ...DIGEST, mode: 'queue' } }).is_linked_mission, false);
  assert.equal(linkOne(single, {}).is_linked_mission, false);
});

test('merge credit is vetoed on every path by a stash, a wrong head, a bad commit, the window, or an open PR', () => {
  const bad = [
    ['stashed', {}, {}, { stashedBranches: ['feat/a', 'feat/m'] }],
    ['other head', {}, { headRefOid: sha('d') }],
    ['shorter GitHub head', {}, { headRefOid: 'aaaaaaa' }],
    ['invalid recorded commit', { commit_sha: 'not-a-sha' }, {}],
    ['merged before the run', {}, { mergedAt: iso(T0 - 20 * MIN) }],
    ['merged at the run timestamp', {}, { mergedAt: iso(T0) }],
    ['unreadable merge time', {}, { mergedAt: 'soon' }],
  ];
  for (const [label, runOver, prOver, git = null] of bad) {
    const github = gh(mkPr(1, prOver));
    const direct = mkRun({ pr_url: url(1), ...runOver });
    assert.deepEqual(facts(linkOne(direct, { github, git })), [url(1), null, 'direct'], `direct: ${label}`);
    assert.equal(isVerifiedMerge(direct, git, github), false, `same answer as the Board: ${label}`);
    assert.deepEqual(facts(linkOne(mkRun(runOver), { github, git })), [null, null, null], `head: ${label}`);

    const mission = mkMission({}, runOver);
    const missionGithub = gh(missionPr(9, prOver));
    assert.deepEqual(facts(resolveLinkedPrs(mission, { github: missionGithub, git, digestMeta: DIGEST }).get(mission[1])), [url(9), null, 'queue_digest'], `digest: ${label}`);
    assert.deepEqual(facts(resolveLinkedPrs(mission, { github: missionGithub, git }).get(mission[1])), [null, null, null], `mission head/window: ${label}`);
  }
  const reopened = gh(mkPr(1), openPr(2, { headRefOid: sha('d') }));
  assert.equal(linkOne(mkRun({ pr_url: url(1) }), { github: reopened }).pr_state, null);
  assert.equal(linkOne(mkRun({ pr_url: url(1) }), { github: gh(openPr(1)), git: { stashedBranches: ['feat/a'] } }).pr_state, 'OPEN');
});

test('playback binds consecutive runs to their own rounds, one to one', () => {
  const early = mkRun({ timestamp: iso(T0) });
  const late = mkRun({ timestamp: iso(T0 + 2 * MIN), rounds: 2 });
  const attempts = [
    mkAttempt(T0 + MIN, T0 + 2 * MIN - 10, { attempt: 2 }),
    mkAttempt(T0 - MIN, T0 - 10),
    mkAttempt(T0 + MIN, T0 + MIN + 30_000, { outcome: 'FAIL', reason_code: 'REVIEWER_FAIL' }),
  ];
  const res = buildPrPlayback({ runs: [early, late], attempts });
  assert.deepEqual(res.items.map((i) => [i.timestamp, i.attempts.map((a) => a.attempt)]), [[late.timestamp, [1, 2]], [early.timestamp, [1]]]);
  assert.deepEqual(res.items.map((i) => i.standby_triggered), [['round2_retry'], []]);
  assert.deepEqual(res.counts, { totalRuns: 2, returned: 2, withRoundHistory: 2, withoutRoundHistory: 0, linkedGear3Bricks: 0 });
  assert.equal(res.spineNodes, BLUEPRINT_SPINE_NODES);

  // Two groups fit one run: the reviewed hash decides, and the other group stays unused.
  const run = mkRun({ reviewed_hash: 'h2' });
  const pair = ['h1', 'h2'].map((h, i) => mkAttempt(T0 - MIN + i * 100, T0 - 10, { reviewed_hash: h }));
  assert.deepEqual(playOne(run, { attempts: pair }).attempts.map((a) => a.reviewed_hash), ['h2']);
  // Two runs fit one group: only the closer one gets it.
  const twins = buildPrPlayback({ runs: [mkRun(), mkRun({ timestamp: iso(T0 + 100) })], attempts: [mkAttempt(T0 - MIN, T0 - 10)] });
  assert.deepEqual(twins.items.map((i) => i.has_round_history), [false, true]);
});

test('an orphan group that ended before the run started never attaches', () => {
  const start = T0 - MIN;
  const item = playOne(mkRun(), { attempts: [mkAttempt(start - 200, start - 100)] });
  assert.deepEqual([item.has_round_history, item.round_history_note, item.attempts], [false, ROUND_HISTORY_MISSING_NOTE, []]);
  assert.equal(statusOf(item, '07'), 'unrecorded');
  assert.equal(playOne(mkRun(), { attempts: [mkAttempt(start - 200, start)] }).has_round_history, true, 'boundary: ended exactly at the start');
});

test('a group that contradicts the receipt never attaches', () => {
  const start = T0 - MIN;
  const cases = [
    mkAttempt(start + 251, T0), mkAttempt(start, T0 + 251), mkAttempt(start + 100, start + 50),
    ...[{ branch: 'feat/b' }, { queue_id: 'q' }, { attempt: 2 }, { attempt: 0 }, { brief_sha256: 'c'.repeat(64) }, { timestamp: 'x' }, { attempt_run_id: 'no-time' }]
      .map((over) => mkAttempt(start, T0, over)),
  ];
  for (const a of cases) assert.equal(playOne(mkRun(), { attempts: [a] }).has_round_history, false, JSON.stringify(a));
  assert.equal(playOne(mkRun(), { attempts: [mkAttempt(start, T0), mkAttempt(start, T0)] }).has_round_history, false, 'more records than rounds');
});

test('a run without a valid duration binds neither rounds nor plan reviews', () => {
  const opts = { attempts: [mkAttempt(T0, T0), mkAttempt(T0 - MIN, T0)], planReviews: [mkReview(T0 - 60 * MIN)] };
  for (const duration_ms of [undefined, null, '60000', NaN, Infinity, -1]) {
    const item = playOne(mkRun({ duration_ms }), opts);
    assert.deepEqual([item.attempts, item.plan_reviews], [[], []], String(duration_ms));
  }
  const ok = playOne(mkRun(), opts);
  assert.deepEqual([ok.attempts.length, ok.plan_reviews.length], [1, 1]);
});

test('only plan reviews finished before the run count, for the same brief and branch', () => {
  const start = T0 - MIN;
  const planReviews = [
    mkReview(start), mkReview(start + 1), mkReview(start - MIN, { verdict: 'REVISE' }),
    mkReview(start - 5, { branch: 'feat/b' }), mkReview(start - 5, { branch: null }), mkReview(start - 5, { brief_sha256: 'c'.repeat(64) }),
  ];
  const item = playOne(mkRun({ rubric_items: 2 }), { planReviews });
  assert.deepEqual(item.plan_reviews.map((p) => [p.timestamp, p.verdict]), [[iso(start - MIN), 'REVISE'], [iso(start), 'APPROVE']]);
  assert.deepEqual(item.standby_triggered, ['plan_review_revise']);
  assert.equal(statusOf(item, '02'), 'completed');
  assert.deepEqual(playOne(mkRun({ brief_sha256: null }), { planReviews }).plan_reviews, []);
});

test('Gear 3 keeps a mission-branch REVISE with one unique later approval on the brief branch', () => {
  const [first, last] = mkMission({ rubric_items: 2 }, { brief_sha256: 'c'.repeat(64) });
  const start = T0 - MIN;
  const revise = mkReview(start - 3 * MIN, { branch: 'feat/m', verdict: 'REVISE' });
  const approve = mkReview(start - 2 * MIN, { branch: 'feat/brief' });
  const branches = (planReviews, tail = last) => buildPrPlayback({ runs: [tail, first], planReviews }).items[0].plan_reviews.map((p) => [p.branch, p.verdict]);
  assert.deepEqual(branches([approve, revise]), [['feat/m', 'REVISE'], ['feat/brief', 'APPROVE']]);
  assert.deepEqual(branches([revise, approve, mkReview(start - MIN, { branch: null })]).map(([b]) => b), ['feat/m', 'feat/brief', null]);
  assert.deepEqual(branches([revise, approve, mkReview(start - MIN, { branch: 'feat/second' })]), [['feat/m', 'REVISE']], 'two approved branches are ambiguous');
  assert.deepEqual(branches([revise, approve, mkReview(start - MIN, { branch: 'feat/brief', verdict: 'REVISE' })]), [['feat/m', 'REVISE']]);
  assert.deepEqual(branches([revise, approve], { ...last, rubric_items: 3 }), [['feat/m', 'REVISE']]);
  assert.deepEqual(branches([revise, approve], { ...last, rubric_items: undefined }), [['feat/m', 'REVISE']]);
});

test('Gear 3 accepts an explicit null branch but never a review whose branch is missing', () => {
  const runs = mkMission({}, { brief_sha256: 'c'.repeat(64) }).reverse();
  const start = T0 - MIN;
  const revise = mkReview(start - 3 * MIN, { branch: 'feat/m', verdict: 'REVISE' });
  const play = (approve) => buildPrPlayback({ runs, planReviews: [revise, approve] }).items[0];
  const missing = mkReview(start - 2 * MIN);
  delete missing.branch;
  for (const damaged of [missing, mkReview(start - 2 * MIN, { branch: undefined }), mkReview(start - 2 * MIN, { branch: '' })]) {
    const item = play(damaged);
    assert.deepEqual(item.plan_reviews.map((p) => p.verdict), ['REVISE']);
    assert.equal(statusOf(item, '02'), 'blocked');
  }
  const branchless = play(mkReview(start - 2 * MIN, { branch: null }));
  assert.deepEqual(branchless.plan_reviews.map((p) => p.verdict), ['REVISE', 'APPROVE']);
  assert.equal(statusOf(branchless, '02'), 'completed');
});

// Review finished n minutes into the hour before the default run; brief B shares the branch but not the run's brief.
const reviewAt = (n, verdict, over = {}) => mkReview(T0 - 60 * MIN + n * MIN, { verdict, ...over });
const BRIEF_B = { brief_sha256: 'c'.repeat(64) };
const streaksOf = (planReviews, run = mkRun()) => playOne(run, { planReviews }).plan_reviews.map((p) => p.branch_revise_streak);

test('branch REVISE streak: an APPROVE of another brief on the branch resets it', () => {
  assert.deepEqual(streaksOf([
    reviewAt(1, 'REVISE'), reviewAt(2, 'REVISE'), reviewAt(3, 'APPROVE', BRIEF_B), reviewAt(4, 'REVISE'), reviewAt(5, 'APPROVE'),
  ]), [1, 2, 1, 0]);
});

test('branch REVISE streak: strikes accumulate across briefs until an approval', () => {
  assert.deepEqual(streaksOf([
    reviewAt(1, 'REVISE', BRIEF_B), reviewAt(2, 'REVISE', BRIEF_B), reviewAt(3, 'REVISE'), reviewAt(4, 'APPROVE'),
  ]), [3, 0]);
});

test('branch REVISE streak: follows file order and counts undated entries, while bound reviews stay sorted by time', () => {
  const undated = reviewAt(0, 'REVISE');
  delete undated.timestamp;
  assert.deepEqual(streaksOf([reviewAt(0, 'REVISE', { timestamp: null }), undated, reviewAt(3, 'REVISE')]), [3]);

  const planReviews = [reviewAt(3, 'REVISE'), reviewAt(1, 'REVISE'), reviewAt(2, 'APPROVE'), reviewAt(4, 'REVISE')];
  const bound = playOne(mkRun(), { planReviews }).plan_reviews;
  assert.deepEqual(bound.map((p) => [p.timestamp, p.branch_revise_streak]), [
    [planReviews[1].timestamp, 2], [planReviews[2].timestamp, 0], [planReviews[0].timestamp, 1], [planReviews[3].timestamp, 1],
  ]);
});

test('branch REVISE streak: transient errors, other branches, branchless reviews, and spoofed or frozen inputs', () => {
  for (const verdict of ['PLAN_REVIEW_ERROR', 'REVIEWER_TAMPER', 'WATCHDOG_CLEANUP_FAILED', undefined]) {
    assert.deepEqual(streaksOf([reviewAt(1, 'REVISE'), reviewAt(2, verdict), reviewAt(3, 'REVISE')]), [1, 1, 2], String(verdict));
  }
  const other = { branch: 'feat/other' };
  assert.deepEqual(streaksOf([
    reviewAt(1, 'REVISE', other), reviewAt(2, 'REVISE'), reviewAt(3, 'APPROVE', other), reviewAt(4, 'REVISE'),
  ]), [1, 2]);

  // A mission also accepts branchless reviews: they have no streak and leave the branch's own streak alone.
  const [first, last] = mkMission();
  const mission = { branch: 'feat/m' };
  const planReviews = [
    reviewAt(1, 'REVISE', mission), reviewAt(2, 'REVISE', { branch: null, branch_revise_streak: 99 }), reviewAt(3, 'REVISE', mission),
  ];
  const item = buildPrPlayback({ runs: [last, first], planReviews }).items[0];
  assert.deepEqual(item.plan_reviews.map((p) => [p.branch, p.branch_revise_streak]), [['feat/m', 1], [null, null], ['feat/m', 2]]);
  const padded = { branch: ' feat/a ' };
  assert.deepEqual(streaksOf([reviewAt(1, 'REVISE', { ...padded, branch_revise_streak: 99 })], mkRun(padded)), [null]);
  assert.deepEqual(streaksOf([reviewAt(1, 'REVISE', padded), reviewAt(2, 'REVISE')]), [1]);

  const spoofed = [Object.freeze(reviewAt(1, 'REVISE', { branch_revise_streak: 99 })), Object.freeze(reviewAt(2, 'REVISE'))];
  const before = structuredClone(spoofed);
  assert.deepEqual(streaksOf(spoofed), [1, 2]);
  assert.deepEqual(spoofed, before);
});

test('real Push Guard refusals light push_guard; an ordinary push failure does not', () => {
  const attempts = [mkAttempt(T0 - MIN, T0 - 10)];
  for (const [issue, expected] of [
    ['Refusing to push branch "feat/a": GitHub already has a MERGED PR (#9) for this branch and no open PR.', ['push_guard']],
    ['gh pr list (open) timed out after 15000ms', ['push_guard']],
    ['Unable to resolve origin push URLs safely', ['push_guard']],
    ['git push failed: fatal: could not read from remote repository', []],
  ]) {
    for (const evidence of [attempts, []]) {
      const item = playOne(mkRun({ verdict: 'PR_ERROR', issue, last_blockers: issue }), { attempts: evidence });
      assert.deepEqual(item.standby_triggered, expected, issue);
      assert.deepEqual(['05', '06', '08'].map((id) => statusOf(item, id)), ['completed', 'completed', 'blocked'], issue);
    }
  }
  const prose = playOne(mkRun({ verdict: 'NEEDS_HUMAN', issue: 'reviewer FAIL: test-count guard blocked message; refusing to push is untested' }));
  assert.deepEqual(prose.standby_triggered, [], 'Reviewer prose is not evidence');
});

test('other safeguards and the spine follow the recorded stop point', () => {
  const at = (runOver, attemptOver) => playOne(mkRun({ verdict: 'NEEDS_HUMAN', commit_sha: null, ...runOver }), {
    attempts: attemptOver ? [mkAttempt(T0 - MIN, T0 - 10, { outcome: 'FAIL', ...attemptOver })] : [],
  });
  const spine = (item) => ['03', '04', '05', '06', '08'].map((id) => statusOf(item, id));
  const builderStop = ['completed', 'blocked', 'skipped', 'skipped', 'skipped'];
  const fenceStop = ['completed', 'completed', 'blocked', 'skipped', 'skipped'];
  const auditStop = ['completed', 'completed', 'completed', 'blocked', 'skipped'];
  const guardStop = ['completed', 'completed', 'completed', 'completed', 'blocked'];
  for (const [item, triggers, expected] of [
    [at({ verdict: 'BUILDER_ERROR' }, { stage: 'builder', reason_code: 'BUILDER_TIMEOUT' }), ['watchdog'], builderStop],
    [at({ verdict: 'WATCHDOG_CLEANUP_FAILED', issue: 'local verification watchdog cleanup failed (test cmd)' }), ['watchdog'], fenceStop],
    [at({}, { stage: 'builder', reason_code: 'HIDDEN_FILE_GUARD' }), ['hidden_file_guard'], fenceStop],
    [at({}, { stage: 'radar', reason_code: 'TEST_SKIP_RADAR' }), ['radar_v2'], fenceStop],
    [at({ issue: 'test-count guard blocked: 3 passed; reviewer skipped' }), ['test_count_guard'], fenceStop],
    [at({ verdict: 'REVIEWER_TAMPER' }), ['reviewer_tamper'], auditStop],
    [at({ issue: 'reviewer policy refusal (no VERDICT)' }, { reason_code: 'REVIEWER_POLICY_REFUSAL' }), ['policy_refusal'], auditStop],
    [at({ verdict: 'SECRET_GUARD_BLOCKED' }), ['secret_guard'], guardStop],
    [at({ verdict: 'APPROVED_STATE_CHANGED' }), [], guardStop],
    [at({ verdict: 'SNAPSHOT_ERROR' }, { outcome: 'PASS' }), [], guardStop],
    [at({ verdict: 'QUEUE_BRIEF_CHANGED', rounds: 0 }), [], ['blocked', 'skipped', 'skipped', 'skipped', 'skipped']],
    [at({ issue: null }), [], ['completed', 'unrecorded', 'unrecorded', 'unrecorded', 'skipped']],
  ]) {
    assert.deepEqual(item.standby_triggered, triggers, item.verdict);
    assert.deepEqual(spine(item), expected, `${item.verdict} ${triggers}`);
  }
  const boss = (...prs) => statusOf(playOne(mkRun({ pr_url: url(1) }), { github: gh(...prs) }), '09');
  assert.deepEqual([boss(mkPr(1)), boss(openPr(1)), boss(mkPr(1, { state: 'CLOSED' })), boss()], ['completed', 'pending', 'blocked', 'unrecorded']);
  const item = playOne(mkRun({ pr_url: url(1) }));
  assert.deepEqual(item.spine_nodes.map(({ id, key, title }) => ({ id, key, title })), BLUEPRINT_SPINE_NODES.map((n) => ({ ...n })));
  assert.ok(item.spine_nodes.every((n) => typeof n.detail === 'string' && n.detail));
});

test('playback forwards a recorded gear and lane, and never guesses an ambiguous one', () => {
  const tags = (run, opts) => {
    const { gear, lane } = playOne(run, opts);
    return [gear, lane];
  };
  for (const gear of ['gear1', 'gear2', 'gear3']) assert.deepEqual(tags(mkRun({ gear, queue_id: 'q' })), [gear, null]);
  for (const lane of ['green', 'yellow', 'red']) assert.deepEqual(tags(mkRun({ lane })), ['gear1', lane]);

  // Older receipts without a gear: only a proven mission or an explicit "no queue" says which gear ran.
  const [first, last] = mkMission();
  assert.deepEqual(buildPrPlayback({ runs: [first, last] }).items.map((i) => i.gear), ['gear3', 'gear3']);
  assert.deepEqual(tags(first, { digestMeta: DIGEST }), ['gear3', null]);
  assert.deepEqual(tags(first), [null, null], 'a one-step mission whose digest was replaced');
  assert.deepEqual(tags(mkRun({ verdict: 'QUEUE_BRIEF_CHANGED', rounds: 0, queue_id: 'q' })), [null, null]);
  const bareRun = mkRun();
  delete bareRun.queue_id;
  assert.deepEqual(tags(bareRun), [null, null], 'neither gear nor queue_id');

  for (const bad of ['gear4', 'GEAR1', '', 1, null, ['gear1'], '__proto__']) {
    assert.deepEqual(tags(mkRun({ gear: bad, lane: bad, queue_id: 'q' })), [null, null], JSON.stringify(bad));
  }
  assert.deepEqual(tags(mkRun({ gear: 'gear9', lane: 'blue' })), ['gear1', null], 'an invalid gear falls back to the queue evidence');
});

test('maxItems is clamped and never changes how the returned runs are linked', () => {
  const runs = Array.from({ length: 120 }, (_, i) => mkRun({ timestamp: iso(T0 + i * MIN) }));
  for (const [maxItems, n] of [[undefined, 50], [NaN, 50], ['9', 50], [-3, 0], [0, 0], [2.9, 2], [999, 100], [Infinity, 100]]) {
    const { counts, items } = buildPrPlayback({ runs, maxItems });
    assert.deepEqual([counts.totalRuns, counts.returned, items.length], [120, n, n], String(maxItems));
  }
  const [first, last] = mkMission();
  const [only] = buildPrPlayback({ runs: [first, last], github: gh(missionPr(9)), maxItems: 1 }).items;
  assert.deepEqual([only.timestamp, only.linked_pr.queue_brick_index, only.linked_pr.pr_url], [last.timestamp, 2, url(9)]);
});

test('inputs are never mutated, and empty or malformed input is tolerated', () => {
  const freeze = (v) => {
    if (v && typeof v === 'object') Object.values(Object.freeze(v)).forEach(freeze);
    return v;
  };
  const input = freeze({
    runs: [...mkMission({ rubric_items: 2 }).reverse(), mkRun({ rounds: 2 })],
    attempts: [mkAttempt(T0 - MIN, T0 - 10, { attempt: 2 }), mkAttempt(T0 - MIN, T0 - 30_000)],
    planReviews: [mkReview(T0 - 3 * MIN), mkReview(T0 - 5 * MIN)],
    github: gh(mkPr(1), missionPr(9)), digestMeta: { ...DIGEST }, git: { stashedBranches: [] },
  });
  const before = structuredClone(input);
  const first = buildPrPlayback(input);
  assert.deepEqual(input, before);
  assert.deepEqual(buildPrPlayback(input), first);
  assert.ok(first.items.some((i) => i.attempts.length === 2 && i.plan_reviews.length === 2));

  assert.deepEqual(buildPrPlayback().items, []);
  assert.equal(resolveLinkedPrs().size, 0);
  const odd = buildPrPlayback({ runs: [null, {}, 7], attempts: [null, {}], planReviews: null, github: { status: 'ok', openPrs: null, closedPrs: [null, {}] } });
  assert.deepEqual([odd.counts.totalRuns, odd.items[0].linked_pr.pr_url], [1, null]);
});
