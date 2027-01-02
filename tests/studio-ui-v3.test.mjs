// Mission Studio v3.0 (Option B): the pure view-models in studio-ui/src/lib/models.ts, the GET / cutover, and the ui-check
// fixture telemetry. Node 22 strips the types itself, so nothing needs installing. Zero network, zero browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  BLUEPRINT_SPINE_ANATOMY, GHOST_REPLAY_DISCLAIMER, OS_EXECUTION_GEARS, ROUND_HISTORY_MISSING_NOTE, STANDBY_SAFEGUARDS, THREE_WALL_BOUNDARY,
  activeExecutionGear, bucketBoardRuns, buildPlaybackReplay, canDismissBoardItem, canMergeBoardItem, chunkDismissKeys, confidenceBadge, describeLaunchScope, describeModelSettings, dismissedBoardItems, endedUnclean,
  evaluatePlanApproval, evaluateWrapAck, fmtDuration, fmtRelative, formatKaizenModelName, gearBadge, ghostBadgeState, hubProjectStatus, laneBadge, liveStandbyIds,
  orphanDismissedLabel, passCounterLabel, plainCusumSummary, plainDriftAlert, plainUpkeepSummary, summarizePlaybackItem, wrapAckForView,
} from '../studio-ui/src/lib/models.ts';
import { ApiError, api } from '../studio-ui/src/api/client.ts';
import { activeCardsOf, classifyBoardRuns, createStudioServer, renderStudioAppHtml, STUDIO_CSP } from '../lib/studio.mjs';
import { LIVE_STANDBY_TRIGGERS } from '../lib/runner.mjs';
import { buildPrPlayback } from '../lib/studio-telemetry.mjs';
import * as readers from '../lib/studio-telemetry-readers.mjs';
import { ACK_SETTLE_MS, BUILDER_MODEL_PRESETS, DEFAULT_REVIEWER_MODEL } from '../lib/studio-settings.mjs';
import { evaluateMergeReadiness } from '../lib/studio-gh.mjs';
import { createStudioFixture } from '../lib/ui-check.mjs';
import { ZONE1_FILES } from '../lib/zone1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-ui-v3-')));
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// ── Blueprint contracts ──

// Table rows of one docs/BLUEPRINT.md section as plain cells: header and divider dropped, Markdown markers removed.
const blueprint = fs.readFileSync(path.join(ROOT, 'docs', 'BLUEPRINT.md'), 'utf8');
const bare = (s) => s.replace(/[*`]/g, '').trim();
function blueprintRows(section) {
  const body = blueprint.split(/^## /m).find((part) => part.startsWith(`${section}. `));
  return body.split('\n').filter((l) => l.startsWith('|')).slice(2).map((l) => l.slice(1, l.lastIndexOf('|')).split(' | ').map(bare));
}

test('spine: 10 stations whose id, key, and title match BLUEPRINT_SPINE_NODES in order', () => {
  assert.equal(BLUEPRINT_SPINE_ANATOMY.length, 10);
  assert.deepEqual(BLUEPRINT_SPINE_ANATOMY.map(({ id, key, title }) => ({ id, key, title })), readers.BLUEPRINT_SPINE_NODES.map((n) => ({ ...n })));
});

const STATIONS = [
  ['01', 'Architect Context'], ['02', 'Pre-Build Plan Audit'], ['03', 'Preflight & Lock-In'], ['04', 'Builder Workbench'],
  ['05', 'Local Fence & Deterministic Gates'], ['06', 'Cross-Lab Diff Audit'], ['07', 'Tamper-Locked Logbooks'],
  ['08', 'Verified Commit, Push Guard & 2-Layer PR'], ['09', 'Boss Final Merge GO & Sync'], ['10', 'Compounding Memory (Kaizen + Ghosts)'],
];
STATIONS.forEach(([id, title], i) => {
  test(`spine ${id}: "${title}" is word for word from Blueprint Section 2`, () => {
    const s = BLUEPRINT_SPINE_ANATOMY[i];
    assert.deepEqual([s.id, s.num, s.title], [id, id, title]);
    for (const field of ['plainEnglish', 'realCode', 'boundary']) assert.ok(s[field].trim().length > 20, field);
    assert.deepEqual([s.num, s.title, s.plainEnglish, s.realCode, s.boundary].map(bare), blueprintRows(2)[i]);
  });
});

test('standby: 12 safeguards with unique ids, word for word from Blueprint Section 3', () => {
  assert.equal(STANDBY_SAFEGUARDS.length, 12);
  assert.equal(new Set(STANDBY_SAFEGUARDS.map((s) => s.id)).size, 12);
  assert.deepEqual(STANDBY_SAFEGUARDS.map((s) => [s.name, s.triggersWhen, s.rule, s.outcome].map(bare)), blueprintRows(3));
});

test('standby: only 000 / GHOSTS is on demand', () => {
  assert.deepEqual(STANDBY_SAFEGUARDS.filter((s) => s.onDemand).map((s) => [s.id, s.name, s.onDemand]), [['ghosts', '000 / GHOSTS On-Demand Fire Drill', true]]);
});

['Wall 1 · SawStop OS Sandbox (srt)', 'Wall 2 · Linux CI (.github/workflows/ci.yml)', 'Wall 3 · Bare-Host MacBook (Host Process)'].forEach((name, i) => {
  test(`boundary: ${name} is word for word from Blueprint Section 4`, () => {
    const w = THREE_WALL_BOUNDARY[i];
    assert.equal(THREE_WALL_BOUNDARY.length, 3);
    assert.equal(w.wall, name);
    assert.deepEqual([w.wall, w.runsInside, w.enforces, w.doesNotEnforce].map(bare), blueprintRows(4)[i]);
  });
});

test('UI constants mirror the server: honesty notes, settle window, and reviewer', () => {
  assert.equal(GHOST_REPLAY_DISCLAIMER, readers.GHOST_REPLAY_DISCLAIMER);
  assert.equal(ROUND_HISTORY_MISSING_NOTE, readers.ROUND_HISTORY_MISSING_NOTE);
  assert.equal(ACK_SETTLE_MS, 60_000);
  assert.equal(describeModelSettings(null).reviewerLabel, DEFAULT_REVIEWER_MODEL);
});

// ── Mission Board ──

const TS = '2026-12-10T10:00:00.000Z';
const card = (board = {}, run = {}) => ({
  timestamp: TS, branch: 'feat/a', verdict: 'PASS', title: 'A task', ...run,
  board: { mode: 'active', status: 'needs_eye', closedReason: null, verifiedMerge: false, pr: null, ...board },
});
const ghPr = (number, over = {}) => ({
  number, url: `https://github.com/example/repo/pull/${number}`, title: `PR ${number}`, state: 'OPEN', isDraft: false, headRefOid: null, updatedAt: null, mergedAt: null, ...over,
});
const present = (board, run) => bucketBoardRuns({ activeRuns: [card(board, run)] }).present[0];
const past = (board, run) => bucketBoardRuns({ historyRuns: [card({ mode: 'closed', ...board }, run)] }).past[0];
const EMPTY = { present: [], future: [], past: [], counts: { running: 0, needsAttention: 0, readyToMerge: 0, active: 0, planned: 0, past: 0 } };

for (const [label, input] of [
  ['null', null], ['undefined', undefined], ['an empty object', {}],
  ['non-array lists', { activeRuns: 'x', historyRuns: 7, futureTasks: { open: null }, queue: { pending: {} }, cycles: null }],
]) {
  test(`board: ${label} gives empty buckets, not a crash`, () => assert.deepEqual(bucketBoardRuns(input), EMPTY));
}

test('board: a run without board facts asks for attention and is never called good', () => {
  const item = bucketBoardRuns({ activeRuns: [{}] }).present[0];
  assert.deepEqual([item.kind, item.tone, item.title, item.branch, item.timestamp, item.prUrl], ['needs-attention', 'warn', 'Builder run', null, null, null]);
});

test('board: ready PR → ready to merge, with its number and link', () => {
  const item = present({ status: 'ready', pr: ghPr(7) });
  assert.deepEqual([item.kind, item.label, item.tone, item.prNumber, item.prUrl], ['ready-to-merge', 'PR #7 Ready for Decision', 'ok', 7, ghPr(7).url]);
  assert.equal(item.summary, 'Local checks and review passed. Confirm GitHub CI, then merge.', 'without a server verdict, CI is left to the founder');
});

const SHA = 'a1b2c3d4'.repeat(5);
const readiness = (reasonCode, reason = `Reason for ${reasonCode}.`) => ({ eligible: reasonCode === 'ready', reasonCode, reason, checks: {} });
const readyCard = (mergeReadiness, { pr = {}, ...board } = {}) => present({ status: 'ready', pr: ghPr(7, { headRefOid: SHA, ...pr }), mergeReadiness, ...board });

test('board: a ready PR that passed every gate can be merged and says why, with the real server verdict', () => {
  const pr = ghPr(7, {
    headRefOid: SHA, headRefName: 'feat/a', baseRefName: 'main', isCrossRepository: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    reviewDecision: '', statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }],
  });
  const real = evaluateMergeReadiness(pr, { git: { stashedBranches: [], baseBranch: 'main' }, run: { verdict: 'PASS', commit_sha: SHA }, reviewMatchesPr: true });
  const item = readyCard(real);
  assert.deepEqual([item.kind, item.label, item.tone, item.summary], ['ready-to-merge', 'PR #7 Ready for Decision', 'ok', 'All GitHub CI checks passed and the reviewed commit matches.']);
  assert.equal(canMergeBoardItem(item), true);
  assert.equal(readyCard(readiness('ready', '')).summary, 'All GitHub CI checks passed and the reviewed commit matches.', 'without a reason');
});

for (const [code, tone] of [['ci_failing', 'warn'], ['merge_conflict', 'warn'], ['ci_pending', 'info'], ['ci_none', 'info']]) {
  test(`board: a ready PR held back by ${code} says so and cannot be merged`, () => {
    const item = readyCard(readiness(code));
    assert.deepEqual([item.kind, item.label, item.tone, item.summary], ['ready-to-merge', 'PR #7 Ready for Decision', tone, `Reason for ${code}.`]);
    assert.equal(canMergeBoardItem(item), false);
    assert.equal(readyCard(readiness(code, '')).summary, 'Local checks and review passed. Confirm GitHub CI, then merge.', 'without a reason');
  });
}

test('board: merging needs a server verdict, a full commit ID, a PR number, and the ready status', () => {
  for (const missing of [null, undefined]) {
    const item = readyCard(missing);
    assert.deepEqual([item.tone, item.summary, canMergeBoardItem(item)], ['ok', 'Local checks and review passed. Confirm GitHub CI, then merge.', false]);
  }
  const ok = readiness('ready');
  for (const headRefOid of [null, undefined, '', SHA.slice(0, 7), `${SHA}0`, `${SHA}\n`, 'g'.repeat(40)]) {
    assert.equal(canMergeBoardItem(readyCard(ok, { pr: { headRefOid } })), false, String(headRefOid));
  }
  for (const status of ['parked', 'pr_draft', 'pr_open', 'pr_unreviewed', 'changes_since_review', 'passed_local', 'needs_eye']) {
    assert.equal(canMergeBoardItem(readyCard(ok, { status })), false, status);
  }
  const good = readyCard(ok);
  assert.equal(canMergeBoardItem(good), true);
  for (const over of [{ prNumber: null }, { prNumber: 0 }, { prNumber: 1.5 }, { kind: 'past' }, { kind: 'active' }, { run: null }]) {
    assert.equal(canMergeBoardItem({ ...good, ...over }), false, JSON.stringify(over));
  }
  assert.equal(canMergeBoardItem(readyCard({ ...ok, eligible: 'true' })), false, 'only a real true counts');
});

test('board: a failed run needs the founder and never quotes raw output', () => {
  const item = present({}, { verdict: 'NEEDS_HUMAN', issue: 'reviewer FAIL: RAW_TRACE in lib/a.mjs' });
  assert.deepEqual([item.kind, item.label, item.summary], ['needs-attention', 'Needs Your Eye', 'The Reviewer found problems that still need fixing. Nothing was merged.']);
});

test('board: parked queue work needs the founder', () => {
  const item = present({ status: 'parked' });
  assert.deepEqual([item.kind, item.label], ['needs-attention', 'Work Parked · Review Needed']);
});

test('board: a fix pushed after a failed run is shown calmly, like the server count', () => {
  const item = present({ pr: ghPr(8), codeUpdatedSinceRun: true }, { verdict: 'NEEDS_HUMAN' });
  assert.deepEqual([item.kind, item.label], ['active', 'PR #8 Open · Updated Since Last Run']);
});

for (const [status, label, tone] of [
  ['passed_local', 'Passed Locally', 'ok'], ['pr_unverified', 'Review Passed · PR Unverified', 'info'], ['pr_not_open', 'Review Passed · PR Not Open', 'muted'],
  ['pr_draft', 'PR #9 Draft', 'muted'], ['changes_since_review', 'PR #9 Open · Updated Since Last Run', 'info'],
  ['pr_unreviewed', 'PR #9 Open · Not the Reviewed Code', 'warn'], ['pr_open', 'PR #9 Open', 'muted'],
]) {
  test(`board: status ${status} is active, never "ready to merge"`, () => {
    const item = present({ status, pr: ghPr(9) });
    assert.deepEqual([item.kind, item.label, item.tone], ['active', label, tone]);
  });
}

test('board: present is ordered running, needs attention, ready, active — and counted', () => {
  const b = bucketBoardRuns({
    activeRuns: [card({ status: 'passed_local' }), card({ status: 'ready', pr: ghPr(1) }), card()],
    job: { jobId: 'j1', status: 'running', mode: 'single', branch: 'feat/j', startedAt: TS },
  });
  assert.deepEqual(b.present.map((i) => i.kind), ['running', 'needs-attention', 'ready-to-merge', 'active']);
  assert.deepEqual(b.counts, { running: 1, needsAttention: 1, readyToMerge: 1, active: 1, planned: 0, past: 0 });
});

test('board: a finished job is not shown as running', () => {
  assert.deepEqual(bucketBoardRuns({ job: { jobId: 'j1', status: 'done', mode: 'single' } }).present, []);
});

test('board: a merge is claimed only with proof, naming the PR that proves it', () => {
  const pr = ghPr(4, { state: 'MERGED', mergedAt: '2026-12-11T10:00:00.000Z' });
  const proven = past({ verifiedMerge: true, closedReason: 'merged', pr }, { pr_url: pr.url });
  assert.deepEqual([proven.kind, proven.label, proven.tone, proven.prNumber], ['past', 'Merged (PR #4)', 'ok', 4]);
  const unproven = past({ closedReason: 'merged' });
  assert.deepEqual([unproven.label, unproven.tone], ['Closed · Merge not verified', 'muted']);
});

test('board: a PR merged with another commit than the reviewed one always shows the warning', () => {
  const pr = ghPr(4, { state: 'MERGED', mergedAt: '2026-12-11T10:00:00.000Z' });
  const WARNING = 'This pull request merged on GitHub with a different commit than the one Studio reviewed.';
  const learning = { what: 'A nice new button.' };
  for (const board of [{ mergedAfterReview: true }, { status: 'merged_unverified' }]) {
    const item = past({ closedReason: 'merged', pr, ...board }, { pr_url: pr.url, learning });
    assert.deepEqual([item.kind, item.label, item.tone, item.summary], ['past', 'PR #4 Merged · Changed after review', 'warn', WARNING]);
  }
  assert.equal(past({ closedReason: 'merged', mergedAfterReview: true }).label, 'Merged · Changed after review', 'no PR number');
  const legacy = past({ closedReason: 'merged', mergedAfterReview: false, pr }, { learning });
  assert.deepEqual([legacy.label, legacy.tone, legacy.summary], ['Closed · Merge not verified', 'muted', learning.what]);
});

test('board: a merge proven by Git never borrows a PR that closed without merging', () => {
  const item = past({ verifiedMerge: true, closedReason: 'merged', pr: ghPr(5, { state: 'CLOSED' }) });
  assert.deepEqual([item.label, item.prNumber, item.prUrl], ['Merged', null, null]);
});

for (const [name, board, label] of [
  ['a PR closed without merging', { closedReason: 'pr_closed' }, 'Closed without merge'],
  ['a branch that is gone', {}, 'Branch no longer local'],
  ['a failure whose branch is gone, even if marked resolved', { resolved: true }, 'Branch no longer local'],
  ['a superseded run', { mode: 'superseded' }, 'Older attempt'],
  ['an archived run', { mode: 'archived' }, 'Paused'],
]) {
  test(`board: past shows ${name} as "${label}"`, () => {
    const item = past(board, { verdict: 'NEEDS_HUMAN' });
    assert.deepEqual([item.label, item.tone], [label, 'muted']);
  });
}

test('board: past count uses the server total when only the newest history was sent', () => {
  assert.equal(bucketBoardRuns({ historyRuns: [card({ mode: 'closed' })], boardSummary: { historyCount: 60 } }).counts.past, 60);
});

test('board: future lists North Star, next priority, open tasks, weekly items, then the queue, without repeats', () => {
  const items = [{ id: 'a', title: 'Do `next`', done: false }, { id: 'b', title: 'Weekly', done: false }, { id: 'c', title: 'Finished', done: true }];
  const b = bucketBoardRuns({
    cycles: {
      schemaVersion: 2,
      activeCycleId: 'c1',
      cycles: [
        { id: 'c0', status: 'archived', northStar: 'Old star', cycleTitle: 'Old', weeks: [] },
        { id: 'c1', status: 'active', northStar: '**New** star', cycleTitle: 'Now', weeks: [{ id: 'w1', label: 'Week 1', items }] },
      ],
    },
    activeTask: 'Do next',
    futureTasks: { open: ['Later'], done: ['Gone'] },
    queue: { pending: [{ file: '01-q.md', title: 'Queued', eligible: true }, { file: '02-q.md', title: '', eligible: false }] },
  });
  assert.deepEqual(b.future.map((f) => [f.kind, f.title]), [
    ['north-star', 'New star'], ['next-priority', 'Do next'], ['planned', 'Later'], ['planned', 'Weekly'], ['queued', 'Queued'], ['queued', '02-q.md'],
  ]);
  assert.equal(b.future.at(-1).summary, 'In the queue, but not ready to run yet');
  assert.equal(b.counts.planned, 4);
});

test('board: only a real GitHub pull request address becomes a link', () => {
  for (const url of ['javascript:alert(1)', 'https://github.com.evil.test/a/b/pull/1', 'https://example.invalid/pull/1', 'https://github.com/a/b/issues/1']) {
    assert.equal(present({ status: 'passed_local' }, { pr_url: url }).prUrl, null, url);
  }
});

test('board: titles come from the brief when no title is recorded, and long ones are clipped', () => {
  assert.equal(present({}, { title: null, brief: 'queue/03-fix_the-login.md' }).title, 'Fix the login');
  assert.equal(present({}, { title: 'x'.repeat(300) }).title.length, 140);
});

const FAILED = { timestamp: TS, branch: 'feat/x', verdict: 'NEEDS_HUMAN', title: 'Fail', rounds: 2 };
const PR_ONLY = { ...ghPr(99), headRefName: 'feat/pr-only', updatedAt: '2026-12-09T10:00:00.000Z' };
const serverBoard = (runs, pr = PR_ONLY) => classifyBoardRuns(runs, {}, { status: 'ok', openPrs: [pr], closedPrs: [] });

test('board: card keys equal activeCardsOf on the server', () => {
  const board = serverBoard([FAILED]);
  const keys = activeCardsOf(board).map((c) => c.key).sort();
  assert.deepEqual(keys, [`feat/x|${TS}`, `pr|${PR_ONLY.url}`]);
  assert.deepEqual(bucketBoardRuns(board).present.map((i) => i.key).sort(), keys);
});

test('server activeCardsOf: a PR edit keeps the key, a newer failure gets a new one', () => {
  const before = activeCardsOf(serverBoard([FAILED])).map((c) => c.key).sort();
  const edited = serverBoard([FAILED], { ...PR_ONLY, title: 'Edited', updatedAt: '2026-12-12T10:00:00.000Z' });
  assert.deepEqual(activeCardsOf(edited).map((c) => c.key).sort(), before);
  const newer = activeCardsOf(serverBoard([{ ...FAILED, timestamp: '2026-12-13T10:00:00.000Z' }, FAILED])).find((c) => c.key.startsWith('feat/x|'));
  assert.deepEqual([before.includes(newer.key), newer.needsEye], [false, true]);
});

// ── Stale and dismissed cards ──

const DAY_MS = 24 * 60 * 60 * 1000;
const NBSP_KEY = `\u00A0feat/nb|${TS}\u00A0`;

test('board: a failure over 14 days old is calm and leaves the attention count, like the server count', () => {
  const old = card({ stale: true, runKey: 'k' }, { verdict: 'NEEDS_HUMAN' });
  const b = bucketBoardRuns({ activeRuns: [old] });
  assert.deepEqual([b.present[0].kind, b.present[0].label, b.present[0].tone], ['active', 'Older unresolved', 'muted']);
  assert.equal(b.present[0].summary, 'This run stopped and needs a look. Nothing was merged.');
  assert.deepEqual([b.counts.needsAttention, b.counts.active], [0, 1]);
  assert.equal(present({ stale: true, pr: ghPr(8), codeUpdatedSinceRun: true }, { verdict: 'NEEDS_HUMAN' }).label, 'PR #8 Open · Updated Since Last Run');

  const board = classifyBoardRuns([{ ...FAILED, branch: 'feat/old' }, { ...FAILED, timestamp: new Date(Date.parse(TS) + 15 * DAY_MS).toISOString() }], {}, { status: 'ok', openPrs: [], closedPrs: [] }, { nowMs: Date.parse(TS) + 16 * DAY_MS });
  assert.equal(board.staleNeedsEyeCount, 1);
  const counts = [board.boardSummary.needsEyeCount, activeCardsOf(board).filter((c) => c.needsEye).length, bucketBoardRuns(board).counts.needsAttention];
  assert.deepEqual(counts, [1, 1, 1], 'summary, rail cards, and board agree');
});

const dismissedFace = (board, run) => {
  const [item] = dismissedBoardItems([card({ mode: 'dismissed', status: 'dismissed', dismissed: true, runKey: 'k', ...board }, run)]);
  return [item.kind, item.label, item.tone, item.summary];
};

test('board: a dismissed card says "Dismissed" even when the run was resolved or merged', () => {
  const [kind, label, tone] = dismissedFace({ resolved: true, verifiedMerge: true, resolvedLabel: 'Resolved by PR #3' }, { verdict: 'NEEDS_HUMAN' });
  assert.deepEqual([kind, label, tone], ['past', 'Dismissed', 'muted']);
  assert.equal(past({ mode: 'closed', dismissed: true }).label, 'Dismissed');
  assert.deepEqual(dismissedBoardItems(null), []);
});

for (const [originalStatus, summary] of [
  ['passed_local', 'Checks and review passed on this machine. No pull request is recorded yet.'],
  ['pr_unverified', 'Review passed, but GitHub could not confirm the pull request right now.'],
  ['pr_not_open', 'Review passed, but its pull request is not open on GitHub.'],
  ['ready', 'Checks and review passed.'],
  [undefined, 'Checks and review passed.'],
]) {
  test(`board: dismissed passed work (${originalStatus ?? 'status not recorded'}) is never described as a failure`, () => {
    const shown = dismissedFace({ originalStatus }, { learning: null }).at(-1);
    assert.equal(shown, summary);
    assert.doesNotMatch(shown, /stopped|needs a look/);
    assert.equal(dismissedFace({ originalStatus }, { learning: { what: 'Added **login**.' } }).at(-1), 'Added login.');
  });
}

test('board: a dismissed failure keeps its plain-English reason, not its learning card', () => {
  const run = { verdict: 'BUILDER_ERROR', issue: 'timed out', learning: { what: 'Added login.' } };
  assert.equal(dismissedFace({ originalStatus: 'needs_eye' }, run).at(-1), 'The Builder ran out of time before finishing. Nothing was merged.');
});

test('dismiss: offered only for a card the server allows, with a key, once GitHub has answered', () => {
  const failure = present({ runKey: 'k', dismissable: true }, { verdict: 'NEEDS_HUMAN' });
  assert.equal(canDismissBoardItem(failure, false), true);
  assert.equal(canDismissBoardItem(failure, true), false, 'GitHub is still being checked');
  const running = bucketBoardRuns({ job: { jobId: 'j', status: 'running', mode: 'single' } }).present[0];
  assert.equal(canDismissBoardItem(running), false);
  assert.equal(canDismissBoardItem({ ...failure, kind: 'running' }), false);
  for (const [name, board] of [
    ['parked', { status: 'parked', runKey: 'k', dismissable: false }], ['open PR', { status: 'ready', pr: ghPr(1), runKey: 'k', dismissable: false }],
    ['no key', { dismissable: true }], ['empty key', { runKey: '', dismissable: true }], ['not said to be dismissable', { runKey: 'k' }],
  ]) assert.equal(canDismissBoardItem(present(board)), false, name);
});

test('dismiss: run keys keep their leading and trailing Unicode whitespace', () => {
  const item = present({ runKey: NBSP_KEY, dismissable: true });
  assert.deepEqual([item.key, item.run.board.runKey], [NBSP_KEY, NBSP_KEY]);
  assert.equal(dismissedBoardItems([card({ dismissed: true, runKey: NBSP_KEY })])[0].key, NBSP_KEY);
  assert.deepEqual(chunkDismissKeys([NBSP_KEY, NBSP_KEY.trim()]), [[NBSP_KEY, NBSP_KEY.trim()]]);
});

test('dismiss: keys are sent once each, in order, in requests of at most 100', () => {
  assert.deepEqual(chunkDismissKeys([]), []);
  assert.deepEqual(chunkDismissKeys(['', '']), []);
  assert.deepEqual(chunkDismissKeys(['b', 'a', '', 'b']), [['b', 'a']]);
  const keys = Array.from({ length: 105 }, (_, i) => `k${i}`);
  const chunks = chunkDismissKeys(keys);
  assert.deepEqual(chunks.map((c) => c.length), [100, 5]);
  assert.deepEqual(chunks.flat(), keys);
});

test('dismiss: requests are measured in UTF-8 bytes, and one oversized key still gets its own request', () => {
  const size = (chunk) => Buffer.byteLength(JSON.stringify({ keys: chunk }), 'utf8');
  const keys = Array.from({ length: 100 }, (_, i) => `${'日'.repeat(230)}${i}`);
  assert.ok(size(keys) > 48 * 1024);
  const chunks = chunkDismissKeys(keys);
  assert.equal(chunks.length, 2);
  for (const chunk of chunks) assert.ok(size(chunk) <= 48 * 1024);
  assert.deepEqual(chunks.flat(), keys);
  assert.ok(size([...chunks[0], chunks[1][0]]) > 48 * 1024, 'the first request is filled right up to the limit');
  const exact = size(['aa', '"\\']);
  assert.equal(chunkDismissKeys(['aa', '"\\'], 100, exact).length, 1);
  assert.equal(chunkDismissKeys(['aa', '"\\'], 100, exact - 1).length, 2);
  assert.deepEqual(chunkDismissKeys(['a', 'x'.repeat(50), 'b'], 100, 20), [['a'], ['x'.repeat(50)], ['b']]);
});

test('leftover dismissals: plain-English labels that never show the raw key', () => {
  const key = `sha256:${'ab'.repeat(32)}`;
  const label = (over) => orphanDismissedLabel({ key, dismissedAt: TS, reason: 'unmatched', branch: null, title: null, timestamp: null, ...over });
  assert.equal(label({}), 'Older dismissed item (no longer on the board)');
  assert.equal(label({ reason: 'protected_active', title: 'Fix **login**', branch: 'feat/a' }), 'Fix login · Now has an open pull request or parked stash');
  assert.equal(label({ reason: 'closed_or_superseded', branch: 'feat/a' }), 'feat/a · Branch already merged, closed, or superseded');
  for (const reason of ['protected_active', 'closed_or_superseded', 'unmatched', 'something new']) assert.ok(!label({ reason }).includes('sha256:'), reason);
});

// ── Kaizen confidence ──

for (const [runs, label, tone] of [
  [0, 'Early Sample (<10)', 'warn'], [1, 'Early Sample (<10)', 'warn'], [9, 'Early Sample (<10)', 'warn'], [10, 'Supported (10+)', 'ok'], [50, 'Supported (10+)', 'ok'],
]) {
  test(`confidence: ${runs} runs → ${label}`, () => assert.deepEqual(confidenceBadge(null, runs), { label, tone }));
}

test('confidence: a tier and a run count that disagree fall back to the cautious label', () => {
  assert.equal(confidenceBadge('supported', 9).label, 'Early Sample (<10)');
  assert.equal(confidenceBadge('early', 50).label, 'Early Sample (<10)');
  assert.equal(confidenceBadge('supported', null).label, 'Supported (10+)');
});

test('confidence: missing or unusable counts are never "Supported"', () => {
  for (const n of [null, undefined, NaN, Infinity]) assert.equal(confidenceBadge(null, n).label, 'Early Sample (<10)', String(n));
});

// ── Kaizen in plain English ──

for (const [slug, name] of [
  ['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5', 'Claude Sonnet 5'], ['claude-haiku-5.5', 'Claude Haiku 5.5'],
  ['gpt-6.3-astra', 'GPT-6.3 Astra'], ['gpt-6-astra-mini', 'GPT-6 Astra Mini'], ['gpt-6.3-32k', 'GPT-6.3 32k'],
  ['(not recorded)', 'Model not recorded'], ['', 'Model not recorded'], ['  ', 'Model not recorded'], ['custom-model-v1', 'Custom model'],
]) {
  test(`kaizen names: "${slug}" → ${name}`, () => assert.equal(formatKaizenModelName(slug), name));
}

test('kaizen drift: a lower rate after the baseline is a fall', () => {
  assert.equal(plainCusumSummary({ baseline_pct: 80, recent_pct: 40, runs: 12 }), 'First-try approvals fell from a 80% baseline to 40% across the rest of the 12 runs.');
  assert.ok(plainCusumSummary({ baseline_pct: 80, recent_pct: 40 }).endsWith('the rest of the recorded runs.'));
});

test('kaizen drift: a rate that did not fall claims neither recovery nor a current rate, whenever the alarm came', () => {
  for (const alarm_index of [11, 23]) {
    const said = plainCusumSummary({ baseline_pct: 63, recent_pct: 75, runs: 24, alarm_index });
    assert.equal(said, 'A drop in first-try approvals was flagged during the 24 runs (aggregate 75% after the 63% baseline — open Developer View for when it triggered).');
    assert.doesNotMatch(said, /recover|improv|\bnow\b|since|fell/i);
  }
  assert.match(plainCusumSummary({ baseline_pct: 63, recent_pct: 63, runs: 24 }), /^A drop in first-try approvals was flagged/);
});

test('kaizen drift: missing percentages are never filled in', () => {
  for (const alert of [{}, { baseline_pct: 80 }, { baseline_pct: null, recent_pct: 40 }, { baseline_pct: '80', recent_pct: 40 }]) {
    assert.equal(plainCusumSummary(alert), 'A shift in first-try approvals was flagged — open Developer View for details.');
  }
});

test('kaizen drift: older-versus-newer alerts read as plain sentences', () => {
  const SHIFTED = 'Recent performance shifted compared with earlier runs — open Developer View for details.';
  for (const [raw, heading, body] of [
    ['builder (claude-opus-5-6): whole-run Round-1 pass rate dropped 80% → 40% (5 older vs 5 recent runs)', 'Builder · Claude Opus 5.6', 'First-try approvals dropped from 80% to 40% compared with earlier runs.'],
    ['reviewer (gpt-6-astra-mini): end-to-end median duration jumped 5m0s → 12m30s', 'Reviewer · GPT-6 Astra Mini', 'Typical run time jumped from 5m0s to 12m30s.'],
    ['reviewer ((not recorded)): something new', 'Reviewer · Model not recorded', SHIFTED],
    ['Round-1 went sideways', 'Crew pace shifted', SHIFTED],
    ['', 'Crew pace shifted', SHIFTED],
  ]) assert.deepEqual(plainDriftAlert(raw), { heading, body }, raw);
});

