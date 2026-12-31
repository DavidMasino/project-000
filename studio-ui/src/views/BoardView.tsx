// Mission Board: Present, Future and Past for the founder. Future also holds the cycle editor. Developer View adds the Launch Engine.
// The data-board-section, .bhead, .gear and .launcher-panel contracts are read by lib/ui-check.mjs.
import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { api } from '../api/client';
import type { CyclesDocument, Gear, Job, LiveState, ProjectState } from '../api/types';
import { Icon } from '../components/Icons';
import type { TabId } from '../components/Shell';
import {
  bucketBoardRuns, canDismissBoardItem, chunkDismissKeys, cleanupUnconfirmed, currentPlanApproval, dismissedBoardItems, endedUnclean,
  fmtDuration, fmtRelative, orphanDismissedLabel,
  type BoardItem, type FutureItem, type PlanApproval, type Tone,
} from '../lib/models';
import { CyclesView } from './CyclesView';
import { ActionNote, OUTSIDE_RUN_PROBLEM, gearConsequence, isOutsideRun, queueProblem, useAction } from './QueueView';

// ── Cards ──

// Built only from curated card text, never from raw run output, which can quote logs.
function fixPrompt(item: BoardItem, projectName: string): string {
  return [
    `Project: ${projectName}`,
    `Task: ${item.title}`,
    `Branch: ${item.branch ?? '(not recorded)'}`,
    `Status on the Mission Board: ${item.label}`,
    ...(item.prUrl ? [`Pull request: ${item.prUrl}`] : []),
    `What happened: ${item.summary}`,
    '',
    item.run?.board.status === 'parked'
      ? 'Inspect the parked stash and branch read-only, tell me whether this work is still needed, and propose the cleanest way to resolve it safely.'
      : 'Inspect this branch and its latest run receipt read-only, explain the root cause in plain English, and propose the cleanest next brick or fix.',
  ].join('\n');
}

function CopyFixPrompt({ prompt }: { prompt: string }): JSX.Element {
  const [note, setNote] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setNote('Copied. Paste it to your Architect.');
    } catch {
      setNote('The browser blocked copying.');
    }
  };
  return (
    <>
      <button type="button" class="btn" data-action="copy-fix-prompt" onClick={() => void copy()}>Copy Fix Prompt</button>
      <span class="meta" role="status">{note}</span>
    </>
  );
}

function RunCard({ item, projectName, busy, onDismiss, onRestore }: {
  item: BoardItem; projectName: string; busy: boolean; onDismiss?: () => void; onRestore?: () => void;
}): JSX.Element {
  const { run } = item;
  const took = typeof run?.duration_ms === 'number' ? ` · took ${fmtDuration(run.duration_ms)}` : '';
  const learning = run?.learning;
  const needsEye = item.kind === 'needs-attention';
  const fixable = needsEye || (item.kind === 'active' && run?.board?.stale === true);
  return (
    <article class="card" data-needs-eye={needsEye ? 'true' : undefined}>
      <div class="head">
        <span class={`badge ${item.tone}`}>{item.label}</span>
        {item.timestamp && <span class="meta num">{fmtRelative(item.timestamp, Date.now())}{took}</span>}
      </div>
      <p class="ctitle">{item.title}</p>
      <p class="muted">{item.summary}</p>
      {learning && (
        <details class="learn">
          <summary>30-second Learning Card</summary>
          <dl>
            <dt>What changed</dt><dd>{learning.what || 'Not recorded'}</dd>
            <dt>How it works</dt><dd>{learning.how || 'Not recorded'}</dd>
            <dt>Why it matters</dt><dd>{learning.why || 'Not recorded'}</dd>
            <dt>Watch out for</dt><dd>{learning.watch || 'Not recorded'}</dd>
          </dl>
        </details>
      )}
      <div class="dev-only">
        <p class="mono muted">{item.branch ?? 'No branch recorded'}{run?.verdict ? ` · ${run.verdict}` : ''}{run?.rounds ? ` · round ${run.rounds} of ${run.max_rounds ?? '?'}` : ''}</p>
        {run?.issue && <p class="mono muted">{run.issue}</p>}
      </div>
      {(item.prUrl || fixable || onDismiss || onRestore) && (
        <div class="foot">
          {item.prUrl && <a class="btn primary" href={item.prUrl} target="_blank" rel="noopener noreferrer">Open {item.prNumber === null ? 'pull request' : `PR #${item.prNumber}`}</a>}
          {fixable && <CopyFixPrompt prompt={fixPrompt(item, projectName)} />}
          {onDismiss && <button type="button" class="btn quiet" title="Moves this card to Past, where you can restore it" disabled={busy} onClick={onDismiss}>Dismiss</button>}
          {onRestore && <button type="button" class="btn quiet" disabled={busy} onClick={onRestore}>Restore</button>}
        </div>
      )}
    </article>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note: string; children: ComponentChildren }): JSX.Element {
  return (
    <section class="bsect" data-board-section={id} aria-labelledby={`bsect-${id}`}>
      <div class="bhead"><h3 id={`bsect-${id}`}>{title}</h3><span class="meta">{note}</span></div>
      {children}
    </section>
  );
}

