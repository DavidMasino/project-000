// Mission Studio UI — one self-contained HTML page (CSS + ESM JS inline, zero external dependencies).
// XSS rule: API data is only ever placed via textContent / setAttribute on createElement(NS) nodes, never innerHTML.

const CSS = String.raw`
:root, [data-theme="light"] {
  --bg: #FFFFFF; --rail: #F8F9FA; --surface: #FFFFFF; --elevated: #F3F4F6; --border: #E5E7EB; --text: #111827; --muted: #6B7280;
  --accent: #1A56DB; --accent-fg: #FFFFFF; --ok: #059669; --warn: #D97706; --err: #DC2626;
  --soft: rgba(17,24,39,0.04); --shadow: 0 1px 2px rgba(17,24,39,0.05);
}
[data-theme="dark"] {
  --bg: #131314; --rail: #1B1B1C; --surface: #1E1F20; --elevated: #252628; --border: rgba(255,255,255,0.09); --text: #F5F5F7; --muted: #8E918F;
  --accent: #F5F5F7; --accent-fg: #131314; --ok: #34D399; --warn: #FBBF24; --err: #F87171;
  --soft: rgba(255,255,255,0.04); --shadow: none;
}
:root { --rail-w: 248px; --insp-w: 300px; }
[data-rail="closed"] { --rail-w: 0px; }
[data-insp="closed"] { --insp-w: 0px; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { margin: 0; height: 100%; }
body {
  background: var(--bg); color: var(--text); font: 14px/1.55 "Google Sans", -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased; transition: background 150ms ease, color 150ms ease;
}
.mono, code, pre { font-family: "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; font-size: 12.5px; }
.num { font-variant-numeric: tabular-nums; }
.small { font-size: 12.5px; }
svg.ico { width: 16px; height: 16px; flex: none; }
button, a.btn, input { font: inherit; color: inherit; }
button, a.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 8px; border: 1px solid var(--border);
  background: var(--surface); cursor: pointer; text-decoration: none; transition: all 150ms ease; white-space: nowrap;
}
button:hover, a.btn:hover { background: var(--elevated); }
button:disabled { opacity: 0.45; cursor: not-allowed; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-fg); font-weight: 600; }
.btn.primary:hover { filter: brightness(1.08); background: var(--accent); color: var(--accent-fg); }
.icon-btn { padding: 6px; border: none; background: transparent; color: var(--muted); }
.icon-btn:hover { color: var(--text); }
.field {
  min-width: 0; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); font-size: 13px;
}
.field:focus { outline: none; border-color: var(--accent); }
.app { display: grid; grid-template-rows: 56px 1fr; height: 100vh; }
.top { display: flex; align-items: center; gap: 10px; padding: 0 14px; border-bottom: 1px solid var(--border); background: var(--bg); }
.brand { font-weight: 600; letter-spacing: -0.01em; display: flex; align-items: center; gap: 8px; white-space: nowrap; }
.brand .mark { width: 20px; height: 20px; border-radius: 6px; background: var(--text); }
.brand .sub { color: var(--muted); font-weight: 500; }
.top .title { margin-left: 12px; font-weight: 600; display: flex; align-items: center; gap: 8px; min-width: 0; }
.top .title span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
.badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
  border: 1px solid var(--border); color: var(--muted); background: var(--soft); white-space: nowrap;
}
.badge.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, transparent); background: color-mix(in srgb, var(--ok) 10%, transparent); }
.badge.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 35%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); }
.badge.err { color: var(--err); border-color: color-mix(in srgb, var(--err) 35%, transparent); background: color-mix(in srgb, var(--err) 10%, transparent); }
button.badge { cursor: pointer; padding: 1px 8px; }
.pill { border-radius: 999px; padding: 5px 12px; font-size: 12.5px; }
.pill[aria-pressed="true"] { border-color: var(--text); background: var(--elevated); }
.pill.update { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); background: color-mix(in srgb, var(--ok) 10%, transparent); font-weight: 600; }
.menu { display: none; }
.body { display: grid; grid-template-columns: var(--rail-w) minmax(0, 1fr) var(--insp-w); min-height: 0; transition: grid-template-columns 150ms ease; }
.rail { background: var(--rail); border-right: 1px solid var(--border); padding: 16px 10px; overflow-y: auto; min-width: 0; }
[data-rail="closed"] .rail, [data-insp="closed"] .insp { display: none; }
.rail h4, .insp h4 { margin: 0 0 8px; padding: 0 8px; font-size: 11px; letter-spacing: 0.08em; color: var(--muted); font-weight: 650; }
.plist, .tabs { list-style: none; margin: 0 0 20px; padding: 0; }
.pitem, .tab {
  display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 999px; cursor: pointer; transition: background 150ms ease;
  color: var(--text);
}
.pitem:hover, .tab:hover { background: var(--elevated); }
.pitem.active, .tab.active { background: color-mix(in srgb, var(--accent) 12%, transparent); font-weight: 600; }
[data-theme="dark"] .pitem.active, [data-theme="dark"] .tab.active { background: var(--elevated); }
.pitem .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pitem .rm { opacity: 0; padding: 0 6px; border: none; background: transparent; color: var(--muted); font-size: 15px; }
.pitem:hover .rm { opacity: 1; }
.pitem .rm:hover { color: var(--err); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); opacity: 0.5; flex: none; }
.dot.green { background: var(--ok); opacity: 1; }
.dot.amber { background: var(--warn); opacity: 1; }
.addform { display: flex; gap: 6px; padding: 4px 4px 0; margin-bottom: 18px; }
.addform input { flex: 1; min-width: 0; padding: 6px 9px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); font-size: 12.5px; }
.addform input:focus { outline: none; border-color: var(--accent); }
.addform button { padding: 6px 9px; font-size: 12.5px; }
.canvas { overflow-y: auto; padding: 26px 32px 48px; min-width: 0; }
.canvas h2 { margin: 0 0 4px; font-size: 20px; letter-spacing: -0.015em; font-weight: 600; }
.canvas .lede { margin: 0 0 20px; color: var(--muted); }
.metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 20px; }
.metric { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.metric .k { color: var(--muted); font-size: 12.5px; white-space: nowrap; }
.metric .v { font-size: 26px; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.metric.ok .v { color: var(--ok); } .metric.warn .v { color: var(--warn); } .metric.info .v { color: var(--text); }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; margin-bottom: 20px; }
.panel .metrics { margin: 12px 0; }
.phead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.gears { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 12px; }
.gear {
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; border-radius: 12px; text-align: left;
  white-space: normal; background: var(--bg);
}
.gear.sel { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: var(--elevated); }
.gear .gname { font-weight: 600; white-space: nowrap; }
.gear .gdesc { color: var(--muted); font-size: 12.5px; }
.controls { display: flex; align-items: center; gap: 10px; flex-wrap: nowrap; }
.controls .branch { flex: 1 1 220px; }
.controls .dev-only.field { flex: 0 1 140px; }
.toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; white-space: nowrap; cursor: pointer; }
.toggle.subtle { color: var(--muted); }
.steps { list-style: none; display: flex; gap: 6px; margin: 14px 0 0; padding: 0; flex-wrap: wrap; }
.step {
  flex: 1 1 0; min-width: 110px; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 10px;
  border: 1px solid var(--border); color: var(--muted); font-size: 12.5px; white-space: nowrap;
}
.step .n {
  width: 20px; height: 20px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 11px;
  font-weight: 700; border: 1px solid var(--border); flex: none;
}
.step.done { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, transparent); }
.step.done .n { background: var(--ok); color: var(--bg); border-color: var(--ok); }
.step.active { color: var(--text); border-color: var(--accent); font-weight: 600; }
.step.active .n { border-color: var(--accent); animation: pulse 1.2s ease-in-out infinite; }
.step.failed { color: var(--err); border-color: color-mix(in srgb, var(--err) 45%, transparent); }
.step.failed .n { background: var(--err); color: var(--bg); border-color: var(--err); }
@keyframes pulse { 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent); } }
.jobmeta { display: flex; align-items: center; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
.cards { display: grid; gap: 12px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; border-left: 3px solid var(--border); }
.card.ok { border-left-color: var(--ok); } .card.warn { border-left-color: var(--warn); }
.card .head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.card .ctitle { font-weight: 600; font-size: 15px; margin: 8px 0 4px; }
.card .meta, .meta { color: var(--muted); font-size: 12.5px; }
.card .issue { margin: 8px 0 0; }
.learn { display: grid; grid-template-columns: 120px 1fr; gap: 6px 14px; margin: 12px 0 4px; padding: 12px 14px; border-radius: 10px; background: var(--elevated); }
.learn dt { color: var(--muted); font-size: 12.5px; font-weight: 600; }
.learn dd { margin: 0; }
.card .foot { display: flex; align-items: center; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
details { margin-top: 10px; }
summary { cursor: pointer; color: var(--muted); font-size: 13px; }
pre {
  white-space: pre-wrap; word-break: break-word; background: var(--elevated); border: 1px solid var(--border); border-radius: 10px;
  padding: 12px 14px; margin: 8px 0 0; max-height: 360px; overflow: auto;
}
.empty { padding: 32px; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 14px; }
.list { display: grid; gap: 8px; }
.row { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.row .grow, .grow { flex: 1; min-width: 0; }
.row .fix { color: var(--muted); font-size: 12.5px; }
.cmd { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.cmd code { flex: 1; padding: 7px 10px; border-radius: 8px; background: var(--elevated); border: 1px solid var(--border); }
.bar { height: 8px; border-radius: 999px; background: var(--elevated); overflow: hidden; margin-top: 12px; }
.bar span { display: block; height: 100%; background: var(--ok); border-radius: 999px; transition: width 150ms ease; }
.nslabel { display: flex; align-items: center; gap: 10px; }
.nslabel .field { flex: 1; }
.weeks { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; margin-bottom: 20px; }
.week { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.week.now { border-color: color-mix(in srgb, var(--ok) 40%, var(--border)); }
.items { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.item { display: flex; align-items: center; gap: 6px; padding: 6px 6px; border-radius: 8px; font-size: 13px; }
.item:hover { background: var(--elevated); }
.item.done .grow { color: var(--muted); text-decoration: line-through; }
.mini { padding: 2px 7px; font-size: 11.5px; border-radius: 6px; color: var(--muted); opacity: 0; }
.item:hover .mini, .mini:focus { opacity: 1; }
.mini.rm:hover { color: var(--err); }
.addrow { display: flex; gap: 6px; margin-top: auto; }
.addrow .field { flex: 1; }
.wins { margin: 4px 0 0; padding-left: 18px; }
.wb { display: flex; gap: 18px; align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 22px; }
.wb .icon { width: 52px; height: 64px; border-radius: 8px; background: var(--elevated); border: 1px solid var(--border); flex: none; }
.wb .actions { display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
.rel { padding: 10px 0; border-top: 1px solid var(--border); }
.rel ul { margin: 6px 0 0; padding-left: 18px; color: var(--muted); }
.insp { background: var(--rail); border-left: 1px solid var(--border); padding: 16px 14px; overflow-y: auto; min-width: 0; }
.insp section { margin-bottom: 20px; }
.insp p { margin: 0 8px; color: var(--text); }
.insp .muted, .muted { color: var(--muted); }
.insp .stack { display: grid; gap: 8px; padding: 0 8px; }
.insp .stack > * { justify-content: center; }
.osbox { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 8px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); }
.osbox.upd { border-color: color-mix(in srgb, var(--ok) 45%, transparent); }
.crew { display: grid; gap: 6px; padding: 0 8px; }
.crew div { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
.crew .muted { text-align: right; }
.note { margin: 10px 0 0; padding: 10px 12px; border-radius: 10px; background: var(--elevated); color: var(--muted); font-size: 12.5px; }
.note.warn { color: var(--warn); }
.insp .note { margin: 10px 8px 0; }
.toast {
  position: fixed; right: 20px; bottom: 20px; max-width: 420px; padding: 12px 16px; border-radius: 12px; background: var(--surface);
  border: 1px solid var(--border); box-shadow: 0 8px 24px rgba(0,0,0,0.18); opacity: 0; transform: translateY(8px); transition: all 150ms ease; pointer-events: none;
}
.toast.show { opacity: 1; transform: none; pointer-events: auto; }
.toast.ok { border-left: 3px solid var(--ok); } .toast.err { border-left: 3px solid var(--err); }
.toast pre { max-height: 160px; }
[data-dev="false"] .dev-only { display: none !important; }
[data-dev="true"] .plain-only { display: none !important; }
@media (max-width: 1100px) {
  .body { grid-template-columns: var(--rail-w) minmax(0, 1fr); grid-auto-rows: min-content; overflow-y: auto; }
  .insp { grid-column: 2; border-left: none; border-top: 1px solid var(--border); }
  .canvas { overflow: visible; }
  .controls { flex-wrap: wrap; }
}
@media (max-width: 760px) {
  .menu { display: inline-flex; }
  .body { grid-template-columns: 1fr; }
  .rail { display: none; border-right: none; border-bottom: 1px solid var(--border); }
  .rail.open { display: block; }
  .insp { grid-column: 1; }
  .metrics, .gears { grid-template-columns: 1fr; }
  .top .title, .top .brand .sub, #toggle-rail { display: none; }
  .canvas { padding: 20px 16px 36px; }
}
`;