const RULES = { layer1_lines: 150, layer1_limit: 200, stale_custom_files: [], unverified_custom_files: [], warnings: [] };
const rulesLine = (over) => plainUpkeepSummary({ ...RULES, ...over }, {}).rules;

test('kaizen upkeep: without Git history, healthy rules are not called up to date and no cause is guessed', () => {
  const { rules, audit } = plainUpkeepSummary(RULES, { commits: null, threshold: 15, due: false });
  assert.deepEqual(rules, {
    plain: 'Core project rules are within their compact size target (no stale-file or reading issues reported).',
    dev: 'Core rules use 150 of 200 lines.', badge: 'Healthy', tone: 'ok',
  });
  assert.deepEqual(audit, {
    plain: 'Commit history could not be checked for the next whole-project audit.',
    dev: 'Commit history could not be checked toward the next whole-project audit.', badge: 'Not known', tone: '',
  });
  assert.doesNotMatch(JSON.stringify([rules, audit]), /up to date|No Git history/i);
});

test('kaizen upkeep: each rules problem has its own badge, sentence, and exact counts', () => {
  const file = { file: 'AGENTS.md', custom_blocks: 1 };
  for (const [over, badge, plain, dev] of [
    [{ layer1_lines: 201 }, 'Over budget', /grown past their compact size target/, 'Core rules use 201 of 200 lines.'],
    [{ stale_custom_files: [file] }, 'Worth a look', /not been refreshed in a while — worth/, 'Core rules use 150 of 200 lines, 1 stale custom file(s).'],
    [{ unverified_custom_files: [file, file] }, 'Worth a look', /files are missing renewal info/, 'Core rules use 150 of 200 lines, 2 custom file(s) missing renewal info.'],
    [{ stale_custom_files: [file], unverified_custom_files: [file] }, 'Worth a look', /in a while, and some are missing renewal info/,
      'Core rules use 150 of 200 lines, 1 stale custom file(s), 1 custom file(s) missing renewal info.'],
    [{ warnings: ['bad markers'] }, 'Needs a check', /could not be read cleanly/, 'Core rules use 150 of 200 lines, 1 warning(s).'],
    [{ warnings: ['bad markers'], layer1_lines: 201, stale_custom_files: [file] }, 'Needs a check', /could not be read cleanly/,
      'Core rules use 201 of 200 lines, 1 stale custom file(s), 1 warning(s).'],
  ]) {
    const line = rulesLine(over);
    assert.deepEqual([line.badge, line.tone, line.dev], [badge, 'warn', dev]);
    assert.match(line.plain, plain);
  }
  assert.equal(rulesLine({ layer1_lines: 200 }).badge, 'Healthy', 'exactly at the limit is within it');
});

test('kaizen upkeep: missing line counts are not known, never healthy', () => {
  const { rules } = plainUpkeepSummary({}, {});
  assert.deepEqual([rules.badge, rules.tone, rules.plain, rules.dev],
    ['Not known', '', 'Core project rules could not be checked for this project.', 'Core rules use — of — lines.']);
});

test('kaizen upkeep: the whole-project audit is due or on track', () => {
  const audit = (commits, due) => plainUpkeepSummary(RULES, { commits, threshold: 15, due }).audit;
  assert.deepEqual(audit(16, true), {
    plain: 'Enough changes have piled up for a full whole-project audit before shipping more features.',
    dev: '16 of 15 commits toward the next whole-project audit.', badge: 'Audit due', tone: 'warn',
  });
  assert.deepEqual(audit(4, false), {
    plain: 'On track — no whole-project audit is due yet.', dev: '4 of 15 commits toward the next whole-project audit.', badge: 'On track', tone: 'ok',
  });
});

// ── PR Playback ──

const attempt = (n, outcome, over = {}) => ({ attempt: n, max_rounds: 2, stage: 'reviewer', outcome, duration_ms: 61000, timestamp: TS, ...over });

test('playback: recorded rounds become readable steps', () => {
  const s = summarizePlaybackItem({ has_round_history: true, attempts: [attempt(1, 'FAIL'), attempt(2, 'PASS')] });
  assert.deepEqual([s.hasRoundHistory, s.roundHistoryNote], [true, null]);
  assert.deepEqual(s.rounds.map((r) => [r.round, r.maxRounds, r.tone, r.summary, r.duration]), [
    [1, 2, 'warn', 'Reviewer: sent this round back', '1m 1s'], [2, 2, 'ok', 'Reviewer: passed', '1m 1s'],
  ]);
});

test('playback: an errored or unknown round is never shown as passed', () => {
  const s = summarizePlaybackItem({ has_round_history: true, attempts: [attempt(1, 'ERROR', { stage: 'builder' }), { outcome: null, stage: 'mystery' }] });
  assert.deepEqual(s.rounds.map((r) => [r.stage, r.tone]), [['Builder', 'err'], ['Stage not recorded', 'muted']]);
  assert.deepEqual([s.rounds[1].outcome, s.rounds[1].duration, s.rounds[1].round], ['Not recorded', '—', null]);
});

test('playback: without round history the note says so and no rounds are shown', () => {
  const s = summarizePlaybackItem({ has_round_history: false, attempts: [attempt(1, 'PASS')], round_history_note: null });
  assert.deepEqual([s.hasRoundHistory, s.roundHistoryNote, s.rounds], [false, 'Round-level history not recorded', []]);
});

test('playback: partial history keeps the server note', () => {
  const note = 'Only 1 of 2 rounds recorded';
  assert.equal(summarizePlaybackItem({ has_round_history: true, round_history_note: note, attempts: [attempt(2, 'PASS')] }).roundHistoryNote, note);
});

test('playback: a missing item shows 10 unrecorded stations and no safeguards', () => {
  for (const item of [null, undefined, {}]) {
    const s = summarizePlaybackItem(item);
    assert.equal(s.nodes.length, 10);
    assert.ok(s.nodes.every((n) => n.status === 'unrecorded' && n.tone === 'muted' && n.detail === 'Not recorded'));
    assert.deepEqual([s.activeStandbyIds, s.hasRoundHistory], [[], false]);
  }
});

test('playback: station statuses map to tones; an unknown status is unrecorded', () => {
  const statuses = ['completed', 'blocked', 'pending', 'skipped', 'constructor'];
  const s = summarizePlaybackItem({ spine_nodes: statuses.map((status, i) => ({ id: `0${i + 1}`, status, detail: `d${i}` })) });
  assert.deepEqual(s.nodes.slice(0, 5).map((n) => [n.status, n.tone]), [
    ['completed', 'ok'], ['blocked', 'err'], ['pending', 'info'], ['skipped', 'muted'], ['unrecorded', 'muted'],
  ]);
});

test('playback: a linked PR shows on the commit and merge stations', () => {
  const s = summarizePlaybackItem({
    linked_pr: { pr_number: 12 },
    spine_nodes: [{ id: '08', status: 'completed', detail: 'PR #12' }, { id: '09', status: 'pending', detail: 'PR #12 is waiting for the Boss' }],
  });
  assert.deepEqual(s.nodes.slice(7, 9).map((n) => [n.key, n.detail, n.tone]), [['commit_pr', 'PR #12', 'ok'], ['boss_merge', 'PR #12 is waiting for the Boss', 'info']]);
});

for (const [trigger, id] of [
  ['round2_retry', 'round2_retry'], ['watchdog', 'watchdog'], ['reviewer_tamper', 'reviewer_guard'], ['policy_refusal', 'reviewer_guard'],
  ['hidden_file_guard', 'hidden_file_guard'], ['radar_v2', 'radar_v2'], ['test_count_guard', 'radar_v2'], ['push_guard', 'push_guard'], ['secret_guard', 'secret_guard'],
]) {
  test(`playback: trigger ${trigger} lights exactly the ${id} safeguard`, () => {
    assert.deepEqual(summarizePlaybackItem({ standby_triggered: [trigger] }).activeStandbyIds, [id]);
  });
}

test('playback: unknown triggers light nothing; a Git tamper verdict lights its own guard', () => {
  assert.deepEqual(summarizePlaybackItem({ standby_triggered: ['nope', 'plan_review_revise'] }).activeStandbyIds, []);
  assert.deepEqual(summarizePlaybackItem({ verdict: 'BUILDER_GIT_TAMPER' }).activeStandbyIds, ['git_tamper']);
});

const activeLive = (over = {}) => ({ active: true, stale: false, phase: 'build', verdict: null, standby_triggered: [], ...over });
const LIVE_TRIGGERS = [
  ['round2_retry', 'round2_retry'], ['watchdog', 'watchdog'], ['git_tamper', 'git_tamper'], ['reviewer_tamper', 'reviewer_guard'],
  ['policy_refusal', 'reviewer_guard'], ['hidden_file_guard', 'hidden_file_guard'], ['radar_v2', 'radar_v2'], ['test_count_guard', 'radar_v2'],
  ['push_guard', 'push_guard'], ['secret_guard', 'secret_guard'],
];

test('live safeguards: the mapping covers exactly the triggers the runner may send', () => {
  assert.deepEqual(LIVE_TRIGGERS.map(([trigger]) => trigger).sort(), [...LIVE_STANDBY_TRIGGERS].sort());
});

for (const [trigger, id] of LIVE_TRIGGERS) {
  test(`live safeguards: trigger ${trigger} lights exactly the ${id} safeguard`, () => {
    assert.deepEqual(liveStandbyIds(activeLive({ standby_triggered: [trigger] })), [id]);
  });
}

test('live safeguards: shared triggers light one safeguard once, in the order of the list', () => {
  const ids = (...standby_triggered) => liveStandbyIds(activeLive({ standby_triggered }));
  assert.deepEqual(ids('test_count_guard', 'radar_v2'), ['radar_v2']);
  assert.deepEqual(ids('policy_refusal', 'reviewer_tamper'), ['reviewer_guard']);
  assert.deepEqual(ids(...LIVE_TRIGGERS.map(([trigger]) => trigger).reverse()), [
    'round2_retry', 'watchdog', 'git_tamper', 'reviewer_guard', 'hidden_file_guard', 'radar_v2', 'push_guard', 'secret_guard',
  ]);
});

test('live safeguards: unknown, non-string, or missing triggers light nothing', () => {
  assert.deepEqual(liveStandbyIds(activeLive({ standby_triggered: ['bogus', 'constructor', 'plan_review_revise', 7, null, {}, ['radar_v2']] })), []);
  for (const standby_triggered of [undefined, null, 'radar_v2', {}]) assert.deepEqual(liveStandbyIds(activeLive({ standby_triggered })), []);
});

test('live safeguards: a Git tamper verdict lights its guard while the run is active', () => {
  assert.deepEqual(liveStandbyIds(activeLive({ verdict: 'BUILDER_GIT_TAMPER' })), ['git_tamper']);
  assert.deepEqual(liveStandbyIds(activeLive({ verdict: 'BUILDER_GIT_TAMPER', standby_triggered: ['git_tamper'] })), ['git_tamper']);
});

test('live safeguards: no pulse, or a finished, idle, or stale one, lights nothing', () => {
  const lit = { standby_triggered: ['radar_v2'], verdict: 'BUILDER_GIT_TAMPER' };
  assert.deepEqual(liveStandbyIds(activeLive(lit)), ['git_tamper', 'radar_v2']);
  for (const live of [null, undefined, ...[{ active: false }, { phase: 'idle' }, { stale: true }].map((over) => activeLive({ ...lit, ...over }))]) {
    assert.deepEqual(liveStandbyIds(live), []);
  }
});

test('gear and lane badges: known values only', () => {
  assert.deepEqual(['gear1', 'gear2', 'gear3'].map(gearBadge), ['Gear 1 · Single Run', 'Gear 2 · Queue', 'Gear 3 · Mission'].map((label) => ({ label, tone: 'info' })));
  assert.deepEqual(['green', 'yellow', 'red'].map(laneBadge), [{ label: 'Green Lane', tone: 'ok' }, { label: 'Yellow Lane', tone: 'warn' }, { label: 'Red Lane', tone: 'err' }]);
  for (const bad of [null, undefined, '', 'gear4', 'GEAR1', 'blue', 1, {}, ['red'], 'constructor']) {
    assert.deepEqual([gearBadge(bad), laneBadge(bad)], [null, null], String(bad));
  }
});

test('execution modes: the 4 real modes in order, frozen, each with its words', () => {
  assert.deepEqual(OS_EXECUTION_GEARS.map((g) => g.id), ['adaptive', 'gear1', 'gear2', 'gear3']);
  assert.ok(Object.isFrozen(OS_EXECUTION_GEARS));
  for (const gear of OS_EXECUTION_GEARS) {
    for (const field of ['label', 'short', 'detail']) assert.ok(gear[field].trim().length > 0, `${gear.id} ${field}`);
    assert.ok(Object.isFrozen(gear), gear.id);
    if (gear.id !== 'adaptive') assert.equal(gear.label, gearBadge(gear.id).label);
  }
});

const GEAR_IDS = ['gear1', 'gear2', 'gear3'];
const NOT_GEARS = ['gear4', 'adaptive', 'constructor', '', null, undefined];

test('execution modes: a selected run shows its own recorded gear, never the live one', () => {
  const live = activeLive({ queue: null, gear: 'gear1' });
  for (const gear of GEAR_IDS) {
    assert.equal(activeExecutionGear({ gear }, live), gear);
    assert.equal(activeExecutionGear({ gear }, null), gear);
  }
  for (const gear of NOT_GEARS) assert.equal(activeExecutionGear({ gear }, live), null, String(gear));
  assert.equal(activeExecutionGear({}, live), null);
});

test('execution modes: the live view shows a gear only while a current pulse records it', () => {
  const queue = { index: 1, total: 2, items: [{ name: 'A', status: 'running' }, { name: 'B', status: 'waiting' }] };
  const shown = (over) => activeExecutionGear(null, activeLive({ queue: null, ...over }));
  for (const gear of GEAR_IDS) {
    assert.equal(shown({ gear }), gear, 'active');
    assert.equal(shown({ gear, queue }), gear, 'a queue that is still running');
    for (const phase of ['passed', 'needs_human']) assert.equal(shown({ gear, active: false, phase }), gear, phase);
    for (const over of [{ phase: 'idle' }, { active: false, phase: 'idle' }, { stale: true }, { active: false, phase: 'passed', queue }]) {
      assert.equal(shown({ gear, ...over }), null, JSON.stringify(over));
    }
  }
  for (const gear of NOT_GEARS) assert.equal(shown({ gear }), null, String(gear));
  assert.deepEqual([activeExecutionGear(null, null), activeExecutionGear(undefined, undefined)], [null, null]);
});

test('pass counter: plan passes and build rounds, never for a finished queue or an unknown round', () => {
  const label = (over) => passCounterLabel({ active: true, queue: null, phase: 'build', stage: null, round: 1, max_rounds: 2, ...over });
  const plan = { phase: 'plan_audit' };
  assert.deepEqual([label(plan), label({ ...plan, round: 2 }), label({ ...plan, round: 3, max_rounds: null })], ['Plan Pass 1/2', 'Plan Pass 2/2', 'Plan Pass 3']);
  assert.equal(label({ active: false, phase: 'needs_human', stage: 'plan_audit', round: 2 }), 'Plan Pass 2/2');
  assert.deepEqual([label({}), label({ round: 2 }), label({ max_rounds: null })], ['Round 1/2', 'Round 2/2', 'Round 1']);
  assert.equal(label({ active: false, phase: 'needs_human', stage: 'diff_audit', round: 2 }), 'Round 2/2');
  const queue = { index: 2, total: 2, items: [{ name: 'A', status: 'done' }, { name: 'B', status: 'done' }] };
  assert.equal(label({ active: false, queue, round: 2 }), null, 'a finished queue');
  assert.equal(label({ queue, round: 2 }), 'Round 2/2', 'a queue that is still running');
  for (const round of [0, -1, 1.5, NaN, null, undefined, '2']) assert.equal(label({ round }), null, String(round));
  for (const max_rounds of [0, -1, 1.5, NaN, undefined, '2']) assert.equal(label({ max_rounds }), 'Round 1', String(max_rounds));
  assert.deepEqual([passCounterLabel(null), passCounterLabel(undefined)], [null, null]);
});

test('playback: the plan-review loop breaker needs 3 REVISE verdicts in a row on one branch', () => {
  const ids = (verdicts, branch = 'feat/a') => summarizePlaybackItem({ plan_reviews: verdicts.map((verdict) => ({ branch, verdict })) }).activeStandbyIds;
  assert.deepEqual(ids(['REVISE', 'REVISE']), []);
  assert.deepEqual(ids(['REVISE', 'REVISE', 'REVISE']), ['plan_review_loop']);
  assert.deepEqual(ids(['REVISE', 'REVISE', 'APPROVE', 'REVISE']), []);
  assert.deepEqual(ids(['REVISE', 'ERROR', 'REVISE', 'REVISE']), ['plan_review_loop']);
  assert.deepEqual(ids(['REVISE', 'REVISE', 'REVISE'], null), []);
});

// ── Playback replay ──

const IDS = BLUEPRINT_SPINE_ANATOMY.map((s) => s.id);
const FACE_STATE = { completed: 'passed', blocked: 'blocked', pending: 'waiting', skipped: 'skipped', unrecorded: 'unrecorded' };
// `status` overrides stations by id; the rest are completed.
const replayItem = ({ status = {}, ...over } = {}) => ({
  run_id: 'r1', timestamp: TS, branch: 'feat/a', brief: 'Brief', verdict: 'PASS', rounds: 1, max_rounds: 2, duration_ms: 1000, issue: null,
  spine_nodes: IDS.map((id) => ({ id, status: status[id] ?? 'completed', detail: `d${id}` })),
  standby_triggered: [], has_round_history: (over.attempts ?? []).length > 0, round_history_note: null, attempts: [], plan_reviews: [],
  linked_pr: { pr_url: null, pr_state: null, pr_number: null }, ...over,
});
const stepName = (step) => (step.kind === 'station' ? step.nodeId : `${step.kind === 'round' ? 'round' : 'plan'} ${step.index + 1}`);

// Builds the replay, checks the rules every replay must obey, and reads it by step name.
function replayOf(item) {
  const summary = summarizePlaybackItem(item);
  const replay = buildPlaybackReplay(item, summary);
  const names = replay.steps.map(stepName);
  const last = names.length - 1;
  const seen = [];
  names.forEach((name, i) => {
    seen.push(...replay.newlyFiredIdsAt(i));
    assert.deepEqual(replay.firedIdsAt(i), summary.activeStandbyIds.filter((id) => seen.includes(id)), `fired at ${name}`);
    const node = summary.nodes.find((n) => n.id === replay.steps[i].nodeId);
    if (node.id === '08' && node.status === 'skipped') assert.deepEqual(replay.newlyFiredIdsAt(i), [], 'nothing fires at a skipped station 08');
    // A station after the newest station step is still waiting; rounds may only touch 04–06.
    const played = replay.steps.slice(0, i + 1);
    const reached = played.filter((s) => s.kind === 'station').at(-1).nodeId;
    const inRounds = played.some((s) => s.kind === 'round');
    for (const id of IDS.filter((x) => x > reached && !(inRounds && x <= '06'))) {
      assert.deepEqual(replay.facesAt(i).get(id), { state: 'waiting', detail: 'Not reached yet in this replay.' }, `${id} at ${name}`);
    }
  });
  assert.equal(seen.length, new Set(seen).size, 'each safeguard fires once');
  assert.deepEqual([...seen].sort(), [...summary.activeStandbyIds].sort());
  assert.deepEqual(replay.firedIdsAt(last), summary.activeStandbyIds);
  const merged = item.linked_pr.pr_state === 'MERGED';
  assert.deepEqual([...replay.facesAt(last)], summary.nodes.map((n) => [n.id, n.id === '09' && merged
    ? { state: FACE_STATE[n.status], label: 'Merged', detail: 'Merged on GitHub (local Sync not verified from logs).' }
    : { state: FACE_STATE[n.status], detail: n.detail }]));
  assert.deepEqual(replay.disclosuresAt(last), { showNeedsHumanBadge: item.verdict === 'NEEDS_HUMAN', showRoundHistoryNote: Boolean(summary.roundHistoryNote) });
  const facesAt = (name) => {
    assert.ok(names.includes(name), name);
    return replay.facesAt(names.indexOf(name));
  };
  return {
    replay, summary, names, facesAt,
    firesAt: Object.fromEntries(seen.map((id) => [id, names.find((_, i) => replay.newlyFiredIdsAt(i).includes(id))])),
    // Name of the first step that shows a disclosure; it must then stay shown.
    first: (key) => {
      const flags = names.map((_, i) => replay.disclosuresAt(i)[key]);
      const from = flags.indexOf(true);
      assert.ok(from === -1 || flags.slice(from).every(Boolean), `${key} never goes away again`);
      return from === -1 ? null : names[from];
    },
  };
}
const planReviews = (...rows) => rows.map(([verdict, streak]) => ({ branch: 'feat/a', verdict, ...(streak === undefined ? {} : { branch_revise_streak: streak }) }));

test('replay: an approval of another brief on the branch resets the streak, on real server data', () => {
  const review = (n, verdict, brief) => ({ timestamp: `2026-12-13T10:0${n}:00.000Z`, branch: 'feat/a', brief_sha256: brief.repeat(64), verdict });
  const run = { run_id: 'r1', timestamp: '2026-12-13T11:00:00.000Z', branch: 'feat/a', brief_sha256: 'a'.repeat(64), verdict: 'PASS', rounds: 1, max_rounds: 2, duration_ms: 60_000 };
  const [item] = buildPrPlayback({
    runs: [run],
    planReviews: [review(1, 'REVISE', 'a'), review(2, 'REVISE', 'a'), review(3, 'APPROVE', 'b'), review(4, 'REVISE', 'a'), review(5, 'APPROVE', 'a')],
  }).items;
  assert.deepEqual(item.plan_reviews.map((p) => [p.verdict, p.branch_revise_streak]), [['REVISE', 1], ['REVISE', 2], ['REVISE', 1], ['APPROVE', 0]]);
  assert.deepEqual(replayOf(item).summary.activeStandbyIds, []);
});

for (const [name, rows, step] of [
  ['strikes from another brief count, and a forced approval never clears it', [['REVISE', 2], ['REVISE', 3], ['APPROVE', 0]], 'plan 2'],
  ['an errored review never fires it', [['PLAN_REVIEW_ERROR', 3], ['APPROVE', 0]], undefined],
  ['null or malformed streaks never fire it', [['REVISE', null], ['REVISE', '3'], ['REVISE', NaN], ['REVISE', Infinity]], undefined],
  ['without server streaks, three in a row fire it and it stays lit', [['REVISE'], ['REVISE'], ['REVISE'], ['APPROVE']], 'plan 3'],
  ['without server streaks, an approval resets the count', [['REVISE'], ['REVISE'], ['APPROVE'], ['REVISE']], undefined],
]) {
  test(`replay: plan-review loop — ${name}`, () => {
    const { firesAt, summary } = replayOf(replayItem({ plan_reviews: planReviews(...rows) }));
    assert.equal(firesAt.plan_review_loop, step);
    assert.deepEqual(summary.activeStandbyIds, step ? ['plan_review_loop'] : []);
  });
}

test('replay: plan reviews follow station 02 and rounds follow 03, each on the station it stopped at', () => {
  const attempts = [
    attempt(1, 'FAIL', { stage: 'builder', reason_code: 'LOCKED_TESTS_MODIFIED' }), attempt(2, 'ERROR', { stage: 'builder' }),
    attempt(3, 'FAIL', { stage: 'radar' }), attempt(4, 'PASS'), attempt(5, null, { stage: 'mystery' }),
  ];
  const { replay, names } = replayOf(replayItem({ rounds: 5, attempts, plan_reviews: planReviews(['REVISE'], ['APPROVE']) }));
  assert.deepEqual(names, ['01', '02', 'plan 1', 'plan 2', '03', 'round 1', 'round 2', 'round 3', 'round 4', 'round 5', '04', '05', '06', '07', '08', '09', '10']);
  assert.deepEqual(replay.steps.filter((s) => s.kind === 'round').map((s) => s.nodeId), ['05', '04', '05', '06', '04']);
  assert.ok(replay.steps.filter((s) => s.kind === 'plan_review').every((s) => s.nodeId === '02'));
});

test('replay: one round proves the reviewer guard and the watchdog independently', () => {
  const tail = 'AND watchdog could not confirm reviewer process group termination';
  const at = (reason_code, issue, standby_triggered) => replayOf(replayItem({
    verdict: 'NEEDS_HUMAN', status: { '06': 'blocked', '08': 'skipped', '09': 'skipped' }, standby_triggered,
    attempts: [attempt(1, 'ERROR', { reason_code, issue })],
  })).firesAt;
  const both = at('REVIEWER_TAMPER', `working tree changed during the read-only review ${tail}`, ['watchdog', 'reviewer_tamper']);
  assert.deepEqual(both, { watchdog: 'round 1', reviewer_guard: 'round 1' });
  assert.deepEqual(at('SNAPSHOT_ERROR', `incomplete tamper snapshot after review ${tail}`, ['watchdog']), { watchdog: 'round 1' });
});

for (const [id, trigger, record] of [
  ['watchdog', 'watchdog', { reason_code: 'BUILDER_TIMEOUT' }],
  ['watchdog', 'watchdog', { issue: 'local verification timed out after 60s' }],
  ['reviewer_guard', 'policy_refusal', { reason_code: 'REVIEWER_POLICY_REFUSAL' }],
  ['hidden_file_guard', 'hidden_file_guard', { reason_code: 'HIDDEN_FILE_GUARD' }],
  ['hidden_file_guard', 'hidden_file_guard', { issue: 'hidden tracked-file guard blocked: x' }],
  ['radar_v2', 'radar_v2', { reason_code: 'TEST_SKIP_RADAR' }],
  ['radar_v2', 'test_count_guard', { issue: 'test-count guard blocked: x' }],
  ['secret_guard', 'secret_guard', { reason_code: 'SECRET_GUARD_BLOCKED' }],
]) {
  test(`replay: ${JSON.stringify(record)} places ${id} on its first round, and only when the summary lists it`, () => {
    const attempts = [attempt(1, 'FAIL', record), attempt(2, 'PASS', record)];
    const listed = replayItem({ rounds: 2, attempts, standby_triggered: [trigger, 'round2_retry'] });
    assert.deepEqual(replayOf(listed).firesAt, { [id]: 'round 1', round2_retry: 'round 2' });
    assert.deepEqual(replayOf(replayItem({ rounds: 2, attempts })).firesAt, {});
  });
}

test('replay: a hidden-file stop after the review belongs to station 08, unless a round recorded it', () => {
  const over = {
    verdict: 'APPROVED_STATE_CHANGED', issue: 'hidden tracked-file guard blocked: x', status: { '08': 'blocked', '09': 'skipped' },
    standby_triggered: ['hidden_file_guard'],
  };
  const at = (attempts) => replayOf(replayItem({ ...over, attempts })).firesAt;
  assert.deepEqual(at([attempt(1, 'PASS', { reason_code: 'REVIEWER_PASS' })]), { hidden_file_guard: '08' });
  assert.deepEqual(at([]), { hidden_file_guard: '08' });
  assert.deepEqual(at([attempt(1, 'ERROR', { stage: 'builder', reason_code: 'HIDDEN_FILE_GUARD' })]), { hidden_file_guard: 'round 1' });
});

test('replay: round evidence the server does not recognize never takes a safeguard from its real step, on real server data', () => {
  const run = {
    run_id: 'r1', timestamp: '2026-12-13T11:00:00.000Z', branch: 'feat/a', brief_sha256: 'a'.repeat(64), rounds: 2, max_rounds: 2, duration_ms: 60_000,
    verdict: 'APPROVED_STATE_CHANGED', issue: 'hidden tracked-file guard blocked: x',
  };
  const round = (n, over) => ({
    ...attempt(n, 'FAIL'), attempt_run_id: '2026-12-13T10:59:00.000Z-1', timestamp: `2026-12-13T10:59:${n * 25}.000Z`, duration_ms: 20_000,
    branch: 'feat/a', brief_sha256: run.brief_sha256, ...over,
  });
  const itemWith = (first) => buildPrPlayback({
    runs: [run], attempts: [round(1, first), round(2, { outcome: 'PASS', reason_code: 'REVIEWER_PASS', issue: null })],
  }).items[0];
  for (const first of [{ issue: ' hidden tracked-file guard blocked: x' }, { reason_code: ' HIDDEN_FILE_GUARD' }, { reason_code: 'HIDDEN_FILE_GUARD\n' }]) {
    const item = itemWith(first);
    assert.equal(item.attempts.length, 2);
    assert.deepEqual(replayOf(item).firesAt, { round2_retry: 'round 2', hidden_file_guard: '08' }, JSON.stringify(first));
  }
  assert.equal(replayOf(itemWith({ issue: 'hidden tracked-file guard blocked: x' })).firesAt.hidden_file_guard, 'round 1');
});

test('replay: without round history each safeguard fires at its own station, never at a skipped one', () => {
  const triggers = ['round2_retry', 'watchdog', 'reviewer_tamper', 'hidden_file_guard', 'radar_v2', 'push_guard', 'secret_guard'];
  const fixed = { round2_retry: '04', git_tamper: '04', radar_v2: '05', hidden_file_guard: '05', reviewer_guard: '06' };
  const at = (status) => replayOf(replayItem({ verdict: 'BUILDER_GIT_TAMPER', standby_triggered: triggers, status })).firesAt;
  assert.deepEqual(at({}), { ...fixed, watchdog: '04', push_guard: '08', secret_guard: '08' });
  assert.deepEqual(at({ '06': 'blocked', '08': 'skipped' }), { ...fixed, watchdog: '06', push_guard: '06', secret_guard: '05' });
  assert.deepEqual(at({ '08': 'skipped' }), { ...fixed, watchdog: '04', push_guard: '07', secret_guard: '05' });
  const everywhere = Object.fromEntries([...Object.keys(fixed), 'watchdog', 'push_guard', 'secret_guard'].map((id) => [id, '07']));
  assert.deepEqual(at(Object.fromEntries(IDS.map((id) => [id, 'skipped']))), everywhere);
});

const UNKNOWN_STOP = { '04': 'unrecorded', '05': 'unrecorded', '06': 'unrecorded', '08': 'skipped', '09': 'skipped' };

test('replay: a Git tamper stop that never reached the journal, and a retry whose round is missing, use station 04', () => {
  assert.deepEqual(replayOf(replayItem({ verdict: 'BUILDER_GIT_TAMPER', status: UNKNOWN_STOP })).firesAt, { git_tamper: '04' });
  const retry = (...attempts) => replayOf(replayItem({
    rounds: 2, status: UNKNOWN_STOP, standby_triggered: ['round2_retry'], round_history_note: 'Only 1 of 2 rounds recorded', attempts,
  })).firesAt;
  assert.deepEqual(retry(attempt(1, 'FAIL')), { round2_retry: '04' });
  assert.deepEqual(retry(attempt(2, 'FAIL')), { round2_retry: 'round 1' }, 'the only recorded round is the second one');
  for (const n of [null, undefined]) assert.deepEqual(retry(attempt(n, 'FAIL'), attempt(n, 'FAIL')), { round2_retry: 'round 2' }, 'no round numbers');
});

