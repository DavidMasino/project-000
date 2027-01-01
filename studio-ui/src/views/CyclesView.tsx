// Cycles & Weeks: the North Star and weekly outcomes, saved only when Save is pressed. Unsaved edits are kept as a list of
// small steps on top of the version they started from. If another tab saves first, the server answers 409, nothing is
// overwritten, and the same steps can be replayed on the newer version.
import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { ApiError, api } from '../api/client';
import type { Cycle, CyclesDocument, CycleWeek, ProjectState } from '../api/types';
import { ActionNote, type ActionMessage } from '../lib/actions';

// Limits enforced by validateCycles in lib/studio.mjs; a cycle is four weeks by design.
const MAX_CYCLES = 24;
const MAX_WEEKS = 4;
const MAX_ITEMS = 30;

// ── Unsaved edits ──

interface Edit {
  // A later edit with the same key replaces this one, so typing stays a single step.
  key: string | null;
  // Changes the copy in place. Returns false when its target no longer exists or has no room.
  apply: (doc: CyclesDocument) => boolean;
}

interface Base {
  doc: CyclesDocument;
  version: string | null;
}

interface Draft {
  base: Base;
  edits: Edit[];
  saving: boolean;
  // The newer saved copy that refused this draft, until the founder decides.
  conflict: Base | null;
  message: ActionMessage | null;
}

// Kept outside the component, so switching tabs or projects never loses typing.
const drafts = new Map<string, Draft>();
const watchers = new Set<() => void>();

function putDraft(projectId: string, draft: Draft | null): void {
  if (draft) drafts.set(projectId, draft);
  else drafts.delete(projectId);
  for (const notify of watchers) notify();
}

addEventListener('beforeunload', (event) => {
  if ([...drafts.values()].some((draft) => draft.edits.length > 0)) event.preventDefault();
});

// The server accepts files where several weeks or outcomes share an id, but every edit here must name exactly one. Each
// member of such a group gets its own id, which the next save keeps. The group size is part of the new id, so an edit made
// against a group of two never matches what is left of that group in a newer copy.
const MAX_ID = 40;

function separateIds(entries: { id: string }[]): void {
  const total = new Map<string, number>();
  for (const { id } of entries) total.set(id, (total.get(id) ?? 0) + 1);
  const taken = new Set(total.keys());
  const seen = new Map<string, number>();
  for (const entry of entries) {
    const shared = entry.id;
    const size = total.get(shared) ?? 1;
    if (size === 1) continue;
    const nth = (seen.get(shared) ?? 0) + 1;
    seen.set(shared, nth);
    for (let retry = 0; taken.has(entry.id); retry++) {
      const suffix = `~${nth}of${size}${retry > 0 ? `.${retry}` : ''}`;
      entry.id = shared.slice(0, MAX_ID - suffix.length) + suffix;
    }
    taken.add(entry.id);
  }
}

function withDistinctIds(saved: CyclesDocument): CyclesDocument {
  const doc = structuredClone(saved);
  for (const cycle of doc.cycles) {
    separateIds(cycle.weeks);
    separateIds(cycle.weeks.flatMap((week) => week.items));
  }
  return doc;
}

function replay(base: CyclesDocument, edits: readonly Edit[]): { doc: CyclesDocument; missed: number } {
  const doc = structuredClone(base);
  const missed = edits.filter((edit) => !edit.apply(doc)).length;
  return { doc, missed };
}

// ── Edits, always by id, so they still land after another tab moved things around ──

type CycleText = 'cycleTitle' | 'northStar' | 'reflection';

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function onCycle(cycleId: string, key: string | null, change: (cycle: Cycle) => boolean): Edit {
  return {
    key: key && `${cycleId}|${key}`,
    apply: (doc) => {
      const cycle = doc.cycles.find((c) => c.id === cycleId);
      return cycle !== undefined && cycle.status === 'active' && change(cycle);
    },
  };
}

const setText = (cycleId: string, field: CycleText, value: string): Edit => onCycle(cycleId, field, (cycle) => {
  cycle[field] = value;
  return true;
});

