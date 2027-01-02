// `project000 ui-check` tests. Everything except the opt-in live block is socket-free (runs inside srt): mocked CDP, injected fetch/spawn,
// in-memory sockets for the real Studio server. Live headless-Chrome E2E runs only with PROJECT000_LIVE_CHROME=1.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  assertLoopbackUrl, assertLoopbackWsUrl, isAllowedBrowserUrl, findChrome, buildChromeArgs, validatePngBuffer, writeScreenshotSafely,
  terminateProcessGroup, createCdpClient, PAGE_MEASURE_JS, PAGE_GEARS_JS, PAGE_CONTRAST_JS, pageContrastJs, PAGE_TITLE_JS, PAGE_BOARD_JS, PAGE_FOUNDER_CLEAN_JS, PAGE_INSP_JS, judgeFounderBoard, judgeBoardContrast,
  PAGE_LOGO_JS, judgeMissionOrbitLogo, PAGE_MERGE_GATING_JS, judgeMergeGating, PAGE_MERGE_MODAL_JS, judgeMergeModal, setupContainment, createStudioFixture, startCustomUiServer, verifyUi,
} from '../lib/ui-check.mjs';
import { bucketBoardRuns, canMergeBoardItem } from '../studio-ui/src/lib/models.ts';

const ROOT = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));

// ───────── A small fake page: REAL probe expressions run against it with their REAL selectors (no browser) ─────────
// An unsupported selector throws, so a probe can never pass because the fake quietly found nothing.
function simpleMatch(el, sel) {
  const parts = sel.match(/:not\((?:[^()]|\([^()]*\))*\)|:disabled|\[[^\]]+\]|[#.]?[\w-]+/g) ?? [];
  assert.equal(parts.join(''), sel, `the fake page cannot read the selector ${sel}`);
  return parts.every((p) => {
    if (p.startsWith(':not(')) return !simpleMatch(el, p.slice(5, -1));
    if (p === ':disabled') return Boolean(el.disabled);
    if (p[0] === '#') return el.id === p.slice(1);
    if (p[0] === '.') return el.cls.split(' ').includes(p.slice(1));
    if (p[0] !== '[') return el.tagName === p.toUpperCase();
    const [, key, value] = p.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
    return key in el.attrs && (value === undefined || el.attrs[key] === value);
  });
}
function chainMatch(el, steps) {
  if (!simpleMatch(el, steps.at(-1))) return false;
  if (steps.length === 1) return true;
  const child = steps.at(-2) === '>';
  const rest = steps.slice(0, child ? -2 : -1);
  for (let n = el.parentElement; n; n = child ? null : n.parentElement) if (chainMatch(n, rest)) return true;
  return false;
}
const descendants = (el) => el.children.flatMap((c) => [c, ...descendants(c)]);
// h(tag, { id, cls, attrs, text, hidden, disabled, rect: { left, right, width, height }, textRects, style, … }, ...children)
function h(tag, { cls = '', text = '', hidden = false, rect = {}, textRects, style = {}, ...props } = {}, ...children) {
  const left = rect.left ?? 0;
  const right = rect.right ?? left + (rect.width ?? 100);
  const top = rect.top ?? 0;
  const box = { left, right, top, bottom: top + (rect.height ?? 20),width: rect.width ?? right - left, height: rect.height ?? 20 };
  const el = {
    tagName: tag.toUpperCase(), id: '', cls, attrs: {}, dataset: {}, value: '', scrollWidth: 100, clientWidth: 100, complete: true, naturalWidth: 0,
    ...props, children, parentElement: null, style: { ...style, ...(hidden ? { display: 'none' } : {}) }, textRects: textRects ?? (text ? [box] : []),
    get textContent() { return text + children.map((c) => c.textContent).join(''); },
    get nextElementSibling() { const all = el.parentElement?.children ?? []; return all[all.indexOf(el) + 1] ?? null; },
    getAttribute: (k) => el.attrs[k] ?? null,
    // Like a browser: nothing under display:none has a box.
    getBoundingClientRect: () => { for (let n = el; n; n = n.parentElement) if (n.style.display === 'none') return { left: 0, right: 0, width: 0, height: 0 }; return box; },
    matches: (sel) => sel.split(',').some((s) => chainMatch(el, s.trim().split(/\s+/))),
    closest: (sel) => { for (let n = el; n; n = n.parentElement) if (n.matches(sel)) return n; return null; },
    querySelectorAll: (sel) => descendants(el).filter((n) => n.matches(sel)),
    querySelector: (sel) => el.querySelectorAll(sel)[0] ?? null,
  };
  for (const c of children) c.parentElement = el;
  // Like a browser: an element's own text is a child node of its own, painted where the element's text rects are.
  el.childNodes = [...(text ? [{ nodeType: 3, textContent: text, parentElement: el, children: [], textRects: el.textRects }] : []), ...children];
  return el;
}
function runProbe(expression, html, vw = 1440, vh = 900) {
  const rendered = (n) => !n || (n.style?.display !== 'none' && rendered(n.parentElement)); // like a browser, nothing under display:none is painted
  const createRange = () => { let node = null; return { selectNodeContents: (n) => { node = n; }, getClientRects: () => [node, ...descendants(node)].filter(rendered).flatMap((n) => n.textRects) }; };
  const document = { documentElement: html, body: html.children[0], querySelector: html.querySelector, querySelectorAll: html.querySelectorAll, createRange };
  const getComputedStyle = (el) => {
    let painted = el;
    while (painted && !painted.style.color) painted = painted.parentElement; // text color is inherited
    return { display: 'block', visibility: 'visible', opacity: '1', backgroundColor: 'rgba(0, 0, 0, 0)', ...el.style, color: painted?.style.color };
  };
  return new Function('window', 'document', 'getComputedStyle', `return (${expression});`)({ innerWidth: vw, innerHeight: vh }, document, getComputedStyle);
}
const INK = { light: { color: 'rgb(15, 23, 42)', backgroundColor: 'rgb(255, 255, 255)' }, dark: { color: 'rgb(245, 245, 247)', backgroundColor: 'rgb(28, 30, 34)' } };
const PALE = { light: { color: 'rgb(200, 205, 210)' }, dark: { color: 'rgb(70, 74, 80)' } };
const page$ = ({ dev = 'false', theme = 'light', scrollWidth = 0 }, ...kids) => h('html', { dataset: { dev }, scrollWidth, style: { ...INK[theme], colorScheme: theme } }, h('body', {}, ...kids));

// The open Control Room.
// geo: { vw, scrollWidth?, drawer: {left,right} | null, panel: {left,right} | null, gears: [{ name, left, right, … }], buttons?: { runbtn: overrides | null } }
function controlRoomPage(geo, { theme = 'light', pale = false, queueLaunch = false, drawerHidden = false } = {}) {
  const extra = queueLaunch ? [h('button', { id: 'queue-launch', text: 'Launch Queue' })] : [];
  const opts = { dev: 'true', theme, scrollWidth: geo.scrollWidth ?? geo.vw };
  if (!geo.drawer) return page$(opts, ...extra);
  const button = (id, text, disabled) => {
    const over = geo.buttons?.[id];
    if (over === null) return [];
    const { kids = [], ...rest } = over ?? {};
    return [h('button', { id, cls: 'btn', text, disabled, rect: { left: geo.drawer.left + 40, right: geo.drawer.left + 180 }, ...rest }, ...kids)];
  };
  const gears = geo.gears.map(({ name, left, right, ...rest }) => h('button', { cls: 'gear', rect: { left, right }, ...rest },
    h('strong', { text: name }), h('span', { cls: 'gdesc', text: ' · what it runs', style: pale ? PALE[theme] : {} })));
  const run = [h('h3', { text: 'Run Engine' }), ...gears, ...button('runbtn', 'Run Gear 1 · Single Run', true)];
  return page$(opts, ...extra, h('dialog', { id: 'control-room', rect: geo.drawer, hidden: drawerHidden },
    h('h2', { text: 'Control Room' }), h('p', { text: 'Everything that runs a command.' }),
    geo.panel ? h('section', { cls: 'panel launcher-panel', rect: geo.panel }, ...run) : h('section', {}, ...run),
    ...button('planbtn', 'Check plan', true), ...button('syncbtn', 'Sync', false)));
}
const runGearsProbe = (geo, opts) => runProbe(PAGE_GEARS_JS, controlRoomPage(geo, opts), geo.vw);
// A clean drawer at the right edge: 3 gears side by side inside the Run Engine panel. clip: 'panel' | 'viewport' | 'text' adds a 1px fault.
function gearGeometry(vw, clip = null) {
  const drawer = { left: vw - 600, right: vw };
  const panel = { left: drawer.left + 22, right: vw - 22 };
  const w = Math.floor((panel.right - panel.left - 2 * 12 - 2 * 8) / 3);
  const names = ['Gear 1 · Single Run', 'Gear 2 · Queue', 'Gear 3 · Linked Mission'];
  const gears = names.map((name, i) => ({ name, left: panel.left + 12 + i * (w + 8), right: panel.left + 12 + i * (w + 8) + w }));
  if (clip === 'panel') gears[2].right = panel.right + 1;
  if (clip === 'viewport') { panel.right = vw + 1; gears[2].right = vw + 1; }
  if (clip === 'text') Object.assign(gears[2], { scrollWidth: 151, clientWidth: 150 });
  return { vw, drawer, panel, gears };
}
// A probe names a gear by the first 30 characters of its text.
const gearName = (name) => `.gear "${`${name} · what it runs`.slice(0, 30)}"`;
const GEAR3 = gearName('Gear 3 · Linked Mission');

// The Inspector beside an open project. Faults name one section: { closed, missing, headingOnly, hiddenProse, wrongText, pale, clip: { id, how: 'scroll' | 'box' | 'range', by? } }
// buried: { id, how: 'hidden' | 'clipped' } = the section reads "Nothing recorded yet." and its real words sit in a child nobody can see.
// inner: { id, style } = the section's words sit in a child with this style, inside an otherwise readable paragraph or item.
// fence: { overflow, x?, y?, crushed?, height?, range?, sectionRight? } = the Scope Fence list ends at 1400px with this CSS overflow on both axes, and its
// 2nd item runs x px past its right edge or starts y px further down (still inside the Inspector). crushed = the 2nd item is a clipping box without a width.
// range = how many px the list can really scroll on both axes. sectionRight = the section around it hides everything past this edge.
function inspectorPage({ theme = 'light', closed, missing, headingOnly, hiddenProse, wrongText, pale, clip, buried, inner, fence } = {}) {
  const edge = 1440 + (clip?.by ?? 20);
  const listRight = fence ? 1400 : 1423;
  const end = { left: 1157, right: listRight + (fence?.x ?? 0), top: fence?.y ?? 0, height: 20 };
  const range = fence?.range ?? 0;
  // Like the real page: the Scope Fence items sit in one list.
  const list = (first) => h('ul', { cls: 'insp-fence', hidden: hiddenProse === 'scope-fence', rect: { left: 1157, right: listRight, height: fence?.height }, scrollWidth: 100 + range, clientHeight: 20, scrollHeight: 20 + range, style: fence ? { overflowX: fence.overflow, overflowY: fence.overflow } : {} }, first,
    h('li', { text: 'Unscheduled extras.', rect: fence?.crushed ? { left: 1157, width: 0 } : end, style: fence?.crushed ? { overflowX: 'hidden', overflowY: 'hidden' } : {},
      textRects: [{ ...end, bottom: end.top + end.height, width: end.right - end.left }] }));
  const section = (id, title, tag, text, ...kids) => {
    const how = clip?.id === id ? clip.how : null;
    const cutAt = id === 'scope-fence' ? fence?.sectionRight : undefined;
    return id === missing ? [] : [h('section', { attrs: { 'data-insp-section': id }, rect: { left: 1157, right: cutAt ?? 1423 }, style: cutAt ? { overflowX: 'hidden' } : {} },
      h('h3', { text: title, rect: { left: 1157, right: 1423 } }),
      ...(id === headingOnly ? [] : [(tag === 'li' ? list : (el) => el)(h(tag, {
        text: id === inner?.id ? '' : id === wrongText || id === buried?.id ? 'Nothing recorded yet.' : text, hidden: id === hiddenProse, style: id === pale ? PALE[theme] : {},
        rect: { left: 1157, right: how === 'box' ? edge : tag === 'li' ? listRight : 1423 }, ...(how === 'scroll' ? { scrollWidth: 102, clientWidth: 100 } : {}),
        textRects: [{ left: 1157, right: how === 'range' ? edge : 1400, top: 0, bottom: 20, width: 243, height: 20 }],
      }, ...(id === inner?.id ? [h('span', { text, style: inner.style, rect: { left: 1157, right: 1400 } })] : []), ...(id !== buried?.id ? [] : [buried.how === 'hidden' ? h('span', { text, hidden: true })
        : h('span', { text, style: { overflowX: 'hidden', overflowY: 'hidden' }, rect: { left: 1157, width: 1, height: 1 }, textRects: [{ left: 1157, right: 1400, top: 0, bottom: 20, width: 243, height: 20 }] })]), ...kids))]))];
  };
  return page$({ theme }, h('aside', { id: 'insp', hidden: closed, rect: { left: 1140, right: 1440, height: 800 } },
    h('h2', { text: 'Details', rect: { left: 1157, right: 1300 } }),
    ...section('coffee-brief', 'Coffee Brief', 'p', 'The fixture is humming. Next we ship the fixture bridge.'),
    ...section('scope-fence', 'Scope Fence', 'li', 'Ship the fixture bridge cleanly.', h('strong', { cls: 'badge', text: 'In scope now', rect: { left: 1157, right: 1240 } }))));
}
// The Founder View page. Every field defaults to a healthy Mission Board; override one to inject a defect:
// { dev, sections: [{ id, heading?, headingHidden?, hidden? }], devLeak, copyFixMissing, queueNav, guide: { shown, label },
//   plogo: { sibling, ariaHidden, shown, mark: 'img'|'mono'|null, monoText, imgLoaded }, title, titleTag,
//   outside: nodes beside the canvas (top bar, rail, dialogs) }
function boardPage(spec = {}) {
  const sections = (spec.sections ?? [{ id: 'present' }, { id: 'future' }, { id: 'past' }]).map((x) => h('section', { hidden: x.hidden, attrs: { 'data-board-section': x.id } },
    ...(x.heading === null ? [] : [h('h3', { text: x.heading ?? x.id[0].toUpperCase() + x.id.slice(1), hidden: x.headingHidden })]), ...(x.id === 'present' ? spec.cards ?? [] : [])));
  const pl = { sibling: true, ariaHidden: true, shown: true, mark: 'mono', monoText: 'FC', imgLoaded: true, ...(spec.plogo ?? {}) };
  const mark = pl.mark === 'img' ? [h('img', { cls: 'repo-logo', naturalWidth: pl.imgLoaded ? 20 : 0 })] : pl.mark === 'mono' ? [h('span', { cls: 'repo-mono', text: pl.monoText })] : [];
  const g = { shown: true, label: 'Open Mission Studio Guide', ...(spec.guide ?? {}) };
  return page$({ dev: spec.dev, theme: spec.theme, scrollWidth: spec.scrollWidth },
    h('header', {},
      h('span', { id: 'plogo', hidden: !pl.shown, attrs: pl.ariaHidden ? { 'aria-hidden': 'true' } : {} }, ...mark),
      ...(pl.sibling ? [] : [h('span')]),
      h(spec.titleTag ?? 'h1', { id: 'ptitle', text: spec.title ?? 'Fixture Cockpit' }),
      h('button', { id: 'guidebtn', hidden: !g.shown, attrs: { 'aria-label': g.label } })),
    h('button', { cls: 'tab', attrs: { 'data-tab': 'queue' }, hidden: !spec.queueNav }),
    h('main', { id: 'canvas', cls: 'canvas' }, ...sections,
      h('span', { cls: 'dev-only', text: 'feat/branch', hidden: !spec.devLeak }),
      h('button', { attrs: { 'data-action': 'copy-fix-prompt' }, text: 'Copy Fix Prompt', hidden: Boolean(spec.copyFixMissing) })),
    ...(spec.outside ?? []));
}
const runBoardProbe = (spec) => runProbe(PAGE_BOARD_JS, boardPage(spec));
const runCleanProbe = (spec) => runProbe(PAGE_FOUNDER_CLEAN_JS, boardPage(spec));

// The three Present cards of the fixture: PR #42 (Ready for Decision), PR #43 (open, not mergeable) and a failed run.
// { ready: button labels on #42, other: on #43, eye: on the failed run, noReady, noOther, noEye: drop that card }
function mergeCards({ ready = ['Merge & Sync'], other = [], eye = [], noReady, noOther, noEye } = {}) {
  const card = (badge, buttons, pr, attrs = {}) => h('article', { cls: 'card', attrs }, h('span', { cls: 'badge', text: badge }),
    ...buttons.map((text) => h('button', { cls: 'btn primary', attrs: { 'data-action': 'merge-sync' }, text })), ...(pr ? [h('a', { text: `Open PR #${pr}` })] : []));
  return [...(noReady ? [] : [card('PR #42 Ready for Decision', ready, 42)]), ...(noOther ? [] : [card('PR #43 Open', other, 43)]),
    ...(noEye ? [] : [card('Needs Your Eye', eye, null, { 'data-needs-eye': 'true' })])];
}
const runGating = (cards, spec) => runProbe(PAGE_MERGE_GATING_JS, boardPage({ cards: mergeCards(cards), ...spec }));

// The open merge dialog, centered. Faults: { checks: badge labels, disabled, extra: more nodes inside, pale: 'text' | 'button' | 'confirm',
// wide: 'dialog' | 'button' | 'label' | 'prose', tall, drop: 'confirm' | 'recheck' | 'close' | 'cancel' | 'select', title, summary }
function mergeModal({ theme = 'light', vw = 1440, checks = ['Passed', 'Neutral', 'Skipped'], disabled = false, extra = [], pale, wide, tall, drop, title = 'Merge PR #42', summary = '1 passed · 0 failed · 0 pending · 2 neutral or skipped' } = {}) {
  const left = Math.max(12, (vw - 540) / 2);
  const right = vw - left;
  const inside = { left: left + 20, width: 120 };
  const tint = (on) => (on ? PALE[theme] : {});
  const button = (key, text, props = {}) => (key === drop ? [] : [h('button', { cls: 'btn', text, rect: inside, style: tint(pale === 'button'), ...props })]);
  return h('dialog', { id: 'merge-modal', rect: { left, right: wide === 'dialog' ? vw + 2 : right, top: 100, height: tall ? 802 : 600 }, style: INK[theme] },
    h('h2', { id: 'merge-modal-title', text: title }),
    ...button('close', '', { id: 'merge-modal-close', cls: 'icon-btn', attrs: { 'aria-label': 'Close merge dialog' } }),
    h('p', { cls: 'merge-title', text: 'Add fixture bridge', style: tint(pale === 'text'), ...(wide === 'prose' ? { scrollWidth: 102 } : {}) }), h('a', { text: 'Open PR #42 on GitHub' }),
    h('dl', {}, h('dt', { text: 'GitHub CI checks' }), h('dd', {}, h('div', { cls: 'merge-checks' }, h('p', { text: summary }),
      h('ul', {}, ...checks.map((c) => h('li', {}, h('span', { text: `check ${c}` }), h('span', { cls: 'badge', text: c }))))))),
    h('label', { text: 'Merge strategy' }), ...(drop === 'select' ? [] : [h('select', { id: 'merge-method', text: 'Create a merge commit' })]),
    h('div', { cls: 'controls merge-actions' },
      ...button('confirm', 'Confirm Merge & Sync', { attrs: { 'data-action': 'confirm-merge' }, disabled, style: tint(pale === 'button' || pale === 'confirm'),
        ...(wide === 'button' ? { rect: { left: right - 100, right: right + 2 } } : {}), ...(wide === 'label' ? { scrollWidth: 102 } : {}) }),
      ...button('recheck', 'Re-check GitHub', { attrs: { 'data-action': 'recheck-pr' } }), ...button('cancel', 'Cancel')),
    ...extra);
}

// The Mission Orbit marks: one in the top bar and one in the rail (Mother Hub), or the rail's alone (an open project).
// Faults: { topOnly/railOnly via `slots`, prefix: { rail: 'top' } = shared ids, legacy, missingDef: slot, color, hidden: slot, size, shapes }
function logoPage({ theme = 'light', slots = ['top', 'rail'], prefix = {}, legacy, missingDef, color, hidden, size = 24, shapes = 7 } = {}) {
  const parts = ['core', 'blue', 'blue-f', 'coral', 'coral-f', 'silver', 'silver-f'];
  const mark = (slot) => {
    const id = (part) => `${prefix[slot] ?? slot}-${part}`;
    const stop = h('stop', { cls: 'flagship-s1', style: { stopColor: color ?? { light: 'rgb(148, 163, 184)', dark: 'rgb(248, 250, 252)' }[theme] } });
    return h('svg', { cls: 'flagship', rect: { width: size, height: size }, hidden: hidden === slot },
      h('defs', {}, ...parts.filter((p) => !(missingDef === slot && p === 'coral')).map((p) => h(p === 'core' ? 'radialGradient' : 'linearGradient', { attrs: { id: id(p) } }, ...(p === 'silver' ? [stop] : [])))),
      ...parts.slice(0, shapes).map((p) => h(p === 'core' ? 'circle' : 'path', { attrs: { fill: `url(#${id(p)})` } })));
  };
  const on = (slot) => (slots.includes(slot) ? [mark(slot)] : []);
  return page$({ theme }, h('span', { id: 'plogo' }, ...on('top')), h('div', { cls: 'brand' }, ...on('rail')), ...(legacy ? [h('span', { cls: legacy })] : []));
}
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const NODE = process.execPath;

const tmpDirs = [];
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
function tmp() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-uic-')));
  tmpDirs.push(d);
  return d;
}
const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH';
  }
};

// ───────── PNG builders ─────────
const crcOf = (b) => zlib.crc32(b);
function chunk(type, data = Buffer.alloc(0), { badCrc = false } = {}) {
  const t = Buffer.from(type, 'latin1');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((crcOf(Buffer.concat([t, data])) ^ (badCrc ? 1 : 0)) >>> 0);
  return Buffer.concat([len, t, data, crc]);
}
function ihdr(w, h, depth = 8, colorType = 2) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(w, 0);
  b.writeUInt32BE(h, 4);
  b[8] = depth;
  b[9] = colorType;
  return chunk('IHDR', b);
}
const CH = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function idatFor(w, h, depth = 8, colorType = 2, filterByte = 0) {
  const stride = Math.ceil((w * CH[colorType] * depth) / 8);
  const raw = Buffer.alloc((1 + stride) * h);
  for (let r = 0; r < h; r++) raw[r * (1 + stride)] = filterByte;
  return raw;
}
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const assemble = (chunks) => Buffer.concat([SIG, ...chunks]);
function goodPng(w = 4, h = 4, { depth = 8, colorType = 2 } = {}) {
  return assemble([ihdr(w, h, depth, colorType), chunk('IDAT', zlib.deflateSync(idatFor(w, h, depth, colorType))), chunk('IEND')]);
}
// Small grayscale-1bit PNG: cheap stand-in for 2x retina screenshots.
const bigPngCache = new Map();
const shotPng = (w, h) => {
  const k = `${w}x${h}`;
  if (!bigPngCache.has(k)) bigPngCache.set(k, goodPng(w, h, { depth: 1, colorType: 0 }));
  return bigPngCache.get(k);
};

// ───────── 1. Loopback & redirect containment ─────────
test('assertLoopbackUrl / assertLoopbackWsUrl / isAllowedBrowserUrl: loopback only', () => {
  for (const u of ['http://127.0.0.1:3000/', 'http://localhost:8080/x', 'http://[::1]:5173/']) assert.ok(assertLoopbackUrl(u));
  assert.equal(assertLoopbackUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000/');
  for (const bad of ['https://127.0.0.1/', 'http://example.com/', 'http://user:pw@127.0.0.1/', 'file:///etc/passwd', 'javascript:alert(1)', 'http://127.0.0.1/\nx', '', null, 42, 'not a url', 'http://127.0.0.1.evil.com/']) {
    assert.throws(() => assertLoopbackUrl(bad), undefined, String(bad));
  }
  assert.ok(assertLoopbackWsUrl('ws://127.0.0.1:9222/devtools/browser/abc'));
  assert.ok(assertLoopbackWsUrl('ws://[::1]:9222/x'));
  for (const bad of ['wss://127.0.0.1/', 'ws://evil.com/x', 'http://127.0.0.1/', 'ws://u:p@127.0.0.1/', 'ws://127.0.0.1/\n']) assert.throws(() => assertLoopbackWsUrl(bad), undefined, bad);
  for (const ok of ['about:blank', 'data:text/html,hi', 'blob:http://127.0.0.1:3000/uuid', 'http://localhost:1/a', 'http://[::1]:1/', 'ws://127.0.0.1:1/s']) assert.equal(isAllowedBrowserUrl(ok), true, ok);
  for (const bad of ['https://example.com/', 'http://example.com/', 'file:///x', 'javascript:1', 'ws://example.com/', 'wss://127.0.0.1/', 'blob:https://evil.com/u', 'http://127.0.0.1@evil.com/', 'chrome://version', '', undefined]) {
    assert.equal(isAllowedBrowserUrl(bad), false, String(bad));
  }
});

const refused = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });
const fakeRes = (status, headers = {}) => ({ status, headers: new Headers(headers), body: null });

