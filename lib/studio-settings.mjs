// Mission Studio v3.0 per-project Model Picker settings, dismissed runs, the "last seen" watermark, and OS-wide wraps
// (docs/BLUEPRINT.md).
// Settings live beside the project registry, never inside a reviewed repository. Zero dependencies.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { isSecretPath, lstatOrNull } from './runner.mjs';
import { isSensitivePath, withRegistryLock } from './registry.mjs';
import { NEEDS_HUMAN_VERDICTS } from './queue.mjs';
import { resolveLinkedPrs } from './studio-telemetry.mjs';

export const MAX_SETTINGS_BYTES = 256 * 1024;
export const MAX_DISMISSED_RUNS_PER_PROJECT = 300;
export const MAX_DISMISS_BATCH = 100;
export const MAX_RUN_KEY_LENGTH = 240;
export const DEFAULT_REVIEWER_MODEL = 'gpt-6.3-astra';
export const MODEL_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
export const BUILDER_MODEL_PRESETS = Object.freeze([
  Object.freeze({ slug: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', lanes: Object.freeze(['green']) }),
  Object.freeze({ slug: 'claude-opus-5-6', label: 'Claude Opus 5.6', lanes: Object.freeze(['yellow', 'red']) }),
  Object.freeze({ slug: 'claude-fable-5-2', label: 'Claude Fable 5.2', lanes: Object.freeze(['heavy']) }),
]);

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const LANES = new Set(['green', 'yellow', 'red']);
const PATCH_KEYS = new Set(['modelBuild', 'laneRouting', 'modelReview']);
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const isText = (v) => typeof v === 'string' && v !== '';
const isPlainObject = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const errorText = (err) => String(err?.message ?? err);

export function defaultProjectModelSettings() {
  return {
    modelBuild: null,
    laneRouting: { green: 'claude-sonnet-5-6', yellow: 'claude-opus-5-6', red: 'claude-opus-5-6' },
    reviewerModel: DEFAULT_REVIEWER_MODEL,
    reviewerFixed: true,
    updatedAt: null,
  };
}

export function defaultStudioSettings() {
  return { version: 1, projects: Object.create(null), wrapWatermark: { lastSeenAt: null } };
}

// The full registry filename is kept (including `.json`), so two registries in one directory never share a settings file.
export function settingsPathFor(configPath) {
  if (typeof configPath !== 'string' || !configPath.trim()) throw new Error('configPath must be a non-empty string');
  const resolved = path.resolve(configPath);
  const base = path.basename(resolved);
  return path.join(path.dirname(resolved), base === 'studio-projects.json' ? 'studio-settings.json' : `${base}.settings.json`);
}

// ── Validation + model precedence ───────────────────────────────────────────────────────────────────────────────────

const isSlugOrNull = (v) => v === null || (typeof v === 'string' && MODEL_SLUG_RE.test(v));

// { value } holds only the supplied, validated keys, so a validated value can be validated again; otherwise { error }.
export function validateProjectModelSettings(input) {
  if (!isPlainObject(input)) return { error: 'settings must be a plain object' };
  const unknown = Object.keys(input).find((k) => !PATCH_KEYS.has(k));
  if (unknown !== undefined) return { error: `unknown setting: ${JSON.stringify(unknown.slice(0, 60))}` };
  const { modelBuild, laneRouting, modelReview } = input;
  if (modelReview !== undefined && modelReview !== null && modelReview !== DEFAULT_REVIEWER_MODEL) {
    return { error: `Reviewer model is fixed to ${DEFAULT_REVIEWER_MODEL} in Studio settings` };
  }
  const value = {};
  if (modelBuild !== undefined) {
    if (!isSlugOrNull(modelBuild)) return { error: 'modelBuild must be null or a valid model name' };
    value.modelBuild = modelBuild;
  }
  if (laneRouting !== undefined) {
    if (!isPlainObject(laneRouting)) return { error: 'laneRouting must be a plain object' };
    for (const [lane, slug] of Object.entries(laneRouting)) {
      if (!LANES.has(lane)) return { error: `unknown lane: ${JSON.stringify(lane.slice(0, 60))}` };
      if (!isSlugOrNull(slug)) return { error: `laneRouting.${lane} must be null or a valid model name` };
    }
    value.laneRouting = { ...laneRouting };
  }
  return { value };
}

// Mirrors resolveBuildModel (lib/runner.mjs) with the saved project choice between brief and env. A winning `auto` (any
// case) means "omit the model flag".
export function resolveEffectiveBuilderModel(projectSettings, {
  requestModelBuild = null, briefModelBuild = null, envModelBuild = null, defaultModelBuild = 'opus',
} = {}) {
  const candidates = [
    [requestModelBuild, 'launch'],
    [briefModelBuild, 'brief'],
    [projectSettings?.modelBuild, 'project_picker'],
    [envModelBuild, 'env'],
    [defaultModelBuild, 'default'],
  ];
  for (const [raw, source] of candidates) {
    const model = typeof raw === 'string' ? raw.trim() : '';
    if (model) return /^auto$/i.test(model) ? { model: null, source: 'auto' } : { model, source };
  }
  return { model: null, source: 'default' };
}

export const ISO_TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(Z|([+-])(\d{2}):(\d{2}))$/;

export function isStrictIsoTimestamp(s) {
  const m = typeof s === 'string' ? ISO_TIMESTAMP_RE.exec(s) : null;
  if (!m) return false;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (daysInMonth === undefined || day < 1 || day > daysInMonth) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (m[8] !== 'Z' && (Number(m[10]) > 23 || Number(m[11]) > 59)) return false;
  return Number.isFinite(Date.parse(s));
}

export function isValidRunKey(k) {
  return typeof k === 'string' && k.length >= 1 && k.length <= MAX_RUN_KEY_LENGTH && !/[\x00-\x1f\x7f]/.test(k) && !UNSAFE_KEYS.has(k);
}

// { value } is a null-prototype copy of a { runKey: dismissedAtIso } map; otherwise { error }. Bad entries are never skipped:
// the next save would silently delete them.
function validateDismissedRunsMap(raw) {
  if (!isPlainObject(raw)) return { error: 'dismissedRuns must be a plain object' };
  const entries = Object.entries(raw);
  if (entries.length > MAX_DISMISSED_RUNS_PER_PROJECT) return { error: 'dismissedRuns exceeds entry limit' };
  const out = Object.create(null);
  for (const [k, v] of entries) {
    if (!isValidRunKey(k)) return { error: `dismissedRuns has an invalid run key: ${JSON.stringify(k.slice(0, 60))}` };
    if (!isStrictIsoTimestamp(v)) return { error: 'dismissedRuns has an invalid timestamp' };
    out[k] = v;
  }
  return { value: out };
}

// ── Store ───────────────────────────────────────────────────────────────────────────────────────────────────────────

// Same macOS exception as the registry: the OS-owned /tmp and /var root symlinks.
function isDarwinRootSymlink(p) {
  if (process.platform !== 'darwin' || (p !== '/tmp' && p !== '/var')) return false;
  try {
    return fs.realpathSync(p) === `/private${p}`;
  } catch {
    return false;
  }
}

function assertSafeSettingsPath(filePath) {
  if (isSecretPath(filePath) || isSensitivePath(filePath)) throw new Error(`refusing a protected secret path for studio settings: ${filePath}`);
  // Case-insensitive: on macOS `.Handoff` is the same directory. A new file there would trip the Reviewer tamper guard.
  if (filePath.split(/[\\/]/).some((seg) => seg.toLowerCase() === '.handoff')) {
    throw new Error(`refusing to keep studio settings inside a .handoff directory: ${filePath}`);
  }
  for (let cur = path.dirname(filePath); ; cur = path.dirname(cur)) {
    const st = lstatOrNull(cur);
    if (st?.isSymbolicLink()) {
      if (!isDarwinRootSymlink(cur)) throw new Error(`refusing studio settings through a symlinked ancestor: ${cur}`);
    } else if (st && !st.isDirectory()) {
      throw new Error(`studio settings ancestor is not a directory: ${cur}`);
    }
    if (path.dirname(cur) === cur) return;
  }
}

// Another process replaced the file while we were looking at it: safe to start the read over.
const changed = (filePath) => Object.assign(new Error(`studio settings changed while reading: ${filePath}`), { code: 'SETTINGS_CHANGED' });

// lstat of a regular, single-link settings file, or null when it does not exist.
function lstatSettingsFile(filePath) {
  const st = lstatOrNull(filePath);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`studio settings is not a regular file: ${filePath}`);
  if (st.nlink === 0) throw changed(filePath); // just unlinked by another writer's atomic rename, not a hard link
  if (st.nlink !== 1) throw new Error(`refusing hard-linked studio settings: ${filePath}`);
  return st;
}

const tooLarge = (filePath) => new Error(`studio settings exceed the ${MAX_SETTINGS_BYTES}-byte size limit: ${filePath}`);

function readSettingsText(filePath, pre) {
  if (pre.size > MAX_SETTINGS_BYTES) throw tooLarge(filePath);
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (err) {
    throw err.code === 'ENOENT' ? changed(filePath) : err; // it existed at lstat
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.dev !== pre.dev || st.ino !== pre.ino) throw changed(filePath);
    if (st.size > MAX_SETTINGS_BYTES) throw tooLarge(filePath);
    // One byte beyond the limit, so a file that grows after fstat is still refused.
    const buf = Buffer.alloc(MAX_SETTINGS_BYTES + 1);
    let total = 0;
    for (let n; total < buf.length && (n = fs.readSync(fd, buf, total, buf.length - total, null)) > 0;) total += n;
    if (total > MAX_SETTINGS_BYTES) throw tooLarge(filePath);
    return new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, total));
  } finally {
    fs.closeSync(fd);
  }
}

