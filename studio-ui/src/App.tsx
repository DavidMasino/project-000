// Loads everything from the local Studio API and hands it to the views. Shell owns the theme, Developer View, rail and
// inspector choices (p000-theme, p000-dev, p000-rail, p000-insp) and saves the tab and project chosen here
// (p000-tab, p000-project).
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api } from './api/client';
import type {
  CyclesDocument, Job, KaizenReport, KaizenWindow, LiveState, ProjectState, ProjectSummary, WrapsResponse,
} from './api/types';
import { Shell, readSavedProjectId, readSavedTab } from './components/Shell';
import { SpotlightTour } from './components/SpotlightTour';
import { BoardView } from './views/BoardView';
import { CyclesView } from './views/CyclesView';
import { GuideView } from './views/GuideView';
import { KaizenView } from './views/KaizenView';
import { LiveEngineView } from './views/LiveEngineView';
import { QueueView } from './views/QueueView';
import { SetupView } from './views/SetupView';
import { WhitepaperView } from './views/WhitepaperView';

const JOB_POLL_MS = 1200;
const OTHER_JOBS_POLL_MS = 10_000;
const STREAM_RETRY_MS = 5000;
// One save often touches several files, so a burst of local changes becomes a single reload.
const LOCAL_CHANGE_DEBOUNCE_MS = 400;
// Coming back to the page asks GitHub again at most this often.
const FOCUS_REFRESH_MS = 30_000;
// Browsers report a tab return as both a visibility change and a focus, in either order.
const RETURN_FOCUS_DEDUPE_MS = 500;
// GitHub and the slower readiness checks answer in the background, so the state is read again a few times until they have.
const FOLLOW_UP_MS = 2500;
const MAX_FOLLOW_UPS = 8;

const stillChecking = (state: ProjectState): boolean => (
  state.github.status === 'loading' || state.github.refreshing || state.doctor.checks.some((check) => check.pending)
);

const problemText = (err: unknown): string => (err instanceof ApiError ? err.message : 'Studio could not be reached. Is it still running?');

// Everything loaded for one project. A reply for any other project is never shown.
interface Loaded {
  id: string;
  state: ProjectState;
  // Newer than `state.job` while a run is being polled.
  job: Job | null;
}

// A run that ended, until everything shown about it has been read again.
interface RunRefresh {
  id: string;
  // Full reloads begun since the end and not finished yet.
  reloads: number;
  // A project state requested after the end has arrived. Stays false when that request fails.
  stateRead: boolean;
}

const pulseMs = (live: LiveState | null): number => Date.parse(live?.updated_at ?? '') || 0;

