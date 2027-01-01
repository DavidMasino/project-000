// Pure PR linking and PR Playback for Mission Studio v3.0 (docs/BLUEPRINT.md): zero I/O, zero subprocesses, and no input is
// ever mutated. Callers pass records already loaded by the re-exported readers; whatever the records cannot prove is
// reported as null / 'unrecorded', never guessed.
import { BLUEPRINT_SPINE_NODES, GITHUB_PR_URL_RE, ROUND_HISTORY_MISSING_NOTE } from './studio-telemetry-readers.mjs';
import { POST_PASS_ERROR_VERDICTS, isPolicyRefusal } from './kaizen.mjs';
import { isUnverifiedMergedPr, parseGithubPrUrl } from './studio-gh.mjs';

export * from './studio-telemetry-readers.mjs';

const PREFLIGHT_REJECTED = 'QUEUE_BRIEF_CHANGED'; // nothing ran: never linked, never bounds another run's merge window
const START_PARITY_MS = 250;
const DEFAULT_MAX_ITEMS = 50;
const MAX_ITEMS_CAP = 100;

const isText = (v) => typeof v === 'string' && v !== '';
const isPrUrl = (v) => typeof v === 'string' && GITHUB_PR_URL_RE.test(v) && parseGithubPrUrl(v) !== null;
const tsMs = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);
const objectsOf = (list) => (Array.isArray(list) ? list.filter((v) => v !== null && typeof v === 'object') : []);
const groupInto = (list, keyOf) => {
  const groups = new Map();
  for (const v of list) {
    const key = keyOf(v);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(v);
  }
  return groups;
};
// Oldest first; unreadable timestamps go last, so a mission whose order is unprovable has no usable tail time.
const byTimeAsc = (a, b) => {
  const [x, y] = [tsMs(a.timestamp), tsMs(b.timestamp)];
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  return Number(!Number.isFinite(x)) - Number(!Number.isFinite(y));
};

// ── PR linking ──────────────────────────────────────────────────────────────────────────────────────────────────────

const isCommitSha = (s) => typeof s === 'string' && /^[0-9a-f]{7,64}$/i.test(s);
// A non-empty but malformed commit_sha still counts as recorded: it must fail the head comparison, never bypass it.
const hasRecordedCommit = isText;
const headMatchesRecordedCommit = (headRefOid, commitSha) => isCommitSha(commitSha) && isCommitSha(headRefOid)
  && headRefOid.toLowerCase().startsWith(commitSha.toLowerCase());

// Same GitHub merge rule as isVerifiedMerge (lib/studio.mjs). ref = { branch, verdict, commitSha, timestamp }.
// requireCommit: without a valid reviewed commit there is no merge credit at all (Gear 3 missions).
function isVerifiedMergedPr(pr, { branch, verdict, commitSha }, refTs, nextRunTs, hasOpenPrOnBranch, git, requireCommit = false) {
  if (Array.isArray(git?.stashedBranches) && git.stashedBranches.includes(branch)) return false;
  if (pr?.state !== 'MERGED' || !isText(branch) || pr.headRefName !== branch || verdict === PREFLIGHT_REJECTED) return false;
  if (!Number.isFinite(refTs) || (nextRunTs === Infinity && hasOpenPrOnBranch)) return false;
  const mergedAtMs = tsMs(pr.mergedAt);
  if (!Number.isFinite(mergedAtMs) || mergedAtMs <= refTs || mergedAtMs > nextRunTs) return false;
  return (!requireCommit && !hasRecordedCommit(commitSha)) || headMatchesRecordedCommit(pr.headRefOid, commitSha);
}

function resolvePrStateForRun(pr, ref, refTs, nextRunTs, hasOpenPrOnBranch, git, requireCommit = false) {
  if (pr?.state === 'OPEN' || pr?.state === 'CLOSED') return pr.state;
  return isVerifiedMergedPr(pr, ref, refTs, nextRunTs, hasOpenPrOnBranch, git, requireCommit) ? 'MERGED' : null;
}

