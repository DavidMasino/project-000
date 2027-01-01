// The inspector of an open project: what STATUS.md says, a few facts for the view on screen, and quick status. Read-only.
import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { Job, LiveState, ProjectState } from '../api/types';
import { describeModelSettings, plain } from '../lib/models';
import type { EngineShowing } from '../views/LiveEngineView';
import { OsStatus, known, type TabId } from './Shell';

const LONG_BRIEF = 220;
const UNREADABLE = 'Could not be read';

function CoffeeBrief({ brief }: { brief: string }): JSX.Element {
  const [open, setOpen] = useState(false);
  if (!brief) return <p class="muted">No Coffee Brief recorded in STATUS.md yet.</p>;
  const long = brief.length > LONG_BRIEF;
  return (
    <>
      <p id="insp-brief" class={long && !open ? 'insp-text insp-clamp' : 'insp-text'}>{brief}</p>
      {long && <button type="button" class="btn quiet" aria-expanded={open} aria-controls="insp-brief" onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</button>}
    </>
  );
}

function ScopeFence({ items }: { items: ProjectState['scopeFence'] }): JSX.Element {
  if (!items?.length) return <p class="muted">No Scope Fence recorded in STATUS.md yet.</p>;
  return (
    <ul class="insp-fence">
      {items.map(({ label, text }, i) => <li key={i}>{label && <><strong class="badge">{plain(label)}</strong> </>}{plain(text)}</li>)}
    </ul>
  );
}

type Fact = readonly [label: string, value: string | number];

// Studio's own job comes first, as in the Control Room: a linked mission goes on after a brick's signal has ended.
function liveFact(job: Job | null, live: LiveState | null, interrupted: boolean): string {
  if (job?.status === 'running') return 'Run in progress';
  if (interrupted) return 'Live updates interrupted';
  // The server reports a run that went quiet as inactive and stale, so it is not known to have ended.
  if (live?.stale) return 'Last signal went quiet';
  return live?.active ? 'Run in progress' : 'No run in progress';
}

const SHOWING: Record<EngineShowing, string> = {
  live: 'Live view', recorded: 'Recorded run', playing: 'Recorded run · playing', paused: 'Recorded run · paused',
};

// A count is shown only once GitHub has really answered, and never as exact when the server's list was cut off.
function openPrs({ github, boardSummary }: ProjectState): string | number {
  if (github.status === 'loading' || github.refreshing) return 'Checking GitHub…';
  if (github.status !== 'ok') return 'GitHub not available';
  const count = known(boardSummary.openPrCount);
  return github.incompleteOpen && typeof count === 'number' ? `${count} or more` : count;
}

function readiness({ ok, checks }: ProjectState['doctor']): string {
  if (checks.some((check) => check.pending)) return 'Checking…';
  return ok ? 'Ready to run' : 'Needs attention';
}

function builderName({ modelSettings }: ProjectState): string {
  if (modelSettings.status === 'error') return UNREADABLE;
  const { options, selected } = describeModelSettings(modelSettings);
  return modelSettings.presets.find((preset) => preset.slug === selected)?.label ?? options.find((option) => option.value === selected)?.label ?? 'Not known';
}

function contextOf({ tab, state, job, live, interrupted, showing }: InspectorPanelProps): { title: string; facts: readonly Fact[] } {
  const { project, playback, doctor, ghosts } = state;
  switch (tab) {
    case 'engine': return {
      title: 'Live Engine',
      facts: [
        ['Showing', SHOWING[showing]],
        ['Right now', liveFact(job, live, interrupted)],
        ['Recorded runs', playback.runsStatus === 'error' ? UNREADABLE : known(playback.counts.totalRuns)],
      ],
    };
    case 'health': return {
      title: 'Health',
      facts: [
        ['Readiness', readiness(doctor)],
        ['Checks passed', `${doctor.checks.filter((check) => check.status === 'PASS' && !check.pending).length} of ${doctor.checks.length}`],
        ['Ghosts captured', ghosts.status === 'error' ? UNREADABLE : ghosts.count],
      ],
    };
    case 'workbooks': return {
      title: 'Whitepaper',
      facts: [
        ['Whitepaper', project.hasWorkbook ? 'Ready to download' : 'Not written yet'],
        ['Built from', 'WORKBOOK.md'],
      ],
    };
    case 'setup': return {
      title: 'Setup',
      facts: [
        ['This project', project.osUpdate.repoVersion ? `v${project.osUpdate.repoVersion}` : 'Not recorded'],
        ['Installed', `v${project.osUpdate.cliVersion}`],
        ['Studio Builder', builderName(state)],
      ],
    };
    default: return {
      title: 'Mission Board',
      facts: [
        ['Active task', plain(state.activeTask) || 'None recorded'],
        ['Needs your eye', known(state.boardSummary.needsEyeCount)],
        ['Open pull requests', openPrs(state)],
      ],
    };
  }
}

function Section({ id, title, children }: { id: string; title: string; children: ComponentChildren }): JSX.Element {
  return (
    <section data-insp-section={id} aria-labelledby={`insp-${id}`}>
      <h3 id={`insp-${id}`}>{title}</h3>
      {children}
    </section>
  );
}

export interface InspectorPanelProps {
  tab: TabId;
  state: ProjectState;
  // The run Studio itself started, as fresh as its poll.
  job: Job | null;
  live: LiveState | null;
  interrupted: boolean;
  // What the Live Engine has on screen.
  showing: EngineShowing;
}

// Render it keyed by project, so an expanded brief folds again for the next one.
export function InspectorPanel(props: InspectorPanelProps): JSX.Element {
  const { state } = props;
  const context = contextOf(props);
  return (
    <div class="insp-sections">
      <Section id="coffee-brief" title="Coffee Brief"><CoffeeBrief brief={plain(state.coffeeBrief)} /></Section>
      <Section id="scope-fence" title="Scope Fence"><ScopeFence items={state.scopeFence} /></Section>
      <Section id="context" title={context.title}>
        <dl class="facts">{context.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd class="num">{value}</dd></div>)}</dl>
      </Section>
      <Section id="status" title="Quick status">
        <OsStatus project={{ ...state.project, needsEyeCount: state.boardSummary.needsEyeCount }} />
      </Section>
    </div>
  );
}
