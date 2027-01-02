// Live Engine v3.0 (docs/BLUEPRINT.md): the 10-node spine, standby safeguards, and step-by-step playback of recorded runs.
// Everything shown comes from the live pulse or a saved receipt. What neither one proves is labelled "Not recorded".
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { LinkedPr, LiveState, Playback, PlaybackItem } from '../api/types';
import { Icon, LabMark, type LabId } from '../components/Icons';
import {
  BLUEPRINT_SPINE_ANATOMY, OS_EXECUTION_GEARS, STANDBY_SAFEGUARDS, THREE_WALL_BOUNDARY, activeExecutionGear, buildPlaybackReplay,
  fmtDuration, fmtRelative, gearBadge, laneBadge, liveStandbyIds, passCounterLabel, summarizePlaybackItem,
  type PlaybackSummary, type ReplayDisclosures, type SpineStation, type Tone,
} from '../lib/models';

type NodeState = 'idle' | 'active' | 'passed' | 'blocked' | 'waiting' | 'skipped' | 'unrecorded';

interface NodeFace {
  state: NodeState;
  // Shown instead of the state's usual label when that would claim more than the evidence proves.
  label?: string;
  detail: string;
}

const NODE_FACE: Record<NodeState, { label: string; tone: Tone }> = {
  idle: { label: 'Idle', tone: 'muted' },
  active: { label: 'Active', tone: 'info' },
  passed: { label: 'Passed', tone: 'ok' },
  blocked: { label: 'Blocked', tone: 'err' },
  waiting: { label: 'Waiting', tone: 'info' },
  skipped: { label: 'Skipped', tone: 'muted' },
  unrecorded: { label: 'Not recorded', tone: 'muted' },
};

// The lab that holds the AI seat at a station, by station key. The other stations run no AI.
const STATION_SEAT: ReadonlyMap<string, { lab: LabId; label: string }> = new Map([
  ['architect_context', { lab: 'gemini', label: 'Gemini' }],
  ['plan_audit', { lab: 'codex', label: 'Codex' }],
  ['builder', { lab: 'claude', label: 'Claude' }],
  ['diff_audit', { lab: 'codex', label: 'Codex' }],
]);

// Whose color a flagship station carries, by station key.
const STATION_ROLE: ReadonlyMap<string, string> = new Map([
  ['architect_context', 'architect'], ['plan_audit', 'audit'], ['builder', 'builder'],
  ['local_fence', 'fence'], ['diff_audit', 'audit'], ['boss_merge', 'owner'],
]);

// The last pulse of a finished queue. It still carries its last brick's models, sandbox, and round, which are not the queue's.
const isQueueSummaryPulse = (live: LiveState): boolean => !live.active && live.queue !== null;

// One line per flagship station. A model or sandbox is named only when `live` (null in Playback) proves it for that station.
function stationSubtitle(key: string, live: LiveState | null): string | null {
  const usable = live && !live.stale && live.phase !== 'idle' && !isQueueSummaryPulse(live) ? live : null;
  const isPlanAudit = usable?.phase === 'plan_audit' || (usable?.phase === 'needs_human' && usable.stage === 'plan_audit');
  const plan = isPlanAudit ? usable : null;
  const run = isPlanAudit ? null : usable;
  switch (key) {
    case 'architect_context': return 'Architect · Antigravity';
    case 'plan_audit': return plan?.model_review || 'Plan Gate · Read-Only';
    case 'builder': return run?.model_build || 'Builder Seat';
    case 'local_fence': return run?.sandbox === 'srt' ? 'SawStop (srt) · Gates' : 'Local Fence · Checks & Gates';
    case 'diff_audit': return run?.model_review || 'Diff Gate · Read-Only';
    case 'boss_merge': return 'Human Owner · Final GO';
    default: return null;
  }
}

// ── Live pulse → stations ──

const PHASE_LABEL: ReadonlyMap<string, string> = new Map([
  ['architect_handoff', 'Brief handed over'],
  ['plan_audit', 'Plan audit running'],
  ['build', 'Builder writing code'],
  ['sandbox_verify', 'Local checks running'],
  ['diff_audit', 'Reviewer reading the change'],
  ['retry_loop', 'Going back to the Builder'],
]);
// The first pulse of a run is written as preflight begins, so it says nothing about station 01.
const PHASE_NODE: ReadonlyMap<string, string> = new Map([
  ['architect_handoff', '03'], ['plan_audit', '02'], ['build', '04'], ['retry_loop', '04'], ['sandbox_verify', '05'], ['diff_audit', '06'],
]);
// Verdicts that name their own station win over the phase the run was in when it stopped.
const VERDICT_NODE: ReadonlyMap<string, string> = new Map([
  ['BUILDER_ERROR', '04'], ['REVIEWER_ERROR', '06'], ['REVIEWER_TAMPER', '06'],
  ['PR_ERROR', '08'], ['APPROVED_STATE_CHANGED', '08'], ['SECRET_GUARD_BLOCKED', '08'],
]);
// Once the rounds have begun, the runner uses the plain ERROR verdict only when the attempt journal could not be written.
const JOURNAL_STAGES: ReadonlySet<string> = new Set(['build', 'retry_loop', 'sandbox_verify', 'diff_audit']);
// Stations 03–06 run strictly in order, so reaching one proves that the earlier ones finished.
const ORDERED = ['03', '04', '05', '06'];

