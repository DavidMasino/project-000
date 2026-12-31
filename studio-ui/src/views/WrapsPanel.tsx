// OS-wide wraps: what happened in every project since the last visit, or in the last 24 hours.
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ApiError, api } from '../api/client';
import type { WrapsResponse, WrapWindow } from '../api/types';
import { Icon } from '../components/Icons';
import { evaluateWrapAck, fmtDuration, fmtRelative, wrapAckForView, type WrapAck } from '../lib/models';

// evaluateWrapAck plus what only the whole reply shows: unreadable settings, a wrap that was already marked as seen, and
// a wrap whose newest event was still settling when it was taken. Only `latest_observed_at` itself is ever acknowledged:
// time passing here does not settle an old snapshot, because a run it never showed may have been written since.
function wrapAck(wraps: WrapsResponse, now: number): WrapAck {
  if (wraps.settingsStatus === 'error') {
    return { canAck: false, reason: 'Studio settings could not be read, so your last visit is unknown and nothing can be saved.', timestamp: null };
  }
  const ack = evaluateWrapAck(wraps, now);
  if (!ack.canAck) return ack;
  const latest = Date.parse(wraps.latest_observed_at ?? '');
  if (latest <= Date.parse(wraps.watermark.lastSeenAt ?? '')) {
    return { canAck: false, reason: 'You are all caught up. There is nothing new to mark as seen.', timestamp: null };
  }
  if (Date.parse(ack.timestamp ?? '') !== latest) {
    return { canAck: false, reason: 'This wrap was taken while activity was still settling. Refresh it, then mark it as seen.', timestamp: null };
  }
  return { canAck: true, reason: null, timestamp: wraps.latest_observed_at };
}

function ackProblem(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Studio could not be reached, so nothing was marked as seen. Please try again.';
  if (err.status !== 409) return 'This wrap could not be marked as seen. Please try again.';
  return err.body.incomplete === true
    ? 'Some project history could not be read, so this wrap was not marked as seen.'
    : 'Activity changed or is still settling, so this wrap was not marked as seen. Refresh it and try again in a minute.';
}

function Chips({ wrap }: { wrap: WrapWindow }): JSX.Element {
  const chips: [string, number][] = [
    ['Merged pull requests', wrap.merged_prs],
    ['Passing runs', wrap.passed],
    ['Fixed on Round 2', wrap.round2_healed],
    ['Needs a human', wrap.needs_human],
    ['Projects covered', wrap.projects.length],
  ];
  return (
    <dl class="wrap-chips">
      {chips.map(([label, value]) => <div key={label} class="wrap-chip"><dt>{label}</dt><dd class="tabular-nums">{value}</dd></div>)}
    </dl>
  );
}

export interface WrapsPanelProps {
  // Null until GET /api/wraps has answered.
  wraps: WrapsResponse | null;
  loadError?: string | null;
  // Loads GET /api/wraps again. Also called after the wrap was marked as seen.
  onRefresh: () => void | Promise<void>;
}