// Unknown keys are refused rather than ignored: the next save would silently delete them.
function assertOnlyKeys(obj, allowed, label) {
  const extra = Object.keys(obj).find((k) => !allowed.includes(k));
  if (extra !== undefined) throw new Error(`studio settings: unexpected ${label} key ${JSON.stringify(extra.slice(0, 60))}`);
}

function parseSettings(text) {
  const data = JSON.parse(text);
  if (!isPlainObject(data) || data.version !== 1) throw new Error('studio settings: unsupported structure or version (expected version 1)');
  assertOnlyKeys(data, ['version', 'projects', 'wrapWatermark'], 'top-level');
  if (!isPlainObject(data.projects)) throw new Error('studio settings: projects must be an object');
  if (!isPlainObject(data.wrapWatermark)) throw new Error('studio settings: wrapWatermark must be an object');
  assertOnlyKeys(data.wrapWatermark, ['lastSeenAt'], 'wrapWatermark');
  const { lastSeenAt } = data.wrapWatermark;
  if (lastSeenAt !== null && !isStrictIsoTimestamp(lastSeenAt)) throw new Error('studio settings: wrapWatermark.lastSeenAt is not a valid timestamp');

  const settings = defaultStudioSettings();
  settings.wrapWatermark.lastSeenAt = lastSeenAt;
  for (const [key, entry] of Object.entries(data.projects)) {
    if (UNSAFE_KEYS.has(key)) continue;
    if (!isPlainObject(entry)) throw new Error('studio settings: every project entry must be an object');
    const hasDismissed = Object.hasOwn(entry, 'dismissedRuns');
    const { updatedAt = null, dismissedRuns, ...patch } = entry;
    const res = validateProjectModelSettings(patch);
    if (res.error) throw new Error(`studio settings: invalid project entry (${res.error})`);
    if (updatedAt !== null && !isStrictIsoTimestamp(updatedAt)) throw new Error('studio settings: invalid project entry (updatedAt)');
    settings.projects[key] = { ...res.value, updatedAt };
    if (hasDismissed) {
      const dRes = validateDismissedRunsMap(dismissedRuns);
      if (dRes.error) throw new Error(`studio settings: invalid project entry (${dRes.error})`);
      settings.projects[key].dismissedRuns = dRes.value;
    }
  }
  return settings;
}