// Guards that run after the Builder finished, although the runner files them under the builder stage and has not pulsed
// `sandbox_verify` yet. Same rule as POST_BUILD_GUARD_CODES in lib/studio-telemetry.mjs.
const POST_BUILD_GUARDS: ReadonlySet<unknown> = new Set(['HIDDEN_FILE_GUARD', 'LOCK_TESTS_ERROR', 'LOCKED_TESTS_MODIFIED']);
const isPostBuildGuard = (attempt: PlaybackItem['attempts'][number]): boolean => attempt.stage === 'builder' && POST_BUILD_GUARDS.has(attempt.reason_code);

// The closing line finish() in lib/runner.mjs writes: verdict, rounds, then the issue. Only this line is read, because
// Builder prose and RETRY lines in the same stream may mention a guard that did not stop the run.
const DONE_LINE = /^DONE\s+(\S+) after \d+\/\d+ round\(s\)(?: · (.*))?$/;
// The guard's own sentence opens the issue; its exact reason code may stand anywhere in it.
const GUARD_ISSUE = /^(?:hidden tracked-file guard|locked test file|lock_tests)/i;
const GUARD_CODE = /\b(?:HIDDEN_FILE_GUARD|LOCK_TESTS_ERROR|LOCKED_TESTS_MODIFIED)\b/;

// True when the pulse or its own saved receipt shows that a local-fence guard stopped the run right after the Builder.
function stoppedByPostBuildGuard(live: LiveState, items: PlaybackItem[]): boolean {
  // A queue adds its own line after the last DONE line, so the newest DONE line is searched for.
  const done = live.stream.map((line) => DONE_LINE.exec(line)).filter((match) => match !== null).at(-1);
  const issue = done?.[2] ?? '';
  // These guards always stop a run as NEEDS_HUMAN; other verdicts may quote free text that only mentions one.
  if (live.verdict === 'NEEDS_HUMAN' && done?.[1] === live.verdict && (GUARD_ISSUE.test(issue) || GUARD_CODE.test(issue))) return true;
  // The receipt is stamped between the first and the last pulse of its run, so an older run on this branch never matches.
  const from = Date.parse(live.started_at ?? '');
  const to = Date.parse(live.updated_at ?? '');
  const recorded = items.find((item) => {
    const at = Date.parse(item.timestamp ?? '');
    return item.branch === live.branch && item.verdict === live.verdict && item.rounds === live.round && at >= from && at <= to;
  });
  const last = recorded?.attempts.at(-1);
  // Only the final round's record explains the stop.
  return last !== undefined && last.attempt === recorded?.rounds && isPostBuildGuard(last);
}

function liveFaces(live: LiveState | null, items: PlaybackItem[]): Map<string, NodeFace> {
  const faces = new Map<string, NodeFace>(BLUEPRINT_SPINE_ANATOMY.map(({ id }) => [id, { state: 'idle', detail: 'The live pulse does not report on this station.' }]));
  if (!live || live.stale || live.phase === 'idle') return faces;
  const passBefore = (id: string) => {
    for (const earlier of ORDERED) if (earlier < id) faces.set(earlier, { state: 'passed', detail: 'Finished earlier in this run.' });
  };

  if (live.active) {
    const at = PHASE_NODE.get(live.phase);
    if (!at) return faces;
    if (at !== '02') passBefore(at);
    faces.set(at, { state: 'active', detail: PHASE_LABEL.get(live.phase) ?? 'Working now.' });
  } else if (live.phase === 'plan_audit') {
    faces.set('02', live.verdict === 'APPROVE' ? { state: 'passed', detail: 'The plan was approved.' } : { state: 'blocked', detail: 'The plan was not approved.' });
  } else if (live.phase === 'passed') {
    passBefore('07');
    if (githubPrUrl(live.pr_url)) {
      faces.set('08', { state: 'passed', detail: 'The pull request is open.' });
      faces.set('09', { state: 'waiting', detail: 'The merge decision is yours.' });
    }
  } else if (live.phase === 'needs_human' && live.verdict === 'PASS') {
    // finish() in lib/runner.mjs renames a PASS whose Git or pull request step failed, so only the run log can fail here.
    passBefore('07');
    faces.set('07', { state: 'blocked', detail: 'The Reviewer passed this change, but the run log could not be written.' });
    if (githubPrUrl(live.pr_url)) {
      faces.set('08', { state: 'passed', detail: 'The pull request is open.' });
      faces.set('09', { state: 'waiting', detail: 'The merge decision is yours.' });
    }
  } else if (live.phase === 'needs_human' && live.verdict === 'ERROR' && JOURNAL_STAGES.has(live.stage ?? '')) {
    // The round's own result is lost with its journal record, so the station it was in is neither passed nor blamed.
    const reached = PHASE_NODE.get(live.stage ?? '') ?? '04';
    passBefore(reached);
    faces.set(reached, { state: 'unrecorded', detail: 'The result of this station could not be saved.' });
    faces.set('07', { state: 'blocked', detail: 'The attempt journal could not be written.' });
  } else if (live.phase === 'needs_human') {
    // The plan check and the diff review share verdicts such as REVIEWER_TAMPER, so the stage decides first.
    let at = live.stage === 'plan_audit' ? '02' : VERDICT_NODE.get(live.verdict ?? '');
    if (!at) {
      const building = live.stage === 'build' || live.stage === 'retry_loop';
      at = building && stoppedByPostBuildGuard(live, items) ? '05' : PHASE_NODE.get(live.stage ?? '');
    }
    if (!at) return faces; // the pulse does not say where it stopped, so no station is blamed
    if (at !== '02') passBefore(at);
    faces.set(at, { state: 'blocked', detail: 'The last run stopped here.' });
  }
  return faces;
}