export function WrapsPanel({ wraps, loadError = null, onRefresh }: WrapsPanelProps): JSX.Element {
  const [view, setView] = useState<'delta' | 'fullDay'>('delta');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [now, setNow] = useState(Date.now);

  // A wrap that did load makes an earlier warning untrue. A confirmation stays.
  useEffect(() => {
    if (wraps !== null) setMessage((prev) => (prev?.tone === 'warn' ? null : prev));
  }, [wraps]);

  // Keeps the settle window and the "ago" labels true while the panel stays open.
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [wraps]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const refresh = () => run(async () => {
    try {
      await onRefresh();
    } catch {
      setMessage({ text: 'The wrap could not be refreshed. Please try again.', tone: 'warn' });
    }
  });
  const markSeen = (timestamp: string) => run(async () => {
    try {
      await api.ackWraps(timestamp);
    } catch (err) {
      setMessage({ text: ackProblem(err), tone: 'warn' });
      return;
    }
    try {
      await onRefresh();
      setMessage({ text: 'Marked as seen.', tone: 'ok' });
    } catch {
      setMessage({ text: 'Marked as seen, but the wrap could not be refreshed.', tone: 'warn' });
    }
  });

  const ack = wrapAckForView(view, wraps && wrapAck(wraps, now));
  const wrap = wraps?.[view];
  const unreadable = wraps !== null && (wraps.incomplete || wraps.read_errors_count > 0);

  return (
    <section class="panel wraps" data-tour="wraps" aria-labelledby="wraps-title" aria-busy={busy}>
      <div class="phead">
        <Icon name="wraps" tile="info" />
        <h3 id="wraps-title" class="panel-title">{view === 'delta' ? 'Since You Were Away' : 'Last 24h'}</h3>
        <span class="spacer" />
        <div class="controls" role="group" aria-label="Wrap period">
          <button type="button" class="pill" aria-pressed={view === 'delta'} onClick={() => setView('delta')}>Since You Were Away</button>
          <button type="button" class="pill" aria-pressed={view === 'fullDay'} onClick={() => setView('fullDay')}>Last 24h</button>
        </div>
      </div>

      {loadError && <p class="note warn" role="status">The latest wrap could not be loaded. {wraps ? 'This is the last one that did.' : 'Please try again.'}</p>}
      {!wraps && !loadError && <p class="muted">Gathering your wrap.</p>}

      {wraps && wrap && (
        <>
          <div class="wrap-summary">{wrap.plain_english_summary.map((line, i) => <p key={i}>{line}</p>)}</div>
          {view === 'delta' && (
            <p class="meta">{wraps.watermark.initialized ? `Covers everything since ${fmtRelative(wraps.watermark.lastSeenAt, now)}.` : 'No last visit is saved yet, so this covers the last 24 hours.'}</p>
          )}
          {unreadable && (
            <p class="note warn">
              Some project history could not be read ({wraps.read_errors_count} record{wraps.read_errors_count === 1 ? '' : 's'}). The numbers below may be missing something, so this wrap cannot be marked as seen yet.
            </p>
          )}
          <Chips wrap={wrap} />
          <details class="dev-only wrap-projects">
            <summary>Per-project receipts</summary>
            <ul>
              {wrap.projects.map((project) => (
                <li key={project.id ?? project.name}>
                  <strong>{project.name}</strong>
                  <span class="meta num"> {project.runs} runs · {project.passed} passed · {fmtDuration(project.total_duration_ms)}</span>
                  {project.technical_receipts.branches.length > 0 && <p class="mono muted">{project.technical_receipts.branches.join(', ')}</p>}
                  {project.read_errors.map((e, i) => <p key={i} class="mono muted">{e.source ?? 'unknown source'}: {e.error ?? 'could not be read'}</p>)}
                </li>
              ))}
            </ul>
            {wraps.registryErrors.map((e, i) => <p key={i} class="mono muted">{e.source ?? 'unknown source'}: {e.error ?? 'could not be read'}</p>)}
          </details>
        </>
      )}

      <div class="controls wrap-actions">
        <button
          type="button" id="wrap-ack" class="btn primary" disabled={busy || !ack?.canAck} aria-describedby="wrap-ack-reason"
          onClick={() => {
            if (view === 'delta' && ack?.canAck && ack.timestamp !== null) void markSeen(ack.timestamp);
          }}
        >
          Mark as Seen
        </button>
        <button type="button" class="btn" disabled={busy} onClick={() => void refresh()}>Refresh</button>
        <span id="wrap-ack-reason" class="meta grow">{ack ? ack.reason ?? 'Starts a fresh "Since You Were Away" from the newest activity in this wrap.' : ''}</span>
      </div>
      <div role="status">{message && <p class={`note ${message.tone}`}>{message.text}</p>}</div>
    </section>
  );
}