// { status: 'ok' | 'missing' | 'error', path, settings, error }. Never throws; 'error' always carries default settings.
export function readStudioSettings(configPath) {
  let filePath = null;
  for (let retries = 6; ; retries--) {
    try {
      filePath = settingsPathFor(configPath);
      assertSafeSettingsPath(filePath);
      const pre = lstatSettingsFile(filePath);
      if (!pre) return { status: 'missing', path: filePath, settings: defaultStudioSettings(), error: null };
      return { status: 'ok', path: filePath, settings: parseSettings(readSettingsText(filePath, pre)), error: null };
    } catch (err) {
      // Reads take no lock, so another process may replace the file mid-read: every check then starts over.
      if (err?.code === 'SETTINGS_CHANGED' && retries > 0) continue;
      return { status: 'error', path: filePath, settings: defaultStudioSettings(), error: errorText(err) };
    }
  }
}

export function projectSettingsFor(studioSettings, projectRealPath) {
  const merged = defaultProjectModelSettings();
  const projects = studioSettings?.projects;
  if (!isPlainObject(projects) || UNSAFE_KEYS.has(projectRealPath) || !Object.hasOwn(projects, projectRealPath)) return merged;
  const saved = projects[projectRealPath];
  if (!isPlainObject(saved)) return merged;
  // The Reviewer fields always come from the defaults: they are not configurable here.
  return {
    ...merged,
    modelBuild: saved.modelBuild ?? null,
    laneRouting: { ...merged.laneRouting, ...saved.laneRouting },
    updatedAt: saved.updatedAt ?? null,
  };
}

