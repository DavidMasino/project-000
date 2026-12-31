// Health: how the crew is doing, upkeep, captured bugs, and whether this computer is ready to run.
// The [data-health-section] and [data-tour="ghosts"] contracts are for lib/ui-check.mjs.
import type { JSX } from 'preact';
import type { DoctorCheck, DoctorReport, Ghosts } from '../api/types';
import type { Tone } from '../lib/models';
import { GhostsPanel } from './GhostsPanel';
import { KaizenView, type KaizenViewProps } from './KaizenView';

// Every check id in lib/doctor.mjs.
const CHECK_NAMES: ReadonlyMap<string, string> = new Map([
  ['node', 'Node.js'], ['git', 'Git'], ['gh', 'GitHub'], ['claude', 'Claude Code'], ['claude_auth', 'Claude login'], ['codex', 'Codex'],
  ['srt', 'Sandbox'], ['project', 'Project hygiene'],
]);

function checkFace(check: DoctorCheck): { label: string; tone: Tone } {
  if (check.pending) return { label: 'Checking', tone: 'info' };
  if (check.status === 'PASS') return { label: 'Ready', tone: 'ok' };
  return check.required && check.status === 'FAIL' ? { label: 'Needs fixing', tone: 'err' } : { label: 'Optional', tone: 'warn' };
}

// Raw ids, details and fixes stay in Developer View.
function DoctorRow({ check }: { check: DoctorCheck }): JSX.Element {
  const { label, tone } = checkFace(check);
  return (
    <div class="row krow">
      <div class="grow">
        <strong>{CHECK_NAMES.get(check.id) ?? 'System check'}</strong> <span class={`badge ${tone}`}>{label}</span>
        <p class="mono muted dev-only">{check.id}: {check.detail}</p>
        {check.fix && check.status !== 'PASS' && (
          <>
            <p class="meta dev-only">Fix: {check.fix}</p>
            <p class="meta plain-only">Turn on Developer View for the exact fix.</p>
          </>
        )}
      </div>
    </div>
  );
}

export interface HealthViewProps extends Omit<KaizenViewProps, 'embedded'> {
  ghosts: Ghosts | null;
  doctor: DoctorReport;
}

export function HealthView({ window, onWindow, report, failed, onRetry, advisory, ghosts, doctor }: HealthViewProps): JSX.Element {
  return (
    <>
      <div class="phead"><h2>Health</h2></div>
      <p class="lede">Model track record, upkeep, captured bug replays, and machine readiness in one place.</p>

      <KaizenView window={window} onWindow={onWindow} report={report} failed={failed} onRetry={onRetry} advisory={advisory} embedded />
      <GhostsPanel ghosts={ghosts} />

      <section class="panel" data-health-section="doctor" aria-labelledby="health-doctor-title">
        <div class="phead">
          <h3 id="health-doctor-title" class="panel-title">Readiness</h3>
          <span class={`badge ${doctor.ok ? 'ok' : 'err'}`}>{doctor.ok ? 'Ready to run' : 'Needs attention'}</span>
        </div>
        <div class="list">{doctor.checks.map((check) => <DoctorRow key={check.id} check={check} />)}</div>
      </section>
    </>
  );
}