for (const [name, over, step] of [
  ['round 1 of 2 alone never proves the stop', { attempts: [attempt(1, 'FAIL')] }, '07'],
  ['the failed final round proves it', { attempts: [attempt(2, 'FAIL')] }, 'round 1'],
  ['both rounds recorded: the final one proves it', { attempts: [attempt(1, 'FAIL'), attempt(2, 'ERROR')] }, 'round 2'],
  ['a final round that passed proves nothing', { attempts: [attempt(2, 'PASS')] }, '07'],
  ['no round count proves nothing', { rounds: null, attempts: [attempt(null, 'FAIL')] }, '07'],
  ['zero rounds prove nothing', { rounds: 0, attempts: [attempt(0, 'FAIL')] }, '07'],
  ['text round numbers prove nothing', { rounds: '2', attempts: [attempt('2', 'FAIL')] }, '07'],
  ['a blocked station wins over a round, and station 02 never counts', {
    status: { '02': 'blocked', '06': 'blocked' }, attempts: [attempt(1, 'FAIL'), attempt(2, 'FAIL')],
  }, '06'],
  ['other verdicts never show it', { verdict: 'REVIEWER_ERROR', attempts: [attempt(2, 'FAIL')] }, null],
]) {
  test(`replay: Needs Human — ${name}`, () => {
    assert.equal(replayOf(replayItem({ verdict: 'NEEDS_HUMAN', rounds: 2, status: UNKNOWN_STOP, ...over })).first('showNeedsHumanBadge'), step);
  });
}

test('replay: the round-history note waits for station 07', () => {
  assert.equal(replayOf(replayItem()).first('showRoundHistoryNote'), '07', 'no history');
  const partial = { rounds: 2, attempts: [attempt(1, 'FAIL')], round_history_note: 'Only 1 of 2 rounds recorded' };
  assert.equal(replayOf(replayItem(partial)).first('showRoundHistoryNote'), '07', 'partial history');
  assert.equal(replayOf(replayItem({ ...partial, round_history_note: null })).first('showRoundHistoryNote'), null);
});

test('replay: station 02 is Checking until its reviews play, then shows each verdict and ends on the record', () => {
  const rows = [['REVISE'], ['APPROVE'], ['PLAN_REVIEW_ERROR'], ['REVISE']];
  const { facesAt } = replayOf(replayItem({ status: { '02': 'blocked' }, plan_reviews: planReviews(...rows) }));
  assert.deepEqual(facesAt('02').get('02'), { state: 'active', label: 'Checking', detail: 'Checking recorded plan reviews.' });
  assert.deepEqual(['plan 1', 'plan 2', 'plan 3', 'plan 4'].map((name) => [facesAt(name).get('02').state, facesAt(name).get('02').label]), [
    ['blocked', 'Changes requested'], ['passed', undefined], ['unrecorded', undefined], ['blocked', undefined],
  ]);
  assert.deepEqual(replayOf(replayItem()).facesAt('02').get('02'), { state: 'passed', detail: 'd02' }, 'no reviews: the record at once');
});

test('replay: every round starts stations 04–06 afresh, and later stations keep waiting', () => {
  const { facesAt } = replayOf(replayItem({
    rounds: 3, attempts: [attempt(1, 'FAIL'), attempt(2, 'ERROR', { stage: 'builder' }), attempt(3, null, { stage: 'radar' })],
    linked_pr: { pr_url: null, pr_state: 'MERGED', pr_number: 3 },
  }));
  const from04 = (name) => IDS.slice(3).map((id) => facesAt(name).get(id).state);
  const rest = ['waiting', 'waiting', 'waiting', 'waiting'];
  assert.deepEqual(from04('03'), ['waiting', 'waiting', 'waiting', ...rest]);
  assert.deepEqual(from04('round 1'), ['passed', 'passed', 'blocked', ...rest]);
  assert.deepEqual(from04('round 2'), ['blocked', 'waiting', 'waiting', ...rest]);
  assert.deepEqual(from04('round 3'), ['passed', 'unrecorded', 'waiting', ...rest]);
});

test('replay: station 09 says when the merged commit is not the reviewed one, and only once it is reached', () => {
  const item = replayItem({
    status: { '09': 'unrecorded' }, linked_pr: { pr_url: ghPr(12).url, pr_state: null, pr_number: 12, merged_after_review: true },
  });
  const replay = buildPlaybackReplay(item, summarizePlaybackItem(item));
  const at = (id) => replay.facesAt(replay.steps.findIndex((s) => s.nodeId === id)).get('09');
  assert.deepEqual(at('08'), { state: 'waiting', detail: 'Not reached yet in this replay.' });
  assert.deepEqual(at('09'), {
    state: 'unrecorded', label: 'Merged · Changed after review', detail: 'Merged on GitHub with a different commit than Studio reviewed.',
  });
  assert.deepEqual(replay.facesAt(Infinity).get('08'), { state: 'passed', detail: 'd08' }, 'station 08 keeps its own record');
});

test('replay: step numbers are clamped, and changing a returned face changes nothing else', () => {
  const { replay } = replayOf(replayItem({ verdict: 'NEEDS_HUMAN', status: { '06': 'blocked' }, standby_triggered: ['reviewer_tamper'] }));
  const last = replay.steps.length - 1;
  const read = (i) => [replay.firedIdsAt(i), replay.newlyFiredIdsAt(i), [...replay.facesAt(i)], replay.disclosuresAt(i)];
  for (const i of [-1, -Infinity, NaN, 0.9]) assert.deepEqual(read(i), read(0), String(i));
  for (const i of [last + 1, Infinity]) assert.deepEqual(read(i), read(last), String(i));
  const before = read(last);
  for (const face of replay.facesAt(last).values()) face.state = 'active';
  assert.deepEqual(read(last), before);
});

// ── Pull request pre-check and merge client ──

// Answers every request with one reply and records what was sent. A string body is sent as it is.
function stubFetch(t, status, body) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  return calls;
}
const MERGE = { number: 7, expectedHeadSha: SHA, confirm: true };
const MERGE_FACTS = { number: 7, url: ghPr(7).url, method: 'merge', headSha: SHA };
const MERGED = { ok: true, merged: true, mergeState: 'merged', synced: true, ...MERGE_FACTS, mergeCommitOid: SHA, syncExitCode: 0, syncReason: null, syncOutput: 'done' };
const notMerged = (mergeState, merged, reasonCode, extra = MERGE_FACTS) => ({ ok: false, merged, mergeState, synced: false, ...extra, reasonCode, error: `Why: ${reasonCode}` });

for (const [name, status, body] of [
  ['merged and synced', 200, MERGED],
  ['merged but not synced', 200, { ...MERGED, ok: false, synced: false, syncExitCode: 1, syncReason: 'Run sync to finish.' }],
  ['pending in a merge queue', 202, notMerged('pending', false, 'merge_pending')],
  ['blocked by a gate', 409, notMerged('blocked', false, 'ci_failing', { checks: { status: 'failing', total: 1, failed: 1, items: [] } })],
  ['refused by GitHub', 502, notMerged('failed', false, 'merge_failed')],
  ['an interrupted merge', 502, notMerged('uncertain', null, 'merge_outcome_uncertain')],
  ['a timeout', 504, notMerged('uncertain', null, 'merge_timeout_uncertain')],
]) {
  test(`merge client: ${name} (${status}) keeps every field of the reply`, async (t) => {
    stubFetch(t, status, body);
    assert.deepEqual(await api.mergePr('p1', MERGE), { httpStatus: status, ...body });
  });
}

test('merge client: an unclear "merged" is unknown, never "not merged"', async (t) => {
  stubFetch(t, 504, { mergeState: 'uncertain' });
  assert.deepEqual(await api.mergePr('p1', MERGE), { httpStatus: 504, ok: false, merged: null, mergeState: 'uncertain', synced: false });
});

test('merge client: a busy project is a blocked result', async (t) => {
  const busy = { httpStatus: 409, ok: false, merged: false, mergeState: 'blocked', synced: false, reasonCode: 'project_busy' };
  const error = 'cannot merge while a run is in progress for this project';
  stubFetch(t, 409, { error });
  assert.deepEqual(await api.mergePr('p1', MERGE), { ...busy, error });
  t.mock.restoreAll();
  stubFetch(t, 409, {});
  assert.deepEqual(await api.mergePr('p1', MERGE), { ...busy, error: 'Project is busy.' });
});

test('merge client: every other reply throws ApiError with its status and body', async (t) => {
  const closing = notMerged('blocked', false, 'closing', {});
  for (const [status, body, kept] of [
    ...[400, 403, 404, 405, 413, 500, 503].map((code) => [code, { error: `E${code}` }, { error: `E${code}` }]),
    [503, closing, closing], [502, { error: 'no state' }, { error: 'no state' }], [502, { mergeState: 'odd' }, { mergeState: 'odd' }],
    [409, '<html>', {}], [502, '<html>', {}], [504, '', {}], [500, '[1]', {}],
  ]) {
    t.mock.restoreAll();
    stubFetch(t, status, body);
    await assert.rejects(api.mergePr('p1', MERGE), (err) => {
      assert.ok(err instanceof ApiError);
      assert.deepEqual([err.status, err.body], [status, kept]);
      return true;
    });
  }
  t.mock.restoreAll();
  stubFetch(t, 200, 'cut off');
  await assert.rejects(api.mergePr('p1', MERGE), (err) => err instanceof ApiError && err.status === 200 && /Check the pull request on GitHub/.test(err.message));
});

test('merge client: sends one guarded POST with the allowed fields only', async (t) => {
  const calls = stubFetch(t, 200, MERGED);
  await api.mergePr('a/b', { ...MERGE, method: 'squash', force: true, admin: true });
  await api.mergePr('p1', MERGE);
  assert.deepEqual(calls.map(({ url, init }) => [url, init.method, init.headers['X-Project000-Studio'], JSON.parse(init.body)]), [
    ['/api/projects/a%2Fb/merge', 'POST', '1', { ...MERGE, method: 'squash' }],
    ['/api/projects/p1/merge', 'POST', '1', MERGE],
  ]);
});

test('merge client: without an explicit confirmation nothing is sent', async (t) => {
  const calls = stubFetch(t, 200, MERGED);
  const { confirm: _confirm, ...unconfirmed } = MERGE;
  for (const body of [unconfirmed, ...[false, 'true', 1, null, undefined].map((confirm) => ({ ...MERGE, confirm }))]) {
    await assert.rejects(api.mergePr('p1', body), { message: 'Explicit Boss confirmation (confirm: true) is required before merging' });
  }
  assert.equal(calls.length, 0);
});

test('pre-check client: reads one PR, passes errors on, and never sends an invalid number', async (t) => {
  const reply = { ok: true, originSlug: 'example/repo', mergeReadiness: readiness('ready') };
  const calls = stubFetch(t, 200, reply);
  assert.deepEqual(await api.getPrStatus('a/b', 7), reply);
  assert.deepEqual(calls, [{ url: '/api/projects/a%2Fb/pr/7', init: { method: 'GET' } }]);
  for (const bad of [0, -1, 1.5, NaN, Infinity, 2 ** 53, '7', '7/../x', null, undefined]) {
    await assert.rejects(api.getPrStatus('p1', bad), { message: 'Invalid pull request number' });
  }
  assert.equal(calls.length, 1);
  t.mock.restoreAll();
  stubFetch(t, 409, { ok: false, reasonCode: 'gh_disabled', error: 'off' });
  await assert.rejects(api.getPrStatus('p1', 7), (err) => err instanceof ApiError && err.status === 409 && err.body.reasonCode === 'gh_disabled');
});

// ── Wraps ──

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const wrap = (over = {}) => ({ incomplete: false, read_errors_count: 0, latest_observed_at: ago(3_600_000), ack_timestamp: ago(3_600_000), ...over });

test('wraps: a settled, complete wrap can be marked as seen up to the server timestamp', () => {
  assert.deepEqual(evaluateWrapAck(wrap({ ack_timestamp: ago(7_200_000) }), NOW), { canAck: true, reason: null, timestamp: ago(7_200_000) });
});

test('wraps: 59,999 ms after the newest event is too early', () => {
  const r = evaluateWrapAck(wrap({ latest_observed_at: ago(59_999) }), NOW);
  assert.deepEqual([r.canAck, r.timestamp], [false, null]);
  assert.match(r.reason, /less than a minute ago/);
});

test('wraps: exactly 60,000 ms after the newest event is settled', () => {
  assert.equal(evaluateWrapAck(wrap({ latest_observed_at: ago(60_000), ack_timestamp: ago(60_000) }), NOW).canAck, true);
});

test('wraps: an incomplete wrap is blocked', () => {
  const r = evaluateWrapAck(wrap({ incomplete: true }), NOW);
  assert.equal(r.canAck, false);
  assert.match(r.reason, /^Some project records could not be read/);
});

test('wraps: read errors block and are counted in plain words', () => {
  assert.match(evaluateWrapAck(wrap({ read_errors_count: 1 }), NOW).reason, /^1 project record could not be read/);
  assert.match(evaluateWrapAck(wrap({ read_errors_count: 3 }), NOW).reason, /^3 project records could not be read/);
});

test('wraps: a missing or invalid latest timestamp blocks', () => {
  for (const latest of [null, undefined, '', 'yesterday-ish']) {
    const r = evaluateWrapAck(wrap({ latest_observed_at: latest }), NOW);
    assert.equal(r.canAck, false, String(latest));
    assert.match(r.reason, /no recorded activity/);
  }
});

test('wraps: a null server ack timestamp blocks; an absent one falls back to the newest event', () => {
  assert.match(evaluateWrapAck(wrap({ ack_timestamp: null }), NOW).reason, /still settling/);
  assert.equal(evaluateWrapAck(wrap({ ack_timestamp: undefined }), NOW).timestamp, ago(3_600_000));
});

test('wraps: no wrap yet, or an unusable clock, blocks', () => {
  assert.match(evaluateWrapAck(null, NOW).reason, /not loaded yet/);
  assert.equal(evaluateWrapAck(wrap(), NaN).canAck, false);
});

test('wraps: only the "Since You Were Away" view can mark activity as seen', () => {
  const ack = { canAck: true, reason: null, timestamp: '2026-07-20T10:00:00.000Z' };
  assert.deepEqual(wrapAckForView('delta', ack), ack);
  assert.equal(wrapAckForView('delta', null), null);
  const reason = 'Switch to "Since You Were Away" to review all unseen activity before marking it as seen.';
  for (const any of [ack, null]) assert.deepEqual(wrapAckForView('fullDay', any), { canAck: false, reason, timestamp: null });
});

// ── Finished runs and plan approval ──

test('all clear: a failed, stopped, or unconfirmed run blocks it; a clean, running, or absent one does not', () => {
  const job = (over) => ({ status: 'done', cancelled: false, cleanupWarning: null, forcedKill: false, ...over });
  for (const fine of [null, job(), job({ status: 'running' }), job({ status: 'running', cancelled: true })]) assert.equal(endedUnclean(fine), false);
  for (const bad of [{ status: 'failed' }, { cancelled: true }, { forcedKill: true }, { cleanupWarning: 'left over' }]) {
    assert.equal(endedUnclean(job(bad)), true, JSON.stringify(bad));
  }
});

const PLAN = { verdict: 'APPROVE', branch: 'feat/a', criteriaCount: 4, briefHashMatches: true, rubricEligibleBase: true };
for (const [name, review, branch, eligible, label, tone] of [
  ['an eligible approval', PLAN, 'feat/a', true, 'Approved', 'ok'],
  ['a lower-case verdict', { ...PLAN, verdict: 'approve' }, 'feat/a', true, 'Approved', 'ok'],
  ['no known branch to compare', PLAN, null, true, 'Approved', 'ok'],
  ['no review', null, 'feat/a', false, 'Not checked yet', 'muted'],
  ['a mismatched brief hash', { ...PLAN, briefHashMatches: false }, 'feat/a', false, 'Brief changed since its check', 'warn'],
  ['a REVISE', { ...PLAN, verdict: 'REVISE' }, 'feat/a', false, 'Changes requested', 'warn'],
  ['a missing verdict', { ...PLAN, verdict: null }, 'feat/a', false, 'Did not finish', 'warn'],
  ['the wrong branch', PLAN, 'feat/b', false, 'Approved for another branch', 'warn'],
  ['an unrecorded branch', { ...PLAN, branch: null }, 'feat/a', false, 'Approved for another branch', 'warn'],
  ['an empty checklist', { ...PLAN, criteriaCount: 0 }, 'feat/a', false, 'Approved (no acceptance checklist)', 'warn'],
  ['a server that says not eligible', { ...PLAN, rubricEligibleBase: false }, 'feat/a', false, 'Approved (no acceptance checklist)', 'warn'],
]) {
  test(`plan approval: ${name} → ${label}`, () => {
    assert.deepEqual(evaluatePlanApproval(review, branch), { eligible, label, tone });
  });
}

// ── OS upgrade ──

test('upgrade: the confirmation names exactly the files the engine updates, and only Confirm runs it', () => {
  const drawer = fs.readFileSync(path.join(ROOT, 'studio-ui', 'src', 'components', 'ControlRoomDrawer.tsx'), 'utf8');
  const [, count, names] = /This updates the (\d+) shared rule files: (.+?)\. SECURITY\.md is not touched\./.exec(drawer);
  assert.equal(Number(count), ZONE1_FILES.length);
  assert.deepEqual(names.split(/, | and /).sort(), [...ZONE1_FILES].sort());
  const callers = drawer.split('\n').filter((line) => line.includes('upgrade(false)'));
  assert.equal(callers.length, 1);
  assert.match(callers[0], />Confirm upgrade<\/button>/);
});

// ── Ghosts ──

test('ghosts: a captured ghost says its replay status is not recorded and keeps the honest disclaimer', () => {
  const expected = { code: 'CAPTURED', label: 'Captured · Replay status not recorded', tone: 'muted', disclaimer: 'a selected test failed during replay' };
  for (const spec of [{ last_verdict: null }, {}, null]) assert.deepEqual(ghostBadgeState(spec), expected);
});

for (const [verdict, code, label, tone] of [
  ['PROTECTED', 'PROTECTED', 'Protected', 'ok'], ['UNPROTECTED', 'UNPROTECTED', 'Unprotected', 'err'],
  ['DRIFTED', 'DRIFTED', 'Drifted', 'warn'], ['SOMETHING_NEW', 'UNKNOWN', 'Replay result not recognized', 'muted'],
]) {
  test(`ghosts: verdict ${verdict} → ${label}`, () => {
    assert.deepEqual(ghostBadgeState({ last_verdict: verdict }), { code, label, tone, disclaimer: GHOST_REPLAY_DISCLAIMER });
  });
}

// ── Model picker ──

test('model picker: the options are Project Default plus the server presets', () => {
  const { options, selected } = describeModelSettings(null);
  assert.deepEqual(options.map((o) => o.value), [null, ...BUILDER_MODEL_PRESETS.map((p) => p.slug)]);
  assert.deepEqual([options[0].label, selected], ['Project Default', null]);
});

test('model picker: a saved preset is selected without adding an option', () => {
  const view = describeModelSettings({ settings: { modelBuild: 'claude-opus-5-6' } });
  assert.deepEqual([view.selected, view.options.length], ['claude-opus-5-6', 4]);
});

test('model picker: a saved model outside the presets is still shown', () => {
  assert.deepEqual(describeModelSettings({ settings: { modelBuild: 'my-model' } }).options.at(-1), { value: 'my-model', label: 'my-model (saved)' });
});

test('model picker: all three seats are labelled, the reviewer is locked, and lane routing is gone', () => {
  const view = describeModelSettings({ settings: { reviewerModel: 'other' } });
  assert.deepEqual([view.reviewerLabel, view.reviewerLocked], ['gpt-6.3-astra', true]);
  assert.equal(view.reviewerBadge, 'Fixed in v3.0');
  assert.equal(view.architectLabel, 'Antigravity (Gemini)');
  assert.equal(view.architectNote, 'Plans and reviews briefs in chat before work starts.');
  assert.equal(view.builderLabel, 'Builder (Studio launches only)');
  assert.equal('laneRoutingNote' in view, false);
});

test('model picker: the compiled app shows the honest seat labels and no lane routing controls', () => {
  const app = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.js'), 'utf8');
  for (const shown of ['Builder (Studio launches only)', 'Fixed in v3.0']) assert.ok(app.includes(shown), shown);
  for (const gone of ['Lane Routing', 'model-lane-']) assert.ok(!app.includes(gone), gone);
});

test('model picker: the reviewer note admits that a brief or the environment can override it', () => {
  assert.equal(describeModelSettings(null).reviewerNote, 'Fixed to gpt-6.3-astra in Studio settings. A brief or environment override can still change the Reviewer at launch.');
});

test('launch scope: queued briefs that differ from the single-brief Builder are called out', () => {
  const same = { batchSize: 2, mixed: false, unverified: false, builderLabel: 'Claude Opus 5.6' };
  const note = (queue, builder = 'Claude Opus 5.6') => describeLaunchScope(builder, { crewByGear: { queue: { ...same, ...queue } } }).queueNote;
  for (const differs of [{ mixed: true }, { unverified: true }, { builderLabel: 'Claude Sonnet 5.6' }]) {
    assert.equal(note(differs), 'Queued briefs pin their own models (see Developer View → Control Room).');
    assert.equal(note({ ...differs, batchSize: 0 }), null);
  }
  assert.equal(note({}), null);
  assert.equal(note({}, null), null, 'an unknown single-brief Builder is not a difference');
  assert.deepEqual(describeLaunchScope(null, {}), { queueNote: null, activeReviewer: null });
});

test('launch scope: an overridden Reviewer is named; the fixed default is not repeated', () => {
  const active = (reviewerSlug, reviewerLabel, reviewerSource) => describeLaunchScope(null, { crew: { reviewerSlug, reviewerLabel, reviewerSource } }).activeReviewer;
  assert.equal(active(DEFAULT_REVIEWER_MODEL, 'GPT-6.3 Astra (High)', 'default'), null);
  assert.equal(active('gpt-6.2-astra', 'GPT-6.2 Astra', 'env'), 'GPT-6.2 Astra');
  assert.equal(active(DEFAULT_REVIEWER_MODEL, 'GPT-6.3 Astra (High)', 'brief'), 'GPT-6.3 Astra (High)');
  assert.equal(active(null, 'Codex (auto)', 'auto'), 'Codex (auto)');
});

test('model picker: each call returns fresh options', () => {
  describeModelSettings(null).options.length = 0;
  assert.equal(describeModelSettings(null).options.length, 4);
});

// ── Formatting ──

test('fmtDuration: seconds, minutes, and hours', () => {
  assert.deepEqual([0, 999, 59_999, 60_000, 3_599_999, 3_600_000, 5_430_000].map(fmtDuration), ['0s', '0s', '59s', '1m 0s', '59m 59s', '1h 0m', '1h 30m']);
});

test('fmtDuration: missing or impossible values are a dash', () => {
  for (const v of [null, undefined, -1, NaN, Infinity, '5']) assert.equal(fmtDuration(v), '—', String(v));
});

test('fmtRelative: minutes, hours, days, then a date', () => {
  const m = 60_000;
  assert.deepEqual(
    [0, 59_999, m, 59 * m, 60 * m, 24 * 60 * m, 29 * 24 * 60 * m, 30 * 24 * 60 * m].map((d) => fmtRelative(ago(d), NOW)),
    ['just now', 'just now', '1m ago', '59m ago', '1h ago', '1d ago', '29d ago', '2026-11-13'],
  );
});

test('fmtRelative: missing or invalid times are a dash', () => {
  for (const v of [null, undefined, '', 'soon']) assert.equal(fmtRelative(v, NOW), '—', String(v));
  assert.equal(fmtRelative(ago(0), NaN), '—');
});

// ── GET / over HTTP ──

// In-memory socket pair, so real requests reach the real server even where a sandbox forbids listen().
function memSocketPair() {
  const peers = new Map();
  const mk = () => new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      peers.get(this).push(chunk);
      cb();
    },
    final(cb) {
      peers.get(this).push(null);
      cb();
    },
  });
  const [a, b] = [mk(), mk()];
  peers.set(a, b).set(b, a);
  for (const s of [a, b]) {
    Object.assign(s, { remoteAddress: '127.0.0.1', remotePort: 0, encrypted: false });
    for (const fn of ['setTimeout', 'setNoDelay', 'setKeepAlive', 'ref', 'unref']) s[fn] = () => s;
  }
  return [a, b];
}
const request = (server, method, p, headers = {}) => new Promise((resolve, reject) => {
  const createConnection = () => {
    const [client, srv] = memSocketPair();
    server.emit('connection', srv);
    return client;
  };
  const req = http.request({ host: '127.0.0.1', port: 4310, method, path: p, headers, createConnection }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    res.on('error', reject);
  });
  req.on('error', reject);
  req.end();
});

let studio;
function get(p = '/', headers = {}) {
  if (!studio) {
    studio = createStudioServer({ port: 0, configPath: path.join(TMP, 'studio-projects.json') });
    cleanups.push(() => studio.close());
  }
  return request(studio.server, 'GET', p, headers);
}

test('GET /: 200 with exactly the built app page', async () => {
  const res = await get();
  assert.deepEqual([res.status, res.headers['content-type']], [200, 'text/html; charset=utf-8']);
  assert.equal(res.body, renderStudioAppHtml());
});

test('GET /: strict CSP that allows no inline or remote script', async () => {
  const csp = (await get()).headers['content-security-policy'];
  assert.equal(csp, STUDIO_CSP);
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe-|\*|https?:/);
});

test('GET /: never cached, never type-sniffed', async () => {
  const { headers } = await get();
  assert.deepEqual([headers['cache-control'], headers['x-content-type-options']], ['no-store', 'nosniff']);
});

test('GET /: zero inline scripts, styles, or event handlers', async () => {
  const { body } = await get();
  const scripts = [...body.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  for (const [, attrs, inner] of scripts) assert.ok(/\ssrc="\/assets\//.test(attrs) && inner === '', attrs);
  assert.doesNotMatch(body, /<style|\sstyle=|\son[a-z]+=/i);
});

test('GET /: references the 4 page assets and every one of them loads', async () => {
  const urls = [...(await get()).body.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls.slice().sort(), ['/assets/app.css', '/assets/app.js', '/assets/favicon.svg', '/assets/theme-init.js']);
  for (const url of urls) {
    const res = await get(url);
    assert.ok(res.status === 200 && res.body.length > 0, url);
  }
});

test('GET /: every file the app script imports loads too', async () => {
  const app = (await get('/assets/app.js')).body;
  const imports = [...app.matchAll(/(?:from|import)\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(imports.includes('vendor.js'), String(imports));
  for (const name of imports) assert.equal((await get(`/assets/${name}`)).status, 200, name);
});

test('GET /: a query string still serves the page; a foreign Host does not', async () => {
  assert.equal((await get('/?tab=board')).body, renderStudioAppHtml());
  assert.equal((await get('/', { Host: 'evil.example' })).status, 403);
});

test('cutover: the old inline page is gone', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'studio-ui.mjs')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'lib', 'studio.mjs'), 'utf8'), /studio-ui\.mjs|renderStudioHtml/);
});

// ── ui-check fixture ──

let fixture;
async function fixtureGet(route) {
  fixture ??= createStudioFixture(ROOT, process.env, { bind: false }).then(async (fx) => {
    cleanups.push(() => fx.close());
    const { projects } = JSON.parse((await request(fx.server, 'GET', '/api/projects')).body);
    return { fx, id: projects[0].id };
  });
  const { fx, id } = await fixture;
  const res = await request(fx.server, 'GET', route.replace(':id', id));
  return { status: res.status, body: res.headers['content-type'].includes('json') ? JSON.parse(res.body) : res.body };
}

test('fixture: Playback shows two real round histories beside unrecorded runs', async () => {
  const { status, body } = await fixtureGet('/api/projects/:id/playback');
  assert.deepEqual([status, body.runsStatus, body.attemptsStatus, body.planReviewsStatus], [200, 'ok', 'ok', 'ok']);
  assert.deepEqual([body.counts.withRoundHistory, body.counts.withoutRoundHistory], [2, 3]);
  const [newest, passed, ...older] = body.items;
  assert.deepEqual([newest.branch, newest.attempts.map((a) => [a.attempt, a.outcome])], ['feat/fixture-fail', [[1, 'FAIL'], [2, 'FAIL']]]);
  assert.deepEqual([passed.branch, passed.attempts.map((a) => [a.attempt, a.outcome])], ['feat/fixture-pass', [[1, 'PASS']]]);
  assert.ok(older.every((item) => !item.has_round_history && item.round_history_note === ROUND_HISTORY_MISSING_NOTE));
});

test('fixture: the UI summary of the newest failure shows both rounds and the retry safeguard', async () => {
  const { body } = await fixtureGet('/api/projects/:id/playback');
  const s = summarizePlaybackItem(body.items[0]);
  assert.deepEqual(s.rounds.map((r) => [r.round, r.tone]), [[1, 'warn'], [2, 'warn']]);
  assert.ok(s.activeStandbyIds.includes('round2_retry'));
  assert.equal(s.nodes.find((n) => n.key === 'diff_audit').status, 'blocked');
});

test('fixture: one captured ghost with no replay verdict', async () => {
  const { status, body } = await fixtureGet('/api/projects/:id/ghosts');
  assert.deepEqual([status, body.status, body.count, body.error], [200, 'ok', 1, null]);
  const [ghost] = body.specs;
  assert.deepEqual([ghost.id, ghost.last_verdict, ghost.disclaimer], ['fixture-ghost', null, 'a selected test failed during replay']);
  assert.equal(ghostBadgeState(ghost).label, 'Captured · Replay status not recorded');
});

test('fixture: settings load from a real file with Project Default selected', async () => {
  const { status, body } = await fixtureGet('/api/projects/:id/settings');
  assert.deepEqual([status, body.status, body.error, body.settings.modelBuild], [200, 'ok', null, null]);
  assert.equal(describeModelSettings(body).selected, null);
});

test('fixture: wraps are complete, count the seeded runs, and can be marked as seen', async () => {
  const { status, body } = await fixtureGet('/api/wraps');
  assert.deepEqual([status, body.settingsStatus, body.settingsError, body.incomplete, body.read_errors_count], [200, 'ok', null, false, 0]);
  assert.deepEqual([body.fullDay.runs, body.fullDay.passed], [5, 1]);
  assert.equal(evaluateWrapAck(body, Date.now()).canAck, true);
});

test('fixture: GET / is the new page, so ui-check verifies the real app', async () => {
  const { status, body } = await fixtureGet('/');
  assert.deepEqual([status, body], [200, renderStudioAppHtml()]);
});

// ── A run ending in the real built app ──