const FUTURE_LABEL: Partial<Record<FutureItem['kind'], string>> = { 'north-star': 'North Star', cycle: 'Current cycle', 'next-priority': 'Next priority' };

function FuturePlan({ items }: { items: FutureItem[] }): JSX.Element {
  if (items.length === 0) return <div class="card empty">Nothing planned yet. Open Edit Cycles &amp; Weeks below to set a North Star.</div>;
  const planned = items.filter((item) => item.kind === 'planned' || item.kind === 'queued');
  return (
    <div class="card future">
      {items.map((item) => FUTURE_LABEL[item.kind] && (
        <div key={item.key}>
          <div class="flabel">{FUTURE_LABEL[item.kind]}{item.kind === 'north-star' ? ` · ${item.summary}` : ''}</div>
          <p>{item.title}</p>
        </div>
      ))}
      {planned.length > 0 && (
        <div>
          <div class="flabel">Planned next</div>
          <ul>{planned.map((item) => <li key={item.key}>{item.title} <span class="meta">{item.summary}</span></li>)}</ul>
        </div>
      )}
    </div>
  );
}

// ── Launch Engine (Developer View) ──

const GEARS: Record<Gear, { name: string; desc: string }> = {
  single: { name: 'Gear 1 · Single Run', desc: 'One brief, one branch, one reviewed pull request' },
  queue: { name: 'Gear 2 · Queue', desc: 'Unrelated briefs, each on its own branch' },
  mission: { name: 'Gear 3 · Linked Mission', desc: 'Dependent briefs stacked in order on one branch' },
};
const GEAR_IDS: readonly Gear[] = ['single', 'queue', 'mission'];

function singleProblem(project: ProjectState['project']): string | null {
  if (!project.hasBuilderBrief) return 'No brief is waiting. Approve one with your Architect first.';
  if (project.briefClosedReason) return 'The last brief already ran and its branch is closed. Gear 1 unlocks with a fresh brief.';
  if (project.builderBriefUnverifiable) return 'This brief is too large for Studio to verify. Run it from the terminal instead.';
  return null;
}

const STEPS = [['sync', 'Sync'], ['build', 'Build'], ['check', 'Checks'], ['test', 'Tests'], ['review', 'Review'], ['pr', 'Pull request']] as const;
const STEP_TONE: ReadonlyMap<string, Tone> = new Map([['done', 'ok'], ['running', 'info'], ['failed', 'err'], ['unknown', 'warn']]);

function jobOutcome(job: Job, approval: PlanApproval): { label: string; tone: Tone } {
  if (job.status === 'running') return job.cancelled || job.stopping ? { label: 'Stopping', tone: 'warn' } : { label: 'Running', tone: 'info' };
  if (cleanupUnconfirmed(job)) return { label: 'Cleanup not confirmed', tone: 'err' };
  if (job.cancelled) return { label: 'Stopped', tone: 'muted' };
  if (job.status !== 'done') return { label: 'Needs your eye', tone: 'warn' };
  if (job.dryRun) return { label: 'Dry run finished', tone: 'ok' };
  if (job.mode === 'plan-review') {
    // An approval that never reached the saved card is not one to rely on. Setup says the same.
    if (job.planVerdict === 'APPROVE' && job.exitCode === 0) {
      if (!job.planSaved) return { label: 'Plan approved (not saved)', tone: 'warn' };
      return approval.eligible ? { label: 'Plan approved', tone: 'ok' } : approval;
    }
    // A completed REVISE exits 1, so it is never 'done'. One that exits 0 is not a clean revision.
    return { label: 'Plan review did not finish', tone: 'warn' };
  }
  if (job.prUrl) return { label: 'Pull request ready', tone: 'ok' };
  return job.pr ? { label: 'Finished, no pull request confirmed', tone: 'warn' } : { label: 'Passed locally', tone: 'ok' };
}

