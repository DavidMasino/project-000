// The Boss's confirmation before one pull request is merged: a live check first, then one explicit click, then a receipt that
// claims only what the server proved. The Board owns it, so it stays open when the card under it moves to Past.
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api } from '../api/client';
import type { MergeMethod, MergePrResult, PrCheckBucket, PrCheckItem, PrChecks, PrPrecheckResponse } from '../api/types';
import { Icon } from './Icons';

export interface MergeTarget {
  projectId: string;
  projectName: string;
  prNumber: number;
  prTitle: string;
  prUrl: string | null;
  // The head commit on the card when the dialog was opened.
  initialHeadSha: string;
}

export interface MergeModalProps {
  target: MergeTarget;
  // The merge was answered, whatever the outcome: reload the Board.
  onSettled: () => Promise<void>;
  onClose: () => void;
}

// 'failed' means the live check failed, never the merge: every answer to a merge is 'settled'.
type Phase = 'checking' | 'ready' | 'failed' | 'merging' | 'settled';

interface Receipt {
  tone: 'ok' | 'info' | 'warn' | 'err';
  text: string;
  detail?: string;
  commit?: string | null;
  merged: boolean;
}

const METHODS: { value: MergeMethod; label: string }[] = [
  { value: 'merge', label: 'Create a merge commit' },
  { value: 'squash', label: 'Squash and merge' },
  { value: 'rebase', label: 'Rebase and merge' },
];

const CHECKS_SHOWN = 8;
const BUCKETS: Record<PrCheckBucket, { order: number; label: string; tone: string }> = {
  failed: { order: 0, label: 'Failed', tone: 'err' },
  pending: { order: 1, label: 'Pending', tone: 'info' },
  unknown: { order: 2, label: 'Unclear', tone: 'warn' },
  passed: { order: 3, label: 'Passed', tone: 'ok' },
  neutral: { order: 4, label: 'Neutral', tone: 'muted' },
};
// The server counts neutral and skipped checks together; only each check's own state tells them apart.
const checkLabel = ({ bucket, state }: PrCheckItem): string => (bucket === 'neutral' && state === 'SKIPPED' ? 'Skipped' : BUCKETS[bucket].label);

const liveHeadOf = ({ pr }: PrPrecheckResponse): string | null =>
  (typeof pr.headRefOid === 'string' && /^[0-9a-f]{40}$/i.test(pr.headRefOid) ? pr.headRefOid : null);

// Why this pull request cannot be merged right now, or null. The server checks everything again before it merges.
function blockReasonOf(precheck: PrPrecheckResponse): string | null {
  if (precheck.externalRunActive) return 'An external project000 run is active — wait for it to finish before merging.';
  if (!precheck.gitClean) {
    return precheck.dirtyCount > 0
      ? 'Your local working tree has unsaved changes — commit or stash before merging.'
      : 'Local Git status could not be verified — check your repository before merging.';
  }
  if (!precheck.baseBranch) return 'No local main or master base branch was found.';
  if (precheck.runsStatus === 'error' || precheck.runsMalformed > 0) return 'Local Studio run history could not be read cleanly.';
  if (!precheck.mergeReadiness.eligible) return precheck.mergeReadiness.reason || 'This pull request is not ready to merge.';
  return liveHeadOf(precheck) ? null : 'GitHub did not report a full 40-character head commit SHA.';
}

function receiptOf(result: MergePrResult, prNumber: number): Receipt {
  if (result.merged === true) {
    const commit = result.mergeCommitOid;
    return result.synced
      ? { tone: 'ok', merged: true, commit, text: `Merged PR #${prNumber} on GitHub and synced your local base branch.` }
      : {
        tone: 'warn', merged: true, commit, text: `Merged PR #${prNumber} on GitHub — local sync not confirmed.`,
        detail: result.syncReason || 'Check your local repository status before syncing.',
      };
  }
  switch (result.mergeState) {
    case 'pending':
      return { tone: 'info', merged: false, text: `GitHub accepted the merge request, but PR #${prNumber} is still open (for example, waiting in a merge queue). Local sync did not run.` };
    case 'blocked': return { tone: 'warn', merged: false, text: result.error || 'Merge was blocked by a safety check.' };
    case 'failed': return { tone: 'err', merged: false, text: result.error || 'GitHub refused to merge the pull request.' };
    default:
      return { tone: 'warn', merged: false, text: result.error || 'The merge outcome could not be confirmed automatically. Check GitHub before retrying or running project000 sync.' };
  }
}