function liveHeadline(live: LiveState | null): { label: string; tone: Tone } {
  if (live?.stale) return { label: 'Idle · last pulse went quiet', tone: 'warn' };
  if (live?.active) return { label: `Live · ${PHASE_LABEL.get(live.phase) ?? 'Working'}`, tone: 'info' };
  if (live?.phase === 'passed') return { label: 'Idle · last run passed', tone: 'ok' };
  if (live?.phase === 'needs_human') return { label: 'Idle · last run needs your eye', tone: 'warn' };
  if (live?.phase === 'plan_audit') return live.verdict === 'APPROVE' ? { label: 'Idle · plan approved', tone: 'ok' } : { label: 'Idle · plan needs changes', tone: 'warn' };
  return { label: 'Idle', tone: 'muted' };
}

// ── Live safeguard flashes ──

// Which safeguards each project's current run has already shown. It outlives the view, so switching tabs or watching a
// recorded run never repeats a flash. `muted` ones stay lit without flashing.
interface LiveFlashEntry {
  runId: string;
  observed: Set<string>;
  muted: Set<string>;
}
const MAX_FLASH_PROJECTS = 50;
const LIVE_FLASH_MEMORY = new Map<string, LiveFlashEntry>();

function muteObserved(projectId: string): void {
  const entry = LIVE_FLASH_MEMORY.get(projectId);
  if (entry) for (const id of entry.observed) entry.muted.add(id);
}

// ── Recorded run → stations and steps ──

// Auto-replay: the time each step stays on screen, and how long a safeguard flashes (the length of the CSS animation).
const REPLAY_STEP_MS = 1200;
const REPLAY_FLASH_MS = 500;
// `idle` shows the full record. `playing` and `paused` show only what the steps played so far prove.
type ReplayMode = 'idle' | 'playing' | 'paused';
const NO_FLASH: ReadonlySet<string> = new Set();
const ALL_DISCLOSED: ReplayDisclosures = { showNeedsHumanBadge: true, showRoundHistoryNote: true };

const RECORDED_STATE: Record<PlaybackSummary['nodes'][number]['status'], NodeState> = {
  completed: 'passed', blocked: 'blocked', pending: 'waiting', skipped: 'skipped', unrecorded: 'unrecorded',
};

const GITHUB_PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const githubPrUrl = (url: string | null | undefined): string | null => (url && GITHUB_PR_URL.test(url) ? url : null);

// Station 09 covers both the merge and the local sync. GitHub proves only the merge, and no receipt records a sync.
function recordedFace(item: PlaybackItem, node: PlaybackSummary['nodes'][number]): NodeFace {
  const state = RECORDED_STATE[node.status];
  if (node.id === '09' && item.linked_pr?.merged_after_review === true) {
    return { state, label: 'Merged · Changed after review', detail: 'Merged on GitHub with a different commit than Studio reviewed.' };
  }
  return node.id === '09' && item.linked_pr.pr_state === 'MERGED'
    ? { state, label: 'Merged', detail: 'Merged on GitHub (local Sync not verified from logs).' }
    : { state, detail: node.detail };
}

interface Step {
  nodeId: string;
  title: string;
  label: string;
  tone: Tone;
  // Written only when the step is shown, so a replay never puts a later outcome into words early.
  body: () => string;
  // Raw receipt text, for Developer View only.
  raw: string | null;
  prUrl: string | null;
}

// Same station rule as STAGE_NODE in lib/studio-telemetry.mjs.
const STAGE_NODE: ReadonlyMap<unknown, string> = new Map([
  ['pre_build', '04'], ['builder', '04'], ['local_verification', '05'], ['radar', '05'], ['pre_review', '06'], ['reviewer', '06'],
]);

const asText = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

const missionBrick = (pr: LinkedPr): string => (
  pr.is_linked_mission && pr.queue_brick_index !== null ? ` This run was brick ${pr.queue_brick_index} of ${pr.queue_brick_total ?? '?'} in a linked mission.` : ''
);

function prSentence(pr: LinkedPr): string {
  const name = pr.pr_number === null ? 'The pull request' : `Pull request #${pr.pr_number}`;
  const state = pr.merged_after_review === true ? 'merged on GitHub with a different commit than reviewed'
    : pr.pr_state === 'MERGED' ? 'is confirmed merged' : pr.pr_state === 'OPEN' ? 'is open' : pr.pr_state === 'CLOSED' ? 'was closed without merging' : 'is linked, but its state is not confirmed';
  return `${name} ${state}.${missionBrick(pr)}`;
}

// What station 08 alone proves. How the pull request ended belongs to station 09.
function prOpenedSentence(pr: LinkedPr): string {
  return `${pr.pr_number === null ? 'A pull request was linked.' : `Pull request #${pr.pr_number} was opened.`}${missionBrick(pr)}`;
}