// Just enough DOM for Preact to render into, so the page can be read as text without a browser.
class FakeNode {
  constructor(localName, data = '') {
    Object.assign(this, {
      localName, data, nodeType: localName ? 1 : 3, namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [], parentNode: null, attrs: {}, listeners: {}, dataset: {}, style: {}, onclick: null, onchange: null, oninput: null, onsubmit: null, onclose: null, oncancel: null,
    });
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get text() { return this.nodeType === 3 ? String(this.data) : this.childNodes.map((n) => n.text).join(''); }
  insertBefore(node, before) {
    node.parentNode?.removeChild(node);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node) { return this.insertBefore(node, null); }
  removeChild(node) {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    return node;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  addEventListener(type, fn) { this.listeners[type.toLowerCase()] = fn; }
  removeEventListener(type) { delete this.listeners[type.toLowerCase()]; }
  find(match) {
    if (match(this)) return this;
    for (const child of this.childNodes) {
      const hit = child.find(match);
      if (hit) return hit;
    }
    return null;
  }
  showModal() {}
  focus() {}
  fire(type, value) { this.listeners[type].call(this, { type, target: this, currentTarget: { value }, preventDefault() {} }); }
  click(id) { this.find((n) => n.attrs.id === id).fire('click'); }
}

// The tests wait on the real timers and a clock that no test replaces; the app harness records the page's own timers.
const { setTimeout: realSetTimeout, clearTimeout: realClearTimeout } = globalThis;
const pause = (ms) => new Promise((resolve) => { realSetTimeout(resolve, ms); });
const until = async (what, check) => {
  for (const end = performance.now() + 5000; !check();) {
    assert.ok(performance.now() < end, `timed out waiting for ${what}`);
    await pause(10);
  }
};
const RENDER_MS = 120;

// The listeners of one event target, called in the order they were added.
function listenerRegistry() {
  const byType = new Map();
  return {
    addEventListener: (type, fn) => { byType.set(type, (byType.get(type) ?? new Set()).add(fn)); },
    removeEventListener: (type, fn) => { byType.get(type)?.delete(fn); },
    dispatch: (type) => { for (const fn of [...(byType.get(type) ?? [])]) fn({ type }); },
  };
}

let appCopies = 0;
// Opens the built app, which lands on Mission Hub. `over` replaces parts of `app` before the page starts.
async function openApp(t, tab, over = {}) {
  const { body: list } = await fixtureGet('/api/projects');
  const { body: real } = await fixtureGet('/api/projects/:id/state');
  const { body: wraps } = await fixtureGet('/api/wraps');
  const { body: settings } = await fixtureGet('/api/projects/:id/settings');
  const job = {
    jobId: 'j1', mode: 'plan-review', branch: null, dryRun: false, pr: false, status: 'running', stage: 'review', exitCode: null,
    startedAt: new Date(Date.now() - 1000).toISOString(), finishedAt: null, cancelled: false, stepStatus: null, stopping: false,
    forcedKill: false, cleanupWarning: null, planVerdict: null, planSaved: false, prUrl: null, logTail: [],
  };
  const done = { ...job, status: 'done', exitCode: 0, finishedAt: new Date().toISOString(), planVerdict: 'APPROVE', planSaved: true };
  const stateWith = (over) => ({
    ...real,
    activeRuns: [],
    liveState: null,
    git: { ...real.git, statusOk: true },
    github: { ...real.github, status: 'ok', refreshing: false },
    doctor: { ...real.doctor, checks: [] },
    planReview: { ...PLAN, timestamp: '2026-07-01T00:00:00.000Z' },
    project: {
      ...real.project, statusOk: true, dirtyCount: 0, osUpdate: { ...real.project.osUpdate, updateAvailable: false },
      hasBuilderBrief: true, briefClosedReason: null, builderBriefBranch: 'feat/a',
    },
    ...over,
  });
  // A null state, list, or wrap makes that request fail. `list` and `wraps` may also be functions that answer each request.
  // `job`, when set, is what the run poll answers instead of `done`.
  // `states` holds the state of single projects by id; every other project gets `state`. `saved` is what the browser kept.
  const app = {
    state: stateWith({ job }), states: {}, list, wraps, saved: {}, done, stateWith, held: null, root: new FakeNode('div'), streams: [], intervals: [],
    requests: [], calls: [], timeoutEntries: [], ...over,
  };
  const answer = (value) => (typeof value === 'function' ? value() : value);
  const documentEvents = listenerRegistry();
  const windowEvents = listenerRegistry();
  const forgetTimeout = (id) => {
    const at = app.timeoutEntries.findIndex((entry) => entry.id === id);
    if (at >= 0) app.timeoutEntries.splice(at, 1);
  };
  const dropTimeout = (id) => {
    realClearTimeout(id);
    forgetTimeout(id);
  };
  const route = (url, method) => {
    if (method === 'POST' && url === '/api/browse-folder') return ['browse', () => app.onBrowse()];
    if (method === 'POST' && url === '/api/projects') return ['add', (init) => app.onAdd(JSON.parse(init.body))];
    if (method === 'DELETE' && /^\/api\/projects\/[^/]+$/.test(url)) return ['remove', () => app.onRemove(url.split('/')[3])];
    if (url === '/api/projects') return ['projects', () => answer(app.list)];
    if (url === '/api/wraps') return ['wraps', () => answer(app.wraps)];
    if (/\/state(\?|$)/.test(url)) return ['state', () => app.states[url.split('/')[3]] ?? app.state];
    if (/\/runs\/(dismiss|restore)$/.test(url)) return ['change', (init) => app.onChange(init.method, url.split('/').at(-1), JSON.parse(init.body))];
    if (url.endsWith('/job')) return ['job', () => ({ job: app.job ?? done })];
    if (url.endsWith('/settings')) return ['settings', () => settings];
    if (method !== 'GET' && url.endsWith('/cycles')) return ['cycles', (init) => app.onCycles(JSON.parse(init.body))];
    if (/\/pr\/\d+$/.test(url)) return ['pr', () => app.onPrecheck()];
    if (method === 'POST' && url.endsWith('/merge')) return ['merge', (init) => app.onMerge(JSON.parse(init.body))];
    if (/\/kaizen\?window=/.test(url)) return ['kaizen', () => app.state && { ok: true, kaizen: app.state.kaizen }];
    throw new Error(`unexpected request: ${url}`);
  };
  const globals = {
    document: {
      hidden: false,
      documentElement: new FakeNode('html'),
      getElementById: () => app.root,
      querySelector: () => null, // Nothing has a position here, so the tour card is simply centered.
      addEventListener: documentEvents.addEventListener,
      removeEventListener: documentEvents.removeEventListener,
      createElementNS: (_ns, name) => new FakeNode(name),
      createTextNode: (data) => new FakeNode(null, data),
    },
    addEventListener() {},
    removeEventListener() {},
    // The page's repeating clocks would outlive the test and keep the process open, so they are only recorded. A test
    // that needs a tick calls `fn` itself.
    setInterval: (fn, ms) => app.intervals.push({ id: app.intervals.length + 1, fn, ms, cleared: false }),
    clearInterval: (id) => {
      const timer = app.intervals.find((entry) => entry.id === id);
      if (timer) timer.cleared = true;
    },
    // One-shot timers really run, and are listed while they wait.
    setTimeout: (fn, ms, ...args) => {
      const id = realSetTimeout(() => {
        forgetTimeout(id);
        fn(...args);
      }, ms);
      app.timeoutEntries.push({ id, fn, ms });
      return id;
    },
    clearTimeout: dropTimeout,
    window: { addEventListener: windowEvents.addEventListener, removeEventListener: windowEvents.removeEventListener },
    localStorage: { getItem: (key) => (key === 'p000-tab' ? tab : app.saved[key] ?? null), setItem() {} },
    EventSource: class {
      static CLOSED = 2;
      readyState = 0; // CONNECTING: after an error the browser retries by itself, so the page starts no timer of its own.
      closed = false;
      listeners = new Map();
      constructor(url) {
        this.url = url;
        app.streams.push(this);
      }
      addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
      removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((entry) => entry !== fn)); }
      // Works on a closed stream too, so a test can prove that late news is ignored.
      emit(type, payload) { for (const fn of this.listeners.get(type) ?? []) fn({ type, data: JSON.stringify(payload) }); }
      send(live) { this.emit('live', live); }
      sendChanged(payload = { at: new Date().toISOString() }) { this.emit('changed', payload); }
      close() {
        this.closed = true;
        this.readyState = 2;
      }
    },
    fetch: async (url, init) => {
      const method = init?.method ?? 'GET';
      app.requests.push(url);
      app.calls.push(`${method} ${url}`);
      const [kind, body] = route(url, method);
      if (kind === 'job') app.held = { state: [], projects: [], wraps: [], settings: [] };
      else if (app.held?.[kind]) await new Promise((resolve) => { app.held[kind].push(resolve); });
      const value = await body(init);
      if (value instanceof Response) return value;
      return value === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(value));
    },
  };
  const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  t.after(() => {
    // Every copy of the app shares one Preact, whose queue of effects would stay stuck if its timers (35 ms, then none)
    // were only cancelled. They run now. After that, nothing of this page may run once the real globals are back.
    for (let i = 0, due; i < 20 && (due = app.timeoutEntries.find(({ ms }) => ms === 35 || ms === undefined)); i++) app.runTimeout(due);
    for (const stream of app.streams) stream.close();
    for (const { id } of [...app.timeoutEntries]) dropTimeout(id);
    for (const [key, was] of originals) {
      if (was) Object.defineProperty(globalThis, key, was);
      else delete globalThis[key];
    }
  });
  app.dispatchDocument = (type) => documentEvents.dispatch(type);
  app.dispatchWindow = (type) => windowEvents.dispatch(type);
  app.setHidden = (hidden) => {
    globals.document.hidden = hidden;
    app.dispatchDocument('visibilitychange');
  };
  // Runs a waiting timer now, instead of when it is due.
  app.runTimeout = (entry) => {
    dropTimeout(entry.id);
    entry.fn();
  };
  app.release = async (kind) => {
    for (const resolve of app.held[kind].splice(0)) resolve();
    await pause(RENDER_MS);
  };
  await import(`../lib/studio-assets/app.js?copy=${++appCopies}`);
  return app;
}

const byIdIn = (root, id) => root.find((n) => n.attrs.id === id);
const drawerOf = (root) => byIdIn(root, 'control-room');
const controlSection = (root, id) => drawerOf(root).find((n) => n.attrs['data-control-section'] === id);
const gearOneBranch = (root) => root.find((n) => n.attrs['aria-label'] === 'Gear 1 branch name');
// Turns Developer View on if needed, then opens the Control Room of the open project.
async function openControlRoom({ root }) {
  if (!byIdIn(root, 'control-room-btn')) {
    root.click('devbtn');
    await pause(RENDER_MS);
  }
  root.click('control-room-btn');
  await pause(RENDER_MS);
}

// Opens a quiet project whose plan check is running, then ends that check with every reload reply held.
async function appAfterPlanCheck(t, tab) {
  const app = await openApp(t, tab);
  const listed = () => app.root.find((n) => n.localName === 'button' && hasClass('pitem')(n));
  await until('the project in the rail', listed);
  listed().fire('click');
  await until('all three reload requests', () => app.held?.state.length && app.held.projects.length && app.held.wraps.length);
  await pause(RENDER_MS);
  return app;
}

const UPDATING = 'Updating the board after the last run…';

test('run end: "All clear" waits for the project, the project list, and the wraps', async (t) => {
  const app = await appAfterPlanCheck(t, 'board');
  app.state = app.stateWith({ job: app.done });
  for (const kind of ['state', 'projects', 'wraps']) {
    assert.ok(app.root.text.includes(UPDATING), `before ${kind}`);
    assert.ok(!app.root.text.includes('All clear'), `before ${kind}`);
    await app.release(kind);
  }
  assert.ok(app.root.text.includes('All clear'));
  assert.ok(!app.root.text.includes(UPDATING));
  await openControlRoom(app);
  assert.ok(app.root.text.includes('Plan approved'), 'the confirmed approval is shown');
});

for (const tab of ['board', 'setup']) {
  test(`run end: the Control Room over ${tab} never shows the earlier approval as the new result, even when the reload fails`, async (t) => {
    const app = await appAfterPlanCheck(t, tab);
    await openControlRoom(app);
    const verdicts = () => ['run', 'plan'].map((id) => controlSection(app.root, id).text);
    const waiting = (when) => {
      for (const text of verdicts()) assert.ok(text.includes('Reading the saved result') && !/approved/i.test(text), when);
    };
    waiting('while the reload is pending');
    app.state = null;
    for (const kind of ['state', 'projects', 'wraps']) await app.release(kind);
    waiting('after the reload failed');
    if (tab !== 'board') return;
    app.held = null;
    app.state = app.stateWith({ job: app.done, planReview: { ...PLAN, branch: 'feat/b', timestamp: new Date().toISOString() } });
    app.root.click('refresh');
    await until('the new review', () => verdicts().every((text) => text.includes('Approved for another branch')));
    assert.ok(!app.root.text.includes('Plan approved'));
  });
}

// ── Trust and honesty in the real built app (S2h) ──

// The same app once the plan check has ended and every reload has finished.
async function settledApp(t, tab, over = () => ({})) {
  const app = await appAfterPlanCheck(t, tab);
  app.state = app.stateWith({ job: app.done });
  Object.assign(app.state, over(app.state));
  for (const kind of ['state', 'projects', 'wraps', 'settings']) await app.release(kind);
  app.held = null;
  app.disabled = (match) => app.root.find((n) => n.localName === 'button' && (n.attrs.id === match || n.text === match)).attrs.disabled !== undefined;
  return app;
}
const livePulse = (over = {}) => ({
  schema: 1, active: true, stale: false, phase: 'build', stage: 'build', verdict: null, branch: 'feat/terminal', brief: 'Terminal run', round: 1, max_rounds: 2,
  started_at: new Date().toISOString(), updated_at: new Date().toISOString(), pr_url: null, sandbox: null, sandbox_checks: { check: null, tests: null }, queue: null, stream: [], ...over,
});

test('outside run: Launch is blocked until it ends', async (t) => {
  const NOTE = 'A run is already in progress outside Studio. Wait for it to finish before launching here.';
  const board = await settledApp(t, 'board');
  await openControlRoom(board);
  const blocked = () => [board.disabled('runbtn'), board.root.text.includes(NOTE)];
  assert.deepEqual(blocked(), [false, false]);
  board.streams.at(-1).send(livePulse());
  await pause(RENDER_MS);
  assert.deepEqual(blocked(), [true, true]);
});

test('outside run: Preview, Upgrade, Sync, and Check plan are blocked until it ends', async (t) => {
  const setup = await settledApp(t, 'setup');
  await openControlRoom(setup);
  const BUTTONS = ['Preview', 'Upgrade', 'syncbtn', 'planbtn'];
  const states = () => BUTTONS.map((button) => setup.disabled(button));
  assert.deepEqual(states(), [false, false, false, false]);
  setup.streams.at(-1).send(livePulse());
  await pause(RENDER_MS);
  assert.deepEqual(states(), [true, true, true, true]);
  assert.ok(setup.root.text.includes('A run is in progress outside Studio.'));
  setup.streams.at(-1).send(null);
  await pause(RENDER_MS);
  assert.deepEqual(states(), [false, false, false, false]);
});

test('all clear: never claimed while run history is unreadable', async (t) => {
  const broken = await settledApp(t, 'board', (state) => ({ playback: { ...state.playback, runsStatus: 'error' } }));
  assert.ok(!broken.root.text.includes('All clear'));
  assert.ok(broken.root.text.includes('Run history could not be read cleanly, so Studio cannot confirm everything is clear.'));
});

test('all clear: withdrawn when a refresh fails', async (t) => {
  const app = await settledApp(t, 'board');
  assert.ok(app.root.text.includes('All clear'));
  app.state = null;
  app.root.click('refresh');
  await until('the failed refresh', () => app.root.text.includes('What you see may be out of date.'));
  assert.ok(!app.root.text.includes('All clear'));
});

test('gears: the single-brief approval stays under Gear 1, and Gears 2 and 3 state their consequences', async (t) => {
  const app = await settledApp(t, 'board');
  await openControlRoom(app);
  const { root } = app;
  const pick = async (name) => {
    root.find((n) => n.localName === 'button' && n.text.startsWith(name)).fire('click');
    await pause(RENDER_MS);
  };
  const GEAR_2 = 'Without "Open a pull request on PASS", Gear 2 stops after the first local pass and skips remaining briefs.';
  const GEAR_3 = 'Linked mission commits each passing brick locally on the mission branch, even with PR unchecked.';
  const shown = () => ['Plan approved', GEAR_2, GEAR_3].map((text) => root.text.includes(text));
  assert.deepEqual(shown(), [true, false, false]);
  await pick('Gear 2');
  assert.deepEqual(shown(), [false, true, false]);
  await pick('Gear 3');
  assert.deepEqual(shown(), [false, false, true]);
  await pick('Gear 1');
  assert.deepEqual(shown(), [true, false, false]);
});

test('Live Engine: shares the one live stream, and a merged run never claims a local sync', async (t) => {
  const source = fs.readFileSync(path.join(ROOT, 'studio-ui', 'src', 'views', 'LiveEngineView.tsx'), 'utf8');
  assert.doesNotMatch(source, /new EventSource/);
  const { root, streams } = await settledApp(t, 'engine', ({ playback }) => {
    const [first, ...rest] = playback.items;
    const spine_nodes = first.spine_nodes.map((node) => (node.id === '09' ? { ...node, status: 'completed', detail: 'PR #12 merged' } : node));
    const linked_pr = { ...first.linked_pr, pr_number: 12, pr_url: ghPr(12).url, pr_state: 'MERGED' };
    return { playback: { ...playback, items: [{ ...first, spine_nodes, linked_pr }, ...rest] } };
  });
  assert.equal(streams.length, 1);
  streams[0].send(livePulse());
  await pause(RENDER_MS);
  assert.ok(root.text.includes('Live · Builder writing code'));
  const DROPPED = 'Live updates are interrupted.';
  assert.ok(!root.text.includes(DROPPED));
  streams[0].onerror();
  await pause(RENDER_MS);
  assert.ok(root.text.includes(DROPPED));
  streams[0].send(livePulse());
  await pause(RENDER_MS);
  assert.ok(!root.text.includes(DROPPED));

  const station = () => root.find((n) => n.attrs['data-node'] === '09');
  const dialog = () => root.find((n) => n.localName === 'dialog');
  station().fire('click');
  await pause(RENDER_MS);
  assert.ok(dialog().text.includes('Right now') && !dialog().text.includes('In this run'));
  const select = root.find((n) => n.attrs.id === 'engine-run');
  const option = select.find((n) => n.localName === 'option' && n.text.startsWith('PR #12'));
  select.fire('change', option.value ?? option.attrs.value);
  await pause(RENDER_MS);
  assert.ok(dialog().text.includes('In this run') && !dialog().text.includes('Right now'));
  const HONEST = 'Merged on GitHub (local Sync not verified from logs).';
  assert.ok(dialog().text.includes(HONEST));
  assert.ok(station().text.endsWith('Merged'), station().text);
  for (let i = 0; i < 40 && !root.find((n) => n.attrs.class === 'playback-title').text.startsWith('09'); i++) {
    root.find((n) => n.localName === 'button' && n.text === 'Next').fire('click');
    await pause(20);
  }
  await pause(RENDER_MS); // Preact's delayed effects must finish before the fake page is taken away.
  assert.ok(root.find((n) => n.attrs.class === 'playback-step').text.includes(HONEST));
});

// ── Local changes, reconnects, and tab returns in the real built app (S2.2-A2) ──

const DEBOUNCE_MS = 400;
const OUTSIDE_NOTE = 'A run is already in progress outside Studio. Wait for it to finish before launching here.';
const OTHER_BRANCH = 'Approved for another branch';
// Longer than the debounce and the return fallback, plus the time to render what they loaded.
const settleReload = () => pause(DEBOUNCE_MS + 50 + RENDER_MS);
const isStateUrl = (url) => /\/state(\?|$)/.test(url);

// The settled board with the Control Room open. `take` returns the requests made since the last look; `local` and `forced`
// are the open project's two "/state" addresses.
async function syncApp(t) {
  const app = await settledApp(t, 'board');
  await openControlRoom(app);
  const local = app.requests.find(isStateUrl).split('?')[0];
  const take = () => app.requests.splice(0);
  take();
  return Object.assign(app, {
    take,
    local,
    forced: `${local}?refresh=1`,
    takeStates: () => take().filter(isStateUrl),
    stream: () => app.streams.at(-1),
    waiting: (ms) => app.timeoutEntries.filter((entry) => entry.ms === ms),
    blocked: () => [app.disabled('runbtn'), app.root.text.includes(OUTSIDE_NOTE)],
    // A change on disk that the Control Room shows once it is read again, and its reverse.
    edit: (on = true) => {
      app.state = app.stateWith({ job: app.done, ...(on && { planReview: { ...PLAN, branch: 'feat/b', timestamp: new Date().toISOString() } }) });
    },
    edited: () => app.root.text.includes(OTHER_BRANCH),
    // Delivers a pulse and waits until the catch-up reload it may cause is over.
    baseline: async (live = null) => {
      app.streams.at(-1).send(live);
      await settleReload();
      take();
    },
  });
}

// A wrap that covers exactly these projects. `line` is its summary, so a test can tell two wraps apart.
const wrapFor = (base, ids, line = 'Wrap') => {
  const [row] = base.delta.projects;
  const projects = ids.map((id) => ({ ...row, id, name: id }));
  const part = (wrap) => ({ ...wrap, projects, plain_english_summary: [line] });
  return { ...base, delta: part(base.delta), fullDay: part(base.fullDay) };
};

// The same app with proj-a open and proj-b beside it. `open` only clicks, so effects have not run yet when it returns.
async function twoProjectApp(t) {
  const app = await syncApp(t);
  const [first] = app.list.projects;
  const ids = ['proj-a', 'proj-b'];
  app.list = { ...app.list, projects: ids.map((id) => ({ ...first, id, name: id, path: `/tmp/${id}` })) };
  app.wraps = wrapFor(app.wraps, ids);
  const row = (id) => app.root.find((n) => n.localName === 'button' && n.attrs.title === `/tmp/${id}`);
  const open = (id) => row(id).fire('click');
  app.root.click('refresh');
  await until('Mission Hub, because the open project is gone', () => row('proj-a') && app.root.find((n) => n.attrs.id === 'ptitle').text === 'Mission Hub');
  await pause(RENDER_MS);
  open('proj-a');
  await until('the stream of proj-a', () => app.stream().url === '/api/projects/proj-a/live');
  await pause(RENDER_MS);
  await openControlRoom(app); // Mission Hub closed it.
  await app.baseline();
  return Object.assign(app, { open });
}

// Stops the clock the page reads. Timers still run in real time.
function stopClock(t) {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  t.after(() => { Date.now = real; });
  return { advance: (ms) => { now += ms; } };
}

test('local change: a burst becomes one local reload after 400 ms, and the board shows the edit', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  app.edit();
  for (let i = 0; i < 3; i++) app.stream().sendChanged();
  assert.equal(app.waiting(DEBOUNCE_MS).length, 1);
  assert.deepEqual(app.take(), [], 'nothing before the pause is over');
  assert.ok(!app.edited());
  await settleReload();
  assert.deepEqual(app.take().sort(), ['/api/projects', app.local, '/api/wraps'].sort());
  assert.ok(app.edited());
});

test('catch-up: an edit before the first pulse is read once', async (t) => {
  const app = await syncApp(t);
  app.edit();
  app.streams[0].send(null);
  assert.deepEqual(app.take(), []);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.local]);
  assert.ok(app.edited());
  app.streams[0].send(null);
  await settleReload();
  assert.deepEqual(app.take(), [], 'the same pulse again reloads nothing');
});

test('catch-up: edits missed while the stream was down are read after either kind of reconnect', async (t) => {
  const app = await syncApp(t);
  await app.baseline();

  app.edit();
  app.streams[0].onerror();
  assert.equal(app.waiting(5000).length, 0, 'the browser reconnects by itself');
  app.streams[0].send(null);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.local]);
  assert.ok(app.edited());

  app.edit(false);
  app.streams[0].readyState = globalThis.EventSource.CLOSED;
  app.streams[0].onerror();
  const retries = app.waiting(5000);
  assert.equal(retries.length, 1);
  app.runTimeout(retries[0]);
  assert.equal(app.streams.length, 2);
  app.streams[1].send(null);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.local]);
  assert.ok(!app.edited());
});

test('catch-up: a run that ended while the stream was down reloads only once', async (t) => {
  const app = await syncApp(t);
  await app.baseline(livePulse());
  app.streams[0].onerror();
  app.streams[0].send(null);
  assert.deepEqual(app.takeStates(), [app.local], 'at once, without the pause');
  await settleReload();
  assert.deepEqual(app.take(), []);
});

test('tab hidden: a waiting reload is dropped, and the closed stream is ignored', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  const [old] = app.streams;
  old.sendChanged();
  app.setHidden(true);
  assert.ok(old.closed);
  assert.equal(app.waiting(DEBOUNCE_MS).length, 0);
  old.sendChanged();
  old.send(livePulse());
  old.onerror();
  await settleReload();
  assert.deepEqual(app.take(), []);
  assert.equal(app.waiting(5000).length, 0);
  assert.equal(app.streams.length, 1);
  assert.deepEqual(app.blocked(), [false, false]);
});

test('focus: GitHub is asked again at most every 30 s, and the button always works', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  const clock = stopClock(t);
  const focus = async () => {
    app.dispatchWindow('focus');
    await pause(RENDER_MS);
    return app.takeStates();
  };
  assert.deepEqual(await focus(), [app.forced]);
  assert.deepEqual(await focus(), []);
  clock.advance(10_000);
  app.root.click('refresh');
  await pause(RENDER_MS);
  assert.deepEqual(app.takeStates(), [app.forced]);
  clock.advance(29_999);
  assert.deepEqual(await focus(), [], 'the button started the 30 s again');
  clock.advance(1);
  assert.deepEqual(await focus(), [app.forced]);
});

test('tab return: one reload for the visibility change, the focus, and the new stream together', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  const clock = stopClock(t);
  app.dispatchWindow('focus');
  await pause(RENDER_MS);
  assert.deepEqual(app.takeStates(), [app.forced]);

  // The focus arrives just as the 30 s end.
  clock.advance(29_999);
  app.setHidden(true);
  app.setHidden(false);
  app.stream().send(null);
  clock.advance(1);
  app.dispatchWindow('focus');
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.local]);

  // The focus comes first. The 30 s are over, so this one asks GitHub.
  app.setHidden(true);
  globalThis.document.hidden = false;
  app.dispatchWindow('focus');
  app.dispatchDocument('visibilitychange');
  app.stream().send(null);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.forced]);
});

test('tab return: a slow stream does not hold up the reload, and its first pulse still catches up', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  const clock = stopClock(t);
  app.root.click('refresh');
  await pause(RENDER_MS);
  app.take();
  clock.advance(1000);
  app.setHidden(true);
  app.setHidden(false);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.local]);
  app.edit();
  app.stream().send(null);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.local]);
  assert.ok(app.edited());
});

test('tab return: one cancelled by hiding again does not use up the GitHub refresh', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  const clock = stopClock(t);
  app.root.click('refresh');
  await pause(RENDER_MS);
  app.take();
  clock.advance(30_000);
  app.setHidden(true);
  app.setHidden(false);
  app.setHidden(true);
  await settleReload();
  assert.deepEqual(app.take(), []);
  app.setHidden(false);
  app.stream().send(null);
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.forced]);
});

test('tab return: a run started while hidden blocks Launch before the new stream answers', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  assert.deepEqual(app.blocked(), [false, false]);
  app.setHidden(true);
  app.state = app.stateWith({ job: app.done, liveState: livePulse() });
  app.setHidden(false);
  await settleReload();
  assert.equal(app.streams.length, 2);
  assert.deepEqual(app.blocked(), [true, true]);
});

test('project switch: an idle pulse from an earlier visit never hides a run that started since', async (t) => {
  const app = await twoProjectApp(t);
  assert.deepEqual(app.blocked(), [false, false]);
  app.open('proj-b');
  await until('the stream of proj-b', () => app.stream().url === '/api/projects/proj-b/live');
  await pause(RENDER_MS);
  assert.deepEqual(app.blocked(), [false, false]);
  app.states['proj-a'] = app.stateWith({ job: app.done, liveState: livePulse() });
  app.open('proj-a');
  await until('the stream of proj-a', () => app.stream().url === '/api/projects/proj-a/live');
  await pause(RENDER_MS);
  assert.deepEqual(app.blocked(), [true, true]);
});

test('GitHub refresh: a local reload that overtakes it carries it on', async (t) => {
  const app = await syncApp(t);
  await app.baseline();
  app.held = { state: [] };
  app.root.click('refresh');
  await pause(RENDER_MS);
  assert.deepEqual(app.takeStates(), [app.forced]);
  app.stream().sendChanged();
  await settleReload();
  assert.deepEqual(app.takeStates(), [app.forced]);
  assert.equal(app.held.state.length, 2);

  const idle = app.state;
  app.state = { ...idle, github: { ...idle.github, refreshing: true } };
  await app.release('state');
  app.held = null;
  const followUps = app.waiting(2500);
  assert.equal(followUps.length, 1, 'GitHub is still answering, so the state is read again');
  app.state = idle;
  app.runTimeout(followUps[0]);
  await pause(RENDER_MS);
  assert.deepEqual(app.takeStates(), [app.local], 'the refresh was answered, so it is not asked for again');
});

test('project switch: late news from the old project never reloads the new one', async (t) => {
  const app = await twoProjectApp(t);
  const stateOf = (id) => `/api/projects/${id}/state`;

  // The run of proj-a ends after the click, before the page has closed its stream.
  await app.baseline(livePulse());
  const a = app.stream();
  app.open('proj-b');
  a.send(null);
  assert.ok(!a.closed, 'the old stream was still open');
  await settleReload();
  assert.ok(a.closed);
  assert.deepEqual(app.take(), [stateOf('proj-b')]);

  // The same for a change in proj-b whose pause ends right after the click.
  const b = app.stream();
  assert.equal(b.url, '/api/projects/proj-b/live');
  await app.baseline();
  b.sendChanged();
  const [due] = app.waiting(DEBOUNCE_MS);
  app.open('proj-a');
  app.runTimeout(due);
  assert.ok(!b.closed, 'the old stream was still open');
  await settleReload();
  assert.ok(b.closed);
  assert.deepEqual(app.take(), [stateOf('proj-a')]);

  // An ordinary switch cancels the waiting reload, and the new project's own changes still count.
  await app.baseline();
  app.stream().sendChanged();
  const [cancelled] = app.waiting(DEBOUNCE_MS);
  app.open('proj-b');
  await pause(RENDER_MS);
  assert.ok(cancelled && !app.timeoutEntries.includes(cancelled));
  await settleReload();
  assert.deepEqual(app.take(), [stateOf('proj-b')]);
  await app.baseline();
  app.stream().sendChanged();
  await settleReload();
  assert.deepEqual(app.take().sort(), ['/api/projects', stateOf('proj-b'), '/api/wraps'].sort());
});

test('Live Engine: the built styles pulse and flash real states only, and stop for reduced motion', () => {
  const css = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.css'), 'utf8');
  for (const name of ['spine-breathe', 'safeguard-flash']) assert.ok(css.includes(`@keyframes ${name}`), name);
  const users = [...css.matchAll(/^([^{}\n]+)\{[^{}]*\banimation: (spine-breathe|safeguard-flash)\b/gm)].map((m) => [m[1].trim(), m[2]]);
  assert.deepEqual(users, [['.spine-node.active', 'spine-breathe'], ['.standby-item.fired.flash', 'safeguard-flash']]);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.spine-node\.active, \.standby-item\.fired\.flash \{ animation: none; \}\s*\}/);
});

test('Live Engine: the built app uses the full playback summary for safeguards and has the new labels', () => {
  const app = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.js'), 'utf8');
  for (const shown of ['Triggered', 'Armed', 'On-Demand', 'lab-mark', 'summary.activeStandbyIds']) assert.ok(app.includes(shown), shown);
  for (const gone of ['{ standby_triggered: item.standby_triggered }', 'Standby · On-Demand', 'Fired in this run']) assert.ok(!app.includes(gone), gone);
  const item = { verdict: 'BUILDER_GIT_TAMPER', standby_triggered: [], plan_reviews: Array.from({ length: 3 }, () => ({ branch: 'feat/a', verdict: 'REVISE' })) };
  assert.deepEqual(summarizePlaybackItem(item).activeStandbyIds, ['git_tamper', 'plan_review_loop']);
});

const all = (node, match) => [...(match(node) ? [node] : []), ...node.childNodes.flatMap((child) => all(child, match))];
const hasClass = (name) => (n) => (n.attrs.class ?? '').split(' ').includes(name);
// Reads the safeguard rail of a rendered app: the elements, their badges, and the ids that are lit or flashing.
function safeguardRail(root) {
  const guards = () => all(root, hasClass('standby-item'));
  const withClass = (name) => () => STANDBY_SAFEGUARDS.filter((_, i) => hasClass(name)(guards()[i])).map((s) => s.id);
  return {
    guards,
    badges: () => guards().map((guard) => guard.find(hasClass('badge')).text),
    labels: (usual, lit = []) => STANDBY_SAFEGUARDS.map((s) => (lit.includes(s.id) ? 'Triggered' : s.onDemand ? 'On-Demand' : usual)),
    fired: withClass('fired'),
    flashing: withClass('flash'),
  };
}
const openTab = (root, tab) => root.find((n) => n.attrs['data-tab'] === tab).fire('click');

