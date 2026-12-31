// Weekly Kaizen: what the recorded runs say about the crew, with cautious scores and advisory drift alerts.
// Founder View reads in plain English (.plain-only); the exact statistics stay in Developer View (.dev-only).
// The [data-kaizen-window] and .krow[data-krow] contracts are read by lib/ui-check.mjs.
import type { JSX } from 'preact';
import type { Json, JsonObject, KaizenReport, KaizenWindow, ProjectState } from '../api/types';
import {
  confidenceBadge, fmtDuration, fmtRelative, formatKaizenModelName, plainCusumSummary, plainDriftAlert, plainUpkeepSummary,
} from '../lib/models';

const WINDOWS: readonly { id: KaizenWindow; label: string }[] = [
  { id: '7d', label: 'Last 7 days' }, { id: '30d', label: 'Last 30 days' }, { id: 'all', label: 'All time' },
];

// ── Reading the loosely typed parts of the report ──

const rec = (value: Json | undefined): JsonObject => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {});
const list = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const num = (value: Json | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const str = (value: Json | undefined): string => (typeof value === 'string' ? value : '');
const count = (value: Json | undefined): string => String(num(value) ?? '—');
const pct = (value: Json | undefined): string => (num(value) === null ? 'not known' : `${num(value)}%`);

const pairName = (pair: string): string => pair.split(' → ').map(formatKaizenModelName).join(' → ');

// The keys classifyRun in lib/kaizen.mjs emits. Its own labels can quote tool output, so they stay in Developer View.
const PATTERN_TEXT: ReadonlyMap<string, string> = new Map([
  ['builder_timeout', 'The Builder ran out of time'],
  ['builder_error', 'The Builder hit a tool problem'],
  ['reviewer_error', 'The Reviewer could not finish'],
  ['reviewer_timeout', 'The Reviewer ran out of time'],
  ['reviewer_tamper', 'Files changed during a read-only review'],
  ['reviewer_policy_refusal', 'The Reviewer declined to review'],
  ['secret_guard', 'A safety guard blocked a protected file'],
  ['pr_error', 'Opening the pull request failed after approval'],
  ['branch_integrity', 'The branch changed underneath the run'],
  ['queue_brief_changed', 'A queued brief changed after its check'],
  ['lock_tests_violation', 'Locked tests or the branch were changed'],
  ['local_test_failure', 'Tests failed before review'],
  ['local_check_failure', 'Project checks failed before review'],
  ['local_timeout', 'Local checks ran out of time'],
  ['local_cleanup_failed', 'A local check could not be confirmed stopped'],
  ['watchdog_cleanup_failed', 'A background process could not be confirmed stopped'],
  ['legacy_stop', 'An early run stopped with no detail recorded'],
]);
const patternText = (key: string): string => (
  PATTERN_TEXT.get(key) ?? (key.startsWith('reviewer_fail:') ? 'The Reviewer flagged the same kind of problem' : 'The same stop reason came up again')
);

// ── Sections ──

function Metric({ label, value, note }: { label: string; value: number; note: string }): JSX.Element {
  return <div class="metric"><div class="k">{label}</div><div class="v tabular-nums">{value}</div><p class="meta">{note}</p></div>;
}

function ModelRow({ pairing }: { pairing: JsonObject }): JSX.Element {
  const model = str(pairing.model);
  const confidence = confidenceBadge(str(rec(pairing.confidence).tier), num(pairing.runs));
  return (
    <div class="row krow" data-krow="model">
      <div class="grow">
        <strong>{pairName(model)}</strong>
        <p class="meta num">{count(pairing.pass)} of {count(pairing.runs)} approved, {count(pairing.round1_pass)} on the first try · typical run {fmtDuration(num(pairing.median_duration_ms))}</p>
        <p class="mono muted dev-only">{model}</p>
      </div>
      <div class="kstats">
        <span class="badge dev-only" title="Wilson 95% lower bound of the approval rate">Approved ≥ {pct(pairing.pass_lb_pct)}</span>
        <span class="badge dev-only" title="Wilson 95% lower bound of the first-try rate">First try ≥ {pct(pairing.round1_lb_pct)}</span>
        <span class={`badge ${confidence.tone}`}>{confidence.label}</span>
      </div>
    </div>
  );
}

function PlanRow({ planner }: { planner: JsonObject }): JSX.Element {
  const total = num(planner.total_reviews) ?? 0;
  const errors = num(planner.errors) ?? 0;
  return (
    <div class="row krow" data-krow="plan">
      <div class="grow">{total > 0 ? `${total} plan${total === 1 ? '' : 's'} checked before any code was written` : 'No plan reviews in this period.'}</div>
      {total > 0 && (
        <div class="kstats">
          <span class="badge ok">{count(planner.approved)} approved</span>
          <span class="badge">{count(planner.revised)} sent back</span>
          <span class="badge">{count(planner.traps_caught)} blockers found</span>
          {errors > 0 && <span class="badge warn">{errors} unfinished</span>}
        </div>
      )}
    </div>
  );
}

function PatternRow({ pattern }: { pattern: JsonObject }): JSX.Element {
  const newest = rec(list(pattern.runs)[0]);
  return (
    <div class="row krow" data-krow="pattern">
      <div class="grow">
        <strong>{patternText(str(pattern.key))}</strong>
        <p class="meta">Last seen {fmtRelative(str(newest.timestamp), Date.now())}{str(newest.branch) ? ` on ${str(newest.branch)}` : ''}</p>
        <p class="mono muted dev-only">{str(pattern.label)}</p>
      </div>
      <div class="kstats"><span class="badge warn">{count(pattern.count)} times</span></div>
    </div>
  );
}

function DriftList({ report, advisory }: { report: KaizenReport; advisory: ProjectState['kaizenAdvisory'] }): JSX.Element {
  const label = advisory.cusumAdvisory ? 'Advisory' : 'Alert';
  return (
    <div class="list block">
      {report.cusum_alerts.map(rec).map((alert) => (
        <div key={str(alert.message)} class="row krow">
          <div class="grow">
            <strong>{str(alert.seat) === 'reviewer' ? 'Reviewer' : 'Builder'} · {formatKaizenModelName(str(alert.model))}</strong>
            <p class="meta num">{plainCusumSummary(alert)}</p>
            <p class="mono muted dev-only">{str(alert.message)}</p>
          </div>
          <div class="kstats"><span class="badge dev-only">CUSUM</span><span class="badge warn">{label}</span></div>
        </div>
      ))}
      {report.drift_alerts.map(str).map((alert) => {
        const { heading, body } = plainDriftAlert(alert);
        return (
          <div key={alert} class="row krow">
            <div class="grow">
              <strong>{heading}</strong>
              <p class="meta plain-only">{body}</p>
              <p class="meta dev-only">{alert}</p>
            </div>
            <div class="kstats"><span class="badge warn">{label}</span></div>
          </div>
        );
      })}
      {report.cusum_alerts.length + report.drift_alerts.length === 0 && (
        <div class="row krow">
          <div class="grow muted">No drift alerts in this period.</div>
          <div class="kstats"><span class="badge plain-only">No alerts</span><span class="badge dev-only">CUSUM · {label}</span></div>
        </div>
      )}
    </div>
  );
}

function Upkeep({ report }: { report: KaizenReport }): JSX.Element {
  const { rules, audit } = plainUpkeepSummary(rec(report.prune_check), rec(report.milestone_audit));
  return (
    <div class="list block" data-health-section="upkeep">
      {[rules, audit].map((line, i) => (
        <div key={i} class="row krow">
          <div class="grow num"><span class="plain-only">{line.plain}</span><span class="dev-only">{line.dev}</span></div>
          <div class="kstats"><span class={`badge ${line.tone}`}>{line.badge}</span></div>
        </div>
      ))}
    </div>
  );
}

function Report({ report, advisory }: { report: KaizenReport; advisory: ProjectState['kaizenAdvisory'] }): JSX.Element {
  const { funnel } = report;
  return (
    <>
      <div class="metrics" data-kaizen-window={report.window}>
        <Metric label="Runs recorded" value={report.window_runs} note={`${funnel.stopped_before_review} stopped before review`} />
        <Metric label="Approved" value={funnel.approved} note={`${funnel.approved_try1} on the first try`} />
        <Metric label="Caught by the Reviewer" value={funnel.caught_by_reviewer} note={`of ${funnel.reached_reviewer} reviewed`} />
      </div>
      {report.malformed_lines > 0 && <p class="note warn block">{report.malformed_lines} logbook line{report.malformed_lines === 1 ? '' : 's'} could not be read, so these numbers may be low.</p>}

      <h3 class="sect">Model Track Record</h3>
      <p class="meta sect-note plain-only">
        Model pairs are ordered cautiously so small samples are discounted rather than taken at face value. Under {advisory.minSupportedRuns} runs is an early sample.
      </p>
      <p class="meta sect-note dev-only">
        The ≥ figures are Wilson 95% lower bounds: the rate each pair has proven so far, held down when there are few runs. Under {advisory.minSupportedRuns} runs is an early sample.
      </p>
      <div class="list block">
        {report.pairings.map((pairing) => <ModelRow key={str(pairing.model)} pairing={pairing} />)}
        {report.pairings.length === 0 && <div class="row muted">No reviewed runs in this period.</div>}
      </div>

      <h3 class="sect">Plan Reviews</h3>
      <div class="list block"><PlanRow planner={report.planner} /></div>

      <h3 class="sect">Drift</h3>
      <p class="meta sect-note plain-only">Watches for a steady slide in first-try approvals or a sudden slowdown. It is advice only and never blocks a run.</p>
      <p class="meta sect-note dev-only">CUSUM watches for a slow slide in first-try passes. It is advice and never blocks a run.</p>
      <DriftList report={report} advisory={advisory} />

      <h3 class="sect">Repeated Mistakes</h3>
      <div class="list block">
        {report.repeated_patterns.map(rec).map((pattern) => <PatternRow key={str(pattern.key)} pattern={pattern} />)}
        {report.repeated_patterns.length === 0 && <div class="row muted">Nothing went wrong the same way twice in this period.</div>}
      </div>

      <h3 class="sect">Upkeep</h3>
      <Upkeep report={report} />
    </>
  );
}

// ── View ──

export interface KaizenViewProps {
  window: KaizenWindow;
  onWindow: (window: KaizenWindow) => void;
  // The report for exactly this project and window, or null until it has loaded.
  report: KaizenReport | null;
  failed: boolean;
  onRetry: () => void;
  advisory: ProjectState['kaizenAdvisory'];
  // Inside Health, which already has the page heading.
  embedded?: boolean;
}

export function KaizenView({ window, onWindow, report, failed, onRetry, advisory, embedded = false }: KaizenViewProps): JSX.Element {
  return (
    <>
      <div class="phead">
        {embedded ? <h3 class="sect">Weekly Kaizen</h3> : <h2>Weekly Kaizen</h2>}
        <span class="spacer" />
        <div class="controls" role="group" aria-label="Period">
          {WINDOWS.map(({ id, label }) => <button key={id} type="button" class="pill" aria-pressed={id === window} onClick={() => onWindow(id)}>{label}</button>)}
        </div>
      </div>
      <p class="lede">Small improvements from your real run history: what passed, what got caught, and what keeps repeating.</p>
      {failed && (
        <div class="note warn block" role="alert">
          <div class="controls"><span class="grow">{report ? 'The newest numbers could not be loaded. These are the last ones that did.' : 'This report could not be loaded, so no numbers are shown.'}</span><button type="button" class="btn" onClick={onRetry}>Try again</button></div>
        </div>
      )}
      {report ? <Report report={report} advisory={advisory} /> : !failed && <div class="empty" role="status">Loading this period.</div>}
    </>
  );
}