// A fresh plain { runKey: dismissedAtIso } object, empty when the project has none. Kept out of projectSettingsFor, whose
// shape is the model-settings API response.
export function projectDismissedRunsFor(studioSettings, projectRealPath) {
  const projects = studioSettings?.projects;
  if (!isPlainObject(projects) || typeof projectRealPath !== 'string' || !projectRealPath || UNSAFE_KEYS.has(projectRealPath)) return {};
  if (!Object.hasOwn(projects, projectRealPath)) return {};
  const runs = projects[projectRealPath]?.dismissedRuns;
  if (!isPlainObject(runs)) return {};
  return Object.fromEntries(Object.entries(runs).filter(([k, v]) => isValidRunKey(k) && isStrictIsoTimestamp(v)));
}

function commitSettings(filePath, settings, commitUnderLock) {
  const payload = `${JSON.stringify(settings, null, 2)}\n`;
  if (Buffer.byteLength(payload, 'utf8') > MAX_SETTINGS_BYTES) throw tooLarge(filePath);
  const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  // Opened outside the cleanup try: if this fails we created nothing and must remove nothing.
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o600);
  try {
    try {
      fs.writeFileSync(fd, payload);
    } finally {
      fs.closeSync(fd);
    }
    commitUnderLock(() => {
      assertSafeSettingsPath(filePath);
      lstatSettingsFile(filePath);
      fs.renameSync(tmp, filePath);
    });
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// Read → change → atomic save, all under the lock. Damaged settings throw and are never overwritten.
function mutateSettings(configPath, mutate) {
  const filePath = settingsPathFor(configPath);
  assertSafeSettingsPath(filePath); // before the lock, which creates the directory and a lock file
  return withRegistryLock(filePath, (commitUnderLock) => {
    const current = readStudioSettings(configPath);
    if (current.status === 'error') throw new Error(`studio settings were left untouched: ${current.error}`);
    mutate(current.settings);
    commitSettings(filePath, current.settings, commitUnderLock);
    return current.settings;
  });
}

export function updateProjectSettings(configPath, projectRealPath, patch) {
  if (typeof projectRealPath !== 'string' || !path.isAbsolute(projectRealPath)) throw new Error('projectRealPath must be an absolute path');
  const { value, error } = validateProjectModelSettings(patch);
  if (error) throw new Error(error);
  const full = mutateSettings(configPath, ({ projects }) => {
    const saved = projects[projectRealPath] ?? {};
    const next = { ...saved, ...value, updatedAt: new Date().toISOString() };
    if (value.laneRouting) next.laneRouting = { ...saved.laneRouting, ...value.laneRouting };
    projects[projectRealPath] = next;
  });
  return { settings: projectSettingsFor(full, projectRealPath), full };
}

function assertProjectPath(projectRealPath) {
  if (typeof projectRealPath !== 'string' || !path.isAbsolute(projectRealPath) || UNSAFE_KEYS.has(projectRealPath)) {
    throw new Error('projectRealPath must be an absolute path');
  }
}

function normalizeDismissTimestamp(now) {
  let ms = NaN;
  if (now instanceof Date) ms = now.getTime();
  else if (typeof now === 'number') ms = now;
  else if (isStrictIsoTimestamp(now)) ms = Date.parse(now);
  const date = new Date(ms); // also invalid for a finite number beyond the Date range
  const iso = Number.isFinite(date.getTime()) ? date.toISOString() : null;
  // Checked after normalizing, as in updateWrapWatermark: the reader must accept whatever is saved.
  if (!isStrictIsoTimestamp(iso)) throw new Error('timestamp must be a valid Date, finite ms, or ISO-8601 string');
  return iso;
}

// The newest MAX_DISMISSED_RUNS_PER_PROJECT entries; equal times are ordered by key, so eviction is deterministic.
function capDismissedRuns(map) {
  const entries = Object.entries(map);
  if (entries.length <= MAX_DISMISSED_RUNS_PER_PROJECT) return map;
  entries.sort(([ka, a], [kb, b]) => Date.parse(b) - Date.parse(a) || (ka < kb ? 1 : -1));
  return Object.assign(Object.create(null), Object.fromEntries(entries.slice(0, MAX_DISMISSED_RUNS_PER_PROJECT)));
}

// Dismissing a key again refreshes its time. `added` counts only keys that were not dismissed before.
export function dismissProjectRuns(configPath, projectRealPath, keys, { now = new Date() } = {}) {
  assertProjectPath(projectRealPath);
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_DISMISS_BATCH) {
    throw new Error(`keys must be an array of 1 to ${MAX_DISMISS_BATCH} run keys`);
  }
  const unique = [...new Set(keys)]; // also turns array holes into undefined, which every() alone would skip
  if (!unique.every(isValidRunKey)) throw new Error('keys contains an invalid run key');
  const nowIso = normalizeDismissTimestamp(now);
  let added = 0;
  const full = mutateSettings(configPath, ({ projects }) => {
    const saved = Object.hasOwn(projects, projectRealPath) ? projects[projectRealPath] : {};
    const map = Object.assign(Object.create(null), saved.dismissedRuns);
    for (const k of unique) {
      if (!Object.hasOwn(map, k)) added++;
      map[k] = nowIso;
    }
    projects[projectRealPath] = { ...saved, dismissedRuns: capDismissedRuns(map) };
  });
  return { dismissedRuns: projectDismissedRunsFor(full, projectRealPath), added };
}