// Run → timestamp of the next newer run on its branch, else Infinity (same rule as nextRunTimes in lib/studio.mjs).
function nextRunTimes(runs) {
  const out = new Map();
  const usable = runs.filter((r) => isText(r.branch) && r.verdict !== PREFLIGHT_REJECTED && Number.isFinite(tsMs(r.timestamp)));
  for (const list of groupInto(usable, (r) => r.branch).values()) {
    list.sort(byTimeAsc).forEach((r, i) => out.set(r, i + 1 < list.length ? tsMs(list[i + 1].timestamp) : Infinity));
  }
  return out;
}

// Map of each brick of a proven Gear 3 mission → its mission context; any other run is absent. Single source for which runs
// form a mission and which commit was reviewed last.
export function resolveMissionContexts(runs = [], { digestMeta = null } = {}) {
  const all = objectsOf(runs);
  const out = new Map();
  const queued = all.filter((r) => r.verdict !== PREFLIGHT_REJECTED && isText(r.queue_id));
  for (const [queueId, group] of groupInto(queued, (r) => r.queue_id)) {
    const digestMode = digestMeta?.queueId === queueId && isText(digestMeta.mode) ? digestMeta.mode : null;
    const isDigestMission = digestMode === 'mission';
    const oneBranch = isText(group[0].branch) && group.every((r) => r.branch === group[0].branch);
    // Any recorded link, even a malformed one, is never overwritten by a mission guess.
    if (!oneBranch || group.some((r) => isText(r.pr_url) || r.gear === 'gear1' || r.gear === 'gear2')) continue;
    if (digestMode !== null && !isDigestMission) continue;
    if (group.length < 2 && !isDigestMission && group[0].gear !== 'gear3') continue;

    const bricks = group.slice().sort(byTimeAsc);
    const tail = bricks[bricks.length - 1];
    const tailTs = tsMs(tail.timestamp);
    const hasTailTs = Number.isFinite(tailTs);
    // A final no-change step records no commit: the mission head is the last brick that did create one.
    const reviewedCommitSha = bricks.findLast((b) => hasRecordedCommit(b.commit_sha))?.commit_sha ?? null;
    let nextIndependentRunTs = Infinity;
    for (const r of all) {
      const t = tsMs(r.timestamp); // unreadable = NaN, which fails every comparison below
      if (r.branch === tail.branch && r.queue_id !== queueId && r.verdict !== PREFLIGHT_REJECTED && t > tailTs && t < nextIndependentRunTs) {
        nextIndependentRunTs = t;
      }
    }
    // parseDigestPrMeta names the digest's combined PR link `prUrl`.
    const digestUrl = isDigestMission ? digestMeta.combinedPrUrl || digestMeta.prUrl : null;
    bricks.forEach((b, i) => out.set(b, {
      queueId,
      branch: tail.branch,
      brickIndex: i + 1,
      brickTotal: bricks.length,
      tailVerdict: tail.verdict ?? null,
      tailTimestamp: hasTailTs ? tail.timestamp : null,
      tailTs: hasTailTs ? tailTs : null,
      reviewedCommitSha,
      isNoCommitMission: reviewedCommitSha === null,
      nextIndependentRunTs,
      linkedPrUrl: isPrUrl(digestUrl) ? digestUrl : null,
      isDigestMission,
    }));
  }
  return out;
}

const PR_STATE_RANK = { OPEN: 0, MERGED: 1 };
const prRank = (pr) => PR_STATE_RANK[pr.state] ?? 2;
const prTime = (pr) => tsMs(pr.updatedAt) || tsMs(pr.mergedAt) || 0;
const bestPr = (prs) => prs.slice().sort((a, b) => prRank(a) - prRank(b) || prTime(b) - prTime(a))[0] ?? null;

