// Setup & Updates: is this computer ready, is the project up to date, and which projects does Studio know about.
import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { api } from '../api/client';
import type { DoctorCheck, Job, LiveState, OsUpdate, PlanReviewSummary, ProjectState, UpgradeResponse } from '../api/types';
import { currentPlanApproval,type PlanApproval, type Tone } from '../lib/models';
import { GhostsPanel } from './GhostsPanel';
import { ModelPickerPanel } from './ModelPickerPanel';
import { ActionNote, isOutsideRun, useAction, type ActionMessage } from './QueueView';

function Row({ title, badge, tone = 'muted', children, actions }: {
  title: string; badge?: string; tone?: Tone; children?: ComponentChildren; actions?: ComponentChildren;
}): JSX.Element {
  return (
    <div class="row krow">
      <div class="grow">
        <strong>{title}</strong>{badge && <> <span class={`badge ${tone}`}>{badge}</span></>}
        {children}
      </div>
      {actions && <div class="controls">{actions}</div>}
    </div>
  );
}

// ── Doctor ──

const CHECK_NAMES: ReadonlyMap<string, string> = new Map([
  ['node', 'Node.js'], ['git', 'Git'], ['gh', 'GitHub'], ['claude', 'Claude Code'], ['codex', 'Codex'], ['srt', 'Sandbox'], ['project', 'Project hygiene'],
]);

function checkFace(check: DoctorCheck): { label: string; tone: Tone } {
  if (check.pending) return { label: 'Checking', tone: 'info' };
  if (check.status === 'PASS') return { label: 'Ready', tone: 'ok' };
  return check.required && check.status === 'FAIL' ? { label: 'Needs fixing', tone: 'err' } : { label: 'Optional', tone: 'warn' };
}

function DoctorRow({ check }: { check: DoctorCheck }): JSX.Element {
  const { label, tone } = checkFace(check);
  return (
    <Row title={CHECK_NAMES.get(check.id) ?? check.id} badge={label} tone={tone}>
      <p class="mono muted dev-only">{check.detail}</p>
      {check.fix && check.status !== 'PASS' && (
        <>
          <p class="meta dev-only">Fix: {check.fix}</p>
          <p class="meta plain-only">Turn on Developer View for the exact fix.</p>
        </>
      )}
    </Row>
  );
}

// ── OS upgrade ──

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

function osFace(update: OsUpdate): { label: string; tone: Tone } {
  if (update.updateAvailable) return { label: 'Update ready', tone: 'info' };
  return update.repoVersion ? { label: 'Up to date', tone: 'ok' } : { label: 'Version not recorded', tone: 'warn' };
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
      <p class="meta">This project is on {update.repoVersion ? `v${update.repoVersion}` : 'an unrecorded version'}. Installed: v{update.cliVersion}. Upgrading updates the shared rule files only and commits nothing.</p>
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
      {update.pendingReleases.length > 0 && (
        <details>
          <summary>What is new</summary>
          {update.pendingReleases.map((release) => (
            <div key={release.version} class="release">
              <strong>v{release.version} · {release.title}</strong>
              <ul>{release.highlights.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          ))}
        </details>
      )}
      <ActionNote message={message} />
      {output && <pre class="dev-only">{output}</pre>}
    </Row>
  );
}

// ── Sync and plan review ──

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
      : { text: reply.reason ?? 'Sync stopped before finishing. Developer View has the details.', tone: 'warn' };
  });
  return (
    <Row title="Sync and clean up" actions={<button type="button" id="syncbtn" class="btn" disabled={busy !== null || running || busyOutside} onClick={() => void sync()}>{busy ? 'Syncing' : 'Sync'}</button>}>
      <p class="meta">After you merge a pull request: downloads the merged work, removes merged branches and archives the finished brief.</p>
      <ActionNote message={message} />
      {output && <pre class="dev-only">{output}</pre>}
    </Row>
  );
}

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

