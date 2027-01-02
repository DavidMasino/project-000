// Request and response shapes of the local Studio API (lib/studio.mjs). `null` always means "not recorded / unknown".

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export type Theme = 'light' | 'dark';
export type Gear = 'single' | 'queue' | 'mission';
export type KaizenWindow = '7d' | '30d' | 'all';
export type ReadStatus = 'ok' | 'missing' | 'error';

// ── Projects ──

export interface OsUpdate {
  cliVersion: string;
  repoVersion: string | null;
  updateAvailable: boolean;
  ahead: boolean;
  pendingReleases: { version: string; date: string; title: string; scope: string; highlights: string[] }[];
  hasTemplateUpdates: boolean;
  summary: string | null;
}

interface ProjectBase {
  id: string;
  name: string;
  path: string;
  branch: string | null;
  dirtyCount: number;
  statusOk: boolean;
  hasLogo: boolean;
  osVersion: string | null;
  hasWorkbook: boolean;
  runCount: number;
  passCount: number;
  failCount: number;
  lastVerdict: string | null;
  lastTimestamp: string | null;
  queuedCount: number;
  hasBuilderBrief: boolean;
  builderBriefBranch: string | null;
  builderBriefTitle: string | null;
  builderBriefSha256: string | null;
  builderBriefUnverifiable: boolean;
  briefClosedReason: string | null;
  osUpdate: OsUpdate;
  activeCount: number;
  needsEyeCount: number;
}

export interface ActiveCard {
  key: string;
  needsEye: boolean;
  ready: boolean;
  openPrKey: string;
  runKey?: string;
  stale?: boolean;
  dismissable?: boolean;
}

export interface ProjectSummary extends ProjectBase {
  readyCount: number;
  openPrCount: number;
  activeCards: ActiveCard[];
  githubStatus: GithubStatus;
  // A background GitHub check is under way, even when `githubStatus` still says 'ok' from the last one.
  githubRefreshing: boolean;
  runsStatus: ReadStatus;
  dismissedSettingsStatus: ReadStatus;
  // A fresh live pulse, which also covers runs that were not started from Studio.
  liveActive: boolean;
  runningJobId: string | null;
  runningMode: Job['mode'] | null;
  staleNeedsEyeCount?: number;
  dismissedCount?: number;
}

export interface ProjectDetail extends ProjectBase {
  headSha: string | null;
}

export interface ProjectsResponse {
  projects: ProjectSummary[];
  pickerSupported: boolean;
  registryError?: string;
}

export interface AddProjectResponse {
  project: ProjectSummary;
  projects: ProjectSummary[];
}

export interface RemoveProjectResponse {
  ok: true;
  projects: ProjectSummary[];
}

export type BrowseFolderResponse = { path: string; cancelled?: undefined } | { cancelled: true; path?: undefined };

// ── Git, GitHub, runs, board ──

export interface GitInfo {
  branch: string | null;
  headSha: string | null;
  dirtyCount: number;
  statusOk: boolean;
  baseBranch: string | null;
  localBranches: string[] | null;
  mergedBranches: string[] | null;
  atBaseBranches: string[] | null;
  branchShas: Record<string, { sha: string | null; committedAtMs: number | null }>;
  stashedBranches: string[] | null;
  hasOrigin: boolean;
}

export type GithubStatus = 'loading' | 'ok' | 'unavailable';

export interface GithubPr {
  number: number;
  headRefName: string;
  title: string;
  url: string;
  state: string;
  headRefOid: string;
  updatedAt: string;
  isDraft?: boolean;
  mergedAt?: string | null;
}

export interface GithubView {
  status: GithubStatus;
  openPrs: GithubPr[];
  closedPrs: GithubPr[];
  checkedAt: string | null;
  incompleteOpen: boolean;
  incompleteClosed: boolean;
  error: string | null;
  refreshing: boolean;
}

// One saved run receipt. Older receipts lack newer fields, so everything is optional.
export interface RunReceipt {
  run_id?: string | null;
  timestamp?: string | null;
  branch?: string | null;
  brief?: string | null;
  title?: string | null;
  verdict?: string | null;
  rounds?: number | null;
  max_rounds?: number | null;
  duration_ms?: number | null;
  issue?: string | null;
  commit_sha?: string | null;
  pr_url?: string | null;
  queue_id?: string | null;
  model_build?: string | null;
  model_review?: string | null;
  learning?: { what?: string | null; how?: string | null; why?: string | null; watch?: string | null } | null;
  [key: string]: unknown;
}