test('startCustomUiServer: refuses pre-existing listener BEFORE spawning anything', async () => {
  let spawned = 0;
  await assert.rejects(
    startCustomUiServer('echo hi', 'http://127.0.0.1:4999/', { fetchImpl: async () => fakeRes(200), spawnImpl: () => { spawned++; } }),
    /already listening before launch/,
  );
  assert.equal(spawned, 0);
  await assert.rejects(
    startCustomUiServer('echo hi', 'http://127.0.0.1:4999/', { fetchImpl: async () => { throw new Error('weird'); }, spawnImpl: () => { spawned++; } }),
    /cannot confirm/,
  );
  assert.equal(spawned, 0);
  await assert.rejects(startCustomUiServer('echo hi', 'https://evil.com/', { fetchImpl: async () => { throw refused(); } }), /loopback|http/);
});

test('startCustomUiServer: mixed ECONNREFUSED + other aggregate errors never authorize a spawn', async () => {
  let spawned = 0;
  const agg = (...codes) => Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new AggregateError(codes.map((code) => Object.assign(new Error(code), { code }))), { code: 'ECONNREFUSED' }),
  });
  await assert.rejects(startCustomUiServer('echo hi', 'http://localhost:4996/', { fetchImpl: async () => { throw agg('ECONNREFUSED', 'ETIMEDOUT'); }, spawnImpl: () => { spawned++; } }), /cannot confirm/);
  assert.equal(spawned, 0);
  let n = 0;
  const srv = await startCustomUiServer('sleep 60', 'http://localhost:4996/', { fetchImpl: async () => { if (n++ === 0) throw agg('ECONNREFUSED', 'ECONNREFUSED'); return fakeRes(200); } });
  assert.deepEqual(await srv.close(), { ok: true });
});

test('startCustomUiServer: non-loopback 3xx readiness redirect fails AND reaps the process group', async () => {
  let child;
  let calls = 0;
  await assert.rejects(
    startCustomUiServer('sleep 60', 'http://127.0.0.1:4998/', {
      fetchImpl: async () => { if (calls++ === 0) throw refused(); return fakeRes(302, { location: 'https://evil.com/' }); },
      spawnImpl: (...a) => (child = spawn(...a)),
    }),
    /non-loopback/,
  );
  assert.ok(child.pid);
  assert.ok(gone(-child.pid) || (() => { try { process.kill(-child.pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } })(), 'process group reaped');
});

test('startCustomUiServer: ready server tracked; mid-run exit reported; close confirms group exit', async () => {
  let n = 0;
  let exited = null;
  const srv = await startCustomUiServer('sleep 60', 'http://localhost:4997/', {
    fetchImpl: async () => { if (n++ === 0) throw refused(); return fakeRes(200); },
    onUnexpectedExit: (i) => { exited = i; },
  });
  assert.equal(srv.isAlive(), true);
  process.kill(-srv.child.pid, 'SIGKILL');
  await new Promise((r) => srv.child.once('exit', r));
  assert.equal(srv.isAlive(), false);
  assert.ok(exited, 'unexpected exit callback fired');
  assert.deepEqual(await srv.close(), { ok: true });
  // exits before ready → rejected
  let m = 0;
  await assert.rejects(
    startCustomUiServer('exit 3', 'http://127.0.0.1:4996/', { fetchImpl: async () => { if (m++ === 0) throw refused(); throw refused(); }, readyTimeoutMs: 3000 }),
    /exited before/,
  );
});

// ───────── 2. Chrome args ─────────
test('buildChromeArgs: exact containment argv; findChrome honors PROJECT000_CHROME_BIN', () => {
  const dir = '/tmp/udd';
  const a = buildChromeArgs(dir);
  assert.deepEqual(a, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-gpu', '--hide-scrollbars', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE ::1', 'about:blank',
  ]);
  const d = tmp();
  const fake = path.join(d, 'chrome');
  fs.writeFileSync(fake, '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(findChrome({ PROJECT000_CHROME_BIN: fake, PATH: '' }), fake);
  const noexec = path.join(d, 'noexec');
  fs.writeFileSync(noexec, 'x', { mode: 0o644 });
  assert.equal(findChrome({ PROJECT000_CHROME_BIN: noexec, PATH: '' }), null);
  // an explicit override is authoritative: an invalid one never falls through to a host Chrome
  assert.equal(findChrome({ PROJECT000_CHROME_BIN: '/nonexistent/chrome', CHROME_BIN: fake, PATH: d }), null);
  assert.equal(findChrome({ CHROME_BIN: '/nonexistent/chrome', PATH: d }), null);
  assert.equal(findChrome({ CHROME_BIN: fake, PATH: '' }), fake);
});

// ───────── 3. PNG validator ─────────
test('validatePngBuffer: accepts a real PNG and checks exact dimensions', () => {
  const png = goodPng(8, 6);
  assert.deepEqual(validatePngBuffer(png), { width: 8, height: 6, bytes: png.length });
  assert.equal(validatePngBuffer(png, { expectedWidth: 8, expectedHeight: 6 }).width, 8);
  assert.throws(() => validatePngBuffer(png, { expectedWidth: 16, expectedHeight: 12 }), /width 8 != expected 16/);
  assert.equal(validatePngBuffer(goodPng(5, 3, { depth: 1, colorType: 0 })).height, 3);
  assert.equal(validatePngBuffer(goodPng(5, 3, { depth: 16, colorType: 6 })).width, 5);
});

test('validatePngBuffer: rejects structural and decodability corruption', () => {
  const bad = (buf, re, opts) => assert.throws(() => validatePngBuffer(buf, opts), re);
  bad('nope', /not a Buffer/);
  bad(Buffer.from('plain text file here'), /signature/);
  bad(assemble([ihdr(4, 4)]), /missing IDAT|truncated|IEND/); // truncated: valid IHDR only
  bad(assemble([ihdr(4, 4), chunk('IDAT', zlib.deflateSync(idatFor(4, 4)), { badCrc: true }), chunk('IEND')]), /bad CRC32/);
  bad(assemble([ihdr(4, 4), chunk('IDAT', zlib.deflateSync(idatFor(4, 3))), chunk('IEND')]), /inflated length/); // wrong IDAT length
  bad(assemble([ihdr(4, 4), chunk('IDAT', Buffer.from('not zlib at all')), chunk('IEND')]), /does not inflate/);
  bad(assemble([ihdr(4, 4), chunk('IDAT', zlib.deflateSync(idatFor(4, 4, 8, 2, 9))), chunk('IEND')]), /filter byte/);
  bad(assemble([ihdr(4, 4, 8, 3), chunk('IDAT', zlib.deflateSync(idatFor(4, 4, 8, 3))), chunk('IEND')]), /requires PLTE/);
  bad(assemble([ihdr(4, 4, 7, 2), chunk('IDAT', zlib.deflateSync(idatFor(4, 4))), chunk('IEND')]), /colorType\/bitDepth/);
  bad(goodPng(4, 4), /height 4 != expected 8/, { expectedWidth: 4, expectedHeight: 8 });
  bad(assemble([ihdr(4, 4), chunk('tEXt', Buffer.from('Comment\0Made with AI')), chunk('IDAT', zlib.deflateSync(idatFor(4, 4))), chunk('IEND')]), /AI-generator/);
  bad(assemble([ihdr(4, 4), chunk('iTXt', Buffer.from('Software\0\0\0\0\0Midjourney v6')), chunk('IDAT', zlib.deflateSync(idatFor(4, 4))), chunk('IEND')]), /AI-generator/);
  const withText = (c) => assemble([ihdr(4, 4), c, chunk('IDAT', zlib.deflateSync(idatFor(4, 4))), chunk('IEND')]);
  const zt = (kw, text) => withText(chunk('zTXt', Buffer.concat([Buffer.from(`${kw}\0\0`), zlib.deflateSync(Buffer.from(text))])));
  const it = (kw, text, compressed) => withText(chunk('iTXt', Buffer.concat([Buffer.from(`${kw}\0`), Buffer.from([compressed ? 1 : 0, 0]), Buffer.from('\0\0'), compressed ? zlib.deflateSync(Buffer.from(text)) : Buffer.from(text)])));
  bad(zt('Comment', 'Made with AI'), /AI-generator/);
  bad(zt('Midjourney', 'harmless'), /AI-generator/); // keyword alone is enough
  bad(it('Comment', 'Made with AI', true), /AI-generator/); // compressed iTXt
  bad(it('Midjourney', 'x', false), /AI-generator/);
  bad(withText(chunk('zTXt', Buffer.from('Comment\0\0not-zlib'))), /undecodable/);
  bad(withText(chunk('iTXt', Buffer.concat([Buffer.from('Comment\0'), Buffer.from([1, 0]), Buffer.from('\0\0garbage')]))), /undecodable/);
  assert.ok(validatePngBuffer(zt('Comment', 'a perfectly fine screenshot')).width);
  assert.ok(validatePngBuffer(it('Comment', 'fine', true)).width);
  bad(Buffer.concat([goodPng(4, 4), Buffer.from([0])]), /after IEND/);
  bad(assemble([ihdr(4, 4), chunk('IDAT', zlib.deflateSync(idatFor(4, 4)))]), /missing IEND/);
});

test('validatePngBuffer: duplicate IHDR, unknown critical chunk, non-consecutive IDAT are rejected', () => {
  const z = zlib.deflateSync(idatFor(4, 4));
  const half = Math.floor(z.length / 2);
  assert.throws(() => validatePngBuffer(assemble([ihdr(4, 4), ihdr(4, 4), chunk('IDAT', z), chunk('IEND')])), /duplicate IHDR/);
  assert.throws(() => validatePngBuffer(assemble([ihdr(4, 4), chunk('ABCD', Buffer.from('x')), chunk('IDAT', z), chunk('IEND')])), /unknown critical chunk ABCD/);
  assert.throws(() => validatePngBuffer(assemble([ihdr(4, 4), chunk('IDAT', z.subarray(0, half)), chunk('tIME', Buffer.alloc(7)), chunk('IDAT', z.subarray(half)), chunk('IEND')])), /non-consecutive IDAT/);
  // split-but-consecutive IDAT and unknown ANCILLARY chunks are fine
  assert.ok(validatePngBuffer(assemble([ihdr(4, 4), chunk('abCD', Buffer.from('x')), chunk('IDAT', z.subarray(0, half)), chunk('IDAT', z.subarray(half)), chunk('IEND')])));
  assert.throws(() => validatePngBuffer(assemble([chunk('IDAT', z), chunk('IEND')])), /IHDR must be the first/);
});

// ───────── 3b. Fail-closed screenshot writer ─────────
function gitEnv(base) {
  const cfg = path.join(base, 'gitconfig');
  fs.writeFileSync(cfg, '[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n');
  return { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
}
function git(cwd, env, args) {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

test('writeScreenshotSafely: refuses unsafe destinations, never overwrites tracked PNGs, writes atomically to ignored dirs', () => {
  const base = tmp();
  const env = gitEnv(base);
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'tracked'), { recursive: true });
  git(repo, env, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, '.gitignore'), '.handoff/\n');
  const original = goodPng(3, 3);
  fs.writeFileSync(path.join(repo, 'tracked', 'shot.png'), original);
  git(repo, env, ['add', '-A']);
  git(repo, env, ['commit', '-q', '-m', 'init']);
  const png = goodPng(4, 4);
  const w = (dir, name = 'shot.png', opts = {}) => writeScreenshotSafely(dir, name, png, opts);

  assert.throws(() => w(path.join(repo, '.handoff'), '../escape.png'), /invalid screenshot filename/);
  assert.throws(() => w(path.join(repo, '.handoff'), 'x.txt'), /invalid screenshot filename/);
  assert.throws(() => writeScreenshotSafely(path.join(repo, '.handoff'), 'a.png', Buffer.from('junk')), /not a Buffer|signature/);
  assert.equal(fs.existsSync(path.join(repo, '.handoff')), false, 'PNG validation happens before any filesystem operation');

  // symlink ancestor bouncing back into the tracked dir
  fs.symlinkSync(path.join(repo, 'tracked'), path.join(base, 'bounce'));
  assert.throws(() => w(path.join(base, 'bounce')), /symlink/);
  assert.throws(() => w(path.join(base, 'bounce', 'sub')), /symlink/);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'tracked', 'shot.png')), original);

  assert.throws(() => w(path.join(repo, 'tracked')), /Git-tracked/);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'tracked', 'shot.png')), original);
  assert.throws(() => w(path.join(repo, 'pub')), /not gitignored/);
  assert.throws(() => w(path.join(repo, '.handoff'), 'shot.png', { gitRunner: () => ({ error: new Error('boom') }) }), /cannot verify/);
  assert.throws(() => w(path.join(repo, '.handoff'), 'shot.png', { gitRunner: () => ({ status: 128, stdout: '', stderr: 'fatal: weird failure' }) }), /cannot verify/);
  assert.throws(() => w(path.join(repo, '.handoff'), 'shot.png', { gitRunner: (args) => (args[0] === 'ls-files' ? { status: 2, stdout: '', stderr: 'boom' } : spawnSync('git', args, { cwd: repo, encoding: 'utf8' })) }), /cannot verify/);
  assert.equal(fs.existsSync(path.join(repo, '.handoff', 'shot.png')), false);

  const out = path.join(repo, '.handoff', 'ui-check');
  const dest = w(out, 'shot.png', { expectedWidth: 4, expectedHeight: 4 });
  assert.equal(dest, path.join(out, 'shot.png'));
  assert.deepEqual(fs.readFileSync(dest), png);
  assert.deepEqual(fs.readdirSync(out), ['shot.png'], 'no temp leftovers');
  assert.equal(fs.statSync(dest).mode & 0o777, 0o600);
  // destination that is a symlink is refused
  fs.rmSync(dest);
  fs.symlinkSync(path.join(repo, 'tracked', 'shot.png'), dest);
  assert.throws(() => w(out), /non-regular/);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'tracked', 'shot.png')), original);
});

test('writeScreenshotSafely: outside Git succeeds; broken .git ancestor and hostile GIT_DIR env fail closed', () => {
  const base = tmp();
  const out = path.join(base, 'plain', 'shots');
  assert.ok(writeScreenshotSafely(out, 'a.png', goodPng(2, 2)));
  const broken = path.join(base, 'broken');
  fs.mkdirSync(path.join(broken, '.git'), { recursive: true }); // empty .git: not a valid repository
  assert.throws(() => writeScreenshotSafely(path.join(broken, 'out'), 'a.png', goodPng(2, 2)), /cannot verify Git state/);
  assert.equal(fs.existsSync(path.join(broken, 'out', 'a.png')), false);
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(base, 'nowhere');
  try {
    assert.ok(writeScreenshotSafely(path.join(base, 'plain', 'shots2'), 'b.png', goodPng(2, 2)), 'inherited GIT_DIR cannot lie about repo membership');
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  }
});

