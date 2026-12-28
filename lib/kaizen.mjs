// `project000 kaizen` — zero-LLM-spend Weekly Kaizen reflection (P000-v2-008 / arXiv:2510.19897).
// 100% read-only: reads .handoff/runs.jsonl + Layer 1 / Zone 1 rule files; zero writes. Zero dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { validateHandoffPaths, lstatOrNull, git, gitAsync, milestoneAuditStatus, milestoneAuditStatusAsync } from './runner.mjs';
import { extractProjectSpecificBlocks } from './upgrade.mjs';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const DAY_MS = 86400_000;
const LAYER1 = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', 'STATUS.md', 'TASKS.md'];
const LAYER1_LIMIT = 200;
const ZONE1_RULE_FILES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md'];
const PLACEHOLDER = '<!-- Repo-specific rules go here — project000 upgrade always preserves this block -->';
const DRIFT_MIN_RUNS = 6;
const DRIFT_MIN_HALF = 3;
const DRIFT_RATE_DROP = 25;
const PROMOTE_HINT = 'Promote to an architecture/test/lint guard first (prose rule in CLAUDE.md last)';
const OPTIONS = { days: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' } };

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Strict ISO 8601 date-time with explicit zone (what runs.jsonl writes); Date.parse alone accepts "December 10, 2026".
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function tsOf(r) {
  if (typeof r.timestamp !== 'string' || !ISO_TS.test(r.timestamp)) return null;
  const ms = Date.parse(r.timestamp);
  return Number.isFinite(ms) ? ms : null;
}

export function fmtMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '-';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
}

function median(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// Verdicts only reachable after the Reviewer ran (PASS and post-PASS git/PR outcomes, or a tamper caught across the review).
const REVIEWED_VERDICTS = new Set(['PASS', 'PR_ERROR', 'SECRET_GUARD_BLOCKED', 'APPROVED_STATE_CHANGED', 'REVIEWER_TAMPER']);
// Post-PASS git/PR/guard failures: the Reviewer approved, a later step failed — never a Reviewer catch.
export const POST_PASS_ERROR_VERDICTS = new Set(['PR_ERROR', 'SECRET_GUARD_BLOCKED', 'APPROVED_STATE_CHANGED']);

// Fail-closed: a run counts toward the Reviewer only with positive evidence the Reviewer decided its outcome.
// Builder / local-test / guard failures, reviewer CLI errors, pre-review snapshot errors, and legacy records with unknown participation are excluded.
export function isReviewSkipped(r) {
  const issue = String(r.issue ?? '');
  if (r.verdict === 'BUILDER_ERROR' || r.verdict === 'WATCHDOG_CLEANUP_FAILED' || r.verdict === 'REVIEWER_ERROR') return true;
  // Integrity hard-stops: the run was aborted on branch/HEAD movement or a changed queued brief — never a Reviewer outcome.
  if (r.verdict === 'BRANCH_INTEGRITY_FAILED' || r.verdict === 'QUEUE_BRIEF_CHANGED') return true;
  if (/reviewer skipped|locked test file|HEAD\/branch moved/i.test(issue)) return true;
  if (REVIEWED_VERDICTS.has(r.verdict) || (typeof r.reviewed_hash === 'string' && r.reviewed_hash)) return false;
  return !/^reviewer (?:FAIL:|error|timed out|policy refusal)/i.test(issue);
}

// Reviewer policy refusal (exit-0 reply with no VERDICT): the Reviewer took part but neither approved nor caught anything.
// Anchored, so a genuine `reviewer FAIL:` that merely mentions the phrase is never reclassified.
export const isPolicyRefusal = (r) => /^reviewer policy refusal\b/i.test(String(r?.issue ?? ''));

const round4 = (x) => Math.round(x * 10000) / 10000;

// Two-sided 95% normal quantile (z for alpha = 0.05).
export const WILSON_Z_95 = 1.959963984540054;

// Wilson score interval for a binomial proportion: honest at small n and at 0% / 100% (never NaN, never outside [0, 1]).
// Returns null on any invalid input instead of a misleading number.
export function wilsonInterval(successes, total, z = WILSON_Z_95) {
  if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(successes) || successes < 0 || successes > total) return null;
  if (typeof z !== 'number' || !Number.isFinite(z) || z <= 0 || z > 10 || !Number.isFinite(z * z)) return null;
  const p = successes / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  const low = Math.max(0, center - margin);
  const high = Math.min(1, center + margin);
  return {
    low: round4(low),
    high: round4(high),
    low_pct: Math.round(low * 100),
    high_pct: Math.round(high * 100),
    center_pct: Math.round(center * 100),
    n: total,
  };
}

export const CONFIDENCE_MIN_RUNS = 10;

// Sample-size tier shown next to every score: fewer than CONFIDENCE_MIN_RUNS runs is an early signal, not a verdict.
export function sampleConfidence(runs) {
  if (!Number.isInteger(runs) || runs < 0) return null;
  const supported = runs >= CONFIDENCE_MIN_RUNS;
  return {
    tier: supported ? 'supported' : 'early',
    label: supported ? `Supported (${CONFIDENCE_MIN_RUNS}+)` : `Early Sample (<${CONFIDENCE_MIN_RUNS})`,
    supported,
    min_runs: CONFIDENCE_MIN_RUNS,
    n: runs,
  };
}