function PlanReviewRow({ projectId, state, job, busyOutside, jobRefreshing, onJob }: {
  projectId: string; state: ProjectState; job: Job | null; busyOutside: boolean; jobRefreshing: boolean; onJob: SetupViewProps['onJob'];
}): JSX.Element {
  const { busy, message, run } = useAction();
  const { project } = state;
  const running = job?.status === 'running';
  const checking = running && job.mode === 'plan-review';
  const ready = project.hasBuilderBrief && !project.briefClosedReason;
  const latest = ready ? newestPlanJob(job, state.planReview) : null;
  const approval = currentPlanApproval(state.planReview, project.builderBriefBranch, jobRefreshing);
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

// ── Projects ──

function AddProjectRow({ onAdd, onBrowse }: { onAdd: SetupViewProps['onAddProject']; onBrowse: SetupViewProps['onBrowseFolder'] }): JSX.Element {
  const { busy, message, run } = useAction();
  const [path, setPath] = useState('');
  const add = (e: Event) => {
    e.preventDefault();
    if (!path.trim() || busy) return;
    void run('add', async () => {
      await onAdd(path.trim());
      setPath('');
      return { text: 'Project added.', tone: 'ok' };
    });
  };
  const browse = () => run('browse', async () => {
    const chosen = await onBrowse?.();
    if (chosen) setPath(chosen);
    return null;
  });
  return (
    <Row title="Add a project">
      <form class="additem" autocomplete="off" onSubmit={add}>
        <input type="text" class="mono" placeholder="/path/to/project" aria-label="Folder of the project to add" value={path} onInput={(e) => setPath(e.currentTarget.value)} />
        {onBrowse && <button type="button" class="btn" disabled={busy !== null} onClick={() => void browse()}>Browse...</button>}
        <button type="submit" class="btn primary" disabled={busy !== null || !path.trim()}>Add</button>
      </form>
      <ActionNote message={message} />
    </Row>
  );
}

function RemoveProjectRow({ name, running, onRemove }: { name: string; running: boolean; onRemove: () => Promise<void> }): JSX.Element {
  const { busy, message, run } = useAction();
  const [asking, setAsking] = useState(false);
  const remove = () => run('remove', async () => {
    setAsking(false);
    await onRemove();
    return null;
  });
  return (
    <Row
      title={`Remove ${name}`}
      actions={asking ? (
        <>
          <button type="button" class="btn" onClick={() => setAsking(false)}>Keep it</button>
          <button type="button" class="btn primary" onClick={() => void remove()}>Yes, remove</button>
        </>
      ) : <button type="button" class="btn" disabled={busy !== null || running} onClick={() => setAsking(true)}>{busy ? 'Removing' : 'Remove'}</button>}
    >
      <p class="meta">Takes this project off the Studio list. No files are deleted.</p>
      <ActionNote message={message} />
    </Row>
  );
}

// ── View ──

export interface SetupViewProps {
  // Null when no project is registered: only "Add a project" is shown then.
  current: { id: string; state: ProjectState; job: Job | null } | null;
  // The live pulse, which also covers runs that were not started from Studio.
  live: LiveState | null;
  // A run just ended here, so what it saved may not be in `current.state` yet.
  jobRefreshing: boolean;
  onAddProject: (path: string) => Promise<void>;
  // Omitted where the folder picker is not supported. Resolves to null when the picker was cancelled.
  onBrowseFolder?: () => Promise<string | null>;
  onRemoveProject: (id: string) => Promise<void>;
  // Files, branches or settings changed: reload what is shown.
  onChanged: () => Promise<void>;
  onJob: (projectId: string, job: Job) => void;
}

export function SetupView({ current, live, jobRefreshing, onAddProject, onBrowseFolder, onRemoveProject, onChanged, onJob }: SetupViewProps): JSX.Element {
  const running = current?.job?.status === 'running';
  const busyOutside = isOutsideRun(live, current?.job);
  return (
    <>
      <div class="phead"><h2>Setup &amp; Updates</h2></div>
      <p class="lede">Keep this computer ready and this project up to date.</p>

      {current && (
        <>
          <h3 class="sect">This project</h3>
          <div class="list block">
            {/* Keyed, so an open confirmation never carries over to another project. */}
            <UpgradeRow key={current.id} projectId={current.id} update={current.state.project.osUpdate} running={running} busyOutside={busyOutside} onChanged={onChanged} />
            <SyncRow projectId={current.id} running={running} busyOutside={busyOutside} onChanged={onChanged} />
            <PlanReviewRow projectId={current.id} state={current.state} job={current.job} busyOutside={busyOutside} jobRefreshing={jobRefreshing} onJob={onJob} />
          </div>
          {running && <p class="meta block">Upgrade, sync, plan check and remove unlock when the current run ends.</p>}
          {busyOutside && <p class="meta block">A run is in progress outside Studio. Upgrade, sync and plan check unlock when it ends.</p>}

          <h3 class="sect">Readiness <span class={`badge ${current.state.doctor.ok ? 'ok' : 'err'}`}>{current.state.doctor.ok ? 'Ready to run' : 'Needs attention'}</span></h3>
          <div class="list block">{current.state.doctor.checks.map((check) => <DoctorRow key={check.id} check={check} />)}</div>
        </>
      )}

      <h3 class="sect">Projects</h3>
      <div class="list block">
        <AddProjectRow onAdd={onAddProject} onBrowse={onBrowseFolder} />
        {current && <RemoveProjectRow name={current.state.project.name} running={running} onRemove={() => onRemoveProject(current.id)} />}
      </div>

      {current && (
        <>
          <ModelPickerPanel
            projectId={current.id} modelSettings={current.state.modelSettings} crew={current.state.crew} crewByGear={current.state.crewByGear}
            onSaved={() => void onChanged()}
          />
          <GhostsPanel ghosts={current.state.ghosts} />
        </>
      )}
    </>
  );
}