// ───────── 4. Studio fixture (socket-free) ─────────
function memSocketPair() {
  const mk = () =>
    new Duplex({
      read() {},
      write(chunk, _e, cb) { peer(this).push(chunk); cb(); },
      final(cb) { peer(this).push(null); cb(); },
    });
  const a = mk();
  const b = mk();
  const peer = (s) => (s === a ? b : a);
  for (const s of [a, b]) {
    Object.assign(s, { remoteAddress: '127.0.0.1', remotePort: 0, encrypted: false });
    for (const fn of ['setTimeout', 'setNoDelay', 'setKeepAlive', 'ref', 'unref']) s[fn] = () => s;
  }
  return [a, b];
}
function memGet(server, p) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: 4310, method: 'GET', path: p, createConnection: () => { const [c, s] = memSocketPair(); server.emit('connection', s); return c; } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('createStudioFixture: real candidate Studio over in-memory sockets; stubs intercept git/gh; zero host credentials', async () => {
  const env = { ...process.env, GITHUB_TOKEN: 'sentinel-token', GH_TOKEN: 'sentinel-gh', P000_SENTINEL_SECRET: 'sentinel', ANTHROPIC_API_KEY: 'sentinel-key', PROJECT000_STUDIO_NO_GH: '1' };
  const fx = await createStudioFixture(ROOT, env, { bind: false });
  cleanups.push(() => fx.close());
  assert.equal(fx.url, null);
  assert.equal(fx.candidateStudio, true);
  assert.equal(fx.fixtureName, 'Fixture Cockpit');
  assert.ok(fx.studioSource.startsWith(ROOT + path.sep) && fx.studioSource.endsWith(path.join('lib', 'studio.mjs')));
  assert.ok(fx.fixtureEnv.PATH.startsWith(fx.stubBinDir + path.delimiter), 'stub bin dir is FIRST on PATH');
  for (const k of ['GIT', 'GH', 'CLAUDE', 'CODEX', 'SRT']) assert.ok(fx.fixtureEnv[`PROJECT000_${k}_BIN`].startsWith(fx.stubBinDir));
  for (const k of ['GITHUB_TOKEN', 'GH_TOKEN', 'P000_SENTINEL_SECRET', 'ANTHROPIC_API_KEY']) assert.equal(fx.fixtureEnv[k], undefined, `${k} scrubbed`);
  assert.equal(fx.fixtureEnv.PROJECT000_STUDIO_NO_GH, undefined, 'the caller cannot switch the offline gh stub off');
  for (const b of ['git', 'gh', 'claude', 'codex', 'srt']) assert.ok(fs.statSync(path.join(fx.stubBinDir, b)).mode & 0o100, `${b} stub is executable`);

  const list = await memGet(fx.server, '/api/projects');
  assert.equal(list.status, 200);
  const proj = (list.json.projects ?? list.json)[0];
  assert.equal(proj.name, 'Fixture Cockpit');
  const state = await memGet(fx.server, `/api/projects/${proj.id}/state`);
  assert.equal(state.status, 200);
  assert.equal(state.json.project.name, 'Fixture Cockpit');
  assert.equal(state.json.project.branch, 'main', 'branch came from the stub git (literal `git` on PATH intercepted)');
  assert.equal(state.json.project.headSha, 'abc1234');
  assert.equal(state.json.runs.length, 5);
  // Representative in-window Kaizen data: recorded model names, 2 repeated failure patterns, and Pre-Build Plan Reviews.
  const kz = state.json.kaizen;
  assert.ok(kz.pairings.some((p) => p.model === 'claude-opus-5-5 → gpt-6.3-astra'), 'recorded model pairing');
  assert.equal(kz.repeated_patterns.length, 2, 'two repeated failure patterns');
  assert.equal(kz.planner.total_reviews, 2, 'in-window plan reviews');
  assert.equal(state.json.queue.pending.length, 1);
  // The Inspector's two STATUS.md sections, which PAGE_INSP_JS looks for on screen.
  assert.equal(state.json.coffeeBrief, 'The fixture is humming. Next we ship the fixture bridge.');
  assert.deepEqual(state.json.scopeFence, [{ label: 'In scope now', text: 'Ship the fixture bridge cleanly.' }, { label: 'Not now', text: 'Unscheduled extras.' }]);
  assert.ok(Array.isArray(state.json.doctor.checks));
  // The Mother Hub gate needs a complete wrap: an incomplete one shows a warning, which ui-check rejects.
  const wraps = await memGet(fx.server, '/api/wraps');
  assert.equal(wraps.status, 200);
  assert.equal(wraps.json.incomplete, false);
  assert.equal(wraps.json.read_errors_count, 0);
  const count = spawnSync(path.join(fx.stubBinDir, 'git'), ['rev-list', '--count', 'HEAD'], { env: fx.fixtureEnv, encoding: 'utf8' });
  assert.deepEqual([count.status, count.stdout], [0, '4\n'], 'a count, never a commit id');

  // Two open PRs, fully offline. awaitGh waits at most 4s, so a busy machine may need to ask again.
  const PASS_SHA = '2'.repeat(40);
  const boardPrs = async (query, settledWhen) => {
    for (let i = 0; i < 10; i++) {
      const { json } = await memGet(fx.server, `/api/projects/${proj.id}/state?${query}`);
      const of = (number) => json.activeRuns.find((r) => r.board.pr?.number === number)?.board;
      // `cards` is what the real Board model makes of that state: the badges and buttons the live gating check looks for.
      const cards = bucketBoardRuns({ ...json, job: null }).present.map((item) => [item.label, item.kind === 'needs-attention', item.prNumber, canMergeBoardItem(item)]);
      if (json.github.status === 'ok' && of(42) && settledWhen(of(42))) return [of(42), of(43), cards];
      query = 'awaitGh=1';
    }
    return assert.fail('GitHub never settled');
  };
  const [pr42, pr43, cards] = await boardPrs('awaitGh=1', () => true);
  const presentCards = (mergeable) => [['Needs Your Eye', true, null, false], ['PR #42 Ready for Decision', false, 42, mergeable], ['PR #43 Open', false, 43, false]];
  assert.deepEqual(cards, presentCards(true));
  assert.deepEqual([pr42.status, pr42.mergeReadiness.eligible, pr42.mergeReadiness.checks.status], ['ready', true, 'passing']);
  assert.deepEqual([pr43.status, pr43.mergeReadiness.eligible], ['pr_open', false]);
  const live = await memGet(fx.server, `/api/projects/${proj.id}/pr/42`);
  assert.deepEqual([live.status, live.json.originSlug, live.json.mergeReadiness.eligible, live.json.pr.headRefOid, live.json.gitClean, live.json.baseBranch], [200, 'fixture/cockpit', true, PASS_SHA, true, 'main']);
  assert.deepEqual(live.json.mergeReadiness.checks.items.map((c) => c.state), ['SUCCESS', 'NEUTRAL', 'SKIPPED']);
  // #42's CI goes back to "still running": the card stays Ready for Decision, but it may not be merged.
  fx.setPr42Pending(true);
  try {
    const [pending, , pendingCards] = await boardPrs('refresh=1&awaitGh=1', (b) => b.mergeReadiness.eligible === false);
    assert.deepEqual(pendingCards, presentCards(false));
    // `ci_pending` is the last gate, so this also proves that nothing but the running CI blocks the merge.
    assert.deepEqual([pending.status, pending.mergeReadiness.eligible, pending.mergeReadiness.reasonCode, pending.mergeReadiness.checks.status], ['ready', false, 'ci_pending', 'pending']);
    const livePending = await memGet(fx.server, `/api/projects/${proj.id}/pr/42`);
    assert.deepEqual([livePending.status, livePending.json.mergeReadiness.eligible, livePending.json.mergeReadiness.reasonCode, livePending.json.pr.headRefOid], [200, false, 'ci_pending', PASS_SHA]);
  } finally {
    fx.setPr42Pending(false);
  }
  assert.equal((await memGet(fx.server, `/api/projects/${proj.id}/pr/42`)).json.mergeReadiness.eligible, true, 'and green again');

  const log = fs.readFileSync(fx.stubLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(log.some((e) => e.bin === 'git'), 'literal git calls hit the stub');
  assert.ok(log.some((e) => e.bin === 'gh'), 'gh probe hit the stub');
  assert.deepEqual(log.filter((e) => e.sawSecrets.length), [], 'no credential-shaped env ever reached a stub');
  assert.deepEqual(log.filter((e) => e.bin === 'gh' && e.args[0] === 'pr' && e.args[1] === 'merge'), [], 'nothing was merged');
  // If Studio ever did try to merge, the stub refuses.
  const merge = spawnSync(path.join(fx.stubBinDir, 'gh'), ['pr', 'merge', '42'], { env: fx.fixtureEnv, encoding: 'utf8' });
  assert.deepEqual([merge.status, merge.stderr], [1, 'stub refused unexpected pr merge\n']);
});

test('createStudioFixture: candidate identity fails closed; non-checkout falls back to installed Studio', async () => {
  const base = tmp();
  const missing = path.join(base, 'missing');
  fs.mkdirSync(missing);
  fs.writeFileSync(path.join(missing, 'package.json'), JSON.stringify({ name: 'project-000' }));
  await assert.rejects(createStudioFixture(missing, process.env, { bind: false }), /no regular lib\/studio\.mjs/);

  const linked = path.join(base, 'linked');
  fs.mkdirSync(path.join(linked, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(linked, 'package.json'), JSON.stringify({ name: 'project-000' }));
  fs.symlinkSync(path.join(ROOT, 'lib', 'studio.mjs'), path.join(linked, 'lib', 'studio.mjs'));
  await assert.rejects(createStudioFixture(linked, process.env, { bind: false }), /no regular lib\/studio\.mjs/);

  const plain = path.join(base, 'plain');
  fs.mkdirSync(plain);
  const fx = await createStudioFixture(plain, process.env, { bind: false });
  cleanups.push(() => fx.close());
  assert.equal(fx.candidateStudio, false);
  assert.equal(fx.studioSource, path.join(ROOT, 'lib', 'studio.mjs'));
  await fx.close();
});

// ───────── 5. Process-group teardown ─────────
test('terminateProcessGroup: reaps the shell AND its descendant worker (confirmed ESRCH)', { skip: process.platform === 'win32' }, async () => {
  const child = spawn('sh', ['-c', 'sleep 120 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const workerPid = await new Promise((resolve) => child.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  assert.ok(workerPid > 0 && !gone(workerPid));
  const r = await terminateProcessGroup(child);
  assert.deepEqual(r, { ok: true });
  assert.ok(gone(child.pid), 'shell is dead');
  assert.ok(gone(workerPid), 'descendant worker is dead');
});

test('terminateProcessGroup: escalates to SIGKILL when SIGTERM is ignored', { skip: process.platform === 'win32' }, async () => {
  const child = spawn('sh', ['-c', "trap '' TERM; sleep 120 & echo $!; wait"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const workerPid = await new Promise((resolve) => child.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  const r = await terminateProcessGroup(child, { graceMs: 150 });
  assert.equal(r.ok, true);
  assert.ok(gone(workerPid));
});

// ───────── 6. Mocked browser-wide CDP engine ─────────
function makeMock(opts = {}) {
  const calls = [];
  const handlers = new Map();
  // dev: data-dev on <html> — a fresh Chrome profile opens in Founder View ('false').
  // view: Studio always lands on Mother Hub ('hub', no active tab); clicking the project in the rail opens it ('project').
  const page = { view: 'hub', theme: 'light', rail: 'open', insp: 'open', tab: null, menuOpen: false, dev: 'false', cyclesOpen: false, controlRoomOpen: false, modalOpen: false, ciPending: false };
  // The fixture server: `pending` is what gh would answer now, `cached` what Studio last heard. Only refresh=1 asks gh again,
  // and the page shows the cached answer from when the project was opened.
  const server = { pending: false, cached: false, flips: [], requests: [], redirectModes: [] };
  const stubLog = path.join(tmp(), 'invocations.log');
  let vp = { width: 1440, height: 900 };
  const closed = { cdp: false, chrome: false, target: false };
  const launched = { chrome: 0 };
  const emit = (m, p, sid) => { for (const fn of handlers.get(m) ?? []) fn(p, sid); };
  const tick = () => new Promise((r) => setImmediate(r));
  const narrow = () => vp.width <= 760;
  const canvasWidth = () => {
    if (opts.canvasWidth !== undefined) return opts.canvasWidth;
    if (opts.collapseOnInspClose && page.insp === 'closed') return 0;
    if (opts.collapseOnDarkRailClose && page.theme === 'dark' && page.rail === 'closed') return 0;
    if (narrow()) return vp.width;
    // <= 1100px (the real CSS breakpoint): the inspector drops below the canvas, so only the rail takes width.
    return vp.width - (page.rail === 'open' ? 240 : 0) - (vp.width > 1100 && page.insp === 'open' ? 300 : 0);
  };
  const TABS = { board: { h2: 'Mission Board', cards: 2 }, engine: { h2: 'Live Engine', engineCircuits: opts.noEngineCircuit ? 0 : 1, xrayToggle: opts.noXray ? 0 : 1 }, workbooks: { h2: 'Project Whitepaper', wbs: 1 }, health: { h2: 'Health', metrics: 3, kaizenReport: 3, upkeepSection: opts.noUpkeep ? 0 : 2, ghostsPanel: opts.noGhosts ? 0 : 1, doctorSection: opts.noDoctor ? 0 : 1, ...(opts.kaizenEmpty ? { metrics: 0, kaizenReport: 0 } : {}), ...(opts.kaizenPlaceholders ? { kaizenReport: 0 } : {}) }, setup: { h2: 'Setup & Updates', rows: 3 }, guide: { h2: 'Mission Studio Guide', guideCards: opts.guideCards ?? 6 } };
  // Cycles & Weeks is a folded drawer on the Board; opts.stuckCyclesOpen = it opens but never folds away again.
  const drawerOpen = () => page.tab === 'board' && page.cyclesOpen;
  const goTab = (tab) => { page.tab = tab; if (tab !== 'board') page.cyclesOpen = false; };
  const stateVal = () => ({
    href: 'http://127.0.0.1:9/', readyState: 'complete', theme: page.theme, rail: page.rail, insp: page.insp, dev: page.dev, activeTab: page.tab, menuOpen: page.menuOpen,
    title: opts.loadingStuck ? 'Loading…' : page.view === 'hub' ? 'Mission Hub' : 'Fixture Cockpit', projects: opts.loadingStuck ? 0 : 1, loading: Boolean(opts.loadingStuck),
    cards: 0, cyclesOpen: drawerOpen() ? 1 : 0, weeks: drawerOpen() ? 1 : 0, rows: 0, wbs: 0, metrics: 0, kaizenReport: 0, guideCards: 0, engineCircuits: 0, xrayToggle: 0,
    upkeepSection: 0, ghostsPanel: 0, doctorSection: 0,
    hubCards: 0, addBtn: 0, wraps: 0, wrapsReady: 0, wrapsWarn: 0,
    ...(page.view === 'hub'
      ? { h2: 'Mission Hub', hubCards: opts.hubCards ?? 1, addBtn: opts.addBtn ?? 1, wraps: opts.wraps ?? 1, wrapsReady: opts.wrapsReady ?? 1, wrapsWarn: opts.wrapsWarn ?? 0 }
      : TABS[page.tab]),
  });
  // The Inspector and the Control Room are fake pages that the REAL probes (layout and contrast) run against.
  // opts.insp = inspectorPage faults; opts.room = controlRoomPage options; opts.roomButtons = per-button overrides;
  // opts.gearClip = a 1px gear fault at 842px only, in opts.gearClipTheme or in both themes.
  const inspPage = () => inspectorPage({ theme: page.theme, closed: page.insp === 'closed', ...opts.insp });
  const roomPage = () => {
    const geo = gearGeometry(vp.width, opts.gearClip && vp.width === 842 && (!opts.gearClipTheme || opts.gearClipTheme === page.theme) ? opts.gearClip : null);
    if (opts.twoGears) geo.gears = geo.gears.slice(0, 2);
    return controlRoomPage({ ...geo, buttons: opts.roomButtons, ...(page.controlRoomOpen ? {} : { drawer: null }) }, { theme: page.theme, ...opts.room });
  };
  const controlRoomBtn = () => page.view === 'project' && page.dev === 'true' && page.tab !== 'guide' && !opts.noControlRoomBtn;
  // Contrast probe result for the open Cycles drawer: opts.badContrast = { theme, width? } injects one unreadable <select>.
  const contrastVal = (e) => {
    if (e.includes('p000:contrast:[data-insp-section')) return runProbe(e, inspPage(), vp.width);
    if (e.includes('p000:contrast:#control-room')) return runProbe(e, roomPage(), vp.width);
    if (e.includes('p000:contrast:#merge-modal')) return runProbe(e, founderPage(), vp.width);
    if (page.view === 'hub') {
      return { checked: 5, bad: opts.badHubContrast ? ['button "Open" 2.1:1'] : [], kinds: { badge: 2, button: opts.noHubButtons ? 0 : 3, input: 0, disabled: 0, select: 0, textarea: 0, text: 0 }, scheme: page.theme };
    }
    // The unreadable <select> lives in the Cycles drawer; opts.badBoardContrast injects an unreadable Founder board badge.
    if (drawerOpen()) {
      const hit = opts.badContrast && page.theme === opts.badContrast.theme && (opts.badContrast.width === undefined || opts.badContrast.width === vp.width);
      return { checked: 6, kinds: { select: 1, textarea: 2, badge: opts.noCyclesBadges ? 0 : 2, disabled: opts.noDisabled ? 0 : 1, input: 1 }, bad: hit ? ['select "Cycle 1" 1.21:1'] : [], scheme: page.theme };
    }
    if (opts.badBoardContrast && page.tab === 'board' && page.theme === opts.badBoardContrast.theme && opts.badBoardContrast.width === vp.width) {
      return { checked: 4, kinds: { select: 0, textarea: 0, badge: 3, disabled: 0, input: 0, text: 1 }, bad: ['badge "✓ Resolved" 2.10:1'], scheme: page.theme };
    }
    return { checked: 5, kinds: { select: 0, textarea: 0, badge: 2, disabled: 0, input: 0, text: 3 }, bad: [], scheme: page.theme };
  };
  // #ptitle probe: opts.titleHiddenAt = width at which the active project name disappears.
  const titleVal = () => ({ exists: true, visible: opts.titleHiddenAt !== vp.width, width: opts.titleHiddenAt === vp.width ? 0 : 120, text: 'Fixture Cockpit' });
  // Founder View board probe: opts.boardMissing = a section to drop; opts.devLeak = a visible Developer-only control;
  // opts.copyFixMissing = no visible Copy Fix Prompt.
  // opts.setupLeak = the label of a command button without an id that shows on Setup only; opts.stuckControlRoom = the
  // drawer outlives Developer View. The REAL board and read-only probes run against the same simulated page.
  // opts.cards = mergeCards faults, opts.pendingLeak = Merge & Sync survives pending CI; opts.modal = mergeModal faults, only at
  // opts.modalWidth when that is set; opts.stuckModal = a width at which the merge dialog cannot be closed.
  const modalFaults = () => (opts.modalWidth === undefined || opts.modalWidth === vp.width ? opts.modal : {});
  const founderPage = () => {
    const founderBoard = page.tab === 'board' && page.dev === 'false';
    return boardPage({
      theme: page.theme, cards: page.tab === 'board' ? mergeCards({ ...(page.ciPending && !opts.pendingLeak ? { ready: [] } : {}), ...opts.cards }) : [],
      outside: [...(opts.setupLeak && page.tab === 'setup' ? [h('button', { cls: 'btn', text: opts.setupLeak })] : []), ...(page.controlRoomOpen ? [h('dialog', { id: 'control-room', text: 'Control Room' })] : []),
        ...(page.modalOpen ? [mergeModal({ theme: page.theme, vw: vp.width, ...modalFaults() })] : [])],
      dev: page.dev, sections: founderBoard ? ['present', 'future', 'past'].filter((x) => x !== opts.boardMissing).map((id) => ({ id })) : [],
      devLeak: founderBoard && opts.devLeak, copyFixMissing: founderBoard && opts.copyFixMissing, guide: { shown: !opts.noGuideBtn }, plogo: opts.noPlogo ? { sibling: false } : {},
    });
  };
  // overflowOn / collapseOn: defects that only exist on one tab at one viewport (e.g. { tab: 'health', narrow: true }).
  const onlyOn = (spec) => Boolean(spec) && page.tab === spec.tab && narrow() === Boolean(spec.narrow) && (spec.rail === undefined || page.rail === spec.rail);
  const measureVal = () => {
    const width = onlyOn(opts.collapseOn) ? 0 : canvasWidth();
    return {
      selector: opts.mode === 'custom' ? 'main' : '.canvas', width, height: 900, visible: width > 0,
      scrollWidth: opts.overflow || onlyOn(opts.overflowOn) ? vp.width + 40 : vp.width, innerWidth: vp.width,
      clipped: opts.clipped || onlyOn(opts.clippedOn) ? ['#go "Run"'] : [],
      // Kaizen rows are only on Health and the North Star only in the open Cycles drawer; opts inject a collision / empty rows / squeezed textarea.
      collisions: page.tab === 'health' && opts.collisionAt === vp.width ? ['.krow "4 plans checked before building": .grow text overflows its box into .kstats'] : [],
      krows: page.tab === 'health' && !opts.emptyKrows ? { model: 1, plan: 1, pattern: 2 } : { model: 0, plan: 0, pattern: 0 },
      northStar: drawerOpen() ? { width: opts.nsSqueezedAt === vp.width ? 300 : width - 36, available: width - 36 } : null,
    };
  };
  const click = (sel) => {
    if (sel === '#toggle-rail' && !opts.deadRail) page.rail = page.rail === 'open' ? 'closed' : 'open';
    else if (sel === '#toggle-insp') page.insp = page.insp === 'open' ? 'closed' : 'open';
    else if (sel === '#themebtn' && !opts.deadTheme) page.theme = page.theme === 'light' ? 'dark' : 'light';
    else if (sel === '#plist .pitem') {
      // Like Studio, clicking the project that is already open loads nothing.
      if (!opts.deadOpenProject && page.view === 'hub') Object.assign(page, { view: 'project', tab: 'board', cyclesOpen: false, ciPending: server.cached });
    } else if (sel === '#hubbtn') Object.assign(page, { view: 'hub', tab: null, cyclesOpen: false });
    else if (sel === 'button[data-action="merge-sync"]') {
      if (founderPage().querySelector(sel) === null) return false;
      page.modalOpen = true;
    } else if (sel === '#merge-modal-close') { if (opts.stuckModal !== vp.width) page.modalOpen = false; }
    else if (sel === '#menu' && !opts.deadMenu) page.menuOpen = !page.menuOpen;
    else if (sel === '#cycles-toggle') {
      if (page.tab !== 'board') return false; // the toggle exists only on the Board
      if (!opts.deadCyclesToggle && !(opts.stuckCyclesOpen && page.cyclesOpen)) page.cyclesOpen = !page.cyclesOpen;
    } else if (sel === '#control-room-btn') {
      if (!controlRoomBtn()) return false; // the button exists only in Developer View
      if (!opts.deadControlRoom) page.controlRoomOpen = true;
    } else if (sel === '#devbtn' && !opts.deadDev) {
      page.dev = page.dev === 'true' ? 'false' : 'true';
      if (page.dev === 'false' && !opts.stuckControlRoom) page.controlRoomOpen = false; // it closes with Developer View
    } else if (sel === '#guidebtn') { if (!opts.noGuideBtn) goTab('guide'); }
    else if (sel.startsWith('.tab[')) {
      const tabName = sel.match(/data-tab="(\w+)"/)[1];
      if (!(tabName in TABS)) return false;
      if (!(opts.deadTabs ?? []).includes(tabName)) goTab(tabName);
    }
    return !(opts.missing ?? []).includes(sel);
  };
  const cdp = {
    calls, handlers,
    on(m, fn) { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(fn); },
    close() { closed.cdp = true; },
    async send(method, params = {}, sid) {
      calls.push({ method, params, sid });
      if ((opts.rejectMethods ?? []).includes(method)) throw new Error(`${method}: injected failure`);
      if (opts.rejectCall && opts.rejectCall(method, params, sid)) throw new Error(`${method}: injected failure`);
      switch (method) {
        case 'Target.createTarget': return { targetId: 'T1' };
        case 'Target.attachToTarget': return { sessionId: 'S1' };
        case 'Emulation.setDeviceMetricsOverride': vp = { width: params.width, height: params.height }; return {};
        case 'Page.navigate': {
          if (opts.onNavigate) await opts.onNavigate({ emit, tick, cdp });
          return opts.navError ? { frameId: 'F1', errorText: opts.navError } : { frameId: 'F1' };
        }
        case 'Runtime.evaluate': {
          const e = params.expression;
          opts.beforeEval?.(e, { page, vp, opts }); // lets a test change the page between two measurements
          if (e.includes('p000:state')) return { result: { value: stateVal() } };
          if (e.includes('p000:measure')) return { result: { value: measureVal() } };
          if (e.includes('p000:logo')) return { result: { value: runProbe(e, logoPage({ theme: page.theme, slots: page.view === 'hub' ? ['top', 'rail'] : ['rail'], ...opts.logo }), vp.width) } };
          if (e.includes('p000:merge-gating') || e.includes('p000:merge-modal')) return { result: { value: runProbe(e, founderPage(), vp.width, vp.height) } };
          if (e.includes(`p000:shown:${encodeURIComponent('#merge-modal')}*/`)) return { result: { value: page.modalOpen } };
          if (e.includes('p000:shown:')) return { result: { value: e.includes(encodeURIComponent('#control-room-btn')) && controlRoomBtn() } };
          if (e.includes('p000:gears')) return { result: { value: runProbe(e, roomPage(), vp.width) } };
          if (e.includes('p000:insp')) return { result: { value: runProbe(e, inspPage(), vp.width) } };
          if (e.includes('p000:contrast')) return { result: { value: contrastVal(e) } };
          if (e.includes('p000:title')) return { result: { value: titleVal() } };
          if (e.includes('p000:board') || e.includes('p000:founder-clean')) return { result: { value: runProbe(e, founderPage(), vp.width) } };
          const m = e.match(/p000:click:([^*]*)\*\//);
          if (m) return { result: { value: click(decodeURIComponent(m[1])) } };
          return { result: { value: null } };
        }
        case 'Page.captureScreenshot': return { data: shotPng(vp.width * 2, vp.height * 2).toString('base64') };
        default: return {};
      }
    },
  };
  const fakeGit = () => ({ status: 128, stdout: '', stderr: 'fatal: not a git repository' });
  const deps = {
    findChrome: () => (opts.noChrome ? null : '/fake/chrome'),
    launchChrome: async () => {
      launched.chrome++;
      return { wsUrl: 'ws://127.0.0.1:9/devtools/browser/x', terminate: async () => { closed.chrome = true; return opts.chromeStuck ? { ok: false, error: 'stuck' } : { ok: true }; } };
    },
    connectCdp: async () => cdp,
    startTarget: async ({ onUnexpectedExit }) => {
      mockTargetExit = onUnexpectedExit;
      if (opts.startDelayMs) await new Promise((r) => setTimeout(r, opts.startDelayMs));
      if (!opts.noStubLog) fs.writeFileSync(stubLog, [['pr', 'list'], ['pr', 'view', '42'], ...(opts.ghCalls ?? [])].map((args) => `${JSON.stringify({ bin: 'gh', args, sawSecrets: [] })}\n`).join(''));
      return {
        stubLog, setPr42Pending: (flag) => { server.pending = flag; server.flips.push(flag); },
        url: 'http://127.0.0.1:9/', studioSource: '/x/lib/studio.mjs', candidateStudio: true, serverOwned: true,
        isAlive: () => (opts.serverAlive ? opts.serverAlive() : true),
        close: async () => { closed.target = true; return { ok: true }; },
      };
    },
    fetchImpl: async (raw, init) => {
      const url = new URL(raw);
      server.requests.push(`${url.pathname}${url.search}`);
      server.redirectModes.push(init?.redirect);
      if (opts.apiDown) throw new Error('fetch failed');
      if (opts.apiRedirect === url.pathname) return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } });
      if (url.pathname === '/api/projects') return Response.json({ projects: [{ id: 'fx' }] });
      if (url.searchParams.get('refresh') === '1') server.cached = server.pending;
      return Response.json({ activeRuns: [{ board: { pr: { number: 42 }, mergeReadiness: { eligible: !server.cached, reasonCode: server.cached ? opts.pendingReason ?? 'ci_pending' : 'ready' } } }] });
    },
    sleep: async () => {},
    gitRunner: fakeGit,
  };
  let mockTargetExit;
  return { cdp, calls, deps, closed, launched, emit, page, server, exit: (i) => mockTargetExit(i) };
}
async function runMock(opts = {}, vopts = {}) {
  const m = makeMock(opts);
  const dir = tmp();
  const result = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'out'), waitScale: 0.001, ...(opts.mode === 'custom' ? { uiUrl: 'http://127.0.0.1:9/' } : {}), ...vopts }, m.deps);
  return { m, result, dir };
}
const failed = (r, re) => r.failures.some((f) => re.test(f));
const ALL_TABS = ['board', 'engine', 'workbooks', 'health', 'setup', 'guide'];
// Every tab must have PASSED its content check and all 3 geometry checks at desktop AND narrow, in light AND dark.
function assertAllTabsVerified(r) {
  const ok = (name) => r.checks.some((c) => c.name === name && c.ok);
  // The measured element is reported as `.canvas` by the mock and `#canvas` by a real browser (the id wins).
  const okWidth = (p) => r.checks.some((c) => c.ok && (c.name === `${p}: .canvas visible with width >= 320` || c.name === `${p}: #canvas visible with width >= 320`));
  for (const vp of ['desktop', 'narrow']) {
    for (const theme of ['light', 'dark']) {
      for (const tab of ALL_TABS) {
        const p = `${vp}/${theme}: tab ${tab}`;
        assert.ok(ok(`${p} becomes active`), `${p} becomes active`);
        assert.ok(ok(`${p} shows loaded content`), `${p} shows loaded content`);
        assert.ok(okWidth(p), `${p} canvas width`);
        assert.ok(ok(`${p}: no horizontal overflow`), `${p} no overflow`);
        assert.ok(ok(`${p}: no clipped buttons`), `${p} no clipped buttons`);
      }
    }
  }
}
// The read-only Founder View on Setup (4×), the desktop Inspector (Day and Dark) and the 842px Control Room (Day and Dark)
// must each have PASSED. Shared by the mock run and the live run.
const ROOM_FIT = 'Control Room gears & action buttons fit inside the drawer and viewport';
const INSP_FIT = 'inspector shows an unclipped Coffee Brief and Scope Fence';
function assertInspectorAndControlRoomVerified(r) {
  const ok = (name) => assert.ok(r.checks.some((c) => c.name === name && c.ok), name);
  for (const theme of ['light', 'dark']) {
    for (const vp of ['desktop', 'narrow']) ok(`${vp}/${theme}: Founder View is read-only on Setup & Updates`);
    for (const name of [INSP_FIT, 'inspector Coffee Brief text contrast >= 4.5:1', 'inspector Scope Fence text contrast >= 4.5:1']) ok(`desktop/${theme}: ${name}`);
    for (const name of ['Developer View on for the Control Room', '#control-room-btn is visible in Developer View', 'Developer Control Room: no horizontal overflow',
      'Developer Control Room: no clipped buttons', 'Developer Control Room: no text/badge collisions', ROOM_FIT, 'Control Room text & buttons contrast >= 4.5:1',
      'Founder View restored after the Control Room', 'Founder View is read-only after the Control Room']) ok(`intermediate/${theme}: ${name}`);
  }
}

// The Mission Orbit logo, the Merge & Sync gating and the merge dialog must each have PASSED. Shared by the mock run and the live run.
const HUB_LOGO = 'Mission Orbit logo renders cleanly in the top bar and rail';
const GATING = 'Merge & Sync is offered on the verified green PR card only';
const MODAL = 'MergeModal shows the live pre-check and an enabled confirm step';
const MODAL_CONTRAST = 'MergeModal text, badges & buttons contrast >= 4.5:1';
const MODAL_CLOSES = 'MergeModal closes without merging';
const PENDING_CI = 'studio fixture: pending-CI Ready card hides Merge & Sync';
const NO_MERGES = 'studio fixture: zero gh pr merge calls';
function assertMergeGuardsVerified(r) {
  const ok = (name) => assert.ok(r.checks.some((c) => c.name === name && c.ok), name);
  for (const theme of ['light', 'dark']) {
    ok(`hub/${theme}: ${HUB_LOGO}`);
    ok(`desktop/${theme}: Mission Orbit logo renders cleanly in the rail`);
    for (const vp of ['desktop', 'narrow', 'intermediate', 'split']) ok(`${vp}/${theme}: ${GATING}`);
    for (const vp of ['desktop', 'split']) for (const name of [MODAL, MODAL_CONTRAST, 'Founder View is read-only with MergeModal open', MODAL_CLOSES]) ok(`${vp}/${theme}: ${name}`);
  }
  for (const name of ['studio fixture: Board shows the GitHub answer', PENDING_CI, NO_MERGES]) ok(name);
}

test('verifyUi (mock CDP): clean Studio pass — containment armed, controls flip, 4 valid 2x PNGs, full cleanup', async () => {
  const { m, result } = await runMock();
  assert.deepEqual(result.failures, []);
  assert.equal(result.ok, true);
  assert.equal(result.completed, true);
  assert.equal(result.mode, 'studio');
  assert.equal(result.candidate_studio, true);
  assert.equal(result.cleanup_ok, true);
  assert.deepEqual(m.closed, { cdp: true, chrome: true, target: true });
  assert.equal(result.screenshots.length, 4);
  for (const s of result.screenshots) {
    const info = validatePngBuffer(fs.readFileSync(s.path), { label: s.name });
    assert.ok((info.width === 2880 || info.width === 1360) && info.height === 1800, s.name);
  }
  assert.deepEqual(result.screenshots.map((s) => s.name).sort(), ['studio-desktop-dark.png', 'studio-desktop-light.png', 'studio-narrow-dark.png', 'studio-narrow-light.png']);
  const names = result.checks.map((c) => c.name).join('\n');
  // Every view is verified (loaded content + geometry) at BOTH viewports in BOTH themes.
  assertAllTabsVerified(result);
  // Live Engine at the 600px split width in BOTH Day and Dark: loaded circuit + X-Ray toggle, zero overflow / clipping.
  for (const theme of ['light', 'dark']) {
    for (const name of ['tab engine shows loaded content', 'tab engine: no horizontal overflow', 'tab engine: no clipped buttons']) {
      assert.ok(result.checks.some((c) => c.name === `split/${theme}: ${name}` && c.ok), `split/${theme}: ${name}`);
    }
  }
  assert.match(names, /desktop\/light: tab health with left rail closed: \.canvas visible with width >= 320/);
  assert.match(names, /desktop\/dark: tab health with left rail closed: no clipped buttons/);
  assert.match(names, /narrow\/light: #menu opens rail for tab health/);
  assert.match(names, /narrow\/dark: #menu closes rail after tab board/);
  assert.match(names, /left rail open → closed/);
  assert.match(names, /inspector closed → open/);
  assert.match(names, /#menu opens rail/);
  assert.match(names, /theme light → dark/);
  // containment wiring
  const sc = m.calls.filter((c) => c.sid === 'S1');
  const methods = sc.map((c) => c.method);
  for (const x of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Fetch.enable', 'Target.setAutoAttach']) assert.ok(methods.includes(x), x);
  const fe = sc.find((c) => c.method === 'Fetch.enable');
  assert.deepEqual(fe.params.patterns, [{ urlPattern: '*', requestStage: 'Request' }, { urlPattern: '*', requestStage: 'Response' }]);
  assert.deepEqual(sc.find((c) => c.method === 'Target.setAutoAttach').params, { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const metrics = m.calls.filter((c) => c.method === 'Emulation.setDeviceMetricsOverride').map((c) => c.params);
  assert.ok(metrics.some((p) => p.width === 1440 && p.height === 900 && p.deviceScaleFactor === 2 && p.mobile === false));
  assert.ok(metrics.some((p) => p.width === 680 && p.height === 900 && p.deviceScaleFactor === 2));
  // Intermediate 842px width (between the 1100px and 760px breakpoints): board geometry + every Control Room gear fits.
  assert.ok(metrics.some((p) => p.width === 842 && p.height === 800 && p.deviceScaleFactor === 2));
  // 842px Board, Control Room (all 3 gears) AND Cycles, in BOTH Day and Dark.
  for (const theme of ['light', 'dark']) {
    for (const name of ['tab board: no horizontal overflow', 'tab board: no clipped buttons', ROOM_FIT,
      'Cycles drawer opens', 'Board Cycles drawer: no horizontal overflow', 'Board Cycles drawer: no clipped buttons', 'Cycles drawer closes',
      'Board Cycles controls, badges & disabled buttons contrast >= 4.5:1', 'active project title #ptitle stays visible']) {
      assert.ok(result.checks.some((c) => c.name === `intermediate/${theme}: ${name}` && c.ok), `intermediate/${theme}: ${name}`);
    }
  }
  // Real computed-style contrast on Cycles & Weeks at desktop in both themes; the active project name at every width.
  const order = result.checks.map((c) => c.name);
  for (const p of ['desktop/light', 'desktop/dark', 'narrow/light', 'narrow/dark']) {
    for (const name of ['Cycles drawer opens', 'Board Cycles drawer: no horizontal overflow', 'Board Cycles drawer: no clipped buttons',
      'Board Cycles controls, badges & disabled buttons contrast >= 4.5:1', 'Cycles drawer closes']) {
      assert.ok(result.checks.some((c) => c.name === `${p}: ${name}` && c.ok), `${p}: ${name}`);
    }
    assert.ok(order.indexOf(`${p}: Founder View Mission Board text & badges contrast >= 4.5:1`) < order.indexOf(`${p}: Cycles drawer opens`), `${p}: the calm, folded Board is judged first`);
  }
  for (const p of ['desktop/light', 'desktop/dark', 'narrow/light', 'narrow/dark']) assert.ok(result.checks.some((c) => c.name === `${p}: active project title #ptitle stays visible` && c.ok), p);
  // The Guide tab is visited and verified (all 6 sections) everywhere.
  assert.ok(result.checks.some((c) => c.name === 'narrow/dark: tab guide shows loaded content' && c.ok));
  assert.equal(result.screenshots.length, 4, 'the intermediate check adds measurements, not screenshots');
  // 600×900 split-screen: Health (populated rows, zero collisions) and the Cycles drawer (North Star fills its panel) — measured only.
  assert.ok(metrics.some((p) => p.width === 600 && p.height === 900 && p.deviceScaleFactor === 2));
  for (const name of ['tab health shows loaded content', 'tab health: no horizontal overflow', 'tab health: no text/badge collisions',
    'tab health shows populated model, plan-review & repeated-mistake rows', 'tab health populated rows have no text/badge collisions',
    'Cycles drawer opens', 'Board Cycles drawer: no horizontal overflow', 'Cycles drawer closes', 'Board Cycles North Star textarea fills the panel width', 'active project title #ptitle stays visible']) {
    assert.ok(result.checks.some((c) => c.name === `split/light: ${name}` && c.ok), `split/light: ${name}`);
  }
  assert.ok(!result.screenshots.some((s) => /split/.test(s.name)), 'no split-screen screenshot');
  // v2.7 Founder View Mission Board: Present · Future · Past, no Developer-only controls, #guidebtn + #plogo + exact
  // #ptitle, readable text — at 1440px, 680px, 842px and 600px, in BOTH Day and Dark.
  for (const vp of ['desktop', 'narrow', 'intermediate', 'split']) {
    for (const theme of ['light', 'dark']) {
      for (const name of ['Founder View Mission Board shows Present · Future · Past', 'Founder View hides Developer-only controls', 'Founder View shows Copy Fix Prompt on needs-attention cards',
        'top bar shows #guidebtn and #plogo beside an exact #ptitle', 'Founder View Mission Board text & badges contrast >= 4.5:1']) {
        assert.ok(result.checks.some((c) => c.name === `${vp}/${theme}: ${name}` && c.ok), `${vp}/${theme}: ${name}`);
      }
    }
  }
  for (const theme of ['light', 'dark']) {
    for (const name of ['tab board: no horizontal overflow', 'tab board: no clipped buttons']) assert.ok(result.checks.some((c) => c.name === `split/${theme}: ${name}` && c.ok), `split/${theme}: ${name}`);
  }
  // The Control Room is the only reason to enter Developer View, and Founder View is proven read-only before going on.
  assertInspectorAndControlRoomVerified(result);
  assert.equal(result.checks.filter((c) => /: Developer View on /.test(c.name)).length, 2, '842px × Day and Dark');
  assert.ok(!/queue/i.test(names), 'the retired Queue tab is never visited');
  for (const theme of ['light', 'dark']) {
    const at = (name) => order.indexOf(`intermediate/${theme}: ${name}`);
    const flow = ['Founder View Mission Board shows Present · Future · Past', 'Developer View on for the Control Room', ROOM_FIT, 'Founder View restored after the Control Room',
      'Founder View is read-only after the Control Room', 'Cycles drawer opens'].map(at);
    assert.deepEqual(flow, [...flow].sort((a, b) => a - b), `${theme}: Founder board → Control Room → Founder View → Cycles`);
  }
  // The Guide is always reached through #guidebtn.
  const clicks = m.calls.filter((c) => c.method === 'Runtime.evaluate' && /p000:click:/.test(c.params.expression)).map((c) => decodeURIComponent(c.params.expression.match(/p000:click:([^*]*)\*\//)[1]));
  assert.ok(clicks.includes('#guidebtn'), 'the Guide is opened from the top-bar ? button');
  assert.ok(!clicks.includes('.tab[data-tab="guide"]'), 'never through a left-rail Guide tab');
  // Merging: every guarantee is checked, Step 1 is opened 4 times (1440px and 600px × Day and Dark), Step 2 is never clicked.
  assertMergeGuardsVerified(result);
  assert.equal(clicks.filter((c) => c === 'button[data-action="merge-sync"]').length, 4);
  assert.equal(clicks.filter((c) => c === '#merge-modal-close').length, 4);
  assert.ok(!m.calls.some((c) => /p000:click:/.test(c.params.expression ?? '') && /confirm-merge/.test(decodeURIComponent(c.params.expression))), 'the confirm button is never clicked');
  assert.equal(m.page.modalOpen, false);
  assert.deepEqual(m.server.requests, ['/api/projects', '/api/projects/fx/state?refresh=1&awaitGh=1']);
  assert.deepEqual(m.server.redirectModes, ['manual', 'manual'], 'redirects are never followed outside the browser interception');
  assert.deepEqual(m.server.flips, [true, false], 'the fixture goes back to green CI');
  assert.equal(m.page.dev, 'false', 'the run ends in Founder View');
  assert.equal(m.page.cyclesOpen, false, 'the run ends with the Cycles drawer folded away');
});

test('verifyUi (mock CDP): Mother Hub is verified in Day and Dark on cold load, then the fixture project is opened from it', async () => {
  const m = makeMock();
  // Records each settle sleep beside the page evaluations, to prove colors are never sampled mid-transition.
  m.deps.sleep = async (ms) => { if (ms === 200) m.calls.push({ method: 'settle', params: {} }); };
  const dir = tmp();
  const result = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'out'), waitScale: 0.001 }, m.deps);
  assert.deepEqual(result.failures, []);
  const names = result.checks.map((c) => c.name);
  const hub = (theme) => ['.canvas visible with width >= 320', 'no horizontal overflow', 'no clipped buttons', 'no text/badge collisions',
    'Mother Hub badges & controls contrast >= 4.5:1', HUB_LOGO].map((n) => `hub/${theme}: ${n}`);
  const expected = ['studio loaded Mother Hub', ...hub('light'), 'hub: theme light → dark', ...hub('dark'), 'hub: theme dark → light', 'studio loaded fixture data',
    'studio fixture: Board shows the GitHub answer'];
  const from = names.indexOf('studio loaded Mother Hub');
  assert.deepEqual(names.slice(from, from + expected.length), expected);
  assert.ok(result.checks.slice(from, from + expected.length).every((c) => c.ok));
  assert.equal(names[from + expected.length], 'desktop/light: .canvas visible with width >= 320', 'the project checks start in Day');
  const steps = m.calls.map((c) => (c.method === 'settle' ? 'settle' : c.params.expression?.match(/p000:(contrast|click:[^*]*)/)?.[1])).filter(Boolean).map(decodeURIComponent);
  assert.deepEqual(steps.slice(0, 7), ['contrast', 'click:#themebtn', 'settle', 'contrast', 'click:#themebtn', 'settle', 'click:#plist .pitem']);
});

test('verifyUi (mock CDP): Mother Hub defects each fail cleanly — unresolved or incomplete wraps, a duplicate Add Project, no project cards, unreadable or missing buttons, a project that never opens', async () => {
  for (const [opts, detail] of [
    [{ wrapsReady: 0 }, 'wrapsReady=0'], [{ wrapsWarn: 1 }, 'wrapsWarn=1'], [{ wraps: 0 }, 'wraps=0'],
    [{ addBtn: 2 }, 'addBtn=2'], [{ addBtn: 0 }, 'addBtn=0'], [{ hubCards: 0 }, 'hubCards=0'],
  ]) {
    const { m, result } = await runMock(opts);
    assert.equal(result.ok, false, detail);
    assert.equal(result.failures.length, 1, JSON.stringify(result.failures));
    assert.ok(result.failures[0].startsWith('studio loaded Mother Hub: #ptitle="Mission Hub"') && result.failures[0].includes(` ${detail} `), result.failures[0]);
    assert.equal(m.page.view, 'hub', 'no project is opened from a broken Hub');
    assert.equal(result.cleanup_ok, true);
  }
  const both = (detail) => ['light', 'dark'].map((t) => `hub/${t}: Mother Hub badges & controls contrast >= 4.5:1: ${detail}`);
  assert.deepEqual((await runMock({ noHubButtons: true })).result.failures, both('no visible button measured'));
  assert.deepEqual((await runMock({ badHubContrast: true })).result.failures, both('button "Open" 2.1:1'));
  const dead = await runMock({ deadOpenProject: true });
  assert.equal(dead.result.ok, false);
  assert.deepEqual(dead.result.failures, ['studio loaded fixture data: #ptitle="Mission Hub" h2="Mission Hub" #plist .pitem=1 loading=false']);
  assert.equal(dead.result.screenshots.length, 0, 'no project check runs on the Hub');
});

test('verifyUi (mock CDP): a Mother Hub failure reports the newest polled state, not the first paint', async () => {
  const m = makeMock();
  const send = m.cdp.send.bind(m.cdp);
  let polls = 0;
  m.cdp.send = async (method, params, sid) => {
    const r = await send(method, params, sid);
    // The first two reads are the readyState wait and the first-paint snapshot.
    if (params?.expression?.includes('p000:state')) Object.assign(r.result.value, ++polls <= 2 ? { title: 'Loading…', wrapsReady: 0 } : { wrapsWarn: 1 });
    return r;
  };
  const dir = tmp();
  const result = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'out'), waitScale: 0.001 }, m.deps);
  assert.deepEqual(result.failures, ['studio loaded Mother Hub: #ptitle="Mission Hub" h2="Mission Hub" #plist .pitem=1 hubCards=1 addBtn=1 wraps=1 wrapsReady=1 wrapsWarn=1 loading=false']);
});

test('verifyUi (mock CDP): v2.7 Founder View board defects each fail with a clear diagnostic — a missing section, a leaked Developer control, a missing ? button, unreadable board text, a dead Developer View toggle', async () => {
  const missing = await runMock({ boardMissing: 'future' });
  assert.equal(missing.result.ok, false);
  const boardFails = missing.result.failures.filter((f) => /Founder View Mission Board shows Present · Future · Past/.test(f));
  assert.equal(boardFails.length, 8, '1440px, 680px, 842px and 600px × Day and Dark');
  assert.ok(boardFails.every((f) => f.endsWith('visible sections [present "Present", past "Past"]')), boardFails.join('\n'));
  assert.equal(missing.result.failures.length, 8);

  const leak = await runMock({ devLeak: true });
  const [onBoard, afterRoom] = [/: Founder View hides Developer-only controls: 1 Developer-only control\(s\) visible$/, /^intermediate\/(light|dark): Founder View is read-only after the Control Room: visible: span "feat\/branch"$/];
  assert.equal(leak.result.failures.filter((f) => onBoard.test(f)).length, 8);
  assert.equal(leak.result.failures.filter((f) => afterRoom.test(f)).length, 2, 'the read-only sweep after the Control Room sees it too');
  const sees = (name) => leak.result.failures.filter((f) => f.includes(`${name}: visible: span "feat/branch"`)).length;
  assert.deepEqual([GATING, MODAL, 'Founder View is read-only with MergeModal open', PENDING_CI].map(sees), [8, 4, 4, 1], 'so do the gating and merge dialog checks');
  assert.equal(leak.result.failures.length, 27);

  const noCopy = await runMock({ copyFixMissing: true });
  assert.equal(noCopy.result.failures.length, 8);
  assert.ok(noCopy.result.failures.every((f) => f.endsWith(': Founder View shows Copy Fix Prompt on needs-attention cards: 0 Copy Fix Prompt button(s) visible')), noCopy.result.failures.join('\n'));

  const noBtn = await runMock({ noGuideBtn: true });
  assert.ok(failed(noBtn.result, /^desktop\/light: top bar shows #guidebtn and #plogo beside an exact #ptitle: #guidebtn missing or hidden$/));
  assert.ok(failed(noBtn.result, /^narrow\/dark: tab guide becomes active: expected "guide" after clicking #guidebtn$/), 'the Founder View Guide path really depends on #guidebtn');
  const noLogo = await runMock({ noPlogo: true });
  assert.ok(failed(noLogo.result, /^split\/dark: top bar shows #guidebtn and #plogo beside an exact #ptitle: #plogo is not #ptitle's aria-hidden previous sibling$/));

  const pale = await runMock({ badBoardContrast: { theme: 'dark', width: 600 } });
  assert.deepEqual(pale.result.failures, ['split/dark: Founder View Mission Board text & badges contrast >= 4.5:1: badge "✓ Resolved" 2.10:1']);

  const deadDev = await runMock({ deadDev: true });
  assert.equal(deadDev.result.ok, false);
  // No Developer View → no Control Room → every check of it fails, never a silent pass.
  assert.deepEqual(deadDev.result.failures, ['light', 'dark'].flatMap((t) => [
    'Developer View on for the Control Room: expected "true" after clicking #devbtn', '#control-room-btn is visible in Developer View: missing or hidden',
    `${ROOM_FIT}: the Control Room is not open`, 'Control Room text & buttons contrast >= 4.5:1: nothing measured (0 element(s), 0 text), no visible button measured',
  ].map((f) => `intermediate/${t}: ${f}`)));
  assert.ok(!deadDev.result.checks.some((c) => c.name.includes('Developer Control Room')), 'the page behind a drawer that never opened is not measured as the drawer');
});

test('verifyUi (mock CDP): a legacy logo tile or a shared gradient id fails on Mother Hub and in the rail', async () => {
  const legacy = await runMock({ logo: { legacy: 'flagship-tile' } });
  assert.deepEqual(legacy.result.failures, [`hub/light: ${HUB_LOGO}`, `hub/dark: ${HUB_LOGO}`, ...['light', 'dark'].map((t) => `desktop/${t}: Mission Orbit logo renders cleanly in the rail`)]
    .map((f) => `${f}: legacy logo tile or ring elements: 1`));
  const shared = await runMock({ logo: { prefix: { rail: 'top' } } });
  assert.equal(shared.result.failures.length, 2, 'only Mother Hub shows both marks');
  assert.ok(shared.result.failures.every((f) => /^hub\/(light|dark): .+: gradient ids used twice: top-/.test(f)), shared.result.failures.join('\n'));
});

test('verifyUi (mock CDP): Merge & Sync on a PR that is not green, on no card at all, or surviving pending CI fails the gating check', async () => {
  const everywhere = ['desktop', 'narrow', 'intermediate', 'split'].flatMap((vp) => ['light', 'dark'].map((t) => `${vp}/${t}: ${GATING}`)).sort();
  const names = (r) => r.failures.map((f) => r.checks.find((c) => !c.ok && f.startsWith(c.name)).name).sort();
  const leak = await runMock({ cards: { other: ['Merge & Sync'] } });
  assert.deepEqual(names(leak.result), [...everywhere, PENDING_CI].sort());
  assert.ok(leak.result.failures.every((f) => f.includes('"PR #43 Open"')), leak.result.failures.join('\n'));
  const none = await runMock({ cards: { ready: [] } });
  assert.deepEqual(names(none.result), [...everywhere, 'control button[data-action="merge-sync"] exists', 'studio fixture: Board shows the GitHub answer'].sort());
  const pending = await runMock({ pendingLeak: true });
  assert.deepEqual(pending.result.failures, [`${PENDING_CI}: 1 Merge & Sync button(s) visible while CI is pending, on "PR #42 Ready for Decision"`]);
  const down = await runMock({ apiDown: true });
  assert.deepEqual(down.result.failures, [`${PENDING_CI}: could not refresh the fixture server: fetch failed`]);
  assert.deepEqual(down.m.server.flips, [true, false], 'green CI is restored after a failure too');
  // Blocked for another reason: the hidden button would prove nothing about CI.
  const wrongReason = await runMock({ pendingReason: 'merge_state_blocked' });
  assert.deepEqual(wrongReason.result.failures, [`${PENDING_CI}: the fixture server never reported pending CI for PR #42 (last reason: merge_state_blocked)`]);
  for (const [apiRedirect, requests] of [['/api/projects', 1], ['/api/projects/fx/state', 2]]) {
    const { m, result } = await runMock({ apiRedirect });
    assert.equal(result.failures.length, 1, result.failures.join('\n'));
    assert.match(result.failures[0], /pending-CI Ready card hides Merge & Sync: could not refresh the fixture server: HTTP 302 on \/api\/projects/);
    assert.equal(m.server.requests.length, requests, 'the check stops at the redirect');
    assert.ok(m.server.redirectModes.every((mode) => mode === 'manual'));
  }
});

test('verifyUi (mock CDP): merge dialog defects at 600px fail there only — pale text, a missing Skipped badge, a disabled confirm, a dialog that stays open', async () => {
  const both = (name) => ['light', 'dark'].map((t) => `split/${t}: ${name}`);
  const failures = async (modal) => (await runMock({ modal, modalWidth: 600 })).result.failures;
  const pale = await failures({ pale: 'text' });
  assert.equal(pale.length, 2);
  assert.ok(pale.every((f, i) => f.startsWith(`${both(MODAL_CONTRAST)[i]}: text "Add fixture bridge" `)), pale.join('\n'));
  assert.deepEqual(await failures({ checks: ['Passed', 'Neutral'] }), both(`${MODAL}: no visible Skipped check badge`));
  assert.deepEqual(await failures({ disabled: true }), both(`${MODAL}: the confirm button is not enabled`));
  const stuck = await runMock({ stuckModal: 600 });
  assert.deepEqual(stuck.result.failures, both(`${MODAL_CLOSES}: #merge-modal is still on screen`));
});

test('verifyUi (mock CDP): a recorded gh pr merge, or a stub log that cannot be read, fails the run', async () => {
  const merged = await runMock({ ghCalls: [['pr', 'merge', '42', '--merge']] });
  assert.deepEqual(merged.result.failures, [`${NO_MERGES}: 1 call(s) recorded`]);
  const unread = await runMock({ noStubLog: true });
  assert.equal(unread.result.failures.length, 1);
  assert.ok(unread.result.failures[0].startsWith(`${NO_MERGES}: the gh stub log could not be read: ENOENT`), unread.result.failures[0]);
});

test('PAGE_LOGO_JS + judgeMissionOrbitLogo (real probe on a fake DOM): two clean marks pass in Day and Dark; every logo defect is named', () => {
  const verdict = (spec = {}, judge = {}) => judgeMissionOrbitLogo(runProbe(PAGE_LOGO_JS, logoPage(spec)), { theme: spec.theme ?? 'light', expectBoth: true, ...judge });
  const OK = { ok: true, detail: '' };
  for (const theme of ['light', 'dark']) {
    assert.deepEqual(verdict({ theme }), OK);
    assert.deepEqual(verdict({ theme, slots: ['rail'] }, { expectBoth: false }), OK, 'an open project shows the rail mark only');
    const other = theme === 'light' ? 'dark' : 'light';
    assert.match(verdict({ theme }, { theme: other }).detail, new RegExp(`^top mark silver is rgb\\(.+\\), not the ${other} color, rail mark silver`));
  }
  assert.deepEqual(verdict({ color: 'color(srgb 0.580392 0.639216 0.721569)' }), OK);
  for (const color of ['rgb(148, 163, 190)', 'oklch(0.7 0.03 250)', 'color(display-p3 0.58 0.64 0.72)']) assert.match(verdict({ color }).detail, /not the light color/, color);
  for (const [spec, want] of [
    [{ legacy: 'flagship-tile' }, /^legacy logo tile or ring elements: 1$/], [{ legacy: 'flagship-ring' }, /^legacy logo tile or ring elements: 1$/],
    [{ prefix: { rail: 'top' } }, /^gradient ids used twice: top-.+the two marks do not each have gradient ids of their own$/],
    [{ prefix: { rail: 'ms-32' } }, /^the two marks do not each have gradient ids of their own$/],
    [{ missingDef: 'rail' }, /^rail mark has 6 of 7 gradients, rail mark has no gradient for: rail-coral,/],
    [{ hidden: 'top' }, /^top mark is hidden, top mark is only 0x0$/], [{ size: 15 }, /^top mark is only 15x15, rail mark is only 15x15$/],
    [{ shapes: 6 }, /^top mark paints 6 of 7 shapes, rail mark paints 6 of 7 shapes$/], [{ slots: ['rail'] }, /^top mark is missing/],
  ]) {
    const v = verdict(spec);
    assert.equal(v.ok, false, JSON.stringify(spec));
    assert.match(v.detail, want);
  }
  assert.equal(judgeMissionOrbitLogo(null, { theme: 'light' }).ok, false);
  assert.equal(judgeMissionOrbitLogo({}, { theme: 'light' }).ok, false);
});

test('PAGE_MERGE_GATING_JS + judgeMergeGating (real probe on a fake DOM): one button on the Ready card passes; any other placement or a Founder View leak fails', () => {
  assert.deepEqual(judgeMergeGating(runGating()), { ok: true, detail: '' });
  const pending = (cards, spec) => judgeMergeGating(runGating(cards, spec), { expectEligible: false });
  assert.deepEqual(pending({ ready: [] }), { ok: true, detail: '' });
  for (const [cards, want] of [
    [{ other: ['Merge & Sync'] }, /no other open PR card without Merge & Sync, 2 Merge & Sync button\(s\) visible/], [{ eye: ['Merge & Sync'] }, /no needs-attention card without Merge & Sync/],
    [{ ready: [] }, /^0 Merge & Sync button\(s\) visible, expected 1, .+ found on no card$/], [{ ready: ['Merge'] }, /exactly one Ready for Decision card/],
    [{ ready: ['Merge & Sync', 'Merge & Sync'] }, /^2 Merge & Sync/], [{ noOther: true }, /^no other open PR card/], [{ noEye: true }, /^no needs-attention card/],
  ]) {
    const v = judgeMergeGating(runGating(cards));
    assert.equal(v.ok, false, JSON.stringify(cards));
    assert.match(v.detail, want);
  }
  assert.match(pending({}).detail, /^1 Merge & Sync button\(s\) visible while CI is pending, on "PR #42 Ready for Decision"$/);
  assert.equal(pending({ noReady: true }).detail, 'no Ready for Decision card on the Board', 'a Board without the card proves nothing');
  // A button outside the cards counts as well.
  const stray = h('button', { attrs: { 'data-action': 'merge-sync' }, text: 'Merge & Sync' });
  assert.match(judgeMergeGating(runGating({}, { outside: [stray] })).detail, /^2 Merge & Sync/);
  assert.match(judgeMergeGating(runGating({}, { dev: 'true' })).detail, /^view is not Founder View/);
  for (const text of ['Sync', 'Upgrade', 'Check plan']) assert.equal(judgeMergeGating(runGating({}, { outside: [h('button', { text })] })).detail, `visible: button "${text}"`);
  assert.equal(judgeMergeGating(null).ok, false);
  assert.equal(judgeMergeGating({}).ok, false);
});

test('PAGE_MERGE_MODAL_JS + judgeMergeModal + dialog contrast (real probes on a fake DOM): clean at 1440px and 600px in Day and Dark; every defect is named', () => {
  const html = (spec, board) => boardPage({ theme: spec.theme, cards: mergeCards(), outside: [mergeModal(spec)], ...board });
  const verdict = (spec = {}, board) => judgeMergeModal(runProbe(PAGE_MERGE_MODAL_JS, html(spec, board), spec.vw));
  const contrast = (spec) => runProbe(pageContrastJs('#merge-modal'), html(spec), spec.vw);
  for (const theme of ['light', 'dark']) {
    for (const vw of [1440, 600]) {
      const spec = { theme, vw };
      assert.deepEqual(verdict(spec), { ok: true, detail: '' }, `${theme} ${vw}`);
      const c = contrast(spec);
      assert.deepEqual(judgeBoardContrast(c, theme), { ok: true, detail: '' });
      assert.deepEqual([c.kinds.button, c.kinds.badge, c.kinds.select], [4, 3, 1], 'check badges are counted as badges, not as text');
      assert.equal(judgeBoardContrast(contrast({ ...spec, pale: 'text' }), theme).detail.match(/^text "Add fixture bridge" \d\.\d\d:1$/)?.length, 1);
      assert.match(judgeBoardContrast(contrast({ ...spec, pale: 'confirm' }), theme).detail, /^button "Confirm Merge & Sync" \d\.\d\d:1/);
      for (const [drop, sel] of [['confirm', 'button[data-action="confirm-merge"]'], ['recheck', 'button[data-action="recheck-pr"]'], ['close', '#merge-modal-close']]) assert.deepEqual(contrast({ ...spec, drop }).bad, [`${sel} was not measured`]);
    }
  }
  for (const [spec, want] of [
    [{ checks: ['Passed', 'Skipped'] }, 'no visible Neutral check badge'], [{ checks: ['Passed', 'Neutral'] }, 'no visible Skipped check badge'],
    [{ summary: '1 passed' }, 'the checks summary says "1 passed"'], [{ title: 'Merge PR #43' }, 'the title is "Merge PR #43"'],
    [{ disabled: true }, 'the confirm button is not enabled'], [{ drop: 'recheck' }, 'Re-check GitHub is missing or hidden'],
    [{ drop: 'close' }, 'the close button is missing or hidden'], [{ drop: 'cancel' }, 'Cancel is missing or hidden'], [{ drop: 'select' }, 'the merge strategy is missing or hidden'],
    [{ extra: [h('button', { text: 'Sync', rect: { left: 500, width: 50 } })] }, 'visible: button "Sync"'],
    [{ extra: [h('p', { text: 'Runs gh pr merge 42 --match-head-commit' })] }, 'command text: gh pr merge, --match-head-commit'],
    [{ extra: [h('p', { text: 'Then run project000 sync' })] }, 'command text: project000'],
    [{ wide: 'dialog', vw: 600 }, 'layout: the dialog leaves the viewport'], [{ tall: true }, 'layout: the dialog leaves the viewport'],
    [{ wide: 'button', vw: 600 }, 'layout: <button> "Confirm Merge & Sync" overflows the dialog'], [{ wide: 'label', vw: 600 }, 'layout: <button> "Confirm Merge & Sync" clips its label'],
    [{ wide: 'prose', vw: 600 }, 'layout: <p> "Add fixture bridge" overflows sideways'],
  ]) assert.deepEqual(verdict(spec), { ok: false, detail: want });
  assert.match(verdict({ drop: 'confirm' }).detail, /^the confirm button is missing or hidden, the confirm button is not enabled/);
  assert.equal(verdict({}, { dev: 'true' }).ok, false);
  assert.equal(verdict({ vw: 600 }, { scrollWidth: 601 }).detail, 'layout: the page scrolls sideways');
  assert.deepEqual(judgeMergeModal(runProbe(PAGE_MERGE_MODAL_JS, boardPage({ cards: mergeCards() }))), { ok: false, detail: 'the merge dialog is not open' });
  assert.equal(judgeMergeModal(null).ok, false);
});

test('verifyUi (mock CDP): a command button leaked on Setup, or a Control Room that outlives Developer View, fails the read-only Founder View', async () => {
  for (const label of ['Upgrade', 'Preview', 'Confirm upgrade']) {
    const { result } = await runMock({ setupLeak: label });
    assert.deepEqual(result.failures, ['desktop/light', 'desktop/dark', 'narrow/light', 'narrow/dark'].map((p) => `${p}: Founder View is read-only on Setup & Updates: visible: button "${label}"`));
  }
  const stuck = await runMock({ stuckControlRoom: true });
  assert.ok(failed(stuck.result, /^intermediate\/light: Founder View is read-only after the Control Room: visible: #control-room "Control Room"$/), JSON.stringify(stuck.result.failures));
  assert.ok(failed(stuck.result, /^split\/dark: Founder View hides Developer-only controls: 0 Developer-only control\(s\) visible, Control Room visible$/), JSON.stringify(stuck.result.failures));
});

test('verifyUi (mock CDP): a prohibited control seen once in Founder View fails, even when it is gone at the next look', async () => {
  // Upgrade shows on Setup for the first read-only reading only.
  let reads = 0;
  const brief = await runMock({ setupLeak: 'Upgrade', beforeEval: (e, { page, opts }) => { if (e.includes('p000:founder-clean') && page.tab === 'setup' && ++reads > 1) opts.setupLeak = null; } });
  assert.deepEqual(brief.result.failures, ['desktop/light: Founder View is read-only on Setup & Updates: visible: button "Upgrade"']);
  // The Control Room outlives Developer View for one reading.
  let seen = false;
  const room = await runMock({ stuckControlRoom: true, beforeEval: (e, { page }) => {
    if (seen && page.dev === 'false') page.controlRoomOpen = false;
    if (e.includes('p000:founder-clean') && page.controlRoomOpen) seen = true;
  } });
  assert.deepEqual(room.result.failures, ['intermediate/light: Founder View is read-only after the Control Room: visible: #control-room "Control Room"']);
});

test('verifyUi (mock CDP): a Control Room button that clips while the layout settles is judged by the settled layout', async () => {
  const clipped = { planbtn: { scrollWidth: 101, clientWidth: 100 } };
  // The first gear reading is clean; the label clips during the geometry check that follows it.
  const late = await runMock({ beforeEval: (e, { page, opts }) => { if (e.includes('p000:measure') && page.controlRoomOpen) opts.roomButtons = clipped; } });
  assert.deepEqual(late.result.failures, ['light', 'dark'].map((t) => `intermediate/${t}: ${ROOM_FIT}: #planbtn clips its label`));
  // The other way round: a label that only clips before the layout settles is no defect.
  const early = await runMock({ roomButtons: clipped, beforeEval: (e, { page, opts }) => { if (e.includes('p000:measure') && page.controlRoomOpen) opts.roomButtons = undefined; } });
  assert.deepEqual(early.result.failures, []);
});

test('verifyUi (mock CDP): Inspector defects each fail on desktop in Day and Dark — missing, clipped, unreadable or heading-only sections', async () => {
  const both = (...fs) => ['light', 'dark'].flatMap((t) => fs.map((f) => `desktop/${t}: ${f}`));
  const failures = async (insp) => (await runMock({ insp })).result.failures;
  for (const [id, label, text] of [['coffee-brief', 'Coffee Brief', 'fixture is humming'], ['scope-fence', 'Scope Fence', 'Ship the fixture bridge cleanly']]) {
    const contrast = `inspector ${label} text contrast >= 4.5:1`;
    assert.deepEqual(await failures({ headingOnly: id }), both(`${INSP_FIT}: ${id} does not show "${text}"`, `${contrast}: no visible prose measured`));
    assert.deepEqual(await failures({ missing: id }), both(`${INSP_FIT}: ${id} section is missing or hidden`, `${contrast}: nothing measured (0 element(s), 0 text)`));
    const clipped = await failures({ clip: { id, how: 'scroll' } });
    assert.equal(clipped.length, 2);
    assert.ok(clipped.every((f) => f.includes(`${INSP_FIT}: ${id} <`) && f.endsWith('clips its text')), clipped.join('\n'));
    const pale = await failures({ pale: id });
    assert.equal(pale.length, 2, 'the readable section never masks the unreadable one');
    assert.ok(pale.every((f) => f.includes(`: ${contrast}: text "`)), pale.join('\n'));
    const nested = await failures({ inner: { id, style: { opacity: '0.3' } } });
    assert.equal(nested.length, 2, 'a readable paragraph never masks its own unreadable child');
    assert.ok(nested.every((f) => f.includes(`: ${contrast}: text "`)), nested.join('\n'));
  }
  // Only the 2nd Scope Fence item is cut off, by its own list: the readable 1st item never hides that.
  assert.deepEqual(await failures({ fence: { overflow: 'hidden', x: 33 } }),
    both(`${INSP_FIT}: scope-fence <li> "Unscheduled extras." is cut off by <ul>, scope-fence text "Unscheduled extras." is cut off by <ul>`));
});

test('PAGE_BOARD_JS + verdicts (real probe on a fake DOM): a hidden/empty logo, sections without visible headings, a padded or non-<h1> title, and a contrast pass that measured nothing all FAIL', () => {
  const NAME = 'Fixture Cockpit';
  const verdict = (spec) => Object.fromEntries(judgeFounderBoard(runBoardProbe(spec), NAME).map((v) => [v.key, v]));
  // Healthy board: monogram or a loaded logo both pass.
  for (const plogo of [{}, { mark: 'img' }]) {
    const v = verdict({ plogo });
    assert.deepEqual(Object.keys(v), ['sections', 'dev', 'top', 'copyFix']);
    assert.ok(Object.values(v).every((x) => x.ok), JSON.stringify(v));
  }
  // Copy Fix Prompt belongs to the founder: its absence fails only its own verdict, and a leaked Developer control only `dev`.
  const failing = (spec) => Object.values(verdict(spec)).filter((x) => !x.ok).map((x) => `${x.key}: ${x.detail}`);
  assert.deepEqual(failing({ copyFixMissing: true }), ['copyFix: 0 Copy Fix Prompt button(s) visible']);
  assert.deepEqual(failing({ devLeak: true }), ['dev: 1 Developer-only control(s) visible']);
  // A control leaked outside the canvas (top bar, rail, dialog) is caught, even a button without an id.
  const outside = (...nodes) => failing({ outside: nodes });
  for (const text of ['Upgrade', ' preview ', 'Confirm upgrade', 'Check plan', 'Sync']) {
    assert.deepEqual(outside(h('button', { cls: 'btn', text })), ['dev: 0 Developer-only control(s) visible, 1 command button(s) visible'], text);
  }
  assert.deepEqual(outside(h('button', { id: 'syncbtn', text: 'Sync' })), ['dev: 0 Developer-only control(s) visible, 1 command button(s) visible'], 'matched by id and by label, counted once');
  for (const id of ['control-room-btn', 'control-room']) assert.deepEqual(outside(h('div', { id })), ['dev: 0 Developer-only control(s) visible, Control Room visible'], id);
  assert.deepEqual(failing({ queueNav: true }), ['dev: 0 Developer-only control(s) visible, Queue tab visible']);
  assert.deepEqual(outside(h('button', { text: 'Upgrade', hidden: true }), h('button', { text: 'See update' }), h('p', { text: 'Upgrade' })), [], 'hidden buttons, other labels and plain text are fine');
  // A field the probe did not report is never read as "nothing visible".
  const healthy = runBoardProbe();
  for (const key of ['devVisible', 'queueNav', 'controlRoomVisible', 'cliMutatorsVisible']) {
    const { [key]: _, ...partial } = healthy;
    const dev = judgeFounderBoard(partial, NAME).find((v) => v.key === 'dev');
    assert.equal(dev.ok, false, key);
    assert.match(dev.detail, /not measured/, key);
  }
  // An empty, hidden logo container (correctly placed and aria-hidden) is NOT a visible mark.
  for (const plogo of [{ mark: null }, { shown: false }, { mark: 'mono', monoText: '' }, { mark: 'img', imgLoaded: false }]) {
    const v = verdict({ plogo });
    assert.equal(v.top.ok, false, JSON.stringify(plogo));
    assert.match(v.top.detail, /#plogo shows no visible logo or monogram/);
  }
  // Sections without headings, with hidden headings, or with the wrong heading text.
  for (const [sections, want] of [
    [[{ id: 'present', heading: null }, { id: 'future' }, { id: 'past' }], /present \(no visible heading\)/],
    [[{ id: 'present' }, { id: 'future', headingHidden: true }, { id: 'past' }], /future \(no visible heading\)/],
    [[{ id: 'present' }, { id: 'future' }, { id: 'past', heading: '' }], /past \(no visible heading\)/],
    [[{ id: 'present' }, { id: 'future', heading: 'Later' }, { id: 'past' }], /future "Later"/],
  ]) {
    const v = verdict({ sections });
    assert.equal(v.sections.ok, false, JSON.stringify(sections));
    assert.match(v.sections.detail, want);
  }
  // A whitespace-padded title, a leaked glyph, or a non-heading element.
  for (const [spec, want] of [[{ title: '  Fixture Cockpit ' }, /#ptitle shows "  Fixture Cockpit "/], [{ title: 'FC Fixture Cockpit' }, /#ptitle shows "FC Fixture Cockpit"/], [{ titleTag: 'span' }, /#ptitle is <span>, not <h1>/]]) {
    const v = verdict(spec);
    assert.equal(v.top.ok, false, JSON.stringify(spec));
    assert.match(v.top.detail, want);
  }
  // No measurement at all fails every verdict.
  assert.ok(judgeFounderBoard(null, NAME).every((v) => !v.ok && v.detail === 'no measurement'));
  // Contrast: zero measurements (or no board text measured) never passes.
  assert.equal(judgeBoardContrast({ checked: 4, kinds: { text: 2 }, bad: [], scheme: 'dark' }, 'dark').ok, true);
  for (const c of [{ checked: 0, kinds: { text: 0 }, bad: [], scheme: 'dark' }, { checked: 3, kinds: { badge: 3, text: 0 }, bad: [], scheme: 'dark' }, { checked: 3, bad: [], scheme: 'dark' }]) {
    const r = judgeBoardContrast(c, 'dark');
    assert.equal(r.ok, false, JSON.stringify(c));
    assert.match(r.detail, /nothing measured/);
  }
  assert.equal(judgeBoardContrast(null, 'dark').ok, false);
  assert.match(judgeBoardContrast({ checked: 4, kinds: { text: 2 }, bad: [], scheme: 'light' }, 'dark').detail, /color-scheme "light" is not dark/);
});

test('verifyUi (mock CDP): split-screen 600px — a Kaizen text/badge collision, unpopulated rows, or a squeezed North Star each fail with a clear diagnostic', async () => {
  const hit = await runMock({ collisionAt: 600 });
  assert.deepEqual(hit.result.failures, [
    'split/light: tab health: no text/badge collisions: .krow "4 plans checked before building": .grow text overflows its box into .kstats',
    'split/light: tab health populated rows have no text/badge collisions: .krow "4 plans checked before building": .grow text overflows its box into .kstats',
  ]);
  assert.equal(hit.result.ok, false);
  assert.equal(hit.result.screenshots.length, 4);
  // The same collision at the 680px narrow width fails there too (every geometry check now looks for collisions).
  const narrowHit = await runMock({ collisionAt: 680 });
  assert.ok(failed(narrowHit.result, /^narrow\/light: tab health: no text\/badge collisions: \.krow/), JSON.stringify(narrowHit.result.failures));
  const empty = await runMock({ emptyKrows: true });
  assert.deepEqual(empty.result.failures, ['split/light: tab health shows populated model, plan-review & repeated-mistake rows: model rows 0, plan-review rows 0, repeated-mistake rows 0']);
  const squeezed = await runMock({ nsSqueezedAt: 600 });
  assert.deepEqual(squeezed.result.failures, ['split/light: Board Cycles North Star textarea fills the panel width: textarea width 300 < available panel width 564']);
});

test('verifyUi (mock CDP): a Control Room gear clipped at 842px fails the intermediate-width check only', async () => {
  const { result } = await runMock({ gearClip: 'panel', gearClipTheme: 'light' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures, [`intermediate/light: ${ROOM_FIT}: ${GEAR3} overflows its panel`]);
  const dark = await runMock({ gearClip: 'panel', gearClipTheme: 'dark' });
  assert.deepEqual(dark.result.failures, [`intermediate/dark: ${ROOM_FIT}: ${GEAR3} overflows its panel`], 'Dark mode at 842px is verified too');
});

test('verifyUi (mock CDP): Control Room defects each fail — a dead or missing opener, fewer than 3 gears, a clipped or missing action button, a second queue launcher, unreadable text', async () => {
  const both = (...fs) => ['light', 'dark'].flatMap((t) => fs.map((f) => `intermediate/${t}: ${f}`));
  const failures = async (opts) => (await runMock(opts)).result.failures;
  const closed = [`${ROOM_FIT}: the Control Room is not open`, 'Control Room text & buttons contrast >= 4.5:1: nothing measured (0 element(s), 0 text), no visible button measured'];
  assert.deepEqual(await failures({ deadControlRoom: true }), both(...closed));
  assert.deepEqual(await failures({ noControlRoomBtn: true }), both('#control-room-btn is visible in Developer View: missing or hidden', ...closed));
  assert.deepEqual(await failures({ twoGears: true }), both(`${ROOM_FIT}: expected 3 .gear buttons, found 2`));
  for (const id of ['planbtn', 'syncbtn', 'runbtn']) {
    assert.deepEqual(await failures({ roomButtons: { [id]: { scrollWidth: 101, clientWidth: 100 } } }), both(`${ROOM_FIT}: #${id} clips its label`));
    assert.deepEqual(await failures({ roomButtons: { [id]: null } }), both(`${ROOM_FIT}: #${id} is missing or hidden`, `Control Room text & buttons contrast >= 4.5:1: #${id} was not measured`));
  }
  assert.deepEqual(await failures({ room: { queueLaunch: true } }), both(`${ROOM_FIT}: duplicate #queue-launch buttons: 1`));
  const pale = await failures({ room: { pale: true } });
  assert.equal(pale.length, 2);
  assert.ok(pale.every((f) => /^intermediate\/(light|dark): Control Room text & buttons contrast >= 4\.5:1: text "· what it runs" \d\.\d\d:1/.test(f)), pale.join('\n'));
});

test('verifyUi (mock CDP): unreadable Cycles contrast, a missing disabled-button sample, a hidden #ptitle, or a short Guide each fail', async () => {
  const dark = await runMock({ badContrast: { theme: 'dark', width: 1440 } });
  assert.deepEqual(dark.result.failures, ['desktop/dark: Board Cycles controls, badges & disabled buttons contrast >= 4.5:1: select "Cycle 1" 1.21:1']);
  const mid = await runMock({ badContrast: { theme: 'light', width: 842 } });
  assert.deepEqual(mid.result.failures, ['intermediate/light: Board Cycles controls, badges & disabled buttons contrast >= 4.5:1: select "Cycle 1" 1.21:1']);
  const narrowBad = await runMock({ badContrast: { theme: 'light', width: 680 } });
  assert.deepEqual(narrowBad.result.failures, ['narrow/light: Board Cycles controls, badges & disabled buttons contrast >= 4.5:1: select "Cycle 1" 1.21:1'], 'the 680px width runs the contrast probe too');
  const none = await runMock({ noDisabled: true });
  assert.equal(none.result.failures.length, 6, '1440px, 842px and 680px × Day and Dark');
  assert.ok(none.result.failures.every((f) => f.endsWith('no visible disabled measured')), 'a check that measured nothing never passes');
  const title = await runMock({ titleHiddenAt: 680 });
  assert.deepEqual(title.result.failures, ['narrow/light: active project title #ptitle stays visible: #ptitle hidden or clipped (width 0)', 'narrow/dark: active project title #ptitle stays visible: #ptitle hidden or clipped (width 0)']);
  const guide = await runMock({ guideCards: 5 });
  assert.equal(guide.result.ok, false);
  assert.ok(guide.result.failures.every((f) => /tab guide shows loaded content: expected "Mission Studio Guide" with guideCards >= 6/.test(f)));
  assert.equal(guide.result.failures.length, 4);
});

test('PAGE_GEARS_JS (real expression, simulated geometry): clean layout passes; a 1px panel, viewport, or text overflow fails', () => {
  const clean = runGearsProbe(gearGeometry(842));
  assert.deepEqual(clean, { drawerOpen: true, gears: 3, bad: [], planBtn: true, syncBtn: true, runBtn: true, duplicateQueueLaunch: 0, scrollWidth: 842, innerWidth: 842 });
  // Exactly touching the panel / viewport edge is still inside (zero overflow, not "negative" overflow).
  const flush = gearGeometry(842);
  flush.gears[2].right = flush.panel.right;
  assert.deepEqual(runGearsProbe(flush).bad, []);
  assert.deepEqual(runGearsProbe(gearGeometry(842, 'panel')).bad, [`${GEAR3} overflows its panel`]);
  // The panel itself is 1px past the viewport: Gear 3 leaves it, and Gears 1–2 are flagged for their overflowing panel.
  assert.deepEqual(runGearsProbe(gearGeometry(842, 'viewport')).bad, [
    `${gearName('Gear 1 · Single Run')} panel leaves the viewport`, `${gearName('Gear 2 · Queue')} panel leaves the viewport`, `${GEAR3} leaves the viewport`,
  ]);
  assert.deepEqual(runGearsProbe(gearGeometry(842, 'text')).bad, [`${GEAR3} clips its text`]);
  const left = gearGeometry(842);
  left.gears[0].left = left.panel.left - 1;
  assert.deepEqual(runGearsProbe(left).bad, [`${gearName('Gear 1 · Single Run')} overflows its panel`]);
  // A panel wider than the drawer: the gear fits its panel but not the Control Room.
  const wide = gearGeometry(842);
  wide.panel.left = wide.gears[0].left = wide.drawer.left - 1;
  assert.deepEqual(runGearsProbe(wide).bad, [`${gearName('Gear 1 · Single Run')} overflows the Control Room`]);
  const orphan = gearGeometry(842);
  orphan.panel = null;
  assert.equal(runGearsProbe(orphan).bad.length, 3, 'a gear outside any .panel is never silently accepted');
  assert.equal(runGearsProbe({ ...gearGeometry(842), scrollWidth: 843 }).scrollWidth, 843, 'page overflow is reported for the caller to reject');
});

test('PAGE_GEARS_JS (real expression): a closed drawer, a clipped, escaping, hidden or missing action button, and a leaked #queue-launch are all reported', () => {
  const missing = ['#planbtn is missing or hidden', '#syncbtn is missing or hidden', '#runbtn is missing or hidden'];
  const none = runGearsProbe({ ...gearGeometry(842), drawer: null });
  assert.deepEqual([none.drawerOpen, none.gears, none.bad], [false, 0, missing]);
  const hidden = runGearsProbe(gearGeometry(842), { drawerHidden: true });
  assert.deepEqual([hidden.drawerOpen, hidden.planBtn, hidden.syncBtn, hidden.runBtn], [false, false, false, false]);
  assert.equal(hidden.bad.length, 6, 'the gears and buttons of a hidden drawer are hidden too');
  for (const [id, key] of [['planbtn', 'planBtn'], ['syncbtn', 'syncBtn'], ['runbtn', 'runBtn']]) {
    for (const [over, why] of [
      [{ scrollWidth: 101, clientWidth: 100 }, 'clips its label'], [{ rect: { left: 700, right: 843 } }, 'leaves the viewport'],
      [{ rect: { left: 241, right: 400 } }, 'overflows the Control Room'], [{ hidden: true }, 'is missing or hidden'], [null, 'is missing or hidden'],
    ]) {
      const r = runGearsProbe({ ...gearGeometry(842), buttons: { [id]: over } });
      assert.deepEqual(r.bad, [`#${id} ${why}`]);
      assert.deepEqual(['planBtn', 'syncBtn', 'runBtn'].filter((k) => !r[k]), [key]);
    }
  }
  assert.equal(runGearsProbe(gearGeometry(842), { queueLaunch: true }).duplicateQueueLaunch, 1);
});

test('PAGE_FOUNDER_CLEAN_JS (real expression): a clean page passes; any visible Developer control or command button is named', () => {
  assert.deepEqual(runCleanProbe(), { dev: 'false', prohibited: [] });
  assert.equal(runCleanProbe({ dev: 'true' }).dev, 'true', 'the caller rejects anything but Founder View');
  const leaked = (...outside) => runCleanProbe({ outside }).prohibited;
  // Upgrade, Preview and Confirm upgrade carry no id in the real page: only their label gives them away.
  for (const text of ['Upgrade', 'Preview', 'Confirm upgrade']) assert.deepEqual(leaked(h('button', { cls: 'btn', text })), [`button "${text}"`]);
  for (const id of ['control-room-btn', 'control-room', 'runbtn', 'planbtn', 'syncbtn', 'queue-launch']) assert.deepEqual(leaked(h('button', { id, text: 'x' })), [`#${id} "x"`]);
  assert.deepEqual(leaked(h('button', { id: 'planbtn', text: 'Check plan' })), ['#planbtn "Check plan"'], 'matched by id and by label, listed once');
  assert.deepEqual(leaked(h('section', { cls: 'panel launcher-panel', text: 'Run Engine' })), ['section "Run Engine"']);
  assert.deepEqual(runCleanProbe({ devLeak: true }).prohibited, ['span "feat/branch"']);
  assert.deepEqual(runCleanProbe({ queueNav: true }).prohibited, ['button ""']);
  // Hidden itself, or inside a hidden parent.
  assert.deepEqual(leaked(h('button', { text: 'Upgrade', hidden: true }), h('div', { hidden: true }, h('button', { id: 'syncbtn', text: 'Sync' }))), []);
});

test('PAGE_INSP_JS (real expression): both sections must be on screen with their own words, and no prose may run out of the inspector', () => {
  const run = (faults, vw) => runProbe(PAGE_INSP_JS, inspectorPage(faults), vw);
  assert.deepEqual(run(), { open: true, sections: 2, bad: [] });
  assert.deepEqual(run({ closed: true }), { open: false, sections: 0, bad: ['#insp is missing or hidden'] });
  for (const [id, text] of [['coffee-brief', 'fixture is humming'], ['scope-fence', 'Ship the fixture bridge cleanly']]) {
    assert.deepEqual(run({ missing: id }), { open: true, sections: 1, bad: [`${id} section is missing or hidden`] });
    for (const fault of ['headingOnly', 'hiddenProse', 'wrongText']) assert.deepEqual(run({ [fault]: id }).bad, [`${id} does not show "${text}"`], `${fault} ${id}`);
    for (const [how, want] of [['scroll', /clips its text$/], ['box', /leaves the inspector$/], ['range', /paints text outside the inspector$/]]) {
      const { bad } = run({ clip: { id, how } });
      assert.equal(bad.length, 1, `${how} ${id}: ${bad.join(', ')}`);
      assert.ok(bad[0].startsWith(id));
      assert.match(bad[0], want);
    }
    // Painted text and boxes get no tolerance: the edge itself is inside, 1px (or less) past it is not.
    for (const how of ['box', 'range']) {
      assert.deepEqual(run({ clip: { id, how, by: 0 } }).bad, [], `${how} ${id} flush with the edge`);
      for (const by of [0.5, 1]) assert.equal(run({ clip: { id, how, by } }).bad.length, 1, `${how} ${id} ${by}px past the edge`);
    }
    // The words are in the page, but nobody can see them.
    const unseen = `${id} does not show "${text}"`;
    assert.deepEqual(run({ buried: { id, how: 'hidden' } }).bad, [unseen]);
    const { bad } = run({ buried: { id, how: 'clipped' } });
    assert.equal(bad.length, 2, bad.join(', '));
    assert.equal(bad[0], unseen);
    assert.match(bad[1], / text ".+" is cut off by <span>$/);
  }
  // The 1st Scope Fence item is readable, but the 2nd runs past a list that hides what does not fit, all inside the Inspector.
  const cut = ['scope-fence <li> "Unscheduled extras." is cut off by <ul>', 'scope-fence text "Unscheduled extras." is cut off by <ul>'];
  for (const overflow of ['hidden', 'clip']) {
    for (const over of [{ x: 33 }, { y: 33 }, { x: 0.5 }]) assert.deepEqual(run({ fence: { overflow, ...over } }), { open: true, sections: 2, bad: cut }, `${overflow} ${JSON.stringify(over)}`);
    assert.deepEqual(run({ fence: { overflow } }).bad, [], 'flush with the list');
  }
  assert.deepEqual(run({ fence: { overflow: 'visible', x: 33 } }).bad, [], 'overflow visible does not cut text off');
  // A scrolling list only helps as far as it can really scroll, and only where the boxes around it still show it.
  const second = (fence) => run({ fence }).bad.filter((b) => b.includes('Unscheduled extras.'));
  const cutBySection = cut.map((c) => c.replace('<ul>', '<section>'));
  for (const overflow of ['auto', 'scroll']) {
    for (const over of [{ x: 33 }, { y: 33 }]) {
      assert.deepEqual(run({ fence: { overflow, range: 33, ...over } }).bad, [], `${overflow}: within reach`);
      assert.deepEqual(run({ fence: { overflow, ...over } }).bad, cut, `${overflow} without a scroll range`);
      assert.deepEqual(run({ fence: { overflow, range: 20, ...over } }).bad, cut, `${overflow} with too short a scroll range`);
    }
    // The list has room for its items, so it cannot scroll, but the section around it hides them.
    assert.deepEqual(second({ overflow, sectionRight: 1390 }), cutBySection);
    assert.deepEqual(second({ overflow, range: 33, sectionRight: 1390 }), [], `${overflow}: scrolls into the part the section shows`);
    assert.deepEqual(second({ overflow, range: 33, sectionRight: 1160 }), cutBySection, 'only a 3px sliver of the list is on screen');
    assert.deepEqual(second({ overflow, range: 33, height: 4 }), [cut[1]], 'a 4px window never shows a line of text');
  }
  assert.deepEqual(run({ fence: { overflow: 'visible', crushed: true } }).bad, ['scope-fence text "Unscheduled extras." is cut off by <li>'], 'an item crushed to zero width is not skipped');
  assert.ok(run({}, 1400).bad.length > 0, 'prose inside the inspector but past the viewport is clipped too');
});

test('pageContrastJs on the Inspector sections and the Control Room (real expression): each region is judged on its own prose and buttons', () => {
  const sel = (id) => `[data-insp-section="${id}"]`;
  const verdict = (id, faults) => judgeBoardContrast(runProbe(pageContrastJs(sel(id)), inspectorPage(faults)), faults.theme);
  for (const theme of ['light', 'dark']) {
    for (const [id, other] of [['coffee-brief', 'scope-fence'], ['scope-fence', 'coffee-brief']]) {
      assert.deepEqual(verdict(id, { theme }), { ok: true, detail: '' });
      // A readable heading, a readable #insp h2 or a healthy neighbor never stands in for missing prose.
      for (const fault of ['headingOnly', 'hiddenProse']) assert.deepEqual(verdict(id, { theme, [fault]: id }), { ok: false, detail: 'no visible prose measured' });
      for (const how of ['hidden', 'clipped']) assert.match(verdict(id, { theme, buried: { id, how } }).detail, /^no visible "(fixture is humming|Ship the fixture bridge cleanly)" measured$/);
      assert.match(verdict(id, { theme, missing: id }).detail, /^nothing measured/);
      assert.match(verdict(id, { theme, pale: id }).detail, /^text ".+" \d\.\d\d:1$/);
      // The words sit in a child: its own color and fading count, not those of the readable paragraph around it.
      const nested = (style) => verdict(id, { theme, inner: { id, style } });
      const same = { color: INK[theme].backgroundColor };
      assert.equal(nested({}).ok, true);
      assert.match(nested(same).detail, /^text "[^"]+" 1\.00:1$/);
      for (const style of [PALE[theme], { opacity: '0.3' }]) assert.match(nested(style).detail, /^text "[^"]+" \d\.\d\d:1$/);
      assert.deepEqual(runProbe(PAGE_INSP_JS, inspectorPage({ theme, inner: { id, style: same } })).bad, [], 'the geometry probe cannot tell, so the contrast probe has to');
      for (const fault of ['headingOnly', 'missing', 'pale']) assert.equal(verdict(other, { theme, [fault]: id }).ok, true, `${fault} ${id} leaves ${other} alone`);
    }
    const room = (opts, geoOver = {}) => runProbe(pageContrastJs('#control-room'), controlRoomPage({ ...gearGeometry(842), ...geoOver }, { theme, ...opts }), 842);
    const c = room();
    assert.deepEqual([c.bad, c.scheme], [[], theme]);
    assert.deepEqual([c.kinds.button, c.kinds.disabled], [4, 2], '3 gears + Sync enabled; Check plan + Run disabled');
    assert.equal(c.kinds.text, 9, 'h2, h3, p, and a name and description per gear');
    assert.equal(room({ pale: true }).bad.length, 3);
    assert.equal(room({ drawerHidden: true }).checked, 0);
    // Required action labels stay caught even when a button drops .btn or wraps its label in a low-contrast <span>.
    const sameBg = { color: INK[theme].backgroundColor };
    const noBtnClass = room({}, { buttons: { syncbtn: { cls: '', style: sameBg } } });
    assert.ok(noBtnClass.bad.some((msg) => /^button "Sync" 1\.00:1$/.test(msg)), `${theme}: classless #syncbtn`);
    const wrappedLabel = room({}, { buttons: { syncbtn: { text: '', kids: [h('span', { text: 'Sync', style: sameBg, rect: { left: 290, right: 330 }, textRects: [{ left: 290, right: 330, width: 40, height: 18 }] })] } } });
    assert.ok(wrappedLabel.bad.some((msg) => /^text "Sync" 1\.00:1$/.test(msg)), `${theme}: nested span inside #syncbtn`);
    const missingSync = room({}, { buttons: { syncbtn: null } });
    assert.ok(missingSync.bad.includes('#syncbtn was not measured'), `${theme}: missing #syncbtn`);
  }
  assert.equal(judgeBoardContrast(runProbe(pageContrastJs(sel('scope-fence')), inspectorPage({ theme: 'light' })), 'dark').ok, false, 'the wrong color scheme fails');
});

// Runs the REAL PAGE_CONTRAST_JS expression against simulated computed styles (no browser).
// spec: [{ tag, disabled?, hubButton?, boardText?, inCycles?, color, bg, text }] painted on a canvas whose own background is `canvasBg` over `pageBg`.
// A <span> is a .badge. opacity (per element) and canvasOpacity (an ancestor) are REAL CSS opacity values, not transparent colors.
function runContrastProbe(spec, { canvasBg = 'rgba(0, 0, 0, 0)', pageBg = 'rgb(255, 255, 255)', scheme = 'light', canvasOpacity = 1, rootSel = null, noCyclesPanel = false } = {}) {
  const node = (s) => {
    const el = h(s.tag, {
      // boardText: a Founder View Mission Board text node (the .allclear strip).
      cls: s.boardText ? 'allclear' : s.tag === 'span' ? 'badge' : '', disabled: s.disabled, text: s.text, value: s.value ?? '',
      style: { color: s.color, backgroundColor: s.bg ?? 'rgba(0, 0, 0, 0)', opacity: s.opacity ?? '1' },
    });
    return s.hubButton ? h('div', { cls: 'hub-card' }, el) : el;
  };
  // inCycles: the element sits inside #cycles-panel, which itself sits on the canvas beside the rest of the Board.
  const inCycles = spec.filter((s) => s.inCycles).map(node);
  const canvas = h('main', { id: 'canvas', style: { backgroundColor: canvasBg, opacity: String(canvasOpacity) } },
    ...spec.filter((s) => !s.inCycles).map(node), ...(noCyclesPanel ? [] : [h('div', { id: 'cycles-panel' }, ...inCycles)]));
  const html = h('html', { style: { backgroundColor: pageBg, colorScheme: scheme } }, h('body', {}, canvas));
  return runProbe(rootSel ? pageContrastJs(rootSel) : PAGE_CONTRAST_JS, html);
}

test('PAGE_CONTRAST_JS (real expression): readable Day/Dark controls pass; black-on-dark selects, pale badges and faded disabled buttons fail', () => {
  // Day: muted #4B5563 on #F3F4F6 (disabled), #92400E on a 10% tint (color-mix → color(srgb …)), text on white.
  const day = runContrastProbe([
    { tag: 'select', color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)', text: 'Cycle 1' },
    { tag: 'textarea', color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)' },
    { tag: 'span', badge: true, color: 'rgb(146, 64, 14)', bg: 'color(srgb 0.572549 0.25098 0.054902 / 0.1)', text: 'Needs Your Eye' },
    { tag: 'button', disabled: true, color: 'rgb(75, 85, 99)', bg: 'rgb(243, 244, 246)', text: '< Prev' },
  ]);
  assert.deepEqual(day.bad, []);
  assert.deepEqual(day.kinds, { select: 1, textarea: 1, badge: 1, disabled: 1, button: 0, input: 0, text: 0 });
  assert.equal(day.scheme, 'light');
  // Founder View board text: the calm green all-clear strip (#065F46 on an 8% tint) passes; a pale green one fails.
  const board = runContrastProbe([
    { tag: 'div', boardText: true, color: 'rgb(6, 95, 70)', bg: 'color(srgb 0.023529 0.372549 0.27451 / 0.08)', text: 'All clear on main' },
    { tag: 'div', boardText: true, color: 'rgb(110, 231, 183)', bg: 'rgb(255, 255, 255)', text: 'All clear pale' },
  ]);
  assert.deepEqual(board.kinds, { select: 0, textarea: 0, badge: 0, disabled: 0, button: 0, input: 0, text: 2 });
  assert.equal(board.bad.length, 1);
  assert.match(board.bad[0], /^text "All clear pale" 1\.\d\d:1$/);
  // Mother Hub: enabled action buttons are measured as their own kind; a disabled one still counts as disabled.
  const hubBtn = { tag: 'button', hubButton: true, color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)', text: 'Open' };
  const hub = runContrastProbe([hubBtn, { ...hubBtn, disabled: true, text: 'Remove' }]);
  assert.deepEqual(hub.bad, []);
  assert.deepEqual(hub.kinds, { select: 0, textarea: 0, badge: 0, disabled: 1, button: 1, input: 0, text: 0 });
  const paleHub = runContrastProbe([hubBtn, { ...hubBtn, color: 'rgb(190, 195, 200)', text: '+ Add Project' }]);
  assert.equal(paleHub.kinds.button, 2);
  assert.equal(paleHub.bad.length, 1);
  assert.match(paleHub.bad[0], /^button "\+ Add Project" 1\.\d\d:1$/);
  // Dark: a native <select> left with the UA's black text on the dark surface is caught.
  const dark = runContrastProbe([
    { tag: 'select', color: 'rgb(0, 0, 0)', bg: 'rgb(30, 31, 32)', text: 'Cycle 1' },
    { tag: 'textarea', color: 'rgb(245, 245, 247)', bg: 'rgb(30, 31, 32)' },
  ], { pageBg: 'rgb(19, 19, 20)', scheme: 'dark' });
  assert.equal(dark.bad.length, 1);
  assert.match(dark.bad[0], /^select "Cycle 1" 1\.\d\d:1$/);
  // The OLD pale Day warn badge (#D97706 on a 10% tint) and an opacity-faded disabled color are both under 4.5:1.
  const old = runContrastProbe([
    { tag: 'span', badge: true, color: 'rgb(217, 119, 6)', bg: 'color(srgb 0.85098 0.466667 0.023529 / 0.1)', text: 'Needs Your Eye' },
    { tag: 'button', disabled: true, color: 'rgba(17, 24, 39, 0.45)', bg: 'rgb(255, 255, 255)', text: 'Next >' },
  ]);
  assert.deepEqual(old.bad.map((b) => b.split(' ')[0]), ['badge', 'disabled']);
  // Real CSS opacity (the old `button:disabled { opacity: 0.45 }`) is composited too: solid colors that pass on their own
  // fail once the element — or any ancestor — is faded.
  const solid = { tag: 'button', disabled: true, color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)', text: 'Next >' };
  assert.deepEqual(runContrastProbe([solid]).bad, [], 'the same button at full opacity is readable');
  const faded = runContrastProbe([{ ...solid, opacity: '0.45' }], { pageBg: 'rgb(255, 255, 255)' });
  assert.equal(faded.bad.length, 1);
  assert.match(faded.bad[0], /^disabled "Next >" \d\.\d\d:1$/);
  const darkFaded = runContrastProbe([{ tag: 'span', badge: true, color: 'rgb(245, 245, 247)', bg: 'rgb(30, 31, 32)', text: 'Archived' }], { pageBg: 'rgb(255, 255, 255)', canvasOpacity: 0.3 });
  assert.equal(darkFaded.bad.length, 1, 'an ancestor faded to 30% is caught as well');
  assert.equal(runContrastProbe([{ ...solid, opacity: '0' }]).checked, 0, 'a fully transparent element is not visible, so it is not measured');
  // A color format the probe cannot read is never assumed readable.
  assert.match(runContrastProbe([{ tag: 'select', color: 'oklch(0.2 0 0)', bg: 'rgb(255, 255, 255)' }]).bad[0], /cannot read/);
});

test("pageContrastJs('#cycles-panel') (real expression): only the drawer is measured, and a missing drawer never falls back to the page", () => {
  const ink = { color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)' };
  const zero = { select: 0, textarea: 0, badge: 0, disabled: 0, button: 0, input: 0, text: 0 };
  const scoped = { rootSel: '#cycles-panel' };
  const paleBadge = { tag: 'span', ...ink, color: 'rgb(230, 230, 230)', text: 'Pale' };
  // Board badges exist but the drawer has none: the page-wide probe counts them, the scoped one reports zero badges.
  const spec = [
    { tag: 'span', ...ink, text: 'Needs Your Eye' }, paleBadge,
    { tag: 'select', inCycles: true, ...ink }, { tag: 'textarea', inCycles: true, ...ink }, { tag: 'button', disabled: true, inCycles: true, ...ink, text: 'Saved' },
  ];
  assert.equal(runContrastProbe(spec).kinds.badge, 2);
  assert.deepEqual(runContrastProbe(spec, scoped), { checked: 3, kinds: { ...zero, select: 1, textarea: 1, disabled: 1 }, bad: [], scheme: 'light' });
  // A pale badge inside the drawer is still caught.
  const pale = runContrastProbe([...spec, { ...paleBadge, inCycles: true, text: 'Active' }], scoped);
  assert.equal(pale.kinds.badge, 1);
  assert.match(pale.bad.join(), /^badge "Active" 1\.\d\d:1$/);
  // No drawer on the page: nothing is measured, so every required kind is missing.
  assert.deepEqual(runContrastProbe(spec, { ...scoped, noCyclesPanel: true, scheme: 'dark' }), { checked: 0, kinds: zero, bad: [], scheme: 'dark' });
  assert.equal(PAGE_CONTRAST_JS, pageContrastJs());
});

test('JS_STATE (real expression): the active view comes from the canvas, Mother Hub is no tab, and .tab.active is only a fallback', async () => {
  const m = makeMock();
  await verifyUi({ targetDir: tmp(), noScreenshots: true, waitScale: 0.001 }, m.deps);
  const { expression } = m.calls.find((c) => c.params?.expression?.startsWith('/*p000:state*/')).params;
  const read = (activeTab, railTab, counts = {}) => {
    const canvas = { dataset: activeTab ? { activeTab } : {}, textContent: '', querySelector: () => null, querySelectorAll: (sel) => ({ length: counts[sel] ?? 0 }) };
    const document = {
      documentElement: { dataset: {} }, readyState: 'complete', querySelectorAll: () => [],
      querySelector: (sel) => (sel === '.canvas' ? canvas : sel === '.tab.active' && railTab ? { dataset: { tab: railTab } } : null),
    };
    return new Function('document', 'location', `return (${expression});`)(document, { href: 'http://127.0.0.1:9/' });
  };
  assert.equal(read('guide', null).activeTab, 'guide');
  assert.equal(read('health', 'board').activeTab, 'health', 'the canvas wins over the rail');
  assert.equal(read('hub', 'board').activeTab, null);
  assert.equal(read(null, 'board').activeTab, 'board');
  assert.equal(read(null, null).activeTab, null);
  const s = read('health', null, { '#cycles-panel': 1, '[data-health-section="upkeep"] .krow': 2, '[data-tour="ghosts"]': 3, '[data-health-section="doctor"]': 4 });
  assert.deepEqual([s.cyclesOpen, s.upkeepSection, s.ghostsPanel, s.doctorSection], [1, 2, 3, 4]);
});

test('PAGE_TITLE_JS (real expression): #ptitle must be on screen with a size, inside the viewport, and not display:none', () => {
  const run = ({ rect = { left: 40, right: 200, width: 160, height: 20 }, display = 'flex', exists = true } = {}) => {
    const el = { textContent: 'Fixture Cockpit', getBoundingClientRect: () => rect, parentElement: null };
    const document = { getElementById: () => (exists ? el : null) };
    return new Function('window', 'document', 'getComputedStyle', `return (${PAGE_TITLE_JS});`)({ innerWidth: 680 }, document, () => ({ display, visibility: 'visible', opacity: '1' }));
  };
  assert.deepEqual(run(), { exists: true, visible: true, width: 160, text: 'Fixture Cockpit' });
  assert.equal(run({ display: 'none' }).visible, false);
  assert.equal(run({ rect: { left: 0, right: 0, width: 0, height: 0 } }).visible, false);
  assert.equal(run({ rect: { left: 600, right: 760, width: 160, height: 20 } }).visible, false, 'pushed past the right edge');
  assert.equal(run({ exists: false }).exists, false);
});

test('verifyUi (mock CDP): a 1px text clip or viewport overflow at 842px also fails the intermediate check', async () => {
  for (const [clip, msg] of [['text', 'clips its text'], ['viewport', 'leaves the viewport']]) {
    const { result } = await runMock({ gearClip: clip, gearClipTheme: 'light' });
    assert.equal(result.ok, false);
    assert.equal(result.failures.length, 1);
    assert.ok(result.failures[0].startsWith(`intermediate/light: ${ROOM_FIT}: `));
    assert.ok(result.failures[0].includes(`${GEAR3} ${msg}`), result.failures[0]);
  }
});

test('verifyUi (mock CDP): clean custom-page pass (no Studio controls) and --no-screenshots', async () => {
  const a = await runMock({ mode: 'custom' });
  assert.deepEqual(a.result.failures, []);
  assert.equal(a.result.ok, true);
  assert.equal(a.result.mode, 'custom');
  assert.equal(a.result.screenshots.length, 4);
  const b = await runMock({ mode: 'custom' }, { noScreenshots: true });
  assert.equal(b.result.ok, true);
  assert.equal(b.result.screenshots.length, 0);
  assert.equal(b.m.calls.some((c) => c.method === 'Page.captureScreenshot'), false);
});

test('verifyUi (mock CDP): auto-attached targets are contained (iframe gets Fetch; worker gets Network+Runtime then resumes)', async () => {
  const { m, result } = await runMock({
    onNavigate: async ({ emit, tick }) => {
      emit('Target.attachedToTarget', { sessionId: 'W1', targetInfo: { type: 'worker' }, waitingForDebugger: true }, 'S1');
      emit('Target.attachedToTarget', { sessionId: 'I1', targetInfo: { type: 'iframe' }, waitingForDebugger: true }, 'S1');
      await tick();
      await tick();
      emit('Fetch.requestPaused', { requestId: 'wreq', request: { url: 'https://evil.example/beacon' } }, 'W1');
      await tick();
    },
  });
  const on = (sid) => m.calls.filter((c) => c.sid === sid).map((c) => c.method);
  assert.deepEqual(on('W1').filter((x) => x !== 'Fetch.failRequest'), ['Network.enable', 'Runtime.enable', 'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger']);
  assert.ok(!on('W1').includes('Fetch.enable'), 'workers expose no Fetch domain; page Fetch covers them');
  assert.ok(on('I1').includes('Fetch.enable') && on('I1').at(-1) === 'Runtime.runIfWaitingForDebugger');
  assert.ok(m.calls.some((c) => c.method === 'Fetch.failRequest' && c.sid === 'W1' && c.params.requestId === 'wreq' && c.params.errorReason === 'BlockedByClient'));
  assert.equal(result.ok, false);
  assert.ok(failed(result, /blocked non-loopback request to https:\/\/evil\.example\/beacon/));
});

test('verifyUi (mock CDP): fails cleanly on each defect class', async () => {
  const cases = [
    ['loading placeholder stuck', { loadingStuck: true }, /studio loaded Mother Hub/],
    ['disconnected click handler', { deadRail: true }, /left rail open → closed/],
    ['disconnected theme toggle', { deadTheme: true }, /theme light → dark/],
    ['collapsed canvas', { canvasWidth: 0 }, /width >= 320/],
    ['collapse when inspector closes', { collapseOnInspClose: true }, /inspector closed/],
    ['horizontal overflow', { overflow: true }, /no horizontal overflow/],
    ['clipped button', { clipped: true }, /no clipped buttons/],
    ['navigation error', { navError: 'net::ERR_CONNECTION_REFUSED' }, /navigation: net::ERR_CONNECTION_REFUSED/],
    ['missing control', { missing: ['#toggle-insp'] }, /#toggle-insp exists/],
    ['disallowed request on main page', { onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'r1', request: { url: 'https://evil.example/x.js' } }, 'S1'); await tick(); } }, /blocked non-loopback request/],
    ['disallowed 302 redirect (Response stage)', { onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'r2', request: { url: 'http://127.0.0.1:9/go' }, responseStatusCode: 302, responseHeaders: [{ name: 'LOCATION', value: 'https://evil.example/' }] }, 'S1'); await tick(); } }, /blocked redirect/],
    ['uncaught exception', { onNavigate: async ({ emit }) => emit('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: x is not defined' } } }, 'S1') }, /ReferenceError/],
    ['console.error', { onNavigate: async ({ emit }) => emit('Runtime.consoleAPICalled', { type: 'error', args: [{ value: 'boom' }] }, 'S1') }, /console\.error: boom/],
    ['local HTTP 500', { onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'r3', request: { url: 'http://127.0.0.1:9/api' }, responseStatusCode: 500 }, 'S1'); await tick(); } }, /HTTP 500/],
    ['main-frame HTTP 404', { onNavigate: async ({ emit }) => emit('Network.responseReceived', { type: 'Document', frameId: 'F1', response: { status: 404, url: 'http://127.0.0.1:9/' } }, 'S1') }, /main-frame HTTP 404/],
    ['disconnected Mission Board tab handler', { deadTabs: ['board'] }, /tab board becomes active/],
    ['disconnected Live Engine tab handler', { deadTabs: ['engine'] }, /tab engine becomes active/],
    ['Live Engine without its circuit', { noEngineCircuit: true }, /tab engine shows loaded content/],
    ['Live Engine without the X-Ray toggle', { noXray: true }, /tab engine shows loaded content/],
    ['Live Engine overflowing at 600px', { overflowOn: { tab: 'engine', narrow: true } }, /split\/(light|dark): tab engine: no horizontal overflow/],
    ['favicon HTTP 500', { onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'fv', request: { url: 'http://127.0.0.1:9/favicon.ico' }, responseStatusCode: 500 }, 'S1'); await tick(); } }, /HTTP 500 on http:\/\/127\.0\.0\.1:9\/favicon\.ico/],
    ['favicon network error', { onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'fe', request: { url: 'http://127.0.0.1:9/favicon.ico' }, responseErrorReason: 'ConnectionReset' }, 'S1'); await tick(); } }, /network response error \(ConnectionReset\)/],
    ['rejected Fetch.continueRequest', { rejectMethods: ['Fetch.continueRequest'], onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'cr', request: { url: 'http://127.0.0.1:9/x' } }, 'S1'); await tick(); } }, /containment command failed \(Fetch\.continueRequest/],
    ['rejected Runtime.runIfWaitingForDebugger', { rejectMethods: ['Runtime.runIfWaitingForDebugger'], onNavigate: async ({ emit, tick }) => { emit('Target.attachedToTarget', { sessionId: 'W9', targetInfo: { type: 'worker' }, waitingForDebugger: true }, 'S1'); await tick(); await tick(); } }, /could not resume auto-attached worker/],
    ['missing Chrome', { noChrome: true }, /Chrome not found/],
  ];
  for (const [label, opts, re] of cases) {
    const { result } = await runMock(opts);
    assert.equal(result.ok, false, label);
    assert.ok(failed(result, re), `${label}: ${JSON.stringify(result.failures)}`);
  }
});

