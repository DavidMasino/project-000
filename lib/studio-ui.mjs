// Mission Studio UI — one self-contained HTML page (CSS + ESM JS inline, zero external dependencies).
// XSS rule: API data is only ever placed via textContent / setAttribute on createElement nodes, never innerHTML.

const CSS = String.raw`
:root, [data-theme="light"] {
  --bg: #F8FAFC; --surface: #FFFFFF; --rail: #F1F5F9; --border: #E2E8F0; --text: #0F172A; --muted: #64748B;
  --accent: #2563EB; --ok: #059669; --warn: #D97706; --err: #DC2626;
  --soft: rgba(15,23,42,0.04); --shadow: 0 1px 2px rgba(15,23,42,0.04), 0 4px 16px rgba(15,23,42,0.04);
}
[data-theme="dark"] {
  --bg: #0B0F17; --surface: #111827; --rail: #0E131F; --border: rgba(148,163,184,0.16); --text: #F1F5F9; --muted: #94A3B8;
  --accent: #38BDF8; --ok: #10B981; --warn: #F59E0B; --err: #F87171;
  --soft: rgba(148,163,184,0.06); --shadow: 0 1px 2px rgba(0,0,0,0.3), 0 8px 24px rgba(0,0,0,0.25);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background: var(--bg); color: var(--text); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased; transition: background 150ms ease, color 150ms ease;
}
.mono, code, pre { font-family: "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; font-size: 12.5px; }
.num { font-variant-numeric: tabular-nums; }
button, a.btn, input { font: inherit; color: inherit; }
button, a.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 8px; border: 1px solid var(--border);
  background: var(--surface); cursor: pointer; text-decoration: none; transition: all 150ms ease; white-space: nowrap;
}
button:hover, a.btn:hover { border-color: var(--accent); color: var(--accent); }
button:disabled { opacity: 0.5; cursor: progress; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
[data-theme="dark"] .btn.primary { color: #0B0F17; }
.btn.primary:hover { filter: brightness(1.08); color: #fff; }
[data-theme="dark"] .btn.primary:hover { color: #0B0F17; }
.app { display: grid; grid-template-rows: 56px 1fr; height: 100vh; }
.top {
  display: flex; align-items: center; gap: 14px; padding: 0 18px; border-bottom: 1px solid var(--border); background: var(--surface);
}
.brand { font-weight: 650; letter-spacing: -0.01em; display: flex; align-items: center; gap: 8px; }
.brand .mark { width: 22px; height: 22px; border-radius: 6px; background: linear-gradient(135deg, var(--accent), var(--ok)); }
.brand .sub { color: var(--muted); font-weight: 500; }
.top .title { margin-left: 18px; font-weight: 600; display: flex; align-items: center; gap: 8px; min-width: 0; }
.top .title span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.top .spacer { flex: 1; }
.badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
  border: 1px solid var(--border); color: var(--muted); background: var(--soft);
}
.badge.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, transparent); background: color-mix(in srgb, var(--ok) 10%, transparent); }
.badge.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 35%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); }
.badge.err { color: var(--err); border-color: color-mix(in srgb, var(--err) 35%, transparent); background: color-mix(in srgb, var(--err) 10%, transparent); }
.pill { border-radius: 999px; padding: 5px 12px; font-size: 12.5px; }
.pill[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
.menu { display: none; }
.body { display: grid; grid-template-columns: 240px 1fr 280px; min-height: 0; }
.rail { background: var(--rail); border-right: 1px solid var(--border); padding: 18px 12px; overflow-y: auto; }
.rail h4, .insp h4 { margin: 0 0 8px; padding: 0 8px; font-size: 11px; letter-spacing: 0.08em; color: var(--muted); font-weight: 650; }
.plist, .tabs { list-style: none; margin: 0 0 22px; padding: 0; }
.pitem, .tab {
  display: flex; align-items: center; gap: 9px; padding: 7px 8px; border-radius: 8px; cursor: pointer; transition: background 150ms ease;
  border: 1px solid transparent;
}
.pitem:hover, .tab:hover { background: var(--soft); }
.pitem.active, .tab.active { background: var(--surface); border-color: var(--border); box-shadow: var(--shadow); }
.pitem .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pitem .rm { opacity: 0; padding: 0 6px; border: none; background: transparent; color: var(--muted); font-size: 15px; }
.pitem:hover .rm { opacity: 1; }
.pitem .rm:hover { color: var(--err); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); opacity: 0.5; flex: none; }
.dot.green { background: var(--ok); opacity: 1; box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent); }
.dot.amber { background: var(--warn); opacity: 1; box-shadow: 0 0 0 3px color-mix(in srgb, var(--warn) 18%, transparent); }
.addform { display: flex; gap: 6px; padding: 4px 4px 0; }
.addform input {
  flex: 1; min-width: 0; padding: 6px 9px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); font-size: 12.5px;
}
.addform input:focus { outline: none; border-color: var(--accent); }
.addform button { padding: 6px 9px; font-size: 12.5px; }
.canvas { overflow-y: auto; padding: 28px 32px 48px; }
.canvas h2 { margin: 0 0 4px; font-size: 20px; letter-spacing: -0.015em; font-weight: 650; }
.canvas .lede { margin: 0 0 22px; color: var(--muted); }
.metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 26px; }
.metric { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; box-shadow: var(--shadow); }
.metric .k { color: var(--muted); font-size: 12.5px; }
.metric .v { font-size: 28px; font-weight: 650; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.metric.ok .v { color: var(--ok); } .metric.warn .v { color: var(--warn); } .metric.info .v { color: var(--accent); }
.cards { display: grid; gap: 14px; }
.card {
  background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 18px 20px; box-shadow: var(--shadow);
  border-left: 3px solid var(--border); transition: border-color 150ms ease, transform 150ms ease;
}
.card.ok { border-left-color: var(--ok); } .card.warn { border-left-color: var(--warn); }
.card .head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.card .ctitle { font-weight: 600; font-size: 15px; margin: 8px 0 4px; }
.card .meta { color: var(--muted); font-size: 12.5px; }
.card .issue { margin: 8px 0 0; }
.learn { display: grid; grid-template-columns: 120px 1fr; gap: 6px 14px; margin: 12px 0 4px; padding: 12px 14px; border-radius: 10px; background: var(--soft); }
.learn dt { color: var(--muted); font-size: 12.5px; font-weight: 600; }
.learn dd { margin: 0; }
.card .foot { display: flex; align-items: center; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
.card .foot .spacer { flex: 1; }
details { margin-top: 10px; }
summary { cursor: pointer; color: var(--accent); font-size: 13px; }
pre {
  white-space: pre-wrap; word-break: break-word; background: var(--soft); border: 1px solid var(--border); border-radius: 10px;
  padding: 12px 14px; margin: 8px 0 0; max-height: 360px; overflow: auto;
}
.empty { padding: 36px; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 14px; }
.list { display: grid; gap: 8px; }
.row { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.row .grow { flex: 1; min-width: 0; }
.row .fix { color: var(--muted); font-size: 12.5px; }
.cmd { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.cmd code { flex: 1; padding: 7px 10px; border-radius: 8px; background: var(--soft); border: 1px solid var(--border); }
.wb { display: flex; gap: 18px; align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 24px; box-shadow: var(--shadow); }
.wb .icon { width: 56px; height: 68px; border-radius: 8px; background: linear-gradient(160deg, var(--accent), color-mix(in srgb, var(--accent) 40%, var(--ok))); flex: none; }
.wb .actions { display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
.insp { background: var(--surface); border-left: 1px solid var(--border); padding: 18px 16px; overflow-y: auto; }
.insp section { margin-bottom: 22px; }
.insp p { margin: 0 8px; color: var(--text); }
.insp .muted, .muted { color: var(--muted); }
.insp .stack { display: grid; gap: 8px; padding: 0 8px; }
.insp .stack > * { justify-content: center; }
.crew { display: grid; gap: 6px; padding: 0 8px; }
.crew div { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
.note { margin: 10px 8px 0; padding: 10px 12px; border-radius: 10px; background: var(--soft); color: var(--muted); font-size: 12.5px; }
.toast {
  position: fixed; right: 20px; bottom: 20px; max-width: 420px; padding: 12px 16px; border-radius: 12px; background: var(--surface);
  border: 1px solid var(--border); box-shadow: var(--shadow); opacity: 0; transform: translateY(8px); transition: all 150ms ease; pointer-events: none;
}
.toast.show { opacity: 1; transform: none; pointer-events: auto; }
.toast.ok { border-left: 3px solid var(--ok); } .toast.err { border-left: 3px solid var(--err); }
.toast pre { max-height: 160px; }
[data-dev="false"] .dev-only { display: none !important; }
[data-dev="true"] .plain-only { display: none !important; }
@media (max-width: 1100px) {
  .body { grid-template-columns: 220px 1fr; }
  .insp { grid-column: 2; border-left: none; border-top: 1px solid var(--border); }
  .body { grid-auto-rows: min-content; overflow-y: auto; }
  .canvas { overflow: visible; }
}
@media (max-width: 760px) {
  .menu { display: inline-flex; }
  .body { grid-template-columns: 1fr; }
  .rail { display: none; border-right: none; border-bottom: 1px solid var(--border); }
  .rail.open { display: block; }
  .insp { grid-column: 1; }
  .metrics { grid-template-columns: 1fr; }
  .top .title, .top .brand .sub { display: none; }
  .canvas { padding: 20px 16px 36px; }
}
`;