// The stations in order. Plan reviews follow station 02 and recorded rounds follow station 03, where they really happened.
// While `replaying`, stations 02 and 08 do not tell what a later step shows.
function playbackSteps(item: PlaybackItem, summary: PlaybackSummary, replaying: boolean): Step[] {
  return summary.nodes.flatMap((node): Step[] => {
    const face = recordedFace(item, node);
    const showsPr = (node.id === '08' || node.id === '09') && item.linked_pr.pr_url !== null;
    const opensPr = replaying && node.id === '08' && showsPr;
    const station: Step = {
      nodeId: node.id,
      title: `${node.num} · ${node.title}`,
      label: face.label ?? NODE_FACE[face.state].label,
      tone: NODE_FACE[face.state].tone,
      // A blocked station's detail is often raw tool output.
      body: () => {
        if (opensPr) return prOpenedSentence(item.linked_pr);
        if (face.label) return face.detail;
        if (showsPr) return prSentence(item.linked_pr);
        return node.status === 'blocked' ? 'This run stopped here.' : node.detail;
      },
      raw: !opensPr && (showsPr || node.status === 'blocked') ? node.detail : null,
      prUrl: showsPr ? githubPrUrl(item.linked_pr.pr_url) : null,
    };
    if (replaying && node.id === '02' && item.plan_reviews.length > 0) {
      Object.assign(station, { label: 'Checking', tone: 'info', body: () => 'Checking recorded plan reviews.', raw: null, prUrl: null } satisfies Partial<Step>);
    }
    if (node.id === '02') {
      return [station, ...item.plan_reviews.map((review, i): Step => {
        const verdict = asText(review.verdict);
        const blockers = Array.isArray(review.blockers) ? review.blockers.length : 0;
        return {
          nodeId: '02',
          title: `Plan review ${i + 1} of ${item.plan_reviews.length}`,
          label: verdict === 'APPROVE' ? 'Approved' : verdict === 'REVISE' ? 'Changes requested' : 'No clear result',
          tone: verdict === 'APPROVE' ? 'ok' : verdict === 'REVISE' ? 'warn' : 'muted',
          body: () => (blockers > 0 ? `The Reviewer listed ${blockers} problem${blockers === 1 ? '' : 's'} to fix before building.` : 'No blocking problems are recorded for this review.'),
          raw: [verdict, asText(review.timestamp)].filter(Boolean).join(' · ') || null,
          prUrl: null,
        };
      })];
    }
    if (node.id === '03') {
      return [station, ...summary.rounds.map((round, i): Step => {
        const attempt = item.attempts[i];
        return {
          nodeId: isPostBuildGuard(attempt) ? '05' : STAGE_NODE.get(attempt.stage) ?? '04',
          title: `Round ${round.round ?? '?'}${round.maxRounds === null ? '' : ` of up to ${round.maxRounds}`}`,
          label: round.tone === 'ok' ? 'Passed' : round.tone === 'warn' ? 'Sent back' : round.tone === 'err' ? 'Stopped' : 'No clear result',
          tone: round.tone,
          body: () => `${round.summary}.${round.duration === '—' ? '' : ` Took ${round.duration}.`}`,
          raw: [round.outcome, asText(attempt.reason_code), asText(attempt.issue)].filter(Boolean).join(' · '),
          prUrl: null,
        };
      })];
    }
    return [station];
  });
}

const runKey = (item: PlaybackItem): string => [item.run_id, item.timestamp, item.branch].join('|');

function runLabel(item: PlaybackItem, now: number): string {
  const pr = item.linked_pr;
  const name = pr.pr_number === null ? item.branch ?? 'Branch not recorded' : `PR #${pr.pr_number}`;
  const brick = pr.is_linked_mission && pr.queue_brick_index !== null ? `Brick ${pr.queue_brick_index}/${pr.queue_brick_total ?? '?'}` : null;
  const result = item.verdict === 'PASS' ? 'Passed' : item.verdict === 'DRY_RUN' ? 'Practice run' : item.verdict ? 'Did not pass' : 'No result recorded';
  return [name, brick, result, fmtRelative(item.timestamp, now)].filter(Boolean).join(' · ');
}

// ── Pieces ──

function AnatomyDialog({ station, face, isPlayback, onClose }: { station: SpineStation; face: NodeFace; isPlayback: boolean; onClose: () => void }): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  const { label, tone } = NODE_FACE[face.state];
  return (
    <dialog
      ref={dialog} class="anatomy" aria-labelledby="anatomy-title" onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div class="anatomy-body">
        <div class="phead">
          <span class="badge num">{station.num}</span>
          <h2 id="anatomy-title">{station.title}</h2>
          <span class="spacer" />
          <button type="button" class="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        <p>{station.plainEnglish}</p>
        <h3>What It Does NOT Do</h3>
        <p>{station.boundary}</p>
        <h3>{isPlayback ? 'In this run' : 'Right now'}</h3>
        <p><span class={`badge ${tone}`}>{face.label ?? label}</span></p>
        <details>
          <summary>Real code and receipts</summary>
          <p class="mono anatomy-code">{station.realCode}</p>
          <p class="mono anatomy-code">{face.detail}</p>
        </details>
      </div>
    </dialog>
  );
}