export const CUSUM_MIN_RUNS = 6;
export const CUSUM_MIN_BASELINE = 3;
export const CUSUM_DEFAULT_K = 0.1;
export const CUSUM_DEFAULT_H = 2.0;
const CUSUM_EPS = 1e-12;

// One-sided (downward) Page's CUSUM on a chronological 0/1 stream: S_i = max(0, S_{i-1} + (p0 - x_i) - k), alarm when S_i >= h.
// p0 is the pass rate of an early baseline window; isolated 1-off failures decay away, sustained drops accumulate.
export function detectCusumDrift(outcomes, { k = CUSUM_DEFAULT_K, h = CUSUM_DEFAULT_H, minRuns = CUSUM_MIN_RUNS, minBaseline = CUSUM_MIN_BASELINE } = {}) {
  if (!Array.isArray(outcomes)) throw new TypeError('detectCusumDrift: outcomes must be an array');
  if (typeof k !== 'number' || !Number.isFinite(k) || k <= 0) throw new TypeError('detectCusumDrift: k must be a finite positive number');
  if (typeof h !== 'number' || !Number.isFinite(h) || h <= 0) throw new TypeError('detectCusumDrift: h must be a finite positive number');
  const xs = outcomes.map((v) => (v === 1 || v === true ? 1 : 0));
  const n = xs.length;
  if (n < minRuns || n < minBaseline + 3) {
    return { triggered: false, runs: n, baseline_runs: 0, baseline_rate: null, recent_rate: null, cusum_max: 0, threshold: h, allowance: k, alarm_index: null };
  }
  const baselineRuns = Math.min(n - 3, Math.max(minBaseline, Math.floor(n / 3)));
  let base = 0;
  for (let i = 0; i < baselineRuns; i++) base += xs[i];
  const p0 = base / baselineRuns;
  let recent = 0;
  let s = 0;
  let cusumMax = 0;
  let alarmIndex = null;
  for (let i = baselineRuns; i < n; i++) {
    recent += xs[i];
    s = Math.max(0, s + (p0 - xs[i]) - k);
    if (s > cusumMax) cusumMax = s;
    if (alarmIndex === null && s >= h - CUSUM_EPS) alarmIndex = i;
  }
  return {
    triggered: alarmIndex !== null,
    runs: n,
    baseline_runs: baselineRuns,
    baseline_rate: round4(p0),
    recent_rate: round4(recent / (n - baselineRuns)),
    cusum_max: round4(cusumMax),
    threshold: h,
    allowance: k,
    alarm_index: alarmIndex,
  };
}

function seatStats(model, runs) {
  const round1 = runs.filter((r) => r.verdict === 'PASS' && r.rounds === 1).length;
  const pass = runs.filter((r) => r.verdict === 'PASS').length;
  const passCi = wilsonInterval(pass, runs.length);
  const round1Ci = wilsonInterval(round1, runs.length);
  return {
    model,
    runs: runs.length,
    pass,
    round1_pass: round1,
    round1_rate: runs.length ? Math.round((round1 / runs.length) * 100) : 0,
    // CAUGHT: a policy refusal is not a catch — same rule as the funnel's caught_by_reviewer, so both always agree.
    hard_stops: runs.filter((r) => r.verdict !== 'PASS' && !POST_PASS_ERROR_VERDICTS.has(r.verdict) && !isPolicyRefusal(r)).length,
    median_duration_ms: median(runs.map((r) => r.duration_ms)),
    pass_ci: passCi,
    round1_ci: round1Ci,
    pass_rate: runs.length ? Math.round((pass / runs.length) * 100) : 0,
    pass_lb: passCi ? passCi.low : null,
    pass_lb_pct: passCi ? passCi.low_pct : null,
    round1_lb: round1Ci ? round1Ci.low : null,
    round1_lb_pct: round1Ci ? round1Ci.low_pct : null,
    confidence: sampleConfidence(runs.length),
  };
}