test('Live Engine: safeguards read Ready, Armed, then Triggered from the record, and lab marks sit on the AI stations', async (t) => {
  const { root, streams } = await settledApp(t, 'engine', ({ playback }) => {
    const [first, ...rest] = playback.items;
    const plan_reviews = Array.from({ length: 3 }, () => ({ branch: 'feat/a', verdict: 'REVISE' }));
    return { playback: { ...playback, items: [{ ...first, verdict: 'BUILDER_GIT_TAMPER', standby_triggered: ['round2_retry'], plan_reviews }, ...rest] } };
  });
  const { guards, badges, labels, fired, flashing } = safeguardRail(root);
  const RUN_START = '2026-12-30T12:00:00.000Z';
  const send = async (live, ms = RENDER_MS) => {
    streams[0].send(live);
    await pause(ms);
  };
  const run = (standby_triggered, over = {}) => livePulse({ started_at: RUN_START, standby_triggered, ...over });
  // `flash` is the part of `lit` that flashes. Every other safeguard shows `usual`.
  const shows = (usual, lit, flash, message) => assert.deepEqual([badges(), fired(), flashing()], [labels(usual, lit), lit, flash], message);

  const seats = all(root, hasClass('spine-node')).filter((n) => n.find(hasClass('lab-mark'))).map((n) => [n.attrs['data-node'], n.find(hasClass('spine-lab')).text]);
  assert.deepEqual(seats, [['01', 'Gemini'], ['02', 'Codex'], ['04', 'Claude'], ['06', 'Codex']]);
  assert.deepEqual([badges(), fired()], [labels('Ready'), []]);

  await send(livePulse({ started_at: RUN_START }));
  shows('Armed', [], [], 'a live run never claims a trigger it did not report');
  assert.ok(root.text.includes('Safeguards are armed while this run is active; mid-run triggers flash amber once (logged runs can be inspected in Playback).'));
  assert.deepEqual(all(root, hasClass('spine-node')).filter(hasClass('active')).map((n) => n.attrs['data-node']), ['04']);

  await send(run(['radar_v2', 'round2_retry', 'bogus']));
  shows('Armed', ['round2_retry', 'radar_v2'], ['round2_retry', 'radar_v2'], 'a reported trigger flashes');
  assert.ok(root.text.includes('Highlighted safeguards fired while this run is active and clear once the run ends.'));
  const flashingNode = guards()[0];
  await send(run(['radar_v2', 'round2_retry'], { phase: 'sandbox_verify' }));
  assert.equal(guards()[0], flashingNode, 'a later pulse keeps the element, so its one flash does not start again');

  // Live → Playback → Live.
  const select = root.find((n) => n.attrs.id === 'engine-run');
  const option = all(select, (n) => n.localName === 'option')[1];
  select.fire('change', option.value ?? option.attrs.value);
  await pause(RENDER_MS);
  assert.deepEqual(fired().sort(), ['git_tamper', 'plan_review_loop', 'round2_retry']);
  assert.equal(badges().filter((label) => label === 'Triggered').length, 3);
  assert.ok(root.text.includes('Highlighted safeguards fired in the selected run.'));
  shows('Ready', ['round2_retry', 'git_tamper', 'plan_review_loop'], [], 'a recorded run never flashes');
  root.find((n) => n.localName === 'button' && n.text === 'A run is live · Watch it').fire('click');
  await pause(RENDER_MS);
  shows('Armed', ['round2_retry', 'radar_v2'], [], 'coming back from Playback repeats no flash');
  await send(run(['radar_v2', 'round2_retry', 'watchdog']));
  shows('Armed', ['round2_retry', 'watchdog', 'radar_v2'], ['watchdog'], 'only the new trigger flashes');

  // Engine → Board → Engine. The second visit is left before Preact's delayed effects (35 ms) have started.
  const QUICK_MS = 5;
  openTab(root, 'board');
  await pause(QUICK_MS);
  assert.equal(guards().length, 0, 'the engine is gone');
  await send(run(['radar_v2', 'round2_retry', 'watchdog', 'secret_guard']), QUICK_MS);
  openTab(root, 'engine');
  await pause(QUICK_MS);
  const SEEN = ['round2_retry', 'watchdog', 'radar_v2', 'secret_guard'];
  shows('Armed', SEEN, ['secret_guard'], 'a trigger that fired while the tab was closed flashes on return');
  openTab(root, 'board');
  await pause(QUICK_MS);
  openTab(root, 'engine');
  await pause(RENDER_MS);
  shows('Armed', SEEN, [], 'a quick tab switch repeats no flash');

  // Quiet or missing pulses switch everything off, and the same run comes back without flashing.
  await send(run(SEEN, { stale: true }));
  shows('Ready', [], [], 'stale');
  assert.ok(root.text.includes('Armed automatically during runs. Pick a logged run to see which safeguards fired (preflight and Git-tamper aborts skip the run log).'));
  await send(run(SEEN));
  shows('Armed', SEEN, [], 'recovered from stale');
  await send(null);
  shows('Ready', [], [], 'no pulse');
  await send(run(SEEN));
  shows('Armed', SEEN, [], 'recovered from a missing pulse');

  // Two runs in a row with nothing in between: the second one flashes on a new element.
  const radar = STANDBY_SAFEGUARDS.findIndex((s) => s.id === 'radar_v2');
  await send(run(['radar_v2'], { started_at: '2026-12-30T12:02:00.000Z' }));
  shows('Armed', ['radar_v2'], ['radar_v2'], 'a new run flashes again');
  const prevNode = guards()[radar];
  const LAST_START = '2026-12-30T12:03:00.000Z';
  await send(run(['radar_v2'], { started_at: LAST_START }));
  shows('Armed', ['radar_v2'], ['radar_v2'], 'the next run flashes too');
  assert.notEqual(guards()[radar], prevNode, 'the flash restarts only on a new element');

  // An idle or finished run lights nothing, whatever it still carries.
  await send(run(['radar_v2'], { started_at: LAST_START, phase: 'idle' }));
  shows('Ready', [], [], 'idle');
  await send(run(['git_tamper'], { started_at: LAST_START, active: false, phase: 'needs_human', verdict: 'BUILDER_GIT_TAMPER' }));
  shows('Ready', [], [], 'finished');
  await send(run(['radar_v2'], { started_at: '2026-12-30T12:05:00.000Z' }));
  shows('Armed', ['radar_v2'], ['radar_v2'], 'a fresh run flashes');
});

// Reads the stations and the fact badges of a rendered Live Engine, and sends it live pulses.
function engineConsole({ root, streams }) {
  const station = (num) => root.find((n) => n.attrs['data-node'] === num);
  return {
    station,
    send: async (over) => {
      streams.at(-1).send(livePulse(over));
      await pause(RENDER_MS);
    },
    sub: (num) => station(num).find(hasClass('spine-sub'))?.text ?? null,
    withState: (state) => all(root, hasClass('spine-node')).filter(hasClass(state)).map((n) => n.attrs['data-node']),
    facts: () => all(root.find(hasClass('engine-facts')), hasClass('badge')).map((n) => n.text),
  };
}
const FENCE = 'Local Fence · Checks & Gates';
const SRT = 'SawStop (srt) · Gates';
const BUILD_MODEL = 'claude-opus-5-6';
const REVIEW_MODEL = 'gpt-6.3-astra';

test('Live Engine: the console names a model, a sandbox, a gear, or a lane only on live proof', async (t) => {
  const app = await settledApp(t, 'engine');
  const { root } = app;
  const { station, send, sub, withState, facts } = engineConsole(app);
  const RESTING = { '01': 'Architect · Antigravity', '02': 'Plan Gate · Read-Only', '04': 'Builder Seat', '05': FENCE, '06': 'Diff Gate · Read-Only', '09': 'Human Owner · Final GO' };
  const nodes = () => all(root, hasClass('spine-node'));
  const subs = () => Object.fromEntries(nodes().map((n) => [n.attrs['data-node'], sub(n.attrs['data-node'])]).filter(([, text]) => text));

  assert.deepEqual(subs(), RESTING);
  assert.equal(all(root.find(hasClass('spine-rail')), hasClass('spine-seg')).length, 10);
  assert.deepEqual(nodes().filter((n) => n.attrs['data-seat']).map((n) => [n.attrs['data-node'], n.attrs['data-seat']]),
    [['01', 'architect'], ['02', 'audit'], ['04', 'builder'], ['05', 'fence'], ['06', 'audit'], ['09', 'owner']]);
  const seats = nodes().filter((n) => n.find(hasClass('lab-mark'))).map((n) => [n.attrs['data-node'], n.find(hasClass('spine-lab')).text]);
  assert.deepEqual(seats, [['01', 'Gemini'], ['02', 'Codex'], ['04', 'Claude'], ['06', 'Codex']]);
  assert.equal(station('09').find(hasClass('spine-owner')).text, 'Owner');

  await send({ gear: 'gear1', lane: 'red', round: 2, max_rounds: 2, sandbox: 'srt', model_build: BUILD_MODEL, model_review: REVIEW_MODEL });
  for (const label of ['Gear 1 · Single Run', 'Red Lane', 'Round 2/2']) assert.ok(facts().includes(label), label);
  assert.deepEqual(subs(), { ...RESTING, '04': BUILD_MODEL, '05': SRT, '06': REVIEW_MODEL });
  const stateOf = (n) => n.attrs.class.split(' ')[1];
  assert.deepEqual(all(root, hasClass('spine-seg')).map(stateOf), nodes().map(stateOf), 'the rail mirrors the stations');

  await send({ sandbox: 'none', model_build: BUILD_MODEL });
  assert.equal(sub('05'), FENCE, 'another sandbox is never called SawStop');
  for (const over of [{ stale: true }, { phase: 'idle' }]) {
    await send({ sandbox: 'srt', model_build: BUILD_MODEL, model_review: REVIEW_MODEL, ...over });
    assert.deepEqual(subs(), RESTING, JSON.stringify(over));
  }

  await send({ phase: 'plan_audit', stage: null, round: 2, max_rounds: 2, lane: 'yellow', gear: null, model_review: REVIEW_MODEL });
  for (const label of ['Yellow Lane', 'Plan Pass 2/2']) assert.ok(facts().includes(label), label);
  assert.ok(!facts().some((label) => label.startsWith('Gear')));
  assert.deepEqual(subs(), { ...RESTING, '02': REVIEW_MODEL });
  assert.deepEqual(withState('active'), ['02']);

  await send({ active: false, phase: 'passed', verdict: 'PASS', pr_url: ghPr(12).url });
  assert.deepEqual(withState('waiting'), ['09']);
  assert.ok(!root.text.includes('Verified PR'));
});

test('Live Engine: a finished queue never borrows the round, models, or sandbox of its last brick', async (t) => {
  const app = await settledApp(t, 'engine');
  const { send, facts } = engineConsole(app);
  await send({
    active: false, phase: 'needs_human', stage: null, gear: 'gear2', lane: null, round: 2, max_rounds: 2, sandbox: 'srt', sandbox_checks: { check: true, tests: true },
    model_build: BUILD_MODEL, model_review: REVIEW_MODEL, queue: { index: 2, total: 2, items: [{ name: 'A', status: 'done' }, { name: 'B', status: 'error' }] },
  });
  for (const label of ['Gear 2 · Queue', 'Needs Human']) assert.ok(facts().includes(label), label);
  // The fake page holds the Developer View text too, so its absence covers both views.
  const engine = app.root.find((n) => n.attrs['aria-label'] === 'Engine').text;
  for (const borrowed of ['Round 2', BUILD_MODEL, REVIEW_MODEL, SRT, 'Sandbox srt', 'check passed']) assert.ok(!engine.includes(borrowed), borrowed);
});

test('Live Engine: a stopped plan check blames station 02 only, and each stop has its own badge', async (t) => {
  const { send, withState, facts, sub } = engineConsole(await settledApp(t, 'engine'));
  const STOPS = ['Needs Human', 'Changes Requested', 'Plan Check Stopped'];
  const stopped = async (over) => {
    await send({ active: false, phase: 'needs_human', model_review: REVIEW_MODEL, ...over });
    return [facts().filter((label) => STOPS.includes(label)), withState('blocked'), withState('passed')];
  };
  for (const verdict of ['REVIEWER_TAMPER', 'WATCHDOG_CLEANUP_FAILED', 'PLAN_REVIEW_ERROR']) {
    assert.deepEqual(await stopped({ stage: 'plan_audit', verdict, lane: 'red' }), [['Plan Check Stopped'], ['02'], []], verdict);
    assert.deepEqual([sub('02'), sub('06')], [REVIEW_MODEL, 'Diff Gate · Read-Only'], verdict);
  }
  assert.deepEqual(await stopped({ stage: 'plan_audit', verdict: 'REVISE' }), [['Changes Requested'], ['02'], []]);
  assert.deepEqual(await stopped({ stage: 'diff_audit', verdict: 'REVIEWER_TAMPER' }), [['Needs Human'], ['06'], ['03', '04', '05']]);
  assert.deepEqual(await stopped({ stage: 'build', verdict: 'BUILDER_ERROR' }), [['Needs Human'], ['04'], ['03']]);
  assert.deepEqual((await stopped({ stage: 'build', verdict: 'BUILDER_ERROR', stale: true }))[0], [], 'a stale pulse claims no stop');
});

test('Live Engine: a recorded run shows its own gear, lane, and stop, and nothing from the live pulse', async (t) => {
  const app = await settledApp(t, 'engine', ({ playback }) => {
    const [first, second, ...rest] = playback.items;
    const items = [{ ...first, gear: 'gear3', lane: 'red', verdict: 'NEEDS_HUMAN' }, { ...second, gear: null, lane: null, verdict: 'PASS' }, ...rest];
    return { playback: { ...playback, items } };
  });
  const { root } = app;
  const { send, sub } = engineConsole(app);
  await send({ gear: 'gear1', lane: 'green', sandbox: 'srt', model_build: BUILD_MODEL, model_review: REVIEW_MODEL });
  const select = root.find((n) => n.attrs.id === 'engine-run');
  const badges = async (i) => {
    const option = all(select, (n) => n.localName === 'option')[i];
    select.fire('change', option.value ?? option.attrs.value);
    await pause(RENDER_MS);
    const bar = root.find(hasClass('playback')).childNodes.at(-1);
    assert.ok(bar.text.includes('Whole run took'));
    return all(bar, hasClass('badge')).filter((n) => !hasClass('dev-only')(n)).map((n) => n.text);
  };
  assert.deepEqual((await badges(1)).sort(), ['Gear 3 · Mission', 'Needs Human', 'Red Lane']);
  assert.deepEqual(['02', '04', '05', '06'].map(sub), ['Plan Gate · Read-Only', 'Builder Seat', FENCE, 'Diff Gate · Read-Only']);
  assert.deepEqual(await badges(2), [], 'nothing recorded, nothing shown');
});

test('Live Engine: the execution modes strip is read-only and highlights only a recorded gear', async (t) => {
  const app = await settledApp(t, 'engine', ({ playback }) => {
    const [first, second, ...rest] = playback.items;
    return { playback: { ...playback, items: [{ ...first, gear: 'gear3' }, { ...second, gear: null }, ...rest] } };
  });
  const { root } = app;
  const { send } = engineConsole(app);
  const strip = () => root.find(hasClass('gear-strip'));
  const chips = () => all(strip(), hasClass('gear-chip'));
  const lit = () => {
    const ids = (match) => chips().filter(match).map((n) => n.attrs['data-gear']);
    assert.deepEqual(ids((n) => n.attrs['aria-current'] === 'true'), ids(hasClass('active')), 'the highlight is announced too');
    return ids(hasClass('active'));
  };
  assert.deepEqual(chips().map((n) => n.attrs['data-gear']), ['adaptive', ...GEAR_IDS]);
  assert.equal(all(strip(), (n) => n.localName === 'button' || n.localName === 'a' || hasClass('gear')(n)).length, 0);
  assert.deepEqual(lit(), [], 'no pulse');

  for (const gear of GEAR_IDS) {
    await send({ gear });
    assert.deepEqual(lit(), [gear]);
  }
  const queue = { index: 2, total: 2, items: [{ name: 'A', status: 'done' }, { name: 'B', status: 'done' }] };
  for (const over of [{ gear: null }, { stale: true }, { phase: 'idle' }, { active: false, phase: 'passed', queue }]) {
    await send({ gear: 'gear2' });
    assert.deepEqual(lit(), ['gear2'], 'lit before each neutral case');
    await send({ gear: 'gear2', ...over });
    assert.deepEqual(lit(), [], JSON.stringify(over));
  }

  await send({ gear: 'gear1' });
  const select = root.find((n) => n.attrs.id === 'engine-run');
  const pick = async (i) => {
    const option = all(select, (n) => n.localName === 'option')[i];
    select.fire('change', option.value ?? option.attrs.value ?? '');
    await pause(RENDER_MS);
    return lit();
  };
  assert.deepEqual(await pick(1), ['gear3']);
  assert.deepEqual(await pick(2), [], 'an unrecorded gear never borrows the live one');
  assert.deepEqual(await pick(0), ['gear1'], 'back to the live view');
});

test('Live Engine: the built app and styles include the execution modes strip', () => {
  const asset = (name) => fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', name), 'utf8');
  for (const shown of ['gear-strip', 'Adaptive Builder']) assert.ok(asset('app.js').includes(shown), shown);
  // The styles hold no display text, so only the class name can appear there.
  assert.ok(asset('app.css').includes('.gear-strip'));
});

// The Engine panel's risk-lane tint, or undefined when the panel is neutral.
const laneTint = (root) => root.find((n) => n.attrs['aria-label'] === 'Engine').attrs['data-lane'];

test('lane tint: the live view tints only for a valid lane on a current single run', async (t) => {
  const app = await settledApp(t, 'engine');
  const { send } = engineConsole(app);
  const tint = async (over) => {
    await send(over);
    return laneTint(app.root);
  };
  assert.equal(laneTint(app.root), undefined, 'no pulse');
  for (const lane of ['green', 'yellow', 'red']) {
    assert.equal(await tint({ lane }), lane, `${lane}, active`);
    assert.equal(await tint({ lane, active: false, phase: 'needs_human', stage: 'build', verdict: 'BUILDER_ERROR' }), lane, `${lane}, stopped`);
  }
  const queue = { index: 2, total: 2, items: [{ name: 'A', status: 'done' }, { name: 'B', status: 'done' }] };
  for (const over of [
    { lane: null }, { lane: 'purple' }, { lane: 'RED' }, { lane: 'red', stale: true }, { lane: 'red', phase: 'idle' },
    { lane: 'red', active: false, phase: 'passed', queue },
  ]) {
    assert.equal(await tint({ lane: 'red' }), 'red', 'tinted before each neutral case');
    assert.equal(await tint(over), undefined, JSON.stringify(over));
  }
});

test('lane tint: a recorded run uses its own lane, never the live one', async (t) => {
  const app = await settledApp(t, 'engine', ({ playback }) => {
    const [first, second, third, ...rest] = playback.items;
    const items = [{ ...first, lane: 'green' }, { ...second, lane: null }, { ...third, lane: 'yellow' }, ...rest];
    return { playback: { ...playback, items } };
  });
  const { root } = app;
  await engineConsole(app).send({ lane: 'red' });
  assert.equal(laneTint(root), 'red');
  const select = root.find((n) => n.attrs.id === 'engine-run');
  const pick = async (i) => {
    const option = all(select, (n) => n.localName === 'option')[i];
    select.fire('change', option.value ?? option.attrs.value ?? '');
    await pause(RENDER_MS);
    return laneTint(root);
  };
  assert.equal(await pick(1), 'green');
  assert.equal(await pick(2), undefined, 'no recorded lane stays neutral while the live lane is red');
  assert.equal(await pick(3), 'yellow');
  assert.equal(await pick(0), 'red', 'back to the live view');
});

test('lane tint: the built washes stay faint, and text on them keeps 4.5:1 in both themes', () => {
  const css = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.css'), 'utf8');
  const LINES = { green: 'ok', yellow: 'warn', red: 'err' };
  for (const [lane, line] of Object.entries(LINES)) {
    const rule = css.split('\n').find((l) => l.startsWith(`.panel[data-lane="${lane}"] {`));
    assert.ok(rule, lane);
    assert.ok(rule.includes(`border-color: var(--${line}-line);`), rule);
    assert.ok(rule.includes(`background-image: linear-gradient(180deg, var(--lane-${lane}-wash) 0%, transparent 180px);`), rule);
    assert.doesNotMatch(rule, /animation|background-color|background:/);
  }

  // A color token as [r, g, b, alpha].
  const color = (value) => (value.startsWith('#')
    ? [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)).concat(1)
    : value.match(/^rgba\(([^)]+)\)$/)[1].split(',').map(Number));
  const over = ([r, g, b, a], base) => [r, g, b].map((c, i) => c * a + base[i] * (1 - a));
  const luminance = (rgb) => rgb.slice(0, 3).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const themes = { light: /^:root \{([^}]*)\}/gm, dark: /^html\[data-theme="dark"\] \{([^}]*)\}/gm };
  for (const [theme, blocks] of Object.entries(themes)) {
    const tokens = new Map([...css.matchAll(blocks)].flatMap(([, body]) => [...body.matchAll(/--([\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]])));
    const token = (name) => color(tokens.get(name));
    for (const lane of Object.keys(LINES)) {
      const wash = token(`lane-${lane}-wash`);
      assert.ok(wash[3] > 0 && wash[3] <= 0.08, `${theme} ${lane} alpha ${wash[3]}`);
      const washed = over(wash, token('surface'));
      // A tinted badge starts below the panel's padding (16px at its smallest), where the 180px wash has begun to fade.
      const [r, g, b, alpha] = wash;
      const inside = over([r, g, b, alpha * (1 - 16 / 180)], token('surface'));
      const pairs = [['text', washed], ['muted', washed], ...['ok', 'warn', 'err', 'info'].map((tone) => [tone, over(token(`${tone}-tint`), inside)])];
      for (const [ink, base] of pairs) {
        const ratio = contrast(token(ink), base);
        assert.ok(ratio >= 4.5, `${theme} --${ink} on ${lane}: ${ratio.toFixed(2)}`);
      }
    }
  }
});

// ── Auto-replay in the real built app ──

const RECORD_CAPTION = 'Highlighted safeguards fired in the selected run.';
const REPLAY_CAPTION = 'Safeguards flash once at the step where the run recorded them.';
const PARTIAL_CAPTION = 'Only part of the round history was recorded; remaining safeguards flash at their best matching station from run receipts.';
const NO_ROUNDS_CAPTION = 'Round-by-round history was not recorded for this run; safeguards flash at their best matching station from run receipts.';
const PARTIAL_NOTE = 'Only 1 of 2 rounds recorded';
const FLASH_OVER_MS = 550;
// A failed, plan-reviewed, partly recorded run whose pull request was merged. Its steps are:
// 01, 02, plan 1, plan 2, 03, round 2 (radar and retry fire), 04, 05 (the stop), 06, 07 (the note), 08 (push guard), 09, 10.
const REPLAY_STEPS = 13;
const FULL_FIRED = ['round2_retry', 'radar_v2', 'push_guard'];
const failedRun = (over = {}) => replayItem({
  verdict: 'NEEDS_HUMAN', rounds: 2, status: { '05': 'blocked', '06': 'skipped' }, gear: 'gear3', lane: 'red',
  plan_reviews: planReviews(['REVISE'], ['APPROVE']), round_history_note: PARTIAL_NOTE,
  attempts: [attempt(2, 'FAIL', { stage: 'radar', reason_code: 'TEST_SKIP_RADAR' })], standby_triggered: ['radar_v2', 'round2_retry', 'push_guard'],
  linked_pr: { pr_url: ghPr(12).url, pr_state: 'MERGED', pr_number: 12, is_linked_mission: true, queue_brick_index: 1, queue_brick_total: 3 }, ...over,
});

// Opens the Live Engine on the first of `items` and reads its playback. `tick` runs the replay interval by hand.
async function replayApp(t, ...items) {
  const app = await settledApp(t, 'engine', ({ playback }) => ({ playback: { ...playback, items } }));
  const { root } = app;
  const settle = () => pause(RENDER_MS);
  const timers = () => app.intervals.filter((timer) => timer.ms === 1200);
  const active = () => timers().filter((timer) => !timer.cleared);
  const step = () => root.find(hasClass('playback-step'));
  const press = async (label) => {
    root.find((n) => n.localName === 'button' && n.text === label).fire('click');
    await settle();
  };
  const select = async (i) => {
    const box = root.find((n) => n.attrs.id === 'engine-run');
    const option = all(box, (n) => n.localName === 'option')[i];
    box.fire('change', option.value ?? option.attrs.value);
    await settle();
  };
  const tick = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      assert.equal(active().length, 1, 'exactly one replay interval runs');
      active()[0].fn();
      await settle();
    }
  };
  await settle();
  await select(1);
  return {
    ...app, ...safeguardRail(root), settle, timers, active, press, select, tick, step,
    at: () => Number(/Step (\d+) of/.exec(step().text)[1]),
    face: (num) => root.find((n) => n.attrs['data-node'] === num).find(hasClass('badge')).text,
    faces: () => all(root, hasClass('spine-node')).map((n) => [n.attrs.class.split(' ')[1], n.find(hasClass('badge')).text]),
    caption: () => root.find(hasClass('standby')).find(hasClass('meta')).text,
    bar: () => all(root.find(hasClass('playback')).childNodes.at(-1), hasClass('badge')).filter((n) => !hasClass('dev-only')(n)).map((n) => n.text),
    note: () => root.find(hasClass('playback-note'))?.text ?? null,
  };
}
const FULL_BAR = ['Needs Human', 'Gear 3 · Mission', 'Red Lane'];

test('auto-replay: selecting a run still shows the whole record, with no flash and no replay timer', async (t) => {
  const app = await replayApp(t, failedRun());
  assert.equal(app.face('09'), 'Merged');
  assert.deepEqual([app.fired(), app.flashing(), app.caption()], [FULL_FIRED, [], RECORD_CAPTION]);
  assert.deepEqual([app.bar(), app.note(), app.timers().length], [FULL_BAR, PARTIAL_NOTE, 0]);
  await app.press('Next');
  assert.ok(app.step().text.includes('Passed') && app.step().text.includes('d02'), 'stepping by hand keeps the recorded text');
});

test('auto-replay: Play tells nothing early, and each safeguard flashes once at its own step', async (t) => {
  const app = await replayApp(t, failedRun());
  await app.press('Play');
  assert.equal(app.timers().length, 1);
  assert.deepEqual([app.at(), app.fired(), app.flashing(), app.caption()], [1, [], [], REPLAY_CAPTION]);
  assert.deepEqual([app.bar(), app.note()], [FULL_BAR.slice(1), null]);
  assert.deepEqual(app.faces().slice(1).map(([state]) => state), Array(9).fill('waiting'));

  await app.tick();
  assert.equal(app.face('02'), 'Checking');
  assert.ok(app.step().text.includes('Checking recorded plan reviews.'));
  assert.doesNotMatch(app.step().text, /Passed|Approved|d02/);
  await app.tick();
  assert.equal(app.face('02'), 'Changes requested');
  await app.tick();
  assert.equal(app.face('02'), 'Passed');

  await app.tick(2);
  assert.deepEqual([app.at(), app.fired(), app.flashing()], [6, ['round2_retry', 'radar_v2'], ['round2_retry', 'radar_v2']]);
  // The clock and live pulses render the page between two steps. They must neither restart the interval nor the flash.
  const lit = app.guards()[0];
  app.streams.at(-1).send(livePulse({ standby_triggered: ['watchdog'] }));
  await app.settle();
  assert.equal(app.guards()[0], lit);
  await pause(FLASH_OVER_MS);
  assert.deepEqual([app.fired(), app.flashing()], [['round2_retry', 'radar_v2'], []], 'the flash ends and the safeguard stays lit');
  assert.equal(app.timers().length, 1, 'still the first interval');

  await app.tick();
  assert.ok(!app.bar().includes('Needs Human'), 'before the stop');
  await app.tick();
  assert.deepEqual([app.at(), app.bar(), app.note()], [8, FULL_BAR, null], 'the stop at station 05');
  await app.tick();
  assert.deepEqual([app.note(), app.caption()], [null, REPLAY_CAPTION]);
  await app.tick();
  assert.deepEqual([app.at(), app.note(), app.caption()], [10, PARTIAL_NOTE, PARTIAL_CAPTION], 'the note waits for station 07');

  await app.tick();
  assert.ok(app.step().text.includes('Pull request #12 was opened. This run was brick 1 of 3 in a linked mission.'));
  assert.doesNotMatch(app.step().text, /merged|closed/i);
  assert.deepEqual([app.face('09'), app.flashing()], ['Waiting', ['push_guard']]);
  await app.tick();
  assert.equal(app.face('09'), 'Merged');
  assert.ok(app.step().text.includes('Merged on GitHub'));
});

test('auto-replay: how the pull request ended is not even put into words before station 09', async (t) => {
  for (const pr_state of ['MERGED', 'CLOSED']) {
    await t.test(pr_state, async (t) => {
      // The outcome sentence is the only code that reads the state and then, right after it, the mission.
      const reads = [];
      const get = (pr, key) => {
        reads.push(key);
        return pr[key];
      };
      // The recorder goes on the data the page has parsed, because the fake server sends plain JSON.
      const readJson = Response.prototype.json;
      t.mock.method(Response.prototype, 'json', async function json() {
        const data = await readJson.call(this);
        for (const item of data?.playback?.items ?? []) item.linked_pr = new Proxy(item.linked_pr, { get });
        return data;
      });
      const run = failedRun();
      run.linked_pr.pr_state = pr_state;
      const outcomeWritten = () => reads.some((key, i) => key === 'pr_state' && reads[i + 1] === 'is_linked_mission');
      const app = await replayApp(t, run);
      reads.length = 0;
      await app.press('Play');
      while (app.at() < 11) {
        assert.ok(!outcomeWritten(), `step ${app.at()}`);
        await app.tick();
      }
      assert.ok(app.step().text.includes('Pull request #12 was opened.'));
      assert.ok(!outcomeWritten(), 'station 08');
      await app.tick();
      assert.match(app.step().text, pr_state === 'MERGED' ? /Merged on GitHub/ : /was closed without merging/);
      if (pr_state === 'CLOSED') assert.ok(outcomeWritten(), 'the probe sees the sentence once it is due');
      await app.press('Pause');
    });
  }
});

test('Live Engine: a PR merged with another commit than the reviewed one is never called unconfirmed', async (t) => {
  const app = await replayApp(t, replayItem({
    status: { '09': 'unrecorded' },
    linked_pr: {
      pr_url: ghPr(12).url, pr_state: null, pr_number: 12, is_linked_mission: false, queue_brick_index: null, queue_brick_total: null, merged_after_review: true,
    },
  }));
  assert.equal(app.face('09'), 'Merged · Changed after review');
  const texts = {};
  for (let i = 0; i < IDS.length; i++) {
    texts[app.step().find(hasClass('playback-title')).text.slice(0, 2)] = app.step().text;
    assert.ok(!app.root.text.includes('is linked, but its state is not confirmed'), app.step().text);
    if (i < IDS.length - 1) await app.press('Next');
  }
  assert.ok(texts['08'].includes('Pull request #12 merged on GitHub with a different commit than reviewed.'), texts['08']);
  assert.ok(texts['09'].includes('Merged · Changed after review'), texts['09']);
  assert.ok(texts['09'].includes('Merged on GitHub with a different commit than Studio reviewed.'), texts['09']);
});