const HEAD_JS = String.raw`
(function () {
  var t = localStorage.getItem('p000-theme');
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.setAttribute('data-dev', localStorage.getItem('p000-dev') === 'true' ? 'true' : 'false');
})();
`;

const APP_JS = String.raw`
const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const S = { projects: [], activeId: localStorage.getItem('p000-project'), tab: localStorage.getItem('p000-tab') || 'board', state: null };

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

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (method !== 'GET') opts.headers['X-Project000-Studio'] = '1';
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}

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

// ── Rail ──
function renderProjects() {
  const list = $('#plist');
  list.replaceChildren(...S.projects.map((p) => {
    const dot = p.lastVerdict === 'PASS' ? 'green' : p.lastVerdict ? 'amber' : '';
    return h('li', { class: 'pitem' + (p.id === S.activeId ? ' active' : ''), title: p.path, onclick: () => selectProject(p.id) },
      h('span', { class: 'dot ' + dot }),
      h('span', { class: 'name', text: p.name }),
      h('span', { class: 'badge num', text: String(p.runCount), title: 'runs logged' }),
      h('button', { class: 'rm', title: 'Remove from Studio (files stay on disk)', 'aria-label': 'Remove ' + p.name, onclick: (e) => { e.stopPropagation(); removeProject(p); } }, '×'));
  }));
  if (!S.projects.length) list.append(h('li', { class: 'muted', style: 'padding:6px 8px;font-size:12.5px', text: 'No projects yet — add one below.' }));
}
function renderTabs() {
  for (const el of document.querySelectorAll('.tab')) el.classList.toggle('active', el.dataset.tab === S.tab);
}

// ── Canvas ──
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

function renderBoard(st) {
  const latest = new Map();
  for (const r of st.runs) { const k = r.branch || r.timestamp; if (!latest.has(k)) latest.set(k, r); }
  const tops = [...latest.values()];
  const ready = tops.filter((r) => r.verdict === 'PASS').length;
  const eye = tops.filter((r) => r.verdict && r.verdict !== 'PASS' && !PAUSED.has(r.verdict)).length;
  return [
    h('h2', { text: 'Mission Board' }),
    h('p', { class: 'lede', text: 'Your morning coffee view: what shipped, what needs you, and what is queued next.' }),
    h('div', { class: 'metrics' }, metric('Ready to Merge', ready, 'ok'), metric('Needs Your Eye', eye, 'warn'), metric('Queued Next', st.queue.pending.length, 'info')),
    st.runs.length
      ? h('div', { class: 'cards' }, st.runs.map(runCard))
      : h('div', { class: 'empty', text: 'No runs yet. When the Builder finishes a task, its Learning Card lands here.' }),
  ];
}

function renderQueue(st) {
  const q = st.queue;
  return [
    h('h2', { text: 'Queue' }),
    h('p', { class: 'lede', text: 'Briefs waiting for the overnight run, and the latest Morning Coffee Digest.' }),
    h('div', { class: 'metrics' }, metric('Waiting', q.pending.length, 'info'), metric('Finished', q.doneCount, 'ok'), metric('Set Aside', q.failedCount, 'warn')),
    q.pending.length
      ? h('div', { class: 'list' }, q.pending.map((b, i) => h('div', { class: 'row' },
          h('span', { class: 'badge num', text: String(i + 1) }),
          h('div', { class: 'grow' }, h('div', { text: b.title }), h('div', { class: 'meta mono dev-only muted', text: b.file + (b.branch ? '  →  ' + b.branch : '') })))))
      : h('div', { class: 'empty', text: 'Nothing queued. Drop approved briefs into .handoff/queue/ to line them up.' }),
    h('div', { style: 'margin-top:18px' }, cmdRow('project000 queue . --pr --on-fail stash'), cmdRow('project000 logs . --failures')),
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
            h('div', { class: 'muted', text: 'Word Premium Style · cover, contents, diagrams' }),
            h('div', { class: 'actions' },
              h('a', { class: 'btn primary', href: wbHref(p.id, 'light'), download: '' }, 'Download Light Word Book (.docx)'),
              h('a', { class: 'btn', href: wbHref(p.id, 'dark'), download: '' }, 'Download Dark Word Book (.docx)'))))
      : h('div', { class: 'empty', text: 'This project has no WORKBOOK.md yet.' }),
  ];
}

const CHECK_NAMES = { node: 'Node.js', git: 'Git', gh: 'GitHub', claude: 'Claude Code', codex: 'Codex', srt: 'Sandbox (srt)', project: 'Project Hygiene' };
function renderSetup(st) {
  const d = st.doctor;
  return [
    h('h2', { text: 'Setup Check' }),
    h('p', { class: 'lede' }, h('span', { class: 'badge ' + (d.ok ? 'ok' : 'err'), text: d.ok ? 'Setup Ready' : 'Setup Needs Attention' }), ' ', 'Live results from project000 doctor on this machine.'),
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
  const view = { board: renderBoard, queue: renderQueue, workbooks: renderWorkbooks, setup: renderSetup }[S.tab] || renderBoard;
  c.replaceChildren(...view(st));
}

// ── Inspector + top bar ──
function renderInspector() {
  const i = $('#insp');
  const st = S.state;
  const p = st?.project;
  $('#ptitle').textContent = p ? p.name : 'No project selected';
  $('#pver').textContent = p?.osVersion || '';
  $('#pver').hidden = !p?.osVersion;
  $('#pbranch').textContent = p?.branch ? p.branch + (p.headSha ? ' @ ' + p.headSha : '') + (p.dirtyCount ? ' · ' + p.dirtyCount + ' changed' : '') : '';
  if (!st) { i.replaceChildren(); return; }
  const srt = st.doctor.checks.find((c) => c.id === 'srt');
  const syncBtn = h('button', { class: 'btn primary', onclick: () => doSync(syncBtn) }, 'Sync Latest');
  i.replaceChildren(
    h('section', {}, h('h4', { text: 'COFFEE BRIEF' }), h('p', { text: plain(st.coffeeBrief) || 'No STATUS.md brief yet.' })),
    h('section', {}, h('h4', { text: 'ACTIVE TASK' }), h('p', { text: plain(st.activeTask) || 'No TASKS.md task yet.' })),
    h('section', {}, h('h4', { text: 'QUICK ACTIONS' }),
      h('div', { class: 'stack' }, syncBtn,
        h('div', { class: 'muted plain-only', style: 'font-size:12px;text-align:center', text: 'Pulls the latest main and tidies merged branches.' }),
        h('code', { class: 'dev-only muted', style: 'text-align:center', text: 'project000 sync' }),
        p.hasWorkbook ? h('a', { class: 'btn', href: wbHref(p.id, 'light'), download: '' }, 'Download Light .docx') : null,
        p.hasWorkbook ? h('a', { class: 'btn', href: wbHref(p.id, 'dark'), download: '' }, 'Download Dark .docx') : null)),
    h('section', {}, h('h4', { text: 'CREW & MODELS' }),
      h('div', { class: 'crew' },
        h('div', {}, h('span', { text: 'Architect' }), h('span', { class: 'muted', text: 'Antigravity' })),
        h('div', {}, h('span', { text: 'Builder' }), h('span', { class: 'muted', text: 'Claude Code' })),
        h('div', {}, h('span', { text: 'Reviewer' }), h('span', { class: 'muted', text: 'Codex' })),
        h('div', { class: 'dev-only' }, h('span', { text: 'build / review' }), h('span', { class: 'mono muted', text: (st.doctor.env.model_build || 'default') + ' / ' + (st.doctor.env.model_review || 'default') })),
        h('div', { class: 'dev-only' }, h('span', { text: 'sandbox' }), h('span', { class: 'mono muted', text: srt?.status === 'PASS' ? 'srt' : 'none (fallback)' }))),
      h('div', { class: 'note', text: 'Brick 2 adds live in-app Run / Queue launching. For now, launch runs from the terminal.' })));
}

// ── Actions ──
async function loadProjects() {
  S.projects = (await api('GET', '/api/projects')).projects;
  if (!S.projects.some((p) => p.id === S.activeId)) S.activeId = S.projects[0]?.id || null;
  renderProjects();
}
async function loadState() {
  if (!S.activeId) { S.state = null; renderCanvas(); renderInspector(); return; }
  const id = S.activeId;
  try {
    const st = await api('GET', '/api/projects/' + encodeURIComponent(id) + '/state');
    if (id === S.activeId) S.state = st;
  } catch (err) {
    S.state = null;
    toast('err', 'Could not load project', err.message);
  }
  renderCanvas();
  renderInspector();
}
async function refresh() {
  try { await loadProjects(); } catch (err) { toast('err', 'Could not load projects', err.message); }
  await loadState();
}
async function selectProject(id) {
  S.activeId = id;
  localStorage.setItem('p000-project', id);
  S.state = null;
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
    const r = await api('POST', '/api/projects/' + encodeURIComponent(S.activeId) + '/sync');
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
  el.addEventListener('click', () => { S.tab = el.dataset.tab; localStorage.setItem('p000-tab', S.tab); renderTabs(); renderCanvas(); });
}
function syncToggles() {
  $('#devbtn').setAttribute('aria-pressed', root.dataset.dev === 'true' ? 'true' : 'false');
  $('#themebtn').textContent = root.dataset.theme === 'dark' ? 'Dark' : 'Day';
}
$('#devbtn').addEventListener('click', () => {
  root.dataset.dev = root.dataset.dev === 'true' ? 'false' : 'true';
  localStorage.setItem('p000-dev', root.dataset.dev);
  syncToggles();
});
$('#themebtn').addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('p000-theme', root.dataset.theme);
  syncToggles();
});
$('#refresh').addEventListener('click', refresh);
$('#menu').addEventListener('click', () => $('#rail').classList.toggle('open'));

syncToggles();
renderTabs();
refresh();
`;