// A merge request that ended without a usable result. Only a clear refusal proves that nothing was merged.
function errorReceipt(err: unknown): Receipt {
  const refused = err instanceof ApiError && (err.status < 500 || err.body.merged === false);
  return {
    tone: 'err', merged: false,
    text: err instanceof ApiError ? err.message : 'Studio could not be reached.',
    detail: refused ? undefined : 'It is not known whether the pull request was merged. Check GitHub before trying again.',
  };
}

function CheckList({ checks }: { checks: PrChecks }): JSX.Element {
  const items = [...checks.items].sort((a, b) => BUCKETS[a.bucket].order - BUCKETS[b.bucket].order).slice(0, CHECKS_SHOWN);
  return (
    <div class="merge-checks">
      <p>
        {checks.passed} passed · {checks.failed} failed · {checks.pending} pending
        {checks.unknown > 0 && ` · ${checks.unknown} unclear`}
        {checks.neutral > 0 && ` · ${checks.neutral} neutral or skipped`}
      </p>
      {checks.truncated && <p class="meta">GitHub may not have listed every check.</p>}
      {items.length > 0 && (
        <ul>
          {items.map((item, i) => (
            <li key={i}><span>{item.name}</span><span class={`badge ${BUCKETS[item.bucket].tone}`}>{checkLabel(item)}</span></li>
          ))}
        </ul>
      )}
      {checks.total > items.length && <p class="meta">Showing {items.length} of {checks.total} checks.</p>}
    </div>
  );
}

function Facts({ precheck, initialHeadSha }: { precheck: PrPrecheckResponse; initialHeadSha: string }): JSX.Element {
  const { pr, baseBranch } = precheck;
  const headChanged = typeof pr.headRefOid === 'string' && pr.headRefOid.toLowerCase() !== initialHeadSha.toLowerCase();
  const workingTree = precheck.gitClean ? 'Clean' : precheck.dirtyCount > 0 ? `${precheck.dirtyCount} unsaved file(s)` : 'Status could not be read';
  return (
    <dl class="merge-facts">
      <dt>Repository</dt><dd>{precheck.originSlug}</dd>
      <dt>Merges into</dt><dd>{pr.baseRefName ?? 'Unknown'}</dd>
      <dt>Local base branch</dt>
      <dd>
        {baseBranch ?? 'Not found'}
        {pr.baseRefName && baseBranch && pr.baseRefName !== baseBranch && <> <span class="badge warn">Differs from the pull request target</span></>}
      </dd>
      <dt>Exact commit</dt>
      <dd>
        <span class="mono">{pr.headRefOid ?? 'Not reported'}</span>
        {headChanged && <> <span class="badge warn">Changed since you opened this card</span></>}
      </dd>
      <dt>GitHub CI checks</dt><dd><CheckList checks={precheck.mergeReadiness.checks} /></dd>
      <dt>Working tree</dt><dd>{workingTree}</dd>
      <dt>External runs</dt><dd>{precheck.externalRunActive ? 'Active run detected' : 'None active'}</dd>
      <dt>Run history</dt><dd>{precheck.runsStatus === 'ok' && precheck.runsMalformed === 0 ? 'Readable' : 'Unreadable or damaged'}</dd>
    </dl>
  );
}