const linkOf = (run, fields = {}) => ({
  pr_url: null, pr_state: null, pr_number: null, pr_source: null, is_linked_mission: false,
  queue_id: run.queue_id ?? null, queue_brick_index: null, queue_brick_total: null, ...fields,
});
const prFields = (url, state, source) => ({ pr_url: url, pr_state: state, pr_number: Number(url.slice(url.lastIndexOf('/') + 1)), pr_source: source });

// Map keyed by each run object → { pr_url, pr_state, pr_number, pr_source, is_linked_mission, queue_id, queue_brick_index,
// queue_brick_total }. pr_state 'MERGED' always means a merge verified for that run (or for its whole Gear 3 mission).
// Only a linked PR merged with a different commit than the reviewed one also gets merged_after_review: true (pr_state null).
export function resolveLinkedPrs(runs = [], { github = null, digestMeta = null, git = null } = {}) {
  const all = objectsOf(runs);
  const ghOk = github?.status === 'ok';
  const openPrs = ghOk ? objectsOf(github.openPrs) : [];
  const prs = ghOk ? [...openPrs, ...objectsOf(github.closedPrs)].filter((pr) => isPrUrl(pr.url)) : [];
  // Deliberately not limited to valid URLs: any open PR on the branch means the work is still unresolved.
  const openBranches = new Set(openPrs.map((pr) => pr.headRefName));
  const nextTimes = nextRunTimes(all);
  const out = new Map();

  const contextFor = (ref, refTs, nextRunTs, { requireCommit = false } = {}) => {
    const hasOpenPr = openBranches.has(ref.branch);
    const args = [ref, refTs, nextRunTs, hasOpenPr, git, requireCommit];
    const refRun = { branch: ref.branch, verdict: ref.verdict, timestamp: ref.timestamp, commit_sha: ref.commitSha };
    const verified = (pr) => isVerifiedMergedPr(pr, ...args);
    return {
      verified,
      byUrl: (url, source) => {
        const pr = prs.find((p) => p.url === url);
        const state = resolvePrStateForRun(pr, ...args);
        const mergedAfterReview = state === null && pr && !(nextRunTs === Infinity && hasOpenPr)
          && isUnverifiedMergedPr(pr, refRun, git, { nextRunTs, openPrs, linkedPrUrl: url, reviewedCommitSha: ref.commitSha });
        return { ...prFields(url, state, source), ...(mergedAfterReview ? { merged_after_review: true } : {}) };
      },
      byHead: () => {
        if (!isText(ref.branch) || !isCommitSha(ref.commitSha)) return null;
        const pr = bestPr(prs.filter((p) => p.headRefName === ref.branch && headMatchesRecordedCommit(p.headRefOid, ref.commitSha)
          && (p.state !== 'MERGED' || verified(p))));
        return pr && prFields(pr.url, resolvePrStateForRun(pr, ...args), 'github_head');
      },
    };
  };

  const linkIndependent = (run) => {
    const ref = { branch: run.branch, verdict: run.verdict, commitSha: run.commit_sha, timestamp: run.timestamp };
    const ctx = contextFor(ref, tsMs(run.timestamp), nextTimes.get(run) ?? Infinity);
    // A recorded but invalid link is never replaced by a guess from the branch head.
    if (isText(run.pr_url)) return linkOf(run, isPrUrl(run.pr_url) ? ctx.byUrl(run.pr_url, 'direct') : {});
    return linkOf(run, ctx.byHead() ?? {});
  };

  // bricks = [run, mission context] pairs of one mission: they all share its PR.
  const linkMission = (bricks) => {
    const { branch, tailVerdict, tailTimestamp, tailTs, reviewedCommitSha, nextIndependentRunTs, linkedPrUrl } = bricks[0][1];
    const ref = { branch, verdict: tailVerdict, commitSha: reviewedCommitSha, timestamp: tailTimestamp };
    const ctx = contextFor(ref, tailTs, nextIndependentRunTs, { requireCommit: true });
    const byWindow = () => {
      // An entirely no-change mission cannot have opened a PR, so it never takes credit for a merge in its window.
      if (tailVerdict !== 'PASS' || !isCommitSha(reviewedCommitSha)) return null;
      const pr = bestPr(prs.filter(ctx.verified));
      return pr && prFields(pr.url, 'MERGED', 'github_window');
    };
    const pr = (linkedPrUrl ? ctx.byUrl(linkedPrUrl, 'queue_digest') : null) ?? ctx.byHead() ?? byWindow() ?? {};
    for (const [run, { brickIndex, brickTotal }] of bricks) {
      out.set(run, linkOf(run, { ...pr, is_linked_mission: true, queue_brick_index: brickIndex, queue_brick_total: brickTotal }));
    }
  };

  for (const r of all) out.set(r, r.verdict === PREFLIGHT_REJECTED ? linkOf(r) : linkIndependent(r));
  const missions = [...resolveMissionContexts(all, { digestMeta })];
  for (const bricks of groupInto(missions, ([, mission]) => mission.queueId).values()) linkMission(bricks);
  return out;
}

