// The app frame: top bar, project rail, canvas and inspector. Ids, classes and headings here are read by lib/ui-check.mjs.
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ProjectSummary } from '../api/types';
import { FlagshipIcon, Icon, type IconName } from './Icons';

export type TabId = 'board' | 'engine' | 'queue' | 'workbooks' | 'health' | 'setup' | 'guide';

interface TabDef {
  id: TabId;
  label: string;
  icon: IconName;
  devOnly?: boolean;
}

// Founder View shows exactly 5 of these. The Guide is not listed: it opens from #guidebtn.
const TAB_GROUPS: readonly { title: string; tabs: readonly TabDef[] }[] = [
  {
    title: 'Plan & Command',
    tabs: [
      { id: 'board', label: 'Mission Board', icon: 'board' },
      { id: 'engine', label: 'Live Engine', icon: 'engine' },
      { id: 'queue', label: 'Queue', icon: 'queue', devOnly: true },
    ],
  },
  {
    title: 'Deliver & Health',
    tabs: [
      { id: 'health', label: 'Health', icon: 'kaizen' },
      { id: 'workbooks', label: 'Whitepaper', icon: 'whitepaper' },
      { id: 'setup', label: 'Setup & Updates', icon: 'setup' },
    ],
  },
];
const TABS = TAB_GROUPS.flatMap((group) => group.tabs);
const isDevOnly = (id: TabId): boolean => TABS.find((t) => t.id === id)?.devOnly === true;

// ── Saved choices ──

function readSaved(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is blocked: the choice lasts until the page is reloaded.
  }
}

// Starting value for the owner of `tab`. Shell keeps it saved from then on.
export function readSavedTab(): TabId {
  const saved = readSaved('p000-tab');
  // Two older tabs now live inside other views.
  if (saved === 'cycles') return 'board';
  if (saved === 'kaizen') return 'health';
  if (saved === 'guide') return 'guide';
  return TABS.find((tab) => tab.id === saved)?.id ?? 'board';
}

type PrefKey = 'theme' | 'dev' | 'rail' | 'insp';

// theme-init.js sets the data-* attributes before first paint, so <html> is the source of truth.
function usePref(key: PrefKey, on: string, off: string): [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(() => document.documentElement.dataset[key] === on);
  return [value, (next) => {
    document.documentElement.dataset[key] = next ? on : off;
    save(`p000-${key}`, next ? on : off);
    setValue(next);
  }];
}

// ── Projects ──

function monogram(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length >= 2 ? words.slice(0, 2).map((word) => [...word][0]) : [...(words[0] ?? '')].slice(0, 2);
  return letters.join('').toUpperCase() || '•';
}

// The project's own logo from the local Studio route, or its initials when there is none or it fails to load.
export function RepoMark({ name, logoId }: { name: string; logoId: string | null }): JSX.Element {
  const [failed, setFailed] = useState(false);
  if (logoId === null || failed) return <span class="repo-mono" aria-hidden="true">{monogram(name)}</span>;
  return <img class="repo-logo" src={`/api/projects/${encodeURIComponent(logoId)}/logo`} alt="" decoding="async" onError={() => setFailed(true)} />;
}

const logoIdOf = (project: ProjectSummary | null): string | null => (project?.hasLogo ? project.id : null);

function projectStatus(project: ProjectSummary): { dot: string; label: string } {
  if (project.runningJobId || project.liveActive) return { dot: 'run', label: 'A run is in progress' };
  if (project.runsStatus === 'error' || project.dismissedSettingsStatus === 'error') return { dot: 'warn', label: 'History could not be read' };
  if (!Number.isFinite(project.needsEyeCount)) return { dot: '', label: 'Status not known yet' };
  const n = project.needsEyeCount;
  if (n > 0) return { dot: 'warn', label: `${n} need${n === 1 ? 's' : ''} your eye` };
  // Until GitHub has answered, a count of zero is not final.
  if (project.githubRefreshing === true || project.githubStatus === 'loading') return { dot: 'run', label: 'Checking GitHub…' };
  return { dot: 'ok', label: 'Nothing needs your eye' };
}

// ── Inspector ──

const known = (n: number) => (Number.isFinite(n) ? n : '—');