function groupBy(runs, keyFn) {
  const groups = new Map();
  for (const r of runs) {
    const k = keyFn(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return groups;
}

const NOT_RECORDED = '(not recorded)';
const isLegacyRow = ({ model }) => model === NOT_RECORDED || model.startsWith(`${NOT_RECORDED} → `) || model.endsWith(` → ${NOT_RECORDED}`);
const rankValue = (v) => (Number.isFinite(v) ? v : -1);

// Best-proven first: Wilson 95% lower bound (1st try, then overall pass), so 18/20 outranks a lucky 1/1. Rows with an
// unrecorded model always come last; remaining ties go to more runs, then ASCII model order. Returns a new array.
export function rankByWilsonLowerBound(rows) {
  return [...rows].sort((a, b) =>
    isLegacyRow(a) - isLegacyRow(b)
    || rankValue(b.round1_lb) - rankValue(a.round1_lb)
    || rankValue(b.pass_lb) - rankValue(a.pass_lb)
    || b.runs - a.runs
    || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
}

function seatTable(runs, keyFn) {
  return rankByWilsonLowerBound([...groupBy(runs, keyFn)].map(([model, rs]) => seatStats(model, rs)));
}

function seatDrift(seat, runs, keyFn) {
  const alerts = [];
  const dated = runs.filter((r) => tsOf(r) !== null);
  const groups = [...groupBy(dated, keyFn)].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [model, rs] of groups) {
    if (rs.length < DRIFT_MIN_RUNS) continue;
    const sorted = [...rs].sort((a, b) => tsOf(a) - tsOf(b));
    const half = Math.floor(sorted.length / 2);
    const older = seatStats(model, sorted.slice(0, half));
    const newer = seatStats(model, sorted.slice(half));
    if (older.runs < DRIFT_MIN_HALF || newer.runs < DRIFT_MIN_HALF) continue;
    if (older.round1_rate - newer.round1_rate >= DRIFT_RATE_DROP) {
      alerts.push(
        `${seat} (${model}): whole-run Round-1 pass rate dropped ${older.round1_rate}% → ${newer.round1_rate}% (${older.runs} older vs ${newer.runs} recent runs)`,
      );
    }
    const om = older.median_duration_ms;
    const nm = newer.median_duration_ms;
    if (om > 0 && nm > 0 && nm >= om * 2) {
      alerts.push(`${seat} (${model}): end-to-end median duration jumped ${fmtMs(om)} → ${fmtMs(nm)}`);
    }
  }
  return alerts;
}

// Sequential change-point companion to seatDrift: dated runs only, oldest first (log order breaks timestamp ties).
function seatCusumDrift(seat, runs, keyFn) {
  const alerts = [];
  const dated = runs.map((r, idx) => ({ r, idx, ts: tsOf(r) })).filter((x) => x.ts !== null);
  const groups = [...groupBy(dated, (x) => keyFn(x.r))].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [model, xs] of groups) {
    const sorted = [...xs].sort((a, b) => a.ts - b.ts || a.idx - b.idx);
    const d = detectCusumDrift(sorted.map((x) => (x.r.verdict === 'PASS' && x.r.rounds === 1 ? 1 : 0)));
    if (!d.triggered) continue;
    const baselinePct = Math.round(d.baseline_rate * 100);
    const recentPct = Math.round(d.recent_rate * 100);
    alerts.push({
      seat,
      model,
      metric: 'round1_pass',
      runs: d.runs,
      baseline_runs: d.baseline_runs,
      baseline_pct: baselinePct,
      recent_pct: recentPct,
      cusum_max: d.cusum_max,
      threshold: d.threshold,
      allowance: d.allowance,
      alarm_index: d.alarm_index,
      alarm_timestamp: sorted[d.alarm_index].r.timestamp,
      message: `${seat} (${model}): CUSUM change-point drift in Round-1 pass rate (${baselinePct}% baseline → ${recentPct}% recent, S=${d.cusum_max} ≥ ${d.threshold})` +
        ` — sustained drop first flagged at run ${d.alarm_index + 1} of ${d.runs}`,
    });
  }
  return alerts;
}

function normText(s, max = 72) {
  return String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, max);
}

const FILE_EXT = 'mjs|cjs|js|jsx|ts|tsx|mts|cts|json|jsonl|md|mdx|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|zsh|bash|ya?ml|toml|ini|css|scss|html|sql|txt|lock';
const LINE_REF_REQ = '(?::\\d+(?:[-:]\\d+)?|#L\\d+(?:-L\\d+)?)';
const LINE_REF = `${LINE_REF_REQ}?`;
// Strip only genuine file paths — never ordinary English slash pairs like `read/write` or dotted fields like `order.id`.
const PATH_RE = new RegExp(
  `(?:\\.{1,2}\\/|\\/)?(?:[\\w.-]+\\/){2,}[\\w.-]+${LINE_REF}`
  + `|(?:\\.{1,2}\\/|\\/)?[\\w.-]+\\/[\\w.-]+\\.(?:${FILE_EXT})\\b${LINE_REF}`
  + `|(?:\\.{1,2}\\/|\\/)?[\\w.-]+\\/[\\w.-]+${LINE_REF_REQ}`
  + `|(?:\\.{1,2}\\/)[\\w.-]+(?:\\/[\\w.-]+)*${LINE_REF}`
  + `|\\b[\\w-]+(?:\\.[\\w-]+)*\\.(?:${FILE_EXT})\\b${LINE_REF}`,
  'g',
);
// Strip trailing :line / #L line refs from extensionless names like `Makefile:12` → `Makefile`.
const BARE_LINE_REF_RE = new RegExp(`(\\b[\\w.-]+)${LINE_REF_REQ}`, 'g');