// ── Evidence binding ────────────────────────────────────────────────────────────────────────────────────────────────

// Without a valid duration_ms the start time is unknown, and nothing time-based may bind to the run.
function verifiedRunWindow(run) {
  const runEndMs = tsMs(run.timestamp);
  const d = run.duration_ms;
  if (!Number.isFinite(runEndMs) || typeof d !== 'number' || !Number.isFinite(d) || d < 0) return null;
  return { runStartMs: runEndMs - d, runEndMs };
}

const GROUP_START_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)-/;

function attemptGroups(attempts) {
  const groups = [];
  for (const [key, list] of groupInto(objectsOf(attempts).filter((a) => isText(a.attempt_run_id)), (a) => a.attempt_run_id)) {
    const entries = list.sort((a, b) => (Number(a.attempt) || 0) - (Number(b.attempt) || 0) || (tsMs(a.timestamp) || 0) - (tsMs(b.timestamp) || 0));
    const { branch } = entries[0];
    const queueId = entries[0].queue_id ?? null;
    const groupStartMs = tsMs(GROUP_START_RE.exec(key)?.[1]);
    const times = entries.map((a) => tsMs(a.timestamp));
    // One run writes one branch / queue and readable times: a group that disagrees with itself is not evidence.
    if (!isText(branch) || !Number.isFinite(groupStartMs) || !times.every(Number.isFinite)) continue;
    if (!entries.every((a) => a.branch === branch && (a.queue_id ?? null) === queueId)) continue;
    const [groupFirstMs, groupLastMs] = times.reduce(([lo, hi], t) => [Math.min(lo, t), Math.max(hi, t)], [Infinity, -Infinity]);
    groups.push({ key, entries, branch, queueId, groupStartMs, groupFirstMs, groupLastMs });
  }
  return groups;
}

// { run, group, … } when the journal group can belong to the run, else null.
function attemptCandidate(run, window, group) {
  const rounds = Number(run.rounds);
  const { entries, groupStartMs, groupFirstMs, groupLastMs } = group;
  if (group.queueId !== (run.queue_id ?? null) || entries.length > rounds) return null;
  if (!entries.every((a) => Number.isInteger(a.attempt) && a.attempt >= 1 && a.attempt <= rounds)) return null;
  if (isText(run.brief_sha256) && entries.some((a) => isText(a.brief_sha256) && a.brief_sha256 !== run.brief_sha256)) return null;
  const startGap = Math.abs(groupStartMs - window.runStartMs);
  if (startGap > START_PARITY_MS || groupFirstMs < groupStartMs) return null;
  // A group that finished before this run started belongs to an earlier run that left no receipt.
  if (groupLastMs < window.runStartMs || groupLastMs > window.runEndMs + START_PARITY_MS) return null;
  return {
    run, group, startGap,
    endGap: Math.abs(groupLastMs - window.runEndMs),
    hashMatch: Number(isText(run.reviewed_hash) && entries.some((a) => a.reviewed_hash === run.reviewed_hash)),
    briefMatch: Number(isText(run.brief_sha256) && entries.some((a) => a.brief_sha256 === run.brief_sha256)),
  };
}