// The key of a flashing item names its run, so a new run mounts a new element and its one-shot animation starts again.
// `replayCaption` is null unless a recorded run is being replayed.
function SafeguardRail({ activeIds, flashIds, flashRunId, recorded, replayCaption, armed }: {
  activeIds: string[]; flashIds: ReadonlySet<string>; flashRunId: string; recorded: boolean; replayCaption: string | null; armed: boolean;
}): JSX.Element {
  return (
    <section class="panel standby" aria-labelledby="standby-title">
      <h3 id="standby-title" class="panel-title">Standby Safeguards</h3>
      <p class="meta">
        {recorded
          ? replayCaption ?? 'Highlighted safeguards fired in the selected run.'
          : armed
            ? activeIds.length > 0
              ? 'Highlighted safeguards fired while this run is active and clear once the run ends.'
              : 'Safeguards are armed while this run is active; mid-run triggers flash amber once (logged runs can be inspected in Playback).'
            : 'Armed automatically during runs. Pick a logged run to see which safeguards fired (preflight and Git-tamper aborts skip the run log).'}
      </p>
      <ul class="standby-list">
        {STANDBY_SAFEGUARDS.map((guard) => {
          const fired = activeIds.includes(guard.id);
          const flash = fired && flashIds.has(guard.id);
          return (
            <li key={`${guard.id}|${flash ? flashRunId : ''}`} class={fired ? (flash ? 'standby-item fired flash' : 'standby-item fired') : 'standby-item'}>
              <details>
                <summary>
                  <span class={`led ${fired ? 'warn' : !recorded && armed ? 'info' : 'idle'}`} aria-hidden="true" />
                  <span class="standby-name">{guard.name}</span>
                  <span class={fired ? 'badge warn' : 'badge'}>{fired ? 'Triggered' : guard.onDemand ? 'On-Demand' : !recorded && armed ? 'Armed' : 'Ready'}</span>
                </summary>
                <dl class="standby-facts">
                  <dt>Triggers when</dt><dd>{guard.triggersWhen}</dd>
                  <dt>Rule</dt><dd>{guard.rule}</dd>
                  <dt>Outcome</dt><dd>{guard.outcome}</dd>
                </dl>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function BoundaryTable(): JSX.Element {
  return (
    <div class="wall-scroll" role="region" aria-label="Honest 3-Wall Boundary" tabIndex={0}>
      <table class="walls">
        <thead><tr><th scope="col">Wall</th><th scope="col">What runs inside</th><th scope="col">What it enforces</th><th scope="col">What it does NOT enforce</th></tr></thead>
        <tbody>
          {THREE_WALL_BOUNDARY.map((row) => (
            <tr key={row.wall}><th scope="row">{row.wall}</th><td>{row.runsInside}</td><td>{row.enforces}</td><td>{row.doesNotEnforce}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const BRICK_FACE: ReadonlyMap<string, { label: string; tone: Tone }> = new Map([
  ['done', { label: 'done', tone: 'ok' }],
  ['running', { label: 'running', tone: 'info' }],
  ['failed', { label: 'stopped', tone: 'warn' }],
  ['error', { label: 'stopped', tone: 'warn' }],
  ['skipped', { label: 'not run', tone: 'muted' }],
]);

const FactBadge = ({ badge }: { badge: { label: string; tone: Tone } | null }): JSX.Element | null => (
  badge && <span class={`badge ${badge.tone}`}>{badge.label}</span>
);

// Why the last run stopped: a plan check that asked for changes, a plan check that broke off, or a run that needs a person.
function stopBadge(live: LiveState): { label: string; tone: Tone } | null {
  if (live.active || live.stale || live.phase !== 'needs_human') return null;
  if (live.stage !== 'plan_audit') return { label: 'Needs Human', tone: 'warn' };
  return live.verdict === 'REVISE' ? { label: 'Changes Requested', tone: 'warn' } : { label: 'Plan Check Stopped', tone: 'err' };
}

function LiveFacts({ live, now }: { live: LiveState | null; now: number }): JSX.Element {
  if (!live || live.phase === 'idle') return <p class="muted">Nothing is running. The stations light up when a real run starts.</p>;
  const started = Date.parse(live.started_at ?? '');
  const { check, tests } = live.sandbox_checks;
  const result = (value: boolean | null) => (value === null ? 'no result yet' : value ? 'passed' : 'failed');
  const prUrl = githubPrUrl(live.pr_url);
  const pass = passCounterLabel(live);
  return (
    <div class="engine-facts">
      <p>{live.brief ?? 'The brief title was not recorded.'}</p>
      <div class="controls">
        <FactBadge badge={stopBadge(live)} />
        <FactBadge badge={gearBadge(live.gear)} />
        <FactBadge badge={laneBadge(live.lane)} />
        {pass && <span class="badge">{pass}</span>}
        {live.active && Number.isFinite(started) && <span class="badge">Running for {fmtDuration(now - started)}</span>}
        {!live.active && <span class="badge">Last pulse {fmtRelative(live.updated_at, now)}</span>}
        {!isQueueSummaryPulse(live) && <span class="badge dev-only">Sandbox {live.sandbox ?? 'not recorded'} · check {result(check)} · tests {result(tests)}</span>}
        {live.branch && <span class="badge mono dev-only">{live.branch}</span>}
        {prUrl && <a class="btn" href={prUrl} target="_blank" rel="noopener noreferrer">Open pull request</a>}
      </div>
      {live.queue && live.queue.items.length > 0 && (
        <ol class="controls engine-bricks" aria-label="Queue progress">
          {live.queue.items.map((brick, i) => {
            const face = BRICK_FACE.get(brick.status) ?? { label: 'waiting', tone: 'muted' };
            return <li key={i} class={`badge ${face.tone}`} title={brick.name}>Brick {i + 1} {face.label}</li>;
          })}
        </ol>
      )}
    </div>
  );
}

function captionOfReplay(summary: PlaybackSummary, disclosures: ReplayDisclosures): string {
  if (!summary.hasRoundHistory) return 'Round-by-round history was not recorded for this run; safeguards flash at their best matching station from run receipts.';
  if (summary.roundHistoryNote && disclosures.showRoundHistoryNote) return 'Only part of the round history was recorded; remaining safeguards flash at their best matching station from run receipts.';
  return 'Safeguards flash once at the step where the run recorded them.';
}

function PlaybackPanel({ item, summary, steps, index, disclosures, playing, onMove, onTogglePlay }: {
  item: PlaybackItem; summary: PlaybackSummary; steps: Step[]; index: number; disclosures: ReplayDisclosures; playing: boolean;
  onMove: (index: number) => void; onTogglePlay: () => void;
}): JSX.Element {
  const step = steps[index];
  return (
    <div class="playback">
      {summary.roundHistoryNote && disclosures.showRoundHistoryNote && <p class="note playback-note"><strong>{summary.roundHistoryNote}</strong></p>}
      <div class="playback-step" aria-live="polite">
        <div class="controls">
          <span class="meta num">Step {index + 1} of {steps.length}</span>
          <span class={`badge ${step.tone}`}>{step.label}</span>
        </div>
        <p class="playback-title">{step.title}</p>
        <p>{step.body()}</p>
        {step.raw && <p class="mono muted dev-only">{step.raw}</p>}
        {step.prUrl && <a class="btn" href={step.prUrl} target="_blank" rel="noopener noreferrer">Open pull request</a>}
      </div>
      <div class="controls">
        <button type="button" class="btn" disabled={index === 0} onClick={() => onMove(index - 1)}>Previous</button>
        <button type="button" class="btn primary" disabled={index === steps.length - 1} onClick={() => onMove(index + 1)}>Next</button>
        <button type="button" class="btn" disabled={steps.length === 0} aria-pressed={playing} onClick={onTogglePlay}>{playing ? 'Pause' : 'Play'}</button>
        <span class="meta">Whole run took {fmtDuration(item.duration_ms)}</span>
        {item.verdict === 'NEEDS_HUMAN' && disclosures.showNeedsHumanBadge && <span class="badge warn">Needs Human</span>}
        <FactBadge badge={gearBadge(item.gear)} />
        <FactBadge badge={laneBadge(item.lane)} />
        {item.branch && <span class="badge mono dev-only">{item.branch}</span>}
      </div>
    </div>
  );
}

function playbackProblem(playback: Playback): string | null {
  if (playback.runsStatus === 'error') return 'The run history could not be read, so recorded runs may be missing here.';
  if (playback.attemptsStatus === 'error') return 'The round-by-round journal could not be read, so some rounds may be missing here.';
  if (playback.planReviewsStatus === 'error') return 'The plan review history could not be read, so some plan reviews may be missing here.';
  return null;
}

// ── View ──

// What is on screen: the live view, or a recorded run at rest, playing, or paused.
export type EngineShowing = 'live' | 'recorded' | 'playing' | 'paused';

export interface LiveEngineViewProps {
  projectId: string;
  // The newest live pulse. App holds the page's only live stream, so this view never opens its own.
  live: LiveState | null;
  // The live stream dropped, so `live` may be behind.
  interrupted: boolean;
  // Null until it has loaded.
  playback: Playback | null;
  // Told whenever what is on screen changes, and 'live' once this view is gone. Must stay the same function.
  onShowing: (showing: EngineShowing) => void;
}

// Keyed by project, so a selected run or an open drawer never carries over to another project.
export function LiveEngineView(props: LiveEngineViewProps): JSX.Element {
  return <Engine key={props.projectId} {...props} />;
}

function Engine({ projectId, live, interrupted, playback, onShowing }: LiveEngineViewProps): JSX.Element {
  const [selectedKey, setSelectedKey] = useState('');
  const [stepIndex, setStepIndex] = useState(0);
  const [openNode, setOpenNode] = useState<string | null>(null);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [replayMode, setReplayMode] = useState<ReplayMode>('idle');
  const [replayPass, setReplayPass] = useState(0);
  const [replayFlash, setReplayFlash] = useState<{ ids: ReadonlySet<string>; token: string } | null>(null);
  const stepIndexRef = useRef(0);
  const flashedInPassRef = useRef<Set<string>>(new Set());
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = live?.active === true;

  // A real clock for "running for" and "ago" labels. It never moves a station or a step.
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), running ? 1000 : 60_000);
    return () => clearInterval(timer);
  }, [running]);

  const items = playback?.items ?? [];
  const item = items.find((candidate) => runKey(candidate) === selectedKey) ?? null;
  const summary = item && summarizePlaybackItem(item);

  // The panel's ambient tint. A recorded run uses its own lane only, never the live pulse's.
  const rawLane = item
    ? item.lane
    : live && !live.stale && live.phase !== 'idle' && !isQueueSummaryPulse(live)
      ? live.lane
      : null;
  const activeLane = laneBadge(rawLane) ? (rawLane as 'green' | 'yellow' | 'red') : null;
  const activeGear = activeExecutionGear(item, live);

  // Stricter than `running`: a quiet or idle pulse arms and lights nothing, even when it still says active.
  const liveArmed = Boolean(live && live.active === true && !live.stale && live.phase !== 'idle');
  const liveRunId = live ? `${live.started_at ?? ''}|${live.branch ?? ''}` : '';
  const liveIds = liveStandbyIds(live);
  let mem = LIVE_FLASH_MEMORY.get(projectId);
  if (liveArmed) {
    if (!mem || mem.runId !== liveRunId) {
      if (!LIVE_FLASH_MEMORY.has(projectId) && LIVE_FLASH_MEMORY.size >= MAX_FLASH_PROJECTS) {
        const oldest = LIVE_FLASH_MEMORY.keys().next().value;
        if (oldest !== undefined) LIVE_FLASH_MEMORY.delete(oldest);
      }
      LIVE_FLASH_MEMORY.delete(projectId);
      mem = { runId: liveRunId, observed: new Set(), muted: new Set() };
      LIVE_FLASH_MEMORY.set(projectId, mem);
    }
    if (item) muteObserved(projectId);
    else for (const id of liveIds) mem.observed.add(id);
  } else if (!live || live.stale) {
    muteObserved(projectId); // The same run may come back, so it is not forgotten.
  } else {
    LIVE_FLASH_MEMORY.delete(projectId);
  }
  // A layout effect, because its cleanup also runs when the tab is left before delayed effects have started.
  useLayoutEffect(() => () => muteObserved(projectId), [projectId]);

  const replay = item && summary ? buildPlaybackReplay(item, summary) : null;
  const shownReplay = replayMode === 'idle' ? null : replay;
  const steps = item && summary ? playbackSteps(item, summary, shownReplay !== null) : [];
  const index = Math.min(stepIndex, Math.max(0, steps.length - 1));
  stepIndexRef.current = index;
  const disclosures = shownReplay ? shownReplay.disclosuresAt(index) : ALL_DISCLOSED;

  // A recorded run lights the server's triggers, plus the Git tamper verdict and the saved plan reviews. Only a replay
  // flashes them, each at the step that proves it.
  const firedIds = shownReplay ? shownReplay.firedIdsAt(index) : summary ? summary.activeStandbyIds : liveIds;
  const flashIds = item
    ? (shownReplay && replayFlash?.ids) || NO_FLASH
    : liveArmed ? new Set(liveIds.filter((id) => !LIVE_FLASH_MEMORY.get(projectId)?.muted.has(id))) : NO_FLASH;

  const clearFlash = (): void => {
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = null;
    setReplayFlash(null);
  };
  const stopReplay = (): void => {
    setReplayMode('idle');
    clearFlash();
  };
  const goToStep = (next: number): void => {
    stepIndexRef.current = next;
    setStepIndex(next);
  };
  // Flashes what this step proves, unless this pass has already shown it.
  const flashStep = (step: number, pass: number): void => {
    clearFlash();
    const ids = (replay?.newlyFiredIdsAt(step) ?? []).filter((id) => !flashedInPassRef.current.has(id));
    if (ids.length === 0) return;
    for (const id of ids) flashedInPassRef.current.add(id);
    setReplayFlash({ ids: new Set(ids), token: `replay:${selectedKey}:${pass}:${step}` });
    flashTimerRef.current = setTimeout(clearFlash, REPLAY_FLASH_MS);
  };
  const togglePlay = (): void => {
    if (replayMode === 'playing') {
      setReplayMode('paused');
      clearFlash();
      return;
    }
    if (!replay || steps.length === 0) return;
    if (replayMode === 'paused' && index < steps.length - 1) {
      setReplayMode('playing');
      return;
    }
    const pass = replayPass + 1;
    setReplayPass(pass);
    flashedInPassRef.current = new Set();
    goToStep(0);
    flashStep(0, pass);
    setReplayMode(steps.length <= 1 ? 'paused' : 'playing');
  };

  // Live pulses and the clock render this view more often than a step lasts, so the interval reads the newest render
  // from a ref instead of restarting with each one. A tick that lands before its cleanup sees the new mode and does nothing.
  const tick = (): void => {
    if (replayMode !== 'playing') return;
    const next = stepIndexRef.current + 1;
    if (next < steps.length) {
      goToStep(next);
      flashStep(next, replayPass);
    }
    if (next >= steps.length - 1) setReplayMode('paused'); // The last flash still runs its full time.
  };
  const tickRef = useRef(tick);
  tickRef.current = tick;
  const ticking = replayMode === 'playing' && replay !== null && steps.length > 1;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => tickRef.current(), REPLAY_STEP_MS);
    return () => clearInterval(timer);
  }, [ticking]);
  // The selected run can also drop out of the history by itself.
  const hasItem = item !== null;
  useEffect(() => {
    if (!hasItem) stopReplay();
  }, [hasItem]);
  const showing: EngineShowing = !hasItem ? 'live' : replayMode === 'idle' ? 'recorded' : replayMode;
  useEffect(() => onShowing(showing), [showing]);
  useEffect(() => () => onShowing('live'), []);
  useLayoutEffect(() => () => {
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
  }, []);

  const faces: Map<string, NodeFace> = shownReplay
    ? shownReplay.facesAt(index)
    : item && summary
      ? new Map(summary.nodes.map((node): [string, NodeFace] => [node.id, recordedFace(item, node)]))
      : liveFaces(live, items);
  const faceOf = (id: string): NodeFace => faces.get(id) ?? { state: 'unrecorded', detail: 'Not recorded' };
  const headline = item ? { label: 'Playback · recorded run', tone: 'info' as const } : liveHeadline(live);
  const isCurrent = (id: string): boolean => item !== null && steps[index]?.nodeId === id;
  const openStation = BLUEPRINT_SPINE_ANATOMY.find((station) => station.id === openNode);
  const problem = playback && playbackProblem(playback);

  return (
    <>
      <div class="phead">
        <h2>Live Engine</h2>
        <span class="spacer" />
        <span id="engine-status" class={`badge ${headline.tone}`}>{headline.label}</span>
      </div>
      <p class="lede">Ten stations every change passes through. Click one to see what it does, and what it does not do.</p>

      <section class="panel" aria-label="Engine" data-lane={activeLane ?? undefined}>
        <div class="engine-source">
          <label for="engine-run">Showing</label>
          <select
            id="engine-run" value={item ? selectedKey : ''}
            onChange={(e) => {
              stopReplay();
              setSelectedKey(e.currentTarget.value);
              goToStep(0);
            }}
          >
            <option value="">{running ? 'Live now' : 'Live view (idle)'}</option>
            {items.map((run) => <option key={runKey(run)} value={runKey(run)}>{runLabel(run, now)}</option>)}
          </select>
          {item && (
            <button
              type="button" class="btn quiet"
              onClick={() => {
                stopReplay();
                setSelectedKey('');
              }}
            >
              {running ? 'A run is live · Watch it' : 'Back to live view'}
            </button>
          )}
          {!playback && <span class="meta">Recorded runs are still loading.</span>}
          {playback && items.length === 0 && playback.runsStatus !== 'error' && <span class="meta">No runs recorded yet.</span>}
        </div>
        <ul class="gear-strip" aria-label="Execution modes">
          {OS_EXECUTION_GEARS.map((mode) => (
            <li
              key={mode.id}
              class={activeGear === mode.id ? 'gear-chip active' : 'gear-chip'}
              data-gear={mode.id}
              aria-current={activeGear === mode.id ? 'true' : undefined}
              title={mode.detail}
            >
              <span class="gear-chip-label">{mode.label}</span>
              <span class="gear-chip-short">{mode.short}</span>
            </li>
          ))}
        </ul>
        {problem && <p class="note warn">{problem}</p>}
        {interrupted && !item && <p class="note warn" role="status">Live updates are interrupted. This shows the last pulse received.</p>}

        <div class="engine-circuit" role="group" aria-label="10-node engine spine">
          <div class="spine-rail" aria-hidden="true">
            {BLUEPRINT_SPINE_ANATOMY.map(({ id }) => <span key={id} class={`spine-seg ${faceOf(id).state}${isCurrent(id) ? ' current' : ''}`} />)}
          </div>
          <ol class="spine">
            {BLUEPRINT_SPINE_ANATOMY.map((station) => {
              const { state, label = NODE_FACE[state].label } = faceOf(station.id);
              const { tone } = NODE_FACE[state];
              const seat = STATION_SEAT.get(station.key);
              const subtitle = stationSubtitle(station.key, item ? null : live);
              const current = isCurrent(station.id);
              return (
                <li key={station.id}>
                  <button
                    type="button" class={`spine-node ${state}${current ? ' current' : ''}`} data-node={station.num} data-seat={STATION_ROLE.get(station.key)}
                    aria-haspopup="dialog" aria-current={current ? 'step' : undefined} onClick={() => setOpenNode(station.id)}
                  >
                    <span class="spine-head">
                      <span class={`led ${state}`} aria-hidden="true" />
                      <span class="spine-num num">{station.num}</span>
                      {seat && <span class="spine-lab"><LabMark lab={seat.lab} size={14} /><span>{seat.label}</span></span>}
                      {station.key === 'boss_merge' && <span class="spine-owner"><Icon name="shield" size={14} /><span>Owner</span></span>}
                    </span>
                    <span class="spine-title">{station.title}</span>
                    {subtitle && <span class="spine-sub">{subtitle}</span>}
                    <span class={`badge ${tone}`}>{label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        {item && summary
          ? (
            <PlaybackPanel
              item={item} summary={summary} steps={steps} index={index} disclosures={disclosures} playing={replayMode === 'playing'}
              onMove={(next) => {
                stopReplay();
                goToStep(next);
              }}
              onTogglePlay={togglePlay}
            />
          )
          : <LiveFacts live={live} now={now} />}
      </section>

      <SafeguardRail
        activeIds={firedIds} flashIds={flashIds} flashRunId={item ? replayFlash?.token ?? '' : liveArmed ? liveRunId : ''}
        recorded={summary !== null} replayCaption={summary && shownReplay && captionOfReplay(summary, disclosures)} armed={liveArmed}
      />

      <section class="panel" aria-label="X-Ray">
        <div class="controls">
          <button type="button" id="xray-toggle" class="btn" aria-expanded={xrayOpen} aria-controls="xray-drawer" onClick={() => setXrayOpen(!xrayOpen)}>
            {xrayOpen ? 'Hide X-Ray' : 'Peek Inside'}
          </button>
          <span class="meta">The live log with secrets masked, and the honest limits of each safety wall.</span>
        </div>
        <div id="xray-drawer" class="xray-drawer" hidden={!xrayOpen}>
          <h3>Live log</h3>
          <pre id="xray-term">{live?.stream.length ? live.stream.join('\n') : 'No live log yet. Start a run and it appears here.'}</pre>
          <h3>Honest 3-Wall Boundary</h3>
          <BoundaryTable />
        </div>
      </section>

      {openStation && <AnatomyDialog key={openStation.id} station={openStation} face={faceOf(openStation.id)} isPlayback={item !== null} onClose={() => setOpenNode(null)} />}
    </>
  );
}