// Result of the GitHub CI checks of one pull request (evaluatePrChecks in lib/studio-gh.mjs).
export type PrCheckBucket = 'passed' | 'failed' | 'pending' | 'neutral' | 'unknown';
export type PrCheckStatus = 'passing' | 'failing' | 'pending' | 'none' | 'unknown';

export interface PrCheckItem {
  name: string;
  bucket: PrCheckBucket;
  state: string | null;
  url: string | null;
}

// The counts cover every check; `items` is capped by the server.
export interface PrChecks {
  status: PrCheckStatus;
  truncated: boolean;
  total: number;
  passed: number;
  failed: number;
  pending: number;
  neutral: number;
  unknown: number;
  items: PrCheckItem[];
}

// `reasonCode` is 'ready' or the first gate that failed.
export interface MergeReadiness {
  eligible: boolean;
  reasonCode: string;
  reason: string;
  checks: PrChecks;
}

export interface BoardPr {
  number: number | null;
  url: string | null;
  title: string | null;
  state: string | null;
  isDraft: boolean;
  headRefOid: string | null;
  updatedAt: string | null;
  mergedAt: string | null;
  baseRefName?: string | null;
  isCrossRepository?: boolean | null;
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' | null;
  mergeStateStatus?: string | null;
  reviewDecision?: string | null;
  // Null means the checks were not fetched, never that there are none.
  checks?: PrChecks | null;
}

export interface BoardFacts {
  mode: 'active' | 'archived' | 'closed' | 'superseded' | 'dismissed';
  status: string;
  closedReason: string | null;
  verifiedMerge: boolean;
  kind?: 'pr' | 'stash';
  stashed?: boolean;
  pr?: BoardPr | null;
  reviewMatchesPr?: boolean;
  codeUpdatedSinceRun?: boolean;
  metadataUpdatedSinceRun?: boolean;
  // Sent for open pull requests only. It never changes `status`: a "ready" card may still be ineligible.
  mergeReadiness?: MergeReadiness | null;
  // The run's own pull request was merged with a different commit than the reviewed one.
  mergedAfterReview?: boolean;
  resolved?: boolean;
  resolvedLabel?: string | null;
  // The server's dismissal key. Sent back exactly as received: it may start or end with Unicode whitespace.
  runKey?: string;
  // An unresolved failure over 14 days old.
  stale?: boolean;
  dismissed?: boolean;
  dismissedAt?: string | null;
  // The status a dismissed card had before `status` became 'dismissed'.
  originalStatus?: string;
  dismissable?: boolean;
}

export type BoardRun = RunReceipt & { board: BoardFacts };

export interface BoardSummary {
  activeCount: number;
  needsEyeCount: number;
  readyCount: number;
  openPrCount: number;
  historyCount: number;
}

// ── Dismissed cards ──

// A saved dismissal that hides nothing right now.
export interface OrphanDismissedRun {
  key: string;
  dismissedAt: string;
  reason: 'protected_active' | 'closed_or_superseded' | 'unmatched';
  branch: string | null;
  title: string | null;
  timestamp: string | null;
}

export interface DismissRunsRequest {
  keys: string[];
}

export interface DismissRunsResponse {
  ok: true;
  dismissedRuns: Record<string, string>;
  added: number;
  maxRetained: number;
}

export interface RestoreRunRequest {
  key: string;
}

export interface RestoreRunResponse {
  ok: true;
  dismissedRuns: Record<string, string>;
  restored: boolean;
}

// ── Crew, queue, plan review ──

export interface Crew {
  builderSlug: string | null;
  builderLabel: string;
  builderSource: string;
  reviewerSlug: string | null;
  reviewerLabel: string;
  reviewerSource: string;
}

export interface QueueCrew extends Crew {
  unverified: boolean;
  mixed: boolean;
  batchSize: number;
  maxItems: number;
  items: (Crew & { file: string; branch: string | null; verified: boolean })[];
}

export interface QueueItem {
  file: string;
  title: string;
  branch: string | null;
  eligible: boolean;
  previewed: boolean;
  modelBuild?: string | null;
  modelReview?: string | null;
}

export interface QueueState {
  pending: QueueItem[];
  doneCount: number;
  failedCount: number;
  lastDigest: string | null;
  lastDigestMeta: { finishedAt: string | null; queueId: string | null; mode: string; remainingUnqueued: number } | null;
  warnings: string[];
  maxItems: number;
}

export interface PlanReviewSummary {
  exists: true;
  verdict: string | null;
  branch: string | null;
  briefSha256: string | null;
  timestamp: string | null;
  coreIdea: string | null;
  blindSpots: string | null;
  scopeGaps: string | null;
  criteriaCount: number;
  blockerCount: number;
  briefHashMatches: boolean;
  rubricEligibleBase: boolean;
}