// Map run → its journal entries; each run and each group is used at most once.
function bindAttempts(runs, attempts) {
  const groupsByBranch = groupInto(attemptGroups(attempts), (g) => g.branch);
  const candidates = [];
  for (const run of runs) {
    const window = verifiedRunWindow(run);
    if (run.verdict === PREFLIGHT_REJECTED || !(Number(run.rounds) > 0) || !window) continue;
    for (const group of groupsByBranch.get(run.branch) ?? []) {
      const c = attemptCandidate(run, window, group);
      if (c) candidates.push(c);
    }
  }
  candidates.sort((a, b) => b.hashMatch - a.hashMatch || b.briefMatch - a.briefMatch || a.startGap - b.startGap || a.endGap - b.endGap
    || (a.group.key < b.group.key ? -1 : Number(a.group.key > b.group.key)));
  const bound = new Map();
  const used = new Set();
  for (const { run, group } of candidates) {
    if (bound.has(run) || used.has(group)) continue;
    bound.set(run, group.entries);
    used.add(group);
  }
  return bound;
}

// Plan reviews of this exact brief finished before the run started, oldest first.
function bindPlanReviews(run, link, reviewsByHash) {
  const window = verifiedRunWindow(run);
  if (!window || !isText(run.brief_sha256)) return [];
  const reviews = (reviewsByHash.get(run.brief_sha256) ?? []).filter((p) => tsMs(p.timestamp) <= window.runStartMs).sort(byTimeAsc);
  const eligible = new Set(isText(run.branch) ? [run.branch] : []);
  if (link.is_linked_mission) {
    eligible.add(null);
    // The receipt does not name the brief's own branch; accept one only when the loaded rubric identifies it uniquely.
    if (Number.isInteger(run.rubric_items) && run.rubric_items > 0) {
      const latest = new Map(reviews.filter((p) => isText(p.branch) && p.branch !== run.branch).map((p) => [p.branch, p]));
      const approved = [...latest.values()].filter((p) => p.verdict === 'APPROVE' && Array.isArray(p.acceptance_criteria)
        && p.acceptance_criteria.length === run.rubric_items);
      if (approved.length === 1) eligible.add(approved[0].branch);
    }
  }
  // Exact membership, like the runner: an explicit null is a branchless brief, a missing branch is a damaged record.
  return reviews.filter((p) => eligible.has(p.branch));
}

// Map review entry → consecutive REVISE verdicts on its branch up to and including it, across every brief. Same rule as
// readPriorReviseStreak (lib/plan-review.mjs): file order, never timestamp order, so undated entries count too.
function computeBranchReviseStreaks(planReviews) {
  const streakByBranch = new Map();
  const streakOf = new Map();
  for (const p of objectsOf(planReviews)) {
    if (Array.isArray(p) || !isText(p.branch) || p.branch.trim() !== p.branch) continue;
    const current = streakByBranch.get(p.branch) ?? 0;
    // Any verdict other than REVISE / APPROVE is a transient error: it neither counts nor resets.
    const next = p.verdict === 'REVISE' ? current + 1 : p.verdict === 'APPROVE' ? 0 : current;
    streakByBranch.set(p.branch, next);
    streakOf.set(p, next);
  }
  return streakOf;
}

// ── Spine + standby ─────────────────────────────────────────────────────────────────────────────────────────────────

const oneLine = (v, max = 240) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

// Guards that run after the Builder finished, although the journal files them under the builder stage.
const POST_BUILD_GUARD_CODES = new Set(['HIDDEN_FILE_GUARD', 'LOCK_TESTS_ERROR', 'LOCKED_TESTS_MODIFIED']);
const STAGE_NODE = { pre_build: 'builder', builder: 'builder', local_verification: 'local_fence', radar: 'local_fence', pre_review: 'diff_audit', reviewer: 'diff_audit' };
const VERDICT_NODE = { BUILDER_ERROR: 'builder', REVIEWER_ERROR: 'diff_audit', REVIEWER_TAMPER: 'diff_audit' };

