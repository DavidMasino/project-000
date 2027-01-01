// Setup & Updates: is the project up to date, which models does it use, and should Studio keep listing it.
// The version row is read-only. Upgrade, sync and plan checks live in the Control Room.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { Job, OsUpdate, ProjectState } from '../api/types';
import { ReleaseNotes, Row, onVersion, osFace } from '../components/Rows';
import { ActionNote, useAction } from '../lib/actions';
import { ModelPickerPanel } from './ModelPickerPanel';

function OsStatusRow({ update }: { update: OsUpdate }): JSX.Element {
  const { label, tone } = osFace(update);
  return (
    <Row title="Project 000 rules" badge={label} tone={tone}>
      <p class="meta">This project is on {onVersion(update)}. Installed: v{update.cliVersion}.</p>
      <p class="meta">Updates, sync and plan checks run from Developer View → Control Room.</p>
      <ReleaseNotes update={update} />
    </Row>
  );
}

// ── Projects ──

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
      <p class="meta">Unregisters this project from Mission Studio and project000 upgrade --all. No files on disk are deleted.</p>
      <ActionNote message={message} />
    </Row>
  );
}

// ── View ──

export interface SetupViewProps {
  current: { id: string; state: ProjectState; job: Job | null };
  onRemoveProject: (id: string) => Promise<void>;
  // Settings changed: reload what is shown.
  onChanged: () => Promise<void>;
}

export function SetupView({ current, onRemoveProject, onChanged }: SetupViewProps): JSX.Element {
  const running = current.job?.status === 'running';
  return (
    <>
      <div class="phead"><h2>Setup &amp; Updates</h2></div>
      <p class="lede">See whether this project is up to date, and choose the models it uses.</p>

      <h3 class="sect">This project</h3>
      <p class="meta sect-note">Check Readiness, Weekly Kaizen, Upkeep, and 000 / GHOSTS under Health.</p>
      <div class="list block"><OsStatusRow update={current.state.project.osUpdate} /></div>

      <h3 class="sect">Projects</h3>
      <p class="meta sect-note">To add another project, open Mission Hub.</p>
      <div class="list block">
        <RemoveProjectRow name={current.state.project.name} running={running} onRemove={() => onRemoveProject(current.id)} />
      </div>
      {running && <p class="meta block">Remove unlocks when the current run ends.</p>}

      <ModelPickerPanel
        projectId={current.id} modelSettings={current.state.modelSettings} crew={current.state.crew} crewByGear={current.state.crewByGear}
        onSaved={() => void onChanged()}
      />
    </>
  );
}