export function restoreProjectRun(configPath, projectRealPath, key) {
  assertProjectPath(projectRealPath);
  if (!isValidRunKey(key)) throw new Error('key must be a valid run key');
  let restored = false;
  const full = mutateSettings(configPath, ({ projects }) => {
    const saved = Object.hasOwn(projects, projectRealPath) ? projects[projectRealPath] : null;
    if (!isPlainObject(saved?.dismissedRuns) || !Object.hasOwn(saved.dismissedRuns, key)) return;
    const { dismissedRuns, ...rest } = saved;
    const map = Object.assign(Object.create(null), dismissedRuns);
    delete map[key];
    restored = true;
    // The reader fills in a null updatedAt, so an entry holding only that has no other saved fields.
    const hasOtherFields = Object.entries(rest).some(([k, v]) => k !== 'updatedAt' || v !== null);
    if (Object.keys(map).length) projects[projectRealPath] = { ...rest, dismissedRuns: map };
    else if (hasOtherFields) projects[projectRealPath] = rest;
    else delete projects[projectRealPath];
  });
  return { dismissedRuns: projectDismissedRunsFor(full, projectRealPath), restored };
}

export function updateWrapWatermark(configPath, timestampIso) {
  const lastSeenAt = isStrictIsoTimestamp(timestampIso) ? new Date(Date.parse(timestampIso)).toISOString() : null;
  // Checked again after normalizing: an offset can push year 0000 or 9999 into a form the reader would refuse.
  if (!isStrictIsoTimestamp(lastSeenAt)) throw new Error('timestamp must be a valid ISO-8601 string');
  mutateSettings(configPath, (settings) => {
    settings.wrapWatermark = { lastSeenAt };
  });
  return { lastSeenAt };
}