// Strips numbering, Markdown bold, backticks, file paths, and :123 line refs so the same blocker clusters across runs.
function blockerCore(issue) {
  return String(issue)
    .replace(/^\s*reviewer FAIL:\s*/i, '')
    .replace(/^\s*\d+[.)]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(PATH_RE, '')
    .replace(BARE_LINE_REF_RE, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/(?:^|\s):\d+(?:-\d+)?\b/g, ' ')
    .replace(/\b(?:line|lines|L)\s*\d+(?:\s*[-–]\s*\d+)?\b/gi, '')
    .replace(/^[\s:,;—-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyRun(r) {
  const verdict = String(r.verdict ?? '');
  const issue = String(r.issue ?? '');
  if (verdict === 'BUILDER_ERROR' && /timed out/i.test(issue)) return { key: 'builder_timeout', label: 'Builder watchdog timeout' };
  if (verdict === 'BUILDER_ERROR') return { key: 'builder_error', label: 'Builder CLI / tool error' };
  if (verdict === 'REVIEWER_ERROR') return { key: 'reviewer_error', label: 'Reviewer CLI / model error' };
  if (verdict === 'REVIEWER_TAMPER') return { key: 'reviewer_tamper', label: 'Reviewer tamper detected' };
  if (verdict === 'SECRET_GUARD_BLOCKED') return { key: 'secret_guard', label: 'Secret / .handoff guard blocked commit' };
  if (verdict === 'PR_ERROR') return { key: 'pr_error', label: 'Git / PR step failed after PASS' };
  if (verdict === 'BRANCH_INTEGRITY_FAILED') return { key: 'branch_integrity', label: 'Branch / HEAD integrity violation' };
  if (verdict === 'QUEUE_BRIEF_CHANGED') return { key: 'queue_brief_changed', label: 'Queued brief changed after queue preflight' };
  if (/locked test file|HEAD\/branch moved/i.test(issue)) return { key: 'lock_tests_violation', label: 'lock_tests / branch guard violation' };
  if (/local verification failed.*test cmd/i.test(issue)) return { key: 'local_test_failure', label: 'Local test command failed' };
  if (/local verification failed.*project000 check/i.test(issue)) return { key: 'local_check_failure', label: 'Local project000 check failed' };
  if (verdict === 'WATCHDOG_CLEANUP_FAILED') return { key: 'watchdog_cleanup_failed', label: 'Watchdog cleanup failed (process group unconfirmed)' };
  if (/local verification watchdog cleanup failed/i.test(issue)) return { key: 'local_cleanup_failed', label: 'Local check / test watchdog cleanup failed' };
  if (/local verification timed out/i.test(issue)) return { key: 'local_timeout', label: 'Local check / test watchdog timeout' };
  if (/reviewer timed out/i.test(issue)) return { key: 'reviewer_timeout', label: 'Reviewer watchdog timeout' };
  if (/reviewer error/i.test(issue)) return { key: 'reviewer_error', label: 'Reviewer CLI / model error' };
  if (isPolicyRefusal(r)) return { key: 'reviewer_policy_refusal', label: 'Reviewer policy refusal' };
  if ((verdict === 'NEEDS_HUMAN' || verdict === 'NEEDS_DAVID') && !issue.trim()) return { key: 'legacy_stop', label: 'Legacy stop (no detail recorded before v2.2)' };
  if (/^reviewer FAIL:/i.test(issue)) {
    const core = blockerCore(issue);
    return { key: `reviewer_fail:${normText(core)}`, label: `Reviewer FAIL: ${core.slice(0, 80)}` };
  }
  const fallback = normText(issue.trim() || verdict || 'unknown');
  return { key: `other:${fallback}`, label: `Other: ${(issue.trim() || verdict || 'unknown').slice(0, 80)}` };
}

const PATTERN_RUNS_MAX = 10;
const oneLine = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
// One clean root-cause line per failing run: the issue, else the first saved blocker, else the verdict (≤ 140 chars).
function runSummary(r) {
  const firstBlocker = typeof r.last_blockers === 'string' ? r.last_blockers.split('\n').map((l) => l.trim()).find(Boolean) ?? '' : '';
  return oneLine(r.issue, 140) || oneLine(firstBlocker, 140) || oneLine(String(r.verdict ?? ''), 140) || 'unknown';
}

function repeatedPatterns(runs) {
  const counts = new Map();
  for (const r of runs) {
    if (r.verdict === 'PASS' && !String(r.issue ?? '').trim()) continue;
    const { key, label } = classifyRun(r);
    const cur = counts.get(key) ?? { key, label, count: 0, members: [] };
    cur.count++;
    cur.members.push(r);
    counts.set(key, cur);
  }
  // Newest first by timestamp (undated runs last, then log order newest-first) — deterministic for both analyzers.
  const newestFirst = (members) => members
    .map((r, i) => ({ r, i, ts: tsOf(r) }))
    .sort((a, b) => (b.ts ?? -Infinity) - (a.ts ?? -Infinity) || b.i - a.i)
    .slice(0, PATTERN_RUNS_MAX)
    .map(({ r }) => ({
      timestamp: typeof r.timestamp === 'string' ? r.timestamp : null,
      branch: typeof r.branch === 'string' ? r.branch : null,
      title: typeof r.title === 'string' && r.title.trim() ? oneLine(r.title, 160) : null,
      verdict: typeof r.verdict === 'string' ? r.verdict : null,
      summary: runSummary(r),
    }));
  return [...counts.values()]
    .filter((p) => p.count >= 2)
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, 5)
    .map(({ members, ...p }) => ({ ...p, suggestion: PROMOTE_HINT, runs: newestFirst(members) }));
}

function readRegular(p) {
  if (!lstatOrNull(p)?.isFile()) return null;
  const fd = fs.openSync(p, fs.constants.O_RDONLY | O_NOFOLLOW);
  try {
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function isCustomBlock(block) {
  const inner = block.split('\n').slice(1, -1).join('\n').trim();
  return Boolean(inner) && inner !== PLACEHOLDER;
}

// Tony Bui's Evidence-Bearing Renewal Rule: a custom rule block earns its keep only with concrete evidence — a PR /
// incident / issue reference, or an explicit evidence / trigger / revisit line carrying an ISO date (YYYY-MM-DD).
const EVIDENCE_REF_RE = /\b(?:PR\s*#\d+|incident\s*#?\d+|issue\s*#?\d+)\b/i;
const EVIDENCE_DATED_RE = /\b(?:evidence|trigger|revisit)\s*:[^\n]*\b\d{4}-\d{2}-\d{2}\b/i;
export function hasRenewalEvidence(block) {
  const text = String(block ?? '');
  return EVIDENCE_REF_RE.test(text) || EVIDENCE_DATED_RE.test(text);
}

// Disk-only half of the prune check (shared by the sync and async variants): Layer 1 size + custom rule blocks.
function pruneScan(target) {
  const warnings = [];
  let layer1Lines = 0;
  for (const f of LAYER1) {
    const text = readRegular(path.join(target, f));
    if (text !== null) layer1Lines += (text.match(/\n/g) ?? []).length; // identical to `project000 check` countLines
  }
  let customBlocks = 0;
  const customFiles = [];
  const unverified = []; // files whose custom block(s) carry no concrete renewal evidence (recent edits do not excuse it)
  for (const f of ZONE1_RULE_FILES) {
    const text = readRegular(path.join(target, f));
    if (text === null) continue;
    try {
      const custom = extractProjectSpecificBlocks(text, f).filter(isCustomBlock);
      const n = custom.length;
      customBlocks += n;
      if (n) customFiles.push({ file: f, custom_blocks: n });
      const bare = custom.filter((b) => !hasRenewalEvidence(b)).length;
      if (bare) unverified.push({ file: f, custom_blocks: bare });
    } catch (err) {
      warnings.push(err.message);
    }
  }
  return { layer1Lines, customBlocks, customFiles, unverified, warnings };
}

// A custom-rule file is stale when it is clean in the work tree and its last commit is >= staleDays old; else null.
function staleEntry({ file, custom_blocks }, st, log, { nowMs, staleDays }) {
  if (st.error || st.status !== 0 || st.stdout.trim()) return null; // locally edited today → not stale
  const ct = Number(log.stdout.trim());
  if (log.status !== 0 || !log.stdout.trim() || !Number.isFinite(ct)) return null;
  const ageDays = Math.floor((nowMs - ct * 1000) / DAY_MS);
  return ageDays >= staleDays ? { file, age_days: ageDays, custom_blocks } : null;
}

const pruneReport = (scan, stale, staleDays) => ({
  layer1_lines: scan.layer1Lines,
  layer1_limit: LAYER1_LIMIT,
  custom_rule_blocks: scan.customBlocks,
  stale_days: staleDays,
  stale_custom_files: stale,
  unverified_custom_files: scan.unverified,
  warnings: scan.warnings,
});

function pruneCheck(target, { nowMs, staleDays, env = process.env }) {
  const scan = pruneScan(target);
  const stale = [];
  const wt = git(target, ['rev-parse', '--is-inside-work-tree'], { env });
  if (!wt.error && wt.status === 0 && wt.stdout.trim() === 'true') {
    for (const cf of scan.customFiles) {
      const st = git(target, ['status', '--porcelain', '--', cf.file], { env });
      if (st.error || st.status !== 0 || st.stdout.trim()) continue; // locally edited today → not stale
      const hit = staleEntry(cf, st, git(target, ['log', '-1', '--format=%ct', '--', cf.file], { env }), { nowMs, staleDays });
      if (hit) stale.push(hit);
    }
  }
  return pruneReport(scan, stale, staleDays);
}

async function pruneCheckAsync(target, { nowMs, staleDays, env = process.env }) {
  const scan = pruneScan(target);
  let stale = [];
  const wt = await gitAsync(target, ['rev-parse', '--is-inside-work-tree'], { env });
  if (!wt.error && wt.status === 0 && wt.stdout.trim() === 'true') {
    const hits = await Promise.all(scan.customFiles.map(async (cf) => {
      const [st, log] = await Promise.all([
        gitAsync(target, ['status', '--porcelain', '--', cf.file], { env }),
        gitAsync(target, ['log', '-1', '--format=%ct', '--', cf.file], { env }),
      ]);
      return staleEntry(cf, st, log, { nowMs, staleDays });
    }));
    stale = hits.filter(Boolean);
  }
  return pruneReport(scan, stale, staleDays);
}

function readRuns(logFile) {
  let text;
  let fd;
  try {
    fd = fs.openSync(logFile, fs.constants.O_RDONLY | O_NOFOLLOW);
    text = fs.readFileSync(fd, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { runs: [], malformed: 0 };
    throw new Error(`cannot read logbook safely: ${err.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const runs = [];
  let malformed = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (isPlainObject(v)) runs.push(v);
      else malformed++;
    } catch {
      malformed++;
    }
  }
  return { runs, malformed };
}

function readPlanReviews(handoffDir) {
  const file = path.join(handoffDir, 'plan-reviews.jsonl');
  const st = lstatOrNull(file);
  if (!st) return { reviews: [], malformed: 0 };
  if (st.isSymbolicLink()) throw new Error(`refusing to read symlinked plan-reviews.jsonl: ${file}`);
  if (!st.isFile()) throw new Error(`plan-reviews.jsonl is not a regular file: ${file}`);
  return readRuns(file);
}

// Builder seat alias slugs (e.g. `--builder opus`) logged next to canonical IDs; own-property lookup only so prototype
// keys like `constructor` / `__proto__` never resolve to Object.prototype members. Bare `opus` stays Opus 5.5 forever:
// older logs were written while it meant 5.5, so repointing it would rewrite history (P000-v2-014).
const BUILDER_ALIASES = Object.freeze({
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-2',
  'opus-5-6': 'claude-opus-5-6',
  'opus-5.6': 'claude-opus-5-6',
  'sonnet-5-6': 'claude-sonnet-5-6',
  'sonnet-5.6': 'claude-sonnet-5-6',
  'opus-5-5': 'claude-opus-5-5',
  'opus-5.5': 'claude-opus-5-5',
  'sonnet-5-5': 'claude-sonnet-5-5',
  'sonnet-5.5': 'claude-sonnet-5-5',
  'fable-5-2': 'claude-fable-5-2',
  'fable-5.2': 'claude-fable-5-2',
});
// Full vendor IDs, with an optional trailing snapshot date (-YYYYMMDD or -YYYY-MM-DD) that is dropped for grouping.
const CLAUDE_ID_RE = /^claude-(opus|sonnet|fable|haiku)-(\d+)(?:[-.](\d{1,2}))?(?:-(?:\d{8}|\d{4}-\d{2}-\d{2}))?$/i;
const GPT_ID_RE = /^gpt-(\d+(?:\.\d+)?-[a-z0-9-]+?)(?:-(?:\d{8}|\d{4}-\d{2}-\d{2}))?$/i;

// Canonical model ID for grouping: non-strings, blanks and "(not recorded)" collapse to '(not recorded)'; builder alias
// slugs map to their canonical IDs (builder seat only); full Claude / GPT IDs are lowercased and lose any snapshot date
// (both seats); everything else is returned trimmed and otherwise unchanged.
export function canonicalModelId(slug, seat = 'builder') {
  if (typeof slug !== 'string') return '(not recorded)';
  const trimmed = slug.trim();
  if (!trimmed || /^\(not recorded\)$/i.test(trimmed)) return '(not recorded)';
  const lower = trimmed.toLowerCase();
  if (seat === 'builder' && Object.hasOwn(BUILDER_ALIASES, lower)) return BUILDER_ALIASES[lower];
  // Match the ID as logged and lowercase only the result: lowercasing first turns the Kelvin sign into an ASCII "k",
  // which would merge distinct custom IDs.
  const claude = CLAUDE_ID_RE.exec(trimmed);
  if (claude) return `claude-${claude[1]}-${claude[2]}${claude[3] ? `-${claude[3]}` : ''}`.toLowerCase();
  const gpt = GPT_ID_RE.exec(trimmed);
  if (gpt) return `gpt-${gpt[1]}`.toLowerCase();
  return trimmed;
}

// Plan-review outcomes per recorded reviewer model (plan-reviews.jsonl `model_review`), most reviews first; ties keep
// model-name order so the sync and async reports are byte-identical.
function plannerByModel(plans) {
  const rows = new Map();
  for (const p of plans) {
    const model = canonicalModelId(p.model_review, 'reviewer');
    const row = rows.get(model) ?? { model, reviews: 0, approved: 0, revised: 0, errors: 0, blockers: 0 };
    row.reviews++;
    if (p.verdict === 'APPROVE') row.approved++;
    else if (p.verdict === 'REVISE') row.revised++;
    else row.errors++;
    row.blockers += Array.isArray(p.blockers) ? p.blockers.length : 0;
    rows.set(model, row);
  }
  return [...rows.values()].sort((a, b) => b.reviews - a.reviews || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
}

// Everything in the report that needs no Git: receipts, funnel, pairings, drift, repeated mistakes.
function kaizenCore(target, { days, all, nowMs }) {
  const { handoffDir, logFile } = validateHandoffPaths(target);
  const { runs, malformed } = readRuns(logFile);
  const inWindow = (r) => {
    if (all) return true;
    const ts = tsOf(r);
    return ts !== null && nowMs - ts <= days * DAY_MS && ts <= nowMs + DAY_MS;
  };
  const windowRuns = runs.filter(inWindow);
  const buildKey = (r) => canonicalModelId(r.model_build, 'builder');
  const reviewKey = (r) => canonicalModelId(r.model_review, 'reviewer');
  const pairKey = (r) => `${buildKey(r)} → ${reviewKey(r)}`;
  const reviewed = windowRuns.filter((r) => !isReviewSkipped(r));
  const approved = reviewed.filter((r) => r.verdict === 'PASS');
  const approvedTry1 = approved.filter((r) => r.rounds === 1).length;
  const postReviewFailed = reviewed.filter((r) => POST_PASS_ERROR_VERDICTS.has(r.verdict)).length;
  const queueRuns = windowRuns.filter((r) => typeof r.queue_id === 'string' && r.queue_id.trim()).length;
  const planData = readPlanReviews(handoffDir);
  const windowPlans = (planData.runs ?? []).filter(inWindow);
  const planner = {
    total_reviews: windowPlans.length,
    approved: windowPlans.filter((p) => p.verdict === 'APPROVE').length,
    revised: windowPlans.filter((p) => p.verdict === 'REVISE').length,
    errors: windowPlans.filter((p) => p.verdict !== 'APPROVE' && p.verdict !== 'REVISE').length,
    traps_caught: windowPlans.reduce((sum, p) => sum + (Array.isArray(p.blockers) ? p.blockers.length : 0), 0),
    malformed_lines: planData.malformed,
    by_model: plannerByModel(windowPlans),
  };
  const refusedByReviewer = reviewed.filter(isPolicyRefusal).length;
  const funnel = {
    started: windowRuns.length,
    stopped_before_review: windowRuns.length - reviewed.length,
    reached_reviewer: reviewed.length,
    approved: approved.length,
    approved_try1: approvedTry1,
    approved_try2_plus: approved.length - approvedTry1,
    post_review_failed: postReviewFailed,
    refused_by_reviewer: refusedByReviewer,
    caught_by_reviewer: reviewed.length - approved.length - postReviewFailed - refusedByReviewer,
  };
  return {
    target,
    window: all ? 'all' : `${days}d`,
    total_runs: runs.length,
    window_runs: windowRuns.length,
    gear_counts: { gear1: windowRuns.length - queueRuns, queue: queueRuns },
    review_counts: { reviewed: reviewed.length, skipped_before_review: windowRuns.length - reviewed.length },
    funnel,
    malformed_lines: malformed,
    planner,
    pairings: seatTable(reviewed, pairKey),
    models: { builder: seatTable(windowRuns, buildKey), reviewer: seatTable(reviewed, reviewKey) },
    drift_alerts: [...seatDrift('builder', windowRuns, buildKey), ...seatDrift('reviewer', reviewed, reviewKey)],
    cusum_alerts: [...seatCusumDrift('builder', windowRuns, buildKey), ...seatCusumDrift('reviewer', reviewed, reviewKey)],
    repeated_patterns: repeatedPatterns(windowRuns),
  };
}

export function analyzeKaizen(target, { days = 7, all = false, nowMs = Date.now(), staleDays = 30, env = process.env } = {}) {
  return {
    ...kaizenCore(target, { days, all, nowMs }),
    prune_check: pruneCheck(target, { nowMs, staleDays, env }),
    // Tier 3: commits since the last dual-vendor Milestone Audit sweep (null when the target has no countable Git history).
    milestone_audit: milestoneAuditStatus(target, { env }),
  };
}

// Non-blocking twin of analyzeKaizen (identical report object): every Git call runs off the event loop, in parallel.
export async function analyzeKaizenAsync(target, { days = 7, all = false, nowMs = Date.now(), staleDays = 30, env = process.env } = {}) {
  const core = kaizenCore(target, { days, all, nowMs });
  const [prune_check, milestone_audit] = await Promise.all([
    pruneCheckAsync(target, { nowMs, staleDays, env }),
    milestoneAuditStatusAsync(target, { env }),
  ]);
  return { ...core, prune_check, milestone_audit };
}

function formatTable(header, body, emptyLabel = '  (no reviewed jobs)') {
  if (!body.length) return [emptyLabel];
  const widths = header.map((h, c) => Math.max(h.length, ...body.map((b) => b[c].length)));
  const fmt = (cells) => `  ${cells.map((cell, c) => cell.padEnd(widths[c])).join('  ').trimEnd()}`;
  return [fmt(header), ...body.map(fmt)];
}

function pairingTable(rows) {
  return formatTable(
    ['PAIRING', 'REVIEWED', 'APPROVED', '1ST TRY', 'CAUGHT', 'TYPICAL TIME'],
    rows.map((r) => [r.model, String(r.runs), String(r.pass), `${r.round1_pass} (${r.round1_rate}%)`, String(r.hard_stops), fmtMs(r.median_duration_ms)]),
  );
}

export function formatKaizenReport(report) {
  const out = [];
  const windowLabel = report.window === 'all' ? 'all time' : `last ${report.window.replace(/d$/, '')} day(s)`;
  const gears = report.gear_counts ? ` (${report.gear_counts.gear1} Gear 1 · ${report.gear_counts.queue} Queue)` : '';
  out.push(`Project 000 Kaizen  →  ${report.target}`);
  out.push(`Window: ${windowLabel} · ${report.window_runs} of ${report.total_runs} logged job(s)${gears}` +
    (report.malformed_lines ? ` · ${report.malformed_lines} malformed line(s) skipped` : ''));
  const pl = report.planner;
  if (pl) {
    out.push('', 'Planner (pre-build checks)');
    if (pl.total_reviews) {
      out.push(`  ${pl.total_reviews} plan(s) audited · ${pl.approved} approved cleanly · ${pl.revised} revised (${pl.traps_caught} pre-build trap(s) caught)${pl.errors ? ` · ${pl.errors} error(s)` : ''}`);
    } else {
      out.push('  No plan reviews in this window yet (run `project000 plan-review .` on risky or multi-file briefs).');
    }
  }
  const f = report.funnel;
  out.push('', `Where Your ${report.window_runs} Job(s) Went${gears}`);
  if (!report.window_runs) {
    out.push('  No jobs in this window yet — nothing to score. Ship a brief with `project000 run` and check back.');
  } else {
    const postFailed = f.post_review_failed ?? 0;
    const pad = Math.max(String(f.approved).length, String(f.caught_by_reviewer).length, String(postFailed).length);
    out.push(`  ${f.started} job(s) started`);
    out.push(`  ├─ ${f.stopped_before_review} stopped at Step 1–2 (Builder crashed or local tests failed — saved Reviewer tokens)`);
    out.push(`  └─ ${f.reached_reviewer} passed local tests → sent to Reviewer`);
    out.push(`       ├─ ${String(f.approved).padStart(pad)} APPROVED → ready to merge (${f.approved_try1} on Try #1 · ${f.approved_try2_plus} on Try #2+)`);
    if (postFailed > 0) {
      out.push(`       ├─ ${String(postFailed).padStart(pad)} APPROVED, then a git/PR/guard step failed (not a Reviewer catch)`);
    }
    out.push(`       └─ ${String(f.caught_by_reviewer).padStart(pad)} CAUGHT & STOPPED by Reviewer (bugs blocked before main)`);
    out.push('', 'Score by Crew Pairing (Builder → Reviewer · whole-run outcomes; end-to-end run duration)');
    out.push(...pairingTable(report.pairings ?? []));
    const withCi = (report.pairings ?? []).filter((r) => r.round1_ci);
    if (withCi.length) {
      for (const r of withCi) {
        const label = r.confidence?.label;
        const tier = typeof label === 'string' && label ? ` · ${label}` : '';
        out.push(`  95% Wilson CI (1st try): ${r.model} ${r.round1_ci.low_pct}–${r.round1_ci.high_pct}% (n=${r.runs})${tier}`);
      }
    }
  }
  out.push('', 'Heads-Up Drift Alerts');
  const cusum = Array.isArray(report.cusum_alerts) ? report.cusum_alerts : [];
  for (const a of report.drift_alerts) out.push(`  ⚠ ${a}`);
  for (const c of cusum) out.push(`  ⚠ [CUSUM] ${c.message}`);
  if (!report.drift_alerts.length && !cusum.length) out.push(`  None — no model shifted ≥ ${DRIFT_RATE_DROP} pts or doubled its typical time (needs ≥ ${DRIFT_MIN_RUNS} dated runs).`);
  out.push('', 'Repeated Mistakes (2+ times — fix at the surface!)');
  if (report.repeated_patterns.length) {
    for (const p of report.repeated_patterns) {
      const arrow = p.key === 'legacy_stop' ? '' : `  →  ${p.suggestion}`;
      out.push(`  ${p.count}×  ${p.label}${arrow}`);
    }
  } else out.push('  None — no failure repeated 2+ times. One-off accidents are never promoted.');
  const pc = report.prune_check;
  out.push('', 'Rule Hygiene (30-Day Prune Check)');
  out.push(`  Layer 1 size: ${pc.layer1_lines} / ${pc.layer1_limit} lines${pc.layer1_lines > pc.layer1_limit ? '  ⚠ over budget — prune before adding rules' : ' (healthy)'}`);
  out.push(`  Custom PROJECT-SPECIFIC rules: ${pc.custom_rule_blocks} block(s) · Stale (≥ ${pc.stale_days}d): ${pc.stale_custom_files.length}`);
  if (pc.stale_custom_files.length) {
    for (const s of pc.stale_custom_files) {
      out.push(`  Stale: ${s.file} — ${s.custom_blocks} custom block(s), untouched ${s.age_days} days → still earning its place?`);
    }
  }
  for (const u of pc.unverified_custom_files ?? []) {
    out.push(`  ⚠ Renewal evidence missing (${u.file}): add a PR/incident ref or dated trigger/revisit (YYYY-MM-DD) — bare "still relevant" edits do not reset the 30-day clock.`);
  }
  for (const w of pc.warnings) out.push(`  WARN  ${w}`);
  const ma = report.milestone_audit;
  out.push('', 'Milestone Audit (Tier 3)');
  out.push(ma
    ? `  ${ma.commits} / ${ma.threshold} commits since last dual-vendor sweep${ma.due ? '  ⚠ DUE — run a blind dual-vendor read-only sweep before the next release' : ''}`
    : '  Not available (no countable Git history in this target).');
  out.push('', 'Quick Guide');
  out.push('  • APPROVED = finished cleanly in ≤2 rounds; CAUGHT = Reviewer stopped bad code before main.');
  out.push('  • 1ST TRY % depends on BOTH seats: lock ONE strict Reviewer (e.g. Astra), then compare Builders or track drift over time.');
  out.push('  • "(not recorded)" = older runs before model-name logging was added (new runs show the exact model name).');
  out.push('  • Buffered gardening: park non-urgent friction notes in .handoff/garden.md during the week and fix shared root causes together in Weekly Kaizen.');
  return out.join('\n');
}

export function runKaizen(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) return fail('kaizen takes at most one [target-dir]. See --help.');
  if (values.days !== undefined && values.all) return fail('--days and --all cannot be combined.');
  const daysRaw = values.days ?? '7';
  if (!/^\d+$/.test(daysRaw) || +daysRaw < 1 || +daysRaw > 3650) return fail(`--days must be an integer 1..3650 (got ${daysRaw}).`);
  const target = path.resolve(positionals[0] ?? '.');
  let report;
  try {
    report = analyzeKaizen(target, { days: Number(daysRaw), all: Boolean(values.all) });
  } catch (err) {
    return fail(err.message);
  }
  console.log(values.json ? JSON.stringify(report, null, 2) : formatKaizenReport(report));
  return 0;
}
