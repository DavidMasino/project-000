// Pure view-models for Mission Studio. Erasable TypeScript only, with no DOM or Preact imports, so Node 22 can import this
// file directly. Every helper tolerates null or partial input and never turns missing data into good news.
import type {
  BoardRun, Crew, GhostSpec, Job, JsonObject, LiveGear, LiveState, ModelSettings, OrphanDismissedRun, PlanReviewSummary, PlaybackItem,
  ProjectState, ProjectSummary, QueueCrew, RunReceipt, SpineStep, WrapsResponse,
} from '../api/types';

export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'muted';

// ── Mission Hub ──

// One status per project, straight from the server's own fields. Anything unreadable comes before any good news.
export function hubProjectStatus(project: ProjectSummary): { label: string; tone: Tone } {
  const eye = project.needsEyeCount;
  if (project.runningJobId !== null || project.liveActive === true) return { label: 'Run in progress', tone: 'info' };
  if (project.runsStatus === 'error' || project.dismissedSettingsStatus === 'error') return { label: 'History could not be read', tone: 'warn' };
  if (!Number.isFinite(eye) || project.statusOk === false) return { label: 'Status not fully verified', tone: 'muted' };
  if (eye > 0) return { label: `${eye} need${eye === 1 ? 's' : ''} your eye`, tone: 'warn' };
  if (project.readyCount > 0) return { label: `${project.readyCount} ready for decision`, tone: 'ok' };
  if (project.githubRefreshing === true || project.githubStatus === 'loading') return { label: 'Checking GitHub…', tone: 'info' };
  if (project.activeCount > 0 || project.openPrCount > 0 || (project.staleNeedsEyeCount ?? 0) > 0 || project.dirtyCount > 0) {
    return { label: 'Active work', tone: 'info' };
  }
  if (project.queuedCount > 0) return { label: `${project.queuedCount} queued`, tone: 'info' };
  return project.githubStatus === 'ok' ? { label: 'No items waiting', tone: 'ok' } : { label: 'GitHub not verified', tone: 'muted' };
}

// ── Blueprint ──

export interface SpineStation {
  readonly id: string;
  readonly num: string;
  readonly key: string;
  readonly title: string;
  readonly plainEnglish: string;
  readonly realCode: string;
  readonly boundary: string;
}

export interface StandbySafeguard {
  readonly id: string;
  readonly name: string;
  readonly triggersWhen: string;
  readonly rule: string;
  readonly outcome: string;
  readonly onDemand?: boolean;
}

export interface BoundaryWall {
  readonly wall: string;
  readonly runsInside: string;
  readonly enforces: string;
  readonly doesNotEnforce: string;
}

// docs/BLUEPRINT.md Section 2, word for word (Markdown markers removed). `id` and `key` match BLUEPRINT_SPINE_NODES.
export const BLUEPRINT_SPINE_ANATOMY: readonly SpineStation[] = [
  {
    id: '01',
    num: '01',
    key: 'architect_context',
    title: 'Architect Context',
    plainEnglish: 'Before writing a single instruction, the Architect maps which files depend on which (1 hop away) and searches real functions offline — zero guessing from memory.',
    realCode: 'lib/map.mjs (1-hop import graph + Okapi BM25, max 5,000 files / 512 KiB) · lib/mcp.mjs (5 offline read-only tools, Architect seat ONLY, O_NOFOLLOW + dev/ino root pin).',
    boundary: 'Never edits files, never talks to the internet, never wired into Builder or Reviewer.',
  },
  {
    id: '02',
    num: '02',
    key: 'plan_audit',
    title: 'Pre-Build Plan Audit',
    plainEnglish: 'Risk-gated (Yellow/Red lanes; skipped on Green). An independent competing model reads the brief cold against the real repo before code is written, blocks genuine [S0]/[S1] flaws, and stamps a cryptographic Brief SHA-256 Acceptance Rubric (3–8 criteria).',
    realCode: 'lib/plan-review.mjs (codex exec -s read-only, before/after tamper hash, DEFAULT_MAX_REVISE=3, Architect passes --max-revise 2) → writes .handoff/plan-review.md & .handoff/plan-reviews.jsonl.',
    boundary: 'Skipped on Green-lane docs/copy edits. Reviewer is Inspector only — never writes code or rewrites scope without Boss GO.',
  },
  {
    id: '03',
    num: '03',
    key: 'preflight',
    title: 'Preflight & Lock-In',
    plainEnglish: 'Before waking the Builder, Project 000 checks the workshop doors: clean branch (never main), exact Brief SHA-256 match, hidden-file baseline, ancestor passing test count, .git config/hooks fingerprint, .codex/config.toml safety, and Push Guard preflight.',
    realCode: 'lib/runner.mjs (validateHandoffPaths, validateAttemptLogPath, gitMetaSnapshot, loadTestCountBaseline, loadMatchingAcceptanceRubric, assertSafeProjectCodexConfig, checkBranchPrPushGuard) + lib/queue.mjs batch preflight + macOS caffeinate -i.',
    boundary: 'Does not run tests yet; only freezes the clean baseline so nothing can be silently tampered with later.',
  },
  {
    id: '04',
    num: '04',
    key: 'builder',
    title: 'Builder Workbench',
    plainEnglish: "The coding AI builds inside a stripped-down workbench: isolated permissions, zero MCP servers, zero web access, scrubbed environment variables, and Claude's Bash tool locked inside the SawStop OS Sandbox (srt). Outputs a plain-English 30-Second Learning Card.",
    realCode: "lib/runner.mjs (buildClaudeSettings: 72 deny rules, 19 denyRead, 3 allowWrite, 9 denyWrite, deniedDomains: ['*']; scrubbedBuilderEnv; runWithGroupWatchdog).",
    boundary: "srt fences Claude's Bash tool (not the outer claude binary itself); native Read/Edit/Write tools are fenced by the 72 deny rules + post-run guards.",
  },
  {
    id: '05',
    num: '05',
    key: 'local_fence',
    title: 'Local Fence & Deterministic Gates',
    plainEnglish: "Pure deterministic code (zero AI opinion, ~$0) inspects the Builder's work in strict order: .git tamper check → hidden tracked-file check → optional lock_tests → sandboxed project000 check → sandboxed test suite → Test-Skip Radar v2 → Test-Count Delta Guard.",
    realCode: 'lib/runner.mjs:4105-4412 (gitTamperReason, inspectHiddenTrackedFiles, runSandboxed, runTestSkipRadar, parseTestCountSummary across node:test, pytest, jest, vitest).',
    boundary: "Radar v2 catches known skip syntax & count drops, not weak assertions that pass vacuously (that's why Node 06 + GHOSTS exist).",
  },
  {
    id: '06',
    num: '06',
    key: 'diff_audit',
    title: 'Cross-Lab Diff Audit',
    plainEnglish: "A competing lab's model (Codex, strictly read-only) inspects the exact diff, security signals (hidden Unicode/HTML comments, Zone-1 rule edits), and the SHA-256 Acceptance Rubric in one pass — returning VERDICT: PASS or concrete [S0]/[S1] blockers.",
    realCode: 'lib/runner.mjs:4414-4665 (codex exec -s read-only --ephemeral --ignore-user-config --ignore-rules --disable hooks/plugins/apps, strict 44-var allowlist env, before/after gitStatusAndDiffHash tamper check).',
    boundary: "Uses Codex's native -s read-only + tamper hash (not srt). Max 2 rounds default (3 hard cap) — never infinite ping-pong.",
  },
  {
    id: '07',
    num: '07',
    key: 'logbooks',
    title: 'Tamper-Locked Logbooks',
    plainEnglish: 'Every finished round — including Round-1 catches fixed on Round 2 — is masked for secrets and permanently recorded in the SawStop-locked private Attempt Journal (0600, O_NOFOLLOW, nlink=1), followed by the final summary in the Run Logbook.',
    realCode: '.handoff/attempts.jsonl (per-round record, PR #105) + .handoff/runs.jsonl (per-run summary + Learning Card) + .handoff/live-state.json (live terminal state for Studio SSE).',
    boundary: 'Both .handoff/*.jsonl files are local & gitignored (private). Older pre-PR-#105 runs do not have attempts.jsonl rows.',
  },
  {
    id: '08',
    num: '08',
    key: 'commit_pr',
    title: 'Verified Commit, Push Guard & 2-Layer PR',
    plainEnglish: "Only on VERDICT: PASS + --pr. Verifies zero secrets/symlinks/hard-links, confirms the exact reviewed Git tree hash didn't shift (even across pre-commit hooks), confirms no merged/closed PR exists on that branch, pushes the exact full SHA, and opens a 2-Layer PR Learning Card.",
    realCode: 'lib/runner.mjs:4667-4847 (SECRET_GUARD_BLOCKED, APPROVED_STATE_CHANGED, git write-tree === approved.tree, checkBranchPrPushGuard, formatTwoLayerPrBody) + lib/queue.mjs:openMissionPr.',
    boundary: 'Host-side git commit hooks run outside srt, so Project 000 protects them via pre-run .git fingerprinting + post-commit tree-hash verification.',
  },
  {
    id: '09',
    num: '09',
    key: 'boss_merge',
    title: 'Boss Final Merge GO & Sync',
    plainEnglish: 'The human founder reads the 30-Second Learning Card in plain English, checks CI + receipts, clicks Merge on GitHub, and runs project000 sync to pull main, safely prune merged branches, and archive the closed brief.',
    realCode: 'Human GitHub Merge + lib/runner.mjs:5300-5417 (project000 sync, archiveClosedBrief, read-only OS/Docs/Milestone INFO nudges).',
    boundary: 'Project 000 never merges its own PRs, never pushes directly to main, and never spends money without Boss GO.',
  },
  {
    id: '10',
    num: '10',
    key: 'compounding_memory',
    title: 'Compounding Memory (Kaizen + Ghosts)',
    plainEnglish: "Offline zero-LLM math turns run history into founder wisdom: Wilson 95% CI + Page's CUSUM drift alerts + repeated mistakes + 30-day rule pruning. On demand, 000 / GHOSTS captures fixed bugs and replays them in throwaway sandboxed copies to prove tests still catch them.",
    realCode: 'lib/kaizen.mjs (read-only over runs.jsonl + plan-reviews.jsonl) · lib/ghost.mjs + lib/ghost-replay.mjs (capture/list/haunt → PROTECTED / UNPROTECTED / DRIFTED).',
    boundary: 'ghost capture/haunt is currently Standby / On-Demand (not auto-called inside run, queue, or CI yet). v3.0 describes replay honestly as "a selected test failed during replay" until v3.1 Right Alarm.',
  },
];