// The whole list at a glance. A total that includes an unknown count is unknown too.
function HubStatus({ projects }: { projects: ProjectSummary[] }): JSX.Element {
  const eyes = projects.map((project) => project.needsEyeCount);
  return (
    <dl class="facts">
      <div><dt>Projects listed</dt><dd class="num">{projects.length}</dd></div>
      <div><dt>Needing your eye</dt><dd class="num">{eyes.every(Number.isFinite) ? eyes.reduce((sum, n) => sum + n, 0) : '—'}</dd></div>
      <div><dt>Active runs</dt><dd class="num">{projects.filter((project) => project.runningJobId !== null || project.liveActive === true).length}</dd></div>
    </dl>
  );
}

function OsStatus({ project }: { project: ProjectSummary | null }): JSX.Element {
  if (!project) return <p class="muted">Choose a project to see its status here.</p>;
  const update = project.osUpdate;
  return (
    <dl class="facts">
      <div><dt>Project 000</dt><dd>{project.osVersion ?? 'Not recorded'}</dd></div>
      <div><dt>Update</dt><dd>{update?.updateAvailable ? `v${update.cliVersion} is ready` : 'None waiting'}</dd></div>
      <div><dt>Unsaved files</dt><dd class="num">{project.statusOk ? known(project.dirtyCount) : 'Git status could not be read'}</dd></div>
      <div><dt>Needs your eye</dt><dd class="num">{known(project.needsEyeCount)}</dd></div>
      <div><dt>Queued next</dt><dd class="num">{known(project.queuedCount)}</dd></div>
      <div class="dev-only"><dt>Branch</dt><dd class="mono">{project.branch ?? 'Not known'}</dd></div>
    </dl>
  );
}

// ── Shell ──

export interface ShellProps {
  // Null until the list has loaded once.
  projects: ProjectSummary[] | null;
  // Null on Mission Hub, and in the Guide when no project is open.
  activeProjectId: string | null;
  tab: TabId;
  // Takes a tab, or a function of the tab chosen by then, like a useState setter.
  onSelectTab: (tab: TabId | ((current: TabId) => TabId)) => void;
  onSelectProject: (id: string) => void;
  onOpenHub: () => void;
  onStartTour?: () => void;
  // Selected-item details. Without them the drawer shows quick status for the project.
  inspector?: ComponentChildren;
  // Identifies the selected item. A new non-null value opens the drawer.
  inspectorKey?: string | null;
  children?: ComponentChildren;
}