// Follows the project's live pulse, starting from the last loaded state. This is the page's only live stream. The browser
// reconnects by itself after a dropped line; a stream the server refused is opened again after a pause. Until a pulse
// arrives again, `interrupted` is true. A hidden tab holds no stream, because browsers allow only a few open ones per
// site; `detached` lasts from hiding until the replacement stream's first pulse. In both cases the newer pulse is shown.
//
// The server never reports changes made before a stream's first pulse, so that pulse triggers one catch-up reload.
// `onReturnReady` says whether it just ran the reload for a tab return, which then needs no catch-up.
function useLivePulse(
  projectId: string | null,
  loaded: LiveState | null,
  onRunEnded: (id: string) => void,
  onLocalChanged: (id: string) => void,
  onReturnReady: (id: string) => boolean,
): { live: LiveState | null; interrupted: boolean } {
  const [pulse, setPulse] = useState<{ id: string; live: LiveState | null } | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const [detached, setDetached] = useState(false);
  const endedRef = useRef(onRunEnded);
  endedRef.current = onRunEnded;
  const changedRef = useRef(onLocalChanged);
  changedRef.current = onLocalChanged;
  const returnReadyRef = useRef(onReturnReady);
  returnReadyRef.current = onReturnReady;

  useEffect(() => {
    // An old pulse must not outlive a visit to another project: it could hide a run that started meanwhile.
    setPulse(null);
    setInterrupted(false);
    setDetached(false);
    if (projectId === null) return undefined;
    let disposed = false;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let changeTimer: ReturnType<typeof setTimeout> | undefined;
    let last: string | null = null;
    let needCatchUp = true;

    const clearChangeTimer = () => {
      clearTimeout(changeTimer);
      changeTimer = undefined;
    };
    const close = () => {
      clearTimeout(retry);
      clearChangeTimer();
      source?.close();
      source = null;
    };
    const scheduleLocalChange = () => {
      if (disposed) return;
      clearChangeTimer();
      changeTimer = setTimeout(() => {
        changeTimer = undefined;
        if (!disposed) changedRef.current(projectId);
      }, LOCAL_CHANGE_DEBOUNCE_MS);
    };
    const open = () => {
      close();
      if (disposed || document.hidden) return;
      const stream = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/live`);
      source = stream;
      stream.addEventListener('live', (event: MessageEvent<string>) => {
        if (disposed || stream !== source) return;
        let live: LiveState | null;
        try {
          live = JSON.parse(event.data) as LiveState | null;
        } catch {
          return; // An unreadable pulse is ignored: the next one replaces it.
        }
        setPulse({ id: projectId, live });
        setInterrupted(false);
        setDetached(false);
        // Also notices a run that started and ended while this tab was hidden.
        const mark = `${live?.active}|${live?.started_at}|${live?.verdict}`;
        const runJustEnded = last !== null && last !== mark && !live?.active;
        last = mark;
        // At most one reload per pulse: each of these reads everything the others would.
        const handledReturn = returnReadyRef.current(projectId);
        if (handledReturn || runJustEnded) {
          needCatchUp = false;
          clearChangeTimer();
          if (!handledReturn) endedRef.current(projectId);
        } else if (needCatchUp) {
          needCatchUp = false;
          scheduleLocalChange();
        }
      });
      stream.addEventListener('changed', () => {
        if (disposed || stream !== source) return;
        scheduleLocalChange();
      });
      stream.onerror = () => {
        if (disposed || stream !== source) return;
        needCatchUp = true;
        setInterrupted(true);
        if (stream.readyState !== EventSource.CLOSED) return;
        close();
        retry = setTimeout(open, STREAM_RETRY_MS);
      };
    };
    const onVisibility = () => {
      if (disposed) return;
      if (document.hidden) {
        needCatchUp = true;
        setDetached(true);
        close();
      } else if (source === null) {
        needCatchUp = true;
        open();
      }
    };

    open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      close();
    };
  }, [projectId]);

  if (pulse === null || pulse.id !== projectId) return { live: loaded, interrupted };
  if (interrupted || detached) {
    return { live: loaded !== null && pulseMs(loaded) >= pulseMs(pulse.live) ? loaded : pulse.live, interrupted };
  }
  return { live: pulse.live, interrupted };
}

export function App(): JSX.Element {
  const [tab, setTab] = useState(readSavedTab);
  const [tourOpen, setTourOpen] = useState(false);
  // Null until the list has loaded once.
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [pickerSupported, setPickerSupported] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  // The project whose run just ended, until the whole reload that followed has finished. An unread state keeps it set.
  const [endedIn, setEndedIn] = useState<string | null>(null);
  const [wraps, setWraps] = useState<WrapsResponse | null>(null);
  const [wrapsError, setWrapsError] = useState<string | null>(null);
  const [kaizenWindow, setKaizenWindow] = useState<KaizenWindow>('7d');
  const [kaizen, setKaizen] = useState<{ id: string; report: KaizenReport } | null>(null);
  const [kaizenFailed, setKaizenFailed] = useState(false);
  const [kaizenTry, setKaizenTry] = useState(0);

  // Current values for replies that arrive later. Only the newest request of each kind may change the page.
  const activeRef = useRef<string | null>(null);
  const stateSeq = useRef(0);
  const listSeq = useRef(0);
  const wrapsSeq = useRef(0);
  const followUps = useRef(0);
  const refreshRef = useRef<RunRefresh | null>(null);
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  // When GitHub was last asked again, and when the tab was last returned to.
  const lastFocusRefreshAt = useRef(0);
  const lastReturnAt = useRef(0);
  // The project whose GitHub refresh has not been answered yet. A newer request must carry it on, or it would be lost.
  const pendingForcedRefresh = useRef<string | null>(null);
  // A tab return waiting for its reload: on the new stream's first pulse, or on the timer if that is slow.
  const pendingReturn = useRef<{ id: string; refresh: boolean } | null>(null);
  const returnFallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearPendingReturn = () => {
    pendingReturn.current = null;
    clearTimeout(returnFallback.current);
    returnFallback.current = undefined;
  };

  // ── Loading ──

  // Every caller starts a reload right after this.
  const runEnded = (id: string) => {
    refreshRef.current = { id, reloads: 0, stateRead: false };
    setEndedIn(id);
  };
  // The ended run that a request starting now will read back, if it belongs to the open project.
  const pendingRefresh = (): RunRefresh | null => (refreshRef.current?.id === activeRef.current ? refreshRef.current : null);
  const settleRefresh = (refresh: RunRefresh) => {
    if (refreshRef.current !== refresh || !refresh.stateRead || refresh.reloads > 0) return;
    refreshRef.current = null;
    setEndedIn(null);
  };

  const loadState = async (refresh = false): Promise<void> => {
    const id = activeRef.current;
    if (id === null) return;
    const effectiveRefresh = refresh || pendingForcedRefresh.current === id;
    if (effectiveRefresh) pendingForcedRefresh.current = id;
    const seq = ++stateSeq.current;
    const refreshing = pendingRefresh();
    try {
      const state = await api.getState(id, { refresh: effectiveRefresh });
      if (seq !== stateSeq.current) return;
      if (pendingForcedRefresh.current === id) pendingForcedRefresh.current = null;
      // This reply may be the first to say that the run ended, but its run list was gathered before its job was read.
      const before = loadedRef.current;
      const justEnded = before?.id === id && before.job?.status === 'running' && state.job?.status !== 'running';
      setLoaded({ id, state, job: state.job });
      setStateError(null);
      if (justEnded) {
        runEnded(id);
        void reload();
      } else if (refreshing) {
        refreshing.stateRead = true;
        settleRefresh(refreshing);
      }
    } catch (err) {
      if (seq !== stateSeq.current) return;
      if (pendingForcedRefresh.current === id) pendingForcedRefresh.current = null;
      setStateError(problemText(err));
      if (err instanceof ApiError && err.status === 404) void loadProjects();
    }
  };

  // Copies a project's run into the project list, the only place that still knows about it once another project is open.
  const noteJob = (id: string, next: Job | null) => {
    const on = next?.status === 'running' ? next : null;
    setProjects((prev) => prev && prev.map((project) => (
      project.id === id ? { ...project, runningJobId: on?.jobId ?? null, runningMode: on?.mode ?? null } : project
    )));
  };

  const select = (id: string | null) => {
    if (id === activeRef.current) return;
    const left = loadedRef.current;
    const leftRunning = left !== null && left.id === activeRef.current && left.job?.status === 'running';
    if (leftRunning) noteJob(left.id, left.job);
    activeRef.current = id;
    stateSeq.current++;
    followUps.current = 0;
    pendingForcedRefresh.current = null;
    clearPendingReturn();
    setActiveId(id);
    setLoaded(null);
    setStateError(null);
    void loadState();
    // Replaces any list request that began before that run did and would still call its project idle.
    if (leftRunning) void loadProjects();
  };

  const showProjects = (next: ProjectSummary[]) => {
    listSeq.current++;
    setProjects(next);
    const has = (id: string | null) => next.some((project) => project.id === id);
    if (has(activeRef.current)) return;
    const saved = readSavedProjectId();
    select(has(saved) ? saved : next[0]?.id ?? null);
  };

  const loadProjects = async (): Promise<void> => {
    const seq = ++listSeq.current;
    try {
      const reply = await api.listProjects();
      if (seq !== listSeq.current) return;
      setPickerSupported(reply.pickerSupported);
      setListError(reply.registryError ? 'The saved project list could not be read, so this is the last known one.' : null);
      showProjects(reply.projects);
    } catch (err) {
      if (seq === listSeq.current) setListError(problemText(err));
    }
  };

  // Rejects on failure, so the wrap panel can say that a refresh did not work.
  const loadWraps = async (): Promise<void> => {
    const seq = ++wrapsSeq.current;
    try {
      const reply = await api.getWraps();
      if (seq !== wrapsSeq.current) return;
      setWraps(reply);
      setWrapsError(null);
    } catch (err) {
      if (seq === wrapsSeq.current) setWrapsError(problemText(err));
      throw err;
    }
  };

  // The wrap on screen can no longer be marked as seen, and a reply already under way is ignored.
  const dropWraps = () => {
    wrapsSeq.current++;
    setWraps(null);
  };

  const reload = async (refresh = false): Promise<void> => {
    if (refresh) lastFocusRefreshAt.current = Date.now();
    followUps.current = 0;
    const refreshing = pendingRefresh();
    if (refreshing) refreshing.reloads++;
    await Promise.all([loadProjects(), loadState(refresh), loadWraps().catch(() => {})]);
    if (!refreshing) return;
    refreshing.reloads--;
    settleRefresh(refreshing);
  };
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  // Runs the reload a tab return is waiting for. False when there is none for this project.
  const flushReturn = (id: string): boolean => {
    if (!pendingReturn.current || pendingReturn.current.id !== id) return false;
    const { refresh } = pendingReturn.current;
    clearPendingReturn();
    if (id === activeRef.current) void reloadRef.current(refresh);
    return true;
  };
  const flushReturnRef = useRef(flushReturn);
  flushReturnRef.current = flushReturn;

  useEffect(() => {
    void loadProjects();
    loadWraps().catch(() => {});
  }, []);

  // Coming back to a hidden tab always reloads. That, or a plain focus, asks GitHub again once the last time is long ago.
  useEffect(() => {
    let wasHidden = document.hidden;
    const scheduleReturn = () => {
      const id = activeRef.current;
      if (id === null) return;
      const now = Date.now();
      lastReturnAt.current = now;
      // Only the reload itself starts the cooldown, so a return cancelled by hiding again does not use it up.
      const refresh = now - lastFocusRefreshAt.current >= FOCUS_REFRESH_MS;
      clearPendingReturn();
      pendingReturn.current = { id, refresh };
      returnFallback.current = setTimeout(() => {
        flushReturnRef.current(id);
      }, LOCAL_CHANGE_DEBOUNCE_MS);
    };
    const onFocus = () => {
      if (document.hidden) return;
      if (wasHidden) {
        wasHidden = false;
        scheduleReturn();
        return;
      }
      if (activeRef.current === null) return;
      const now = Date.now();
      if (now - lastReturnAt.current < RETURN_FOCUS_DEDUPE_MS) return;
      if (now - lastFocusRefreshAt.current >= FOCUS_REFRESH_MS) {
        lastFocusRefreshAt.current = now;
        void reloadRef.current(true);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        wasHidden = true;
        clearPendingReturn();
        return;
      }
      if (!wasHidden) return;
      wasHidden = false;
      scheduleReturn();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      clearPendingReturn();
    };
  }, []);

  const current = loaded !== null && loaded.id === activeId ? loaded : null;
  const state = current?.state ?? null;
  const job = current?.job ?? null;
  const running = job?.status === 'running';

  useEffect(() => {
    if (!state || !stillChecking(state) || followUps.current >= MAX_FOLLOW_UPS) return undefined;
    const timer = setTimeout(() => {
      followUps.current++;
      void loadState();
    }, FOLLOW_UP_MS);
    return () => clearTimeout(timer);
  }, [state]);

  // ── Runs ──

  // A reply from launch, plan review or cancel. It is newer than any state request already under way.
  const onJob = (id: string, next: Job) => {
    if (id === activeRef.current) stateSeq.current++;
    setLoaded((prev) => (prev?.id === id ? { ...prev, job: next } : prev));
    // The reply can arrive after another project was opened, so the list is told as well.
    noteJob(id, next);
    void loadProjects();
  };

  useEffect(() => {
    if (activeId === null || !running) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const { job: next } = await api.getJob(activeId);
        if (stopped) return;
        setLoaded((prev) => (prev?.id === activeId ? { ...prev, job: next } : prev));
        if (next?.status !== 'running') {
          runEnded(activeId);
          noteJob(activeId, next);
          void reload();
          return;
        }
      } catch (err) {
        if (stopped) return;
        // Anything else is taken as a hiccup: the run is still believed to be going.
        if (err instanceof ApiError && err.status === 404) void loadProjects();
      }
      timer = setTimeout(poll, JOB_POLL_MS);
    };
    timer = setTimeout(poll, JOB_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [activeId, running]);

  // Keeps the rail's "in progress" dots true for runs in other projects.
  const othersRunning = projects?.some((project) => project.runningJobId !== null && project.id !== activeId) ?? false;
  useEffect(() => {
    if (!othersRunning) return undefined;
    const timer = setInterval(() => void loadProjects(), OTHER_JOBS_POLL_MS);
    return () => clearInterval(timer);
  }, [othersRunning]);

  // Right after a switch, the old project's stream is still open until effects run. Its news must not reload the new one.
  const onRunEnded = (id: string) => {
    if (id !== activeRef.current) return;
    void reload(false);
  };
  const onLocalChanged = (id: string) => {
    if (id !== activeRef.current) return;
    void reload(false);
  };
  const onReturnReady = (id: string) => flushReturn(id);
  const { live, interrupted } = useLivePulse(activeId, state?.liveState ?? null, onRunEnded, onLocalChanged, onReturnReady);

  // ── Kaizen ──

  useEffect(() => {
    if (tab !== 'kaizen' || activeId === null || state === null) return undefined;
    let stopped = false;
    setKaizenFailed(false);
    api.getKaizen(activeId, kaizenWindow).then(
      ({ kaizen: report }) => {
        if (!stopped) setKaizen({ id: activeId, report });
      },
      () => {
        if (!stopped) setKaizenFailed(true);
      },
    );
    return () => {
      stopped = true;
    };
  }, [tab, activeId, state, kaizenWindow, kaizenTry]);

  // Numbers are only ever shown under the project and period they were loaded for.
  const kaizenReport = kaizen?.id === activeId && kaizen.report.window === kaizenWindow ? kaizen.report
    : state?.kaizen?.window === kaizenWindow ? state.kaizen : null;

  // ── Projects ──

  const addProject = async (path: string): Promise<void> => {
    // Marking a wrap that does not cover this project as seen would hide the project's own unseen runs. The old wrap goes
    // before the request, because the server may add the project even when its reply is lost.
    dropWraps();
    try {
      const reply = await api.addProject(path);
      showProjects(reply.projects);
      select(reply.project.id);
    } finally {
      dropWraps();
      loadWraps().catch(() => {});
    }
  };
  const browseFolder = async (): Promise<string | null> => (await api.browseFolder()).path ?? null;
  const removeProject = async (id: string): Promise<void> => {
    const reply = await api.removeProject(id);
    showProjects(reply.projects);
    loadWraps().catch(() => {});
  };

  const onCyclesSaved = (id: string, cycles: CyclesDocument, cyclesVersion: string | null) => {
    if (id !== activeRef.current) return;
    setLoaded((prev) => (prev?.id === id ? { ...prev, state: { ...prev.state, cycles, cyclesVersion } } : prev));
    // Starts a newer request, so a state reply already under way cannot bring the older cycles back.
    void loadState();
  };

  // The open project's count matches the board on screen, and its run is as fresh as its poll.
  const railProjects = (projects ?? []).map((project): ProjectSummary => (current && project.id === current.id ? {
    ...project,
    needsEyeCount: current.state.boardSummary.needsEyeCount,
    runningJobId: running && job ? job.jobId : null,
  } : project));

  const startTour = () => setTourOpen(true);
  const picker = pickerSupported ? browseFolder : undefined;

  const view = (): JSX.Element => {
    if (tab === 'guide') return <GuideView onStartTour={startTour} />;
    if (projects !== null && activeId === null) {
      if (tab === 'setup') return <SetupView current={null} live={null} jobRefreshing={false} onAddProject={addProject} onBrowseFolder={picker} onRemoveProject={removeProject} onChanged={reload} onJob={onJob} />;
      return (
        <div class="empty stack">
          <p>No projects yet. Add your first one to see it here.</p>
          <div><button type="button" class="btn primary" onClick={() => setTab('setup')}>Add a project</button></div>
        </div>
      );
    }
    if (!current || !state) {
      return stateError || listError
        ? <div class="note err stack" role="alert"><p>{stateError ?? listError}</p><div><button type="button" class="btn" onClick={() => void reload()}>Try again</button></div></div>
        : <div class="empty" role="status">Loading…</div>;
    }
    const { id } = current;
    switch (tab) {
      case 'engine': return <LiveEngineView projectId={id} live={live} interrupted={interrupted} playback={state.playback} />;
      case 'cycles': return <CyclesView key={id} projectId={id} state={state} onSaved={onCyclesSaved} />;
      case 'queue': return <QueueView key={id} projectId={id} state={state} live={live} job={job} onJob={onJob} />;
      case 'workbooks': return <WhitepaperView projectId={id} project={state.project} />;
      case 'kaizen': return (
        <KaizenView
          window={kaizenWindow} onWindow={setKaizenWindow} report={kaizenReport} failed={kaizenFailed}
          onRetry={() => setKaizenTry((n) => n + 1)} advisory={state.kaizenAdvisory}
        />
      );
      case 'setup': return <SetupView key={id} current={current} live={live} jobRefreshing={endedIn === id} onAddProject={addProject} onBrowseFolder={picker} onRemoveProject={removeProject} onChanged={reload} onJob={onJob} />;
      default: return (
        <BoardView
          key={id} projectId={id} state={state} stateError={stateError} live={live} job={job} jobRefreshing={endedIn === id}
          wraps={wraps} wrapsError={wrapsError} onRefreshWraps={loadWraps} onRefresh={() => reload(true)}
          onJob={onJob} onOpenTab={setTab} onDismissChanged={() => reload(false)}
        />
      );
    }
  };

  // With a project on screen, a failed reload is only a notice: the last good data stays.
  const notice = state ? stateError ?? listError : null;

  return (
    <>
      <Shell
        projects={railProjects} activeProjectId={activeId} tab={tab} onSelectTab={setTab} onSelectProject={select}
        onAddProject={addProject} onBrowseFolder={picker} onStartTour={startTour}
      >
        {notice && <p class="note warn block" role="status">{notice} What you see may be out of date.</p>}
        {view()}
      </Shell>
      <SpotlightTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </>
  );
}
