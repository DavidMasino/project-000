// Which Builder this project uses. The Reviewer cannot be changed here, though a brief or the environment can override it
// at launch. Lane presets are saved advice that Launch does not read.
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api } from '../api/client';
import type { Lane, ProjectState, SaveSettingsRequest, SettingsResponse } from '../api/types';
import { Icon } from '../components/Icons';
import { describeLaunchScope, describeModelSettings, type ModelOption } from '../lib/models';

const LANES: readonly { id: Lane; label: string }[] = [
  { id: 'green', label: 'Green' },
  { id: 'yellow', label: 'Yellow' },
  { id: 'red', label: 'Red' },
];

// Sources named by resolveEffectiveBuilderModel in lib/studio-settings.mjs.
const SOURCE_NOTE: ReadonlyMap<string, string> = new Map([
  ['brief', 'The current brief names its own Builder, which wins over the choice saved here.'],
  ['project_picker', 'Uses the choice saved here.'],
  ['env', 'No choice is saved here, so this computer’s own setting applies.'],
  ['default', 'No choice is saved here, so the Project 000 default applies.'],
  ['auto', 'The Builder tool picks its own model.'],
]);

function ModelSelect({ id, value, options, disabled, onPick }: {
  id: string; value: string | null; options: readonly ModelOption[]; disabled: boolean; onPick: (value: string | null) => void;
}): JSX.Element {
  // A saved model outside the list is still shown, never silently replaced.
  const known = options.some((option) => option.value === value);
  return (
    <select id={id} value={value ?? ''} disabled={disabled} onChange={(e) => onPick(e.currentTarget.value || null)}>
      {options.map((option) => <option key={option.value ?? ''} value={option.value ?? ''}>{option.label}</option>)}
      {!known && <option value={value ?? ''}>{value} (saved)</option>}
    </select>
  );
}

export interface ModelPickerPanelProps {
  projectId: string;
  // `modelSettings` from the project state. Null until it has loaded.
  modelSettings: ProjectState['modelSettings'] | null;
  // The models a launch would really use, from the project state.
  crew?: ProjectState['crew'];
  crewByGear?: ProjectState['crewByGear'];
  // Called after a save, so the owner can reload the project state.
  onSaved?: () => void;
}

// Keyed by project, so one project's reply is never shown for another.
export function ModelPickerPanel(props: ModelPickerPanelProps): JSX.Element {
  return <Picker key={props.projectId} {...props} />;
}

// The newest settings this panel has seen. `effective` is null while it is not known which Builder really applies.
type Known = ProjectState['modelSettings'] & { effective: SettingsResponse['effective'] | null };

const REFRESH_MS = 5000;

const savedMs = (from: ProjectState['modelSettings']): number => Date.parse(from.settings.updatedAt ?? '') || 0;