function addItem(cycleId: string, weekId: string, title: string): Edit {
  const id = uid('o');
  return onCycle(cycleId, null, (cycle) => {
    // Already there, in any week, when an earlier save did land but its reply was lost.
    if (cycle.weeks.some((w) => w.items.some((i) => i.id === id))) return true;
    const week = cycle.weeks.find((w) => w.id === weekId);
    if (!week || week.items.length >= MAX_ITEMS) return false;
    week.items.push({ id, title, done: false });
    return true;
  });
}

// An outcome is found by id and title in whichever week it sits now, so an edit follows it when another tab moved it and
// never lands on a different outcome.
type Outcome = CycleWeek['items'][number];

function onItem(
  cycleId: string, { id, title }: Outcome, key: string | null,
  change: (week: CycleWeek, item: Outcome, cycle: Cycle) => boolean, missing: (cycle: Cycle) => boolean = () => false,
): Edit {
  return onCycle(cycleId, key, (cycle) => {
    for (const week of cycle.weeks) {
      const item = week.items.find((i) => i.id === id && i.title === title);
      if (item) return change(week, item, cycle);
    }
    return missing(cycle);
  });
}

const setDone = (cycleId: string, target: Outcome, done: boolean): Edit => onItem(cycleId, target, `done|${target.id}`, (_week, item) => {
  item.done = done;
  return true;
});

const removeItem = (cycleId: string, target: Outcome): Edit => {
  const { id, title } = target;
  // Already gone counts as deleted, but only when nothing that could still be this outcome is left.
  const gone = (cycle: Cycle) => !cycle.weeks.some((week) => week.items.some((i) => i.id === id || i.title === title));
  return onItem(cycleId, target, null, (week, item) => {
    week.items = week.items.filter((i) => i !== item);
    return true;
  }, gone);
};

const moveItem = (cycleId: string, target: Outcome, toId: string): Edit => onItem(cycleId, target, null, (from, item, cycle) => {
  const to = cycle.weeks.find((w) => w.id === toId);
  if (!to) return false;
  if (to === from) return true;
  if (to.items.length >= MAX_ITEMS) return false;
  from.items = from.items.filter((i) => i !== item);
  to.items.push(item);
  return true;
});

function addWeek(cycleId: string): Edit {
  const id = uid('w');
  return onCycle(cycleId, null, (cycle) => {
    if (cycle.weeks.some((w) => w.id === id)) return true;
    if (cycle.weeks.length >= MAX_WEEKS) return false;
    cycle.weeks.push({ id, label: `Week ${cycle.weeks.length + 1}`, items: [] });
    return true;
  });
}

// At most one cycle is active, and `activeCycleId` must name it.
function archiveActive(doc: CyclesDocument, date: string): void {
  for (const cycle of doc.cycles) {
    if (cycle.status !== 'active') continue;
    cycle.status = 'archived';
    cycle.endedAt = date;
  }
}

function newCycle(id: string): Edit {
  const date = today();
  return {
    key: null,
    apply: (doc) => {
      if (doc.cycles.some((c) => c.id === id)) return true;
      if (doc.cycles.length >= MAX_CYCLES) return false;
      const previous = doc.cycles.find((c) => c.id === doc.activeCycleId);
      archiveActive(doc, date);
      doc.cycles.push({
        id, cycleTitle: `Cycle ${doc.cycles.length + 1}`, northStar: previous?.northStar ?? '', status: 'active', startedAt: date, endedAt: null,
        weeks: [1, 2, 3, 4].map((n) => ({ id: `w${n}`, label: `Week ${n}`, items: [] })),
      });
      doc.activeCycleId = id;
      return true;
    },
  };
}

function setActive(cycleId: string, active: boolean): Edit {
  const date = today();
  return {
    key: null,
    apply: (doc) => {
      const cycle = doc.cycles.find((c) => c.id === cycleId);
      if (!cycle) return false;
      if (!active) {
        if (cycle.status === 'active') archiveActive(doc, date);
        return true;
      }
      if (cycle.status !== 'active') archiveActive(doc, date);
      cycle.status = 'active';
      cycle.endedAt = null;
      doc.activeCycleId = cycleId;
      return true;
    },
  };
}

// ── Save ──