function JobPanel({ projectId, job, approval, onJob }: { projectId: string; job: Job; approval: PlanApproval; onJob: BoardViewProps['onJob'] }): JSX.Element {
  const { busy, message, run } = useAction();
  const outcome = jobOutcome(job, approval);
  const stopping = job.cancelled || job.stopping;
  const cancel = () => run('cancel', async () => {
    const { job: next } = await api.cancelJob(projectId, job.jobId);
    onJob(projectId, next);
    return null;
  });
  return (
    <div class="stack">
      <div class="controls">
        <span class={`badge ${outcome.tone}`}>{outcome.label}</span>
        <span class="meta num">{job.mode === 'plan-review' ? 'Plan review' : GEARS[job.mode].name} · started {fmtRelative(job.startedAt, Date.now())}</span>
        {job.branch && <span class="mono muted">{job.branch}</span>}
        <span class="spacer" />
        {job.status === 'running' && (
          <button type="button" id="stopbtn" class="btn" disabled={busy !== null || stopping} onClick={() => void cancel()}>{stopping ? 'Stopping' : 'Cancel run'}</button>
        )}
      </div>
      {job.stepStatus && !job.dryRun && (
        <div class="controls">
          {STEPS.map(([key, label]) => {
            const status = job.stepStatus?.[key] ?? 'unknown';
            return <span key={key} class={`badge ${STEP_TONE.get(status) ?? ''}`}>{label} · {status}</span>;
          })}
        </div>
      )}
      <ActionNote message={message} />
      <pre id="joblog" aria-label="Run log">{job.logTail.length > 0 ? job.logTail.join('\n') : 'No output yet.'}</pre>
    </div>
  );
}