test('verifyUi (mock CDP): response-stage network error is a failure and the request is continued, not hung', async () => {
  const { m, result } = await runMock({
    onNavigate: async ({ emit, tick }) => { emit('Fetch.requestPaused', { requestId: 'e1', request: { url: 'http://127.0.0.1:9/a' }, responseErrorReason: 'ConnectionReset' }, 'S1'); await tick(); },
  });
  assert.ok(failed(result, /network response error \(ConnectionReset\) on http:\/\/127\.0\.0\.1:9\/a/));
  assert.ok(m.calls.some((c) => c.method === 'Fetch.continueResponse' && c.params.requestId === 'e1'));
  assert.equal(result.ok, false);
});

test('verifyUi (mock CDP): allowed loopback redirect is continued; healthy favicon passes', async () => {
  const { m, result } = await runMock({
    onNavigate: async ({ emit, tick }) => {
      emit('Fetch.requestPaused', { requestId: 'f1', request: { url: 'http://127.0.0.1:9/favicon.ico' }, responseStatusCode: 200 }, 'S1');
      emit('Fetch.requestPaused', { requestId: 'f2', request: { url: 'http://127.0.0.1:9/a' }, responseStatusCode: 302, responseHeaders: [{ name: 'location', value: '/b' }] }, 'S1');
      emit('Fetch.requestPaused', { requestId: 'f3', request: { url: 'http://127.0.0.1:9/b' } }, 'S1');
      await tick();
    },
  });
  assert.deepEqual(result.failures, []);
  for (const id of ['f1', 'f2']) assert.ok(m.calls.some((c) => c.method === 'Fetch.continueResponse' && c.params.requestId === id));
  assert.ok(m.calls.some((c) => c.method === 'Fetch.continueRequest' && c.params.requestId === 'f3'));
});

