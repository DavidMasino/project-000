// Queue (Developer View only): the briefs waiting for the next batch, who would build and review them, and Run.
// Also home to the two helpers every view with a button shares: `useAction` and `ActionNote`.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { ApiError, api } from '../api/client';
import type { Gear, Job, LiveState, ProjectState, QueueItem } from '../api/types';

// ── One button press at a time, always ending in a visible result ──

export interface ActionMessage {
  text: string;
  tone: 'ok' | 'warn' | 'err';
}

export interface Action {
  // Name of the work in progress, or null.
  busy: string | null;
  message: ActionMessage | null;
  run: (name: string, work: () => Promise<ActionMessage | null>) => Promise<void>;
}

export function useAction(): Action {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<ActionMessage | null>(null);
  const run = async (name: string, work: () => Promise<ActionMessage | null>) => {
    setBusy(name);
    setMessage(null);
    try {
      setMessage(await work());
    } catch (err) {
      setMessage({
        text: err instanceof ApiError ? err.message : 'Studio could not be reached, so it is not known whether this went through. Refresh before trying again.',
        tone: 'err',
      });
    } finally {
      setBusy(null);
    }
  };
  return { busy, message, run };
}

export function ActionNote({ message }: { message: ActionMessage | null }): JSX.Element {
  return <div role="status">{message && <p class={`note ${message.tone}`}>{message.text}</p>}</div>;
}

// ── Runs started outside Studio, such as from the terminal ──

export const OUTSIDE_RUN_PROBLEM = 'A run is already in progress outside Studio. Wait for it to finish before launching here.';
export const isOutsideRun = (live: LiveState | null, job: Job | null | undefined): boolean => live?.active === true && job?.status !== 'running';

// ── What the next batch would really be ──

// What a gear does beyond its name, in one line, or null when there is nothing to add.
export function gearConsequence(gear: Gear, pr: boolean): string | null {
  if (gear === 'queue') return pr ? null : 'Without "Open a pull request on PASS", Gear 2 stops after the first local pass and skips remaining briefs.';
  return gear === 'mission' ? 'Linked mission commits each passing brick locally on the mission branch, even with PR unchecked.' : null;
}