function LaunchEngine({ projectId, state, live, job, jobRefreshing, onJob }: Pick<BoardViewProps, 'projectId' | 'state' | 'live' | 'job' | 'jobRefreshing' | 'onJob'>): JSX.Element {
  const { project, queue } = state;
  const running = job?.status === 'running';
  const freshBrief = project.hasBuilderBrief && !project.briefClosedReason;
  // Opens by itself when there is something to launch or watch, until the toggle is used.
  const [chosenOpen, setChosenOpen] = useState<boolean | null>(null);
  const open = chosenOpen ?? (running || freshBrief || queue.pending.length > 0);
  const [gear, setGear] = useState<Gear>('single');
  // A typed Gear 1 branch belongs to the brief it was typed for: any other brief starts from its own branch again.
  // Gear 1 and Gear 3 never share a typed branch.
  const briefId = freshBrief ? `${project.builderBriefSha256}|${project.builderBriefBranch}` : null;
  const [typedBranch, setTypedBranch] = useState<{ briefId: string | null; value: string } | null>(null);
  const [missionBranch, setMissionBranch] = useState('');
  const [pr, setPr] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const { busy, message, run } = useAction();

  const singleValue = typedBranch?.briefId === briefId ? typedBranch.value : (freshBrief && project.builderBriefBranch) || '';
  const branch = (gear === 'single' ? singleValue : missionBranch).trim();
  // A plan check covers the current single brief only, so its result is never shown under Gear 2 or Gear 3.
  const approval = currentPlanApproval(state.planReview, singleValue.trim() || project.builderBriefBranch, jobRefreshing);
  const shownJob = job?.mode === 'plan-review' && !running && gear !== 'single' ? null : job;
  const consequence = gearConsequence(gear, pr);
  const problem = running ? 'A run is already in progress for this project.'
    : isOutsideRun(live, job) ? OUTSIDE_RUN_PROBLEM
    : (gear === 'single' ? singleProblem(project) : queueProblem(state, gear))
      ?? (gear !== 'queue' && !branch ? 'Enter a branch name first.' : null);

  const launch = () => run('launch', async () => {
    const { job: started } = await api.launch(projectId, {
      mode: gear, pr, dryRun,
      ...(gear === 'queue' ? {} : { branch }),
      // The run refuses to start if the brief changed after this page showed it.
      ...(gear === 'single' ? { expectedBriefSha256: project.builderBriefSha256 } : {}),
    });
    onJob(projectId, started);
    return null;
  });

  return (
    <section class="panel stack launcher-panel dev-only" aria-labelledby="launcher-title">
      <div class="phead">
        <h3 id="launcher-title" class="panel-title">Launch Engine</h3>
        <span class="spacer" />
        <button type="button" id="launcher-toggle" class="btn" aria-expanded={open} onClick={() => setChosenOpen(!open)}>{open ? 'Collapse' : 'Expand'}</button>
      </div>
      {open && (
        <>
          <div class="gears" role="group" aria-label="Gear">
            {GEAR_IDS.map((id) => (
              <button key={id} type="button" class={id === gear ? 'gear sel' : 'gear'} aria-pressed={id === gear} onClick={() => setGear(id)}>
                <strong>{GEARS[id].name}</strong><span class="gdesc">{GEARS[id].desc}</span>
              </button>
            ))}
          </div>
          <p class="meta">
            {gear === 'single'
              ? freshBrief ? `Next brief: ${project.builderBriefTitle ?? 'Untitled brief'}` : 'No fresh brief'
              : `Waiting in the queue: ${queue.pending.map((item) => item.title).join(', ') || 'nothing yet'}`}
          </p>
          <div class="controls">
            {gear === 'single' && <input type="text" class="mono" aria-label="Gear 1 branch name" placeholder="feat/my-next-task" maxLength={200} value={singleValue} onInput={(e) => setTypedBranch({ briefId, value: e.currentTarget.value })} />}
            {gear === 'mission' && <input type="text" class="mono" aria-label="Gear 3 mission branch name" placeholder="feat/my-mission" maxLength={200} value={missionBranch} onInput={(e) => setMissionBranch(e.currentTarget.value)} />}
            <label class="check"><input type="checkbox" checked={pr} onChange={(e) => setPr(e.currentTarget.checked)} />Open a pull request on PASS</label>
            <label class="check"><input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.currentTarget.checked)} />Dry run</label>
          </div>
          {consequence && <p class="meta">{consequence}</p>}
          <div class="controls">
            <button type="button" id="runbtn" class="btn primary" disabled={busy !== null || problem !== null} onClick={() => void launch()}>
              {busy ? 'Starting' : `Run ${GEARS[gear].name}`}
            </button>
            {problem && <span class="meta grow">{problem}</span>}
          </div>
          <ActionNote message={message} />
          {shownJob && <JobPanel projectId={projectId} job={shownJob} approval={approval} onJob={onJob} />}
        </>
      )}
    </section>
  );
}

// ── View ──

export interface BoardViewProps {
  projectId: string;
  state: ProjectState;
  // Why the last reload failed, or null. `state` is then the last one that did load.
  stateError: string | null;
  live: LiveState | null;
  job: Job | null;
  // A run just ended and the reload that followed has not finished, or could not read the project.
  jobRefreshing: boolean;
  // Reloads the project and asks the server to check GitHub again.
  onRefresh: () => Promise<void>;
  onJob: (projectId: string, job: Job) => void;
  onOpenTab: (tab: TabId) => void;
  // Reloads the project and the project list after a dismissal or restore, whether or not it worked.
  onDismissChanged: () => Promise<void>;
  onCyclesSaved: (id: string, cycles: CyclesDocument, cyclesVersion: string | null) => void;
}

const PAST_SHOWN = 5;

type ActionSection = 'present' | 'past';