test('verifyUi (mock CDP): main-frame HTTP error stops immediately (no geometry/controls run)', async () => {
  const { m, result } = await runMock({ onNavigate: async ({ emit }) => emit('Network.responseReceived', { type: 'Document', frameId: 'F1', response: { status: 500, url: 'http://127.0.0.1:9/' } }, 'S1') });
  assert.equal(result.ok, false);
  assert.ok(failed(result, /main-frame HTTP 500/));
  assert.equal(result.checks.length, 0);
  assert.equal(m.calls.some((c) => c.method === 'Page.captureScreenshot'), false);
});

test('verifyUi (mock CDP): timeout during startup cleans up late-arriving resources and never launches Chrome', async () => {
  const m = makeMock({ startDelayMs: 150 });
  const dir = tmp();
  const r = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'o'), timeoutMs: 30, waitScale: 0.001 }, m.deps);
  assert.equal(r.ok, false);
  assert.ok(failed(r, /timed out/));
  assert.equal(m.closed.target, true, 'late-started target was closed');
  assert.equal(m.launched.chrome, 0, 'Chrome never launched after cancellation');
  assert.equal(r.cleanup_ok, true);
  // an unconfirmed startup termination propagates as a cleanup failure
  const m2 = makeMock();
  m2.deps.startTarget = async () => { throw Object.assign(new Error('boom'), { cleanupResult: { ok: false, error: 'group alive' } }); };
  const r2 = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'o'), waitScale: 0.001 }, m2.deps);
  assert.equal(r2.cleanup_ok, false);
  assert.ok(failed(r2, /cleanup failed: startup process group \(group alive\)/));
});