const reviewerPassed = (run, last) => run.verdict === 'PASS' || POST_PASS_ERROR_VERDICTS.has(run.verdict)
  || (last?.outcome === 'PASS' && last.reason_code === 'REVIEWER_PASS');

// Station key where a non-PASS run stopped, or null when the records do not say.
function stoppedAt(run, last) {
  if (run.verdict === PREFLIGHT_REJECTED) return 'preflight';
  if (reviewerPassed(run, last)) return 'commit_pr';
  // Only the final round's record explains the stop; an earlier one was already retried.
  if (last && last.attempt === Number(run.rounds)) {
    return last.stage === 'builder' && POST_BUILD_GUARD_CODES.has(last.reason_code) ? 'local_fence' : STAGE_NODE[last.stage] ?? null;
  }
  if (Object.hasOwn(VERDICT_NODE, run.verdict)) return VERDICT_NODE[run.verdict];
  const issue = String(run.issue ?? '');
  if (/^builder (?:watchdog|timed out|failed)/i.test(issue)) return 'builder';
  if (/^reviewer (?:FAIL:|error|timed out|policy refusal|watchdog|not started)/i.test(issue)) return 'diff_audit';
  if (/^(?:local verification|hidden tracked-file guard|test-skip radar|test-count guard|locked test file|lock_tests)/i.test(issue)) return 'local_fence';
  return run.check_passed === false || run.tests_passed === false ? 'local_fence' : null;
}

function planAuditNode(run, planReviews) {
  const latest = planReviews.at(-1);
  if (latest?.verdict === 'APPROVE') return ['completed', `Plan approved before the build (${planReviews.length} review(s) recorded)`];
  // The runner only loads a rubric from an approved plan review of this exact brief.
  if (Number.isInteger(run.rubric_items) && run.rubric_items > 0) return ['completed', `Approved rubric with ${run.rubric_items} item(s) was loaded`];
  if (latest) return ['blocked', `Latest plan review before the build: ${oneLine(latest.verdict, 60) || 'no verdict'}`];
  return ['unrecorded', 'No matching plan review recorded'];
}

function logbookNode(run, attempts, last) {
  if (run.verdict === PREFLIGHT_REJECTED) return ['completed', 'Rejection receipt saved; no rounds ran'];
  if (last?.attempt !== Number(run.rounds) && /(?:^| · )attempt journal write failed: /.test(String(run.issue ?? ''))) {
    return ['blocked', 'The attempt journal could not be written'];
  }
  return attempts.length
    ? ['completed', `Run receipt and ${attempts.length} round record(s) saved`]
    : ['unrecorded', `Run receipt saved. ${ROUND_HISTORY_MISSING_NOTE}`];
}

function commitPrNode(run, link, passed) {
  if (!passed) return ['skipped', 'Only runs after a Reviewer PASS'];
  if (run.verdict !== 'PASS') return ['blocked', oneLine(run.issue) || `Stopped after the Reviewer PASS: ${oneLine(run.verdict, 60)}`];
  if (link.pr_url) return ['completed', `PR #${link.pr_number}`];
  return isCommitSha(run.commit_sha) ? ['pending', 'Commit saved; no PR linked yet'] : ['skipped', 'No commit or PR recorded'];
}

function mergeNode(run, link) {
  if (link.pr_state === 'MERGED') return ['completed', `PR #${link.pr_number} merged`];
  if (link.pr_state === 'OPEN') return ['pending', `PR #${link.pr_number} is waiting for the Boss`];
  if (link.pr_state === 'CLOSED') return ['blocked', `PR #${link.pr_number} was closed without merging`];
  if (link.merged_after_review === true) return ['unrecorded', `PR #${link.pr_number} merged · different commit than reviewed`];
  if (link.pr_url) return ['unrecorded',`No verified merge evidence for PR #${link.pr_number}`];
  return run.verdict === 'PASS' ? ['unrecorded', 'No PR linked'] : ['skipped', 'Nothing to merge'];
}