const HEAD_JS = String.raw`
(function () {
  var t = localStorage.getItem('p000-theme');
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  var d = document.documentElement;
  d.setAttribute('data-theme', t);
  d.setAttribute('data-dev', localStorage.getItem('p000-dev') === 'true' ? 'true' : 'false');
  d.setAttribute('data-rail', localStorage.getItem('p000-rail') === 'closed' ? 'closed' : 'open');
  d.setAttribute('data-insp', localStorage.getItem('p000-insp') === 'closed' ? 'closed' : 'open');
})();
`;

const APP_JS = String.raw`
const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const TABS = ['board', 'cycles', 'queue', 'workbooks', 'setup'];
const S = {
  projects: [], activeId: localStorage.getItem('p000-project'), state: null, job: null, focus: null,
  tab: TABS.includes(localStorage.getItem('p000-tab')) ? localStorage.getItem('p000-tab') : 'board',
  gear: ['single', 'queue', 'mission'].includes(localStorage.getItem('p000-gear')) ? localStorage.getItem('p000-gear') : 'single',
  launch: { branch: '', pr: false, dryRun: false, modelBuild: '', modelReview: '' },
};

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = String(v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

// Crisp 16px stroke icons built node-by-node (no markup strings).
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgIcon(paths) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['class', 'ico'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}
const ICONS = {
  board: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'],
  cycles: ['M3 5h18v16H3z', 'M16 3v4', 'M8 3v4', 'M3 10h18'],
  queue: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  workbooks: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'],
  setup: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  railToggle: ['M3 3h18v18H3z', 'M9 3v18'],
  inspToggle: ['M3 3h18v18H3z', 'M15 3v18'],
  refresh: ['M21 12a9 9 0 1 1-3-6.7L21 8', 'M21 3v5h-5'],
};

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (method !== 'GET') opts.headers['X-Project000-Studio'] = '1';
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}
const projUrl = (id, action) => '/api/projects/' + encodeURIComponent(id) + '/' + action;

let toastTimer;
function toast(kind, title, detail) {
  const t = $('#toast');
  t.replaceChildren(h('strong', { text: title }), detail ? h('pre', { class: 'mono', text: detail }) : null);
  t.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + kind; }, kind === 'err' ? 9000 : 5000);
}

const PAUSED = new Set(['DRY_RUN', 'STOPPED', 'SKIPPED', 'STASHED', 'PAUSED']);
function verdictLabel(v) {
  if (v === 'PASS') return { text: 'Ready to Merge', kind: 'ok' };
  if (!v) return { text: 'No runs yet', kind: '' };
  if (PAUSED.has(v)) return { text: 'Paused', kind: '' };
  return { text: 'Needs Your Eye', kind: 'warn' };
}
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
const plain = (s) => String(s || '').replace(/\*\*|\x60/g, '');
function ago(ts) {
  const t = Date.parse(ts);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return new Date(t).toLocaleDateString();
}
function dur(ms) {
  if (typeof ms !== 'number') return '';
  return ms < 60000 ? Math.round(ms / 1000) + 's' : Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's';
}
function humanTitle(r) {
  const b = typeof r.brief === 'string' ? r.brief.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim() : '';
  if (b && !/^(builder|brief)$/i.test(b)) return b.charAt(0).toUpperCase() + b.slice(1);
  const what = typeof r.learning?.what === 'string' ? r.learning.what.trim() : '';
  if (what) return what.length > 90 ? what.slice(0, 87).trimEnd() + '…' : what;
  return r.verdict === 'PASS' ? 'Completed task' : 'Builder run';
}
function copyBtn(text) {
  return h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(text).then(() => toast('ok', 'Copied', text)) }, 'Copy');
}
function cmdRow(text) { return h('div', { class: 'cmd dev-only' }, h('code', { text }), copyBtn(text)); }
function goTab(tab) { S.tab = tab; localStorage.setItem('p000-tab', tab); renderTabs(); renderCanvas(); }

// ── Rail ──
function renderProjects() {
  const list = $('#plist');
  list.replaceChildren(...S.projects.map((p) => {
    const dot = p.lastVerdict === 'PASS' ? 'green' : p.lastVerdict ? 'amber' : '';
    return h('li', { class: 'pitem' + (p.id === S.activeId ? ' active' : ''), title: p.path, onclick: () => selectProject(p.id) },
      h('span', { class: 'dot ' + dot }),
      h('span', { class: 'name', text: p.name }),
      p.osUpdate?.updateAvailable ? h('span', { class: 'badge ok', text: 'Update', title: 'Project 000 v' + p.osUpdate.cliVersion + ' is available' }) : null,
      h('span', { class: 'badge num', text: String(p.runCount), title: 'runs logged' }),
      h('button', { class: 'rm', title: 'Remove from Studio (files stay on disk)', 'aria-label': 'Remove ' + p.name, onclick: (e) => { e.stopPropagation(); removeProject(p); } }, '×'));
  }));
  if (!S.projects.length) list.append(h('li', { class: 'muted', style: 'padding:6px 8px;font-size:12.5px', text: 'No projects yet — add one below.' }));
}
function renderTabs() {
  for (const el of document.querySelectorAll('.tab')) el.classList.toggle('active', el.dataset.tab === S.tab);
}

// ── Mission Board ──
function metric(k, v, kind) { return h('div', { class: 'metric ' + kind }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: String(v) })); }

function learnCard(card) {
  if (!card) return null;
  const rows = [['What changed', card.what], ['How it works', card.how], ['Why it matters', card.why], ['Watch out for', card.watch]];
  return h('dl', { class: 'learn' }, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v || '—' })]));
}

function runCard(r) {
  const lab = verdictLabel(r.verdict);
  const pass = r.verdict === 'PASS';
  const pr = safeUrl(r.pr_url);
  const models = (r.model_build || 'default') + ' / ' + (r.model_review || 'default');
  return h('article', { class: 'card ' + (lab.kind || '') },
    h('div', { class: 'head' },
      h('span', { class: 'badge ' + lab.kind, text: lab.text }),
      h('span', { class: 'badge mono dev-only', text: String(r.verdict || '-') }),
      h('span', { class: 'meta', text: [ago(r.timestamp), dur(r.duration_ms)].filter(Boolean).join(' · ') })),
    h('div', { class: 'ctitle', text: humanTitle(r) }),
    h('div', { class: 'meta mono dev-only', text: [r.branch, 'rounds ' + (r.rounds ?? '-') + '/' + (r.max_rounds ?? '-'), 'models ' + models, 'sandbox ' + (r.sandbox || '-'), r.queue_id ? 'queue ' + r.queue_id : null, r.pr_url ? 'PR ' + r.pr_url : null].filter(Boolean).join('  ·  ') }),
    !pass && r.issue ? h('p', { class: 'issue', text: r.issue }) : null,
    learnCard(r.learning),
    !pass && r.last_blockers ? h('details', { class: 'dev-only' }, h('summary', { text: 'View saved blockers' }), h('pre', { class: 'mono', text: r.last_blockers })) : null,
    pr ? h('div', { class: 'foot' }, h('span', { class: 'spacer' }), h('a', { class: 'btn primary', href: pr, target: '_blank', rel: 'noopener noreferrer' }, 'Open PR ↗')) : null);
}

const GEARS = [
  { id: 'single', n: 1, name: 'Gear 1 · Single Run', desc: '1 focused task → 1 branch → 1 reviewed PR' },
  { id: 'queue', n: 2, name: 'Gear 2 · Independent Queue', desc: 'Unrelated tasks off main; 1 fail never blocks the rest' },
  { id: 'mission', n: 3, name: 'Gear 3 · Linked Mission', desc: 'Dependent steps A → B → C stacked on 1 branch' },
];
const STEPS = [['sync', 'Sync main'], ['build', 'Claude Build'], ['tests', 'Tests (srt)'], ['review', 'Codex Review'], ['done', 'PR Ready']];
const STAGE_RE = [[/^SYNC\b/, 'sync'], [/^BUILD\b/, 'build'], [/^(?:PASS|FAIL)\s+(?:project000 check|test cmd)/, 'tests'], [/^REVIEW\b/, 'review']];

// Furthest step reached; for a failed job, inferred from the log so the failing step lights red.
function reachedStage(job) {
  if (job.stage !== 'failed') return job.stage;
  let s = 'sync';
  for (const l of job.logTail || []) for (const [re, k] of STAGE_RE) if (re.test(l)) s = k;
  return s;
}

function jobView(job) {
  if (!job) return [h('div', { class: 'note', text: 'No run launched from Studio yet. Pick a gear, then press Run.' })];
  const at = STEPS.findIndex(([k]) => k === reachedStage(job));
  const steps = h('ol', { class: 'steps' }, STEPS.map(([, label], i) => {
    const cls = job.status === 'done' || i < at ? 'done' : i === at ? (job.status === 'failed' ? 'failed' : 'active') : '';
    return h('li', { class: 'step ' + cls }, h('span', { class: 'n', text: cls === 'done' ? '✓' : cls === 'failed' ? '!' : String(i + 1) }), h('span', { text: label }));
  }));
  const label = job.status === 'running' ? { t: 'Running', k: '' }
    : job.status === 'done' ? { t: job.dryRun ? 'Dry Run Plan Checked' : 'Finished', k: 'ok' }
    : job.cancelled ? { t: 'Stopped', k: 'warn' } : { t: 'Needs Your Eye', k: 'warn' };
  const gear = GEARS.find((g) => g.id === job.mode);
  return [
    steps,
    h('div', { class: 'jobmeta' },
      h('span', { class: 'badge ' + label.k, text: label.t }),
      h('span', { class: 'meta', text: (gear ? gear.name : job.mode) + (job.dryRun ? ' · Dry Run' : '') + ' · started ' + ago(job.startedAt) }),
      h('span', { class: 'meta mono dev-only', text: (job.branch || '') + (job.exitCode !== null && job.exitCode !== undefined ? '  ·  exit ' + job.exitCode : '') })),
    job.logTail?.length ? h('details', { class: 'dev-only' }, h('summary', { text: 'Raw output' }), h('pre', { class: 'mono', text: job.logTail.join('\n') })) : null,
  ];
}

function launchPanel(st) {
  const g = GEARS.find((x) => x.id === S.gear) || GEARS[0];
  const L = S.launch;
  const running = S.job?.status === 'running';
  const needsBrief = g.id === 'single' && !st.project.hasBuilderBrief;
  const field = (key, attrs) => h('input', { class: 'field', value: L[key], oninput: (e) => { L[key] = e.target.value; }, ...attrs });
  const check = (key, label, cls) => h('label', { class: 'toggle ' + (cls || '') }, h('input', { type: 'checkbox', checked: L[key], onchange: (e) => { L[key] = e.target.checked; } }), h('span', { text: label }));
  return h('section', { class: 'panel' },
    h('div', { class: 'phead' }, h('strong', { text: 'Launch Engine' }), h('span', { class: 'muted small', text: 'Runs on this machine · Single-Pass Review · Max 2 Attempts' })),
    h('div', { class: 'gears' }, GEARS.map((x) => h('button', {
      class: 'gear' + (x.id === g.id ? ' sel' : ''), 'aria-pressed': x.id === g.id ? 'true' : 'false',
      onclick: () => { S.gear = x.id; localStorage.setItem('p000-gear', x.id); renderCanvas(); },
    }, h('span', { class: 'gname', text: x.name }), h('span', { class: 'gdesc', text: x.desc })))),
    h('div', { class: 'controls' },
      g.id !== 'queue' ? field('branch', { class: 'field branch mono', placeholder: g.id === 'single' ? 'feat/my-task' : 'feat/my-mission', 'aria-label': 'Branch name', maxlength: '200' }) : null,
      check('pr', 'Open PR on PASS'),
      check('dryRun', 'Dry Run', 'subtle'),
      field('modelBuild', { class: 'field dev-only mono', placeholder: 'build model', 'aria-label': 'Build model override', maxlength: '120' }),
      field('modelReview', { class: 'field dev-only mono', placeholder: 'review model', 'aria-label': 'Review model override', maxlength: '120' }),
      h('span', { class: 'spacer' }),
      h('button', { id: 'stopbtn', class: 'btn', hidden: !running, onclick: doStop }, 'Stop'),
      h('button', { id: 'runbtn', class: 'btn primary', disabled: running || needsBrief, onclick: doLaunch }, '▶ Run Gear ' + g.n)),
    needsBrief ? h('div', { class: 'note warn', text: 'Gear 1 needs an approved brief first — ask your Architect to write .handoff/builder.md.' }) : null,
    g.id !== 'single' && !st.queue.pending.length ? h('div', { class: 'note', text: 'No briefs queued yet — drop approved briefs into .handoff/queue/ first.' }) : null,
    h('div', { id: 'jobpanel' }, jobView(S.job)));
}

function renderBoard(st) {
  const latest = new Map();
  for (const r of st.runs) { const k = r.branch || r.timestamp; if (!latest.has(k)) latest.set(k, r); }
  const tops = [...latest.values()];
  const ready = tops.filter((r) => r.verdict === 'PASS').length;
  const eye = tops.filter((r) => r.verdict && r.verdict !== 'PASS' && !PAUSED.has(r.verdict)).length;
  return [
    h('h2', { text: 'Mission Board' }),
    h('p', { class: 'lede', text: 'Your morning coffee view: what shipped, what needs you, and what to launch next.' }),
    h('div', { class: 'metrics' }, metric('Ready to Merge', ready, 'ok'), metric('Needs Your Eye', eye, 'warn'), metric('Queued Next', st.queue.pending.length, 'info')),
    launchPanel(st),
    st.runs.length
      ? h('div', { class: 'cards' }, st.runs.map(runCard))
      : h('div', { class: 'empty', text: 'No runs yet. When the Builder finishes a task, its Learning Card lands here.' }),
  ];
}

// ── Cycles & Weeks ──
const newId = () => 'o-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
async function saveCycles(c) {
  const id = S.activeId;
  S.state.cycles = c;
  renderCanvas();
  try {
    const r = await api('PUT', projUrl(id, 'cycles'), c);
    if (id === S.activeId && S.state) S.state.cycles = r.cycles;
  } catch (err) {
    toast('err', 'Could not save cycle', err.message);
    await loadState();
  }
}
function mutate(fn) {
  const c = JSON.parse(JSON.stringify(S.state.cycles));
  if (fn(c) === false) return;
  saveCycles(c);
}

function weekCard(c, w, wi) {
  const last = c.weeks.length - 1;
  const move = (ii, dir) => mutate((x) => {
    const to = x.weeks[wi + dir];
    if (!to) return false;
    if (to.items.length >= 30) { toast('err', 'That week is full', 'Max 30 outcomes per week.'); return false; }
    to.items.push(...x.weeks[wi].items.splice(ii, 1));
  });
  const input = h('input', { class: 'field', id: 'add-' + w.id, maxlength: '160', placeholder: '+ Add outcome', 'aria-label': 'Add outcome to ' + w.label });
  const add = (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (!t) return;
    if (w.items.length >= 30) return toast('err', 'That week is full', 'Max 30 outcomes per week.');
    S.focus = input.id;
    mutate((x) => { x.weeks[wi].items.push({ id: newId(), title: t, done: false }); });
  };
  const doneN = w.items.filter((i) => i.done).length;
  return h('section', { class: 'week' + (wi === 0 ? ' now' : '') },
    h('div', { class: 'phead' }, h('strong', { text: w.label }), wi === 0 ? h('span', { class: 'badge ok', text: 'This Week' }) : null,
      h('span', { class: 'spacer' }), h('span', { class: 'muted num small', text: doneN + '/' + w.items.length })),
    w.items.length
      ? h('ul', { class: 'items' }, w.items.map((it, ii) => h('li', { class: 'item' + (it.done ? ' done' : '') },
          h('input', { type: 'checkbox', checked: it.done, 'aria-label': 'Done: ' + it.title, onchange: () => mutate((x) => { x.weeks[wi].items[ii].done = !it.done; }) }),
          h('span', { class: 'grow', text: it.title }),
          wi > 0 ? h('button', { class: 'mini', title: 'Pull forward to ' + c.weeks[wi - 1].label, onclick: () => move(ii, -1) }, '← Pull') : null,
          wi < last ? h('button', { class: 'mini', title: 'Roll to ' + c.weeks[wi + 1].label, onclick: () => move(ii, 1) }, 'Roll →') : null,
          h('button', { class: 'mini rm', title: 'Delete outcome', 'aria-label': 'Delete ' + it.title, onclick: () => mutate((x) => { x.weeks[wi].items.splice(ii, 1); }) }, '×'))))
      : h('div', { class: 'muted small', text: 'No outcomes yet.' }),
    h('form', { class: 'addrow', onsubmit: add }, input, h('button', { type: 'submit', class: 'btn' }, 'Add')));
}

function reviewPanel(wr) {
  return h('section', { class: 'panel' },
    h('div', { class: 'phead' }, h('strong', { text: 'Weekly Review' }), h('span', { class: 'badge', text: 'Auto-Built from Receipts' }),
      h('span', { class: 'spacer' }), h('span', { class: 'muted small', text: 'Last ' + wr.windowDays + ' days · ' + wr.totalRuns + ' runs' })),
    h('div', { class: 'metrics' },
      metric('Merged / Passed', wr.passCount, 'ok'),
      metric('Attempt-1 Pass Rate', wr.attempt1PassRate === null ? '—' : wr.attempt1PassRate + '%', 'info'),
      metric('Needs Attention', wr.failCount, 'warn')),
    wr.recentWins.length
      ? [h('div', { class: 'muted small', text: 'Recent wins' }), h('ul', { class: 'wins' }, wr.recentWins.map((w) => h('li', { text: w })))]
      : h('div', { class: 'muted small', text: 'No wins logged yet — they appear here after your first PASS.' }));
}

function renderCycles(st) {
  const c = st.cycles;
  const all = c.weeks.flatMap((w) => w.items);
  const done = all.filter((i) => i.done).length;
  const pct = all.length ? Math.round((done / all.length) * 100) : 0;
  const ns = h('input', { class: 'field', value: c.northStar, maxlength: '300', placeholder: 'What does winning this cycle look like?', 'aria-label': 'North Star' });
  ns.addEventListener('change', () => mutate((x) => { if (x.northStar === ns.value.trim()) return false; x.northStar = ns.value.trim(); }));
  return [
    h('h2', { text: 'Cycles & Weeks' }),
    h('p', { class: 'lede', text: 'Your 10-minute morning bridge briefing: the active cycle, this week, and what rolls forward.' }),
    h('section', { class: 'panel' },
      h('div', { class: 'phead' }, h('strong', { text: c.cycleTitle }), h('span', { class: 'spacer' }), h('span', { class: 'muted num small', text: done + ' / ' + all.length + ' outcomes done' })),
      h('label', { class: 'nslabel' }, h('span', { class: 'muted small', text: 'North Star' }), ns),
      h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { style: 'width:' + pct + '%' }))),
    h('div', { class: 'weeks' }, c.weeks.map((w, wi) => weekCard(c, w, wi))),
    reviewPanel(st.weeklyReview),
  ];
}

// ── Queue / Workbooks / Setup & Updates ──
function renderQueue(st) {
  const q = st.queue;
  return [
    h('h2', { text: 'Queue' }),
    h('p', { class: 'lede', text: 'Briefs waiting for the next queue run, and the latest Morning Coffee Digest.' }),
    h('div', { class: 'metrics' }, metric('Waiting', q.pending.length, 'info'), metric('Finished', q.doneCount, 'ok'), metric('Set Aside', q.failedCount, 'warn')),
    q.pending.length
      ? h('div', { class: 'list' }, q.pending.map((b, i) => h('div', { class: 'row' },
          h('span', { class: 'badge num', text: String(i + 1) }),
          h('div', { class: 'grow' }, h('div', { text: b.title }), h('div', { class: 'meta mono dev-only muted', text: b.file + (b.branch ? '  →  ' + b.branch : '') })))))
      : h('div', { class: 'empty', text: 'Nothing queued. Drop approved briefs into .handoff/queue/ to line them up.' }),
    h('div', { style: 'margin-top:14px;display:flex;gap:10px;flex-wrap:wrap' },
      h('button', { class: 'btn primary', onclick: () => { S.gear = 'queue'; localStorage.setItem('p000-gear', 'queue'); goTab('board'); } }, '▶ Launch with Gear 2')),
    h('div', { style: 'margin-top:10px' }, cmdRow('project000 queue . --pr --on-fail stash'), cmdRow('project000 logs . --failures')),
    h('h3', { style: 'margin:26px 0 8px;font-size:15px', text: 'Latest Morning Coffee Digest' }),
    q.lastDigest ? h('pre', { class: 'mono', text: q.lastDigest }) : h('div', { class: 'empty', text: 'No digest yet — it appears after your first queue run.' }),
  ];
}

function wbHref(id, theme) { return '/api/projects/' + encodeURIComponent(id) + '/workbook?theme=' + theme; }

function renderWorkbooks(st) {
  const p = st.project;
  return [
    h('h2', { text: 'Workbooks' }),
    h('p', { class: 'lede', text: 'A fresh Word book compiled from WORKBOOK.md every time you click — nothing is saved to disk.' }),
    p.hasWorkbook
      ? h('div', { class: 'wb' }, h('div', { class: 'icon' }),
          h('div', {}, h('div', { style: 'font-weight:650;font-size:16px', text: p.name + ' Workbook' }),
            h('div', { class: 'muted', text: 'Executive white-paper style · cover, contents, diagrams' }),
            h('div', { class: 'actions' },
              h('a', { class: 'btn primary', href: wbHref(p.id, 'light'), download: '' }, 'Download Light Word Book (.docx)'),
              h('a', { class: 'btn', href: wbHref(p.id, 'dark'), download: '' }, 'Download Dark Word Book (.docx)'))))
      : h('div', { class: 'empty', text: 'This project has no WORKBOOK.md yet.' }),
  ];
}

const SCOPE_LABEL = { engine: 'Live automatically', templates: 'Optional template update', both: 'Engine + templates' };
function osPanel(u) {
  if (!u) return null;
  const vers = h('div', { class: 'muted small', text: 'This project: ' + (u.repoVersion ? 'v' + u.repoVersion : 'unknown') + '  ·  Project 000 CLI: v' + u.cliVersion });
  if (!u.updateAvailable) {
    return h('section', { class: 'panel' },
      h('div', { class: 'phead' }, h('strong', { text: 'OS Updates' }), h('span', { class: 'badge' + (u.repoVersion ? ' ok' : ''), text: u.repoVersion ? 'Up to date' : 'Version not stamped' })), vers);
  }
  const n = u.pendingReleases.length;
  return h('section', { class: 'panel' },
    h('div', { class: 'phead' }, h('strong', { text: 'OS Update Available' }), h('span', { class: 'badge ok', text: n + ' new release' + (n === 1 ? '' : 's') })),
    vers,
    u.pendingReleases.map((r) => h('div', { class: 'rel' },
      h('div', {}, h('strong', { text: 'v' + r.version + ' · ' + r.title }), ' ', h('span', { class: 'badge', text: SCOPE_LABEL[r.scope] || r.scope })),
      h('ul', {}, r.highlights.map((x) => h('li', { text: x }))))),
    h('div', { class: 'note', text: 'Engine updates are already live through the CLI. Template updates are optional — nothing changes automatically.' }),
    cmdRow('project000 whats-new .'));
}

const CHECK_NAMES = { node: 'Node.js', git: 'Git', gh: 'GitHub', claude: 'Claude Code', codex: 'Codex', srt: 'Sandbox (srt)', project: 'Project Hygiene' };
function renderSetup(st) {
  const d = st.doctor;
  return [
    h('h2', { text: 'Setup & Updates' }),
    h('p', { class: 'lede', text: 'Project 000 OS updates for this project, plus live machine readiness from project000 doctor.' }),
    osPanel(st.project.osUpdate),
    h('div', { class: 'phead' }, h('strong', { text: 'Setup Check' }), h('span', { class: 'badge ' + (d.ok ? 'ok' : 'err'), text: d.ok ? 'Setup Ready' : 'Setup Needs Attention' })),
    h('div', { class: 'list' }, d.checks.map((c) => h('div', { class: 'row' },
      h('span', { class: 'badge ' + (c.status === 'PASS' ? 'ok' : c.status === 'WARN' ? 'warn' : 'err'), text: c.status === 'PASS' ? 'Ready' : c.status === 'WARN' ? 'Optional' : 'Required' }),
      h('div', { class: 'grow' },
        h('div', { style: 'font-weight:600', text: CHECK_NAMES[c.id] || c.id }),
        h('div', { class: 'fix mono dev-only', text: c.detail }),
        c.fix ? h('div', { class: 'fix', text: 'Fix: ' + c.fix }) : null)))),
    cmdRow('project000 doctor . --json'),
  ];
}

function renderCanvas() {
  const c = $('#canvas');
  const st = S.state;
  if (!st) {
    c.replaceChildren(h('div', { class: 'empty', text: S.projects.length ? 'Loading…' : 'Add a project folder on the left to open your cockpit.' }));
    return;
  }
  const view = { board: renderBoard, cycles: renderCycles, queue: renderQueue, workbooks: renderWorkbooks, setup: renderSetup }[S.tab] || renderBoard;
  c.replaceChildren(...view(st).flat().filter(Boolean));
  if (S.focus) { document.getElementById(S.focus)?.focus(); S.focus = null; }
}

// ── Inspector + top bar ──
function renderInspector() {
  const i = $('#insp');
  const st = S.state;
  const p = st?.project;
  const u = p?.osUpdate;
  $('#ptitle').textContent = p ? p.name : 'No project selected';
  $('#pver').textContent = p?.osVersion || '';
  $('#pver').hidden = !p?.osVersion;
  $('#pbranch').textContent = p?.branch ? p.branch + (p.headSha ? ' @ ' + p.headSha : '') + (p.dirtyCount ? ' · ' + p.dirtyCount + ' changed' : '') : '';
  $('#osupd').hidden = !u?.updateAvailable;
  $('#osupd').textContent = u?.updateAvailable ? 'OS Update · v' + u.cliVersion : '';
  if (!st) { i.replaceChildren(); return; }
  const srt = st.doctor.checks.find((c) => c.id === 'srt');
  const syncBtn = h('button', { class: 'btn primary', onclick: () => doSync(syncBtn) }, 'Sync Latest (Safe)');
  i.replaceChildren(
    h('section', {}, h('h4', { text: 'OS VERSION' }),
      h('div', { class: 'osbox' + (u?.updateAvailable ? ' upd' : '') },
        h('span', { class: 'num', text: u?.repoVersion ? 'v' + u.repoVersion : p.osVersion || 'Unknown' }),
        u?.updateAvailable
          ? h('button', { class: 'badge ok', onclick: () => goTab('setup'), text: 'Update → v' + u.cliVersion })
          : h('span', { class: 'badge' + (u?.repoVersion ? ' ok' : ''), text: u?.repoVersion ? 'Up to date' : 'Not stamped' }))),
    h('section', {}, h('h4', { text: 'COFFEE BRIEF' }), h('p', { text: plain(st.coffeeBrief) || 'No STATUS.md brief yet.' })),
    h('section', {}, h('h4', { text: 'ACTIVE TASK' }), h('p', { text: plain(st.activeTask) || 'No TASKS.md task yet.' })),
    h('section', {}, h('h4', { text: 'QUICK ACTIONS' }),
      h('div', { class: 'stack' }, syncBtn,
        h('div', { class: 'muted', style: 'font-size:12px;text-align:center', text: 'Downloads merged main and tidies old branches; stops safely if anything is unsaved.' }),
        h('code', { class: 'dev-only muted', style: 'text-align:center', text: 'project000 sync' }),
        p.hasWorkbook ? h('a', { class: 'btn', href: wbHref(p.id, 'light'), download: '' }, 'Download Light .docx') : null,
        p.hasWorkbook ? h('a', { class: 'btn', href: wbHref(p.id, 'dark'), download: '' }, 'Download Dark .docx') : null)),
    h('section', {}, h('h4', { text: '3-LLM CREW' }),
      h('div', { class: 'crew' },
        h('div', {}, h('span', { text: 'Architect' }), h('span', { class: 'muted', text: 'Antigravity Gemini' })),
        h('div', {}, h('span', { text: 'Builder' }), h('span', { class: 'muted', text: 'Claude Code' })),
        h('div', {}, h('span', { text: 'Reviewer' }), h('span', { class: 'muted', text: 'Codex (Single-Pass Review · Max 2 Attempts)' })),
        h('div', { class: 'dev-only' }, h('span', { text: 'build / review' }), h('span', { class: 'mono muted', text: (st.doctor.env.model_build || 'default') + ' / ' + (st.doctor.env.model_review || 'default') })),
        h('div', { class: 'dev-only' }, h('span', { text: 'sandbox' }), h('span', { class: 'mono muted', text: srt?.status === 'PASS' ? 'srt' : 'none (fallback)' })))));
}

// ── Launch engine ──
let pollTimer = null;
function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = S.job?.status === 'running' ? setTimeout(pollJob, 1200) : null;
}
function updateJob() {
  const box = $('#jobpanel');
  if (box) box.replaceChildren(...jobView(S.job).filter(Boolean));
  const running = S.job?.status === 'running';
  const run = $('#runbtn');
  const stop = $('#stopbtn');
  if (run) run.disabled = running || (S.gear === 'single' && !S.state?.project.hasBuilderBrief);
  if (stop) stop.hidden = !running;
}
async function pollJob() {
  const id = S.activeId;
  try {
    const r = await api('GET', projUrl(id, 'job'));
    if (id !== S.activeId) return;
    const wasRunning = S.job?.status === 'running';
    S.job = r.job;
    updateJob();
    if (wasRunning && S.job && S.job.status !== 'running') {
      const ok = S.job.status === 'done';
      toast(ok ? 'ok' : 'err', ok ? 'Run finished' : S.job.cancelled ? 'Run stopped' : 'Run needs your eye', (S.job.logTail || []).slice(-6).join('\n'));
      await loadState();
      return;
    }
  } catch {
    // transient: keep polling while the job is believed to be running
  }
  schedulePoll();
}
async function doLaunch() {
  const L = S.launch;
  const body = { mode: S.gear, pr: L.pr, dryRun: L.dryRun };
  if (S.gear !== 'queue') body.branch = L.branch.trim();
  if (L.modelBuild.trim()) body.modelBuild = L.modelBuild.trim();
  if (L.modelReview.trim()) body.modelReview = L.modelReview.trim();
  try {
    const r = await api('POST', projUrl(S.activeId, 'launch'), body);
    S.job = r.job;
    updateJob();
    toast('ok', (GEARS.find((g) => g.id === S.gear)?.name || 'Run') + ' launched', L.dryRun ? 'Dry Run: plan check only, nothing is changed.' : 'Watch the progress rail for live steps.');
    schedulePoll();
  } catch (err) { toast('err', 'Could not launch', err.message); }
}
async function doStop() {
  try {
    const r = await api('POST', projUrl(S.activeId, 'job/cancel'));
    S.job = r.job;
    updateJob();
    schedulePoll();
  } catch (err) { toast('err', 'Could not stop run', err.message); }
}

// ── Actions ──
async function loadProjects() {
  S.projects = (await api('GET', '/api/projects')).projects;
  if (!S.projects.some((p) => p.id === S.activeId)) S.activeId = S.projects[0]?.id || null;
  renderProjects();
}
async function loadState() {
  if (!S.activeId) { S.state = null; S.job = null; renderCanvas(); renderInspector(); return; }
  const id = S.activeId;
  try {
    const st = await api('GET', projUrl(id, 'state'));
    if (id === S.activeId) { S.state = st; S.job = st.job; }
  } catch (err) {
    S.state = null;
    toast('err', 'Could not load project', err.message);
  }
  renderCanvas();
  renderInspector();
  schedulePoll();
}
async function refresh() {
  try { await loadProjects(); } catch (err) { toast('err', 'Could not load projects', err.message); }
  await loadState();
}
async function selectProject(id) {
  S.activeId = id;
  localStorage.setItem('p000-project', id);
  S.state = null;
  S.job = null;
  clearTimeout(pollTimer);
  renderProjects();
  renderCanvas();
  await loadState();
}
async function removeProject(p) {
  if (!confirm('Remove "' + p.name + '" from Mission Studio?\nNo files are deleted.')) return;
  try {
    await api('DELETE', '/api/projects/' + encodeURIComponent(p.id));
    toast('ok', 'Removed ' + p.name, 'Files on disk were not touched.');
    await refresh();
  } catch (err) { toast('err', 'Could not remove project', err.message); }
}
async function doSync(btn) {
  btn.disabled = true;
  btn.textContent = 'Syncing…';
  try {
    const r = await api('POST', projUrl(S.activeId, 'sync'));
    toast(r.ok ? 'ok' : 'err', r.ok ? 'Synced — you are on the latest main' : 'Sync stopped safely', r.output);
  } catch (err) { toast('err', 'Sync failed', err.message); }
  await refresh();
}

$('#addform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#addpath');
  const value = input.value.trim();
  if (!value) return;
  try {
    const r = await api('POST', '/api/projects', { path: value });
    input.value = '';
    toast('ok', 'Added ' + r.project.name);
    await selectProject(r.project.id);
    await loadProjects();
  } catch (err) { toast('err', 'Could not add project', err.message); }
});
for (const el of document.querySelectorAll('.tab')) {
  el.prepend(svgIcon(ICONS[el.dataset.tab]));
  el.addEventListener('click', () => goTab(el.dataset.tab));
}
$('#toggle-rail').append(svgIcon(ICONS.railToggle));
$('#toggle-insp').append(svgIcon(ICONS.inspToggle));
$('#refresh').prepend(svgIcon(ICONS.refresh));
function syncToggles() {
  $('#devbtn').setAttribute('aria-pressed', root.dataset.dev === 'true' ? 'true' : 'false');
  $('#themebtn').textContent = root.dataset.theme === 'dark' ? 'Dark' : 'Day';
  $('#toggle-rail').setAttribute('aria-pressed', root.dataset.rail === 'open' ? 'true' : 'false');
  $('#toggle-insp').setAttribute('aria-pressed', root.dataset.insp === 'open' ? 'true' : 'false');
}
function flip(key, store, a, b) {
  root.dataset[key] = root.dataset[key] === a ? b : a;
  localStorage.setItem(store, root.dataset[key]);
  syncToggles();
}
$('#devbtn').addEventListener('click', () => flip('dev', 'p000-dev', 'true', 'false'));
$('#themebtn').addEventListener('click', () => flip('theme', 'p000-theme', 'dark', 'light'));
$('#toggle-rail').addEventListener('click', () => flip('rail', 'p000-rail', 'closed', 'open'));
$('#toggle-insp').addEventListener('click', () => flip('insp', 'p000-insp', 'closed', 'open'));
$('#osupd').addEventListener('click', () => goTab('setup'));
$('#refresh').addEventListener('click', refresh);
$('#menu').addEventListener('click', () => $('#rail').classList.toggle('open'));

syncToggles();
renderTabs();
refresh();
`;