test('PAGE_MEASURE_JS: vertically clipped buttons (and horizontally clipped) are detected', () => {
  const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h });
  const mk = (tag, r, style = {}, parent = null) => ({
    tagName: tag, id: '', className: '', textContent: 'Go', getBoundingClientRect: () => r, getAttribute: () => null, parentElement: parent,
    _style: { visibility: 'visible', display: 'block', overflowX: 'visible', overflowY: 'visible', ...style },
  });
  const run = (buttonRect, parentStyle) => {
    const html = Object.assign(mk('html', rect(0, 0, 1000, 800)), { scrollWidth: 1000 });
    const body = mk('body', rect(0, 0, 1000, 800), {}, html);
    const clip = mk('div', rect(0, 0, 500, 20), parentStyle, body);
    const btn = mk('button', buttonRect, {}, clip);
    const main = mk('main', rect(0, 0, 1000, 800), {}, body);
    const doc = { documentElement: html, body, querySelector: () => main, querySelectorAll: () => [btn] };
    return new Function('document', 'window', 'getComputedStyle', `return ${PAGE_MEASURE_JS}`)(doc, { innerWidth: 1000 }, (el) => el._style);
  };
  assert.equal(run(rect(10, 0, 80, 40), { overflowY: 'hidden' }).clipped.length, 1, '40px button in a 20px overflow-y:hidden parent');
  assert.equal(run(rect(10, 0, 80, 18), { overflowY: 'hidden' }).clipped.length, 0, 'fully inside the clipping parent');
  assert.equal(run(rect(10, 0, 80, 40), { overflowY: 'visible' }).clipped.length, 0, 'non-clipping ancestor');
  assert.equal(run(rect(480, 0, 80, 18), { overflowX: 'hidden' }).clipped.length, 1, 'horizontal clip still detected');
});