const SPINE_KEYS = BLUEPRINT_SPINE_NODES.map((n) => n.key);

function buildSpine(run, attempts, planReviews, link) {
  const last = attempts.at(-1) ?? null;
  const passed = reviewerPassed(run, last);
  const stop = stoppedAt(run, last);
  // Stations 03–06 run strictly in order: before the stop = completed, after it = never reached.
  const ordered = (key, doneDetail) => {
    if (passed) return ['completed', doneDetail];
    if (stop === null) return ['unrecorded', 'The records do not show how far this run got'];
    const gap = SPINE_KEYS.indexOf(key) - SPINE_KEYS.indexOf(stop);
    if (gap === 0) return ['blocked', oneLine(run.issue) || oneLine(run.verdict, 60) || 'Stopped here'];
    return gap < 0 ? ['completed', doneDetail] : ['skipped', 'Not reached'];
  };
  const ranRounds = Number(run.rounds) > 0;
  const roundText = ranRounds ? ` in round ${Number(run.rounds)}` : '';
  const preflightOk = 'Preflight checks passed';
  const states = {
    architect_context: ['unrecorded', 'Not recorded per run'],
    plan_audit: planAuditNode(run, planReviews),
    preflight: ranRounds && stop !== 'preflight' ? ['completed', preflightOk] : ordered('preflight', preflightOk),
    builder: ordered('builder', `Builder finished${roundText}`),
    local_fence: ordered('local_fence', `Local checks passed${roundText}`),
    diff_audit: ordered('diff_audit', `Reviewer PASS${roundText}`),
    logbooks: logbookNode(run, attempts, last),
    commit_pr: commitPrNode(run, link, passed),
    boss_merge: mergeNode(run, link),
    compounding_memory: ['unrecorded', 'Not recorded per run'],
  };
  return BLUEPRINT_SPINE_NODES.map(({ id, key, title }) => ({ id, key, title, status: states[key][0], detail: states[key][1] }));
}

const PUSH_GUARD_RE = /^Refusing to push branch\b|refusing to push|refusing to guess|for the push guard|Unable to list Git remotes safely|Unable to resolve origin push URLs safely|Resolved origin push URL count does not match configured entries|gh pr list \((?:open|all)\)|Unexpected git remote/i;
const WATCHDOG_ISSUE_RE = /^(?:builder|reviewer|local verification) (?:timed out|watchdog cleanup failed)|^(?:working tree changed during|incomplete tamper snapshot).* AND watchdog could not confirm/i;

// Safeguards that really fired, from persisted fields only. Issue patterns are anchored to the runner's own wording, so
// Reviewer prose that merely mentions a guard never lights it up.
function standbyTriggers(run, attempts, planReviews) {
  const records = [run, ...attempts];
  const code = (re) => attempts.some((a) => re.test(String(a.reason_code ?? '')));
  const issue = (re) => records.some((r) => re.test(String(r.issue ?? '')));
  const fired = {
    plan_review_revise: planReviews.some((p) => p.verdict === 'REVISE'),
    round2_retry: Number(run.rounds) >= 2,
    watchdog: run.verdict === 'WATCHDOG_CLEANUP_FAILED' || code(/^WATCHDOG_CLEANUP_FAILED$|_TIMEOUT$/) || issue(WATCHDOG_ISSUE_RE),
    reviewer_tamper: run.verdict === 'REVIEWER_TAMPER' || code(/^REVIEWER_TAMPER$/),
    policy_refusal: isPolicyRefusal(run) || code(/^REVIEWER_POLICY_REFUSAL$/),
    hidden_file_guard: code(/^HIDDEN_FILE_GUARD$/) || issue(/^hidden tracked-file guard blocked/i),
    radar_v2: code(/^TEST_SKIP_RADAR$/) || issue(/^test-skip radar blocked/i),
    test_count_guard: code(/^TEST_COUNT_GUARD$/) || issue(/^test-count guard blocked/i),
    push_guard: run.verdict === 'PR_ERROR' && [run.issue, run.last_blockers].some((s) => typeof s === 'string' && PUSH_GUARD_RE.test(s)),
    secret_guard: run.verdict === 'SECRET_GUARD_BLOCKED',
  };
  return Object.keys(fired).filter((k) => fired[k]);
}