export function renderStudioHtml() {
  return `<!doctype html>
<html lang="en" data-theme="light" data-dev="false">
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
    <button id="menu" class="menu" aria-label="Toggle projects">☰</button>
    <div class="brand"><span class="mark"></span>Project 000 <span class="sub">· Mission Studio</span></div>
    <div class="title"><span id="ptitle">Loading…</span><span id="pver" class="badge" hidden></span><span id="pbranch" class="badge mono dev-only"></span></div>
    <div class="spacer"></div>
    <button id="devbtn" class="pill" aria-pressed="false" title="Show branches, models, and raw commands (p000-dev)">Developer View</button>
    <button id="themebtn" class="pill" title="Switch Day / Dark (data-theme)">Day</button>
    <button id="refresh" class="pill" title="Reload project data">Refresh</button>
  </header>
  <div class="body">
    <nav class="rail" id="rail">
      <h4>PROJECTS</h4>
      <ul class="plist" id="plist"></ul>
      <form class="addform" id="addform" autocomplete="off">
        <input id="addpath" placeholder="/path/to/project" aria-label="Project folder path">
        <button type="submit">+ Add</button>
      </form>
      <h4 style="margin-top:24px">WORKSPACE</h4>
      <ul class="tabs">
        <li class="tab" data-tab="board">Mission Board</li>
        <li class="tab" data-tab="queue">Queue</li>
        <li class="tab" data-tab="workbooks">Workbooks</li>
        <li class="tab" data-tab="setup">Setup Check</li>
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