export function MergeModal({ target, onSettled, onClose }: MergeModalProps): JSX.Element {
  const { projectId, prNumber } = target;
  const dialog = useRef<HTMLDialogElement>(null);
  const [phase, setPhase] = useState<Phase>('checking');
  const [precheck, setPrecheck] = useState<PrPrecheckResponse | null>(null);
  const [checkError, setCheckError] = useState('');
  const [method, setMethod] = useState<MergeMethod>('merge');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // Set at once, before the next render, so a second click can never send a second merge.
  const inFlight = useRef(false);
  // Only the newest live check counts, and none after the dialog is gone.
  const checkSeq = useRef(0);

  const check = async () => {
    if (inFlight.current) return;
    const seq = ++checkSeq.current;
    setPhase('checking');
    setPrecheck(null);
    setCheckError('');
    setReceipt(null);
    try {
      const reply = await api.getPrStatus(projectId, prNumber);
      if (seq !== checkSeq.current) return;
      setPrecheck(reply);
      setPhase('ready');
    } catch (err) {
      if (seq !== checkSeq.current) return;
      setCheckError(err instanceof ApiError ? err.message : 'Studio could not be reached.');
      setPhase('failed');
    }
  };

  useLayoutEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    void check();
    return () => { checkSeq.current++; };
  }, []);

  const merging = phase === 'merging';
  const close = () => {
    if (inFlight.current) return;
    if (typeof dialog.current?.close === 'function' && dialog.current.open) dialog.current.close();
    else onClose();
  };
  // Browsers may close a dialog on a repeated Escape even when `cancel` was prevented. Mid-merge it opens again.
  const closed = () => {
    if (inFlight.current) dialog.current?.showModal();
    else onClose();
  };

  const liveHeadSha = precheck && liveHeadOf(precheck);
  const blockReason = precheck && blockReasonOf(precheck);
  const canConfirm = phase === 'ready' && blockReason === null && liveHeadSha !== null;
  const confirm = async () => {
    if (!canConfirm || inFlight.current) return;
    inFlight.current = true;
    setPhase('merging');
    let next: Receipt;
    try {
      next = receiptOf(await api.mergePr(projectId, { number: prNumber, expectedHeadSha: liveHeadSha, method, confirm: true }), prNumber);
    } catch (err) {
      next = errorReceipt(err);
    }
    inFlight.current = false;
    setReceipt(next);
    setPhase('settled');
    void onSettled();
  };

  return (
    <dialog
      ref={dialog} id="merge-modal" class="merge-modal" aria-labelledby="merge-modal-title" onClose={closed}
      onCancel={(e) => {
        if (inFlight.current) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div class="merge-modal-body">
        <div class="phead">
          <h2 id="merge-modal-title">Merge PR #{prNumber}</h2>
          <button type="button" id="merge-modal-close" class="icon-btn" aria-label="Close merge dialog" disabled={merging} onClick={close}><Icon name="close" /></button>
        </div>
        <div class="merge-modal-scroll">
          <div>
            <p class="meta">{target.projectName} · Pull Request #{prNumber}</p>
            <p class="merge-title">{precheck?.pr.title || target.prTitle}</p>
            {target.prUrl && <a href={target.prUrl} target="_blank" rel="noopener noreferrer">Open PR #{prNumber} on GitHub</a>}
          </div>
          {precheck && !receipt && <Facts precheck={precheck} initialHeadSha={target.initialHeadSha} />}
          <div class="merge-method">
            <label class="field-label" for="merge-method">Merge strategy</label>
            <select
              id="merge-method" aria-label="Merge strategy" value={method} disabled={merging || phase === 'settled'}
              onChange={(e) => setMethod(e.currentTarget.value as MergeMethod)}
            >
              {METHODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
        <div role="status">
          {phase === 'checking' && <p class="note">Checking live GitHub CI and local Git status…</p>}
          {merging && <p class="note">Merging on GitHub and syncing local base branch…</p>}
          {phase === 'ready' && blockReason !== null && <p class="note warn">{blockReason}</p>}
        </div>
        {phase === 'failed' && <p class="note err" role="alert">{checkError}</p>}
        {receipt && (
          <div class={`note ${receipt.tone} merge-receipt`} data-merge-receipt={receipt.tone} role={receipt.tone === 'ok' || receipt.tone === 'info' ? 'status' : 'alert'}>
            <p><strong>{receipt.text}</strong></p>
            {receipt.detail && <p>{receipt.detail}</p>}
            {receipt.commit && <p>Merge commit <span class="mono">{receipt.commit}</span></p>}
          </div>
        )}
        <div class="controls merge-actions">
          {receipt?.merged ? <button type="button" class="btn primary" onClick={close}>Done</button> : (
            <>
              {!receipt && <button type="button" class="btn primary" data-action="confirm-merge" disabled={!canConfirm} onClick={() => void confirm()}>Confirm Merge &amp; Sync</button>}
              <button type="button" class="btn" data-action="recheck-pr" disabled={merging || phase === 'checking'} onClick={() => void check()}>Re-check GitHub</button>
              <button type="button" class="btn" disabled={merging} onClick={close}>{receipt || phase === 'failed' ? 'Close' : 'Cancel'}</button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