test('auto-replay: Pause freezes the step, and Resume repeats no flash', async (t) => {
  const app = await replayApp(t, failedRun());
  await app.press('Play');
  await app.tick(5);
  const [first] = app.active();
  const before = app.faces();
  assert.deepEqual(app.flashing(), ['round2_retry', 'radar_v2']);
  app.root.find((n) => n.localName === 'button' && n.text === 'Pause').fire('click');
  await pause(0);
  assert.ok(!first.cleared, 'Preact clears the interval a moment after the click');
  first.fn(); // A tick in that moment changes nothing.
  await app.settle();
  assert.ok(first.cleared);
  assert.deepEqual([app.at(), app.faces(), app.fired(), app.flashing()], [6, before, ['round2_retry', 'radar_v2'], []]);
  assert.ok(!app.bar().includes('Needs Human'), 'a paused replay still tells nothing early');

  await app.press('Play');
  assert.deepEqual([app.at(), app.timers().length, app.active().length, app.flashing()], [6, 2, 1, []]);
  await app.tick();
  assert.deepEqual([app.at(), app.fired(), app.flashing()], [7, ['round2_retry', 'radar_v2'], []]);
  await app.press('Pause');
  assert.deepEqual(app.active(), []);
});

test('auto-replay: it stops by itself on station 10 with the full record, and a second Play flashes again', async (t) => {
  const app = await replayApp(t, failedRun());
  const recorded = app.faces();
  await app.press('Play');
  await app.tick(5);
  const firstLit = app.guards()[0];
  await app.tick(REPLAY_STEPS - 6);
  assert.deepEqual([app.at(), app.active().length, app.timers().length], [REPLAY_STEPS, 0, 1]);
  assert.deepEqual([app.faces(), app.fired(), app.bar(), app.note()], [recorded, FULL_FIRED, FULL_BAR, PARTIAL_NOTE]);

  await app.press('Play');
  assert.deepEqual([app.at(), app.fired(), app.timers().length], [1, [], 2], 'a new pass starts at the first step');
  await app.tick(5);
  assert.deepEqual(app.flashing(), ['round2_retry', 'radar_v2']);
  assert.notEqual(app.guards()[0], firstLit, 'a new element restarts the one-shot animation');
  await app.press('Pause');
});

test('auto-replay: stepping by hand, switching runs, and leaving all stop the timer and the flash', async (t) => {
  const app = await replayApp(t, failedRun(), failedRun({ run_id: 'r2' }));
  const playToFlash = async () => {
    await app.press('Play');
    await app.tick(5);
    assert.deepEqual(app.flashing(), ['round2_retry', 'radar_v2']);
  };
  const stopped = (how) => {
    assert.ok(app.timers().length > 0 && app.active().length === 0, how);
    assert.deepEqual(app.flashing(), [], how);
  };
  for (const [label, at] of [['Previous', 5], ['Next', 7]]) {
    await playToFlash();
    await app.press(label);
    stopped(label);
    assert.deepEqual([app.at(), app.fired(), app.caption(), app.face('09')], [at, FULL_FIRED, RECORD_CAPTION, 'Merged'], label);
  }
  await playToFlash();
  await app.select(2);
  stopped('run switch');
  assert.deepEqual([app.at(), app.fired(), app.caption()], [1, FULL_FIRED, RECORD_CAPTION]);

  await playToFlash();
  await app.press('Back to live view');
  stopped('back to live');
  assert.equal(app.step(), null);
  await app.select(1);
  assert.deepEqual([app.at(), app.caption()], [1, RECORD_CAPTION], 'the run opens unplayed');

  await playToFlash();
  openTab(app.root, 'board');
  await app.settle();
  assert.deepEqual([app.guards(), app.active()], [[], []], 'tab switch');
});

test('auto-replay: without round history the caption says so, and nothing flashes at a skipped station 08', async (t) => {
  const app = await replayApp(t, failedRun({
    attempts: [], round_history_note: null, plan_reviews: [], status: { '05': 'blocked', '06': 'skipped', '08': 'skipped', '09': 'skipped' },
    linked_pr: { pr_url: null, pr_state: null, pr_number: null },
  }));
  await app.press('Play');
  const flashed = {};
  for (let at = app.at(); ; at = app.at()) {
    assert.equal(app.caption(), NO_ROUNDS_CAPTION);
    if (app.flashing().length) flashed[at] = app.flashing();
    if (at === 10) break;
    await app.tick();
  }
  assert.deepEqual(flashed, { 4: ['round2_retry'], 5: ['radar_v2', 'push_guard'] });
  assert.deepEqual([app.fired(), app.active()], [FULL_FIRED, []]);
});

test('Live Engine: flash memory holds 50 projects, and a new run in a known project evicts nobody', async (t) => {
  const { root, streams } = await settledApp(t, 'board'); // The refresh button is on the board.
  const { fired, flashing } = safeguardRail(root);
  const { body: list } = await fixtureGet('/api/projects');
  const [first] = list.projects;
  const extras = Array.from({ length: 50 }, (_, i) => ({ ...first, id: `extra-${i + 1}`, name: `Extra ${i + 1}`, path: `/tmp/extra-${i + 1}` }));
  const appFetch = globalThis.fetch; // The app harness puts the real one back.
  globalThis.fetch = async (url) => (url === '/api/projects' ? new Response(JSON.stringify({ ...list, projects: [first, ...extras] })) : appFetch(url));
  const button = (path) => root.find((n) => n.localName === 'button' && n.attrs.title === path);
  root.click('refresh');
  await until('the longer project list', () => button(extras.at(-1).path));
  openTab(root, 'engine');
  await pause(RENDER_MS);

  const pulse = async (minute) => {
    streams.at(-1).send(livePulse({ started_at: `2026-12-30T12:0${minute}:00.000Z`, standby_triggered: ['radar_v2'] }));
    await until('the lit safeguard', () => fired().length === 1);
  };
  const visit = async (project) => {
    const opened = streams.length;
    button(project.path).fire('click');
    await until('its live stream', () => streams.length > opened && root.find((n) => n.attrs.id === 'engine-run'));
    await pulse(0);
    return flashing();
  };
  await pulse(0);
  assert.deepEqual(flashing(), ['radar_v2']);
  for (const project of extras.slice(0, 49)) assert.deepEqual(await visit(project), ['radar_v2'], project.id);
  // The memory is full now. A new run in the newest project replaces that project's own entry.
  await pulse(1);
  await pause(RENDER_MS);
  assert.deepEqual(flashing(), ['radar_v2']);
  assert.deepEqual(await visit(first), [], 'the oldest project is still remembered');
  assert.deepEqual(await visit(extras[49]), ['radar_v2']);
  assert.deepEqual(await visit(first), ['radar_v2'], 'project 51 pushed out the oldest one');
  await pause(RENDER_MS); // Preact's delayed effects must finish before the fake page is taken away.
});

// ── Dismiss and restore in the real built app ──

const buttonIn = (node, label) => all(node, (n) => n.localName === 'button' && n.text === label);
const sectionOf = (root, id) => root.find((n) => n.attrs['data-board-section'] === id);
const cardIn = (node, title) => node.find((n) => n.localName === 'article' && n.find(hasClass('ctitle')).text === title);
const railLabel = (root, name) => root.find((n) => n.localName === 'button' && hasClass('pitem')(n) && n.text.includes(name));
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
const failure = (branch, days, over = {}) => ({ branch, timestamp: daysAgo(days), verdict: 'NEEDS_HUMAN', title: `Task ${branch.trim()}`, ...over });
const GH_OK = { status: 'ok', refreshing: false, openPrs: [], closedPrs: [], checkedAt: null, incompleteOpen: false, incompleteClosed: false, error: null };

// The app on a board that the real server code classifies, with dismissals kept in memory. `reply` may refuse a change by
// returning null, before anything is saved.
async function boardApp(t, { runs = [], git = {}, github = GH_OK, dismissed = {}, over = {}, reply = () => true }) {
  const saved = { ...dismissed };
  const world = { github, posts: [], over };
  const facts = () => ({
    ...classifyBoardRuns(runs, git, world.github, { dismissedRuns: saved, nowMs: Date.now() }),
    github: world.github, dismissedRuns: { ...saved }, dismissedMaxRetained: 300, dismissedSettingsStatus: 'ok', dismissedSettingsError: null, ...world.over,
  });
  const app = await settledApp(t, 'board', facts);
  const base = app.state;
  Object.defineProperty(app, 'state', { get: () => ({ ...base, ...facts() }) });
  app.onChange = async (method, action, body) => {
    world.posts.push([method, action, body]);
    if (!(await reply(world.posts.length, action))) return null;
    if (action === 'restore') delete saved[body.key];
    else for (const key of body.keys) saved[key] = new Date().toISOString();
    return { ok: true, dismissedRuns: { ...saved } };
  };
  const refresh = async () => {
    app.root.click('refresh');
    await pause(RENDER_MS);
  };
  const press = async (button) => {
    button.fire('click');
    await pause(RENDER_MS);
  };
  return Object.assign(world, { app, root: app.root, saved, refresh, press });
}

test('dismiss: nothing is offered while GitHub is checked, and never on open PRs or parked stashes', async (t) => {
  const runs = [
    failure('feat/fail', 1), failure('feat/old', 20), failure('feat/parked', 1), failure('feat/open', 1),
    failure('feat/unverified', 1, { verdict: 'PASS', pr_url: ghPr(5).url }),
  ];
  const board = await boardApp(t, { runs, git: { stashedBranches: ['feat/parked'] }, github: { ...GH_OK, status: 'loading' } });
  const { root } = board;
  const offered = () => all(root, (n) => n.localName === 'button' && n.text.startsWith('Dismiss')).map((n) => n.text);
  assert.ok(cardIn(sectionOf(root, 'present'), 'Task feat/unverified').text.includes('PR Unverified'));
  assert.deepEqual(offered(), []);
  assert.ok(root.find(hasClass('stale-drawer')).text.includes('Waiting for GitHub check before dismissing.'));

  board.github = { ...GH_OK, refreshing: true, openPrs: [{ ...ghPr(4), headRefName: 'feat/open' }] };
  await board.refresh();
  assert.deepEqual(offered(), [], 'a check in the background counts too');

  board.github = { ...board.github, refreshing: false };
  await board.refresh();
  const present = sectionOf(root, 'present');
  const has = (branch) => buttonIn(cardIn(present, `Task ${branch}`), 'Dismiss').length;
  assert.deepEqual(['feat/fail', 'feat/old', 'feat/parked', 'feat/open'].map(has), [1, 1, 0, 0]);
  assert.equal(buttonIn(present, 'Dismiss all (1)').length, 1);
  assert.ok(!root.text.includes('Waiting for GitHub check before dismissing.'));
});

test('dismiss and restore: the exact server key is sent, and the card moves to Past and back', async (t) => {
  let finish;
  const held = new Promise((resolve) => { finish = resolve; });
  const board = await boardApp(t, { runs: [failure('\u00A0feat/nb', 1), failure('feat/other', 2)], reply: (n) => (n === 1 ? held.then(() => true) : true) });
  const { root } = board;
  const key = board.app.state.activeRuns.find((r) => r.branch === '\u00A0feat/nb').board.runKey;
  assert.ok(key.startsWith('\u00A0'), 'the key really starts with a no-break space');
  const { body: list } = await fixtureGet('/api/projects');
  const rail = () => railLabel(root, list.projects[0].name);
  const railSays = (text) => JSON.stringify([rail().attrs, rail().text, all(rail(), () => true).map((n) => n.attrs)]).includes(text);
  const inside = (id) => cardIn(sectionOf(root, id), 'Task feat/nb');
  assert.ok(railSays('2 need your eye'));

  await board.press(buttonIn(inside('present'), 'Dismiss')[0]);
  assert.deepEqual(board.posts, [['POST', 'dismiss', { keys: [key] }]]);
  assert.ok(buttonIn(root, 'Dismiss').every((n) => n.attrs.disabled !== undefined), 'no second change while one is under way');
  finish();
  await until('the card in Past', () => inside('past'));
  await pause(RENDER_MS);
  assert.equal(inside('present'), null);
  assert.ok(inside('past').text.includes('Dismissed'));
  assert.ok(sectionOf(root, 'past').text.includes('Keeps latest 300 entries per project'));
  assert.ok(railSays('1 needs your eye'));

  await board.press(buttonIn(inside('past'), 'Restore')[0]);
  await until('the card back in Present', () => inside('present'));
  assert.deepEqual(board.posts[1], ['POST', 'restore', { key }]);
  assert.equal(inside('past'), null);
  assert.ok(railSays('2 need your eye'));
});

test('dismiss and restore: a refused change says so, reloads, and keeps the card where it is', async (t) => {
  const run = failure('feat/fail', 1);
  const gone = failure('feat/gone', 1);
  const board = await boardApp(t, { runs: [run, gone], dismissed: { [`${gone.branch}|${gone.timestamp}`]: daysAgo(0) }, reply: () => false });
  const { root } = board;
  const alertIn = (id) => sectionOf(root, id).find((n) => n.attrs.role === 'alert');
  assert.deepEqual([alertIn('present'), alertIn('past')], [null, null]);
  await board.press(buttonIn(sectionOf(root, 'present'), 'Dismiss')[0]);
  assert.ok(alertIn('present') && !alertIn('past'));
  assert.ok(cardIn(sectionOf(root, 'present'), 'Task feat/fail'));
  await board.press(buttonIn(sectionOf(root, 'past'), 'Restore')[0]);
  assert.ok(!alertIn('present') && alertIn('past'));
  assert.ok(cardIn(sectionOf(root, 'past'), 'Task feat/gone'));
  assert.ok(buttonIn(root, 'Restore').every((n) => n.attrs.disabled === undefined), 'usable again');
});

test('older unresolved: old failures sit in their own drawer, and "Dismiss all" stops at the first failed request', async (t) => {
  const old = Array.from({ length: 205 }, (_, i) => failure(`feat/old-${i}`, 20 + i / 1000));
  const board = await boardApp(t, { runs: [failure('feat/new', 1), ...old], reply: (n) => n !== 2 });
  const { root } = board;
  const drawer = () => root.find(hasClass('stale-drawer'));
  assert.equal(drawer().localName, 'details');
  assert.equal(drawer().find((n) => n.localName === 'summary').text, 'Older unresolved (205) · over 14 days old');
  assert.ok(drawer().text.includes('Dismiss keeps your latest 300 entries per project (oldest roll off automatically).'));
  assert.ok(cardIn(drawer(), 'Task feat/old-0') && !cardIn(drawer(), 'Task feat/new'));
  const urgent = () => all(sectionOf(root, 'present'), (n) => n.attrs['data-needs-eye'] === 'true');
  assert.deepEqual(urgent().map((n) => n.find(hasClass('ctitle')).text), ['Task feat/new']);

  await board.press(buttonIn(drawer(), 'Dismiss all (205)')[0]);
  await until('the reloaded drawer', () => drawer().text.includes('Older unresolved (105)'));
  await pause(RENDER_MS);
  assert.deepEqual(board.posts.map(([, action, { keys }]) => [action, keys.length]), [['dismiss', 100], ['dismiss', 100]], 'the third request is never sent');
  assert.ok(sectionOf(root, 'present').find((n) => n.attrs.role === 'alert'), 'the failure is shown');

  await board.press(buttonIn(drawer(), 'Dismiss all (105)')[0]);
  await until('the empty drawer', () => !drawer());
  assert.deepEqual(board.posts.slice(2).map(([, , { keys }]) => keys.length), [100, 5]);
  assert.equal(sectionOf(root, 'present').find((n) => n.attrs.role === 'alert'), null);
  assert.equal(Object.keys(board.saved).length, 205);
  assert.ok(cardIn(sectionOf(root, 'present'), 'Task feat/new'), 'the recent failure is untouched');
  await pause(RENDER_MS);
});

test('all clear: old failures, dismissed cards, and unreadable dismissals block it; leftover dismissals do not', async (t) => {
  const old = failure('feat/old', 20);
  const board = await boardApp(t, { runs: [old], dismissed: { 'gone|x': daysAgo(1) } });
  const { root } = board;
  const clear = () => root.text.includes('All clear');
  assert.equal(clear(), false, 'an old failure is still open');
  await board.press(buttonIn(root, 'Dismiss all (1)')[0]);
  await until('the dismissed card', () => cardIn(sectionOf(root, 'past'), 'Task feat/old'));
  assert.equal(clear(), false, 'dismissed is not resolved');
  assert.ok(root.text.includes('1 dismissed, listed under Past.'));

  board.over = { activeRuns: [], dismissedItems: [] };
  await board.refresh();
  assert.ok(root.find(hasClass('orphan-drawer')));
  assert.equal(clear(), true, 'only a leftover dismissal remains');
  const WARNING = 'Your saved dismissals could not be read cleanly';
  assert.ok(!root.text.includes(WARNING));

  board.over = { activeRuns: [], dismissedItems: [], dismissedSettingsStatus: 'error', dismissedSettingsError: 'bad file' };
  await board.refresh();
  assert.equal(clear(), false);
  assert.ok(root.text.includes(WARNING));
});

test('leftover dismissals: Founder View hides raw keys, and Remove sends the exact key', async (t) => {
  const hash = `sha256:${'ab'.repeat(32)}`;
  const spaced = '\u00A0gone|x';
  const board = await boardApp(t, { dismissed: { [hash]: daysAgo(1), [spaced]: daysAgo(2) } });
  const { root } = board;
  const drawer = () => root.find(hasClass('orphan-drawer'));
  assert.equal(drawer().localName, 'details');
  assert.ok(sectionOf(root, 'past').find((n) => n === drawer()), 'it sits under Past');
  assert.equal(drawer().find((n) => n.localName === 'summary').text, 'Leftover dismissals (2) · no longer active');
  assert.ok(!textIn(root, 'founder').includes('sha256:') && !textIn(root, 'founder').includes('gone|x'));
  assert.ok(textIn(root, 'founder').includes('Older dismissed item (no longer on the board)'));
  assert.ok(textIn(drawer(), 'founder').includes('latest 300'));
  assert.ok(textIn(root, 'developer').includes(hash));

  const row = all(drawer(), hasClass('row')).find((n) => n.text.includes(spaced));
  await board.press(buttonIn(row, 'Remove')[0]);
  assert.deepEqual(board.posts, [['POST', 'restore', { key: spaced }]]);
  await until('one row left', () => all(drawer(), hasClass('row')).length === 1);
  await board.press(buttonIn(drawer(), 'Remove')[0]);
  assert.deepEqual(board.posts[1][2], { key: hash });
  await until('no drawer', () => !drawer());
});

test('dismiss: the built app no longer keeps hidden cards in the browser', () => {
  const app = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.js'), 'utf8');
  for (const gone of ['p000-dismissed-', 'Put back', 'in this browser']) assert.ok(!app.includes(gone), gone);
});

// ── Founder View and Developer View of Weekly Kaizen ──

// The page as one view shows it: whole subtrees the built styles hide in that view are left out.
const HIDDEN_IN = { founder: 'dev-only', developer: 'plain-only' };
const seen = (node, view, match) => (hasClass(HIDDEN_IN[view])(node) ? []
  : [...(match(node) ? [node] : []), ...node.childNodes.flatMap((child) => seen(child, view, match))]);
// Tooltips count as shown text.
const textIn = (node, view) => seen(node, view, () => true).flatMap((n) => (n.nodeType === 3 ? [String(n.data)] : n.attrs.title ? [n.attrs.title] : [])).join('');
const JARGON = ['Wilson', 'CUSUM', '≥', 'Round-1', 'end-to-end median duration', 'claude-opus-5-6', 'gpt-6.3-astra', 'gpt-6-astra-mini', 'gpt-6.3-32k', 'custom-model-v1'];
const canvasOf = (root) => root.find((n) => n.attrs.id === 'canvas');
const canvasH2s = (root) => all(canvasOf(root), (n) => n.localName === 'h2').map((n) => n.text);
const noJargon = (shown) => assert.deepEqual(JARGON.filter((word) => shown.includes(word)), []);

test('Kaizen views: the built styles hide the other view, which the tests below rely on', () => {
  const css = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.css'), 'utf8');
  assert.match(css, /html\[data-dev="false"\] \.dev-only,\s*html\[data-dev="true"\] \.plain-only \{\s*display: none !important;\s*\}/);
});

test('Kaizen views: Founder View is plain English, and Developer View keeps every exact figure', async (t) => {
  const pairing = (model, runs, tier) => ({
    model, runs, pass: runs - 1, round1_pass: runs - 2, median_duration_ms: 61000, pass_lb_pct: 57, round1_lb_pct: 44, confidence: { tier },
  });
  const MODELS = ['claude-opus-5-6 → gpt-6-astra-mini', 'claude-opus-5-6 → gpt-6.3-astra', 'custom-model-v1 → gpt-6.3-32k'];
  const cusum = {
    seat: 'reviewer', model: 'gpt-6.3-32k', runs: 24, baseline_pct: 63, recent_pct: 75, alarm_index: 23,
    message: 'reviewer (gpt-6.3-32k): CUSUM change-point drift in Round-1 pass rate (63% baseline → 75% recent, S=2.1 ≥ 2) — sustained drop first flagged at run 24 of 24',
  };
  const DRIFT = [
    'builder (claude-opus-5-6): whole-run Round-1 pass rate dropped 80% → 40% (5 older vs 5 recent runs)',
    'reviewer (gpt-6-astra-mini): end-to-end median duration jumped 5m0s → 12m30s',
  ];
  const { root } = await settledApp(t, 'health', ({ kaizen }) => ({
    kaizen: {
      ...kaizen,
      pairings: [pairing(MODELS[0], 12, 'supported'), pairing(MODELS[1], 4, 'early'), pairing(MODELS[2], 3, 'early')],
      cusum_alerts: [cusum],
      drift_alerts: DRIFT,
      prune_check: { ...RULES, unverified_custom_files: [{ file: 'AGENTS.md', custom_blocks: 1 }], warnings: ['AGENTS.md: unbalanced markers', 'CLAUDE.md: unbalanced markers'] },
      milestone_audit: { commits: 16, threshold: 15, due: true },
    },
  }));
  assert.deepEqual(canvasH2s(root), ['Health']);
  assert.ok(root.find((n) => n.localName === 'h3' && n.text === 'Weekly Kaizen'));
  assert.ok(all(root.find((n) => n.attrs['data-kaizen-window']), hasClass('metric')).length >= 1);

  const founder = textIn(root, 'founder');
  noJargon(founder);
  for (const shown of [
    'Claude Opus 5.6 → GPT-6 Astra Mini', 'Custom model → GPT-6.3 32k', 'small samples are discounted', 'Watches for a steady slide', plainCusumSummary(cusum),
    'First-try approvals dropped from 80% to 40% compared with earlier runs.', 'Typical run time jumped from 5m0s to 12m30s.',
    'could not be read cleanly', 'Needs a check', 'Enough changes have piled up', 'Audit due',
  ]) assert.ok(founder.includes(shown), shown);

  const developer = textIn(root, 'developer');
  for (const shown of [
    'Wilson 95% lower bounds', 'CUSUM watches for a slow slide', ...MODELS, cusum.message, ...DRIFT,
    'Core rules use 150 of 200 lines, 1 custom file(s) missing renewal info, 2 warning(s).', '16 of 15 commits toward the next whole-project audit.',
  ]) assert.ok(developer.includes(shown), shown);
  for (const hidden of ['small samples are discounted', 'Watches for a steady slide', 'Enough changes have piled up']) assert.ok(!developer.includes(hidden), hidden);

  const rows = all(root, (n) => n.attrs['data-krow'] === 'model');
  const badges = (view) => rows.map((row) => seen(row.find(hasClass('kstats')), view, hasClass('badge')).map((n) => n.text));
  assert.deepEqual(badges('founder'), [['Supported (10+)'], ['Early Sample (<10)'], ['Early Sample (<10)']]);
  assert.deepEqual(badges('developer')[0], ['Approved ≥ 57%', 'First try ≥ 44%', 'Supported (10+)']);
  assert.ok(seen(root, 'developer', hasClass('badge')).some((n) => n.text === 'CUSUM'));
});

test('Kaizen views: a period without drift says "No alerts", never that things are steady', async (t) => {
  const { root } = await settledApp(t, 'health', ({ kaizen }) => ({ kaizen: { ...kaizen, cusum_alerts: [], drift_alerts: [] } }));
  const badges = (view) => seen(root, view, hasClass('badge')).map((n) => n.text);
  assert.ok(textIn(root, 'founder').includes('No drift alerts in this period.'));
  assert.ok(!textIn(root, 'founder').includes('Steady'));
  noJargon(textIn(root, 'founder'));
  assert.ok(badges('founder').includes('No alerts'));
  assert.ok(badges('developer').includes('CUSUM · Advisory') && !badges('developer').includes('No alerts'));
});

test('tour: every step is plain English, and the last two introduce Setup and Health', async (t) => {
  const { root } = await settledApp(t, 'board');
  const tour = () => root.find((n) => n.localName === 'dialog' && hasClass('tour')(n));
  root.click('tourbtn');
  await pause(RENDER_MS);
  const steps = [tour().text];
  for (let step = 1; step < 5; step++) {
    tour().find((n) => n.localName === 'button' && n.text === 'Next').fire('click');
    await pause(RENDER_MS);
    steps.push(tour().text);
  }
  for (const text of steps) noJargon(text);
  assert.ok(steps[0].includes('Future holds your cycle plan and North Star'));
  assert.ok(steps[3].includes('Setup & Model Picker') && !steps[3].includes('GHOSTS'));
  for (const said of ['Step 5 of 5', 'Project Health', 'Weekly Kaizen', '000 / GHOSTS', 'machine readiness', 'never blocks a run']) assert.ok(steps[4].includes(said), said);
});

// ── The 5 project views (S2.2-C1) ──

const FIVE = ['board', 'engine', 'health', 'workbooks', 'setup'];

for (const [saved, opens, heading] of [['cycles', 'board', 'Mission Board'], ['queue', 'board', 'Mission Board'], ['kaizen', 'health', 'Health'], ['guide', 'board', 'Mission Board']]) {
  test(`five views: a saved "${saved}" tab opens ${opens}, and the canvas names the view on screen`, async (t) => {
    const app = await hubApp(t, { 'proj-a': {} }, { tab: saved });
    const { root } = app;
    const active = () => canvasOf(root).attrs['data-active-tab'];
    assert.equal(active(), 'hub');
    await app.press(app.card('proj-a'), 'Open');
    assert.deepEqual([active(), canvasH2s(root)], [opens, [heading]]);
    for (const view of ['founder', 'developer']) assert.deepEqual(seen(root, view, isTab).map((n) => n.attrs['data-tab']), FIVE, view);

    const pressed = () => app.byId('guidebtn').attrs['aria-pressed'];
    assert.equal(pressed(), 'false');
    root.click('guidebtn');
    await pause(RENDER_MS);
    assert.deepEqual([active(), pressed(), canvasH2s(root)], ['guide', 'true', ['Mission Studio Guide']]);
    openTab(root, 'health');
    await pause(RENDER_MS);
    assert.deepEqual([active(), pressed()], ['health', 'false']);
  });
}

test('folded cycles: Future starts calm, and the editor opens in place, keeps typing while closed, and saves', async (t) => {
  const { app, root, press } = await boardApp(t, {});
  const byId = (id) => root.find((n) => n.attrs.id === id);
  const toggle = () => byId('cycles-toggle');
  assert.ok(sectionOf(root, 'future').find((n) => n === toggle()));
  assert.deepEqual([toggle().attrs['aria-expanded'], toggle().attrs['aria-controls'], byId('cycles-panel')], ['false', 'cycles-panel', null]);
  await press(toggle());
  assert.equal(toggle().attrs['aria-expanded'], 'true');
  assert.ok(byId('cycles-panel').find((n) => n === byId('cy-northstar')) && byId('cy-save'));
  assert.deepEqual(canvasH2s(root), ['Mission Board']);
  assert.ok(byId('cycles-panel').find((n) => n.localName === 'h4' && n.text === 'Cycles & Weeks'));

  byId('cy-northstar').fire('input', 'Ship the five views');
  await pause(RENDER_MS);
  await press(toggle());
  assert.equal(byId('cycles-panel'), null);
  await press(toggle());
  assert.equal(byId('cy-save').text, 'Save', 'the unsaved edit is still there');
  const sent = [];
  app.onCycles = ({ expectedVersion, ...cycles }) => {
    sent.push(cycles);
    return { ok: true, cycles, cyclesVersion: 'v-next' };
  };
  await press(byId('cy-save'));
  assert.ok(sent.length === 1 && sent[0].cycles.some((cycle) => cycle.northStar === 'Ship the five views'));
  assert.equal(byId('cy-save').text, 'Saved');
});

test('Copy Fix Prompt: Founder View has it on failed and old cards, without the technical details', async (t) => {
  const { root } = await boardApp(t, { runs: [failure('feat/new', 1), failure('feat/old', 20)] });
  const isCopy = (n) => n.attrs['data-action'] === 'copy-fix-prompt';
  for (const branch of ['feat/new', 'feat/old']) {
    const card = cardIn(root, `Task ${branch}`);
    const [button] = seen(card, 'founder', isCopy);
    assert.ok(button && !hasClass('dev-only')(button), branch);
    assert.equal(seen(card, 'founder', (n) => n.attrs.role === 'status').length, 1, 'the "Copied" note is shown too');
    assert.ok(!textIn(card, 'founder').includes('NEEDS_HUMAN') && textIn(card, 'developer').includes('NEEDS_HUMAN'));
  }
  assert.equal(seen(root, 'founder', isCopy).length, 2);
  assert.equal(all(root, hasClass('launcher-panel')).length, 0);
});

