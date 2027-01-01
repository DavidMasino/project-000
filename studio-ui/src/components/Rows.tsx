// The settings-style row and the Project 000 version facts, shared by Setup and the Control Room.
import type { ComponentChildren, JSX } from 'preact';
import type { OsUpdate } from '../api/types';
import type { Tone } from '../lib/models';

export function Row({ title, badge, tone = 'muted', children, actions }: {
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

export function osFace(update: OsUpdate): { label: string; tone: Tone } {
  if (update.updateAvailable) return { label: 'Update ready', tone: 'info' };
  return update.repoVersion ? { label: 'Up to date', tone: 'ok' } : { label: 'Version not recorded', tone: 'warn' };
}

export const onVersion = (update: OsUpdate): string => (update.repoVersion ? `v${update.repoVersion}` : 'an unrecorded version');

export function ReleaseNotes({ update }: { update: OsUpdate }): JSX.Element | null {
  if (update.pendingReleases.length === 0) return null;
  return (
    <details>
      <summary>What is new</summary>
      {update.pendingReleases.map((release) => (
        <div key={release.version} class="release">
          <strong>v{release.version} · {release.title}</strong>
          <ul>{release.highlights.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      ))}
    </details>
  );
}