export function renderStudioHtml() {
  return `<!doctype html>
<html lang="en" data-theme="light" data-dev="false" data-rail="open" data-insp="open">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Project 000 · Mission Studio</title>
<script>${HEAD_JS}</script>
<style>${CSS}</style>
</head>
<body>
<div class="app">
  <header class="top">
    <button id="menu" class="menu icon-btn" aria-label="Toggle projects">☰</button>
    <button id="toggle-rail" class="icon-btn" aria-label="Collapse or expand the left rail" title="Toggle left rail (p000-rail)"></button>
    <div class="brand"><span class="mark"></span>Project 000 <span class="sub">· Mission Studio</span></div>
    <div class="title"><span id="ptitle">Loading…</span><span id="pver" class="badge" hidden></span><span id="pbranch" class="badge mono dev-only"></span></div>
    <div class="spacer"></div>
    <button id="osupd" class="pill update" hidden title="Project 000 has upgraded — see Setup &amp; Updates"></button>
    <button id="devbtn" class="pill" aria-pressed="false" title="Show branches, models, and raw commands (p000-dev)">Developer View</button>
    <button id="themebtn" class="pill" title="Switch Day / Dark (data-theme)">Day</button>
    <button id="refresh" class="pill" title="Reload project data">Refresh</button>
    <button id="toggle-insp" class="icon-btn" aria-label="Collapse or expand the right inspector" title="Toggle inspector (p000-insp)"></button>
  </header>
  <div class="body">
    <nav class="rail" id="rail">
      <h4>PROJECTS</h4>
      <ul class="plist" id="plist"></ul>
      <form class="addform" id="addform" autocomplete="off">
        <input id="addpath" placeholder="/path/to/project" aria-label="Project folder path">
        <button type="submit">+ Add</button>
      </form>
      <h4>PLAN &amp; COMMAND</h4>
      <ul class="tabs">
        <li class="tab" data-tab="board">Mission Board</li>
        <li class="tab" data-tab="cycles">Cycles & Weeks</li>
        <li class="tab" data-tab="queue">Queue</li>
      </ul>
      <h4>DELIVER &amp; HEALTH</h4>
      <ul class="tabs">
        <li class="tab" data-tab="workbooks">Workbooks</li>
        <li class="tab" data-tab="setup">Setup & Updates</li>
      </ul>
    </nav>
    <main class="canvas" id="canvas"></main>
    <aside class="insp" id="insp"></aside>
  </div>
</div>
<div id="toast" class="toast" role="status" aria-live="polite"></div>
<script type="module">${APP_JS}</script>
</body>
</html>
`;
}