test('Health: Kaizen, Upkeep, Ghosts, and Readiness in plain English, with every exact detail in Developer View', async (t) => {
  const spec = {
    id: 'ghost-raw-id-7', title: 'Totals were counted twice', file: 'lib/totals.mjs', symbol: 'sumTotals', test_file: 'tests/totals.test.mjs',
    test_pattern: '^totals: once$', runner: null, captured_at: daysAgo(2), captured_commit: null, status: 'captured', last_verdict: null, disclaimer: GHOST_REPLAY_DISCLAIMER,
  };
  const check = (id, over = {}) => ({ id, status: 'PASS', required: true, detail: `raw detail of ${id}`, fix: null, ...over });
  const checks = [
    check('node', { status: 'FAIL', detail: 'v18.0.0 (need >= 22)', fix: 'Run: nvm install 22' }), check('git'), check('gh'), check('claude'),
    check('claude_auth', { status: 'WARN', required: false, detail: 'claude auth expires soon', fix: 'Run: claude auth login' }),
    check('codex'), check('srt'), check('project'), check('brand_new_check'),
  ];
  const app = await settledApp(t, 'health', ({ kaizen, doctor }) => ({
    kaizen: {
      ...kaizen,
      pairings: [{ model: 'claude-opus-5-6 → gpt-6.3-astra', runs: 12, pass: 11, round1_pass: 10, median_duration_ms: 61000, pass_lb_pct: 57, round1_lb_pct: 44, confidence: { tier: 'supported' } }],
    },
    ghosts: { status: 'ok', count: 1, specs: [spec], error: null },
    doctor: { ...doctor, ok: false, checks },
  }));
  const { root } = app;
  const canvas = canvasOf(root);
  const part = (name) => canvas.find((n) => n.attrs['data-health-section'] === name);
  assert.equal(all(canvas, (n) => n.attrs['data-krow'] === 'model').length, 1);
  assert.equal(all(part('upkeep'), hasClass('krow')).length, 2);
  assert.equal(all(canvas.find((n) => n.attrs['data-tour'] === 'ghosts'), hasClass('ghost-card')).length, 1);
  assert.deepEqual(all(part('doctor'), (n) => n.localName === 'strong').map((n) => n.text), [
    'Node.js', 'Git', 'GitHub', 'Claude Code', 'Claude login', 'Codex', 'Sandbox', 'Project hygiene', 'System check',
  ]);

  const founder = textIn(canvas, 'founder');
  const developer = textIn(canvas, 'developer');
  noJargon(founder);
  for (const shown of ['Claude login', spec.title, 'Needs attention', 'Needs fixing', 'Turn on Developer View for the exact fix.', 'Replays run on demand from the terminal']) {
    assert.ok(founder.includes(shown), shown);
  }
  const RAW = [
    'project000 ghost haunt', spec.id, spec.file, spec.symbol, spec.test_file, spec.test_pattern,
    ...checks.flatMap(({ id, detail, fix }) => [`${id}: ${detail}`, detail, ...(fix ? [fix] : [])]), 'claude_auth', 'brand_new_check',
  ];
  assert.deepEqual(RAW.filter((raw) => founder.includes(raw)), []);
  assert.deepEqual(RAW.filter((raw) => !developer.includes(raw)), []);

  app.state = { ...app.state, kaizen: { ...app.state.kaizen, window: '30d' } };
  app.calls.splice(0);
  buttonIn(canvas, 'Last 30 days')[0].fire('click');
  await pause(RENDER_MS);
  assert.ok(app.calls.some((call) => /^GET \/api\/projects\/[^/]+\/kaizen\?window=30d$/.test(call)), app.calls.join(', '));
  assert.ok(canvas.find((n) => n.attrs['data-kaizen-window'] === '30d'));

  openTab(root, 'setup');
  await pause(RENDER_MS);
  assert.deepEqual(canvasH2s(root), ['Setup & Updates']);
  assert.equal(canvas.find((n) => n.attrs['data-tour'] === 'ghosts' || n.attrs['data-health-section'] !== undefined), null);
  assert.ok(!all(canvas, (n) => n.localName === 'h3').some((n) => n.text.startsWith('Readiness')) && !canvas.text.includes('Claude login'));
  assert.ok(canvas.text.includes('under Health.'));
});

// ── Control Room and inspector (S2.2-D) ──

const launchersIn = (root) => ['control-room-btn', 'control-room', 'runbtn', 'stopbtn', 'joblog', 'planbtn', 'syncbtn', 'queue-launch'].filter((id) => byIdIn(root, id));

test('Founder View: no command can be started from any project view, and Developer View adds only the one trigger', async (t) => {
  const { root } = await settledApp(t, 'board');
  const COMMANDS = ['Preview', 'Upgrade', 'Sync', 'Check plan', 'Confirm upgrade'];
  const commands = () => all(root, (n) => n.localName === 'button' && (COMMANDS.includes(n.text) || n.text.startsWith('Run Gear') || hasClass('gear')(n))).map((n) => n.text);
  for (const [view, launchers] of [['founder', []], ['developer', ['control-room-btn']]]) {
    if (view === 'developer') root.click('devbtn');
    for (const tab of FIVE) {
      openTab(root, tab);
      await pause(RENDER_MS);
      assert.deepEqual([launchersIn(root), all(root, hasClass('launcher-panel')).length, commands()], [launchers, 0, []], `${view} ${tab}`);
    }
  }
});

test('Setup: the version row only reports, and points to the Control Room', async (t) => {
  const release = { version: '9.9.9', date: '2026-12-01', title: 'Calmer runs', scope: 'os', highlights: ['Quieter logs'] };
  const osUpdate = { cliVersion: '9.9.9', repoVersion: '9.8.0', updateAvailable: true, ahead: false, pendingReleases: [release], hasTemplateUpdates: false, summary: null };
  const app = await settledApp(t, 'setup', ({ project }) => ({ project: { ...project, osUpdate } }));
  const row = () => all(canvasOf(app.root), hasClass('krow')).find((n) => n.text.startsWith('Project 000 rules'));
  for (const said of ['Update ready', 'on v9.8.0. Installed: v9.9.9.', 'What is new', 'Calmer runs', 'Quieter logs', 'Developer View → Control Room']) assert.ok(row().text.includes(said), said);
  assert.equal(all(row(), (n) => n.localName === 'button').length, 0);
  for (const [repoVersion, label] of [['9.9.9', 'Up to date'], [null, 'Version not recorded']]) {
    app.state = { ...app.state, project: { ...app.state.project, osUpdate: { ...osUpdate, repoVersion, updateAvailable: false, pendingReleases: [] } } };
    app.streams.at(-1).sendChanged();
    await until(label, () => row().text.includes(label));
    assert.ok(!row().text.includes('What is new'));
  }
  await pause(RENDER_MS);
});

test('Control Room: all five actions in one drawer, and the queue is only a preview', async (t) => {
  const item = (n, over) => ({ file: `0${n}-brief.md`, title: `Brief ${n}`, branch: `feat/q${n}`, eligible: true, previewed: true, ...over });
  const app = await settledApp(t, 'board', ({ queue }) => ({
    queue: { ...queue, pending: [item(1), item(2, { eligible: false }), item(3)], maxItems: 2, doneCount: 4, failedCount: 1, warnings: ['a queue warning'], lastDigest: 'digest text' },
  }));
  const { root } = app;
  await openControlRoom(app);
  const drawer = drawerOf(root);
  assert.equal(drawer.localName, 'dialog');
  assert.deepEqual(all(drawer, (n) => n.attrs['data-control-section'] !== undefined).map((n) => n.attrs['data-control-section']), ['run', 'plan', 'queue', 'sync', 'upgrade']);
  assert.deepEqual(launchersIn(drawer), ['control-room', 'runbtn', 'joblog', 'planbtn', 'syncbtn']);
  assert.equal(all(controlSection(root, 'run'), hasClass('gear')).length, 3);
  assert.equal(all(root, (n) => n.attrs['aria-controls'] === 'control-room').length, 1, 'one trigger');
  assert.equal(byIdIn(root, 'control-room-btn').attrs['aria-expanded'], 'true');

  const queue = controlSection(root, 'queue');
  assert.equal(all(queue, (n) => n.localName === 'button').length, 0);
  assert.deepEqual(all(queue, hasClass('kstats')).map((n) => n.text), ['Next batch', 'Will be refused', 'Later batch']);
  for (const said of ['3 waiting', '4 done', '1 parked', 'a queue warning', 'Last queue run', 'digest text']) assert.ok(queue.text.includes(said), said);
});

test('Control Room: another Gear 1 branch changes the one approval everywhere', async (t) => {
  const app = await settledApp(t, 'board');
  await openControlRoom(app);
  const type = async (value) => {
    gearOneBranch(app.root).fire('input', value);
    await pause(RENDER_MS);
  };
  const verdicts = () => ['run', 'plan'].map((id) => controlSection(app.root, id).find((n) => hasClass('badge')(n) && n.text.includes('pproved')).text);
  assert.deepEqual(verdicts(), ['Plan approved', 'Approved']);
  await type('feat/other');
  assert.deepEqual(verdicts(), [OTHER_BRANCH, OTHER_BRANCH]);
  await type(' feat/a ');
  assert.deepEqual(verdicts(), ['Plan approved', 'Approved']);
});

test('Control Room: closes by button, backdrop, Escape, Founder View, the Guide, and Mission Hub, and stays closed', async (t) => {
  const app = await settledApp(t, 'board');
  const { root } = app;
  for (const [way, close, comeBack] of [
    ['button', () => root.click('control-room-close')],
    ['native close', () => {
      const dialog = drawerOf(root);
      Object.assign(dialog, { open: true, close: () => dialog.fire('close') });
      root.click('control-room-close');
    }],
    ['backdrop', () => drawerOf(root).fire('click')],
    ['Escape', () => drawerOf(root).fire('close')], // The browser turns Escape into a close event.
    ['Founder View', () => root.click('devbtn'), () => root.click('devbtn')],
    ['Guide', () => root.click('guidebtn'), () => openTab(root, 'board')],
    ['Mission Hub', () => root.click('hubbtn'), () => railLabel(root, '').fire('click')],
  ]) {
    await openControlRoom(app);
    assert.ok(drawerOf(root), way);
    close();
    await pause(RENDER_MS);
    assert.deepEqual([drawerOf(root), byIdIn(root, 'control-room-btn') !== null], [null, comeBack === undefined], way);
    comeBack?.();
    await pause(RENDER_MS);
    assert.deepEqual([drawerOf(root), byIdIn(root, 'control-room-btn') !== null], [null, true], `after ${way}`);
  }
});

test('Control Room: a project switch resets a typed branch and an open confirmation', async (t) => {
  const app = await twoProjectApp(t);
  const branch = () => gearOneBranch(app.root).attrs.value;
  const asking = () => app.root.find((n) => n.attrs['aria-label'] === 'Confirm upgrade') !== null;
  gearOneBranch(app.root).fire('input', 'feat/typed');
  buttonIn(controlSection(app.root, 'upgrade'), 'Upgrade')[0].fire('click');
  await pause(RENDER_MS);
  assert.deepEqual([branch(), asking()], ['feat/typed', true]);
  app.open('proj-b');
  await until('the stream of proj-b', () => app.stream().url === '/api/projects/proj-b/live');
  await pause(RENDER_MS);
  assert.deepEqual([branch(), asking()], ['feat/a', false]);
});

// ── Merge & Sync on the Board (S2.2-E3c) ──

const ciCheck = (name, conclusion = 'SUCCESS') => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion });
const greenPr = (over = {}) => ghPr(7, {
  headRefOid: SHA, headRefName: 'feat/go', baseRefName: 'main', isCrossRepository: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  reviewDecision: '', statusCheckRollup: [ciCheck('unit tests')], updatedAt: daysAgo(0.5), ...over,
});
const goRun = { branch: 'feat/go', timestamp: daysAgo(1), verdict: 'PASS', title: 'Task feat/go', commit_sha: SHA, pr_url: ghPr(7).url };
const MERGE_GIT = { stashedBranches: [], baseBranch: 'main' };
const openPrs = (pr) => ({ ...GH_OK, openPrs: [pr] });
// The pre-check reply, with the verdict of the real server code.
const precheckOf = ({ pr = greenPr(), baseBranch = 'main', ...over } = {}) => ({
  ok: true, originSlug: 'example/repo', pr,
  mergeReadiness: evaluateMergeReadiness(pr, { git: { ...MERGE_GIT, baseBranch }, run: goRun, reviewMatchesPr: true }),
  runsStatus: 'ok', runsMalformed: 0, gitClean: true, baseBranch, dirtyCount: 0, externalRunActive: false, checkedAt: new Date().toISOString(), ...over,
});
const replyWith = (status, body) => new Response(JSON.stringify(body), { status });
const isMergeButton = (n) => n.attrs['data-action'] === 'merge-sync';
const isOff = (node) => node.attrs.disabled !== undefined;

// The Board with one verified green card. `precheck` and `merge` may be replaced between clicks.
async function mergeApp(t, { precheck = precheckOf(), merge = MERGED, ...opts } = {}) {
  const board = await boardApp(t, { runs: [goRun], git: MERGE_GIT, github: openPrs(greenPr()), ...opts });
  const sent = [];
  Object.assign(board, { precheck, merge, sent });
  const answerWith = (value) => (typeof value === 'function' ? value() : value);
  board.app.onPrecheck = () => answerWith(board.precheck);
  board.app.onMerge = (body) => {
    sent.push(body);
    return answerWith(board.merge);
  };
  const modal = () => byIdIn(board.root, 'merge-modal');
  const button = (label) => buttonIn(modal(), label)[0];
  const open = () => board.press(board.root.find(isMergeButton));
  return Object.assign(board, {
    modal, button, open,
    confirm: async () => {
      await open();
      await board.press(button('Confirm Merge & Sync'));
    },
    receipt: () => modal().find((n) => n.attrs['data-merge-receipt'] !== undefined),
    prechecks: () => board.app.calls.filter((call) => /^GET .*\/pr\/7$/.test(call)).length,
  });
}

// What lib/ui-check.mjs forbids in Founder View.
function founderClean(root, when) {
  const ids = ['control-room-btn', 'control-room', 'runbtn', 'planbtn', 'syncbtn', 'queue-launch'];
  const banned = (n) => n.nodeType === 1 && (hasClass('launcher-panel')(n) || hasClass('dev-only')(n) || ids.includes(n.attrs.id) || n.attrs['data-tab'] === 'queue'
    || (n.localName === 'button' && /^(Preview|Upgrade|Confirm upgrade|Check plan|Sync)$/i.test(n.text.trim())));
  assert.deepEqual(seen(root, 'founder', banned).map((n) => n.attrs.id ?? n.text), [], when);
}

test('merge: Founder View offers it on a verified green card only', async (t) => {
  const board = await mergeApp(t);
  const { root } = board;
  const link = () => all(root, (n) => n.localName === 'a' && n.text === 'Open PR #7')[0];
  assert.equal(byIdIn(root, 'control-room-btn'), null, 'this is Founder View');
  const offered = seen(root, 'founder', isMergeButton);
  assert.deepEqual(offered.map((n) => [n.text, n.attrs.class, isOff(n)]), [['Merge & Sync', 'btn primary', false]]);
  assert.equal(link().attrs.class, 'btn', 'one primary action');
  founderClean(root, 'card');

  for (const [why, pr, label] of [
    ['failing CI', { statusCheckRollup: [ciCheck('unit tests', 'FAILURE')] }, 'Ready for Decision'],
    ['pending CI', { statusCheckRollup: [ciCheck('unit tests', null)] }, 'Ready for Decision'],
    ['a draft', { isDraft: true }, 'Draft'],
    ['newer code', { headRefOid: 'f'.repeat(40) }, 'Open'],
  ]) {
    board.github = openPrs(greenPr(pr));
    await board.refresh();
    assert.ok(cardIn(root, 'Task feat/go').text.includes(`PR #7 ${label}`), why);
    assert.equal(root.find(isMergeButton), null, why);
    assert.equal(link().attrs.class, 'btn primary', why);
  }

  const bare = (board_) => ({ ...goRun, board: { mode: 'active', closedReason: null, verifiedMerge: false, pr: greenPr(), ...board_ } });
  for (const [why, over] of [
    ['no server verdict', { activeRuns: [bare({ status: 'ready' })] }],
    ['changes since the review', { activeRuns: [bare({ status: 'changes_since_review', mergeReadiness: readiness('ready') })] }],
    ['an unproven merge', { activeRuns: [], historyRuns: [bare({ mode: 'closed', status: 'merged_unverified', closedReason: 'merged', mergeReadiness: readiness('ready') })] }],
  ]) {
    board.over = over;
    await board.refresh();
    assert.ok(cardIn(root, 'Task feat/go'), why);
    assert.equal(root.find(isMergeButton), null, why);
  }
});

test('merge: the button waits while a run is active', async (t) => {
  const board = await mergeApp(t);
  board.app.streams.at(-1).send(livePulse());
  await until('the button to lock', () => isOff(board.root.find(isMergeButton)));
});

test('merge: a live check comes first, then one click sends exactly what was shown', async (t) => {
  let answerCheck;
  let answerMerge;
  const pr = greenPr({ title: 'Live title', statusCheckRollup: [...Array.from({ length: 8 }, (_, i) => ciCheck(`job ${i}`)), ciCheck('last one')] });
  const board = await mergeApp(t, {
    precheck: () => new Promise((resolve) => { answerCheck = () => resolve(precheckOf({ pr })); }),
    merge: () => new Promise((resolve) => { answerMerge = () => resolve(MERGED); }),
  });
  await board.open();
  assert.ok(board.modal().text.includes('Checking live GitHub CI and local Git status…'));
  assert.ok(isOff(board.button('Confirm Merge & Sync')));
  assert.equal(board.prechecks(), 1);
  answerCheck();
  await pause(RENDER_MS);
  for (const said of ['Pull Request #7', 'Live title', 'example/repo', SHA, '9 passed · 0 failed · 0 pending', 'job 0', 'Showing 8 of 9', 'Clean', 'None active', 'Readable']) {
    assert.ok(board.modal().text.includes(said), said);
  }
  assert.ok(!/Changed since|Differs from/.test(board.modal().text));
  const select = byIdIn(board.root, 'merge-method');
  assert.equal(select.attrs.value, 'merge');
  assert.deepEqual(all(select, (n) => n.localName === 'option').map((n) => n.text), ['Create a merge commit', 'Squash and merge', 'Rebase and merge']);
  assert.deepEqual(board.sent, [], 'nothing is merged without the click');
  founderClean(board.root, 'dialog');

  const confirm = board.button('Confirm Merge & Sync');
  confirm.fire('click');
  confirm.fire('click');
  await pause(RENDER_MS);
  assert.deepEqual(board.sent, [{ number: 7, expectedHeadSha: SHA, method: 'merge', confirm: true }], 'a double click sends one merge');
  assert.ok(board.modal().text.includes('Merging on GitHub and syncing local base branch…'));
  assert.ok(all(board.modal(), (n) => n.localName === 'button' || n.localName === 'select').every(isOff), 'everything is locked');

  // No way out while the merge is under way: not Escape, not the backdrop, not even a close the browser forces.
  let prevented = false;
  let reopened = 0;
  const dialog = board.modal();
  dialog.showModal = () => { reopened++; };
  dialog.listeners.cancel.call(dialog, { type: 'cancel', target: dialog, preventDefault() { prevented = true; } });
  dialog.fire('click');
  dialog.fire('close');
  await pause(RENDER_MS);
  assert.deepEqual([board.modal() === dialog, prevented, reopened], [true, true, 1]);

  answerMerge();
  await pause(RENDER_MS);
  assert.ok(board.receipt().text.includes('Merged PR #7 on GitHub and synced your local base branch.'));
  assert.ok(board.receipt().text.includes(SHA));
});

test('merge: neutral and skipped checks each keep their own name, and neither locks the merge', async (t) => {
  const board = await mergeApp(t);
  const lint = ['lint', 'NEUTRAL', 'Neutral'];
  const deploy = ['deploy', 'SKIPPED', 'Skipped'];
  for (const extra of [[lint], [deploy], [lint, deploy]]) {
    const why = extra.map(([, conclusion]) => conclusion).join(' + ');
    board.precheck = precheckOf({ pr: greenPr({ statusCheckRollup: [ciCheck('unit tests'), ...extra.map(([name, conclusion]) => ciCheck(name, conclusion))] }) });
    await board.open();
    const list = board.modal().find(hasClass('merge-checks'));
    assert.ok(list.text.includes(`1 passed · 0 failed · 0 pending · ${extra.length} neutral or skipped`), why);
    assert.deepEqual(
      all(list, (n) => n.localName === 'li').map((li) => all(li, (n) => n.localName === 'span').map((n) => n.text)),
      [['unit tests', 'Passed'], ...extra.map(([name, , label]) => [name, label])], why,
    );
    assert.ok(!isOff(board.button('Confirm Merge & Sync')), why);
    await board.press(board.button('Cancel'));
  }
});

test('merge: another strategy is sent only when chosen', async (t) => {
  const board = await mergeApp(t);
  await board.open();
  byIdIn(board.root, 'merge-method').fire('change', 'squash');
  await pause(RENDER_MS);
  await board.press(board.button('Confirm Merge & Sync'));
  assert.equal(board.sent[0].method, 'squash');
});

test('merge: the receipt stays when the card moves to Past, until Done', async (t) => {
  const board = await mergeApp(t);
  const { root, app } = board;
  board.merge = () => {
    board.github = { ...GH_OK, closedPrs: [greenPr({ state: 'MERGED', mergedAt: new Date().toISOString() })] };
    return MERGED;
  };
  const refreshes = () => app.calls.filter((call) => call.endsWith('/state?refresh=1')).length;
  const before = refreshes();
  await board.confirm();
  await until('the card in Past', () => cardIn(sectionOf(root, 'past'), 'Task feat/go'));
  assert.equal(cardIn(sectionOf(root, 'present'), 'Task feat/go'), null);
  assert.equal(refreshes(), before + 1, 'the Board was refreshed once');
  app.streams.at(-1).sendChanged();
  await settleReload();
  assert.ok(board.receipt().text.includes('Merged PR #7 on GitHub and synced your local base branch.'));
  assert.deepEqual([board.button('Confirm Merge & Sync'), board.button('Re-check GitHub')], [undefined, undefined]);
  founderClean(root, 'receipt');
  await board.press(board.button('Done'));
  assert.equal(board.modal(), null);
});

test('merge: a pre-check that finds a problem says which one and keeps the merge locked', async (t) => {
  const board = await mergeApp(t);
  for (const [why, precheck, said, never] of [
    ['unsaved files', { gitClean: false, dirtyCount: 2 }, ['2 unsaved file(s)', 'Your local working tree has unsaved changes — commit or stash before merging.']],
    ['unreadable Git', { gitClean: false, dirtyCount: 0 }, ['Status could not be read', 'Local Git status could not be verified — check your repository before merging.'], '0 unsaved'],
    ['another target', { pr: greenPr({ baseRefName: 'release' }) }, ['Differs from the pull request target', 'This pull request does not target the confirmed base branch of this project.']],
    ['an outside run', { externalRunActive: true }, ['Active run detected', 'An external project000 run is active — wait for it to finish before merging.']],
    ['no base branch', { baseBranch: null }, ['Not found', 'No local main or master base branch was found.']],
    ['damaged history', { runsMalformed: 1 }, ['Unreadable or damaged', 'Local Studio run history could not be read cleanly.']],
    ['new commits', { pr: greenPr({ headRefOid: 'f'.repeat(40) }) }, ['f'.repeat(40), 'Changed since you opened this card', 'The code changed after it was reviewed.']],
    ['failing CI', { pr: greenPr({ statusCheckRollup: [ciCheck('good one'), ciCheck('bad one', 'FAILURE')] }) }, ['1 passed · 1 failed · 0 pending', 'At least one GitHub CI check failed.']],
    ['no full commit', { pr: greenPr({ headRefOid: 'abc1234' }), mergeReadiness: precheckOf().mergeReadiness }, ['GitHub did not report a full 40-character head commit SHA.']],
  ]) {
    board.precheck = precheckOf(precheck);
    await board.open();
    for (const text of said) assert.ok(board.modal().text.includes(text), `${why}: ${text}`);
    if (never) assert.ok(!board.modal().text.includes(never), why);
    if (why === 'failing CI') assert.ok(board.modal().text.indexOf('bad one') < board.modal().text.indexOf('good one'), 'failures first');
    assert.ok(isOff(board.button('Confirm Merge & Sync')), why);
    board.button('Confirm Merge & Sync').fire('click');
    await board.press(board.button('Cancel'));
    assert.equal(board.modal(), null, why);
  }
  assert.deepEqual(board.sent, []);
});

test('merge: a failed pre-check is an alert, and a re-check starts over', async (t) => {
  const board = await mergeApp(t, { precheck: () => replyWith(502, { ok: false, error: 'GitHub did not answer.' }) });
  await board.open();
  assert.equal(board.modal().find((n) => n.attrs.role === 'alert').text, 'GitHub did not answer.');
  assert.ok(isOff(board.button('Confirm Merge & Sync')));
  assert.ok(board.button('Close'));
  board.precheck = precheckOf();
  await board.press(board.button('Re-check GitHub'));
  assert.equal(board.prechecks(), 2);
  assert.equal(board.modal().find((n) => n.attrs.role === 'alert'), null);
  assert.ok(!isOff(board.button('Confirm Merge & Sync')));
});

const partial = (syncReason, syncExitCode) => ({ ...MERGED, ok: false, synced: false, syncReason, syncExitCode });
const SKIPPED_SYNC = 'Merged on GitHub, but the repository origin changed — local sync was skipped for safety.';
const UNPROVEN_SYNC = 'Merged on GitHub, but GitHub did not return the merge commit ID needed to verify local sync — run project000 sync to confirm.';
const NOT_SYNCED = 'Merged PR #7 on GitHub — local sync not confirmed.';
for (const [name, reply, tone, said] of [
  ['merged, sync skipped for safety', () => partial(SKIPPED_SYNC, null), 'warn', [NOT_SYNCED, SKIPPED_SYNC]],
  ['merged, sync unproven', () => ({ ...partial(UNPROVEN_SYNC, 0), mergeCommitOid: null }), 'warn', [NOT_SYNCED, UNPROVEN_SYNC]],
  ['merged, no sync reason', () => partial(null, null), 'warn', [NOT_SYNCED, 'Check your local repository status before syncing.']],
  ['pending', () => replyWith(202, notMerged('pending', false, 'merge_pending')), 'info', ['PR #7 is still open (for example, waiting in a merge queue). Local sync did not run.']],
  ['a timeout', () => replyWith(504, notMerged('uncertain', null, 'merge_timeout_uncertain')), 'warn', ['Why: merge_timeout_uncertain']],
  ['uncertain without words', () => replyWith(502, { mergeState: 'uncertain', merged: null }), 'warn', ['The merge outcome could not be confirmed automatically.']],
  ['blocked', () => replyWith(409, notMerged('blocked', false, 'head_sha_changed')), 'warn', ['Why: head_sha_changed']],
  ['refused', () => replyWith(502, notMerged('failed', false, 'merge_failed')), 'err', ['Why: merge_failed']],
  ['a bad request', () => replyWith(400, { error: 'bad method' }), 'err', ['bad method']],
  ['a server crash', () => replyWith(500, { error: 'internal error' }), 'err', ['internal error', 'It is not known whether the pull request was merged.']],
  ['a lost connection', () => { throw new TypeError('Failed to fetch'); }, 'err', ['Studio could not be reached.', 'It is not known whether the pull request was merged.']],
]) {
  test(`merge: ${name} is told as it is`, async (t) => {
    const board = await mergeApp(t, { merge: reply });
    await board.confirm();
    const text = board.receipt().text;
    assert.equal(board.receipt().attrs['data-merge-receipt'], tone);
    for (const words of said) assert.ok(text.includes(words), words);
    assert.ok(!/sync failed/i.test(text));
    founderClean(board.root, name);
    assert.ok(isOff(byIdIn(board.root, 'merge-method')));
    if (name.startsWith('merged')) {
      if (name.includes('safety')) assert.ok(!text.includes('project000 sync'), 'no advice against the safety stop');
      assert.ok(!board.button('Re-check GitHub'));
      await board.press(board.button('Done'));
      assert.equal(board.modal(), null);
      return;
    }
    assert.ok(!text.includes('Merged PR'));
    assert.ok(board.button('Close'));
    await board.press(board.button('Re-check GitHub'));
    assert.deepEqual([board.receipt(), board.prechecks(), board.sent.length], [null, 2, 1], 'a re-check never merges by itself');
  });
}

