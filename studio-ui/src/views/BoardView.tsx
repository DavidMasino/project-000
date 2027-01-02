// Mission Board: Present, Future and Past for the founder. Future also holds the cycle editor.
// Commands run from the Control Room, never from here. The one exception is the Boss-confirmed merge of a verified green
// pull request. lib/ui-check.mjs reads the data-board-section and .bhead contracts.
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api/client';
import type { CyclesDocument, Job, LiveState, ProjectState } from '../api/types';
import { Icon } from '../components/Icons';
import { MergeModal, type MergeTarget } from '../components/MergeModal';
import type { TabId } from '../components/Shell';
import { isOutsideRun, useAction } from '../lib/actions';
import {
  bucketBoardRuns, canDismissBoardItem, canMergeBoardItem, chunkDismissKeys, cleanupUnconfirmed, dismissedBoardItems, endedUnclean, fmtDuration,
  fmtRelative, orphanDismissedLabel,
  type BoardItem, type FutureItem,
} from '../lib/models';
import { CyclesView } from './CyclesView';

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

function RunCard({ item, projectName, busy, onDismiss, onRestore, onMerge }: {
  item: BoardItem; projectName: string; busy: boolean; onDismiss?: () => void; onRestore?: () => void; onMerge?: () => void;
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
      {(item.prUrl || fixable || onDismiss || onRestore || onMerge) && (
        <div class="foot">
          {onMerge && <button type="button" class="btn primary" data-action="merge-sync" disabled={busy} onClick={onMerge}>Merge &amp; Sync</button>}
          {item.prUrl && <a class={onMerge ? 'btn' : 'btn primary'} href={item.prUrl} target="_blank" rel="noopener noreferrer">Open {item.prNumber === null ? 'pull request' : `PR #${item.prNumber}`}</a>}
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
  // Kept here, not in the card: a merged card leaves Present at once, and the receipt must stay until the founder closes it.
  const [mergeTarget, setMergeTarget] = useState<MergeTarget | null>(null);
  useEffect(() => setMergeTarget(null), [projectId]);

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
  const outsideRun = isOutsideRun(live, job);
  // Only for cards that pass canMergeBoardItem, which proves the number and the head commit.
  const openMerge = (item: BoardItem) => setMergeTarget({
    projectId, projectName: project.name, prNumber: item.prNumber!, prTitle: item.title, prUrl: item.prUrl, initialHeadSha: item.run!.board.pr!.headRefOid!,
  });
  const presentCard = (item: BoardItem) => {
    const runKey = dismissKey(item);
    const mergeable = canMergeBoardItem(item);
    return (
      <RunCard
        key={item.key} item={item} projectName={project.name} busy={busy !== null || (mergeable && (outsideRun || job?.status === 'running'))}
        onDismiss={runKey ? () => dismiss([runKey]) : undefined} onMerge={mergeable ? () => openMerge(item) : undefined}
      />
    );
  };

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

      {mergeTarget && (
        <MergeModal key={`${mergeTarget.projectId}#${mergeTarget.prNumber}`} target={mergeTarget} onSettled={props.onRefresh} onClose={() => setMergeTarget(null)} />
      )}
    </>
  );
}