function Picker({ projectId, modelSettings, crew, crewByGear, onSaved }: ModelPickerPanelProps): JSX.Element {
  const [known, setKnown] = useState<Known | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [pending, setPending] = useState<SaveSettingsRequest | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const lastRead = useRef(0);
  const saving = useRef(false);

  // Only the newest read counts, so a slow older reply never replaces a later save. A failed read keeps the settings
  // already known but drops the effective Builder, which may have changed.
  const load = async () => {
    const read = ++lastRead.current;
    const next = await api.getSettings(projectId).catch(() => null);
    if (read !== lastRead.current) return;
    setReadFailed(next === null);
    setKnown((prev) => next ?? (prev && { ...prev, effective: null }));
  };

  // The active brief can name another Builder at any time without a save here, so the reply is read again with every new
  // project state, when the window regains focus, and every few seconds while the page is visible.
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !saving.current) void load();
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [projectId, modelSettings]);

  const save = async (patch: SaveSettingsRequest) => {
    saving.current = true;
    setPending(patch);
    setMessage(null);
    try {
      const { settings, defaults, presets, status } = await api.saveSettings(projectId, patch);
      // Kept even if the read below fails: this is what was just written to disk.
      setKnown({ settings, defaults, presets, status, error: null, effective: null });
      setMessage({ text: 'Saved.', tone: 'ok' });
      onSaved?.();
    } catch (err) {
      setMessage({ text: err instanceof ApiError ? `Not saved: ${err.message}` : 'Not saved: Studio could not be reached.', tone: 'err' });
    }
    // Success or not, show what is really on disk now.
    await load();
    saving.current = false;
    setPending(null);
  };

  // The project state's copy is used until a reply arrives, or when it holds a newer save than the last good reply.
  const stateIsNewer = known !== null && known.status !== 'error' && modelSettings !== null && savedMs(modelSettings) > savedMs(known);
  const source = known && !stateIsNewer ? known : modelSettings;
  const effective = known && !stateIsNewer ? known.effective : null;
  const failed = source?.status === 'error';
  const locked = !source || failed || pending !== null;
  const view = describeModelSettings(source);
  const scope = describeLaunchScope(effective?.builderLabel ?? null, { crew, crewByGear });
  const named = (option: ModelOption): ModelOption => ({ ...option, label: source?.presets.find((preset) => preset.slug === option.value)?.label ?? option.label });
  const options = view.options.map(named);
  // A lane left empty is "no preset"; the Builder's own saved extra model is not a lane choice.
  const laneOptions: ModelOption[] = [{ value: null, label: 'No preset' }, ...(source?.presets ?? []).map(({ slug, label }) => ({ value: slug, label }))];
  const builder = pending?.modelBuild !== undefined ? pending.modelBuild : view.selected;
  const laneValue = (lane: Lane): string | null => {
    const next = pending?.laneRouting?.[lane];
    return next !== undefined ? next : source?.settings.laneRouting[lane] ?? null;
  };

  return (
    <section class="panel models" data-tour="models" aria-labelledby="models-title" aria-busy={pending !== null}>
      <div class="phead">
        <Icon name="sliders" tile="info" />
        <h3 id="models-title" class="panel-title">Model Picker</h3>
      </div>
      {!source && <p class="muted">Loading model settings.</p>}
      {failed && (
        <div class="note err" role="alert">
          The saved model settings could not be read, so the choices below are only defaults. Saving is off, and your settings file was left untouched.
          {source.error && <p class="mono dev-only">{source.error}</p>}
        </div>
      )}

      <div class="model-row">
        <label for="model-builder">Builder</label>
        <ModelSelect id="model-builder" value={builder} options={options} disabled={locked} onPick={(modelBuild) => void save({ modelBuild })} />
        {effective && !failed && (
          <p class="meta">Single-brief default launch uses <strong>{effective.builderLabel}</strong>. {SOURCE_NOTE.get(effective.source) ?? ''}</p>
        )}
        {!effective && readFailed && !failed && <p class="meta">Studio could not check which Builder the next launch uses. It will try again shortly.</p>}
        {scope.queueNote && !failed && <p class="meta">{scope.queueNote}</p>}
      </div>
      <div class="model-row">
        <span>Reviewer</span>
        <span class="controls"><span class="mono">{view.reviewerLabel}</span><span class="badge">Fixed</span></span>
        <p class="meta">{view.reviewerNote}</p>
        {scope.activeReviewer && <p class="meta">Right now a single-brief launch uses <strong>{scope.activeReviewer}</strong> as its Reviewer.</p>}
      </div>

      <fieldset class="lanes">
        <legend>Lane Routing</legend>
        <p class="meta">{view.laneRoutingNote}</p>
        {LANES.map(({ id, label }) => (
          <div key={id} class="model-row">
            <label for={`model-lane-${id}`}>{label}</label>
            <ModelSelect id={`model-lane-${id}`} value={laneValue(id)} options={laneOptions} disabled={locked} onPick={(slug) => void save({ laneRouting: { [id]: slug } })} />
          </div>
        ))}
      </fieldset>
      <div role="status">
        {pending ? <p class="note">Saving…</p> : message && <p class={`note ${message.tone}`}>{message.text}</p>}
      </div>
    </section>
  );
}