// docs/BLUEPRINT.md Section 3, word for word.
export const STANDBY_SAFEGUARDS: readonly StandbySafeguard[] = [
  {
    id: 'round2_retry',
    name: 'Round 2/2 Self-Healing Arc',
    triggersWhen: 'Check, test, Radar v2, or Codex Reviewer fails on Round 1',
    rule: 'Default max_rounds = 2 (hard cap 3); feeds ≤4,000 test chars or ≤6,000 head-preserved blocker chars back to Builder',
    outcome: 'Retries Builder cleanly or escalates to NEEDS_HUMAN',
  },
  {
    id: 'watchdog',
    name: 'Process-Group Watchdogs',
    triggersWhen: 'Idle stdout/disk or wall-clock limit hit',
    rule: '10 min idle (600s) · 60 min step (3600s) · 64 MiB cap · 1500ms PGID reap confirm',
    outcome: 'Kills entire process tree (ETIMEDOUT / WATCHDOG_CLEANUP_FAILED)',
  },
  {
    id: 'git_tamper',
    name: '.git Metadata Tamper Guard',
    triggersWhen: 'Builder or tests alter .git/config, config.worktree, or hooks',
    rule: '2-phase SHA-256 fingerprint (max 5,000 entries, depth 16)',
    outcome: 'Immediate BUILDER_GIT_TAMPER with zero further host git calls',
  },
  {
    id: 'reviewer_guard',
    name: 'Reviewer Tamper & Policy-Refusal Guard',
    triggersWhen: 'Read-only Codex alters files (afterHash !== beforeHash) or refuses on policy',
    rule: 'Full working-tree SHA-256 + first-person refusal detector outside code fences',
    outcome: 'Hard stop (REVIEWER_TAMPER / NEEDS_HUMAN, 0 extra Builder retries)',
  },
  {
    id: 'hidden_file_guard',
    name: 'Hidden Tracked-File Guard',
    triggersWhen: '--assume-unchanged / --skip-worktree edits or flag toggles',
    rule: 'Pure-Node Git blob hashing (≤16 MiB per file) at 6 checkpoints',
    outcome: 'Blocks before tests, review, or commit',
  },
  {
    id: 'radar_v2',
    name: 'Test-Skip Radar v2 & Count Delta Guard',
    triggersWhen: 'Undeclared .skip/@pytest.mark.skip, config excludes (-k not), or passing test count drops',
    rule: '10 code patterns + 8 config patterns + ancestor PASS count baseline (node:test/pytest/jest/vitest)',
    outcome: 'Hard pre-Codex block unless pre-declared in Brief SHA-256 frontmatter',
  },
  {
    id: 'push_guard',
    name: 'Merged/Closed-PR Push Guard',
    triggersWhen: 'Target branch already has a same-repo MERGED or CLOSED PR',
    rule: 'Checked at preflight AND right before git push (timeout 15s)',
    outcome: 'Refuses push; directs project000 sync + fresh branch',
  },
  {
    id: 'secret_guard',
    name: 'SawStop denyWrite & Secret Alias Guard',
    triggersWhen: 'Write to .env*, .git/hooks, .git/config, runs.jsonl, attempts.jsonl, or symlink/hard-link',
    rule: '72 Claude deny rules · 19 denyRead · 9 denyWrite · O_NOFOLLOW + nlink === 1',
    outcome: 'Kernel EPERM inside srt + preflight SECRET_GUARD_BLOCKED',
  },
  {
    id: 'plan_review_loop',
    name: 'Plan-Review Loop Breaker',
    triggersWhen: 'Repeated REVISE verdicts on the same branch',
    rule: 'CLI default DEFAULT_MAX_REVISE = 3 · Architect rule --max-revise 2 (--force override)',
    outcome: 'Refuses extra Codex spend; suggests splitting into smaller bricks',
  },
  {
    id: 'kaizen_drift',
    name: 'Kaizen Drift & Tier 3 Milestone Counter',
    triggersWhen: 'Pass rate drops ≥25 pts, duration 2×, CUSUM h ≥ 2.0, or ≥ 15 commits since sweep',
    rule: 'Half-split (≥ 6 runs) · CUSUM (k = 0.1, h = 2.0) · Milestone counter (15 commits)',
    outcome: 'Calm alert in kaizen, sync, and Studio v3.0',
  },
  {
    id: 'os_template_drift',
    name: 'Zone-1 OS Template Drift',
    triggersWhen: "Onboarded repo's Zone-1 rules differ from installed CLI template",
    rule: 'Offline compare of 5 Zone-1 files (preserving <!-- PROJECT-SPECIFIC --> blocks)',
    outcome: 'Calm INFO nudge in check/doctor → project000 upgrade . --commit',
  },
  {
    id: 'ghosts',
    name: '000 / GHOSTS On-Demand Fire Drill',
    triggersWhen: 'Founder runs project000 ghost haunt (full or --changed 1-hop seams)',
    rule: 'Throwaway /tmp snapshot (max 10,000 files / 128 MiB), 30s default timeout, srt enforced',
    outcome: 'Green = PROTECTED · Red = UNPROTECTED · Amber = DRIFTED',
    onDemand: true,
  },
];

// docs/BLUEPRINT.md Section 4, word for word.
export const THREE_WALL_BOUNDARY: readonly BoundaryWall[] = [
  {
    wall: 'Wall 1 · SawStop OS Sandbox (srt)',
    runsInside: "Claude's Bash tool, Step 2 project000 check & --test-cmd, project000 ghost haunt replays",
    enforces: 'OS kernel denies reading 19 .env*/credential paths, restricts writes to [".", "/tmp", "/private/tmp"] minus 9 denyWrite paths (incl. .git/hooks, runs.jsonl, attempts.jsonl), blocks local port binding & AppleEvents, blocks network unless allow_domains: opt-in.',
    doesNotEnforce: 'Does not wrap the outer claude binary itself (fenced by 72 deny rules + env scrub + post-run guards), does not wrap codex exec (uses Codex -s read-only + 44-var allowlist + tamper hash), unavailable on native Windows, and does not protect repos located inside /tmp.',
  },
  {
    wall: 'Wall 2 · Linux CI (.github/workflows/ci.yml)',
    runsInside: 'Fresh ubuntu-latest VM on Node 22 on every PR and push to main',
    enforces: 'Runs node bin/project000.mjs check . --strict (Layer 1/2 hygiene, ≤ 200 lines, zero dead paths, zero tracked .env/.handoff/) + full npm test suite on clean Linux.',
    doesNotEnforce: 'Does not run srt, ghost haunt, Test-Skip Radar v2, Test-Count Delta Guard, plan-review, or AI code review.',
  },
  {
    wall: 'Wall 3 · Bare-Host MacBook (Host Process)',
    runsInside: 'project000 Node CLI, git (core.fsmonitor=false), gh, studio (127.0.0.1 loopback + CSRF checks), ui-check, mcp, workbook, sync',
    enforces: 'Owns .handoff/runs.jsonl, .handoff/attempts.jsonl, verified Git commits (write-tree === approved.tree), exact-SHA git push, gh pr create, and macOS caffeinate -i. Builder never gets commit/push authority; Boss owns GitHub Merge GO.',
    doesNotEnforce: 'No OS sandbox around git commit pre-commit hooks (mitigated by 2-phase .git tamper fingerprint + post-commit tree-hash check), studio, ui-check, or explicit --sandbox none runs.',
  },
];

export const GHOST_REPLAY_DISCLAIMER = 'a selected test failed during replay';
export const ROUND_HISTORY_MISSING_NOTE = 'Round-level history not recorded';