export function Shell(props: ShellProps): JSX.Element {
  const { activeProjectId, tab, onSelectTab, onSelectProject, inspectorKey = null } = props;
  const [dark, setDark] = usePref('theme', 'dark', 'light');
  const [dev, setDev] = usePref('dev', 'true', 'false');
  const [railOpen, setRailOpen] = usePref('rail', 'open', 'closed');
  const [inspOpen, setInspOpen] = usePref('insp', 'open', 'closed');
  const [menuOpen, setMenuOpen] = useState(false);

  const projects = props.projects ?? [];
  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const onHub = activeProjectId === null && tab !== 'guide';
  const title = onHub ? 'Mission Hub' : activeProjectId === null ? 'Mission Studio' : project?.name ?? 'No project selected';

  // Founder View has no Queue. #devbtn leaves it in the same click; the effect covers a tab restored from last time.
  // The effect runs late, so it checks the tab chosen by then and never overrides a newer click.
  const allowed = dev || !isDevOnly(tab);
  const toggleDev = () => {
    const next = !dev;
    setDev(next);
    if (!next && isDevOnly(tab)) onSelectTab('board');
  };
  useEffect(() => {
    if (allowed) save('p000-tab', tab);
    else onSelectTab((current) => (isDevOnly(current) ? 'board' : current));
  }, [tab, allowed]);
  useEffect(() => {
    if (inspectorKey !== null) setInspOpen(true);
  }, [inspectorKey]);

  return (
    <div class="app">
      <header class="top">
        <button type="button" id="menu" class="icon-btn" aria-label="Toggle projects and navigation" aria-expanded={menuOpen} aria-controls="rail" onClick={() => setMenuOpen(!menuOpen)}>
          <Icon name="queue" />
        </button>
        <button type="button" id="toggle-rail" class="icon-btn" aria-label="Left rail" aria-pressed={railOpen} title="Show or hide the left rail" onClick={() => setRailOpen(!railOpen)}>
          <Icon name="panel-left" />
        </button>
        <div class="title">
          {/* #ptitle holds the project name alone, directly after #plogo. */}
          <span id="plogo" class="plogo" aria-hidden="true">
            {activeProjectId === null ? <FlagshipIcon size={24} /> : <RepoMark key={`${activeProjectId}|${logoIdOf(project)}`} name={title} logoId={logoIdOf(project)} />}
          </span>
          <h1 id="ptitle" title={title}>{title}</h1>
        </div>
        <span class="spacer" />
        <button type="button" id="guidebtn" class="icon-btn" aria-label="Open Mission Studio Guide" aria-pressed={tab === 'guide'} title="Mission Studio Guide" onClick={() => onSelectTab('guide')}>
          <Icon name="help" />
        </button>
        <button type="button" id="devbtn" class="pill" aria-label="Developer View" aria-pressed={dev} title="Show branches, models, and raw commands" onClick={toggleDev}>
          <Icon name="eye" size={16} /><span class="pill-text">Developer View</span>
        </button>
        <button type="button" id="themebtn" class="pill" aria-label="Dark theme" aria-pressed={dark} title="Switch Day / Dark" onClick={() => setDark(!dark)}>
          <Icon name={dark ? 'moon' : 'sun'} size={16} /><span class="pill-text">{dark ? 'Dark' : 'Day'}</span>
        </button>
        <button type="button" id="toggle-insp" class="icon-btn" aria-label="Inspector" aria-pressed={inspOpen} title="Show or hide the inspector" onClick={() => setInspOpen(!inspOpen)}>
          <Icon name="panel-right" />
        </button>
      </header>
      <div class="body">
        {/* On narrow screens only #menu closes the rail: ui-check expects it to stay open after a tab is chosen. */}
        <nav id="rail" class={menuOpen ? 'rail open' : 'rail'} aria-label="Projects and navigation">
          <div class="brand"><FlagshipIcon /><span>Mission Studio</span></div>
          <button type="button" id="hubbtn" class={onHub ? 'tab active' : 'tab'} data-nav="hub" aria-current={onHub ? 'page' : undefined} onClick={props.onOpenHub}>
            <Icon name="wraps" /><span>Mission Hub</span>
          </button>
          <h2 class="rail-label">Projects</h2>
          <ul id="plist" class="plist">
            {projects.map((p) => {
              const { dot, label } = projectStatus(p);
              const active = p.id === activeProjectId;
              return (
                <li key={p.id}>
                  <button type="button" class={active ? 'pitem active' : 'pitem'} aria-current={active ? 'true' : undefined} title={p.path} onClick={() => onSelectProject(p.id)}>
                    <RepoMark key={String(logoIdOf(p))} name={p.name} logoId={logoIdOf(p)} />
                    <span class="name">{p.name}</span>
                    <span class={`dot ${dot}`} role="img" aria-label={label} title={label} />
                  </button>
                </li>
              );
            })}
          </ul>
          {props.projects?.length === 0 && <p class="meta rail-empty">No projects yet. Add one on Mission Hub.</p>}
          {activeProjectId !== null && TAB_GROUPS.map((group) => (
            <div key={group.title}>
              <h2 class="rail-label">{group.title}</h2>
              <ul class="tabs">
                {group.tabs.map((t) => (
                  <li key={t.id} class={t.devOnly ? 'dev-only' : undefined}>
                    <button type="button" class={t.id === tab ? 'tab active' : 'tab'} data-tab={t.id} aria-current={t.id === tab ? 'page' : undefined} onClick={() => onSelectTab(t.id)}>
                      <Icon name={t.icon} /><span>{t.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {props.onStartTour && <button type="button" id="tourbtn" class="btn quiet" onClick={props.onStartTour}><Icon name="play" size={16} />Take the tour</button>}
        </nav>
        <main id="canvas" class="canvas" data-active-tab={onHub ? 'hub' : tab}>{allowed ? props.children : null}</main>
        <aside id="insp" class="insp" aria-label="Inspector">
          <div class="insp-head">
            <h2>{props.inspector ? 'Details' : 'Quick status'}</h2>
            <button type="button" class="icon-btn" aria-label="Close inspector" onClick={() => setInspOpen(false)}><Icon name="close" /></button>
          </div>
          {props.inspector ?? (onHub && props.projects ? <HubStatus projects={props.projects} /> : <OsStatus project={project} />)}
        </aside>
      </div>
    </div>
  );
}