// ── OS-wide wraps ───────────────────────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
// A run or plan review is timestamped just before its log line is written, with a few Git checks in between. Events younger
// than this can therefore still have an older, unwritten neighbour in any project, so they are never acknowledged yet.
export const ACK_SETTLE_MS = 60 * 1000;
const MAX_HIGHLIGHTS = 5;
// Deliberate pauses (same set as lib/studio.mjs): neither a pass nor a hard stop.
const PAUSED_VERDICTS = new Set(['DRY_RUN', 'STOPPED', 'SKIPPED', 'STASHED', 'PAUSED']);
const COUNT_KEYS = ['runs', 'passed', 'round1_passed', 'round2_healed', 'needs_human', 'hard_stops', 'plan_reviews', 'plan_traps_caught', 'total_duration_ms'];

const objectsOf = (list) => (Array.isArray(list) ? list.filter((v) => v !== null && typeof v === 'object') : []);
const tsMs = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);
const uniqueText = (list) => [...new Set(list.filter(isText))];
const count = (list, test) => list.filter(test).length;
const sum = (list, valueOf) => list.reduce((total, v) => total + valueOf(v), 0);
const isHardStop = ({ verdict }) => isText(verdict) && verdict !== 'PASS' && !NEEDS_HUMAN_VERDICTS.has(verdict) && !PAUSED_VERDICTS.has(verdict);

// The newest run or plan review at or before nowMs across all snapshots, or null.
export function latestObservedEventMs(projectSnapshots, nowMs) {
  let latest = null;
  for (const s of objectsOf(projectSnapshots)) {
    for (const list of [s.runs, s.planReviews]) {
      for (const { timestamp } of objectsOf(list)) {
        const t = tsMs(timestamp);
        if (t <= nowMs && (latest === null || t > latest)) latest = t;
      }
    }
  }
  return latest;
}

// The newest event a wrap taken at nowMs may acknowledge, or null. One watermark covers every project, so a fresh event in
// one project must not hide a run still being written in another: only events at least ACK_SETTLE_MS old qualify.
export const latestAckableEventMs = (projectSnapshots, nowMs) => latestObservedEventMs(projectSnapshots, nowMs - ACK_SETTLE_MS);