// ── Shared helpers ──

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
export const plain = (v: unknown): string => text(v).replace(/\*\*|`/g, '').trim();
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const listOf = <T>(v: readonly T[] | null | undefined): readonly T[] => (Array.isArray(v) ? v : []);
const parseMs = (v: unknown): number | null => (typeof v === 'string' ? finite(Date.parse(v)) : null);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function fmtDuration(ms: number | null | undefined): string {
  const value = finite(ms);
  if (value === null || value < 0) return '—';
  const totalSeconds = Math.floor(value / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return minutes > 0 ? `${minutes}m ${totalSeconds % 60}s` : `${totalSeconds}s`;
}

export function fmtRelative(iso: string | null | undefined, nowMs: number): string {
  const then = parseMs(iso);
  if (then === null || finite(nowMs) === null) return '—';
  const minutes = Math.floor((nowMs - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / (24 * 60));
  return days < 30 ? `${days}d ago` : new Date(then).toISOString().slice(0, 10);
}

// ── Mission Board ──

export type BoardKind = 'running' | 'needs-attention' | 'ready-to-merge' | 'active';

export interface BoardItem {
  key: string;
  kind: BoardKind | 'past';
  title: string;
  label: string;
  tone: Tone;
  summary: string;
  branch: string | null;
  prNumber: number | null;
  prUrl: string | null;
  timestamp: string | null;
  run: BoardRun | null;
}

export interface FutureItem {
  key: string;
  kind: 'north-star' | 'cycle' | 'next-priority' | 'planned' | 'queued';
  title: string;
  summary: string;
}

export interface BoardBuckets {
  present: BoardItem[];
  future: FutureItem[];
  past: BoardItem[];
  counts: { running: number; needsAttention: number; readyToMerge: number; active: number; planned: number; past: number };
}

const PAUSED_VERDICTS: ReadonlySet<string> = new Set(['DRY_RUN', 'STOPPED', 'SKIPPED', 'STASHED', 'PAUSED']);
const ISSUE_BY_VERDICT: ReadonlyMap<string, string> = new Map([
  ['DRY_RUN', 'Practice run only — nothing was changed.'],
  ['WATCHDOG_CLEANUP_FAILED', 'A background process could not be confirmed stopped. Check for leftover processes before retrying.'],
  ['BUILDER_GIT_TAMPER', 'Protected Git settings changed during the build, so the run stopped at once for safety.'],
  ['REVIEWER_TAMPER', 'Files changed during the read-only review, so the result was set aside for safety.'],
  ['SECRET_GUARD_BLOCKED', 'A safety guard blocked the commit because a protected file was involved.'],
  ['PR_ERROR', 'The work passed review, but opening the pull request did not succeed.'],
  ['APPROVED_STATE_CHANGED', 'The code no longer matched what was approved, so this run pushed nothing. Check the branch before running it again.'],
  ['BRANCH_INTEGRITY_FAILED', 'Something changed underneath the run, so it stopped safely before merging anything.'],
  ['QUEUE_BRIEF_CHANGED', 'Something changed underneath the run, so it stopped safely before merging anything.'],
]);

// Why a run stopped, in plain English. Raw tool output is never quoted.
function plainIssue(run: RunReceipt): string {
  const verdict = text(run.verdict);
  const issue = text(run.issue);
  const known = ISSUE_BY_VERDICT.get(verdict);
  if (known) return known;
  if (PAUSED_VERDICTS.has(verdict)) return 'This task was paused before it finished. Nothing was merged.';
  if (verdict === 'BUILDER_ERROR') {
    return /timed out/i.test(issue) ? 'The Builder ran out of time before finishing. Nothing was merged.' : 'The Builder hit a tool problem before finishing. Nothing was merged.';
  }
  // Anchored like isPolicyRefusal in lib/kaizen.mjs, so a finding that merely mentions the phrase is never reclassified.
  if (/^reviewer policy refusal\b/i.test(issue)) return 'The Reviewer declined to review this change, so nothing was approved.';
  if (verdict === 'REVIEWER_ERROR' || /^reviewer (?:error|timed out)/i.test(issue)) return 'The Reviewer could not finish its check. Nothing was merged — try again.';
  // Pre-review blocks come before findings: their receipts often end in "reviewer skipped", which is not a finding.
  if (/reviewer skipped|test-skip radar|test-count guard|locked test file|local verification|HEAD\/branch moved/i.test(issue)) {
    return 'Local checks or safety guards blocked this run before it reached the Reviewer. Nothing was merged.';
  }
  if (/^reviewer FAIL:/i.test(issue) || /^Reviewer still FAIL\b/i.test(issue)) return 'The Reviewer found problems that still need fixing. Nothing was merged.';
  return 'This run stopped and needs a look. Nothing was merged.';
}

function runTitle(run: RunReceipt): string {
  const fileName = text(run.brief).split('/').pop() ?? '';
  const brief = fileName.replace(/\.md$/i, '').replace(/^\d+[-_.\s]+/, '').replace(/[-_]+/g, ' ').trim();
  const fromBrief = /^(?:builder|brief)$/i.test(brief) ? '' : brief.charAt(0).toUpperCase() + brief.slice(1);
  const title = plain(run.title) || fromBrief || plain(run.learning?.what) || text(run.branch) || 'Builder run';
  return title.length > 140 ? `${title.slice(0, 139).trimEnd()}…` : title;
}

const GITHUB_PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\/?$/;
const prNumberOf = (url: string): number | null => finite(Number(GITHUB_PR_URL.exec(url)?.[1] ?? NaN));

// Which pull request a card may name and link. `board.pr` is only the newest matching pull request, so on a merged card
// it can be a later one that was closed without merging. There it counts only when it is itself proof of this merge.
function cardPr(run: BoardRun): { number: number | null; url: string | null } {
  const board = run.board;
  const pr = board?.pr ?? null;
  const ownUrl = text(run.pr_url);
  let number = finite(pr?.number);
  let urls = [text(pr?.url), ownUrl];
  if (board?.verifiedMerge && board.mode === 'closed') {
    const mergedMs = parseMs(pr?.mergedAt);
    const runMs = parseMs(run.timestamp);
    const proves = pr?.state === 'MERGED' && mergedMs !== null && runMs !== null && mergedMs > runMs && (!ownUrl || ownUrl === text(pr.url));
    // On a resolved failure the server's label names the pull request that proved the merge.
    const labelled = /PR #(\d+)$/.exec(text(board.resolvedLabel));
    number = labelled ? Number(labelled[1]) : proves ? number : null;
    if (!proves) urls = urls.filter((url) => url !== text(pr?.url) || prNumberOf(url) === number);
  }
  const url = urls.find((u) => GITHUB_PR_URL.test(u) && (number === null || prNumberOf(u) === number)) ?? null;
  return { number, url };
}

type Face = Pick<BoardItem, 'kind' | 'label' | 'tone' | 'summary'>;

function presentFace(run: BoardRun): Face {
  const pr = Number.isInteger(run.board?.pr?.number) ? `PR #${run.board.pr?.number}` : 'PR';
  const active = (label: string, tone: Tone, summary: string): Face => ({ kind: 'active', label, tone, summary });
  switch (run.board?.status) {
    case 'ready': {
      const ready = (tone: Tone, summary: string): Face => ({ kind: 'ready-to-merge', label: `${pr} Ready for Decision`, tone, summary });
      const unchecked = 'Local checks and review passed. Confirm GitHub CI, then merge.';
      const readiness = run.board.mergeReadiness;
      if (!readiness) return ready('ok', unchecked);
      if (readiness.eligible === true) return ready('ok', plain(readiness.reason) || 'All GitHub CI checks passed and the reviewed commit matches.');
      const broken = readiness.reasonCode === 'ci_failing' || readiness.reasonCode === 'merge_conflict';
      return ready(broken ? 'warn' : 'info', plain(readiness.reason) || unchecked);
    }
    case 'parked':
      return { kind: 'needs-attention', label: 'Work Parked · Review Needed', tone: 'warn', summary: 'Unfinished work from a queue run is parked in a local Git stash on this branch.' };
    case 'passed_local':
      return active('Passed Locally', 'ok', 'Checks and review passed on this machine. No pull request is recorded yet.');
    case 'pr_unverified':
      return active('Review Passed · PR Unverified', 'info', 'Review passed, but GitHub could not confirm the pull request right now.');
    case 'pr_not_open':
      return active('Review Passed · PR Not Open', 'muted', 'Review passed, but its pull request is not open on GitHub.');
    case 'pr_draft':
      return active(`${pr} Draft`, 'muted', 'This pull request is still a draft.');
    case 'changes_since_review':
      return active(`${pr} Open · Updated Since Last Run`, 'info', 'New code was pushed after the review, so that review no longer covers it.');
    case 'pr_unreviewed':
      return active(`${pr} Open · Not the Reviewed Code`, 'warn', 'The open pull request is not the code this run reviewed.');
    case 'pr_open':
      return active(`${pr} Open`, 'muted', 'Open on GitHub with no Studio run recorded for it.');
    default:
      // Same rule as the server's needsEyeCount: a fix pushed after the failed run is shown calmly.
      if (run.board?.pr && run.board.codeUpdatedSinceRun) {
        return active(`${pr} Open · Updated Since Last Run`, 'info', 'New code was pushed after this run stopped, so its result no longer describes the pull request.');
      }
      // Over 14 days old: the server leaves it out of needsEyeCount too.
      if (run.board?.stale === true) return active('Older unresolved', 'muted', plainIssue(run));
      return { kind: 'needs-attention', label: 'Needs Your Eye', tone: 'warn', summary: plainIssue(run) };
  }
}

// May the Board offer to merge this card? Only when the server proved every gate and the exact commit is known. The server
// checks everything again before it merges.
export function canMergeBoardItem(item: BoardItem): boolean {
  const board = item.run?.board;
  const head = board?.pr?.headRefOid;
  return item.kind === 'ready-to-merge'
    && board?.status === 'ready'
    && board.mergeReadiness?.eligible === true
    && item.prNumber !== null && Number.isSafeInteger(item.prNumber) && item.prNumber > 0
    && typeof head === 'string' && /^[0-9a-f]{40}$/i.test(head);
}