const isCyclesDocument = (value: unknown): value is CyclesDocument => (
  value !== null && typeof value === 'object' && Array.isArray((value as { cycles?: unknown }).cycles)
);

async function save(projectId: string, draft: Draft, onSaved: CyclesViewProps['onSaved']): Promise<void> {
  const { doc } = replay(draft.base.doc, draft.edits);
  putDraft(projectId, { ...draft, saving: true, message: null });
  const keep = (text: string, tone: ActionMessage['tone'], conflict: Base | null = null) => putDraft(projectId, { ...draft, saving: false, conflict, message: { text, tone } });
  try {
    const saved = await api.saveCycles(projectId, { ...doc, ...(draft.base.version === null ? {} : { expectedVersion: draft.base.version }) });
    putDraft(projectId, null);
    onSaved(projectId, saved.cycles, saved.cyclesVersion);
  } catch (err) {
    if (!(err instanceof ApiError)) return keep('Studio could not be reached, so this may not have been saved. Your edits are still here.', 'err');
    const { cycles, cyclesVersion, cyclesStatus } = err.body;
    if (err.status !== 409) return keep(`Not saved: ${err.message}. Your edits are still here.`, 'err');
    if (cyclesStatus === 'unreadable' || !isCyclesDocument(cycles)) {
      return keep('The saved cycle file could not be read safely, so nothing was written. Your edits are still here.', 'err');
    }
    keep('Not saved yet. Nothing was overwritten, and your edits are still here.', 'warn', { doc: withDistinctIds(cycles), version: typeof cyclesVersion === 'string' ? cyclesVersion : null });
  }
}

// ── View ──