// Later runs, merges, and mission digests are hidden before linking, so they never change what this wrap reports. A digest
// without a readable finish time cannot prove it came before the cutoff, so it is hidden too.
function prepareSnapshot(snapshot, nowMs) {
  const { id = null, name, github = null, digestMeta = null, git = null } = snapshot;
  const runs = objectsOf(snapshot.runs).filter((r) => !(tsMs(r.timestamp) > nowMs));
  const boundedGithub = github && {
    ...github, closedPrs: objectsOf(github.closedPrs).filter((pr) => !(pr.state === 'MERGED' && tsMs(pr.mergedAt) > nowMs)),
  };
  const boundedDigest = tsMs(digestMeta?.finishedAt) <= nowMs ? digestMeta : null;
  return {
    id,
    name: [name, id].find(isText) ?? 'Unnamed project',
    runs,
    planReviews: objectsOf(snapshot.planReviews),
    readErrors: objectsOf(snapshot.readErrors).map(({ source = null, error = null }) => ({ source, error })),
    links: resolveLinkedPrs(runs, { github: boundedGithub, digestMeta: boundedDigest, git }),
  };
}

function wrapProject({ id, name, links, readErrors, ...all }, inWindow) {
  const runs = all.runs.filter((r) => inWindow(tsMs(r.timestamp))).sort((a, b) => tsMs(b.timestamp) - tsMs(a.timestamp));
  const reviews = all.planReviews.filter((p) => inWindow(tsMs(p.timestamp)));
  const passes = runs.filter((r) => r.verdict === 'PASS');
  const prUrls = uniqueText(runs.map((r) => links.get(r).pr_url));
  const mergedUrls = uniqueText(runs.map((r) => links.get(r)).filter((l) => l.pr_state === 'MERGED').map((l) => l.pr_url));
  const row = {
    id,
    name,
    runs: runs.length,
    passed: passes.length,
    round1_passed: count(passes, (r) => r.rounds === 1),
    round2_healed: count(passes, (r) => r.rounds === 2),
    needs_human: count(runs, (r) => NEEDS_HUMAN_VERDICTS.has(r.verdict)),
    hard_stops: count(runs, isHardStop),
    plan_reviews: reviews.length,
    plan_traps_caught: sum(reviews, (p) => (p.verdict === 'REVISE' && Array.isArray(p.blockers) ? p.blockers.length : 0)),
    prs_linked: prUrls.length,
    merged_prs: mergedUrls.length,
    total_duration_ms: sum(runs, (r) => (Number.isFinite(r.duration_ms) && r.duration_ms > 0 ? r.duration_ms : 0)),
    read_errors: readErrors,
    highlights: runs.slice(0, MAX_HIGHLIGHTS).map((r) => ({
      what: r.learning?.what ?? null,
      why: r.learning?.why ?? null,
      verdict: r.verdict ?? null,
      rounds: r.rounds ?? null,
      pr_url: links.get(r).pr_url,
      pr_state: links.get(r).pr_state,
    })),
    technical_receipts: {
      pr_urls: prUrls,
      branches: uniqueText(runs.map((r) => r.branch)),
      commit_shas: uniqueText(runs.map((r) => r.commit_sha)),
      run_ids: uniqueText(runs.map((r) => r.run_id)),
    },
  };
  return { row, mergedUrls };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Built from counts only. Names, learning text, and issues are free text that may carry technical detail, so none is quoted.
function plainEnglishSummary(t, activeProjects, incomplete) {
  // Unreadable history may hide anything, so an incomplete wrap never claims that nothing happened.
  if (!incomplete && !t.runs && !t.plan_reviews) return ['All quiet: nothing new happened in this period.'];
  const out = incomplete ? ['Some project history could not be read cleanly, so this wrap is incomplete and cannot be cleared yet.'] : [];
  if (t.runs) {
    const healed = t.round2_healed ? `, including ${t.round2_healed} fixed after a second look` : '';
    out.push(`${plural(t.runs, 'build')} ran across ${plural(activeProjects, 'project')}, and ${t.passed} passed${healed}.`);
  }
  if (t.plan_reviews) {
    out.push(`${plural(t.plan_reviews, 'plan')} got an early review, which caught ${plural(t.plan_traps_caught, 'problem')} before building.`);
  }
  if (t.prs_linked) out.push(`${plural(t.prs_linked, 'change')} went up for approval, and ${t.merged_prs} of them ${t.merged_prs === 1 ? 'is' : 'are'} confirmed merged.`);
  const waiting = [
    t.needs_human && `${plural(t.needs_human, 'build')} ended needing a human decision`,
    t.hard_stops && `${plural(t.hard_stops, 'build')} stopped early on an error or safety check`,
  ].filter(Boolean);
  if (waiting.length) out.push(`${waiting.join(', and ')}.`);
  return out;
}

function wrapWindow(projects, sinceMs, nowMs, inWindow, sharedErrorsCount) {
  const wrapped = projects.map((p) => wrapProject(p, inWindow));
  const rows = wrapped.map((w) => w.row).sort((a, b) => b.runs - a.runs || (a.name < b.name ? -1 : Number(a.name > b.name)));
  const totals = Object.fromEntries(COUNT_KEYS.map((k) => [k, sum(rows, (r) => r[k])]));
  totals.prs_linked = uniqueText(rows.flatMap((r) => r.technical_receipts.pr_urls)).length;
  totals.merged_prs = uniqueText(wrapped.flatMap((w) => w.mergedUrls)).length;
  const readErrorsCount = sharedErrorsCount + sum(rows, (r) => r.read_errors.length);
  const incomplete = readErrorsCount > 0;
  return {
    since: new Date(sinceMs).toISOString(),
    until: new Date(nowMs).toISOString(),
    ...totals,
    incomplete,
    read_errors_count: readErrorsCount,
    plain_english_summary: plainEnglishSummary(totals, count(rows, (r) => r.runs > 0), incomplete),
    projects: rows,
  };
}

// delta = everything after the watermark (or the last 24 h when there is no usable one); fullDay = the last 24 h. A run
// belongs to the window it finished in, and its PR facts travel with it. ack_timestamp is the value to acknowledge: the newest
// settled event this wrap saw (see ACK_SETTLE_MS), or null when it saw none or some history was unreadable. readErrors holds
// failures that belong to no snapshot, such as an unreadable project list. Pure: no I/O and no input is mutated.
export function buildOsWraps(projectSnapshots = [], { watermarkIso = null, now = Date.now(), readErrors = [] } = {}) {
  const nowMs = Number(now);
  if (!Number.isFinite(nowMs)) throw new Error('now must be a finite time in milliseconds');
  const daySinceMs = nowMs - DAY_MS;
  const watermarkMs = isStrictIsoTimestamp(watermarkIso) ? Date.parse(watermarkIso) : NaN;
  const initialized = watermarkMs <= nowMs;
  const inDay = (t) => t >= daySinceMs && t <= nowMs;
  const inDelta = initialized ? (t) => t > watermarkMs && t <= nowMs : inDay;
  const deltaSinceMs = initialized ? watermarkMs : daySinceMs;
  const projects = objectsOf(projectSnapshots).map((s) => prepareSnapshot(s, nowMs));
  const sharedErrorsCount = objectsOf(readErrors).length;
  const delta = wrapWindow(projects, deltaSinceMs, nowMs, inDelta, sharedErrorsCount);
  const { incomplete, read_errors_count } = delta;
  const isoOrNull = (ms) => (ms === null ? null : new Date(ms).toISOString());
  return {
    generated_at: new Date(nowMs).toISOString(),
    latest_observed_at: isoOrNull(latestObservedEventMs(projectSnapshots, nowMs)),
    ack_timestamp: incomplete ? null : isoOrNull(latestAckableEventMs(projectSnapshots, nowMs)),
    incomplete,
    read_errors_count,
    watermark: { lastSeenAt: initialized ? new Date(watermarkMs).toISOString() : null, initialized },
    delta,
    fullDay: wrapWindow(projects, daySinceMs, nowMs, inDay, sharedErrorsCount),
  };
}