// ── Jobs and live pulse ──

export interface Job {
  jobId: string;
  mode: Gear | 'plan-review';
  branch: string | null;
  dryRun: boolean;
  pr: boolean;
  status: string;
  stage: string;
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
  cancelled: boolean;
  stepStatus: Record<'sync' | 'check' | 'build' | 'test' | 'review' | 'pr', string> | null;
  stopping: boolean;
  forcedKill: boolean;
  cleanupWarning: string | null;
  planVerdict: string | null;
  planSaved: boolean;
  prUrl: string | null;
  logTail: string[];
}

export interface JobResponse {
  job: Job | null;
}

export interface JobActionResponse {
  ok: true;
  job: Job;
}

export type LiveGear = 'gear1' | 'gear2' | 'gear3';
export type RiskLane = 'green' | 'yellow' | 'red';

export interface LiveState {
  schema: 1;
  active: boolean;
  stale: boolean;
  phase: string;
  branch: string | null;
  brief: string | null;
  brief_lines: number | null;
  round: number | null;
  max_rounds: number | null;
  gear?: LiveGear | null;
  lane?: RiskLane | null;
  model_build: string | null;
  model_review: string | null;
  sandbox: string | null;
  sandbox_checks: { check: boolean | null; tests: boolean | null };
  started_at: string | null;
  updated_at: string | null;
  verdict: string | null;
  stage: string | null;
  // Safeguards seen so far in this run. Absent on pulses written before this field existed.
  standby_triggered?: string[];
  pr_url: string | null;
  queue: { index: number | null; total: number | null; items: { name: string; status: string }[] } | null;
  stream: string[];
}

export interface LaunchRequest {
  mode: Gear;
  branch?: string;
  title?: string;
  testCmd?: string;
  modelBuild?: string;
  modelReview?: string;
  pr?: boolean;
  dryRun?: boolean;
  allowDirty?: boolean;
  onFail?: 'stop' | 'stash';
  expectedBriefSha256?: string | null;
}

export interface PlanReviewRequest {
  modelReview?: string;
  dryRun?: boolean;
}

// ── Cycles and reviews ──

export interface CycleItem {
  id: string;
  title: string;
  done: boolean;
}

export interface CycleWeek {
  id: string;
  label: string;
  items: CycleItem[];
}

export interface Cycle {
  id: string;
  cycleTitle: string;
  northStar: string;
  status: 'active' | 'archived';
  startedAt: string | null;
  endedAt: string | null;
  reflection?: string;
  weeks: CycleWeek[];
}

export interface CyclesDocument {
  schemaVersion: 2;
  activeCycleId: string;
  cycles: Cycle[];
}

export interface SaveCyclesRequest extends CyclesDocument {
  expectedVersion?: string;
  allowDelete?: boolean;
}

export interface SaveCyclesResponse {
  ok: true;
  cycles: CyclesDocument;
  cyclesVersion: string | null;
  cyclesStatus: 'ok';
}

export interface ReviewBucket {
  offset: number | null;
  label: string;
  rangeLabel: string;
  windowDays: number | null;
  scope: 'window' | 'all_time' | 'cycle';
  totalRuns: number;
  passCount: number;
  uniqueBranchesPassed: number;
  verifiedMerges: number;
  failCount: number;
  attempt1PassRate: number | null;
  recentWins: string[];
  reviewedCount: number;
  approvedTry1: number;
  firstTryPassRate: number | null;
  caughtByReviewer: number;
  stoppedBeforeReview: number;
}

export interface Reviews {
  weekly: ReviewBucket[];
  monthly: ReviewBucket[];
  allTime: ReviewBucket;
  byCycle: Record<string, ReviewBucket | null>;
}

export interface WeeklyReview {
  windowDays: number;
  scope: 'last_7_days' | 'all_time';
  totalRuns: number;
  passCount: number;
  failCount: number;
  attempt1PassRate: number | null;
  recentWins: string[];
}

// ── Doctor and Kaizen ──

export interface DoctorCheck {
  id: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  required: boolean;
  detail: string;
  fix: string | null;
  pending?: boolean;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
  env: { model_build: string | null; model_review: string | null };
  osUpdate: OsUpdate | null;
  templateDrift: { drifted: boolean; files: string[]; summary: string | null } | null;
}