function roundHistoryNote(run, attempts) {
  if (!attempts.length) return ROUND_HISTORY_MISSING_NOTE;
  return attempts.length < Number(run.rounds) ? `Only ${attempts.length} of ${Number(run.rounds)} rounds recorded` : null;
}

const PLAYBACK_GEARS = new Set(['gear1', 'gear2', 'gear3']);
const PLAYBACK_LANES = new Set(['green', 'yellow', 'red']);

const clampMaxItems = (v) => (typeof v !== 'number' || Number.isNaN(v) ? DEFAULT_MAX_ITEMS : Math.trunc(Math.min(MAX_ITEMS_CAP, Math.max(0, v))));

// Newest runs first. Linking and binding always use the full history, so maxItems never changes what a run is linked to;
// every count except totalRuns describes the returned items.
export function buildPrPlayback({ runs = [], attempts = [], planReviews = [], github = null, digestMeta = null, git = null, maxItems = DEFAULT_MAX_ITEMS } = {}) {
  const all = objectsOf(runs);
  const links = resolveLinkedPrs(all, { github, digestMeta, git });
  const bound = bindAttempts(all, attempts);
  const allPlanReviews = objectsOf(planReviews);
  // From the full log, not one brief's reviews: the plan-review loop guard counts every brief on the branch.
  const branchStreaks = computeBranchReviseStreaks(allPlanReviews);
  const reviewsByHash = groupInto(allPlanReviews.filter((p) => isText(p.brief_sha256)), (p) => p.brief_sha256);
  const time = (r) => tsMs(r.timestamp) || 0;
  const items = all.slice().sort((a, b) => time(b) - time(a)).slice(0, clampMaxItems(maxItems)).map((run) => {
    const link = links.get(run);
    const runAttempts = bound.get(run) ?? [];
    const reviews = bindPlanReviews(run, link, reviewsByHash);
    return {
      run_id: run.run_id ?? null,
      timestamp: run.timestamp ?? null,
      branch: run.branch ?? null,
      brief: run.brief ?? null,
      verdict: run.verdict ?? null,
      rounds: run.rounds ?? null,
      max_rounds: run.max_rounds ?? null,
      duration_ms: run.duration_ms ?? null,
      issue: run.issue ?? null,
      // Older receipts have no gear. A queued one that is not a proven mission may be Gear 2 or 3, so it stays null.
      gear: typeof run.gear === 'string' && PLAYBACK_GEARS.has(run.gear)
        ? run.gear
        : link.is_linked_mission ? 'gear3'
          : Object.hasOwn(run, 'queue_id') && run.queue_id === null ? 'gear1' : null,
      lane: typeof run.lane === 'string' && PLAYBACK_LANES.has(run.lane) ? run.lane : null,
      spine_nodes: buildSpine(run, runAttempts, reviews, link),
      standby_triggered: standbyTriggers(run, runAttempts, reviews),
      has_round_history: runAttempts.length > 0,
      round_history_note: roundHistoryNote(run, runAttempts),
      attempts: runAttempts.map((a) => ({ ...a })),
      plan_reviews: reviews.map((p) => ({ ...p, branch_revise_streak: branchStreaks.get(p) ?? null })),
      linked_pr: { ...link },
    };
  });
  const withRoundHistory = items.filter((i) => i.has_round_history).length;
  return {
    items,
    counts: {
      totalRuns: all.length,
      returned: items.length,
      withRoundHistory,
      withoutRoundHistory: items.length - withRoundHistory,
      linkedGear3Bricks: items.filter((i) => i.linked_pr.is_linked_mission).length,
    },
    spineNodes: BLUEPRINT_SPINE_NODES,
  };
}