function WeekCard({ cycleId, week, previous, next, now, locked, embedded, onEdit }: {
  cycleId: string; week: CycleWeek; previous?: CycleWeek; next?: CycleWeek; now: boolean; locked: boolean; embedded: boolean; onEdit: (edit: Edit) => void;
}): JSX.Element {
  const [title, setTitle] = useState('');
  const full = week.items.length >= MAX_ITEMS;
  const add = (e: Event) => {
    e.preventDefault();
    if (!title.trim() || full || locked) return;
    onEdit(addItem(cycleId, week.id, title.trim()));
    setTitle('');
  };
  return (
    <section class="week" aria-label={week.label}>
      <div class="phead">
        {embedded ? <h5 class="panel-title">{week.label}</h5> : <h3 class="panel-title">{week.label}</h3>}
        {now && <span class="badge info">This week</span>}
        <span class="spacer" />
        <span class="meta num">{week.items.filter((item) => item.done).length} of {week.items.length} done</span>
      </div>
      {week.items.length === 0 && <p class="meta">No outcomes yet.</p>}
      <ul class="items">
        {week.items.map((item) => (
          <li key={item.id}>
            <label class="check grow">
              <input type="checkbox" checked={item.done} disabled={locked} onChange={(e) => onEdit(setDone(cycleId, item, e.currentTarget.checked))} />
              <span class={item.done ? 'grow muted' : 'grow'}>{item.title}</span>
            </label>
            {!locked && (
              <span class="item-acts">
                {previous && <button type="button" class="icon-btn" title={`Move to ${previous.label}`} aria-label={`Move “${item.title}” to ${previous.label}`} onClick={() => onEdit(moveItem(cycleId, item, previous.id))}>←</button>}
                {next && <button type="button" class="icon-btn" title={`Move to ${next.label}`} aria-label={`Move “${item.title}” to ${next.label}`} onClick={() => onEdit(moveItem(cycleId, item, next.id))}>→</button>}
                <button type="button" class="icon-btn" title="Delete" aria-label={`Delete “${item.title}”`} onClick={() => onEdit(removeItem(cycleId, item))}>×</button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {!locked && (
        <form class="additem" onSubmit={add}>
          <input type="text" maxLength={160} placeholder={full ? 'This week is full' : 'Add an outcome'} aria-label={`Add an outcome to ${week.label}`} disabled={full} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
          <button type="submit" class="btn" disabled={full || !title.trim()}>Add</button>
        </form>
      )}
    </section>
  );
}

// Counted from the start date in UTC, like the server's own cycle reviews.
function currentWeek(cycle: Cycle): number {
  const start = Date.parse(`${cycle.startedAt ?? ''}T00:00:00Z`);
  if (cycle.status !== 'active' || !Number.isFinite(start)) return -1;
  return Math.min(cycle.weeks.length - 1, Math.max(0, Math.floor((Date.now() - start) / (7 * 86_400_000))));
}

function ConflictNote({ projectId, draft, conflict, onUseSaved }: { projectId: string; draft: Draft; conflict: Base; onUseSaved: () => void }): JSX.Element {
  // Replaying keeps the founder's own text, so the text it would replace is shown before they choose.
  const replaced = conflict.doc.cycles.flatMap((cycle) => {
    const before = draft.base.doc.cycles.find((c) => c.id === cycle.id);
    const typed = draft.edits.some((edit) => edit.key === `${cycle.id}|northStar`);
    return typed && before && before.northStar !== cycle.northStar ? [cycle.northStar] : [];
  });
  const rebase = () => {
    const { missed } = replay(conflict.doc, draft.edits);
    putDraft(projectId, {
      base: conflict, edits: draft.edits, saving: false, conflict: null,
      message: missed > 0
        ? { text: `${missed} of your edits no longer fit the newer version and will be left out. Check the page, then Save.`, tone: 'warn' }
        : { text: 'Your edits now sit on top of the newer version. Check the page, then Save.', tone: 'ok' },
    });
  };
  return (
    <div class="note warn block stack" role="alert">
      <p><strong>These cycles were saved somewhere else first.</strong> Your edits are safe, and nothing was overwritten.</p>
      {replaced.map((text) => <p key={text}>The North Star saved there reads: “{text || 'empty'}”. Keeping your edits replaces it.</p>)}
      <div class="controls">
        <button type="button" class="btn primary" onClick={rebase}>Keep my edits</button>
        <button type="button" class="btn" onClick={onUseSaved}>Use the saved version</button>
      </div>
    </div>
  );
}

export interface CyclesViewProps {
  projectId: string;
  state: ProjectState;
  // The server reported this as the copy on disk: after a save, or in the reply that refused one.
  onSaved: (projectId: string, cycles: CyclesDocument, version: string | null) => void;
  // Inside the Mission Board, which already has the page heading.
  embedded?: boolean;
}

export function CyclesView({ projectId, state, onSaved, embedded = false }: CyclesViewProps): JSX.Element {
  const [, redraw] = useState(0);
  const [viewId, setViewId] = useState<string | null>(null);
  useEffect(() => {
    const notify = () => redraw((n) => n + 1);
    watchers.add(notify);
    return () => {
      watchers.delete(notify);
    };
  }, []);

  const saved = useMemo(() => withDistinctIds(state.cycles), [state.cycles]);
  const draft = drafts.get(projectId) ?? null;
  const conflict = draft?.conflict ?? null;
  const doc = draft ? replay(draft.base.doc, draft.edits).doc : saved;
  const cycle = doc.cycles.find((c) => c.id === viewId) ?? doc.cycles.find((c) => c.id === doc.activeCycleId) ?? doc.cycles[0];
  const unreadable = state.cyclesStatus === 'unreadable';
  const frozen = unreadable || draft?.saving === true || conflict !== null;
  const locked = frozen || cycle.status === 'archived';
  const dirty = draft !== null && draft.edits.length > 0;
  const untitled = doc.cycles.some((c) => !c.cycleTitle.trim());
  const items = cycle.weeks.flatMap((week) => week.items);
  const nowIndex = currentWeek(cycle);

  const edit = (next: Edit) => {
    const current = drafts.get(projectId) ?? { base: { doc: saved, version: state.cyclesVersion }, edits: [], saving: false, conflict: null, message: null };
    if (current.saving || current.conflict) return;
    const last = current.edits.at(-1);
    const edits = next.key !== null && last?.key === next.key ? current.edits.slice(0, -1) : current.edits;
    putDraft(projectId, { ...current, edits: [...edits, next], message: null });
  };
  const startCycle = () => {
    const id = uid('c');
    edit(newCycle(id));
    setViewId(id);
  };

  return (
    <>
      <div class="phead">
        {embedded ? <h4 class="panel-title">Cycles &amp; Weeks</h4> : <h2>Cycles &amp; Weeks</h2>}
        <span class="spacer" />
        {dirty && !draft.saving && <button type="button" class="btn quiet" disabled={frozen} onClick={() => putDraft(projectId, null)}>Discard edits</button>}
        <button
          type="button" id="cy-save" class="btn primary" disabled={!dirty || frozen || untitled}
          onClick={() => {
            if (draft) void save(projectId, draft, onSaved);
          }}
        >
          {draft?.saving ? 'Saving' : dirty ? 'Save' : 'Saved'}
        </button>
      </div>
      <p class="lede">One North Star, four weeks, and the outcomes that get you there.</p>

      {unreadable && <p class="note err block" role="alert">The saved cycle file could not be read safely, so editing is off to protect it. {state.cyclesError}</p>}
      {draft && conflict && (
        <ConflictNote
          projectId={projectId} draft={draft} conflict={conflict}
          onUseSaved={() => {
            onSaved(projectId, conflict.doc, conflict.version);
            putDraft(projectId, null);
          }}
        />
      )}
      {!conflict && draft?.message && <div class="block"><ActionNote message={draft.message} /></div>}
      {untitled && <p class="note warn block" role="status">Give every cycle a title before saving.</p>}

      <div class="controls block">
        <select aria-label="Cycle" value={cycle.id} onChange={(e) => setViewId(e.currentTarget.value)}>
          {doc.cycles.map((c) => <option key={c.id} value={c.id}>{c.cycleTitle || 'Untitled cycle'}{c.status === 'archived' ? ' (archived)' : ''}</option>)}
        </select>
        <span class={`badge ${cycle.status === 'active' ? 'ok' : ''}`}>{cycle.status === 'active' ? 'Active' : 'Archived, read-only'}</span>
        <span class="meta num">{items.filter((item) => item.done).length} of {items.length} outcomes done</span>
        <span class="spacer" />
        {cycle.status === 'active'
          ? <button type="button" class="btn" disabled={frozen} onClick={() => edit(setActive(cycle.id, false))}>Archive</button>
          : <button type="button" class="btn" disabled={frozen} onClick={() => edit(setActive(cycle.id, true))}>Make active</button>}
        <button type="button" class="btn" disabled={frozen || doc.cycles.length >= MAX_CYCLES} title="Archives the active cycle and starts four fresh weeks" onClick={startCycle}>New cycle</button>
      </div>

      <section class="panel stack" aria-label="Cycle goal">
        <label class="field-label" for="cy-northstar">North Star</label>
        <textarea id="cy-northstar" rows={3} maxLength={300} placeholder="What does winning this cycle look like?" disabled={locked} value={cycle.northStar} onInput={(e) => edit(setText(cycle.id, 'northStar', e.currentTarget.value))} />
        <label class="field-label" for="cy-title">Cycle title</label>
        <input id="cy-title" type="text" maxLength={120} disabled={locked} value={cycle.cycleTitle} onInput={(e) => edit(setText(cycle.id, 'cycleTitle', e.currentTarget.value))} />
      </section>

      <div class="weeks">
        {cycle.weeks.map((week, i) => (
          <WeekCard key={`${cycle.id}|${week.id}`} cycleId={cycle.id} week={week} previous={cycle.weeks[i - 1]} next={cycle.weeks[i + 1]} now={i === nowIndex} locked={locked} embedded={embedded} onEdit={edit} />
        ))}
      </div>
      {!locked && cycle.weeks.length < MAX_WEEKS && <button type="button" class="btn block" onClick={() => edit(addWeek(cycle.id))}>Add week</button>}

      <section class="panel stack" aria-label="Reflection">
        <label class="field-label" for="cy-reflection">Reflection</label>
        <textarea id="cy-reflection" rows={2} maxLength={500} placeholder="What shipped well, and what changes next cycle?" disabled={locked} value={cycle.reflection ?? ''} onInput={(e) => edit(setText(cycle.id, 'reflection', e.currentTarget.value))} />
      </section>
    </>
  );
}
