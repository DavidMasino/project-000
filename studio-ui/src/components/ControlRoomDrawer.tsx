// The Control Room: the one place in Studio that runs Project 000 commands. Developer View only, opened from #control-room-btn.
import type { JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api/client';
import type { Gear, Job, LiveState, OsUpdate, PlanReviewSummary, ProjectState, UpgradeResponse } from '../api/types';
import {
  ActionNote, OUTSIDE_RUN_PROBLEM, gearConsequence, isOutsideRun, nextBatch, queueProblem, useAction, type ActionMessage,
} from '../lib/actions';
import { cleanupUnconfirmed, currentPlanApproval, fmtRelative, type PlanApproval, type Tone } from '../lib/models';
import { Icon } from './Icons';
import { ReleaseNotes, Row, onVersion, osFace } from './Rows';

type OnJob = (projectId: string, job: Job) => void;

// ── Run Engine ──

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
    // An approval that never reached the saved card is not one to rely on. The plan check row says the same.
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

function JobPanel({ projectId, job, approval, onJob }: { projectId: string; job: Job; approval: PlanApproval; onJob: OnJob }): JSX.Element {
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

// `singleValue` is the Gear 1 branch. The drawer owns it, because the plan approval depends on it too.
function RunEngine({ projectId, state, live, job, approval, singleValue, onSingleValue, onJob }: {
  projectId: string; state: ProjectState; live: LiveState | null; job: Job | null; approval: PlanApproval;
  singleValue: string; onSingleValue: (value: string) => void; onJob: OnJob;
}): JSX.Element {
  const { project, queue } = state;
  const running = job?.status === 'running';
  const freshBrief = project.hasBuilderBrief && !project.briefClosedReason;
  const [gear, setGear] = useState<Gear>('single');
  // Gear 1 and Gear 3 never share a typed branch.
  const [missionBranch, setMissionBranch] = useState('');
  const [pr, setPr] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const { busy, message, run } = useAction();

  const branch = (gear === 'single' ? singleValue : missionBranch).trim();
  // A plan check covers the current single brief only, so its result is never shown under Gear 2 or Gear 3.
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
    <section class="panel stack launcher-panel" data-control-section="run" aria-labelledby="launcher-title">
      <h3 id="launcher-title" class="panel-title">Run Engine</h3>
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
        {gear === 'single' && <input type="text" class="mono" aria-label="Gear 1 branch name" placeholder="feat/my-next-task" maxLength={200} value={singleValue} onInput={(e) => onSingleValue(e.currentTarget.value)} />}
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
    </section>
  );
}

// ── Plan check ──

// The finished plan check held by Studio when it is newer than the saved card, otherwise null.
function newestPlanJob(job: Job | null, review: PlanReviewSummary | null): Job | null {
  if (!job || job.mode !== 'plan-review' || job.status === 'running') return null;
  if (!review) return job;
  const jobAt = Date.parse(job.finishedAt ?? job.startedAt ?? '');
  const savedAt = Date.parse(review.timestamp ?? '');
  // An unsaved check never replaced the card, so a tie or an unreadable time counts for the check, not for the older card.
  return (job.planSaved ? jobAt > savedAt : !(jobAt < savedAt)) ? job : null;
}

// `approval` judges the saved card, which is what a run relies on.
function planJobFace(job: Job, approval: PlanApproval): { label: string; tone: Tone } {
  if (job.cancelled || job.cleanupWarning || job.forcedKill) return { label: 'Did not finish', tone: 'warn' };
  // The CLI exits 1 for a completed REVISE. Any other code means the check broke, whatever verdict it printed.
  if (job.planVerdict === 'REVISE' && job.exitCode === 1) return { label: job.planSaved ? 'Changes requested' : 'Changes requested (not saved)', tone: 'warn' };
  if (job.planVerdict !== 'APPROVE' || job.exitCode !== 0) return { label: 'Did not finish', tone: 'warn' };
  if (!job.planSaved) return { label: 'Approved (not saved)', tone: 'warn' };
  return approval;
}

function PlanReviewSection({ projectId, state, job, approval, busyOutside, onJob }: {
  projectId: string; state: ProjectState; job: Job | null; approval: PlanApproval; busyOutside: boolean; onJob: OnJob;
}): JSX.Element {
  const { busy, message, run } = useAction();
  const { project } = state;
  const running = job?.status === 'running';
  const checking = running && job.mode === 'plan-review';
  const ready = project.hasBuilderBrief && !project.briefClosedReason;
  const latest = ready ? newestPlanJob(job, state.planReview) : null;
  const readyFace = latest ? planJobFace(latest, approval) : approval;
  const face = checking ? { label: 'Checking now', tone: 'info' as const } : ready ? readyFace : { label: 'No brief waiting', tone: 'muted' as const };
  const start = () => run('plan', async () => {
    const { job: started } = await api.planReview(projectId);
    onJob(projectId, started);
    return null;
  });
  return (
    <Row title="Check the plan first" badge={face.label} tone={face.tone} actions={<button type="button" id="planbtn" class="btn" disabled={busy !== null || running || busyOutside || !ready} onClick={() => void start()}>{busy ? 'Starting' : 'Check plan'}</button>}>
      <p class="meta">
        {ready ? `The Reviewer reads “${project.builderBriefTitle ?? 'the current brief'}” and looks for problems before any code is written.` : 'This unlocks when your Architect writes a fresh brief.'}
      </p>
      {latest && !latest.planSaved && (
        <p class="note warn">The latest check did not save its result to .handoff/plan-review.md.{state.planReview ? ' The file there is from an earlier check.' : ''} Run the check again before you rely on it.</p>
      )}
      <ActionNote message={message} />
    </Row>
  );
}

// ── Queued briefs (read-only: Gear 2 above runs them) ──

function QueuePreview({ state }: { state: ProjectState }): JSX.Element {
  const { queue } = state;
  const { batch, all } = nextBatch(queue);
  const crew = new Map(state.crewByGear.queue.items.map((item) => [item.file, item]));
  return (
    <section class="panel stack" data-control-section="queue" aria-labelledby="control-queue-title">
      <div class="phead">
        <h3 id="control-queue-title" class="panel-title">Queued briefs</h3>
        <span class="spacer" />
        <span class="badge">{all.length} waiting</span>
        <span class="badge">{queue.doneCount} done</span>
        <span class={`badge ${queue.failedCount > 0 ? 'warn' : ''}`}>{queue.failedCount} parked</span>
      </div>
      <p class="meta">Approved briefs waiting to run, in order. Gear 2 above takes up to {queue.maxItems} per batch. Dependent briefs belong in Gear 3.</p>
      <div class="list">
        {all.length === 0 && <div class="row"><div class="grow muted">Nothing is waiting. Your Architect queues approved briefs here.</div></div>}
        {all.map((item, i) => {
          const who = crew.get(item.file);
          const next = batch.includes(item);
          return (
            <div key={item.file} class="row krow">
              <span class="badge">{i + 1}</span>
              <div class="grow">
                <strong>{item.title}</strong>
                <p class="mono muted">{item.branch ?? 'No branch named'} · {item.file}</p>
                <p class="meta">{who ? `${who.builderLabel} builds · ${who.reviewerLabel} reviews` : 'Crew not known yet'}</p>
              </div>
              <div class="kstats">
                {item.eligible ? <span class={`badge ${next ? 'info' : ''}`}>{next ? 'Next batch' : 'Later batch'}</span> : <span class="badge warn">Will be refused</span>}
              </div>
            </div>
          );
        })}
      </div>
      {queue.warnings.map((warning) => <p key={warning} class="note warn">{warning}</p>)}
      {queue.lastDigest && (
        <details>
          <summary>Last queue run</summary>
          <pre>{queue.lastDigest}</pre>
        </details>
      )}
    </section>
  );
}

// ── Sync ──

function SyncRow({ projectId, running, busyOutside, onChanged }: { projectId: string; running: boolean; busyOutside: boolean; onChanged: () => Promise<void> }): JSX.Element {
  const { busy, message, run } = useAction();
  const [output, setOutput] = useState('');
  const sync = () => run('sync', async () => {
    setOutput('');
    const reply = await api.sync(projectId);
    setOutput(reply.output);
    await onChanged();
    return reply.ok
      ? { text: 'Synced. You have the latest merged work, and finished branches are tidied up.', tone: 'ok' }
      : { text: reply.reason ?? 'Sync stopped before finishing. The details are below.', tone: 'warn' };
  });
  return (
    <Row title="Sync and clean up" actions={<button type="button" id="syncbtn" class="btn" disabled={busy !== null || running || busyOutside} onClick={() => void sync()}>{busy ? 'Syncing' : 'Sync'}</button>}>
      <p class="meta">After you merge a pull request: downloads the merged work, removes merged branches and archives the finished brief.</p>
      <ActionNote message={message} />
      {output && <pre>{output}</pre>}
    </Row>
  );
}

// ── Project 000 upgrade ──

// Never claims "nothing changed" on trust: the server compares the rule files before and after, and null means it could not.
function upgradeMessage({ ok, dryRun, result, changedFiles }: UpgradeResponse): ActionMessage {
  if (ok && dryRun) {
    const files = Array.isArray(result?.files) ? result.files : [];
    const pending = files.flatMap((file) => (file !== null && typeof file === 'object' && !Array.isArray(file) && file.action !== 'up-to-date' && typeof file.rel === 'string' ? [file.rel] : []));
    return { text: pending.length > 0 ? `Preview only, nothing changed. The upgrade would update: ${pending.join(', ')}.` : 'Preview only. The rule files already match this version.', tone: 'ok' };
  }
  if (ok) {
    if (changedFiles === null) return { text: 'The upgrade finished, but Studio could not confirm which files changed. Look through the rule files before you commit.', tone: 'warn' };
    return { text: changedFiles.length > 0 ? `Upgraded: ${changedFiles.join(', ')}. Nothing was committed, so review the changes first.` : 'Already up to date. No file changed.', tone: 'ok' };
  }
  if (changedFiles === null) return { text: 'The upgrade failed, and Studio could not confirm whether any rule file changed. Look through them before going on.', tone: 'err' };
  if (changedFiles.length > 0) return { text: `The upgrade stopped partway. Already changed: ${changedFiles.join(', ')}. Review them, then run it again.`, tone: 'err' };
  return { text: 'The upgrade stopped before changing any file. The usual cause is unsaved edits, or custom rules outside the protected blocks.', tone: 'warn' };
}

function UpgradeRow({ projectId, update, running, busyOutside, onChanged }: { projectId: string; update: OsUpdate; running: boolean; busyOutside: boolean; onChanged: () => Promise<void> }): JSX.Element {
  const { busy, message, run } = useAction();
  const [output, setOutput] = useState('');
  const [asking, setAsking] = useState(false);
  const { label, tone } = osFace(update);
  const upgrade = (dryRun: boolean) => run(dryRun ? 'preview' : 'upgrade', async () => {
    setOutput('');
    if (!dryRun) setAsking(false);
    const reply = await api.upgrade(projectId, { dryRun });
    setOutput(reply.output);
    if (!dryRun) await onChanged();
    return upgradeMessage(reply);
  });
  return (
    <Row
      title="Project 000 rules" badge={label} tone={tone}
      actions={(
        <>
          <button type="button" class="btn" disabled={busy !== null || running || busyOutside} onClick={() => void upgrade(true)}>{busy === 'preview' ? 'Checking' : 'Preview'}</button>
          <button type="button" class={update.updateAvailable ? 'btn primary' : 'btn'} disabled={busy !== null || running || busyOutside || asking} onClick={() => setAsking(true)}>{busy === 'upgrade' ? 'Upgrading' : 'Upgrade'}</button>
        </>
      )}
    >
      <p class="meta">This project is on {onVersion(update)}. Installed: v{update.cliVersion}. Upgrading updates the shared rule files only and commits nothing.</p>
      {asking && (
        <div class="note warn stack" role="group" aria-label="Confirm upgrade">
          {/* The same 5 files as ZONE1_FILES in lib/zone1.mjs. */}
          <p>This updates the 5 shared rule files: AGENTS.md, PROFILE.md, GEMINI.md, CLAUDE.md and .github/pull_request_template.md. SECURITY.md is not touched. Your custom project-specific blocks are preserved, and nothing is committed.</p>
          <div class="controls">
            <button type="button" class="btn primary" disabled={busy !== null || running || busyOutside} onClick={() => void upgrade(false)}>Confirm upgrade</button>
            <button type="button" class="btn" disabled={busy !== null} onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      <ReleaseNotes update={update} />
      <ActionNote message={message} />
      {output && <pre>{output}</pre>}
    </Row>
  );
}

// ── Drawer ──

export interface ControlRoomDrawerProps {
  projectId: string;
  state: ProjectState;
  // The live pulse, which also covers runs that were not started from Studio.
  live: LiveState | null;
  job: Job | null;
  // A run just ended here, so what it saved may not be in `state` yet.
  jobRefreshing: boolean;
  onJob: OnJob;
  // Files, branches or settings changed: reload what is shown.
  onChanged: () => Promise<void>;
  onClose: () => void;
}

// Render it keyed by project, so typed branches and an open confirmation never carry over to another one.
export function ControlRoomDrawer({ projectId, state, live, job, jobRefreshing, onJob, onChanged, onClose }: ControlRoomDrawerProps): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => dialog.current?.showModal(), []);
  // A native close also fires `onClose`, exactly like Escape.
  const close = () => {
    if (typeof dialog.current?.close === 'function' && dialog.current.open) dialog.current.close();
    else onClose();
  };

  const { project } = state;
  const running = job?.status === 'running';
  const busyOutside = isOutsideRun(live, job);

  // A typed Gear 1 branch belongs to the brief it was typed for: any other brief starts from its own branch again.
  const freshBrief = project.hasBuilderBrief && !project.briefClosedReason;
  const briefId = freshBrief ? `${project.builderBriefSha256}|${project.builderBriefBranch}` : null;
  const [typedBranch, setTypedBranch] = useState<{ briefId: string | null; value: string } | null>(null);
  const singleValue = typedBranch?.briefId === briefId ? typedBranch.value : (freshBrief && project.builderBriefBranch) || '';
  // Judged once for the whole drawer, so the plan check and the run log can never disagree.
  const effectiveSingleBranch = singleValue.trim() || project.builderBriefBranch;
  const approval = currentPlanApproval(state.planReview, effectiveSingleBranch, jobRefreshing);

  return (
    <dialog
      ref={dialog} id="control-room" class="control-room" aria-labelledby="control-room-title" onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div class="control-room-body">
        <div class="phead">
          <Icon name="sliders" tile="info" />
          <h2 id="control-room-title">Control Room</h2>
          <button type="button" id="control-room-close" class="icon-btn" aria-label="Close Control Room" onClick={close}><Icon name="close" /></button>
        </div>
        <p class="meta">Everything that runs a command for {project.name}, in one place.</p>
        {running && <p class="note">Plan check, sync and upgrade unlock when the current run ends.</p>}
        {busyOutside && <p class="note">A run is in progress outside Studio. Plan check, sync and upgrade unlock when it ends.</p>}

        <RunEngine
          projectId={projectId} state={state} live={live} job={job} approval={approval}
          singleValue={singleValue} onSingleValue={(value) => setTypedBranch({ briefId, value })} onJob={onJob}
        />
        <section class="list" data-control-section="plan" aria-label="Check the plan first">
          <PlanReviewSection projectId={projectId} state={state} job={job} approval={approval} busyOutside={busyOutside} onJob={onJob} />
        </section>
        <QueuePreview state={state} />
        <section class="list" data-control-section="sync" aria-label="Sync and clean up">
          <SyncRow projectId={projectId} running={running} busyOutside={busyOutside} onChanged={onChanged} />
        </section>
        <section class="list" data-control-section="upgrade" aria-label="Project 000 rules">
          <UpgradeRow projectId={projectId} update={project.osUpdate} running={running} busyOutside={busyOutside} onChanged={onChanged} />
        </section>
      </div>
    </dialog>
  );
}