export function BoardView(props: BoardViewProps): JSX.Element {
  const { projectId, state, live, job, jobRefreshing, onOpenTab } = props;
  const { project, github } = state;
  const [showAllPast, setShowAllPast] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [cyclesOpen, setCyclesOpen] = useState(false);

  const board = bucketBoardRuns({ ...state, job });
  const urgentPresent = board.present.filter((item) => !item.run?.board?.stale);
  const staleItems = board.present.filter((item) => item.run?.board?.stale === true);
  const dismissedItems = dismissedBoardItems(state.dismissedItems);
  const orphans = state.orphanDismissedRuns ?? [];
  const maxRetained = state.dismissedMaxRetained ?? 300;
  const past = [...dismissedItems, ...board.past];
  const pastTotal = dismissedItems.length + board.counts.past;
  const refresh = async () => {
    setRefreshing(true);
    await props.onRefresh();
    setRefreshing(false);
  };

  const gitUnknown = !project.statusOk || !state.git.statusOk;
  const checkingGithub = github.status === 'loading' || github.refreshing;

  // One change at a time. A failure is shown in the section whose button was pressed.
  const { busy, message, run } = useAction();
  const [actedIn, setActedIn] = useState<ActionSection>('present');
  const change = (section: ActionSection, work: () => Promise<void>) => {
    setActedIn(section);
    void run(section, async () => {
      try {
        await work();
      } finally {
        await props.onDismissChanged();
      }
      return null;
    });
  };
  // Stops at the first request that fails. Cards from earlier requests stay dismissed.
  const dismiss = (keys: string[]) => change('present', async () => {
    for (const chunk of chunkDismissKeys(keys)) await api.dismissRuns(projectId, chunk);
  });
  const restore = (key: string) => change('past', async () => {
    await api.restoreRun(projectId, key);
  });
  const actionError = (section: ActionSection) => message && actedIn === section && <p class={`note ${message.tone} action-error`} role="alert">{message.text}</p>;

  const dismissKey = (item: BoardItem): string | undefined => (canDismissBoardItem(item, checkingGithub) ? item.run?.board.runKey : undefined);
  const dismissableStaleKeys = staleItems.flatMap((item) => dismissKey(item) ?? []);
  const presentCard = (item: BoardItem) => {
    const runKey = dismissKey(item);
    return <RunCard key={item.key} item={item} projectName={project.name} busy={busy !== null} onDismiss={runKey ? () => dismiss([runKey]) : undefined} />;
  };

  const outsideRun = isOutsideRun(live, job);
  const historyUnreadable = state.playback?.runsStatus === 'error';
  const dismissalsUnreadable = state.dismissedSettingsStatus === 'error';
  // Said only when every source agrees. Anything unknown, or merely older or dismissed, is never shown as clear. Leftover
  // dismissals hide nothing, so they do not count.
  const otherwiseClear = board.present.length === 0 && !gitUnknown && project.dirtyCount === 0 && github.status === 'ok' && !checkingGithub
    && !project.osUpdate.updateAvailable && !live?.active && !cleanupUnconfirmed(job);
  const runUnsettled = jobRefreshing || endedUnclean(job);
  const allClear = otherwiseClear && dismissedItems.length === 0 && !dismissalsUnreadable && !runUnsettled && !historyUnreadable && !props.stateError;

  return (
    <>
      <div class="phead">
        <h2>Mission Board</h2>
        <span class="spacer" />
        <button type="button" id="refresh" class="btn" disabled={refreshing} onClick={() => void refresh()}>{refreshing ? 'Refreshing' : 'Refresh'}</button>
      </div>
      <p class="lede">What is waiting on you now, what is planned next, and what already shipped.</p>

      <Section id="present" title="Present" note="Waiting on you">
        <div class="bnotes">
          {cleanupUnconfirmed(job) && <div class="bnote warn" role="alert"><span>{job?.cleanupWarning ?? 'The last run had to be force-stopped. Check for leftover processes before starting another.'}</span></div>}
          {otherwiseClear && runUnsettled && <div class="bnote warn" role="status"><span>{jobRefreshing ? 'Updating the board after the last run…' : 'The last run stopped and needs your eye.'}</span></div>}
          {outsideRun && <div class="bnote"><span>A run is in progress on {live?.branch ?? 'this project'}.</span><button type="button" class="btn" onClick={() => onOpenTab('engine')}>Watch it</button></div>}
          {historyUnreadable && <div class="bnote warn"><span>Run history could not be read cleanly, so Studio cannot confirm everything is clear.</span></div>}
          {dismissalsUnreadable && <div class="bnote warn"><span>Your saved dismissals could not be read cleanly, so dismissed cards may show up here again and Studio cannot confirm everything is clear.</span></div>}
          {gitUnknown && <div class="bnote warn"><span>Git status could not be read, so Studio cannot confirm that everything is saved.</span></div>}
          {!gitUnknown && project.dirtyCount > 0 && <div class="bnote warn"><span>{project.dirtyCount} file{project.dirtyCount === 1 ? '' : 's'} on {project.branch ?? 'this branch'} not saved to Git yet.</span></div>}
          {project.osUpdate.updateAvailable && <div class="bnote"><span>Project 000 v{project.osUpdate.cliVersion} is ready for this project.</span><button type="button" class="btn" onClick={() => onOpenTab('setup')}>See update</button></div>}
          {checkingGithub && <div class="bnote"><span>Checking GitHub for pull requests.</span></div>}
          {!checkingGithub && github.status !== 'ok' && <div class="bnote"><span>GitHub is not available right now, so open pull requests may be missing here.</span></div>}
        </div>
        <div class="cards">
          {allClear && <div class="card allclear" role="status"><Icon name="check" /><span>All clear on {project.branch ?? 'this branch'}. Nothing is waiting on you.</span></div>}
          {urgentPresent.map(presentCard)}
          {!allClear && urgentPresent.length === 0 && (
            <div class="card empty">
              {staleItems.length > 0 ? 'Nothing urgent right now. Older unresolved work is listed below.' : 'No open cards right now.'}
              {dismissedItems.length > 0 && ` ${dismissedItems.length} dismissed, listed under Past.`}
            </div>
          )}
        </div>
        {actionError('present')}
        {staleItems.length > 0 && (
          <details class="stale-drawer">
            <summary>Older unresolved ({staleItems.length}) · over 14 days old</summary>
            <div class="controls">
              <span class="meta grow">Dismiss keeps your latest {maxRetained} entries per project (oldest roll off automatically).</span>
              {checkingGithub && <span class="meta">Waiting for GitHub check before dismissing.</span>}
              {!checkingGithub && dismissableStaleKeys.length > 0 && (
                <button type="button" class="btn" disabled={busy !== null} onClick={() => dismiss(dismissableStaleKeys)}>Dismiss all ({dismissableStaleKeys.length})</button>
              )}
            </div>
            <div class="cards">{staleItems.map(presentCard)}</div>
          </details>
        )}
      </Section>

      <LaunchEngine projectId={projectId} state={state} live={live} job={job} jobRefreshing={jobRefreshing} onJob={props.onJob} />

      <Section id="future" title="Future" note="Planned ahead">
        <FuturePlan items={board.future} />
        <div class="cycles-fold" data-cycles-fold="true">
          <button type="button" id="cycles-toggle" class="btn" aria-expanded={cyclesOpen} aria-controls="cycles-panel" onClick={() => setCyclesOpen((open) => !open)}>{cyclesOpen ? 'Hide Cycles & Weeks' : 'Edit Cycles & Weeks'}</button>
          {cyclesOpen && <div id="cycles-panel" class="cycles-panel"><CyclesView projectId={projectId} state={state} onSaved={props.onCyclesSaved} embedded /></div>}
        </div>
      </Section>

      <Section id="past" title="Past" note={`Shipped and archived · ${pastTotal}`}>
        <div class="cards">
          {past.length === 0 && <div class="card empty">Nothing shipped yet. Finished work lands here.</div>}
          {(showAllPast ? past : past.slice(0, PAST_SHOWN)).map((item) => {
            const runKey = dismissedItems.includes(item) ? item.run?.board.runKey : undefined;
            return <RunCard key={item.key} item={item} projectName={project.name} busy={busy !== null} onRestore={runKey ? () => restore(runKey) : undefined} />;
          })}
        </div>
        {past.length > PAST_SHOWN && (
          <button type="button" class="btn quiet" aria-expanded={showAllPast} onClick={() => setShowAllPast(!showAllPast)}>{showAllPast ? 'Show fewer' : `Show ${past.length - PAST_SHOWN} more`}</button>
        )}
        {pastTotal > past.length && (showAllPast || past.length <= PAST_SHOWN) && <p class="meta">Showing the newest {past.length} of {pastTotal}.</p>}
        {dismissedItems.length > 0 && <p class="meta">Dismissed cards: Keeps latest {maxRetained} entries per project (oldest roll off automatically).</p>}
        {actionError('past')}
        {orphans.length > 0 && (
          <details class="orphan-drawer">
            <summary>Leftover dismissals ({orphans.length}) · no longer active</summary>
            <p class="meta">These saved dismissals hide nothing right now. Keeps latest {maxRetained} entries per project.</p>
            <ul class="list">
              {orphans.map((orphan) => (
                <li key={orphan.key} class="row">
                  <div class="grow">{orphanDismissedLabel(orphan)}<div class="mono muted dev-only">{orphan.key}</div></div>
                  <button type="button" class="btn quiet" disabled={busy !== null} onClick={() => restore(orphan.key)}>Remove</button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>
    </>
  );
}