const PASSED_STATUSES: ReadonlyMap<string, string> = new Map([
  ['passed_local', 'Checks and review passed on this machine. No pull request is recorded yet.'],
  ['pr_unverified', 'Review passed, but GitHub could not confirm the pull request right now.'],
  ['pr_not_open', 'Review passed, but its pull request is not open on GitHub.'],
  ['ready', 'Checks and review passed.'],
]);

// Dismissing a card does not change what its run achieved, so passed work is never described as a failure.
function dismissedSummary(run: BoardRun): string {
  const passed = PASSED_STATUSES.get(run.board.originalStatus ?? '');
  if (run.verdict !== 'PASS' && passed === undefined) return plainIssue(run);
  return plain(run.learning?.what) || (passed ?? 'Checks and review passed.');
}

function pastFace(run: BoardRun): Face {
  const board = run.board;
  if (board?.mode === 'dismissed' || board?.dismissed === true) return { kind: 'past', label: 'Dismissed', tone: 'muted', summary: dismissedSummary(run) };
  const learned = plain(run.learning?.what);
  const summary = (fallback: string) => (run.verdict === 'PASS' && learned ? learned : fallback);
  const past = (label: string, tone: Tone, fallback: string): Face => ({ kind: 'past', label, tone, summary: summary(fallback) });
  // The server also marks a failure resolved when its local branch is simply gone. That proves no later success, so it
  // falls through to the neutral "Branch no longer local" card.
  if (board?.resolved && board.verifiedMerge) return past(text(board.resolvedLabel) || 'Resolved', 'ok', 'This run stopped before passing; its branch was merged later.');
  if (board?.resolved && board.mode === 'superseded') return past(text(board.resolvedLabel) || 'Resolved', 'ok', 'This run stopped before passing; the work on its branch passed or merged later.');
  if (board?.verifiedMerge) {
    const { number } = cardPr(run);
    return past(number === null ? 'Merged' : `Merged (PR #${number})`, 'ok', 'Merged, with proof from Git or GitHub.');
  }
  if (board?.closedReason === 'pr_closed') return past('Closed without merge', 'muted', 'The pull request was closed without merging.');
  if (board?.mergedAfterReview === true || board?.status === 'merged_unverified') {
    const { number } = cardPr(run);
    // Not past(): its learning card would replace this warning.
    return {
      kind: 'past',
      label: number === null ? 'Merged · Changed after review' : `PR #${number} Merged · Changed after review`,
      tone: 'warn',
      summary: 'This pull request merged on GitHub with a different commit than the one Studio reviewed.',
    };
  }
  if (board?.closedReason === 'merged') return past('Closed · Merge not verified', 'muted', 'The branch looks merged, but this exact run could not be matched to it.');
  if (board?.mode === 'closed') return past('Branch no longer local', 'muted', 'The branch is no longer on this machine. No merge was confirmed.');
  if (board?.mode === 'superseded') return past('Older attempt', 'muted', 'A newer run exists on this branch.');
  return past('Paused', 'muted', plainIssue(run));
}

function boardItem(run: BoardRun, face: Face): BoardItem {
  const pr = run.board?.pr ?? null;
  const shown = cardPr(run);
  const branch = text(run.branch) || null;
  // Never trimmed: the server compares run keys exactly.
  const serverKey = typeof run.board?.runKey === 'string' && run.board.runKey.length > 0 ? run.board.runKey : '';
  return {
    key: serverKey || (run.board?.kind === 'pr' ? `pr|${pr?.url || run.pr_url || run.branch || ''}` : `${run.branch ?? ''}|${run.timestamp ?? ''}`),
    ...face,
    title: runTitle(run),
    branch,
    prNumber: shown.number,
    prUrl: shown.url,
    timestamp: text(run.timestamp) || null,
    run,
  };
}

export type BoardInput = Partial<Pick<ProjectState, 'activeRuns' | 'historyRuns' | 'boardSummary' | 'cycles' | 'activeTask' | 'futureTasks' | 'queue' | 'job'>>;

const PRESENT_ORDER: Record<BoardItem['kind'], number> = { running: 0, 'needs-attention': 1, 'ready-to-merge': 2, active: 3, past: 4 };

export function bucketBoardRuns(state: BoardInput | null | undefined): BoardBuckets {
  const present = listOf(state?.activeRuns).map((run) => boardItem(run, presentFace(run)));
  const job = state?.job;
  if (job?.status === 'running') {
    present.push({
      key: `job|${job.jobId}`,
      kind: 'running',
      title: job.mode === 'plan-review' ? 'Plan review in progress' : 'Run in progress',
      label: 'Running',
      tone: 'info',
      summary: job.stopping ? 'Stopping safely now.' : 'Working now. No result is recorded yet.',
      branch: text(job.branch) || null,
      prNumber: null,
      prUrl: null,
      timestamp: text(job.startedAt) || null,
      run: null,
    });
  }
  present.sort((a, b) => PRESENT_ORDER[a.kind] - PRESENT_ORDER[b.kind]);

  const future: FutureItem[] = [];
  const cycles = listOf(state?.cycles?.cycles).filter((c) => c.status === 'active');
  const cycle = cycles.find((c) => c.id === state?.cycles?.activeCycleId) ?? cycles[0];
  if (plain(cycle?.northStar)) future.push({ key: 'north-star', kind: 'north-star', title: plain(cycle?.northStar), summary: plain(cycle?.cycleTitle) || 'Current cycle' });
  else if (cycle) future.push({ key: 'cycle', kind: 'cycle', title: plain(cycle.cycleTitle) || 'Current cycle', summary: 'Current cycle, no North Star set yet' });
  if (plain(state?.activeTask)) future.push({ key: 'next-priority', kind: 'next-priority', title: plain(state?.activeTask), summary: 'Next priority' });
  listOf(state?.futureTasks?.open).forEach((task, i) => {
    if (plain(task)) future.push({ key: `planned|${i}`, kind: 'planned', title: plain(task), summary: 'Planned, not started' });
  });
  // A new cycle starts with the active task as its first weekly item, so a title already listed above is not repeated.
  const listed = new Set(future.filter((item) => item.kind === 'next-priority' || item.kind === 'planned').map((item) => item.title));
  listOf(cycle?.weeks).forEach((week, w) => {
    listOf(week.items).forEach((item, i) => {
      const title = plain(item.title);
      if (item.done || !title || listed.has(title)) return;
      future.push({ key: `cycle|${w}|${i}`, kind: 'planned', title, summary: `Planned for ${plain(week.label) || 'this cycle'}` });
    });
  });
  for (const item of listOf(state?.queue?.pending)) {
    future.push({
      key: `queued|${item.file}`,
      kind: 'queued',
      title: plain(item.title) || item.file,
      summary: item.eligible ? 'Waiting in the queue' : 'In the queue, but not ready to run yet',
    });
  }

  const past = listOf(state?.historyRuns).map((run) => boardItem(run, pastFace(run)));
  const count = (kind: BoardKind) => present.filter((item) => item.kind === kind).length;
  return {
    present,
    future,
    past,
    counts: {
      running: count('running'),
      needsAttention: count('needs-attention'),
      readyToMerge: count('ready-to-merge'),
      active: count('active'),
      planned: future.filter((item) => item.kind === 'planned' || item.kind === 'queued').length,
      // The server sends only the newest history items but counts all of them.
      past: Math.max(past.length, finite(state?.boardSummary?.historyCount) ?? 0),
    },
  };
}

// ── Dismissed cards ──

// The server never dismisses parked stashes or open pull requests. Until GitHub has answered, an open pull request may
// still be unknown, so nothing is offered.
export function canDismissBoardItem(item: BoardItem, checkingGithub = false): boolean {
  const board = item.run?.board;
  return !checkingGithub && item.kind !== 'running' && typeof board?.runKey === 'string' && board.runKey.length > 0 && board.dismissable === true;
}

export function dismissedBoardItems(runs: readonly BoardRun[] | null | undefined): BoardItem[] {
  return listOf(runs).map((run) => boardItem(run, pastFace(run)));
}

const utf8Bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

