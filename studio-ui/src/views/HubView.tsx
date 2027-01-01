// Mission Hub: the landing screen. The OS-wide wrap, every listed project at a glance, and the only "+ Add Project".
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { ProjectSummary, WrapsResponse } from '../api/types';
import { RepoMark } from '../components/Shell';
import { hubProjectStatus } from '../lib/models';
import { ActionNote, useAction } from '../lib/actions';
import { WrapsPanel } from './WrapsPanel';

function HubCard({ project, onOpen, onRemove }: { project: ProjectSummary; onOpen: () => void; onRemove: () => Promise<void> }): JSX.Element {
  const { busy, message, run } = useAction();
  const [asking, setAsking] = useState(false);
  const status = hubProjectStatus(project);
  const logoId = project.hasLogo ? project.id : null;
  const locked = busy !== null || project.runningJobId !== null;
  const stale = project.staleNeedsEyeCount ?? 0;
  const counts: [string, number][] = [
    ['ready for decision', project.readyCount],
    ['needing your eye', project.needsEyeCount],
    ['queued next', project.queuedCount],
  ];
  if (stale > 0) counts.splice(2, 0, [stale === 1 ? 'older failure' : 'older failures', stale]);
  const remove = () => run('remove', async () => {
    setAsking(false);
    await onRemove();
    return null;
  });
  return (
    <article class="card hub-card" data-hub-project={project.id}>
      <div class="hub-card-head">
        <RepoMark key={String(logoId)} name={project.name} logoId={logoId} />
        <h4>{project.name}</h4>
        <span class={`badge ${status.tone}`}>{status.label}</span>
        {project.osUpdate?.updateAvailable && <span class="badge info">v{project.osUpdate.cliVersion} ready</span>}
      </div>
      <ul class="hub-counts num">
        {counts.map(([label, n]) => <li key={label}><strong>{Number.isFinite(n) ? n : '—'}</strong> {label}</li>)}
      </ul>
      <p class="meta">Removing unregisters this project from Mission Studio and project000 upgrade --all. No files on disk are deleted.</p>
      <p class="mono meta dev-only">{project.path}</p>
      <div class="foot">
        <button type="button" class="btn primary" aria-label={`Open ${project.name}`} onClick={onOpen}>Open</button>
        {asking ? (
          <>
            <button type="button" class="btn" aria-label={`Keep ${project.name}`} onClick={() => setAsking(false)}>Keep</button>
            <button type="button" class="btn" aria-label={`Yes, remove ${project.name}`} disabled={locked} onClick={() => void remove()}>Yes, remove</button>
          </>
        ) : (
          <button type="button" class="btn" aria-label={`Remove ${project.name}`} disabled={locked} onClick={() => setAsking(true)}>{busy ? 'Removing' : 'Remove'}</button>
        )}
      </div>
      <ActionNote message={message} />
    </article>
  );
}

function AddProject({ startOpen, onAdd, onBrowse }: {
  startOpen: boolean; onAdd: HubViewProps['onAddProject']; onBrowse: HubViewProps['onBrowseFolder'];
}): JSX.Element {
  const { busy, message, run } = useAction();
  // Open by itself while the list is empty, until the button is used.
  const [chosenOpen, setChosenOpen] = useState<boolean | null>(null);
  const [path, setPath] = useState('');
  const open = chosenOpen ?? startOpen;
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
    <div class="card hub-add">
      <button type="button" id="addbtn" class="btn" aria-expanded={open} onClick={() => setChosenOpen(!open)}>+ Add Project</button>
      {open && (
        <form id="addform" class="additem" autocomplete="off" onSubmit={add}>
          <input
            id="addpath" class="mono" type="text" value={path} placeholder="/path/to/project" aria-label="Project folder path"
            onInput={(e) => setPath(e.currentTarget.value)}
          />
          {onBrowse && <button type="button" id="browsebtn" class="btn" disabled={busy !== null} onClick={() => void browse()}>Browse…</button>}
          <button type="submit" class="btn primary" disabled={busy !== null || !path.trim()}>Add</button>
        </form>
      )}
      <ActionNote message={message} />
    </div>
  );
}

export interface HubViewProps {
  projects: ProjectSummary[];
  wraps: WrapsResponse | null;
  wrapsError: string | null;
  onRefreshWraps: () => Promise<void>;
  onOpenProject: (id: string) => void;
  // Both reject when the server refuses, and the reason is shown beside the button that was pressed.
  onAddProject: (path: string) => Promise<void>;
  onRemoveProject: (id: string) => Promise<void>;
  // Omitted where the folder picker is not supported. Resolves to null when the picker was cancelled.
  onBrowseFolder?: () => Promise<string | null>;
}

export function HubView({ projects, wraps, wrapsError, onRefreshWraps, onOpenProject, onAddProject, onRemoveProject, onBrowseFolder }: HubViewProps): JSX.Element {
  return (
    <>
      <div class="phead"><h2>Mission Hub</h2></div>
      <p class="lede">Every project in your Studio list at a glance, plus what happened while you were away.</p>

      <WrapsPanel wraps={wraps} loadError={wrapsError} onRefresh={onRefreshWraps} />

      <section class="bsect" data-hub-section="projects" aria-labelledby="hub-projects">
        <div class="bhead"><h3 id="hub-projects">Projects</h3><span class="badge">{projects.length} listed</span></div>
        {projects.length === 0
          ? <div class="card empty">No projects listed yet. Add a folder below to register it in Mission Studio.</div>
          : (
            <div class="hub-grid">
              {projects.map((project) => (
                <HubCard key={project.id} project={project} onOpen={() => onOpenProject(project.id)} onRemove={() => onRemoveProject(project.id)} />
              ))}
            </div>
          )}
      </section>

      <section class="bsect" data-hub-section="add" aria-label="Add a project">
        <AddProject startOpen={projects.length === 0} onAdd={onAddProject} onBrowse={onBrowseFolder} />
      </section>
    </>
  );
}