export interface KaizenReport {
  target: string;
  window: string;
  total_runs: number;
  window_runs: number;
  gear_counts: { gear1: number; queue: number };
  review_counts: { reviewed: number; skipped_before_review: number };
  funnel: {
    started: number;
    stopped_before_review: number;
    reached_reviewer: number;
    approved: number;
    approved_try1: number;
    approved_try2_plus: number;
    post_review_failed: number;
    refused_by_reviewer: number;
    caught_by_reviewer: number;
  };
  malformed_lines: number;
  planner: JsonObject;
  pairings: JsonObject[];
  models: { builder: JsonObject[]; reviewer: JsonObject[] };
  drift_alerts: Json[];
  cusum_alerts: Json[];
  repeated_patterns: Json[];
  prune_check: Json;
  milestone_audit: Json;
}

export interface KaizenResponse {
  ok: true;
  kaizen: KaizenReport;
}

// ── Playback and ghosts ──

export interface SpineNode {
  id: string;
  key: string;
  title: string;
}

export interface SpineStep extends SpineNode {
  status: 'completed' | 'blocked' | 'pending' | 'skipped' | 'unrecorded';
  detail: string;
}

export interface LinkedPr {
  pr_url: string | null;
  pr_state: 'OPEN' | 'CLOSED' | 'MERGED' | null;
  pr_number: number | null;
  pr_source: 'direct' | 'github_head' | 'github_window' | 'queue_digest' | null;
  is_linked_mission: boolean;
  queue_id: string | null;
  queue_brick_index: number | null;
  queue_brick_total: number | null;
  // Merged with a different commit than the reviewed one. `pr_state` is null then.
  merged_after_review?: boolean;
}

export interface PlaybackItem {
  run_id: string | null;
  timestamp: string | null;
  branch: string | null;
  brief: string | null;
  verdict: string | null;
  rounds: number | null;
  max_rounds: number | null;
  duration_ms: number | null;
  issue: string | null;
  gear?: LiveGear | null;
  lane?: RiskLane | null;
  spine_nodes: SpineStep[];
  standby_triggered: string[];
  has_round_history: boolean;
  round_history_note: string | null;
  attempts: JsonObject[];
  plan_reviews: JsonObject[];
  linked_pr: LinkedPr;
}

export interface Playback {
  items: PlaybackItem[];
  counts: { totalRuns: number; returned: number; withRoundHistory: number; withoutRoundHistory: number; linkedGear3Bricks: number };
  spineNodes: SpineNode[];
  runsStatus: ReadStatus;
  runsError: string | null;
  attemptsStatus: ReadStatus;
  attemptsError: string | null;
  planReviewsStatus: ReadStatus;
  planReviewsError: string | null;
}

export type PlaybackResponse = Playback & { ok: true };

export interface GhostSpec {
  id: string;
  title: string;
  file: string;
  symbol: string | null;
  test_file: string | null;
  test_pattern: string | null;
  runner: Json;
  captured_at: string | null;
  captured_commit: string | null;
  status: 'captured';
  last_verdict: null;
  disclaimer: string;
}

export interface Ghosts {
  status: 'ok' | 'error';
  count: number;
  specs: GhostSpec[];
  error: string | null;
}

export type GhostsResponse = Ghosts & { ok: true };

// ── Model settings ──

export type Lane = 'green' | 'yellow' | 'red';

export interface ModelSettings {
  modelBuild: string | null;
  laneRouting: Record<Lane, string | null>;
  reviewerModel: string;
  reviewerFixed: true;
  updatedAt: string | null;
}

export interface ModelPreset {
  slug: string;
  label: string;
  lanes: string[];
}

export interface SaveSettingsRequest {
  modelBuild?: string | null;
  laneRouting?: Partial<Record<Lane, string | null>>;
}

export interface SettingsResponse {
  ok: true;
  settings: ModelSettings;
  defaults: ModelSettings;
  presets: ModelPreset[];
  effective: {
    model: string | null;
    source: string;
    builderLabel: string;
    reviewerModel: string;
    reviewerLabel: string;
    reviewerFixed: true;
  };
  status: ReadStatus;
  error: string | null;
}

export interface SaveSettingsResponse {
  ok: true;
  settings: ModelSettings;
  defaults: ModelSettings;
  presets: ModelPreset[];
  status: 'ok';
}

// ── Whole-project state ──

