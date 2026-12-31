// 000 / GHOSTS: fixed bugs kept on file. Studio only lists them; replays run on demand from the command line.
import type { JSX } from 'preact';
import type { Ghosts, GhostSpec } from '../api/types';
import { Icon } from '../components/Icons';
import { GHOST_REPLAY_DISCLAIMER, fmtRelative, ghostBadgeState } from '../lib/models';

function GhostCard({ spec }: { spec: GhostSpec }): JSX.Element {
  const badge = ghostBadgeState(spec);
  return (
    <li class="ghost-card">
      <div class="controls">
        <span class={`badge ${badge.tone}`} data-verdict={badge.code}>{badge.label}</span>
        <span class="mono muted dev-only">{spec.id}</span>
      </div>
      <p class="ghost-title">{spec.title}</p>
      <dl class="ghost-facts dev-only">
        <dt>Protects</dt><dd class="mono">{spec.file}{spec.symbol ? ` · ${spec.symbol}` : ''}</dd>
        <dt>Test</dt><dd class="mono">{spec.test_file ?? 'No test file recorded'}</dd>
        <dt>Selector</dt><dd class="mono">{spec.test_pattern ?? 'No selector recorded'}</dd>
      </dl>
      <p class="meta">Captured {spec.captured_at ? fmtRelative(spec.captured_at, Date.now()) : 'at an unrecorded time'}</p>
    </li>
  );
}

export interface GhostsPanelProps {
  // `ghosts` from the project state or GET /api/projects/:id/ghosts. Null until it has loaded.
  ghosts: Ghosts | null;
}

export function GhostsPanel({ ghosts }: GhostsPanelProps): JSX.Element {
  const failed = ghosts?.status === 'error';
  return (
    <section class="panel ghosts" data-tour="ghosts" aria-labelledby="ghosts-title">
      <div class="phead">
        <Icon name="ghost" tile="muted" />
        <h3 id="ghosts-title" class="panel-title">000 / GHOSTS</h3>
        {ghosts && !failed && <span class="badge num">{ghosts.count} captured</span>}
      </div>
      <p class="meta">
        Fixed bugs kept on file, so a replay can check that a test still reacts. A caught replay means only that “{GHOST_REPLAY_DISCLAIMER}”.
      </p>
      <p class="meta plain-only">Replays run on demand from the terminal, never automatically during normal builds.</p>
      <p class="meta dev-only">Run a replay when you want one: <code>project000 ghost haunt</code></p>

      {!ghosts && <p class="muted">Loading captured ghosts.</p>}
      {failed && (
        <div class="note warn" role="status">
          The captured ghosts could not all be read, so this list may be incomplete. Nothing was changed.
          {ghosts.error && <p class="mono dev-only">{ghosts.error}</p>}
        </div>
      )}
      {ghosts && !failed && ghosts.count === 0 && <div class="empty">No ghosts captured yet. After a bug is fixed, it can be captured here for later replays.</div>}
      {ghosts && ghosts.specs.length > 0 && <ul class="ghost-list">{ghosts.specs.map((spec) => <GhostCard key={spec.id} spec={spec} />)}</ul>}
    </section>
  );
}