test('PAGE_MEASURE_JS: invisible canvas (opacity 0) and zero-sized overflow-hidden clipping ancestor are caught', () => {
  const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h });
  const mk = (tag, r, style = {}, parent = null) => ({
    tagName: tag, id: '', className: '', textContent: 'Go', getBoundingClientRect: () => r, getAttribute: () => null, parentElement: parent,
    _style: { visibility: 'visible', display: 'block', opacity: '1', overflowX: 'visible', overflowY: 'visible', ...style },
  });
  const html = Object.assign(mk('html', rect(0, 0, 1000, 800)), { scrollWidth: 1000 });
  const body = mk('body', rect(0, 0, 1000, 800), {}, html);
  const zeroClip = mk('div', rect(0, 0, 500, 0), { overflowY: 'hidden' }, body);
  const btn = mk('button', rect(10, 0, 80, 24), {}, zeroClip);
  const main = mk('main', rect(0, 0, 1000, 800), { opacity: '0' }, body);
  const doc = { documentElement: html, body, querySelector: () => main, querySelectorAll: () => [btn] };
  const res = new Function('document', 'window', 'getComputedStyle', `return ${PAGE_MEASURE_JS}`)(doc, { innerWidth: 1000 }, (el) => el._style);
  assert.equal(res.visible, false, 'opacity: 0 canvas must not count as visible');
  assert.equal(res.clipped.length, 1, 'button inside zero-height overflow-hidden ancestor must be flagged');
  // Root documentElement opacity: 0 must also mark the page invisible.
  const htmlZero = Object.assign(mk('html', rect(0, 0, 1000, 800), { opacity: '0' }), { scrollWidth: 1000 });
  const body2 = mk('body', rect(0, 0, 1000, 800), {}, htmlZero);
  const main2 = mk('main', rect(0, 0, 1000, 800), { opacity: '1' }, body2);
  const doc2 = { documentElement: htmlZero, body: body2, querySelector: () => main2, querySelectorAll: () => [] };
  const res2 = new Function('document', 'window', 'getComputedStyle', `return ${PAGE_MEASURE_JS}`)(doc2, { innerWidth: 1000 }, (el) => el._style);
  assert.equal(res2.visible, false, 'html { opacity: 0 } must not count as visible');
});

// Simulated Kaizen .krow: a .grow text box and a .kstats badge group side by side. `grow.text` = the rendered text rects.
function runKrowProbe({ grow, stats, textRects = null, overflow = false, kind = 'plan', hidden = false, noStats = false }) {
  const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h });
  const mk = (tag, cls, r, parent, extra = {}) => {
    const n = { tagName: tag, id: '', className: cls, textContent: '', children: [], parentElement: parent, getBoundingClientRect: () => r,
      classList: { contains: (c) => cls.split(' ').includes(c) }, getAttribute: () => null,
      _style: { visibility: 'visible', display: 'block', opacity: '1', overflowX: 'visible', overflowY: 'visible' }, ...extra };
    if (parent) parent.children.push(n);
    return n;
  };
  const html = Object.assign(mk('html', '', rect(0, 0, 600, 900), null), { scrollWidth: 600 });
  const body = mk('body', '', rect(0, 0, 600, 900), html);
  const main = mk('main', 'canvas', rect(0, 0, 600, 900), body);
  const row = mk('div', 'row krow', rect(0, 100, 560, 48), main, { getAttribute: (a) => (a === 'data-krow' ? kind : null) });
  if (hidden) row._style.display = 'none';
  const g = mk('div', 'grow', rect(...grow), row, { textContent: '58 plans checked before building', scrollWidth: overflow ? 260 : grow[2], clientWidth: grow[2] });
  g._textRects = (textRects ?? [grow]).map((r) => rect(...r));
  if (!noStats) {
    const k = mk('div', 'kstats', rect(...stats), row);
    mk('span', 'badge ok', rect(...stats), k, { textContent: '4 approved' });
  }
  const doc = {
    documentElement: html, body,
    querySelector: () => main,
    querySelectorAll: (sel) => (sel === '.krow' ? [row] : []),
    createRange: () => { let node = null; return { selectNodeContents: (n) => { node = n; }, getClientRects: () => node._textRects }; },
  };
  return new Function('document', 'window', 'getComputedStyle', `return ${PAGE_MEASURE_JS}`)(doc, { innerWidth: 600 }, (el) => el._style);
}

test('PAGE_MEASURE_JS: Kaizen .krow collisions — clean layout passes; overlapping boxes and overflowing text painted behind a badge both fail', () => {
  // Clean: the badges wrapped onto their own line below the text.
  const clean = runKrowProbe({ grow: [14, 110, 300, 20], stats: [14, 134, 200, 20] });
  assert.deepEqual(clean.collisions, []);
  assert.deepEqual(clean.krows, { model: 0, plan: 1, pattern: 0 });
  // Side by side with a gap and no overflow: still clean (touching edges within 1px is not a collision).
  assert.deepEqual(runKrowProbe({ grow: [14, 110, 300, 20], stats: [315, 110, 200, 20] }).collisions, []);
  // Overlapping sibling boxes.
  assert.deepEqual(runKrowProbe({ grow: [14, 110, 320, 20], stats: [300, 110, 200, 20] }).collisions,
    ['.krow "58 plans checked before building": .grow box overlaps .kstats']);
  // The live bug: .grow is crushed to 40px (disjoint from .kstats), its text overflows and is stacked behind "4 approved".
  const crushed = runKrowProbe({ grow: [14, 110, 40, 60], stats: [60, 110, 200, 20], overflow: true, textRects: [[14, 110, 60, 20], [14, 130, 120, 20], [14, 150, 130, 20]] });
  assert.deepEqual(crushed.collisions, ['.krow "58 plans checked before building": .grow text overflows its box into .kstats']);
  // Overflowing text that stays clear of the badge (e.g. it wraps downward) is not reported as a collision.
  assert.deepEqual(runKrowProbe({ grow: [14, 110, 40, 20], stats: [60, 110, 200, 20], overflow: true, textRects: [[14, 140, 45, 20]] }).collisions, []);
  // Text rects that collide but with NO overflow (scrollWidth == clientWidth) never come from this row's text.
  assert.deepEqual(runKrowProbe({ grow: [14, 110, 40, 20], stats: [60, 110, 200, 20], textRects: [[14, 110, 120, 20]] }).collisions, []);
  // A hidden row (e.g. a Developer View row while Founder View is on) is never measured or counted.
  const hidden = runKrowProbe({ grow: [14, 110, 320, 20], stats: [300, 110, 200, 20], hidden: true });
  assert.deepEqual([hidden.collisions, hidden.krows.plan], [[], 0]);
});

test('PAGE_MEASURE_JS: an empty-state Kaizen row (no badges) is never counted as populated', () => {
  // Only the plan reviews are missing: the row carries the empty message and no .kstats / badges at all.
  const empty = runKrowProbe({ grow: [14, 110, 530, 20], stats: [0, 0, 0, 0], noStats: true });
  assert.deepEqual([empty.collisions, empty.krows], [[], { model: 0, plan: 0, pattern: 0 }]);
  // A .kstats group that exists but has collapsed to zero size is not "visible, populated statistics" either.
  assert.equal(runKrowProbe({ grow: [14, 110, 300, 20], stats: [14, 134, 0, 0] }).krows.plan, 0);
  // The same row with real badges counts.
  assert.equal(runKrowProbe({ grow: [14, 110, 300, 20], stats: [14, 134, 200, 20] }).krows.plan, 1);
});

test('PAGE_MEASURE_JS: a .grow crushed to zero width still has its text checked against the badges', () => {
  const textRects = [[14, 110, 120, 20], [14, 130, 130, 20]];
  // 1px and 0px wide boxes with identical overflowing text both report the collision.
  for (const w of [1, 0]) {
    const m = runKrowProbe({ grow: [14, 110, w, 40], stats: [16, 110, 200, 20], overflow: true, textRects });
    assert.deepEqual(m.collisions, ['.krow "58 plans checked before building": .grow text overflows its box into .kstats'], `width ${w}`);
    assert.equal(m.krows.plan, 1, `width ${w}`);
  }
  // Even if the browser reports no overflow for a 0-width box, its text rects are still examined.
  assert.equal(runKrowProbe({ grow: [14, 110, 0, 40], stats: [16, 110, 200, 20], textRects }).collisions.length, 1);
});

test('verifyUi (mock CDP): failed child-target containment keeps target paused and aborts verification', async () => {
  const { m, result } = await runMock({
    rejectCall: (method, _p, sid) => method === 'Fetch.enable' && sid === 'IFRAME-1',
    onNavigate: async ({ emit, tick }) => {
      emit('Target.attachedToTarget', { sessionId: 'IFRAME-1', targetInfo: { type: 'iframe' } }, 'S1');
      await tick();
      await tick();
    },
  });
  assert.equal(result.ok, false);
  assert.ok(failed(result, /could not contain auto-attached iframe/), JSON.stringify(result.failures));
  assert.equal(m.calls.some((c) => c.method === 'Runtime.runIfWaitingForDebugger' && c.sid === 'IFRAME-1'), false, 'failed iframe must stay paused');
});

test('verifyUi (mock CDP): dark-mode control regression (collapsed canvas on dark rail close) is caught', async () => {
  const { result } = await runMock({ collapseOnDarkRailClose: true });
  assert.equal(result.ok, false);
  assert.ok(failed(result, /desktop\/dark: left rail closed.*width >= 320/), JSON.stringify(result.failures));
});

test('startCustomUiServer: cancellation during preflight aborts immediately and never spawns server', async () => {
  const ac = new AbortController();
  let spawns = 0;
  const fetchImpl = (_url, { signal }) => new Promise((_res, rej) => {
    signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
    setTimeout(() => ac.abort(new Error('stop')), 15);
  });
  await assert.rejects(
    startCustomUiServer('echo hi', 'http://127.0.0.1:49998/', {
      fetchImpl,
      spawnImpl: () => { spawns++; throw new Error('must not spawn'); },
      signal: ac.signal,
    }),
    /cancelled/,
  );
  assert.equal(spawns, 0, 'spawnImpl must never be invoked after preflight cancellation');
});

test('verifyUi (mock CDP): overall timeout cancels slow connectCdp promptly and blocks subsequent CDP commands', async () => {
  const m = makeMock();
  let lateClosed = false;
  m.deps.connectCdp = async (_url, { signal }) => {
    assert.ok(signal instanceof AbortSignal, 'connectCdp must receive AbortSignal');
    await new Promise((r) => setTimeout(r, 200));
    return { ...m.cdp, close: () => { lateClosed = true; m.cdp.close(); } };
  };
  const dir = tmp();
  const t0 = Date.now();
  const r = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'o'), timeoutMs: 25, waitScale: 0.001 }, m.deps);
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.ok(failed(r, /timed out/), JSON.stringify(r.failures));
  assert.ok(elapsed < 150, `expected prompt timeout return (<150ms), got ${elapsed}ms`);
  await new Promise((r2) => setTimeout(r2, 220));
  assert.equal(m.calls.length, 0, 'no CDP commands may run after timeout');
  assert.equal(lateClosed, true, 'late-settling CDP client must be closed');
});

test('terminateProcessGroup: unexpected probe error (not ESRCH) fails closed instead of reporting ok', async () => {
  if (process.platform === 'win32') return;
  const killImpl = (_target, sig) => {
    if (sig === 0) throw Object.assign(new Error('invalid argument'), { code: 'EINVAL' });
  };
  const r = await terminateProcessGroup({ pid: 99999 }, { graceMs: 0, killWaitMs: 0, killImpl });
  assert.equal(r.ok, false);
  assert.match(r.error, /EINVAL/);
});

test('verifyUi (mock CDP): custom server crash mid-run and stuck Chrome cleanup fail the gate', async () => {
  let alive = true;
  const crash = await runMock({ mode: 'custom', serverAlive: () => alive, onNavigate: async () => { alive = false; } });
  assert.equal(crash.result.ok, false);
  assert.ok(failed(crash.result, /no longer running/));

  const m = makeMock({ mode: 'custom', onNavigate: async () => m.exit({ code: null, signal: 'SIGSEGV' }) });
  const dir = tmp();
  const r = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'o'), uiUrl: 'http://127.0.0.1:9/', waitScale: 0.001 }, m.deps);
  assert.equal(r.ok, false);
  assert.ok(failed(r, /exited unexpectedly/));
  assert.ok(m.closed.chrome && m.closed.cdp && m.closed.target, 'everything still torn down after the crash');

  const stuck = await runMock({ chromeStuck: true });
  assert.equal(stuck.result.cleanup_ok, false, 'unconfirmed Chrome exit fails closed');
});

test('verifyUi (mock CDP): AbortSignal and overall timeout interrupt a hung page and still clean up', async () => {
  const ac = new AbortController();
  const m = makeMock({ onNavigate: async () => { ac.abort(new Error('SIGINT')); await new Promise(() => {}); } });
  const dir = tmp();
  const r = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'o'), signal: ac.signal, waitScale: 0.001 }, m.deps);
  assert.equal(r.ok, false);
  assert.ok(failed(r, /aborted/));
  assert.ok(m.closed.chrome && m.closed.target);
  const m2 = makeMock({ onNavigate: () => new Promise(() => {}) });
  const r2 = await verifyUi({ targetDir: dir, outDir: path.join(dir, 'o'), timeoutMs: 50, waitScale: 0.001 }, m2.deps);
  assert.ok(failed(r2, /timed out/));
  assert.ok(m2.closed.chrome);
});