const REFUSED = /refuse to start|queue folder could not be read/;
const UNREADABLE = /^(.+): could not be read safely$/;
const PROTECTED_BRANCHES = ['main', 'master', 'HEAD'];
// The rules of `git check-ref-format --branch`, which the runner applies to every brief before the first step.
function isGitBranch(name: string): boolean {
  if (/^[-/]|[/.]$|\.\.|@\{|[\x00-\x1f\x7f\s~^:?*[\\]/.test(name)) return false;
  return name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
}
const byFile =(a: { file: string }, b: { file: string }) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);

// The same choice as lib/queue.mjs: briefs in file-name order, the first `maxItems` of them. A brief the server could
// not read is missing from `pending` and only named in `warnings`, but the runner still counts it, so it is added back.
function nextBatch(queue: ProjectState['queue']): { batch: QueueItem[]; all: QueueItem[] } {
  const unreadable = queue.warnings.flatMap((warning): QueueItem[] => {
    const file = UNREADABLE.exec(warning)?.[1];
    return file ? [{ file, title: file, branch: null, eligible: false, previewed: false }] : [];
  });
  const all = [...queue.pending, ...unreadable].sort(byFile);
  return { batch: all.slice(0, queue.maxItems), all };
}

// Why Gear 2 (`queue`) or Gear 3 (`mission`) cannot start right now, or null when it can.
export function queueProblem(state: ProjectState, mode: 'queue' | 'mission'): string | null {
  const refusal = state.queue.warnings.find((warning) => REFUSED.test(warning));
  if (refusal) return `The queue would refuse to start: ${refusal}.`;
  const { batch } = nextBatch(state.queue);
  if (batch.length === 0) return 'No briefs are queued yet. Your Architect adds them after your GO.';
  const broken = batch.filter((item) => !item.eligible);
  if (broken.length > 0) return `The whole batch would stop before its first step. Fix or remove: ${broken.map((item) => item.title).join(', ')}.`;
  if (mode === 'queue') {
    // Gear 3 puts every step on one mission branch, so the branches named in the briefs only matter to Gear 2.
    const seen = new Set<string>();
    for (const { title, branch } of batch) {
      if (!branch) continue;
      if (PROTECTED_BRANCHES.includes(branch)) return `“${title}” targets ${branch}, which is protected. Give it its own feature branch.`;
      if (!isGitBranch(branch)) return `“${title}” has an invalid branch name (${branch}). Give it a valid one, like feat/my-next-task.`;
      if (seen.has(branch)) return `Two briefs in this batch target the branch ${branch}. Give each brief its own.`;
      seen.add(branch);
    }
  }
  const badModel = state.crewByGear[mode].items.flatMap((item) => [item.builderSlug, item.reviewerSlug]).find((slug) => slug?.startsWith('-'));
  if (badModel) return `The whole batch would stop before its first step: ${badModel} is not a valid model name.`;
  if (state.crewByGear.queue.unverified) return 'A queued brief is too large for Studio to verify. Run this batch from the terminal instead.';
  return null;
}

// ── View ──

export interface QueueViewProps {
  projectId: string;
  state: ProjectState;
  live: LiveState | null;
  job: Job | null;
  onJob: (projectId: string, job: Job) => void;
}

export function QueueView({ projectId, state, live, job, onJob }: QueueViewProps): JSX.Element {
  const [pr, setPr] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const { busy, message, run } = useAction();
  const { queue } = state;
  const { batch, all } = nextBatch(queue);
  const crew = new Map(state.crewByGear.queue.items.map((item) => [item.file, item]));
  const problem = job?.status === 'running' ? 'A run is already in progress for this project.'
    : isOutsideRun(live, job) ? OUTSIDE_RUN_PROBLEM : queueProblem(state, 'queue');
  const consequence = gearConsequence('queue', pr);

  const launch = () => run('launch', async () => {
    const { job: started } = await api.launch(projectId, { mode: 'queue', pr, dryRun });
    onJob(projectId, started);
    return { text: dryRun ? 'Dry run started. Nothing will be changed.' : 'The queue is running. Follow it on the Mission Board or the Live Engine.', tone: 'ok' };
  });

  return (
    <>
      <div class="phead">
        <h2>Queue</h2>
        <span class="spacer" />
        <span class="badge">{all.length} waiting</span>
        <span class="badge">{queue.doneCount} done</span>
        <span class={`badge ${queue.failedCount > 0 ? 'warn' : ''}`}>{queue.failedCount} parked</span>
      </div>
      <p class="lede">Approved briefs waiting to run, in order. Each batch takes up to {queue.maxItems}.</p>

      <div class="list block">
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
      {queue.warnings.map((warning) => <p key={warning} class="note warn block">{warning}</p>)}

      <section class="panel stack" aria-labelledby="queue-run-title">
        <h3 id="queue-run-title" class="panel-title">Run the next batch</h3>
        <div class="controls">
          <label class="check"><input type="checkbox" checked={pr} onChange={(e) => setPr(e.currentTarget.checked)} />Open a pull request on PASS</label>
          <label class="check"><input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.currentTarget.checked)} />Dry run</label>
        </div>
        {consequence && <p class="meta">{consequence}</p>}
        <p class="meta">Dependent briefs belong in Gear 3 on the Mission Board. {gearConsequence('mission', pr)}</p>
        <div class="controls">
          <button type="button" id="queue-launch" class="btn primary" disabled={busy !== null || problem !== null} onClick={() => void launch()}>
            {busy ? 'Starting' : 'Run Gear 2 · Queue'}
          </button>
          {problem && <span class="meta grow">{problem}</span>}
        </div>
        <ActionNote message={message} />
      </section>

      {queue.lastDigest && (
        <details class="panel">
          <summary>Last queue run</summary>
          <pre>{queue.lastDigest}</pre>
        </details>
      )}
    </>
  );
}