export interface ProjectState {
  project: ProjectDetail;
  git: GitInfo;
  github: GithubView;
  crew: Crew;
  crewByGear: { single: Crew; queue: QueueCrew; mission: QueueCrew };
  coffeeBrief: string | null;
  // The STATUS.md Scope Fence. Null when the file has none.
  scopeFence?: Array<{ label: string | null; text: string }> | null;
  activeTask: string | null;
  futureTasks: { open: string[]; done: string[] };
  runs: RunReceipt[];
  activeRuns: BoardRun[];
  historyRuns: BoardRun[];
  boardSummary: BoardSummary;
  staleNeedsEyeCount?: number;
  dismissedCount?: number;
  dismissedItems?: BoardRun[];
  orphanDismissedRuns?: OrphanDismissedRun[];
  // Run key → when it was dismissed.
  dismissedRuns?: Record<string, string>;
  dismissedMaxRetained?: number;
  dismissedSettingsStatus?: ReadStatus;
  dismissedSettingsError?: string | null;
  queue: QueueState;
  doctor: DoctorReport;
  cycles: CyclesDocument;
  cyclesVersion: string | null;
  cyclesStatus: string;
  cyclesError: string | null;
  weeklyReview: WeeklyReview;
  reviews: Reviews;
  kaizen: KaizenReport | null;
  planReview: PlanReviewSummary | null;
  job: Job | null;
  liveState: LiveState | null;
  playback: Playback;
  ghosts: Ghosts;
  modelSettings: { settings: ModelSettings; defaults: ModelSettings; presets: ModelPreset[]; status: ReadStatus; error: string | null };
  kaizenAdvisory: { cusumAdvisory: boolean; minSupportedRuns: number };
}

// ── Pull request pre-check and merge ──

export interface PrPrecheckResponse {
  ok: true;
  originSlug: string;
  pr: BoardPr;
  mergeReadiness: MergeReadiness;
  runsStatus: 'ok' | 'missing' | 'error';
  runsMalformed: number;
  gitClean: boolean;
  baseBranch: string | null;
  dirtyCount: number;
  externalRunActive: boolean;
  checkedAt: string;
}

export type MergeMethod = 'merge' | 'squash' | 'rebase';

export interface MergeRequest {
  number: number;
  // The full commit ID the Boss saw when confirming.
  expectedHeadSha: string;
  method?: MergeMethod;
  confirm: true;
}

export type MergeOutcomeState = 'merged' | 'pending' | 'uncertain' | 'failed' | 'blocked';

export interface MergePrResult {
  httpStatus: number;
  // True only when the pull request was merged and the local sync finished.
  ok: boolean;
  // Null when the outcome is unknown: check GitHub before trying again.
  merged: boolean | null;
  mergeState: MergeOutcomeState;
  synced: boolean;
  number?: number;
  url?: string | null;
  method?: MergeMethod;
  headSha?: string;
  mergeCommitOid?: string | null;
  syncExitCode?: number | null;
  syncReason?: string | null;
  syncOutput?: string;
  reasonCode?: string;
  error?: string;
  checks?: PrChecks;
}

// ── Sync and upgrade ──

// ok: false is a normal reply here: the command ran and declined, and `reason` says why.
export interface SyncResponse {
  ok: boolean;
  exitCode: number | null;
  output: string;
  reason: string | null;
}

export interface UpgradeResponse {
  ok: boolean;
  dryRun: boolean;
  exitCode: number | null;
  result: JsonObject | null;
  output: string;
  changedFiles: string[] | null;
}

// ── Wraps ──

export interface ReadError {
  source: string | null;
  error: string | null;
}

export interface WrapCounts {
  runs: number;
  passed: number;
  round1_passed: number;
  round2_healed: number;
  needs_human: number;
  hard_stops: number;
  plan_reviews: number;
  plan_traps_caught: number;
  prs_linked: number;
  merged_prs: number;
  total_duration_ms: number;
}

export interface WrapHighlight {
  what: string | null;
  why: string | null;
  verdict: string | null;
  rounds: number | null;
  pr_url: string | null;
  pr_state: LinkedPr['pr_state'];
}

export interface WrapProject extends WrapCounts {
  id: string | null;
  name: string;
  read_errors: ReadError[];
  highlights: WrapHighlight[];
  technical_receipts: { pr_urls: string[]; branches: string[]; commit_shas: string[]; run_ids: string[] };
}

export interface WrapWindow extends WrapCounts {
  since: string;
  until: string;
  incomplete: boolean;
  read_errors_count: number;
  plain_english_summary: string[];
  projects: WrapProject[];
}

export interface WrapsResponse {
  ok: true;
  generated_at: string;
  latest_observed_at: string | null;
  ack_timestamp: string | null;
  incomplete: boolean;
  read_errors_count: number;
  watermark: { lastSeenAt: string | null; initialized: boolean };
  delta: WrapWindow;
  fullDay: WrapWindow;
  registryErrors: ReadError[];
  settingsStatus: ReadStatus;
  settingsError: string | null;
}

export interface AckWrapsResponse {
  ok: true;
  watermark: { lastSeenAt: string };
}