test('merge: the built styles fade nothing and use only allowed colors', () => {
  const css = fs.readFileSync(path.join(ROOT, 'lib', 'studio-assets', 'app.css'), 'utf8');
  const rules = css.match(/[^{}]*\.merge-[^{}]*\{[^{}]*\}/g);
  assert.ok(rules.length > 10);
  for (const rule of rules) assert.doesNotMatch(rule, /opacity|oklch|hsl|lab\(/, rule);
});

const inspPart = (root, id) => root.find((n) => n.attrs['data-insp-section'] === id);

test('inspector: Coffee Brief and Scope Fence come from STATUS.md, fold when long, and admit when missing', async (t) => {
  const app = await settledApp(t, 'board', () => ({
    coffeeBrief: `**Project** ships ${'calm words '.repeat(30)}end.`,
    scopeFence: [{ label: 'In scope now', text: 'The `Control Room`' }, { label: null, text: 'No label here' }],
  }));
  const { root } = app;
  const brief = () => inspPart(root, 'coffee-brief');
  const clamped = () => brief().find(hasClass('insp-clamp')) !== null;
  const press = async (label) => {
    buttonIn(brief(), label)[0].fire('click');
    await pause(RENDER_MS);
  };
  const show = async (over) => {
    app.state = { ...app.state, ...over };
    root.click('refresh');
    await pause(RENDER_MS);
  };
  assert.ok(brief().text.includes('Project ships calm words'));
  assert.equal(clamped(), true);
  await press('Show more');
  assert.equal(clamped(), false);
  await press('Show less');
  assert.equal(clamped(), true);
  assert.deepEqual(all(inspPart(root, 'scope-fence'), (n) => n.localName === 'li').map((n) => n.text), ['In scope now The Control Room', 'No label here']);

  for (const [coffeeBrief, scopeFence] of [[null, null], ['', []], [null, undefined]]) {
    await show({ coffeeBrief, scopeFence });
    assert.ok(brief().text.includes('No Coffee Brief recorded in STATUS.md yet.'));
    assert.ok(inspPart(root, 'scope-fence').text.includes('No Scope Fence recorded in STATUS.md yet.'));
  }
  for (const [length, long] of [[220, false], [221, true]]) {
    await show({ coffeeBrief: 'x'.repeat(length) });
    assert.deepEqual([clamped(), buttonIn(brief(), 'Show more').length], [long, long ? 1 : 0], `${length} characters`);
  }
});

test('inspector: the facts follow the view, start nothing, and give way on the Guide and Mission Hub', async (t) => {
  const check = (id, status) => ({ id, status, required: true, detail: '', fix: null });
  const app = await settledApp(t, 'board', ({ project, boardSummary, playback, ghosts, doctor }) => ({
    activeTask: 'Ship the **drawer**', coffeeBrief: 'Short.', project: { ...project, hasWorkbook: true }, boardSummary: { ...boardSummary, needsEyeCount: 2, openPrCount: 3 },
    playback: { ...playback, counts: { ...playback.counts, totalRuns: 7 } }, ghosts: { ...ghosts, status: 'ok', count: 4 },
    doctor: { ...doctor, ok: false, checks: [check('node', 'PASS'), check('git', 'FAIL')] },
  }));
  const { root } = app;
  const facts = (id) => all(inspPart(root, id), (n) => n.localName === 'dd').map((n) => n.text);
  const { cliVersion, repoVersion } = app.state.project.osUpdate;
  const WANT = {
    board: ['Ship the drawer', '2', '3'],
    engine: ['Live view', 'No run in progress', '7'],
    health: ['Needs attention', '1 of 2', '4'],
    workbooks: ['Ready to download', 'WORKBOOK.md'],
    setup: [repoVersion ? `v${repoVersion}` : 'Not recorded', `v${cliVersion}`, 'Project Default'],
  };
  for (const tab of FIVE) {
    openTab(root, tab);
    await pause(RENDER_MS);
    assert.deepEqual(facts('context'), WANT[tab], tab);
    assert.deepEqual([facts('status').length, facts('status')[3]], [6, '2']);
    assert.deepEqual(all(byIdIn(root, 'insp'), (n) => n.localName === 'button').map((n) => n.attrs['aria-label']), ['Close inspector']);
  }
  assert.ok(!textIn(inspPart(root, 'status'), 'founder').includes('Branch') && textIn(inspPart(root, 'status'), 'developer').includes('Branch'));

  openTab(root, 'board');
  await pause(RENDER_MS);
  app.state = { ...app.state, github: { ...app.state.github, incompleteOpen: true } };
  root.click('refresh');
  await pause(RENDER_MS);
  assert.equal(facts('context')[2], '3 or more', 'a list that was cut off is not an exact count');
  app.state = { ...app.state, github: { ...app.state.github, status: 'unavailable', incompleteOpen: false } };
  root.click('refresh');
  await pause(RENDER_MS);
  assert.equal(facts('context')[2], 'GitHub not available', 'an unverified count is not shown');

  for (const [button, shown] of [['guidebtn', 'Unsaved files'], ['hubbtn', 'Projects listed']]) {
    root.click(button);
    await pause(RENDER_MS);
    assert.equal(inspPart(root, 'context'), null, button);
    assert.ok(byIdIn(root, 'insp').text.includes(shown), button);
  }
});

const engineFacts = (root) => all(inspPart(root, 'context'), (n) => n.localName === 'dd').map((n) => n.text).slice(0, 2);

test('inspector: a run that went quiet is never reported as no run', async (t) => {
  const { root, streams } = await settledApp(t, 'engine');
  // As the server's readLiveState reports it: inactive and stale.
  for (const [over, want] of [
    [{}, 'Run in progress'], [{ active: false, stale: true }, 'Last signal went quiet'], [{ active: false, phase: 'passed', verdict: 'PASS' }, 'No run in progress'],
  ]) {
    streams.at(-1).send(livePulse(over));
    await pause(RENDER_MS);
    assert.deepEqual(engineFacts(root), ['Live view', want]);
  }
});

test('inspector: a job Studio is running is in progress, whatever its last signal says', async (t) => {
  const app = await settledApp(t, 'board');
  const { root, streams } = app;
  app.job = { ...app.done, mode: 'mission', status: 'running', exitCode: null, finishedAt: null, planVerdict: null, planSaved: false };
  app.state = app.stateWith({ job: app.job });
  root.click('refresh');
  await pause(RENDER_MS);
  openTab(root, 'engine');
  await openControlRoom(app);
  const ended = { active: false, phase: 'passed', verdict: 'PASS' };
  const send = async (live) => {
    streams.at(-1).send(live);
    await pause(RENDER_MS);
  };
  // No signal yet, a brick's signal that ended while its mission goes on, and one that went quiet.
  for (const [name, live] of [['missing', null], ['inactive', livePulse(ended)], ['quiet', livePulse({ active: false, stale: true })]]) {
    await send(live);
    assert.equal(engineFacts(root)[1], 'Run in progress', name);
    const run = controlSection(root, 'run').text;
    assert.ok(run.includes('Running') && run.includes('Cancel run'), name);
  }
  streams.at(-1).onerror();
  await pause(RENDER_MS);
  assert.equal(engineFacts(root)[1], 'Run in progress', 'interrupted');

  await send(livePulse(ended));
  app.job = null;
  app.state = app.stateWith({ job: app.done });
  await until('the end of the job', () => engineFacts(root)[1] === 'No run in progress');
  assert.ok(!controlSection(root, 'run').text.includes('Cancel run'));
});

test('inspector: the engine facts say when a recorded run is on screen, playing, or paused', async (t) => {
  const { root, press, select, settle } = await replayApp(t, failedRun());
  const showing = () => engineFacts(root)[0];
  assert.equal(showing(), 'Recorded run');
  await press('Play');
  assert.equal(showing(), 'Recorded run · playing');
  await press('Pause');
  assert.equal(showing(), 'Recorded run · paused');
  await select(0);
  assert.equal(showing(), 'Live view');
  await select(1);
  assert.equal(showing(), 'Recorded run');
  for (const tab of ['board', 'engine']) {
    openTab(root, tab);
    await settle();
  }
  assert.equal(showing(), 'Live view', 'leaving the tab forgets the selected run');
});

// ── Mission Hub (S2.2-B1) ──

// A project with nothing going on, in the shape of GET /api/projects.
const QUIET = {
  needsEyeCount: 0, readyCount: 0, activeCount: 0, openPrCount: 0, staleNeedsEyeCount: 0, dirtyCount: 0, queuedCount: 0, statusOk: true, hasLogo: false,
  githubStatus: 'ok', githubRefreshing: false, runsStatus: 'ok', dismissedSettingsStatus: 'ok', liveActive: false, runningJobId: null, runningMode: null,
};
const HISTORY = 'History could not be read';

test('hub status: every branch, in order of priority', () => {
  // Each row still has everything the rows below it add, so the order itself is proven.
  const LADDER = [
    [{ githubStatus: 'unavailable' }, 'GitHub not verified', 'muted'],
    [{ githubStatus: 'ok' }, 'No items waiting', 'ok'],
    [{ queuedCount: 2 }, '2 queued', 'info'],
    [{ activeCount: 1 }, 'Active work', 'info'],
    [{ githubRefreshing: true }, 'Checking GitHub…', 'info'],
    [{ readyCount: 1 }, '1 ready for decision', 'ok'],
    [{ needsEyeCount: 1 }, '1 needs your eye', 'warn'],
    [{ needsEyeCount: 3 }, '3 need your eye', 'warn'],
    [{ statusOk: false }, 'Status not fully verified', 'muted'],
    [{ dismissedSettingsStatus: 'error' }, HISTORY, 'warn'],
    [{ liveActive: true }, 'Run in progress', 'info'],
  ];
  let project = { ...QUIET };
  for (const [over, label, tone] of LADDER) {
    project = { ...project, ...over };
    assert.deepEqual(hubProjectStatus(project), { label, tone });
  }
  const alone = (over) => hubProjectStatus({ ...QUIET, ...over }).label;
  assert.equal(alone({ runningJobId: 'j1' }), 'Run in progress');
  assert.equal(alone({ runsStatus: 'error' }), HISTORY);
  assert.equal(alone({ runsStatus: 'missing', dismissedSettingsStatus: 'missing' }), 'No items waiting', 'a new project has no history yet');
  for (const needsEyeCount of [null, undefined, NaN]) assert.equal(alone({ needsEyeCount }), 'Status not fully verified');
  assert.equal(alone({ githubStatus: 'loading' }), 'Checking GitHub…');
  for (const count of ['activeCount', 'openPrCount', 'staleNeedsEyeCount', 'dirtyCount']) assert.equal(alone({ [count]: 1 }), 'Active work', count);
  assert.equal(alone({ staleNeedsEyeCount: undefined }), 'No items waiting');
});

// The built app on Mission Hub. `projects` maps ids to what differs from a quiet project; by default the wrap covers all of
// them and reads "First wrap". `list` may replace the first list reply.
async function hubApp(t, projects, { tab = 'board', registryError, list, ...over } = {}) {
  const { body: real } = await fixtureGet('/api/projects');
  const { body: baseWraps } = await fixtureGet('/api/wraps');
  const listOf = (map) => ({
    ...real, pickerSupported: true, registryError, projects: Object.entries(map).map(([id, own]) => ({ ...real.projects[0], ...QUIET, id, name: id, path: `/tmp/${id}`, ...own })),
  });
  const wrap = (ids, line) => wrapFor(baseWraps, ids, line);
  const app = await openApp(t, tab, { list: list ?? listOf(projects), wraps: wrap(Object.keys(projects), 'First wrap'), ...over });
  app.state = app.stateWith({ job: null });
  const { root } = app;
  const byId = (id) => root.find((n) => n.attrs.id === id);
  const card = (id) => root.find((n) => n.attrs['data-hub-project'] === id);
  const press = async (node, label) => {
    node.find((n) => n.localName === 'button' && n.text === label).fire('click');
    await pause(RENDER_MS);
  };
  await until('the first list', () => app.calls.includes('GET /api/projects'));
  await pause(RENDER_MS);
  return Object.assign(app, {
    listOf, wrap, byId, card, press,
    cards: () => all(root, (n) => n.attrs['data-hub-project'] !== undefined).map((n) => n.attrs['data-hub-project']),
    badge: (id) => card(id).find(hasClass('badge')).text,
    title: () => byId('ptitle').text,
    count: (match) => all(root, match).length,
    take: () => app.calls.splice(0),
    polls: () => app.timeoutEntries.filter(({ ms }) => ms === 2500),
    ackable: () => byId('wrap-ack').attrs.disabled === undefined,
  });
}
// Answers requests by hand: `reply` is what the page asks, and `pending` holds one resolver per request.
function byHand() {
  const pending = [];
  return { pending, reply: () => new Promise((resolve) => { pending.push(resolve); }) };
}
const isWraps = (n) => n.attrs['data-tour'] === 'wraps';
const isAdd = (n) => n.attrs.id === 'addbtn';
const isTab = (n) => n.attrs['data-tab'] !== undefined;
const LIST = 'GET /api/projects';
const WRAPS = 'GET /api/wraps';

test('hub: a page load always lands on Mission Hub, whatever was saved', async (t) => {
  const app = await hubApp(t, { 'proj-a': {}, 'proj-b': { needsEyeCount: 2, liveActive: true } }, {
    tab: 'guide', saved: { 'p000-project': 'proj-b' }, registryError: 'bad file', wraps: null,
  });
  const { root } = app;
  assert.equal(app.title(), 'Mission Hub');
  assert.equal(root.find((n) => n.attrs.id === 'canvas').find((n) => n.localName === 'h2').text, 'Mission Hub');
  const logo = app.byId('plogo');
  assert.deepEqual([logo.nextSibling, logo.attrs['aria-hidden']], [app.byId('ptitle'), 'true']);
  assert.deepEqual(app.cards(), ['proj-a', 'proj-b']);
  assert.deepEqual([isWraps, isAdd, isTab].map(app.count), [1, 1, 0]);
  assert.equal(app.byId('hubbtn').attrs['aria-current'], 'page');
  assert.ok(root.text.includes('The latest wrap could not be loaded.'));
  assert.ok(root.text.includes('The saved project list could not be read, so this is the last known one.'));
  assert.deepEqual(all(app.byId('insp'), (n) => n.localName === 'dd').map((n) => n.text), ['2', '2', '1']);
  assert.deepEqual([app.requests.filter(isStateUrl), app.streams], [[], []], 'no project is opened');

  root.click('guidebtn');
  await pause(RENDER_MS);
  assert.equal(app.cards().length, 0);
  root.click('hubbtn');
  await pause(RENDER_MS);
  assert.deepEqual([app.title(), app.cards()], ['Mission Hub', ['proj-a', 'proj-b']]);
});

test('hub: the top bar and the rail each draw a frameless Mission Orbit, and no gradient id repeats', async (t) => {
  const { root, byId } = await hubApp(t, { 'proj-a': {} });
  const marks = all(root, hasClass('flagship'));
  assert.equal(marks.length, 2);
  assert.ok(byId('plogo').find(hasClass('flagship')) === marks[0] && root.find(hasClass('brand')).find(hasClass('flagship')) === marks[1]);
  assert.deepEqual(marks.map((m) => [m.localName, m.attrs.width, m.attrs.viewBox]), [['svg', '24', '0 0 100 100'], ['svg', '32', '0 0 100 100']]);
  assert.equal(all(root, hasClass('flagship-tile')).length + all(root, hasClass('flagship-ring')).length, 0);

  const idsOf = (node) => all(node, (n) => n.attrs.id !== undefined).map((n) => n.attrs.id);
  const pageIds = idsOf(root);
  for (const mark of marks) {
    const ids = idsOf(mark);
    assert.equal(ids.length, 7);
    for (const id of ids) assert.equal(pageIds.filter((other) => other === id).length, 1, id);
    const painted = all(mark, (n) => (n.attrs.fill ?? '').startsWith('url(#')).map((n) => n.attrs.fill.slice(5, -1));
    assert.deepEqual(painted.sort(), ids.sort(), 'each mark paints with exactly its own gradients');
  }
});

test('hub: cards and rail dots tell the truth of the server, even without a wrap', async (t) => {
  const app = await hubApp(t, {
    'proj-runs': { runsStatus: 'error' }, 'proj-dismissals': { dismissedSettingsStatus: 'error' }, 'proj-live': { liveActive: true }, 'proj-quiet': {},
    'proj-refreshing': { githubRefreshing: true }, 'proj-loading': { githubStatus: 'loading' }, 'proj-eye': { needsEyeCount: 1, githubRefreshing: true },
  }, { wraps: null });
  const CHECKING = 'Checking GitHub…';
  assert.deepEqual(app.cards().map(app.badge), [HISTORY, HISTORY, 'Run in progress', 'No items waiting', CHECKING, CHECKING, '1 needs your eye']);
  const dots = all(app.byId('plist'), hasClass('dot'));
  assert.deepEqual(dots.map((n) => n.attrs['aria-label']), [HISTORY, HISTORY, 'A run is in progress', 'Nothing needs your eye', CHECKING, CHECKING, '1 needs your eye']);
  assert.deepEqual(dots.map(hasClass('ok')), [false, false, false, true, false, false, false], 'only a finished check is green');

  // The live run was not started from Studio. It is still followed, but not while the page is hidden.
  const [timer] = app.intervals.filter(({ ms, cleared }) => ms === 10_000 && !cleared);
  app.take();
  timer.fn();
  await pause(RENDER_MS);
  assert.ok(app.take().includes(LIST));
  globalThis.document.hidden = true;
  timer.fn();
  await pause(RENDER_MS);
  assert.deepEqual(app.take(), []);
});

test('hub: a GitHub check is followed until it ends, at most 8 times, and not while hidden', async (t) => {
  const app = await hubApp(t, { 'proj-a': { githubRefreshing: true } });
  assert.equal(app.badge('proj-a'), 'Checking GitHub…');
  const poll = async () => {
    assert.equal(app.polls().length, 1);
    app.take();
    app.runTimeout(app.polls()[0]);
    await pause(RENDER_MS);
    return app.take();
  };
  for (let i = 0; i < 8; i++) assert.deepEqual(await poll(), [LIST]);
  assert.equal(app.polls().length, 0, 'it gives up');

  app.list = app.listOf({ 'proj-a': { githubStatus: 'loading' } });
  app.root.click('hubbtn');
  await pause(RENDER_MS);
  globalThis.document.hidden = true;
  assert.deepEqual(await poll(), [], 'hidden');
  app.setHidden(true);
  app.setHidden(false);
  await pause(RENDER_MS);
  assert.deepEqual(await poll(), [LIST]);
  app.list = app.listOf({ 'proj-a': {} });
  await poll();
  assert.deepEqual([app.badge('proj-a'), app.polls().length], ['No items waiting', 0]);
});

test('hub and board: going back shows at once what the board knew, and an older list reply is ignored', async (t) => {
  const app = await hubApp(t, { 'proj-a': {}, 'proj-b': {} });
  const zero = { activeCount: 0, needsEyeCount: 0, readyCount: 0, openPrCount: 0, historyCount: 0 };
  app.states['proj-a'] = app.stateWith({ job: null, boardSummary: { ...zero, needsEyeCount: 3 } });
  app.states['proj-b'] = app.stateWith({ job: null, boardSummary: zero, github: { ...GH_OK, refreshing: true } });
  await app.press(app.card('proj-a'), 'Open');
  assert.equal(app.title(), 'proj-a');
  assert.deepEqual([isWraps, isAdd].map(app.count), [0, 0]);
  assert.ok(app.count(isTab) > 0);
  assert.deepEqual(['present', 'future', 'past'].map((id) => Boolean(sectionOf(app.root, id))), [true, true, true]);

  // The first pulse says that a run started, and the reload it causes is not answered yet.
  const lists = byHand();
  const quiet = app.list;
  app.list = lists.reply;
  app.streams.at(-1).send(livePulse());
  await settleReload();
  assert.equal(lists.pending.length, 1);
  app.root.click('hubbtn');
  await pause(RENDER_MS);
  assert.deepEqual([app.title(), app.badge('proj-a'), lists.pending.length], ['Mission Hub', 'Run in progress', 2]);
  assert.ok(app.card('proj-a').text.includes('3 needing your eye'));
  lists.pending[0](quiet);
  await pause(RENDER_MS);
  assert.equal(app.badge('proj-a'), 'Run in progress', 'the older reply is ignored');
  lists.pending[1](quiet);
  await pause(RENDER_MS);
  assert.equal(app.badge('proj-a'), 'No items waiting');

  await app.press(app.card('proj-b'), 'Open');
  app.root.click('hubbtn');
  await pause(RENDER_MS);
  assert.equal(app.badge('proj-b'), 'Checking GitHub…');
  lists.pending.at(-1)(quiet);
  await pause(RENDER_MS);
});

test('hub: tab returns and focus refresh the list and the wrap, and leave the GitHub refresh of a project alone', async (t) => {
  const app = await hubApp(t, { 'proj-a': {} });
  const clock = stopClock(t);
  const after = async (act) => {
    app.take();
    act();
    await pause(RENDER_MS);
    return app.take().sort();
  };
  const focus = () => app.dispatchWindow('focus');
  const BOTH = [LIST, WRAPS];
  assert.deepEqual(await after(() => { app.setHidden(true); app.setHidden(false); focus(); }), BOTH, 'one reload for the return and its focus');
  assert.deepEqual(await after(() => {
    app.setHidden(true);
    globalThis.document.hidden = false;
    focus();
    app.dispatchDocument('visibilitychange');
  }), BOTH, 'the focus may come first');
  clock.advance(500);
  assert.deepEqual(await after(focus), BOTH);
  clock.advance(29_999);
  assert.deepEqual(await after(focus), []);
  clock.advance(1);
  assert.deepEqual(await after(focus), BOTH);

  await app.press(app.card('proj-a'), 'Open');
  assert.ok((await after(focus)).includes('GET /api/projects/proj-a/state?refresh=1'), 'GitHub is asked at the first focus');
});

test('hub: adding a project sends its folder, opens it, and shows a refusal beside the form', async (t) => {
  const app = await hubApp(t, { 'proj-a': {} });
  const sent = [];
  app.onBrowse = () => ({ path: '/tmp/picked' });
  app.onAdd = (body) => {
    sent.push(body);
    if (sent.length === 1) return null;
    app.list = app.listOf({ 'proj-a': {}, 'proj-new': {} });
    app.wraps = app.wrap(['proj-a', 'proj-new'], 'Second wrap');
    return { project: app.list.projects[1], projects: app.list.projects };
  };
  assert.deepEqual([app.byId('addbtn').attrs['aria-expanded'], app.byId('addform')], ['false', null]);
  app.root.click('addbtn');
  await pause(RENDER_MS);
  assert.equal(app.byId('addbtn').attrs['aria-expanded'], 'true');
  app.byId('addpath').fire('input', ' /tmp/typed ');
  await pause(RENDER_MS);
  app.byId('addform').fire('submit');
  await pause(RENDER_MS);
  const section = () => app.root.find((n) => n.attrs['data-hub-section'] === 'add');
  assert.ok(section().find((n) => hasClass('note')(n) && hasClass('err')(n)));
  assert.equal(app.title(), 'Mission Hub');

  app.root.click('browsebtn');
  await pause(RENDER_MS);
  app.byId('addform').fire('submit');
  await until('the new project', () => app.title() === 'proj-new');
  await pause(RENDER_MS);
  assert.deepEqual(sent, [{ path: '/tmp/typed' }, { path: '/tmp/picked' }]);
  app.root.click('hubbtn');
  await pause(RENDER_MS);
  assert.ok(app.root.text.includes('Second wrap'));
});

test('hub: with no projects the form is already open', async (t) => {
  const app = await hubApp(t, {});
  assert.ok(app.root.text.includes('No projects listed yet. Add a folder below to register it in Mission Studio.'));
  assert.ok(app.byId('addform'));
  assert.equal(app.count(isAdd), 1);
});

// The project list of a server that removes at once. `onRemove` answers with what is left.
function removing(app) {
  const left = new Set(app.list.projects.map(({ id }) => id));
  const rest = () => ({ ...app.list, projects: app.list.projects.filter(({ id }) => left.has(id)) });
  app.onRemove = (id) => {
    left.delete(id);
    app.list = rest();
    return { ok: true, projects: app.list.projects };
  };
}

test('hub: removing takes two steps, says what it does, and waits for a run to end', async (t) => {
  const app = await hubApp(t, { 'proj-a': {}, 'proj-b': {}, 'proj-busy': { runningJobId: 'j9' } });
  removing(app);
  const removeOf = (id) => app.card(id).find((n) => n.localName === 'button' && n.text === 'Remove');
  assert.deepEqual(['proj-a', 'proj-busy'].map((id) => removeOf(id).attrs.disabled !== undefined), [false, true]);
  const { text } = app.card('proj-a');
  for (const said of ['project000 upgrade --all', 'No files on disk are deleted.']) assert.ok(text.includes(said), said);
  app.take();
  await app.press(app.card('proj-a'), 'Remove');
  await app.press(app.card('proj-a'), 'Keep');
  assert.deepEqual([app.take(), app.cards().length], [[], 3]);
  await app.press(app.card('proj-a'), 'Remove');
  await app.press(app.card('proj-a'), 'Yes, remove');
  assert.equal(app.take()[0], 'DELETE /api/projects/proj-a');
  assert.deepEqual(app.cards(), ['proj-b', 'proj-busy']);
});

test('hub: removing the open project under Setup goes back to Mission Hub', async (t) => {
  const app = await hubApp(t, { 'proj-a': {}, 'proj-b': {} }, { tab: 'setup' });
  removing(app);
  await app.press(app.card('proj-b'), 'Open');
  assert.ok(app.root.text.includes('project000 upgrade --all'));
  assert.equal(app.count(isAdd), 0);
  await app.press(app.root, 'Remove');
  await app.press(app.root, 'Yes, remove');
  assert.deepEqual([app.title(), app.cards()], ['Mission Hub', ['proj-a']]);
});

test('wrap coverage: a project found by a background poll drops the old wrap and loads one new one', async (t) => {
  const app = await hubApp(t, { 'proj-a': { githubRefreshing: true } });
  assert.ok(app.root.text.includes('First wrap'));
  const wraps = byHand();
  app.wraps = wraps.reply;
  app.list = app.listOf({ 'proj-a': {}, 'proj-b': {} });
  app.take();
  app.runTimeout(app.polls()[0]);
  await pause(RENDER_MS);
  assert.deepEqual(app.cards(), ['proj-a', 'proj-b']);
  assert.deepEqual([app.root.text.includes('First wrap'), app.ackable()], [false, false]);
  wraps.pending[0](app.wrap(['proj-a', 'proj-b'], 'Second wrap'));
  await pause(RENDER_MS);
  assert.ok(app.root.text.includes('Second wrap'));
  assert.deepEqual(app.take(), [LIST, WRAPS]);
});

for (const first of ['list', 'wrap']) {
  test(`wrap coverage: at the start, a wrap without a listed project is never shown (${first} first)`, async (t) => {
    const lists = byHand();
    const wraps = byHand();
    const app = await hubApp(t, {}, { list: lists.reply, wraps: wraps.reply });
    assert.deepEqual([lists.pending.length, wraps.pending.length], [1, 1]);
    const replies = [
      () => lists.pending[0](app.listOf({ 'proj-a': {}, 'proj-b': {} })),
      () => wraps.pending[0](app.wrap(['proj-a'], 'Old wrap')),
    ];
    for (const reply of first === 'list' ? replies : replies.reverse()) {
      reply();
      await pause(RENDER_MS);
    }
    assert.deepEqual([app.root.text.includes('Old wrap'), app.ackable()], [false, false]);
    assert.equal(wraps.pending.length, 2);
    wraps.pending[1](app.wrap(['proj-a', 'proj-b'], 'New wrap'));
    await pause(RENDER_MS);
    assert.ok(app.root.text.includes('New wrap'));
    assert.equal(wraps.pending.length, 2, 'it is read again only once');
  });
}

test('wrap coverage: when the second reply also leaves out a project, nothing can be marked as seen until a wrap covers it', async (t) => {
  const wraps = byHand();
  const app = await hubApp(t, { 'proj-a': {}, 'proj-b': {} }, { wraps: wraps.reply });
  const answer = async (ids, line) => {
    wraps.pending.at(-1)(app.wrap(ids, line));
    await pause(RENDER_MS);
  };
  const blocked = (requests) => {
    assert.equal(wraps.pending.length, requests, 'it is read again only once');
    assert.deepEqual([app.root.text.includes('Old wrap'), app.ackable()], [false, false]);
    assert.ok(app.root.text.includes('The latest wrap could not be loaded.'));
  };
  await answer(['proj-a'], 'Old wrap');
  await answer(['proj-a'], 'Old wrap');
  blocked(2);

  const refresh = () => app.press(app.root.find(isWraps), 'Refresh');
  await refresh();
  await answer(['proj-a'], 'Old wrap');
  await answer(['proj-a'], 'Old wrap');
  blocked(4);
  assert.ok(app.root.text.includes('The wrap could not be refreshed. Please try again.'));

  await refresh();
  await answer(['proj-a', 'proj-b'], 'New wrap');
  assert.ok(app.root.text.includes('New wrap'));
  assert.ok(!app.root.text.includes('The latest wrap could not be loaded.'));
  assert.equal(app.ackable(), true);
});

test('wrap coverage: an unregistered project that is still busy never causes another wrap request', async (t) => {
  const app = await hubApp(t, { 'proj-a': {}, 'proj-busy': { runningJobId: 'j9' } });
  app.wraps = app.wrap(['proj-a'], 'Without the busy one');
  app.root.click('hubbtn');
  await pause(RENDER_MS);
  app.take();
  const [timer] = app.intervals.filter(({ ms, cleared }) => ms === 10_000 && !cleared);
  for (let i = 0; i < 3; i++) {
    timer.fn();
    await pause(RENDER_MS);
  }
  assert.deepEqual(app.take(), [LIST, LIST, LIST]);
  assert.ok(app.root.text.includes('Without the busy one'));
});

// Both removals are under way together. `processed` is the order the server handles them in, `answered` the order in which
// the replies arrive. Holding the authoritative list reply proves no intermediate response is applied (no resurrection) and
// that a wrap blocked against the old list recovers once the shortened list arrives.
for (const [processed, answered] of [['ab', 'ab'], ['ab', 'ba'], ['ba', 'ab'], ['ba', 'ba']]) {
  test(`overlapping removals: processed ${processed}, answered ${answered}, no resurrection and wrap recovers`, async (t) => {
    const app = await hubApp(t, { a: {}, b: {} });
    const left = new Set(['a', 'b']);
    const replies = {};
    for (const id of processed) {
      left.delete(id);
      replies[id] = { ok: true, projects: app.list.projects.filter((project) => left.has(project.id)) };
    }
    const answers = {};
    app.onRemove = (id) => new Promise((resolve) => { answers[id] = () => resolve(replies[id]); });
    for (const id of ['a', 'b']) {
      await app.press(app.card(id), 'Remove');
      await app.press(app.card(id), 'Yes, remove');
    }
    const lists = byHand();
    app.list = lists.reply;
    app.wraps = app.wrap([], 'After removals');
    app.take();
    answers[answered[0]]();
    await pause(RENDER_MS);
    assert.deepEqual(app.cards(), ['a', 'b'], 'first overlapping reply is not applied directly');
    assert.equal(lists.pending.length, 0, 'it waits for the other one');
    assert.deepEqual([app.root.text.includes('After removals'), app.ackable()], [false, false], 'wrap stays blocked against old list');
    answers[answered[1]]();
    await pause(RENDER_MS);
    assert.deepEqual(app.cards(), ['a', 'b'], 'second overlapping reply never drops then resurrects a project while GET is pending');
    assert.equal(lists.pending.length, 1, 'authoritative list is read once, from disk');
    assert.deepEqual([app.root.text.includes('After removals'), app.ackable()], [false, false]);
    app.take();
    lists.pending[0](app.listOf({}));
    await pause(RENDER_MS);
    assert.deepEqual(app.cards(), []);
    assert.deepEqual(app.take(), [WRAPS], 'wrap reloads once the shortened list arrives');
    assert.ok(app.root.text.includes('After removals'));
    assert.equal(app.ackable(), true);
  });
}

test('wrap coverage: visibility refresh recovers valid wraps after external removal without looping on genuinely missing projects', async (t) => {
  const app = await hubApp(t, { 'proj-a': { githubRefreshing: true }, 'proj-b': {} });
  const lists = byHand();
  app.list = lists.reply;
  app.wraps = app.wrap(['proj-a'], 'After external removal');
  app.take();
  app.setHidden(true);
  app.setHidden(false);
  await pause(RENDER_MS);
  assert.equal(lists.pending.length, 1);
  assert.deepEqual([app.root.text.includes('After external removal'), app.ackable()], [false, false]);
  assert.ok(app.root.text.includes('The latest wrap could not be loaded.'));
  assert.equal(app.take().filter((call) => call === WRAPS).length, 2, 'bounded retry while old list is still on screen');

  // If the server still lists proj-b (genuinely missing from wraps), same-membership list replies must not loop wrap loads.
  lists.pending[0](app.listOf({ 'proj-a': { githubRefreshing: true }, 'proj-b': {} }));
  await pause(RENDER_MS);
  assert.deepEqual(app.take(), [], 'no wrap retry when idle membership did not change');
  assert.equal(app.ackable(), false);

  // Once the shortened list arrives without proj-b, the valid wrap recovers automatically and becomes ackable.
  assert.equal(app.polls().length, 1);
  app.runTimeout(app.polls()[0]);
  await pause(RENDER_MS);
  assert.equal(lists.pending.length, 2);
  app.take();
  lists.pending[1](app.listOf({ 'proj-a': {} }));
  await pause(RENDER_MS);
  assert.deepEqual(app.cards(), ['proj-a']);
  assert.deepEqual(app.take(), [WRAPS]);
  assert.ok(app.root.text.includes('After external removal'));
  assert.ok(!app.root.text.includes('The latest wrap could not be loaded.'));
  assert.equal(app.ackable(), true);
});

// proj-b was unregistered elsewhere: the page still lists it, and the server already leaves it out of the wrap.
for (const superseded of [false, true]) {
  test(`wrap refresh: the button waits for the newest project list (${superseded ? 'replaced by a background request' : 'slow reply'})`, async (t) => {
    const app = await hubApp(t, { 'proj-a': { githubRefreshing: true }, 'proj-b': {} });
    const panel = () => app.root.find(isWraps);
    const warnings = () => all(panel(), (n) => hasClass('note')(n) && hasClass('warn')(n)).map((n) => n.text);
    const lists = byHand();
    app.list = lists.reply;
    app.wraps = app.wrap(['proj-a'], 'After external removal');
    app.take();
    await app.press(panel(), 'Refresh');
    assert.deepEqual(app.take(), [LIST], 'no wrap is asked for yet');
    if (superseded) {
      app.runTimeout(app.polls()[0]);
      await pause(RENDER_MS);
      assert.deepEqual(app.take(), [LIST]);
      lists.pending[0](app.listOf({ 'proj-a': {}, 'proj-b': {} }));
      await pause(RENDER_MS);
      assert.deepEqual(app.take(), [], 'the replaced reply is not enough');
    }
    lists.pending.at(-1)(app.listOf({ 'proj-a': {} }));
    await pause(RENDER_MS);
    assert.deepEqual([app.cards(), app.take()], [['proj-a'], [WRAPS]]);
    assert.ok(panel().text.includes('After external removal'));
    assert.deepEqual([warnings(), app.ackable()], [[], true]);
  });
}

test('wrap refresh: a project that is really missing still fails after one retry, and a later good wrap clears the warning', async (t) => {
  const app = await hubApp(t, { 'proj-a': { githubRefreshing: true }, 'proj-b': {} });
  const panel = () => app.root.find(isWraps);
  const REFUSED = 'The wrap could not be refreshed. Please try again.';
  app.wraps = app.wrap(['proj-a'], 'Without proj-b');
  app.take();
  await app.press(panel(), 'Refresh');
  assert.deepEqual(app.take(), [LIST, WRAPS, WRAPS]);
  assert.deepEqual([panel().text.includes(REFUSED), panel().text.includes('Without proj-b'), app.ackable()], [true, false, false]);

  app.list = app.listOf({ 'proj-a': {} });
  app.runTimeout(app.polls()[0]);
  await pause(RENDER_MS);
  assert.deepEqual(app.take(), [LIST, WRAPS]);
  assert.deepEqual([panel().text.includes(REFUSED), panel().text.includes('Without proj-b'), app.ackable()], [false, true, true]);
});

test('fixture: the seeded journal is private and everything is removed on close', async () => {
  const fx = await createStudioFixture(ROOT, process.env, { bind: false });
  const journal = path.join(fx.fixtureRepo, '.handoff', 'attempts.jsonl');
  if (process.platform !== 'win32') assert.equal(fs.statSync(journal).mode & 0o777, 0o600);
  await fx.close();
  assert.equal(fs.existsSync(path.dirname(fx.fixtureRepo)), false);
});