test('setupContainment: Request and Response stages validated per session; non-loopback ws blocked', async () => {
  const sent = [];
  const handlers = new Map();
  const cdp = { on: (m, fn) => handlers.set(m, fn), send: async (m, p, s) => { sent.push({ m, p, s }); return {}; } };
  const v = [];
  const e = [];
  await setupContainment(cdp, 'P', { onViolation: (x) => v.push(x), onHttpError: (x) => e.push(x) });
  const paused = handlers.get('Fetch.requestPaused');
  paused({ requestId: '1', request: { url: 'ws://evil.example/s' } }, 'P');
  paused({ requestId: '2', request: { url: 'ws://127.0.0.1:1/s' } }, 'P');
  paused({ requestId: '3', request: { url: 'http://127.0.0.1:1/' }, responseStatusCode: 301, responseHeaders: [{ name: 'Location', value: 'http://[::1]:2/' }] }, 'P');
  paused({ requestId: '4', request: { url: 'http://127.0.0.1:1/' }, responseStatusCode: 307, responseHeaders: [{ name: 'location', value: 'file:///etc/passwd' }] }, 'P');
  paused({ requestId: '5', request: { url: 'http://127.0.0.1:1/' }, responseStatusCode: 302, responseHeaders: [{ name: 'Location', value: 'http://evil.example@127.0.0.1.evil.com/' }] }, 'P');
  assert.equal(v.length, 3);
  assert.deepEqual(sent.filter((x) => x.m.startsWith('Fetch.') && x.m !== 'Fetch.enable').map((x) => `${x.p.requestId}:${x.m}`), ['1:Fetch.failRequest', '2:Fetch.continueRequest', '3:Fetch.continueResponse', '4:Fetch.failRequest', '5:Fetch.failRequest']);
  assert.deepEqual(e, []);
});

test('setupContainment: rejected interception commands are reported and drain() waits for them', async () => {
  const handlers = new Map();
  let release;
  const gate = new Promise((r) => { release = r; });
  const cdp = { on: (m, fn) => handlers.set(m, fn), send: async (m) => { if (m === 'Fetch.continueRequest') { await gate; throw new Error('Invalid InterceptionId'); } return {}; } };
  const errs = [];
  const c = await setupContainment(cdp, 'P', { onError: (x) => errs.push(x) });
  handlers.get('Fetch.requestPaused')({ requestId: '9', request: { url: 'http://127.0.0.1:1/' } }, 'P');
  let drained = false;
  const d = c.drain().then(() => { drained = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(drained, false, 'drain waits for the in-flight command');
  release();
  await d;
  assert.equal(errs.length, 1);
  assert.match(errs[0], /Fetch\.continueRequest.*Invalid InterceptionId/);
});

test('setupContainment: client-cancelled open 2xx stream passes only when loadingFailed confirms canceled net::ERR_ABORTED; real mid-stream/unconfirmed failures still fail', async () => {
  const emit = (handlers, m, p, s = 'P') => handlers.get(m)?.(p, s);
  const runCase = async (fn) => {
    const handlers = new Map();
    const v = [];
    const e = [];
    const errs = [];
    let rejectNextContinue = null;
    const cdp = {
      on: (m, fn) => handlers.set(m, fn),
      send: async (m) => {
        if (m === 'Fetch.continueResponse' && rejectNextContinue) {
          const msg = rejectNextContinue;
          rejectNextContinue = null;
          throw new Error(msg);
        }
        return {};
      },
    };
    const c = await setupContainment(cdp, 'P', { onViolation: (x) => v.push(x), onHttpError: (x) => e.push(x), onError: (x) => errs.push(x) });
    await fn({ handlers, setRejectNext: (msg) => { rejectNextContinue = msg; }, drain: () => c.drain() });
    await c.drain();
    return { v, e, errs };
  };

  // 1. Real EventSource.close() / AbortController.abort() after 200: loadingFailed arrives right after Fetch.requestPaused.
  const okAfter = await runCase(async ({ handlers, setRejectNext }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-1', networkId: 'n1', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    setRejectNext('Fetch.continueResponse: Invalid InterceptionId.');
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-1', networkId: 'n1', request: { url }, responseErrorReason: 'Failed' });
    emit(handlers, 'Network.loadingFailed', { requestId: 'n1', canceled: true, errorText: 'net::ERR_ABORTED' });
  });
  assert.deepEqual(okAfter, { v: [], e: [], errs: [] });

  // 2. Same clean cancel when loadingFailed arrives asynchronously a few ms after Fetch.continueResponse rejects.
  const okDelayed = await runCase(async ({ handlers, setRejectNext }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-2', networkId: 'n2', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    setRejectNext('Invalid InterceptionId');
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-2', networkId: 'n2', request: { url }, responseErrorReason: 'Failed' });
    setTimeout(() => emit(handlers, 'Network.loadingFailed', { requestId: 'n2', canceled: true, errorText: 'net::ERR_ABORTED' }), 15);
  });
  assert.deepEqual(okDelayed, { v: [], e: [], errs: [] });

  // 3. Server drops socket mid-stream (canceled: false, ERR_INCOMPLETE_CHUNKED_ENCODING) MUST fail.
  const midDrop = await runCase(async ({ handlers }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-3', networkId: 'n3', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-3', networkId: 'n3', request: { url }, responseErrorReason: 'Failed' });
    emit(handlers, 'Network.loadingFailed', { requestId: 'n3', canceled: false, errorText: 'net::ERR_INCOMPLETE_CHUNKED_ENCODING' });
  });
  assert.equal(midDrop.e.length, 1);
  assert.match(midDrop.e[0], /network response error \(Failed\)/);

  // 4. Invalid InterceptionId without confirmed client cancel (e.g. missing loadingFailed or non-Invalid-ID error) MUST fail.
  const unconfirmed = await runCase(async ({ handlers, setRejectNext }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-4', networkId: 'n4', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    setRejectNext('Invalid InterceptionId');
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-4', networkId: 'n4', request: { url }, responseErrorReason: 'Failed' });
  });
  assert.equal(unconfirmed.errs.length, 1);
  assert.match(unconfirmed.errs[0], /Invalid InterceptionId/);
  assert.equal(unconfirmed.e.length, 1);

  const nonInvalidErr = await runCase(async ({ handlers, setRejectNext }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-5', networkId: 'n5', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    setRejectNext('CDP WebSocket closed');
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-5', networkId: 'n5', request: { url }, responseErrorReason: 'Failed' });
    emit(handlers, 'Network.loadingFailed', { requestId: 'n5', canceled: true, errorText: 'net::ERR_ABORTED' });
  });
  assert.equal(nonInvalidErr.errs.length, 1);
  assert.match(nonInvalidErr.errs[0], /CDP WebSocket closed/);

  // 5. 3xx redirect never qualifies as an opened 2xx stream; second-hop failure MUST still fail.
  const afterRedirect = await runCase(async ({ handlers }) => {
    const url = 'http://127.0.0.1:1/go';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-6', networkId: 'n6', request: { url }, responseStatusCode: 302, responseHeaders: [{ name: 'location', value: '/next' }] });
    await new Promise((r) => setImmediate(r));
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-6', networkId: 'n6', request: { url }, responseErrorReason: 'Failed' });
    emit(handlers, 'Network.loadingFailed', { requestId: 'n6', canceled: true, errorText: 'net::ERR_ABORTED' });
  });
  assert.equal(afterRedirect.e.length, 1);

  // 6. Standalone server drop reported only by Network.loadingFailed (both after and in the same turn as
  // Fetch.continueResponse ack, before entry.ready flips) MUST fail, and post-2xx ConnectionReset MUST report once.
  const standaloneDrop = await runCase(async ({ handlers }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-7', networkId: 'n7', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    emit(handlers, 'Network.loadingFailed', { requestId: 'n7', canceled: false, errorText: 'net::ERR_INCOMPLETE_CHUNKED_ENCODING' });
  });
  assert.equal(standaloneDrop.e.length, 1);
  assert.match(standaloneDrop.e[0], /network response error \(net::ERR_INCOMPLETE_CHUNKED_ENCODING\)/);

  const sameTurnDrop = await runCase(async ({ handlers }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-7b', networkId: 'n7b', request: { url }, responseStatusCode: 200 });
    // Emit loadingFailed synchronously before Fetch.continueResponse's promise microtask resolves.
    emit(handlers, 'Network.loadingFailed', { requestId: 'n7b', canceled: false, errorText: 'net::ERR_INCOMPLETE_CHUNKED_ENCODING' });
  });
  assert.equal(sameTurnDrop.e.length, 1);
  assert.match(sameTurnDrop.e[0], /network response error \(net::ERR_INCOMPLETE_CHUNKED_ENCODING\)/);

  const connReset = await runCase(async ({ handlers }) => {
    const url = 'http://127.0.0.1:1/api/projects/p1/live';
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-8', networkId: 'n8', request: { url }, responseStatusCode: 200 });
    await new Promise((r) => setImmediate(r));
    emit(handlers, 'Fetch.requestPaused', { requestId: 'job-8', networkId: 'n8', request: { url }, responseErrorReason: 'ConnectionReset' });
    emit(handlers, 'Network.loadingFailed', { requestId: 'n8', canceled: false, errorText: 'net::ERR_CONNECTION_RESET' });
  });
  assert.equal(connReset.e.length, 1);
  assert.match(connReset.e[0], /network response error \(ConnectionReset\)/);
});

test('createCdpClient: loopback-only endpoint, sessions, events, request/response correlation', async () => {
  await assert.rejects(createCdpClient('ws://evil.example:1/x'), /loopback/);
  await assert.rejects(createCdpClient('wss://127.0.0.1:1/x'), /ws:/);
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.l = {};
      FakeWS.last = this;
      queueMicrotask(() => this.l.open?.[0]({}));
    }
    addEventListener(t, fn) { (this.l[t] ??= []).push(fn); }
    send(s) {
      const m = JSON.parse(s);
      this.sent = m;
      queueMicrotask(() => {
        this.l.message[0]({ data: JSON.stringify({ method: 'Page.loadEventFired', params: { ts: 1 }, sessionId: m.sessionId }) });
        this.l.message[0]({ data: JSON.stringify(m.method === 'Bad.call' ? { id: m.id, error: { message: 'nope' } } : { id: m.id, result: { ok: true } }) });
      });
    }
    close() { this.l.close?.[0]({}); }
  }
  const c = await createCdpClient('ws://127.0.0.1:1/devtools/browser/x', { WebSocketImpl: FakeWS });
  const evs = [];
  c.on('Page.loadEventFired', (p, sid) => evs.push([p, sid]));
  assert.deepEqual(await c.send('Page.enable', {}, 'S9'), { ok: true });
  assert.equal(FakeWS.last.sent.sessionId, 'S9');
  await assert.rejects(c.send('Bad.call'), /Bad\.call: nope/);
  assert.deepEqual(evs[0], [{ ts: 1 }, 'S9']);
  c.close();
  await assert.rejects(c.send('X'), /closed/);
});

// ───────── 7. CLI help boundary ─────────
function cli(args) {
  return spawnSync(NODE, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, PROJECT000_CHROME_BIN: '/nonexistent' }, timeout: 30000 });
}

test('CLI: option values never trigger global help; real --help still does', () => {
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /project000 ui-check/);
  const sub = cli(['ui-check', '--help']);
  assert.equal(sub.status, 0);
  assert.match(sub.stdout, /Usage:/);
  const short = cli(['ui-check', '-h']);
  assert.equal(short.status, 0);

  const val = cli(['ui-check', '--ui-cmd', '--help']);
  assert.notEqual(val.status, 0);
  assert.doesNotMatch(val.stdout, /Usage:/);
  const dashdash = cli(['ui-check', '--', '--help']);
  assert.notEqual(dashdash.status, 0);
  assert.doesNotMatch(dashdash.stdout, /Usage:/);
  const quoted = cli(['ui-check', '--ui-cmd', 'my-srv --help']);
  assert.equal(quoted.status, 1);
  assert.doesNotMatch(quoted.stdout, /Usage:/);
  assert.match(quoted.stderr, /--ui-cmd requires --ui-url/);
  const badT = cli(['ui-check', '--timeout', '1']);
  assert.equal(badT.status, 1);
  assert.match(badT.stderr, /--timeout/);
  const nonLoop = cli(['ui-check', '--ui-url', 'https://example.com/']);
  assert.equal(nonLoop.status, 1);
  assert.match(nonLoop.stderr, /loopback|http/);
  const emptyUrl = cli(['ui-check', '--ui-url', '']);
  assert.equal(emptyUrl.status, 1);
  assert.match(emptyUrl.stderr, /--ui-url/);
  const emptyCmd = cli(['ui-check', '--ui-url', 'http://127.0.0.1:4310/', '--ui-cmd', '']);
  assert.equal(emptyCmd.status, 1);
  assert.match(emptyCmd.stderr, /--ui-cmd/);
});

test('verifyUi: empty uiUrl/uiCmd fail closed and existing-server probe honors cancellation signal', async () => {
  const dir = tmp();
  const m = makeMock();
  const badUrl = await verifyUi({ targetDir: dir, uiUrl: '', noScreenshots: true }, { findChrome: () => '/fake/chrome', fetchImpl: () => { throw new Error('must not fetch'); } });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.mode, 'custom');
  const badCmd = await verifyUi({ targetDir: dir, uiUrl: 'http://127.0.0.1:9/', uiCmd: '', noScreenshots: true }, { findChrome: () => '/fake/chrome', fetchImpl: () => { throw new Error('must not fetch'); } });
  assert.equal(badCmd.ok, false);
  assert.equal(badCmd.mode, 'custom');
  assert.ok(failed(badCmd, /--ui-cmd/), JSON.stringify(badCmd.failures));

  let probeSignal = null;
  const t0 = Date.now();
  const r = await verifyUi({ targetDir: dir, uiUrl: 'http://127.0.0.1:9/', noScreenshots: true, timeoutMs: 25 }, {
    findChrome: () => '/fake/chrome',
    fetchImpl: (_url, { signal }) => {
      probeSignal = signal;
      return new Promise((_res, rej) => {
        signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        setTimeout(() => rej(new Error('late')), 300);
      });
    },
    launchChrome: m.deps.launchChrome,
  });
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.ok(probeSignal?.aborted, 'existing-server probe signal must abort on timeout');
  assert.ok(elapsed < 150, `expected prompt cancellation (<150ms), got ${elapsed}ms`);
});

test('CLI: ui-check without Chrome fails cleanly with --json (exit 1, completed false)', () => {
  const r = cli(['ui-check', ROOT, '--json', '--no-screenshots']);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.completed, false);
  assert.ok(out.failures.some((f) => /Chrome not found/.test(f)), JSON.stringify(out.failures));
  assert.equal(out.url, null, 'no Studio/target was started');
  assert.equal(out.chrome, null);
});

// ───────── 8. Opt-in live headless Chrome E2E ─────────
const LIVE = process.env.PROJECT000_LIVE_CHROME === '1';
const SERVER_JS = `
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const [dir, port] = [process.argv[2], Number(process.argv[3])];
http.createServer((q, s) => {
  if (q.url === '/favicon.ico') { s.writeHead(200, { 'Content-Type': 'image/png' }); return s.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')); }
  if (q.url === '/redirect') { s.writeHead(302, { Location: 'https://example.com/' }); return s.end(); }
  const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.slice(1));
  fs.readFile(f, (e, b) => { if (e) { s.writeHead(404); return s.end('no'); } s.writeHead(200, { 'Content-Type': 'text/html' }); s.end(b); });
}).listen(port, '127.0.0.1');
`;
test('verifyUi (mock CDP): Health tab and narrow-width tab traversal catch tab-specific defects', async () => {
  const emptyKaizen = await runMock({ kaizenEmpty: true });
  assert.equal(emptyKaizen.result.ok, false);
  assert.ok(failed(emptyKaizen.result, /desktop\/light: tab health shows loaded content: expected "Health" with metrics >= 1/), JSON.stringify(emptyKaizen.result.failures));

  // Metric-shaped placeholders without a loaded report (the "data unavailable" screen) are NOT loaded content.
  const placeholderKaizen = await runMock({ kaizenPlaceholders: true });
  assert.equal(placeholderKaizen.result.ok, false);
  assert.ok(failed(placeholderKaizen.result, /narrow\/dark: tab health shows loaded content: expected "Health" with metrics >= 1 inside a loaded report \(kaizenReport >= 1, upkeepSection >= 1, ghostsPanel >= 1, doctorSection >= 1\)/), JSON.stringify(placeholderKaizen.result.failures));

  const deadKaizen = await runMock({ deadTabs: ['health'] });
  assert.equal(deadKaizen.result.ok, false);
  assert.ok(failed(deadKaizen.result, /narrow\/dark: tab health becomes active/), JSON.stringify(deadKaizen.result.failures));

  // Overflow / clipped button that exists ONLY on one tab at 680px: invisible to the old desktop-only tab walk.
  const narrowOverflow = await runMock({ overflowOn: { tab: 'health', narrow: true } });
  assert.equal(narrowOverflow.result.ok, false);
  assert.ok(failed(narrowOverflow.result, /narrow\/light: tab health: no horizontal overflow/), JSON.stringify(narrowOverflow.result.failures));
  assert.equal(failed(narrowOverflow.result, /desktop\//), false, 'desktop stays clean');
  const narrowClip = await runMock({ clippedOn: { tab: 'setup', narrow: true } });
  assert.ok(failed(narrowClip.result, /narrow\/dark: tab setup: no clipped buttons/), JSON.stringify(narrowClip.result.failures));
  assert.equal(failed(narrowClip.result, /desktop\//), false);

  // A12-1 regression shape: the canvas collapses only on a non-board tab while the left rail is closed.
  const collapsed = await runMock({ collapseOn: { tab: 'health', narrow: false, rail: 'closed' } });
  assert.equal(collapsed.result.ok, false);
  assert.ok(failed(collapsed.result, /desktop\/light: tab health with left rail closed: \.canvas visible with width >= 320/), JSON.stringify(collapsed.result.failures));

  // A dead #menu means the narrow tabs cannot be reached honestly: reported, never silently skipped.
  const deadMenu = await runMock({ deadMenu: true });
  assert.equal(deadMenu.result.ok, false);
  assert.ok(failed(deadMenu.result, /narrow\/light: #menu opens rail for tab engine/), JSON.stringify(deadMenu.result.failures));
});

test('verifyUi (mock CDP): Health without Upkeep, Ghosts or Readiness, and a Cycles drawer that is dead, stuck open or has no badges, each fail cleanly', async () => {
  const four = ['desktop/light', 'desktop/dark', 'narrow/light', 'narrow/dark'];
  for (const [opts, key] of [[{ noUpkeep: true }, 'upkeepSection'], [{ noGhosts: true }, 'ghostsPanel'], [{ noDoctor: true }, 'doctorSection']]) {
    const { result } = await runMock(opts);
    assert.equal(result.ok, false, key);
    assert.deepEqual(result.failures.map((f) => f.split(':')[0]), [...four, 'split/light'], key);
    assert.ok(result.failures.every((f) => f.includes(': tab health shows loaded content: ') && f.includes(`${key}=0`)), result.failures.join('\n'));
    assert.equal(result.cleanup_ok, true);
  }

  const six = [...four, 'intermediate/light', 'intermediate/dark'];
  const noBadges = await runMock({ noCyclesBadges: true });
  assert.deepEqual(noBadges.result.failures, six.map((p) => `${p}: Board Cycles controls, badges & disabled buttons contrast >= 4.5:1: no visible badge measured`));

  const dead = await runMock({ deadCyclesToggle: true });
  assert.deepEqual(dead.result.failures, [...six, 'split/light'].map((p) => `${p}: Cycles drawer opens: expected true after clicking #cycles-toggle`));
  assert.ok(!dead.result.checks.some((c) => /Board Cycles|Cycles drawer closes/.test(c.name)), 'nothing inside a drawer that never opened is reported as verified');
  assert.equal(dead.result.cleanup_ok, true);

  const stuck = await runMock({ stuckCyclesOpen: true });
  assert.ok(failed(stuck.result, /^desktop\/light: Cycles drawer closes: expected true after clicking #cycles-toggle$/), JSON.stringify(stuck.result.failures));
});

function livePage(name, html) {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.writeFileSync(path.join(dir, 'server.cjs'), SERVER_JS);
  const port = 20000 + Math.floor(Math.random() * 20000);
  return { dir, port, url: `http://127.0.0.1:${port}/`, cmd: `${JSON.stringify(NODE)} server.cjs . ${port}`, name };
}
const CLEAN = '<!doctype html><title>ok</title><style>body{margin:0}.canvas{padding:16px}</style><main class="canvas"><h1>Hello</h1><button>Go</button></main>';

test('LIVE: clean custom page passes with 4 valid 2x PNGs', { skip: !LIVE }, async () => {
  const p = livePage('clean', CLEAN);
  const out = tmp();
  const r = await verifyUi({ targetDir: p.dir, uiUrl: p.url, uiCmd: p.cmd, outDir: out, timeoutMs: 90000 });
  assert.deepEqual(r.failures, []);
  assert.equal(r.ok, true);
  assert.equal(r.cleanup_ok, true);
  assert.equal(r.screenshots.length, 4);
  for (const s of r.screenshots) validatePngBuffer(fs.readFileSync(s.path), { label: s.name });
});

test('LIVE: broken custom page (collapsed canvas + console.error) fails on both', { skip: !LIVE }, async () => {
  const p = livePage('broken', '<!doctype html><style>.canvas{width:0}</style><main class="canvas"><button>x</button></main><script>console.error("boom")</script>');
  const r = await verifyUi({ targetDir: p.dir, uiUrl: p.url, uiCmd: p.cmd, outDir: tmp(), noScreenshots: true, timeoutMs: 90000 });
  assert.equal(r.ok, false);
  assert.ok(failed(r, /console\.error: boom/));
  assert.ok(failed(r, /width >= 320/));
});

test('LIVE: external redirect is blocked by the browser-stage interceptor (readiness probe passes first)', { skip: !LIVE }, async () => {
  const p = livePage('redir', '<!doctype html><title>r</title><main class="canvas"><h1>x</h1></main><script>fetch("/redirect").catch(() => {})</script>');
  const r = await verifyUi({ targetDir: p.dir, uiUrl: p.url, uiCmd: p.cmd, outDir: tmp(), noScreenshots: true, timeoutMs: 90000 });
  assert.equal(r.ok, false);
  assert.ok(failed(r, /containment: blocked redirect from http:\/\/127\.0\.0\.1:\d+\/redirect to https:\/\/example\.com\//), JSON.stringify(r.failures));
  assert.equal(r.cleanup_ok, true);
});

test('LIVE: vertically clipped button is caught in a real browser', { skip: !LIVE }, async () => {
  const p = livePage('vclip', '<!doctype html><title>v</title><main class="canvas"><div style="height:20px;overflow:hidden"><button style="height:40px">Go</button></div></main>');
  const r = await verifyUi({ targetDir: p.dir, uiUrl: p.url, uiCmd: p.cmd, outDir: tmp(), noScreenshots: true, timeoutMs: 90000 });
  assert.equal(r.ok, false);
  assert.ok(failed(r, /no clipped buttons/), JSON.stringify(r.failures));
});

test('LIVE: real candidate Project 000 Studio is verified against the fixture', { skip: !LIVE }, async () => {
  const r = await verifyUi({ targetDir: ROOT, outDir: tmp(), timeoutMs: 120000 });
  assert.equal(r.mode, 'studio');
  assert.equal(r.candidate_studio, true);
  assert.equal(r.cleanup_ok, true);
  for (const name of ['studio loaded Mother Hub', 'hub/light: Mother Hub badges & controls contrast >= 4.5:1', 'hub/dark: Mother Hub badges & controls contrast >= 4.5:1', 'studio loaded fixture data']) {
    assert.ok(r.checks.some((c) => c.name === name && c.ok), name);
  }
  const passed = (re) => r.checks.some((c) => re.test(c.name) && c.ok);
  assert.ok(passed(/left rail (open → closed|closed → open)/), 'rail control transition verified');
  assert.ok(passed(/inspector (open → closed|closed → open)/), 'inspector control transition verified');
  assert.ok(passed(/theme light → dark/), 'theme toggle verified');
  // PR-B2: the polished Studio passes the whole gate — every tab, both widths, both themes, sidebars open and closed.
  assert.deepEqual(r.failures, []);
  assert.equal(r.ok, true);
  assert.equal(r.completed, true);
  assert.equal(r.screenshots.length, 4);
  for (const s of r.screenshots) validatePngBuffer(fs.readFileSync(s.path), { label: s.name });
  assertAllTabsVerified(r);
  // Real browser at 842px: the actual gear probe ran against real geometry (zero overflow), not a mocked answer.
  assert.ok(r.checks.some((c) => c.name === 'intermediate/light: tab board: no horizontal overflow' && c.ok));
  assertInspectorAndControlRoomVerified(r);
  assertMergeGuardsVerified(r);
  for (const theme of ['light', 'dark']) {
    assert.ok(passed(new RegExp(`^desktop/${theme}: tab health with left rail closed: [.#]canvas visible with width >= 320$`)), `collapsed rail on a non-board tab (${theme})`);
    assert.ok(passed(new RegExp(`^desktop/${theme}: (left rail|inspector) closed: [.#]canvas visible with width >= 320$`)), `collapsed sidebar on the board (${theme})`);
  }
});