// Splits keys into dismiss requests within the server's limits (100 keys, 64 KiB body). Keys are kept exactly as they
// are, without repeats. A single key over the byte limit still gets a request of its own.
export function chunkDismissKeys(keys: readonly string[], maxCount = 100, maxUtf8Bytes = 48 * 1024): string[][] {
  const emptyBytes = utf8Bytes({ keys: [] });
  const chunks: string[][] = [];
  let chunk: string[] = [];
  let bytes = emptyBytes;
  for (const key of new Set(keys)) {
    if (typeof key !== 'string' || key.length === 0) continue;
    const keyBytes = utf8Bytes(key);
    // The 1 is the comma before every key but the first.
    if (chunk.length > 0 && (chunk.length >= maxCount || bytes + 1 + keyBytes > maxUtf8Bytes)) {
      chunks.push(chunk);
      chunk = [];
      bytes = emptyBytes;
    }
    bytes += keyBytes + (chunk.length > 0 ? 1 : 0);
    chunk.push(key);
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

const ORPHAN_REASONS: ReadonlyMap<string, string> = new Map([
  ['protected_active', 'Now has an open pull request or parked stash'],
  ['closed_or_superseded', 'Branch already merged, closed, or superseded'],
]);

// Never falls back to the key, which can be a bare hash.
export function orphanDismissedLabel(orphan: OrphanDismissedRun): string {
  const name = plain(orphan.title) || text(orphan.branch);
  const reason = ORPHAN_REASONS.get(orphan.reason) ?? 'Older dismissed item (no longer on the board)';
  return name ? `${name} · ${reason}` : reason;
}

// ── Finished runs and plan approval ──

export const cleanupUnconfirmed = (job: Pick<Job, 'cleanupWarning' | 'forcedKill'> | null): boolean => Boolean(job && (job.cleanupWarning || job.forcedKill));

// A finished run that failed, was stopped, or may have left something running. The board is never "all clear" after one.
export function endedUnclean(job: Pick<Job, 'status' | 'cancelled' | 'cleanupWarning' | 'forcedKill'> | null): boolean {
  return job !== null && job.status !== 'running' && (job.status !== 'done' || job.cancelled || cleanupUnconfirmed(job));
}

export interface PlanApproval {
  eligible: boolean;
  label: string;
  tone: Tone;
}

export type PlanApprovalInput = Pick<PlanReviewSummary, 'verdict' | 'branch' | 'criteriaCount' | 'briefHashMatches' | 'rubricEligibleBase'>;

// Same rules as readPlanReviewSummary in lib/studio.mjs, plus the branch check it leaves to the UI: an approval counts
// only for this exact brief, on the branch the run would really use, with an acceptance checklist.
export function evaluatePlanApproval(review: PlanApprovalInput | null | undefined, expectedBranch: string | null | undefined): PlanApproval {
  const not = (label: string, tone: Tone = 'warn'): PlanApproval => ({ eligible: false, label, tone });
  if (!review) return not('Not checked yet', 'muted');
  if (!review.briefHashMatches) return not('Brief changed since its check');
  const verdict = review.verdict?.toUpperCase();
  if (verdict === 'REVISE') return not('Changes requested');
  if (verdict !== 'APPROVE') return not('Did not finish');
  if (expectedBranch && review.branch !== expectedBranch) return not('Approved for another branch');
  if (!review.rubricEligibleBase || !(review.criteriaCount > 0)) return not('Approved (no acceptance checklist)');
  return { eligible: true, label: 'Approved', tone: 'ok' };
}

// While a finished run is being read back, the saved review on screen may be the one from before it: judge nothing yet.
export function currentPlanApproval(review: PlanApprovalInput | null | undefined, expectedBranch: string | null | undefined, refreshing: boolean): PlanApproval {
  return refreshing ? { eligible: false, label: 'Reading the saved result', tone: 'muted' } : evaluatePlanApproval(review, expectedBranch);
}

// ── Kaizen ──

export interface ConfidenceBadge {
  label: 'Supported (10+)' | 'Early Sample (<10)';
  tone: 'ok' | 'warn';
}

const CONFIDENCE_MIN_RUNS = 10;

// "Supported" needs real support: a tier and a run count that disagree fall back to the cautious label.
export function confidenceBadge(tier: string | null | undefined, runs: number | null | undefined): ConfidenceBadge {
  const n = finite(runs);
  const supported = tier ? tier === 'supported' && (n === null || n >= CONFIDENCE_MIN_RUNS) : n !== null && n >= CONFIDENCE_MIN_RUNS;
  return supported ? { label: 'Supported (10+)', tone: 'ok' } : { label: 'Early Sample (<10)', tone: 'warn' };
}

// "claude-opus-5-6" → "Claude Opus 5.6", "gpt-6.3-astra" → "GPT-6.3 Astra". An unfamiliar identifier is never shown raw.
export function formatKaizenModelName(slug: string): string {
  const name = text(slug);
  if (!name || name === '(not recorded)') return 'Model not recorded';
  const claude = /^claude-(opus|sonnet|fable|haiku)-(\d+)(?:[-.](\d{1,2}))?$/i.exec(name);
  if (claude) return `Claude ${claude[1][0].toUpperCase()}${claude[1].slice(1).toLowerCase()} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
  const gpt = /^gpt-(\d+(?:\.\d+)?)-([a-z0-9-]+)$/i.exec(name);
  if (gpt) {
    const suffix = gpt[2].split('-').map((p) => (/^[a-z]/i.test(p) ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p)).join(' ');
    return `GPT-${gpt[1]} ${suffix}`;
  }
  return /\s/.test(name) ? name : 'Custom model';
}

// `recent_pct` covers every run after the baseline, not the newest ones. When it is not lower, the drop happened somewhere
// inside the period, so the wording claims neither a recovery nor a current rate.
export function plainCusumSummary(alert: JsonObject): string {
  const baseline = finite(alert.baseline_pct);
  const recent = finite(alert.recent_pct);
  const runs = finite(alert.runs) ?? 'recorded';
  if (baseline === null || recent === null) return 'A shift in first-try approvals was flagged — open Developer View for details.';
  if (recent < baseline) return `First-try approvals fell from a ${baseline}% baseline to ${recent}% across the rest of the ${runs} runs.`;
  return `A drop in first-try approvals was flagged during the ${runs} runs (aggregate ${recent}% after the ${baseline}% baseline — open Developer View for when it triggered).`;
}

// Reads the alert lines that seatDrift in lib/kaizen.mjs writes.
export function plainDriftAlert(raw: string): { heading: string; body: string } {
  const unknown = 'Recent performance shifted compared with earlier runs — open Developer View for details.';
  const alert = /^(builder|reviewer) \((\(not recorded\)|[^)]*)\):\s*(.+)$/.exec(text(raw));
  if (!alert) return { heading: 'Crew pace shifted', body: unknown };
  const [, seat, model, detail] = alert;
  const heading = `${seat === 'builder' ? 'Builder' : 'Reviewer'} · ${formatKaizenModelName(model)}`;
  const rate = /^whole-run Round-1 pass rate dropped (\d+%) → (\d+%)/.exec(detail);
  if (rate) return { heading, body: `First-try approvals dropped from ${rate[1]} to ${rate[2]} compared with earlier runs.` };
  const time = /^end-to-end median duration jumped ([^→]+?) → (.+)$/.exec(detail);
  if (time) return { heading, body: `Typical run time jumped from ${time[1].trim()} to ${time[2].trim()}.` };
  return { heading, body: unknown };
}

export interface UpkeepLine {
  plain: string;
  dev: string;
  badge: string;
  tone: 'ok' | 'warn' | '';
}

// Stale files are found through Git, and an unavailable history reports none. So "Healthy" never says "up to date".
export function plainUpkeepSummary(pruneCheck: JsonObject, milestoneAudit: JsonObject): { rules: UpkeepLine; audit: UpkeepLine } {
  const size = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
  const lines = finite(pruneCheck.layer1_lines);
  const limit = finite(pruneCheck.layer1_limit);
  const stale = size(pruneCheck.stale_custom_files);
  const unverified = size(pruneCheck.unverified_custom_files);
  const warnings = size(pruneCheck.warnings);
  const rulesFace = (): Omit<UpkeepLine, 'dev'> => {
    if (warnings > 0) return { badge: 'Needs a check', tone: 'warn', plain: 'Some project rule files could not be read cleanly — open Developer View for details.' };
    if (lines !== null && limit !== null && lines > limit) {
      return { badge: 'Over budget', tone: 'warn', plain: 'Your core project rules have grown past their compact size target — trim older notes to keep AI context sharp.' };
    }
    if (stale > 0 || unverified > 0) {
      const plain = stale > 0 && unverified > 0 ? 'Some custom rule files have not been refreshed in a while, and some are missing renewal info.'
        : stale > 0 ? 'Some custom rule files have not been refreshed in a while — worth a quick check.'
          : 'Some custom rule files are missing renewal info — worth a quick check.';
      return { badge: 'Worth a look', tone: 'warn', plain };
    }
    if (lines === null) return { badge: 'Not known', tone: '', plain: 'Core project rules could not be checked for this project.' };
    return { badge: 'Healthy', tone: 'ok', plain: 'Core project rules are within their compact size target (no stale-file or reading issues reported).' };
  };
  const extras = [
    stale > 0 ? `, ${stale} stale custom file(s)` : '',
    unverified > 0 ? `, ${unverified} custom file(s) missing renewal info` : '',
    warnings > 0 ? `, ${warnings} warning(s)` : '',
  ].join('');

  const commits = finite(milestoneAudit.commits);
  const auditFace = (): Omit<UpkeepLine, 'dev'> => {
    if (milestoneAudit.due === true) return { badge: 'Audit due', tone: 'warn', plain: 'Enough changes have piled up for a full whole-project audit before shipping more features.' };
    if (commits !== null) return { badge: 'On track', tone: 'ok', plain: 'On track — no whole-project audit is due yet.' };
    return { badge: 'Not known', tone: '', plain: 'Commit history could not be checked for the next whole-project audit.' };
  };
  return {
    rules: { ...rulesFace(), dev: `Core rules use ${lines ?? '—'} of ${limit ?? '—'} lines${extras}.` },
    audit: {
      ...auditFace(),
      dev: commits !== null ? `${commits} of ${finite(milestoneAudit.threshold) ?? '—'} commits toward the next whole-project audit.`
        : 'Commit history could not be checked toward the next whole-project audit.',
    },
  };
}

// ── PR playback ──

export interface PlaybackNode {
  id: string;
  num: string;
  key: string;
  title: string;
  status: SpineStep['status'];
  tone: Tone;
  detail: string;
}

export interface RoundStep {
  round: number | null;
  maxRounds: number | null;
  stage: string;
  outcome: string;
  tone: Tone;
  summary: string;
  duration: string;
  timestamp: string | null;
}

export interface PlaybackSummary {
  nodes: PlaybackNode[];
  activeStandbyIds: string[];
  hasRoundHistory: boolean;
  roundHistoryNote: string | null;
  rounds: RoundStep[];
}

const NODE_TONE: Record<SpineStep['status'], Tone> = { completed: 'ok', blocked: 'err', pending: 'info', skipped: 'muted', unrecorded: 'muted' };

// Trigger names, recorded (standbyTriggers in lib/studio-telemetry.mjs) or live (LIVE_STANDBY_TRIGGERS in lib/runner.mjs)
// → STANDBY_SAFEGUARDS ids. `plan_review_revise` is left out on purpose: it fires on a single REVISE, while the loop
// breaker is about repeated ones.
const SAFEGUARD_BY_TRIGGER: ReadonlyMap<string, string> = new Map([
  ['round2_retry', 'round2_retry'],
  ['watchdog', 'watchdog'],
  ['git_tamper', 'git_tamper'],
  ['reviewer_tamper', 'reviewer_guard'],
  ['policy_refusal', 'reviewer_guard'],
  ['hidden_file_guard', 'hidden_file_guard'],
  ['radar_v2', 'radar_v2'],
  ['test_count_guard', 'radar_v2'],
  ['push_guard', 'push_guard'],
  ['secret_guard', 'secret_guard'],
]);

const STAGE_LABELS: ReadonlyMap<string, string> = new Map([
  ['pre_build', 'Before the build'],
  ['builder', 'Builder'],
  ['local_verification', 'Local checks and tests'],
  ['radar', 'Test-skip and test-count guards'],
  ['pre_review', 'Before the review'],
  ['reviewer', 'Reviewer'],
]);

function roundStep(attempt: PlaybackItem['attempts'][number]): RoundStep {
  const stage = STAGE_LABELS.get(text(attempt.stage)) ?? 'Stage not recorded';
  const outcome = text(attempt.outcome) || 'Not recorded';
  const passed = outcome === 'PASS';
  const stopped = outcome === 'FAIL' ? 'sent this round back' : outcome === 'ERROR' ? 'stopped on an error' : 'has no clear result recorded';
  return {
    round: finite(attempt.attempt),
    maxRounds: finite(attempt.max_rounds),
    stage,
    outcome,
    tone: passed ? 'ok' : outcome === 'FAIL' ? 'warn' : outcome === 'ERROR' ? 'err' : 'muted',
    summary: passed ? `${stage}: passed` : `${stage}: ${stopped}`,
    duration: fmtDuration(finite(attempt.duration_ms)),
    timestamp: text(attempt.timestamp) || null,
  };
}

// Same default as DEFAULT_MAX_REVISE in lib/plan-review.mjs. Saved reviews do not record a custom limit.
const PLAN_REVISE_LIMIT = 3;

// Index of the first plan review that reached the limit, or -1. Once reached it stays reached, whatever a later forced
// review says. The server counts every brief on the branch (`branch_revise_streak`), so a run's own reviews are counted
// here only when that field is absent: consecutive REVISE verdicts per branch, reset by an APPROVE. Other verdicts
// neither count nor reset. A null streak means the server could not tell, so it never fires.
function firstPlanReviseLimitIndex(reviews: readonly JsonObject[] | null | undefined): number {
  const localStreaks = new Map<string, number>();
  return listOf(reviews).findIndex((review) => {
    const revise = review.verdict === 'REVISE';
    if (review.branch_revise_streak !== undefined) return revise && (finite(review.branch_revise_streak) ?? 0) >= PLAN_REVISE_LIMIT;
    const branch = text(review.branch);
    if (!branch) return false;
    if (revise) localStreaks.set(branch, (localStreaks.get(branch) ?? 0) + 1);
    else if (review.verdict === 'APPROVE') localStreaks.set(branch, 0);
    return revise && (localStreaks.get(branch) ?? 0) >= PLAN_REVISE_LIMIT;
  });
}

const planReviseLimitReached = (reviews: PlaybackItem['plan_reviews'] | null | undefined): boolean => firstPlanReviseLimitIndex(reviews) !== -1;

export function summarizePlaybackItem(item: Partial<PlaybackItem> | null | undefined): PlaybackSummary {
  const steps = new Map(listOf(item?.spine_nodes).map((step) => [step.id, step]));
  const nodes = BLUEPRINT_SPINE_ANATOMY.map(({ id, num, key, title }): PlaybackNode => {
    const step = steps.get(id);
    const status = step && Object.hasOwn(NODE_TONE, step.status) ? step.status : 'unrecorded';
    return { id, num, key, title, status, tone: NODE_TONE[status], detail: text(step?.detail) || 'Not recorded' };
  });

  const fired = new Set(listOf(item?.standby_triggered).map((trigger) => SAFEGUARD_BY_TRIGGER.get(trigger)));
  if (item?.verdict === 'BUILDER_GIT_TAMPER') fired.add('git_tamper');
  if (planReviseLimitReached(item?.plan_reviews)) fired.add('plan_review_loop');

  const hasRoundHistory = item?.has_round_history === true;
  return {
    nodes,
    activeStandbyIds: STANDBY_SAFEGUARDS.map((s) => s.id).filter((id) => fired.has(id)),
    hasRoundHistory,
    // Partial history keeps the server's own note, such as "Only 1 of 2 rounds recorded".
    roundHistoryNote: hasRoundHistory ? text(item?.round_history_note) || null : ROUND_HISTORY_MISSING_NOTE,
    rounds: hasRoundHistory ? listOf(item?.attempts).map(roundStep) : [],
  };
}

// ── Playback replay ──

// One entry per step of playbackSteps in views/LiveEngineView.tsx, in the same order. `index` counts within its own kind.
export type ReplayStepDescriptor =
  | { kind: 'station'; nodeId: string }
  | { kind: 'plan_review' | 'round'; nodeId: string; index: number };

export interface ReplayNodeFace {
  state: 'passed' | 'blocked' | 'waiting' | 'skipped' | 'unrecorded' | 'active';
  // Shown instead of the state's usual label.
  label?: string;
  detail: string;
}

export interface ReplayDisclosures {
  showNeedsHumanBadge: boolean;
  showRoundHistoryNote: boolean;
}

// Every function accepts any step number and clamps it to the recorded steps.
export interface PlaybackReplay {
  steps: ReplayStepDescriptor[];
  firedIdsAt: (i: number) => string[];
  newlyFiredIdsAt: (i: number) => string[];
  facesAt: (i: number) => Map<string, ReplayNodeFace>;
  disclosuresAt: (i: number) => ReplayDisclosures;
}

type Attempt = PlaybackItem['attempts'][number];

// Same evidence rules as standbyTriggers and STAGE_NODE in lib/studio-telemetry.mjs.
const WATCHDOG_ISSUE_RE = /^(?:builder|reviewer|local verification) (?:timed out|watchdog cleanup failed)|^(?:working tree changed during|incomplete tamper snapshot).* AND watchdog could not confirm/i;
const HIDDEN_FILE_ISSUE_RE = /^hidden tracked-file guard blocked/i;
const RADAR_ISSUE_RE = /^(?:test-skip radar|test-count guard) blocked/i;
// Guards that run after the Builder finished, although the journal files them under the builder stage.
const POST_BUILD_GUARDS: ReadonlySet<unknown> = new Set(['HIDDEN_FILE_GUARD', 'LOCK_TESTS_ERROR', 'LOCKED_TESTS_MODIFIED']);
const STAGE_NODE: ReadonlyMap<unknown, string> = new Map([
  ['pre_build', '04'], ['builder', '04'], ['local_verification', '05'], ['radar', '05'], ['pre_review', '06'], ['reviewer', '06'],
]);
const roundNodeId = (attempt: Attempt): string => (
  attempt.stage === 'builder' && POST_BUILD_GUARDS.has(attempt.reason_code) ? '05' : STAGE_NODE.get(attempt.stage) ?? '04'
);

// Safeguards one round's own record proves. The checks are independent: one round can prove several.
function attemptSafeguards(attempt: Attempt, index: number): string[] {
  // Matched untrimmed, as the server does: a round must not prove a safeguard that the server did not see in it.
  const code = String(attempt.reason_code ?? '');
  const issue = String(attempt.issue ?? '');
  const round = attempt.attempt === null ? NaN : Number(attempt.attempt);
  const proof: [string, boolean][] = [
    ['round2_retry', Number.isFinite(round) ? round >= 2 : index >= 1],
    ['watchdog', /^WATCHDOG_CLEANUP_FAILED$|_TIMEOUT$/.test(code) || WATCHDOG_ISSUE_RE.test(issue)],
    ['reviewer_guard', /^REVIEWER_TAMPER$|^REVIEWER_POLICY_REFUSAL$/.test(code)],
    ['hidden_file_guard', code === 'HIDDEN_FILE_GUARD' || HIDDEN_FILE_ISSUE_RE.test(issue)],
    ['radar_v2', /^TEST_SKIP_RADAR$|^TEST_COUNT_GUARD$/.test(code) || RADAR_ISSUE_RE.test(issue)],
    ['git_tamper', code === 'BUILDER_GIT_TAMPER'],
    ['secret_guard', code === 'SECRET_GUARD_BLOCKED'],
  ];
  return proof.filter(([, proven]) => proven).map(([id]) => id);
}

// The station that shows a safeguard which fired although no single plan review or round proves when.
function fallbackStation(id: string, nodes: readonly PlaybackNode[]): string {
  const statusOf = (nodeId: string) => nodes.find((node) => node.id === nodeId)?.status;
  const usual = (): string => {
    switch (id) {
      case 'plan_review_loop': return '02';
      case 'radar_v2': return '05';
      case 'reviewer_guard': return '06';
      case 'watchdog': return ['06', '05', '04'].find((nodeId) => statusOf(nodeId) === 'blocked') ?? '04';
      // Local checks passed and the commit step stopped: the guard fired after the review.
      case 'hidden_file_guard': return statusOf('05') === 'completed' && statusOf('08') === 'blocked' ? '08' : '05';
      case 'push_guard': return '08';
      case 'secret_guard': return statusOf('08') === 'skipped' ? '05' : '08';
      default: return '04';
    }
  };
  const station = usual();
  if (statusOf(station) !== 'skipped') return station;
  // Nothing can fire at a station that never ran.
  return nodes.find((node) => node.status === 'blocked')?.id
    ?? nodes.filter((node) => node.id <= '07' && node.status !== 'skipped').at(-1)?.id
    ?? '07';
}

const REPLAY_STATE: Record<SpineStep['status'], ReplayNodeFace['state']> = {
  completed: 'passed', blocked: 'blocked', pending: 'waiting', skipped: 'skipped', unrecorded: 'unrecorded',
};
const NOT_REACHED: ReplayNodeFace = { state: 'waiting', detail: 'Not reached yet in this replay.' };

// Station 09 covers both the merge and the local sync. GitHub proves only the merge, and no receipt records a sync.
function recordedReplayFace(item: PlaybackItem, node: PlaybackNode): ReplayNodeFace {
  const state = REPLAY_STATE[node.status];
  if (node.id === '09' && item.linked_pr?.merged_after_review === true) {
    return { state, label: 'Merged · Changed after review', detail: 'Merged on GitHub with a different commit than Studio reviewed.' };
  }
  return node.id === '09' && item.linked_pr?.pr_state === 'MERGED'
    ? { state, label: 'Merged', detail: 'Merged on GitHub (local Sync not verified from logs).' }
    : { state, detail: node.detail };
}

function planReviewFace(verdict: unknown): ReplayNodeFace {
  if (verdict === 'APPROVE') return { state: 'passed', detail: 'This plan review approved the plan.' };
  if (verdict === 'REVISE') return { state: 'blocked', label: 'Changes requested', detail: 'This plan review asked for changes.' };
  return { state: 'unrecorded', detail: 'This plan review has no clear result.' };
}

// Replays a recorded run step by step. Each step shows only what the record proves up to that point, and the last step
// equals the full `summary`, which must come from summarizePlaybackItem(item).
export function buildPlaybackReplay(item: PlaybackItem, summary: PlaybackSummary): PlaybackReplay {
  const reviews = listOf(item.plan_reviews);
  const attempts = listOf(item.attempts).slice(0, summary.rounds.length);
  const steps = summary.nodes.flatMap(({ id }): ReplayStepDescriptor[] => {
    const station: ReplayStepDescriptor = { kind: 'station', nodeId: id };
    if (id === '02') return [station, ...reviews.map((_, index): ReplayStepDescriptor => ({ kind: 'plan_review', nodeId: '02', index }))];
    if (id === '03') return [station, ...attempts.map((attempt, index): ReplayStepDescriptor => ({ kind: 'round', nodeId: roundNodeId(attempt), index }))];
    return [station];
  });
  const lastStep = steps.length - 1;
  const clamp = (i: number): number => (Number.isNaN(i) ? 0 : Math.min(lastStep, Math.max(0, Math.trunc(i))));
  const stationStep = (nodeId: string): number => steps.findIndex((step) => step.kind === 'station' && step.nodeId === nodeId);
  const entryStep = (kind: 'plan_review' | 'round', index: number): number => steps.findIndex((step) => step.kind === kind && step.index === index);

  // Safeguard id → the one step where it fires.
  const firstStep = new Map<string, number>();
  const place = (id: string, step: number): void => {
    if (summary.activeStandbyIds.includes(id) && !firstStep.has(id)) firstStep.set(id, step);
  };
  const limitIndex = firstPlanReviseLimitIndex(reviews);
  if (limitIndex !== -1) place('plan_review_loop', entryStep('plan_review', limitIndex));
  attempts.forEach((attempt, index) => {
    for (const id of attemptSafeguards(attempt, index)) place(id, entryStep('round', index));
  });
  for (const id of summary.activeStandbyIds) place(id, stationStep(fallbackStation(id, summary.nodes)));
  const idsWhere = (match: (step: number) => boolean): string[] => STANDBY_SAFEGUARDS.map((s) => s.id).filter((id) => {
    const step = firstStep.get(id);
    return step !== undefined && match(step);
  });

  const recorded = new Map(summary.nodes.map((node) => [node.id, recordedReplayFace(item, node)]));
  const facesAt = (i: number): Map<string, ReplayNodeFace> => {
    const faces = new Map(summary.nodes.map(({ id }): [string, ReplayNodeFace] => [id, { ...NOT_REACHED }]));
    for (const step of steps.slice(0, clamp(i) + 1)) {
      if (step.kind === 'round') {
        const { outcome, summary: result } = summary.rounds[step.index];
        const state = outcome === 'PASS' ? 'passed' : outcome === 'FAIL' || outcome === 'ERROR' ? 'blocked' : 'unrecorded';
        for (const id of ['04', '05', '06']) {
          faces.set(id, id < step.nodeId ? { state: 'passed', detail: 'Finished earlier in this round.' }
            : id === step.nodeId ? { state, detail: `${result}.` } : { ...NOT_REACHED });
        }
      } else if (step.kind === 'plan_review' && step.index < reviews.length - 1) {
        faces.set('02', planReviewFace(reviews[step.index].verdict));
      } else if (step.kind === 'station' && step.nodeId === '02' && reviews.length > 0) {
        faces.set('02', { state: 'active', label: 'Checking', detail: 'Checking recorded plan reviews.' });
      } else {
        faces.set(step.nodeId, { ...(recorded.get(step.nodeId) ?? NOT_REACHED) });
      }
    }
    return faces;
  };

  // The first step that proves the run stopped. Station 02 never does: a build may be forced past a rejected plan. A failed
  // round does only when its number equals the run's round count, because partial history may lack the rounds after it.
  const logbookStep = stationStep('07');
  const stopStep = (): number => {
    const blocked = summary.nodes.find((node) => node.id >= '03' && node.id <= '09' && node.status === 'blocked');
    if (blocked) return stationStep(blocked.id);
    const finalRound = attempts.map((attempt) => Number.isInteger(attempt.attempt) && Number(item.rounds) > 0
      && attempt.attempt === item.rounds && (attempt.outcome === 'FAIL' || attempt.outcome === 'ERROR')).lastIndexOf(true);
    return finalRound === -1 ? logbookStep : entryStep('round', finalRound);
  };
  const needsHumanStep = item.verdict === 'NEEDS_HUMAN' ? stopStep() : Infinity;
  const noteStep = summary.roundHistoryNote ? logbookStep : Infinity;

  return {
    steps,
    firedIdsAt: (i) => idsWhere((step) => step <= clamp(i)),
    newlyFiredIdsAt: (i) => idsWhere((step) => step === clamp(i)),
    facesAt,
    disclosuresAt: (i) => ({ showNeedsHumanBadge: clamp(i) >= needsHumanStep, showRoundHistoryNote: clamp(i) >= noteStep }),
  };
}

// Safeguards lit by the live pulse. Only a run that is really active lights any: a finished, quiet, or idle pulse lights none.
export function liveStandbyIds(
  live: Pick<LiveState, 'active' | 'standby_triggered' | 'verdict' | 'phase' | 'stale'> | null | undefined,
): string[] {
  if (!live || live.active !== true || live.stale || live.phase === 'idle') return [];
  const fired = new Set(listOf(live.standby_triggered).map((trigger) => SAFEGUARD_BY_TRIGGER.get(trigger)));
  if (live.verdict === 'BUILDER_GIT_TAMPER') fired.add('git_tamper');
  return STANDBY_SAFEGUARDS.map((s) => s.id).filter((id) => fired.has(id));
}

// ── Gear, risk lane, and pass badges ──

const GEAR_BADGES: ReadonlyMap<unknown, { label: string; tone: Tone }> = new Map([
  ['gear1', { label: 'Gear 1 · Single Run', tone: 'info' }],
  ['gear2', { label: 'Gear 2 · Queue', tone: 'info' }],
  ['gear3', { label: 'Gear 3 · Mission', tone: 'info' }],
]);
const LANE_BADGES: ReadonlyMap<unknown, { label: string; tone: Tone }> = new Map([
  ['green', { label: 'Green Lane', tone: 'ok' }],
  ['yellow', { label: 'Yellow Lane', tone: 'warn' }],
  ['red', { label: 'Red Lane', tone: 'err' }],
]);

// Null means "not recorded", so no badge is shown.
export const gearBadge = (gear: unknown): { label: string; tone: Tone } | null => GEAR_BADGES.get(gear) ?? null;
export const laneBadge = (lane: unknown): { label: string; tone: Tone } | null => LANE_BADGES.get(lane) ?? null;

export interface ExecutionGear {
  readonly id: 'adaptive' | LiveGear;
  readonly label: string;
  readonly short: string;
  readonly detail: string;
}

// The 4 ways work runs in Project 000. The CLI runner never records the first one, so it is never highlighted.
export const OS_EXECUTION_GEARS: readonly ExecutionGear[] = Object.freeze([
  Object.freeze<ExecutionGear>({
    id: 'adaptive', label: 'Adaptive Builder', short: 'Architect direct (chat)',
    detail: 'Boss-approved small edit executed directly in chat (Self-verified or Codex-reviewed; not logged by the CLI runner).',
  }),
  Object.freeze<ExecutionGear>({
    id: 'gear1', label: 'Gear 1 · Single Run', short: '1 brief · 1 PR',
    detail: 'One brief on one feature branch with SawStop checks and Codex diff review.',
  }),
  Object.freeze<ExecutionGear>({
    id: 'gear2', label: 'Gear 2 · Queue', short: 'Independent PRs',
    detail: 'Multiple independent briefs, each on its own fresh branch and PR.',
  }),
  Object.freeze<ExecutionGear>({
    id: 'gear3', label: 'Gear 3 · Mission', short: 'Linked chain',
    detail: 'Dependent bricks on one shared mission branch and one combined PR.',
  }),
]);

// The recorded gear of the run on screen, or null when nothing proves one. A selected run never borrows the live gear.
export function activeExecutionGear(
  item: Pick<PlaybackItem, 'gear'> | null | undefined,
  live: Pick<LiveState, 'active' | 'stale' | 'phase' | 'queue' | 'gear'> | null | undefined,
): LiveGear | null {
  const recorded = (gear: LiveGear | null | undefined): LiveGear | null => (gear && gearBadge(gear) ? gear : null);
  if (item) return recorded(item.gear);
  if (!live || live.stale || live.phase === 'idle' || (!live.active && live.queue !== null)) return null;
  return recorded(live.gear);
}

// A finished queue's summary pulse still carries its last brick's round, which says nothing about the queue.
export function passCounterLabel(
  live: Pick<LiveState, 'active' | 'queue' | 'phase' | 'stage' | 'round' | 'max_rounds'> | null | undefined,
): string | null {
  if (!live || (!live.active && live.queue !== null)) return null;
  const round = live.round;
  if (typeof round !== 'number' || !Number.isInteger(round) || round <= 0) return null;
  const max = live.max_rounds;
  const hasMax = typeof max === 'number' && Number.isInteger(max) && max > 0;
  const planning = live.phase === 'plan_audit' || (live.phase === 'needs_human' && live.stage === 'plan_audit');
  return `${planning ? 'Plan Pass' : 'Round'} ${round}${hasMax ? `/${max}` : ''}`;
}

// ── Wraps ──

// Same settle window as ACK_SETTLE_MS in lib/studio-settings.mjs: a run may be stamped moments before it is written.
const ACK_SETTLE_MS = 60_000;

export interface WrapAck {
  canAck: boolean;
  reason: string | null;
  timestamp: string | null;
}

export type WrapAckInput = Partial<Pick<WrapsResponse, 'incomplete' | 'read_errors_count' | 'latest_observed_at' | 'ack_timestamp'>>;

export function evaluateWrapAck(wraps: WrapAckInput | null | undefined, nowMs: number): WrapAck {
  const blocked = (reason: string): WrapAck => ({ canAck: false, reason, timestamp: null });
  if (!wraps) return blocked('The wrap has not loaded yet.');
  const errors = finite(wraps.read_errors_count) ?? 0;
  if (wraps.incomplete || errors > 0) {
    const what = errors > 0 ? plural(errors, 'project record') : 'Some project records';
    return blocked(`${what} could not be read, so this wrap may be missing something. Fix that before marking it as seen.`);
  }
  const latestMs = parseMs(wraps.latest_observed_at);
  if (latestMs === null) return blocked('There is no recorded activity to mark as seen yet.');
  // Written so that an unusable clock value also blocks.
  if (!(nowMs - latestMs >= ACK_SETTLE_MS)) return blocked('New activity landed less than a minute ago. Give it a moment to settle, then mark this wrap as seen.');
  // The server's own value covers only events that had settled when this wrap was taken. Null means none had, so
  // acknowledging the newest event could hide a neighbour this wrap never showed.
  const timestamp = wraps.ack_timestamp === undefined ? wraps.latest_observed_at : wraps.ack_timestamp;
  if (parseMs(timestamp) === null) return blocked('This wrap was taken while activity was still settling. Refresh it, then mark it as seen.');
  return { canAck: true, reason: null, timestamp: timestamp ?? null };
}

export const WRAP_ACK_DELTA_ONLY = 'Switch to "Since You Were Away" to review all unseen activity before marking it as seen.';

// Unseen activity can be older than 24 hours, so only the view that shows all of it may mark it as seen.
export function wrapAckForView(view: 'delta' | 'fullDay', ack: WrapAck | null): WrapAck | null {
  return view === 'delta' ? ack : { canAck: false, reason: WRAP_ACK_DELTA_ONLY, timestamp: null };
}

// ── Ghosts ──

export interface GhostBadge {
  code: string;
  label: string;
  tone: 'ok' | 'err' | 'warn' | 'muted';
  disclaimer: string;
}

// `disclaimer` states what replay is able to prove. It is not the result of this ghost; `label` is.
export function ghostBadgeState(spec: (Partial<Omit<GhostSpec, 'last_verdict'>> & { last_verdict?: string | null }) | null | undefined): GhostBadge {
  const badge = (code: string, label: string, tone: GhostBadge['tone']): GhostBadge => ({ code, label, tone, disclaimer: GHOST_REPLAY_DISCLAIMER });
  const verdict = spec?.last_verdict;
  // Replay verdicts are not saved yet, so a missing one does not mean that no replay ever ran.
  if (verdict === null || verdict === undefined) return badge('CAPTURED', 'Captured · Replay status not recorded', 'muted');
  switch (verdict) {
    case 'PROTECTED': return badge('PROTECTED', 'Protected', 'ok');
    case 'UNPROTECTED': return badge('UNPROTECTED', 'Unprotected', 'err');
    case 'DRIFTED': return badge('DRIFTED', 'Drifted', 'warn');
    default: return badge('UNKNOWN', 'Replay result not recognized', 'muted');
  }
}

// ── Model picker ──

export interface ModelOption {
  value: string | null;
  label: string;
}

export interface ModelSettingsView {
  options: ModelOption[];
  selected: string | null;
  architectLabel: string;
  architectNote: string;
  builderLabel: string;
  reviewerLabel: string;
  reviewerLocked: true;
  reviewerBadge: string;
  reviewerNote: string;
}

const FIXED_REVIEWER = 'gpt-6.3-astra';

const BUILDER_OPTIONS: readonly ModelOption[] = [
  { value: null, label: 'Project Default' },
  { value: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  { value: 'claude-opus-5-6', label: 'Opus 5.6' },
  { value: 'claude-fable-5-2', label: 'Fable 5.2' },
];

// Takes the `modelSettings` block of the project state, or a full settings reply.
export function describeModelSettings(modelSettings: { settings?: Partial<ModelSettings> | null } | null | undefined): ModelSettingsView {
  const selected = text(modelSettings?.settings?.modelBuild) || null;
  const options = BUILDER_OPTIONS.map((option) => ({ ...option }));
  // A saved model outside the presets is still what Launch uses, so the picker has to show it.
  if (!options.some((option) => option.value === selected)) options.push({ value: selected, label: `${selected} (saved)` });
  return {
    options,
    selected,
    architectLabel: 'Antigravity (Gemini)',
    architectNote: 'Plans and reviews briefs in chat before work starts.',
    builderLabel: 'Builder (Studio launches only)',
    reviewerLabel: FIXED_REVIEWER,
    reviewerLocked: true,
    reviewerBadge: 'Fixed in v3.0',
    reviewerNote: `Fixed to ${FIXED_REVIEWER} in Studio settings. A brief or environment override can still change the Reviewer at launch.`,
  };
}

export interface LaunchScope {
  // Set when the next batch would not simply use the single-brief Builder.
  queueNote: string | null;
  // The Reviewer the next single-brief launch really uses, when a brief or this computer overrides the fixed one.
  activeReviewer: string | null;
}

export interface LaunchCrews {
  crew?: Pick<Crew, 'reviewerSlug' | 'reviewerLabel' | 'reviewerSource'> | null;
  crewByGear?: { queue?: Pick<QueueCrew, 'batchSize' | 'mixed' | 'unverified' | 'builderLabel'> | null } | null;
}

// `builderLabel` is the Builder a single-brief launch uses, or null while that is not known.
export function describeLaunchScope(builderLabel: string | null, { crew, crewByGear }: LaunchCrews): LaunchScope {
  const queue = crewByGear?.queue;
  const queueDiffers = Boolean(queue && queue.batchSize > 0
    && (queue.mixed || queue.unverified || (builderLabel !== null && queue.builderLabel !== builderLabel)));
  const overridden = Boolean(crew && ((crew.reviewerSlug && crew.reviewerSlug !== FIXED_REVIEWER)
    || crew.reviewerSource === 'brief' || crew.reviewerSource === 'auto'));
  return {
    queueNote: queueDiffers ? 'Queued briefs pin their own models (see Developer View → Control Room).' : null,
    activeReviewer: overridden && crew ? crew.reviewerLabel : null,
  };
}
