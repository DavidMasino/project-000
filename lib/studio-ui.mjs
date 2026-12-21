// Mission Studio UI — one self-contained HTML page (CSS + ESM JS inline, zero external dependencies).
// XSS rule: API data is only ever placed via textContent / setAttribute on createElement(NS) nodes, never parsed as markup.

const CSS = String.raw`
:root, [data-theme="light"] {
  color-scheme: light;
  --bg: #FFFFFF; --rail: #F8F9FA; --surface: #FFFFFF; --elevated: #F3F4F6; --border: #CBD5E1; --text: #111827; --muted: #4B5563;
  --accent: #1A56DB; --accent-fg: #FFFFFF; --ok: #065F46; --warn: #92400E; --err: #991B1B;
  --soft: rgba(17,24,39,0.04); --shadow: 0 1px 2px rgba(17,24,39,0.05);
}
[data-theme="dark"] {
  color-scheme: dark;
  --bg: #131314; --rail: #1B1B1C; --surface: #1E1F20; --elevated: #252628; --border: rgba(255,255,255,0.18); --text: #F5F5F7; --muted: #9CA3AF;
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
button, a.btn, input, select, textarea { font: inherit; color: var(--text); }
input, select, textarea { background-color: var(--surface); }
::placeholder { color: var(--muted); opacity: 0.85; }
select option { background: var(--surface); color: var(--text); }
button, a.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 8px; border: 1px solid var(--border);
  background: var(--surface); cursor: pointer; text-decoration: none; transition: all 150ms ease; white-space: nowrap;
}
button:hover, a.btn:hover { background: var(--elevated); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-fg); font-weight: 600; }
.btn.primary:hover { filter: brightness(1.08); background: var(--accent); color: var(--accent-fg); }
/* Disabled controls stay readable (>= 4.5:1) in both themes: explicit colors, never an opacity fade. */
button:disabled, button:disabled:hover, .btn.primary:disabled, .btn.primary:disabled:hover, input:disabled, select:disabled, textarea:disabled {
  background: var(--elevated); color: var(--muted); border-color: var(--border); opacity: 1; filter: none; cursor: not-allowed;
}
button:focus-visible, a.btn:focus-visible, a.badge:focus-visible, summary:focus-visible, .field:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.icon-btn { padding: 6px; border: none; background: transparent; color: var(--muted); }
.icon-btn:hover { color: var(--text); }
.field {
  min-width: 0; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); font-size: 13px;
}
.field:focus { outline: none; border-color: var(--accent); }
.app { display: grid; grid-template-rows: 56px 1fr; grid-template-columns: minmax(0, 1fr); height: 100vh; }
.top { display: flex; align-items: center; gap: 10px; padding: 0 14px; border-bottom: 1px solid var(--border); background: var(--bg); min-width: 0; }
.brand { font-weight: 600; letter-spacing: -0.01em; display: flex; align-items: center; gap: 8px; white-space: nowrap; }
.brand .mark { width: 24px; height: 24px; border-radius: 7px; background: #0B1018; border: 1px solid rgba(148,163,184,0.24); display: inline-flex; align-items: center; justify-content: center; flex: none; }
.brand .mark svg { width: 17px; height: 17px; display: block; }
.brand .sub { color: var(--muted); font-weight: 500; }
.top .title { margin-left: 12px; font-weight: 600; display: flex; align-items: center; gap: 8px; min-width: 0; flex: 0 1 auto; }
.top .title #ptitle { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.spacer { flex: 1; }
.badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
  border: 1px solid var(--border); color: var(--muted); background: var(--soft); white-space: nowrap;
}
.badge.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, transparent); background: color-mix(in srgb, var(--ok) 10%, transparent); }
.badge.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 35%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); }
.badge.err { color: var(--err); border-color: color-mix(in srgb, var(--err) 35%, transparent); background: color-mix(in srgb, var(--err) 10%, transparent); }
.badge.info { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 35%, transparent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
a.badge { text-decoration: none; }
a.badge.prpill { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 35%, transparent); }
.badge.branchpill { max-width: 260px; overflow: hidden; text-overflow: ellipsis; font-weight: 500; color: var(--text); }
.help { padding: 0; width: 22px; height: 22px; justify-content: center; border-radius: 50%; font-size: 12px; font-weight: 700; color: var(--muted); flex: none; }
button.badge { cursor: pointer; padding: 1px 8px; }
.pill { border-radius: 999px; padding: 5px 12px; font-size: 12.5px; }
.pill[aria-pressed="true"] { border-color: var(--text); background: var(--elevated); }
.pill.update { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); background: color-mix(in srgb, var(--ok) 10%, transparent); font-weight: 600; }
.menu { display: none; }
.body { display: grid; grid-template-columns: var(--rail-w) minmax(0, 1fr) var(--insp-w); min-height: 0; transition: grid-template-columns 150ms ease; }
.rail { grid-column: 1; background: var(--rail); border-right: 1px solid var(--border); padding: 16px 10px; overflow-y: auto; min-width: 0; }
[data-rail="closed"] .rail, [data-insp="closed"] .insp { display: none; }
.rail h4, .insp h4 { margin: 0 0 8px; padding: 0 8px; font-size: 11px; letter-spacing: 0.08em; color: var(--muted); font-weight: 650; }
.plist, .tabs { list-style: none; margin: 0 0 20px; padding: 0; }
.plist li, .tabs li { display: flex; align-items: center; gap: 2px; min-width: 0; }
/* Nav items are native <button>s: keyboard reachable, aria-current on the active one, visible focus ring. */
.pitem, .tab {
  flex: 1 1 auto; width: 100%; min-width: 0; display: flex; align-items: center; justify-content: flex-start; gap: 10px; padding: 7px 10px;
  border: none; border-radius: 999px; background: transparent; cursor: pointer; transition: background 150ms ease; color: var(--text); text-align: left;
}
.pitem:hover, .tab:hover { background: var(--elevated); }
.pitem.active, .tab.active { background: color-mix(in srgb, var(--accent) 12%, transparent); font-weight: 600; }
[data-theme="dark"] .pitem.active, [data-theme="dark"] .tab.active { background: var(--elevated); }
.pitem .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plist .rm { opacity: 0; padding: 2px 6px; border: none; background: transparent; color: var(--muted); font-size: 15px; flex: none; }
.plist li:hover .rm, .plist .rm:focus-visible { opacity: 1; }
.plist .rm:hover { color: var(--err); background: transparent; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
.dot.green { background: var(--ok); }
.dot.amber { background: var(--warn); }
.dot.run { background: var(--accent); animation: pulse 1.2s ease-in-out infinite; }
.addform { display: flex; gap: 6px; padding: 4px 4px 0; margin-bottom: 18px; }
.addform input { flex: 1; min-width: 0; padding: 6px 9px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); font-size: 12.5px; }
.addform input:focus { outline: none; border-color: var(--accent); }
.addform button { flex: none; padding: 6px 9px; font-size: 12.5px; white-space: nowrap; }
.addform #browsebtn { padding: 6px 8px; }
.canvas { grid-column: 2; overflow-y: auto; padding: 26px 32px 48px; min-width: 0; }
.canvas h2 { margin: 0 0 4px; font-size: 20px; letter-spacing: -0.015em; font-weight: 600; }
.canvas .lede { margin: 0 0 20px; color: var(--muted); }
.metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 20px; }
.metric { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.metric .k { color: var(--muted); font-size: 12.5px; white-space: normal; overflow-wrap: anywhere; display: flex; align-items: center; gap: 6px; }
.metric .v { font-size: 26px; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.metric.ok .v { color: var(--ok); } .metric.warn .v { color: var(--warn); } .metric.info .v { color: var(--text); }
/* Clickable metric: a native button (Enter / Space work), same calm card look, subtle hover in Day + Dark. */
.metric-btn { display: flex; flex-direction: column; align-items: stretch; gap: 0; width: 100%; text-align: left; white-space: normal; color: var(--text); cursor: pointer; }
.metric-btn:hover { background: var(--elevated); border-color: var(--accent); }
.metric-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.nextrun { margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--elevated); font-size: 13px; }
.nextrun strong { display: block; margin-bottom: 2px; }
.nextrun.warn { border-color: var(--warn); }
.nextrun ol { margin: 6px 0 0; padding-left: 20px; }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; margin-bottom: 20px; }
.panel .metrics { margin: 12px 0; }
.phead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.gears { display: grid; grid-template-columns: repeat(auto-fit, minmax(195px, 1fr)); gap: 10px; margin-bottom: 12px; }
.gear {
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; border-radius: 12px; text-align: left;
  white-space: normal; background: var(--bg); min-width: 0;
}
.gear.sel { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: var(--elevated); }
.gear .gname { font-weight: 600; white-space: normal; overflow-wrap: anywhere; }
.gear .gdesc { color: var(--muted); font-size: 12.5px; }
.controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.controls .branch { flex: 1 1 220px; }
.controls .dev-only.field { flex: 0 1 140px; }
.toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; white-space: nowrap; cursor: pointer; }
.toggle.subtle { color: var(--muted); }
.steps { list-style: none; display: flex; gap: 6px; margin: 14px 0 0; padding: 0; flex-wrap: wrap; }
.step {
  flex: 1 1 0; min-width: 110px; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 10px;
  border: 1px solid var(--border); color: var(--muted); font-size: 12.5px; line-height: 1.3;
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
.step.skipped, .step.unknown { border-style: dashed; }
@keyframes pulse { 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent); } }
.jobmeta { display: flex; align-items: center; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
.cards { display: grid; gap: 12px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; border-left: 3px solid var(--border); }
.card.ok { border-left-color: var(--ok); } .card.warn { border-left-color: var(--warn); } .card.info { border-left-color: var(--accent); }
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
.nslabel { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.nslabel .field { flex: 1 1 240px; min-width: 0; }
.weeks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
.cyclebar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 14px; }
.cyclebar select.field { flex: 1 1 220px; min-width: 0; }
.field.ctitle { flex: 1; font-weight: 600; }
.reflect { margin-top: 12px; display: grid; gap: 6px; }
.week { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.week.now { border-color: color-mix(in srgb, var(--ok) 40%, var(--border)); }
.items { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.item { display: flex; align-items: center; gap: 6px; padding: 6px 6px; border-radius: 8px; font-size: 13px; }
.item:hover { background: var(--elevated); }
.item .grow { overflow-wrap: anywhere; }
.item.done .grow { color: var(--muted); text-decoration: line-through; }
.mini { padding: 2px 7px; font-size: 11.5px; border-radius: 6px; color: var(--muted); opacity: 0; }
.item:hover .mini, .mini:focus { opacity: 1; }
.mini.rm:hover { color: var(--err); }
.addrow { display: flex; gap: 6px; margin-top: auto; }
.addrow .field { flex: 1; }
.wins { margin: 4px 0 0; padding-left: 18px; }
.wb { display: flex; gap: 18px; align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 22px; }
.wb .icon { width: 52px; height: 64px; border-radius: 8px; background: var(--elevated); border: 1px solid var(--border); flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--accent); }
.wb .icon svg { width: 32px; height: 32px; }
.wb .actions { display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
.rel { padding: 10px 0; border-top: 1px solid var(--border); }
.rel ul { margin: 6px 0 0; padding-left: 18px; color: var(--muted); }
.insp { grid-column: 3; background: var(--rail); border-left: 1px solid var(--border); padding: 16px 14px; overflow-y: auto; min-width: 0; }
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
.note.err { color: var(--err); border: 1px solid color-mix(in srgb, var(--err) 45%, transparent); background: color-mix(in srgb, var(--err) 8%, transparent); font-weight: 600; }
.insp .note { margin: 10px 8px 0; }
.banner {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 16px; margin-bottom: 18px; border-radius: 12px;
  border: 1px solid var(--border); background: var(--surface);
}
.banner.upd { border-color: color-mix(in srgb, var(--ok) 45%, transparent); background: color-mix(in srgb, var(--ok) 8%, transparent); }
.banner .btext { flex: 1 1 220px; min-width: 0; }
.banner .bacts { display: flex; gap: 8px; flex-wrap: wrap; }
.seg { display: inline-flex; gap: 6px; flex-wrap: wrap; margin: 0 0 12px; }
.card .dismiss { padding: 4px 10px; font-size: 12.5px; color: var(--muted); }
.card .plainissue { margin: 8px 0 0; }
.krow { flex-wrap: wrap; }
/* Split-screen (~600px): the text keeps a real basis, so the badges wrap onto their own line instead of crushing it. */
.krow > .grow { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
.krow .kstats { display: flex; gap: 6px; flex-wrap: wrap; flex: 0 1 auto; min-width: 0; }
.sect { margin: 24px 0 8px; font-size: 15px; font-weight: 600; }
.planbox { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.hints { display: grid; gap: 2px; margin-top: 8px; min-width: 0; }
.hint { color: var(--muted); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
.hint strong { color: var(--text); font-weight: 600; }
.cbrief.clamped { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
.linkbtn { margin: 4px 8px 0; padding: 2px 8px; font-size: 12px; color: var(--muted); }
textarea.field.nsarea { resize: vertical; min-height: 44px; font: inherit; line-height: 1.4; }
.krow-details { margin: 0; }
.krow-details > summary { list-style: none; color: var(--text); font-size: 13.5px; }
.krow-details > summary::-webkit-details-marker { display: none; }
.krow-details .krow { cursor: pointer; }
.kruns { list-style: none; margin: 6px 0 0; padding: 0 0 0 14px; display: grid; gap: 4px; }
.kruns li { font-size: 12.5px; color: var(--muted); overflow-wrap: anywhere; }
.legacy-pairings, .legacy-only { color: var(--muted); }
.legacy-pairings > summary { margin: 10px 0 6px; }
.tdetail { margin-top: 6px; color: var(--muted); font-size: 13px; }
.uplist { margin: 6px 0 0; padding-left: 18px; }
fieldset.plainfs { border: 0; margin: 0; padding: 0; min-width: 0; }
.toast {
  position: fixed; right: 20px; bottom: 20px; max-width: 420px; padding: 12px 16px; border-radius: 12px; background: var(--surface);
  border: 1px solid var(--border); box-shadow: 0 8px 24px rgba(0,0,0,0.18); opacity: 0; transform: translateY(8px); transition: all 150ms ease; pointer-events: none;
}
.toast.show { opacity: 1; transform: none; pointer-events: auto; }
.toast.ok { border-left: 3px solid var(--ok); } .toast.err { border-left: 3px solid var(--err); }
.toast pre { max-height: 160px; }
.launcher-panel.collapsed { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 16px; }
.launcher-panel .sub { color: var(--muted); font-size: 12.5px; margin: -4px 0 12px; }
.savepill { margin-left: auto; }
.conflict { display: grid; gap: 6px; margin: 8px 0 0; }
.conflict .bacts { display: flex; gap: 8px; flex-wrap: wrap; }
.guide { display: grid; gap: 14px; }
.guide-card { scroll-margin-top: 16px; }
.guide-card h3 { margin: 0 0 8px; font-size: 16px; }
.guide-card dl { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 6px 14px; margin: 0; }
.guide-card dt { color: var(--muted); font-size: 12.5px; font-weight: 600; }
.guide-card dd { margin: 0; }
.guide-card:focus { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .step.active .n, .dot.run { animation: none; } }
[data-dev="false"] .dev-only { display: none !important; }
[data-dev="true"] .plain-only { display: none !important; }
@media (max-width: 1100px) {
  .top { gap: 6px; padding: 0 10px; }
  .top .brand .sub, #pver, #pbranch { display: none; }
  .top .title { margin-left: 6px; }
  .top .pill { padding: 4px 9px; font-size: 12px; }
  .body { grid-template-columns: var(--rail-w) minmax(0, 1fr); grid-auto-rows: min-content; overflow-y: auto; }
  .rail { grid-column: 1; }
  .canvas { grid-column: 2; overflow: visible; padding: 22px 20px 40px; }
  .insp { grid-column: 2; border-left: none; border-top: 1px solid var(--border); }
  .controls { flex-wrap: wrap; }
}
@media (max-width: 760px) {
  .menu { display: inline-flex; }
  .body { grid-template-columns: minmax(0, 1fr); }
  .rail, .canvas, .insp { grid-column: 1; }
  .rail { display: none; border-right: none; border-bottom: 1px solid var(--border); }
  [data-rail="closed"] .rail.open, .rail.open { display: block; }
  .metrics, .gears, .weeks { grid-template-columns: 1fr; }
  /* The active project's name ALWAYS stays on screen: the brand text and secondary pills give way instead. */
  .top .brand .sub, .top .brand .bname, #toggle-rail, #osupd { display: none; }
  .top { gap: 4px; padding: 0 8px; }
  .top .title { margin-left: 4px; flex: 1 1 auto; }
  .top .pill { padding: 4px 8px; }
  .guide-card dl { grid-template-columns: 1fr; }
  .nslabel { flex-direction: column; align-items: stretch; }
  .nslabel .field { flex: 0 0 auto; width: 100%; }
  .canvas { padding: 20px 16px 36px; }
  .wb { flex-wrap: wrap; }
  .learn { grid-template-columns: 1fr; }
  button, a.btn { white-space: normal; text-align: left; }
  .top button { white-space: nowrap; }
}
/* ── v2.6 Founder UX ── */
.projpill { display: inline-block; background: var(--elevated); border: 1px solid var(--border); border-radius: 999px; padding: 3px 10px; font-size: 13px; font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.card .foot { flex-wrap: wrap; }
.card .foot .btn { white-space: normal; }
.kacts { display: flex; gap: 6px; flex-wrap: wrap; flex: 0 1 auto; min-width: 0; }
.health-read { margin: 4px 0 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); display: grid; gap: 6px; min-width: 0; }
.health-read .hhead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-weight: 600; }
.health-read p { margin: 0; overflow-wrap: anywhere; }
.health-read .hkey { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.nsbanner { display: grid; gap: 6px; margin: 0 0 14px; padding: 0 0 12px; border-bottom: 1px solid var(--border); min-width: 0; }
.nsbanner .eyebrow { color: var(--muted); font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; }
.nsbanner textarea.field.nsarea { display: block; width: 100%; box-sizing: border-box; }
.insp-h4 { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.insp-h4 .src-tag { font-size: 11px; text-transform: none; letter-spacing: 0; font-weight: 500; color: var(--muted); }
/* ── v2.7 Calm Cockpit ── */
/* Per-repo logo: the repo's own local assets/logo.svg (served by Studio, never an external URL) or a 2-letter monogram. */
.plogo { display: inline-flex; align-items: center; justify-content: center; flex: none; }
.plogo:empty { display: none; }
.repo-logo { width: 20px; height: 20px; border-radius: 5px; object-fit: contain; display: block; flex: none; }
.repo-mono {
  width: 20px; height: 20px; border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; flex: none;
  font-size: 10px; font-weight: 700; letter-spacing: 0.02em; color: var(--text); background: var(--elevated); border: 1px solid var(--border);
}
.pitem .repo-logo, .pitem .repo-mono { width: 18px; height: 18px; }
#guidebtn { width: 28px; height: 28px; padding: 0; justify-content: center; border-radius: 50%; font-weight: 700; flex: none; }
.bsect { margin: 0 0 22px; min-width: 0; }
.bsect > .bhead { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin: 0 0 10px; }
.bsect > .bhead h3 { margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.01em; }
.bsect > .bhead .muted { font-size: 12.5px; }
.bnotes { display: grid; gap: 8px; margin: 0 0 12px; }
.bnote { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); min-width: 0; }
.bnote > span { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; }
.bnote.warn { border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
.allclear {
  display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-radius: 12px; font-weight: 600; overflow-wrap: anywhere;
  color: var(--ok); border: 1px solid color-mix(in srgb, var(--ok) 40%, transparent); background: color-mix(in srgb, var(--ok) 8%, transparent);
}
.future { display: grid; gap: 8px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); min-width: 0; }
.future .flabel { color: var(--muted); font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; }
.future p { margin: 0; overflow-wrap: anywhere; }
.future ul { margin: 0; padding-left: 18px; display: grid; gap: 3px; }
.future li { overflow-wrap: anywhere; }
.pastbox > summary { color: var(--text); font-size: 13.5px; font-weight: 600; margin-bottom: 10px; }
.badge.resolved { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); background: color-mix(in srgb, var(--ok) 12%, transparent); }
/* ── v2.7 Live Engine: sculptural glass circuit (transform / opacity / dash animations only), X-Ray terminal ── */
.engine { display: grid; gap: 14px; min-width: 0; container-type: inline-size; }
.engine .emeta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.engine .emeta > span { overflow-wrap: anywhere; min-width: 0; }
.ewatch { font: 600 13px "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; color: var(--text); }
.erail { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 10px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); min-width: 0; }
.erail .elabel { color: var(--muted); font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; margin-right: 4px; }
.erail .earrow { color: var(--muted); }
.engine-circuit {
  position: relative; padding: 22px 16px 16px; border-radius: 18px; border: 1px solid var(--border); min-width: 0; overflow: hidden;
  background: radial-gradient(120% 140% at 50% 0%, color-mix(in srgb, #38BDF8 9%, transparent), transparent 62%), var(--surface);
}
.enodes { position: relative; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; padding-bottom: 36px; min-width: 0; }
.enode {
  --lab: #38BDF8; position: relative; display: grid; justify-items: center; align-content: start; gap: 5px; width: 100%; min-width: 0;
  padding: 12px 8px; border-radius: 14px; border: 1px solid var(--border); white-space: normal; text-align: center; color: var(--text);
  background: color-mix(in srgb, var(--elevated) 70%, transparent);
}
.enode.lab-arch { --lab: #8B5CF6; } .enode.lab-astra { --lab: #14B8A6; } .enode.lab-claude { --lab: #F97316; } .enode.lab-human { --lab: #3B82F6; }
.enode .eorb { width: 52px; height: 52px; display: block; flex: none; }
.enode .eorb .etrack { stroke: var(--border); }
.enode .eorb .ering { stroke: var(--lab); opacity: 0.25; transform-box: fill-box; transform-origin: 50% 50%; }
.enode .eorb .ecore { fill: var(--lab); opacity: 0.35; }
.enode .enum { font: 700 11px "SF Mono", Menlo, monospace; letter-spacing: 0.08em; color: var(--muted); }
.enode .ename { font-weight: 650; font-size: 13px; line-height: 1.3; overflow-wrap: anywhere; }
.enode .erole { font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
.enode.done { border-color: color-mix(in srgb, var(--ok) 50%, var(--border)); }
.enode.done .ering, .enode.done .ecore { opacity: 0.9; stroke: var(--ok); fill: var(--ok); }
.enode.active { border-color: var(--lab); box-shadow: 0 0 0 1px var(--lab), 0 0 26px color-mix(in srgb, var(--lab) 40%, transparent); }
.enode.active .ering { opacity: 1; animation: eorbit 1.6s linear infinite; }
.enode.active .ecore { opacity: 0.85; animation: eaura 2.4s ease-in-out infinite; }
.enode.fail { border-color: var(--warn); }
.enode.fail .ering, .enode.fail .ecore { opacity: 0.9; stroke: var(--warn); fill: var(--warn); }
.enode.surge { border-color: var(--ok); box-shadow: 0 0 0 1px var(--ok), 0 0 30px color-mix(in srgb, var(--ok) 45%, transparent); }
.enode.surge .ering, .enode.surge .ecore { opacity: 1; stroke: var(--ok); fill: var(--ok); }
/* Fiber-optic conduits between nodes: a static glass line, plus a travelling light while that hop is live. */
.enode:not(:last-child)::after {
  content: ''; position: absolute; top: 37px; left: 100%; width: 14px; height: 3px; border-radius: 2px; background: var(--border);
}
.enode.done:not(:last-child)::after { background: color-mix(in srgb, var(--ok) 70%, transparent); }
.enode.flow:not(:last-child)::after { background: linear-gradient(90deg, var(--lab), color-mix(in srgb, var(--lab) 20%, transparent)); animation: efiber 1s linear infinite; }
.earc { position: absolute; left: 50%; right: 31%; bottom: 2px; height: 30px; pointer-events: none; }
.earc svg { width: 100%; height: 100%; display: block; overflow: visible; }
.earc path { fill: none; stroke: var(--warn); stroke-width: 2.5; stroke-dasharray: 6 5; }
.earc.live path { animation: edash 0.9s linear infinite; }
.ebelow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; min-width: 0; }
.eshield { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); font-size: 12.5px; font-weight: 600; }
.eshield.lit { color: var(--ok); border-color: var(--ok); background: color-mix(in srgb, var(--ok) 10%, transparent); box-shadow: 0 0 18px color-mix(in srgb, var(--ok) 30%, transparent); }
.eshield.lit svg { animation: eaura 1.8s ease-in-out infinite; }
.eshield.off { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 55%, var(--border)); border-style: dashed; }
.xray { display: grid; gap: 8px; min-width: 0; }
.xray-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.xray-term {
  margin: 0; max-height: 340px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; padding: 14px 16px; border-radius: 14px;
  color: #E2E8F0; background: rgba(11, 16, 24, 0.92); border: 1px solid rgba(148, 163, 184, 0.28); backdrop-filter: blur(10px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
@keyframes eorbit { to { transform: rotate(360deg); } }
@keyframes eaura { 0%, 100% { opacity: 0.5; } 50% { opacity: 1; } }
@keyframes efiber { from { opacity: 0.35; transform: scaleX(0.4); transform-origin: 0 50%; } to { opacity: 1; transform: scaleX(1); transform-origin: 0 50%; } }
@keyframes edash { to { stroke-dashoffset: -22; } }
@container (max-width: 620px) {
  .enodes { grid-template-columns: minmax(0, 1fr); padding-bottom: 0; }
  .enode { grid-template-columns: 52px minmax(0, 1fr); justify-items: start; text-align: left; column-gap: 12px; }
  .enode .eorb { grid-row: span 3; }
  .enode:not(:last-child)::after { top: 100%; left: 33px; width: 3px; height: 14px; }
  .earc { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .enode.active .ering, .enode.active .ecore, .enode.flow:not(:last-child)::after, .earc.live path, .eshield.lit svg { animation: none; }
}
`;

// Mission Studio's own emblem: a geometric cockpit compass (bezel ring, four cardinal ticks, a heading needle pointing
// north-east, and a calm hub). Self-contained inline SVG — zero external requests, crisp on the dark badge in Day & Dark.
// Deliberately distinct from Project 000's Tri-Lab Zero Ribbon: Studio is the cockpit, Project 000 is the engine.
const BRAND_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" focusable="false">'
  + '<defs>'
  + '<linearGradient id="ms_ring" gradientUnits="userSpaceOnUse" x1="14" y1="14" x2="86" y2="86"><stop offset="0%" stop-color="#5EEAD4"/><stop offset="55%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#6366F1"/></linearGradient>'
  + '<linearGradient id="ms_needle" gradientUnits="userSpaceOnUse" x1="50" y1="18" x2="50" y2="50"><stop offset="0%" stop-color="#FDE68A"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient>'
  + '</defs>'
  + '<circle cx="50" cy="50" r="37" stroke="url(#ms_ring)" stroke-width="7"/>'
  + '<path d="M50 3v13M50 84v13M3 50h13M84 50h13" stroke="url(#ms_ring)" stroke-width="6" stroke-linecap="round"/>'
  + '<g transform="rotate(45 50 50)">'
  + '<path d="M50 19 L60 50 L50 50 Z" fill="url(#ms_needle)"/>'
  + '<path d="M50 19 L40 50 L50 50 Z" fill="#FEF3C7"/>'
  + '<path d="M50 81 L60 50 L40 50 Z" fill="#64748B"/>'
  + '</g>'
  + '<circle cx="50" cy="50" r="6.5" fill="#0B1018" stroke="#F1F5F9" stroke-width="3"/>'
  + '</svg>';

const FAVICON_HREF = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
  + '<rect width="100" height="100" rx="22" fill="#0B1018"/>'
  + `<g transform="translate(12,12) scale(0.76)">${BRAND_SVG.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`
)}`;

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
const TABS = ['board', 'engine', 'cycles', 'queue', 'workbooks', 'kaizen', 'setup', 'guide'];
const GEAR_IDS = ['single', 'queue', 'mission'];
// Tabs that exist only in Developer View. Founder View never renders (or stays on) one of them: it falls back to the board.
const DEV_TABS = ['queue'];
const isDev = () => root.dataset.dev === 'true';
function allowedTab(tab) {
  const t = TABS.includes(tab) ? tab : 'board';
  return !isDev() && DEV_TABS.includes(t) ? 'board' : t;
}
const S = {
  projects: [], activeId: localStorage.getItem('p000-project'), state: null, job: null, jobRefreshPending: false, focus: null,
  tab: allowedTab(localStorage.getItem('p000-tab')),
  // Launch settings live strictly PER PROJECT id (S.launch / S.gear below always read the active project's copy), so
  // "Open PR on PASS", Dry Run, model overrides and typed branches can never carry over to another project.
  launchByProject: {},
  // kaizenData always belongs to exactly one window (kaizenFor); it is shown only while that window is the selected one.
  boardView: 'active', kaizenData: null, kaizenFor: null, kaizenError: null, kaizenWindow: '7d', upgradePreview: null, loadSeq: 0, kaizenSeq: 0, ghFollows: 0,
  briefExpanded: false,
  // Founder View Mission Board: whether the collapsible Past section is open (survives background repaints).
  pastOpen: false,
  // Cycles & Weeks: the cycle on screen (null → the active one) and the Review panel's period:
  // 'weekly' (Last 7 days) | 'monthly' (Last 28 days) | 'cycle' (Selected Cycle) | 'all' (All time).
  viewCycleId: null, reviewMode: 'weekly', reviewOffset: 0,
  // Unsaved typing per (projectId|cycleId|field) — { value, baseVersion, baseValue }. Never cleared by a project switch.
  cycleDrafts: {},
  // A cycle save the server rejected (409) per project id — { doc, at } — kept until the founder retries or discards it.
  cycleConflicts: {},
  // Live save state per project id: 'saving' | 'saved' | 'conflict' | 'error'.
  cycleSave: {},
  // Live Engine: the latest SSE pulse for the active project (undefined → not received yet, use state.liveState),
  // whether the X-Ray terminal is expanded, and the Idle / Replay step (null when not replaying).
  liveState: undefined, xrayOpen: false, engineReplay: null,
  // Rail: the newest RAW (undismissed) decision counts the server reported per project id — from the project list or
  // a state reply, whichever arrived last. Local dismissals are applied on top, never baked in.
  railRaw: {},
};
function launchFor(id) {
  const k = id || '';
  if (!S.launchByProject[k]) {
    S.launchByProject[k] = { gear: 'single', pr: false, dryRun: false, singleBranch: '', singleBranchEdited: false, missionBranch: '', modelBuild: '', modelReview: '', expanded: null };
  }
  return S.launchByProject[k];
}
Object.defineProperty(S, 'launch', { enumerable: true, get: () => launchFor(S.activeId) });
Object.defineProperty(S, 'gear', {
  enumerable: true,
  get: () => (GEAR_IDS.includes(launchFor(S.activeId).gear) ? launchFor(S.activeId).gear : 'single'),
  set: (v) => { launchFor(S.activeId).gear = GEAR_IDS.includes(v) ? v : 'single'; },
});
let pollTimer = null;
let railTimer = null;

// The ONE place the active project changes (project click, add, remove, registry reload). Everything tied to the old
// project is dropped and both sequence counters advance, so a late reply for the previous project is ignored.
function setActiveProject(id) {
  if (id === S.activeId) return false;
  // The project being left keeps its running indicator (and the rail keeps watching it until the job finishes).
  if (S.activeId && S.job && S.job.status === 'running') {
    const prev = S.projects.find((x) => x.id === S.activeId);
    if (prev) { prev.runningJobId = S.job.jobId || 'running'; prev.runningMode = S.job.mode || null; }
  }
  S.activeId = id;
  S.state = null;
  S.job = null;
  S.jobRefreshPending = false;
  S.kaizenData = null;
  S.kaizenWindow = '7d';
  S.upgradePreview = null;
  S.boardView = 'active';
  S.briefExpanded = false;
  S.viewCycleId = null;
  S.reviewMode = 'weekly';
  S.reviewOffset = 0;
  // The Live Engine stream belongs to exactly one project: closed here, reopened for the new one when its tab renders.
  stopEngine();
  S.liveState = undefined;
  S.xrayOpen = false;
  clearTimeout(pollTimer);
  pollTimer = null;
  S.loadSeq++;
  S.kaizenSeq++;
  S.kaizenFor = null;
  S.kaizenError = null;
  if (id) localStorage.setItem('p000-project', id); else localStorage.removeItem('p000-project');
  // The previous project's canvas + inspector (and every button on them) are cleared in the SAME step, so no visible
  // control can ever act on a different project than the one whose name is on screen.
  renderCanvas();
  renderInspector();
  return true;
}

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
function svgIcon(paths, cls) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['class', cls || 'ico'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}
const ICONS = {
  board: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'],
  cycles: ['M3 5h18v16H3z', 'M16 3v4', 'M8 3v4', 'M3 10h18'],
  queue: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  workbooks: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'],
  kaizen: ['M3 3v18h18', 'M7 15l4-5 3 3 5-7'],
  setup: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  guide: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01'],
  engine: ['M13 2L3 14h9l-1 8 10-12h-9l1-8z'],
  shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4'],
  // Project Whitepaper book: cover, spine, and a bookmark ribbon.
  book: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z', 'M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5', 'M9 3v7l2.5-1.5L14 10V3', 'M8 13.5h8'],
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
  if (!r.ok) {
    const err = new Error(data.error || ('HTTP ' + r.status));
    err.status = r.status; // callers recover by status (404: the project disappeared, 409: busy / conflict)
    throw err;
  }
  return data;
}
// Founder View wording for a failed request: plain English, with the raw server text only behind Developer View.
function friendlyError(err, fallback) {
  const s = err && err.status;
  const plainText = s === 404 ? 'This project is no longer registered in Studio. Press Refresh to reload the list.'
    : s === 409 ? 'Something else is already in progress for this project. Wait for it to finish, then try again.'
    : s === 403 ? 'Studio refused the request for safety. Reload the page and try again.'
    : !s ? fallback + ' Studio could not be reached — check that it is still running.'
    : fallback;
  return { plain: plainText, detail: err && err.message ? String(err.message) : '' };
}
const projUrl = (id, action) => '/api/projects/' + encodeURIComponent(id) + '/' + action;

let toastTimer;
// detail: a plain-English string, or { plain, detail | raw } — plain English for Founder View; raw CLI / API text is
// only ever added to the page while Developer View is on.
function toast(kind, title, detail) {
  const t = $('#toast');
  const parts = [h('strong', { text: title })];
  if (detail && typeof detail === 'object') {
    const raw = detail.detail || detail.raw;
    if (detail.plain) parts.push(h('div', { class: 'tdetail', text: detail.plain }));
    if (raw && root.dataset.dev === 'true') parts.push(h('pre', { class: 'mono dev-only', text: raw }));
  } else if (detail) parts.push(h('div', { class: 'tdetail', text: detail }));
  t.replaceChildren(...parts);
  t.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + kind; }, kind === 'err' ? 9000 : 5000);
}

const PAUSED = new Set(['DRY_RUN', 'STOPPED', 'SKIPPED', 'STASHED', 'PAUSED']);
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
// PASS is only "Ready to Merge" with a real pull-request link; a PASS without one passed locally and still needs a PR.
function verdictLabel(v, prUrl) {
  if (v === 'PASS') return safeUrl(prUrl) ? { text: 'Ready to Merge', kind: 'ok' } : { text: 'Passed Locally', kind: 'ok' };
  if (!v) return { text: 'No runs yet', kind: '' };
  if (PAUSED.has(v)) return { text: 'Paused', kind: '' };
  return { text: 'Needs Your Eye', kind: 'warn' };
}
// Plain-English reason for Founder View: never quotes raw Reviewer / tool output (that stays behind Developer View).
function plainIssueSummary(r) {
  const v = String(r.verdict || '');
  const issue = String(r.issue || '');
  if (v === 'PASS') return '';
  if (v === 'DRY_RUN') return 'Practice run only — nothing was changed.';
  if (PAUSED.has(v)) return 'This task was paused before it finished. Nothing was merged.';
  if (v === 'WATCHDOG_CLEANUP_FAILED' || /cleanup failed/i.test(issue)) return 'A background process could not be confirmed stopped. Check for leftover processes before retrying.';
  if (v === 'BUILDER_ERROR') return /timed out/i.test(issue) ? 'The Builder ran out of time before finishing. Nothing was merged.' : 'The Builder hit a tool problem before finishing. Nothing was merged.';
  if (v === 'REVIEWER_TAMPER') return 'Files changed during the read-only review, so the result was set aside for safety.';
  if (v === 'SECRET_GUARD_BLOCKED') return 'A safety guard blocked the commit because a protected file was involved.';
  if (v === 'PR_ERROR') return 'The work passed review, but opening the pull request did not succeed.';
  if (v === 'APPROVED_STATE_CHANGED') return 'Files changed after approval, so nothing was committed.';
  if (v === 'BRANCH_INTEGRITY_FAILED' || v === 'QUEUE_BRIEF_CHANGED') return 'Something changed underneath the run, so it stopped safely before merging anything.';
  if (/policy refusal/i.test(issue)) return 'The Reviewer declined to review this change, so nothing was approved.';
  if (v === 'REVIEWER_ERROR' || /^reviewer (?:error|timed out)/i.test(issue)) return 'The Reviewer could not finish its check. Nothing was merged — try again.';
  if (/local verification/i.test(issue)) return 'Local checks or tests did not pass, so it never reached the Reviewer.';
  if (/reviewer/i.test(issue)) return 'The Reviewer found problems that still need fixing. Nothing was merged.';
  return 'This run stopped and needs a look. Nothing was merged.';
}
function attemptText(r) {
  const n = Number(r.rounds);
  const m = Number(r.max_rounds);
  if (!Number.isInteger(n) || n < 1) return '';
  return Number.isInteger(m) && m >= n ? 'Attempt ' + n + ' of ' + m : 'Attempt ' + n;
}
function fullTime(ts) {
  const t = Date.parse(ts);
  return t ? new Date(t).toLocaleString() : '';
}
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
  const clip = (s) => (s.length > 140 ? s.slice(0, 137).trimEnd() + '…' : s);
  const title = typeof r.title === 'string' ? r.title.trim() : '';
  if (title) return clip(title);
  const b = typeof r.brief === 'string' ? r.brief.split('/').pop().replace(/\.md$/i, '').replace(/^\d+[-_.\s]+/, '').replace(/[-_]+/g, ' ').trim() : '';
  if (b && !/^(builder|brief)$/i.test(b)) return clip(b.charAt(0).toUpperCase() + b.slice(1));
  const what = typeof r.learning?.what === 'string' ? r.learning.what.trim() : '';
  if (what) return clip(what);
  return r.verdict === 'PASS' ? 'Completed task' : 'Builder run';
}
function copyBtn(text) {
  return h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(text).then(() => toast('ok', 'Copied', text)) }, 'Copy');
}
function cmdRow(text) { return h('div', { class: 'cmd dev-only' }, h('code', { text }), copyBtn(text)); }
// Copies a curated prompt: the async Clipboard API first, then a temporary offscreen <textarea> + execCommand('copy')
// fallback. Always ends in a visible toast — a copy that did not happen is never silent.
async function copyText(text, okTitle, okPlain) {
  let ok = false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch { ok = false; }
  if (!ok && document.body && typeof document.body.appendChild === 'function' && typeof document.execCommand === 'function') {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.setAttribute('style', 'position:fixed;top:0;left:-9999px;opacity:0');
    try {
      document.body.appendChild(ta);
      if (typeof ta.select === 'function') ta.select();
      ok = document.execCommand('copy') === true;
    } catch { ok = false; } finally {
      if (typeof ta.remove === 'function') ta.remove();
      else if (ta.parentNode && typeof ta.parentNode.removeChild === 'function') ta.parentNode.removeChild(ta);
    }
  }
  if (ok) toast('ok', okTitle, okPlain);
  else toast('err', 'Could not copy automatically', 'Allow clipboard access in your browser and try again.');
  return ok;
}
// Prompts copied for the Architect use ONLY curated plain-English fields — never the raw issue text, saved blockers,
// or Reviewer / CLI output (those can carry stderr and diagnostics) and never an unvalidated link.
// A link only reaches the clipboard when the WHOLE string is a plain pull-request URL (scheme, host, owner, repo,
// /pull/N) — no whitespace, control characters or trailing text, so receipt diagnostics can never ride along.
const PROMPT_PR_URL = /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::\d{1,5})?\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,9}\/?$/;
const promptPrUrl = (u) => (typeof u === 'string' && PROMPT_PR_URL.test(u) ? u : null);
const PARKED_SUMMARY = 'Unfinished work from a queue run is parked in a local Git stash on this branch.';
function buildFixPrompt(r, project) {
  const parked = Boolean(r.board && (r.board.status === 'parked' || r.board.kind === 'stash'));
  const prInfo = prOf(r);
  const prUrl = prInfo ? promptPrUrl(prInfo.url) : null;
  return [
    'Project: ' + ((project && project.name) || 'this project'),
    'Branch: ' + (r.branch || '(not recorded)'),
    'Status on the Mission Board: ' + activeLabel(r).text,
    prUrl ? 'Pull request: ' + prUrl : null,
    'What happened: ' + (parked ? PARKED_SUMMARY : plainIssueSummary(r)),
    '',
    parked
      ? 'Inspect the parked stash and branch read-only, tell me whether this work is still needed or obsolete, and propose the cleanest way to resolve or drop it safely.'
      : 'Inspect this branch and latest run receipt read-only, explain the root cause in plain English, and propose the cleanest next brick or fix.',
  ].filter((x) => x !== null).join('\n');
}
function goTab(tab) { S.tab = allowedTab(tab); localStorage.setItem('p000-tab', S.tab); renderTabs(); renderCanvas(); }
// Contextual "?" helper: opens the built-in Guide and focuses / scrolls to the matching section.
const GUIDE_TOPICS = { start: 'Start Here', crew: 'Your 3-LLM Crew', board: 'Mission Board & PR Status', launch: 'Launch Engine & 3 Gears', cycles: 'Cycles, Reviews & Kaizen', sync: 'Sync, Archives & Recovery' };
function openGuide(section) {
  S.focus = 'guide-' + section;
  goTab('guide');
  const el = document.getElementById('guide-' + section);
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
}
function helpLink(section) {
  return h('button', { type: 'button', class: 'btn help', 'data-guide': section, title: 'Guide: ' + GUIDE_TOPICS[section], 'aria-label': 'Open the guide: ' + GUIDE_TOPICS[section], onclick: () => openGuide(section) }, '?');
}

// ── Rail ──
// Status dot from the server's FULL-history board summary: accent pulse while a job runs, amber only when something
// really needs the founder's eye, green when nothing is blocking. Never derived from the newest receipt alone.
function railDot(p) {
  if (p.runningJobId) return 'run';
  if (!Number.isFinite(p.needsEyeCount)) return '';
  return p.needsEyeCount > 0 ? 'amber' : 'green';
}
// Calm 2-letter monogram from the project name: first letters of the first two words, else the first two letters.
function monogram(name) {
  const words = String(name || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const m = words.length >= 2 ? words[0][0] + words[1][0] : (words[0] || '').slice(0, 2);
  return (m || '•').toUpperCase();
}
// The repo's own logo or its monogram. The ONLY image Studio ever loads is the local, same-origin, sandboxed
// /api/projects/<encoded id>/logo route (never an external URL, never inline repo SVG markup). A logo that fails to
// load falls back to the monogram.
function repoMark(p) {
  if (!p) return null;
  const mono = h('span', { class: 'repo-mono', 'aria-hidden': 'true', text: monogram(p.name) });
  if (!p.hasLogo || typeof p.id !== 'string' || !p.id) return mono;
  const img = h('img', { class: 'repo-logo', src: '/api/projects/' + encodeURIComponent(p.id) + '/logo', alt: '', 'aria-hidden': 'true', decoding: 'async' });
  img.addEventListener('error', () => { if (typeof img.replaceWith === 'function') img.replaceWith(mono); });
  return img;
}
function renderProjects() {
  const list = $('#plist');
  list.replaceChildren(...S.projects.map((p) => {
    const active = p.id === S.activeId;
    const open = Number.isFinite(p.activeCount) ? p.activeCount : null;
    const eye = Number.isFinite(p.needsEyeCount) ? p.needsEyeCount : 0;
    const dot = railDot(p);
    const dotTitle = dot === 'run' ? 'A run is in progress' : dot === 'amber' ? eye + ' need' + (eye === 1 ? 's' : '') + ' your eye' : dot === 'green' ? 'Nothing is blocking' : '';
    return h('li', {},
      h('button', { type: 'button', class: 'pitem' + (active ? ' active' : ''), 'aria-current': active ? 'page' : null, title: p.path, onclick: () => selectProject(p.id) },
        h('span', { class: 'dot ' + dot, title: dotTitle || null }),
        repoMark(p),
        h('span', { class: 'name', text: p.name }),
        p.osUpdate?.updateAvailable ? h('span', { class: 'badge ok', text: 'Update', title: 'Project 000 v' + p.osUpdate.cliVersion + ' is available' }) : null,
        p.runningJobId ? h('span', { class: 'badge info', text: 'Running', title: 'Running ' + (GEARS.find((g) => g.id === p.runningMode)?.name || p.runningMode || 'a job') }) : null,
        open !== null && open > 0 ? h('span', { class: 'badge num' + (eye > 0 ? ' warn' : ''), text: String(open), title: open + ' open on the board · ' + eye + ' need your eye' }) : null),
      h('button', { type: 'button', class: 'rm', title: 'Remove from Studio (files stay on disk)', 'aria-label': 'Remove ' + p.name, onclick: (e) => { e.stopPropagation(); removeProject(p); } }, '×'));
  }));
  if (!S.projects.length) list.append(h('li', { class: 'muted', style: 'padding:6px 8px;font-size:12.5px', text: 'No projects yet — add one below.' }));
  scheduleRailPoll();
}
// Another project's running job is watched from the rail: the list re-reads itself until every job has finished. A
// failed re-read never abandons the watch — it simply tries again on the next tick (the last known indicator stays).
function scheduleRailPoll() {
  clearTimeout(railTimer);
  railTimer = S.projects.some((p) => p.runningJobId && p.id !== S.activeId)
    ? setTimeout(async () => {
      railTimer = null;
      try { await loadProjects(); } catch { scheduleRailPoll(); }
    }, 5000) : null;
}
// The rail's running indicator and decision counts follow what THIS page knows about a project (a launch it started,
// a state reply, or a background GitHub refresh) at once — so the rail and Mission Board never contradict each other.
// The active project's counts subtract the cards this browser dismissed, so the rail matches the Board's metrics.
function syncRailJob(id, job, st, { render = true } = {}) {
  const p = S.projects.find((x) => x.id === id);
  if (!p) return;
  const running = Boolean(job && job.status === 'running');
  const jobId = running ? job.jobId || 'running' : null;
  let dirty = false;
  if ((p.runningJobId || null) !== jobId) { p.runningJobId = jobId; p.runningMode = running ? job.mode || null : null; dirty = true; }
  if (st && st.boardSummary) {
    const cards = Array.isArray(st.activeRuns) ? st.activeRuns.map((r) => ({
      key: runKey(r),
      needsEye: needsEye(r),
      ready: Boolean(r.board ? r.board.status === 'ready' : r.verdict === 'PASS' && safeUrl(r.pr_url)),
      openPrKey: r && r.board && r.board.pr && r.board.pr.state === 'OPEN' ? String(r.board.pr.url || r.pr_url || r.branch || '') : '',
    })) : null;
    S.railRaw[id] = railCountsOf(st.boardSummary, cards);
    if (applyRailCounts(id)) dirty = true;
  }
  if (dirty && render) renderProjects();
}
const RAIL_KEYS = [['activeCount', 'active'], ['needsEyeCount', 'needsEye'], ['readyCount', 'ready'], ['openPrCount', 'openPr']];
function railCountsOf(src, cards) {
  const out = { cards: Array.isArray(cards) ? cards : null };
  for (const [k] of RAIL_KEYS) if (src && Number.isFinite(src[k])) out[k] = src[k];
  return out;
}
function cardDismissalDeltas(cards, dismissed) {
  let active = 0, needsEyeCount = 0, ready = 0;
  const visiblePrKeys = new Set();
  const hiddenPrKeys = new Set();
  for (const c of cards) {
    if (!c || typeof c.key !== 'string') continue;
    const k = typeof c.openPrKey === 'string' ? c.openPrKey : '';
    if (dismissed.has(c.key)) {
      active++;
      if (c.needsEye) needsEyeCount++;
      if (c.ready) ready++;
      if (k) hiddenPrKeys.add(k);
    } else if (k) {
      visiblePrKeys.add(k);
    }
  }
  let openPr = 0;
  for (const k of hiddenPrKeys) if (!visiblePrKeys.has(k)) openPr++;
  return { active, needsEye: needsEyeCount, ready, openPr };
}
// Rail counts = the newest raw server counts minus this browser's dismissals. When the server provides activeCards
// (current GET /api/projects and GET /state), dismissals are matched card-by-card against the live server list — so
// unrelated PR edits keep dismissals intact while newly added or superseding runs are NEVER hidden. On older servers
// without activeCards, falls back to cached-state dismissalDeltas for the active project. Never touches runningJobId.
function applyRailCounts(id) {
  const p = S.projects.find((x) => x.id === id);
  const raw = S.railRaw[id];
  if (!p || !raw) return false;
  const dismissed = dismissedSet(id);
  let d = null;
  if (dismissed.size > 0) {
    if (Array.isArray(raw.cards)) {
      d = cardDismissalDeltas(raw.cards, dismissed);
    } else {
      const st = S.state;
      if (id === S.activeId && st && st.boardSummary && (!st.project?.id || st.project.id === id)) {
        d = dismissalDeltas(st, dismissed);
      }
    }
  }
  let dirty = false;
  for (const [k, dk] of RAIL_KEYS) {
    if (!Number.isFinite(raw[k])) continue;
    const v = Math.max(0, raw[k] - (d ? d[dk] : 0));
    if (p[k] !== v) { p[k] = v; dirty = true; }
  }
  return dirty;
}
function renderTabs() {
  for (const el of document.querySelectorAll('.tab')) {
    const on = el.dataset.tab === S.tab;
    el.classList.toggle('active', on);
    if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute?.('aria-current');
  }
}

// ── Mission Board ──
// A metric with an onclick is a native <button> (keyboard reachable: Tab, then Enter / Space); otherwise a plain card.
function metric(k, v, kind, sub, onclick) {
  const kids = [h('div', { class: 'k', text: k }), h('div', { class: 'v', text: String(v) }), sub ? h('div', { class: 'muted small', text: sub }) : null];
  return onclick
    ? h('button', { type: 'button', class: 'metric metric-btn ' + kind, onclick }, kids)
    : h('div', { class: 'metric ' + kind }, kids);
}
// The ONE "Needs Your Eye" rule, shared by the top metric count and the card it scrolls to.
function needsEye(r) {
  return r.board ? r.board.status === 'parked' || (r.board.status === 'needs_eye' && activeLabel(r).kind === 'warn') : Boolean(r.verdict && r.verdict !== 'PASS');
}
// Metric click: show the Active board, then bring the matching card (or the Board switcher) into view.
function focusBoard(pick) {
  if (S.boardView !== 'active') { S.boardView = 'active'; renderCanvas(); }
  const el = pick() || document.querySelector('.seg');
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  return el;
}

function learnCard(card) {
  if (!card) return null;
  const rows = [['What changed', card.what], ['How it works', card.how], ['Why it matters', card.why], ['Watch out for', card.watch]];
  return h('dl', { class: 'learn' }, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v || '—' })]));
}

// ── Board vs. History: dismissed runs are remembered per project in this browser only ──
// A PR-only card (an open GitHub PR without a Studio receipt) is keyed by its PR link: its timestamp is the PR's
// updatedAt, which moves with every GitHub edit and would otherwise un-hide it.
const runKey = (r) => (r.board && r.board.kind === 'pr'
  ? 'pr|' + String((r.board.pr && r.board.pr.url) || r.pr_url || r.branch || '')
  : String(r.branch || '') + '|' + String(r.timestamp || ''));
function dismissedSet(id) {
  try {
    const v = JSON.parse(localStorage.getItem('p000-dismissed-' + id) || '[]');
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch { return new Set(); }
}
function setDismissed(r, on) {
  const id = S.activeId;
  if (!id) return;
  const set = dismissedSet(id);
  if (on) set.add(runKey(r)); else set.delete(runKey(r));
  localStorage.setItem('p000-dismissed-' + id, JSON.stringify([...set].slice(-300)));
  // Counts only: the cached job may be older than the project list's running indicator, so it is never re-applied here.
  if (applyRailCounts(id)) renderProjects();
  renderCanvas();
}
// Branch precedence FIRST, dismissal SECOND: the newest run per branch is the only candidate for the Board; every
// older run on that branch is superseded history. Dismissing the newest run therefore can never bring an older
// (superseded) failure back onto the Board.
// Real Git evidence that a run's branch is finished: 'merged' | 'closed_local' | null. Fails open (null = stays Active)
// when the local branch list is unknown, and never closes the base branch or the branch that is checked out now.
// Fallback twin of lib/studio.mjs branchClosedReason (used only when the server sends no activeRuns): a non-PASS run
// on a local branch, or a parked stash, stays Active even after main advances.
function branchClosedReason(r, git) {
  if (!git || !Array.isArray(git.localBranches) || !git.localBranches.length) return null;
  if (typeof r.branch !== 'string' || !r.branch || r.branch === git.baseBranch || r.branch === git.branch) return null;
  const stashed = Array.isArray(git.stashedBranches) ? git.stashedBranches.includes(r.branch) : null;
  if (stashed) return null;
  // stashedBranches === null: the server could not read the stash list, so a gone failure may still be parked.
  if (!git.localBranches.includes(r.branch)) return git.stashedBranches === null && r.verdict !== 'PASS' ? null : 'closed_local';
  if (r.verdict !== 'PASS') return null;
  if (r.commit_sha !== undefined) return null; // only legacy receipts use the ancestry heuristic
  if (Array.isArray(git.mergedBranches) && git.mergedBranches.includes(r.branch)) {
    if (!Array.isArray(git.atBaseBranches)) return null; // at-base comparison unavailable: fail open (stays Active)
    if (!git.atBaseBranches.includes(r.branch)) return 'merged';
  }
  return null;
}
function splitRuns(runs, dismissed, git) {
  const seen = new Set();
  const latestPerBranch = [];
  const superseded = [];
  for (const r of runs) {
    const k = r.branch || r.timestamp;
    if (seen.has(k)) superseded.push(r);
    else { seen.add(k); latestPerBranch.push(r); }
  }
  const activeRuns = [];
  const archivedLatest = [];
  const closed = []; // [run, closedReason]
  for (const r of latestPerBranch) {
    if (PAUSED.has(r.verdict) || dismissed.has(runKey(r))) { archivedLatest.push(r); continue; }
    const why = branchClosedReason(r, git);
    if (why) closed.push([r, why]); else activeRuns.push(r);
  }
  return { activeRuns, archivedLatest, superseded, closed };
}

// The PR a card represents: the server-reconciled PR wins (a replacement PR is linked, never the old receipt's); the
// receipt link is a fallback. { url, number } — number parsed from a /pull/N link when GitHub did not send it.
function prOf(r) {
  const bp = r.board && r.board.pr;
  const url = bp ? safeUrl(bp.url) : safeUrl(r.pr_url);
  let number = bp && Number.isInteger(bp.number) ? bp.number : null;
  if (number === null && url) { const m = /\/pull\/(\d+)(?:[/?#]|$)/.exec(url); if (m) number = Number(m[1]); }
  return url || number !== null ? { url, number } : null;
}
const prTag = (r) => { const p = prOf(r); return p && p.number !== null ? 'PR #' + p.number : 'PR'; };

// History & Archive pills are always calm: nothing there is waiting on the founder, so it never says "Needs Your Eye"
// and never uses a warning color. "Merged" only with the server's merge PROOF (merged commit or confirmed merged PR).
function historyLabel(r, mode, closedReason) {
  // Red → green: a failed run the server proved was later fixed (branch merged / newest run on it passed) wears a calm
  // green "✓ Resolved" pill instead of any failure wording.
  if (r.board && r.board.resolved === true) return { text: '✓ ' + (typeof r.board.resolvedLabel === 'string' && r.board.resolvedLabel ? r.board.resolvedLabel : 'Resolved'), kind: 'ok', resolved: true };
  if (mode === 'closed') {
    if (r.board && r.board.verifiedMerge) { const p = prOf(r); return { text: p && p.number !== null ? 'Merged (PR #' + p.number + ')' : 'Merged', kind: 'ok' }; }
    if (closedReason === 'pr_closed') return { text: 'Closed without merge', kind: '' };
    if (closedReason === 'merged') return { text: 'Closed · Merge not verified', kind: '' };
    return { text: 'Branch no longer local', kind: '' };
  }
  if (mode === 'superseded') return { text: 'Older attempt', kind: '' };
  if (mode === 'dismissed') return { text: 'Hidden', kind: '' };
  return { text: 'Paused', kind: '' };
}
function closedNote(closedReason, git, r) {
  const base = (git && git.baseBranch) || 'main';
  if (closedReason === 'merged') return r && r.board && r.board.verifiedMerge ? 'Merged into ' + base : 'Branch merged into ' + base;
  if (closedReason === 'closed_local') return 'Branch no longer local';
  if (closedReason === 'pr_closed') return 'PR closed without merging';
  return '';
}
// Active pill from the server's reconciled evidence (receipt + local Git + live GitHub PR); falls back to the receipt.
// An open PR whose code moved after the last Studio run (e.g. a verified fix pushed by hand) is calm
// "Updated Since Last Run" — never a yellow "Needs Your Eye" claiming nothing happened.
const BOARD_LABELS = {
  ready: (r) => ({ text: prTag(r) + ' Ready for Decision', kind: 'ok' }),
  passed_local: () => ({ text: 'Passed Locally', kind: 'ok' }),
  pr_unverified: () => ({ text: 'Review Passed · PR Unverified', kind: 'ok' }),
  pr_not_open: () => ({ text: 'Review Passed · PR Not Open', kind: '' }),
  pr_draft: (r) => ({ text: prTag(r) + ' Draft', kind: '' }),
  changes_since_review: (r) => ({ text: prTag(r) + ' Open · Updated Since Last Run', kind: 'info' }),
  pr_open: (r) => ({ text: prTag(r) + ' Open', kind: '' }),
  pr_unreviewed: (r) => ({ text: prTag(r) + ' Open · Not the Reviewed Code', kind: 'warn' }),
  parked: () => ({ text: 'Work Parked · Review Needed', kind: 'warn' }),
  needs_eye: (r) => (r.board && r.board.pr && r.board.pr.state !== 'CLOSED' && r.board.pr.state !== 'MERGED' && r.board.codeUpdatedSinceRun
    ? { text: prTag(r) + ' Open · Updated Since Last Run', kind: 'info' } : { text: 'Needs Your Eye', kind: 'warn' }),
};
function activeLabel(r) {
  const f = r.board && BOARD_LABELS[r.board.status];
  return f ? f(r) : verdictLabel(r.verdict, r.pr_url);
}
const shortBranch = (b) => (b.length > 48 ? b.slice(0, 45) + '…' : b);

function runCard(r, mode, closedReason, git) {
  const active = mode === 'active';
  const lab = active ? activeLabel(r) : historyLabel(r, mode, closedReason);
  const pass = r.verdict === 'PASS';
  const prOnly = r.board && r.board.kind === 'pr';
  const stashOnly = r.board && r.board.kind === 'stash';
  const prInfo = prOf(r);
  const pr = prInfo ? prInfo.url : null;
  const models = (r.model_build || 'default') + ' / ' + (r.model_review || 'default');
  // An open PR whose GitHub code moved after the failed run: the old failure text no longer describes it.
  const updatedPr = active && r.board && r.board.status === 'needs_eye' && lab.kind === 'info';
  // A parked stash: say plainly why it stays on the Board, without promising what any Git command will do to it.
  const parked = active && r.board && r.board.status === 'parked';
  // "When" never blurs into "how long": a real run receipt says Ran / Took; a PR-only card carries GitHub's last update
  // time; a stash-only card has no run time at all.
  const when = ago(r.timestamp);
  const timeText = prOnly ? (when ? 'Updated ' + when : '')
    : stashOnly ? ''
    : [when ? 'Ran ' + when : '', dur(r.duration_ms) ? 'Took ' + dur(r.duration_ms) : '', attemptText(r)].filter(Boolean).join(' · ');
  const summary = updatedPr ? 'New code was pushed to this pull request after the last Studio run stopped, so that run’s result no longer describes it. Review the PR on GitHub, or run it again for a fresh check.'
    : parked ? 'Unfinished work from an earlier queue run is still parked in a local Git stash on ' + (r.branch || 'this branch') + '. Review or resolve the branch in Git to move it to History.'
    : stashOnly ? 'Work from a queue run is parked on this branch, but its run receipt could not be found. Restore the stash to review it.'
    : pass || prOnly ? '' : mode === 'closed'
    ? (closedReason === 'merged' ? 'This run stopped before passing; its branch was later merged.' : closedReason === 'pr_closed' ? 'This run stopped before passing; its pull request was closed without merging.' : 'This run stopped before passing; its branch is no longer on this machine.')
    : plainIssueSummary(r);
  const note = mode === 'closed' ? closedNote(closedReason, git, r) : mode === 'superseded' ? 'Newer run exists on this branch' : active && r.board && r.board.metadataUpdatedSinceRun ? 'PR details edited since the run (no new code)' : '';
  const action = active ? h('button', { class: 'btn dismiss', title: 'Hides this card in this browser only; does not change Git or GitHub', onclick: () => setDismissed(r, true) }, 'Hide from board')
    : mode === 'dismissed' ? h('button', { class: 'btn dismiss', title: 'Put back on the Board', onclick: () => setDismissed(r, false) }, 'Restore') : null;
  // Needs Your Eye / Work Parked: one click copies a curated, privacy-safe prompt for the Architect (both views).
  const fixBtn = active && needsEye(r)
    ? h('button', { type: 'button', class: 'btn dev-only', 'data-action': 'copy-fix-prompt', title: 'Copies a plain-English prompt (no raw logs) to paste into Antigravity',
      onclick: () => copyText(buildFixPrompt(r, S.state && S.state.project), 'Copied prompt for Architect', 'Paste it into Antigravity to inspect and resolve this card.') }, 'Copy Fix Prompt for Architect')
    : null;
  // Every card says which PR and branch it represents, in BOTH Founder and Developer View.
  const prPill = prInfo && prInfo.number !== null
    ? (pr ? h('a', { class: 'badge prpill', href: pr, target: '_blank', rel: 'noopener noreferrer', title: 'Open PR #' + prInfo.number + ' on GitHub' }, 'PR #' + prInfo.number)
      : h('span', { class: 'badge prpill', text: 'PR #' + prInfo.number }))
    : null;
  const branchPill = typeof r.branch === 'string' && r.branch ? h('span', { class: 'badge mono branchpill', title: r.branch, text: shortBranch(r.branch) }) : null;
  return h('article', { class: 'card ' + (lab.kind || ''), 'data-needs-eye': active && needsEye(r) ? 'true' : null },
    h('div', { class: 'head' },
      h('span', { class: 'badge status ' + lab.kind + (lab.resolved ? ' resolved' : ''), 'data-resolved': lab.resolved ? 'true' : null, text: lab.text }),
      prPill, branchPill,
      note ? h('span', { class: 'meta', text: note }) : null,
      h('span', { class: 'badge mono dev-only', text: String(r.verdict || '-') }),
      timeText ? h('span', { class: 'meta', title: fullTime(r.timestamp), text: timeText }) : null),
    h('div', { class: 'ctitle', text: humanTitle(r) }),
    h('div', { class: 'meta mono dev-only', text: [r.branch, 'rounds ' + (r.rounds ?? '-') + '/' + (r.max_rounds ?? '-'), 'models ' + models, 'sandbox ' + (r.sandbox || '-'), r.queue_id ? 'queue ' + r.queue_id : null, r.pr_url ? 'PR ' + r.pr_url : null].filter(Boolean).join('  ·  ') }),
    summary ? h('p', { class: 'plainissue plain-only', text: summary }) : null,
    !pass && r.issue ? h('p', { class: 'issue dev-only', text: r.issue }) : null,
    // A Learning Card only ever comes from a real run receipt: a receipt-free GitHub PR never gets an invented one.
    prOnly ? null : learnCard(r.learning),
    !pass && r.last_blockers ? h('details', { class: 'dev-only' }, h('summary', { text: 'View saved blockers' }), h('pre', { class: 'mono', text: r.last_blockers })) : null,
    pr || action ? h('div', { class: 'foot' }, action, fixBtn, h('span', { class: 'spacer' }), pr ? h('a', { class: 'btn primary', href: pr, target: '_blank', rel: 'noopener noreferrer' }, 'Open PR on GitHub ↗') : null) : null);
}

const GEARS = [
  { id: 'single', n: 1, name: 'Gear 1 · Single Run', desc: '1 focused task → 1 branch → 1 reviewed PR' },
  { id: 'queue', n: 2, name: 'Gear 2 · Independent Queue', desc: 'Unrelated tasks off main (up to 5 per batch · tick Open PR on PASS to chain)' },
  { id: 'mission', n: 3, name: 'Gear 3 · Linked Mission', desc: 'Dependent tasks stacked in order on 1 shared branch (up to 5 per batch)' },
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

// The rail matches what was actually launched: a dry run only checks the plan, a plan review never builds, and the
// last step of a real run says "PR Ready" only when a pull-request link was really printed.
function jobSteps(job) {
  if (job.dryRun) return [['plan', 'Check Config & Brief'], ['done', 'Dry Run Plan Checked']];
  if (job.mode === 'plan-review') {
    return [['sync', 'Read Brief'], ['review', 'Codex Plan Check'], ['done', job.planSaved ? 'Plan Card Saved' : job.status === 'done' ? 'Not Saved' : 'Save Plan Card']];
  }
  const last = job.prUrl ? 'PR Ready' : job.pr && job.status === 'done' ? 'Finished (No PR Opened)' : 'Passed Locally';
  return [...STEPS.slice(0, 4), ['done', last]];
}
function planJobLabel(job) {
  const saved = job.planSaved ? ' (Card Saved)' : ' (Not Saved)';
  if (job.planVerdict === 'APPROVE') return { t: job.planSaved ? 'Plan Approved (Card Saved)' : 'Approved (Not Saved)', k: job.planSaved ? 'ok' : 'warn' };
  if (job.planVerdict === 'REVISE') return { t: 'Revise Requested' + saved, k: 'warn' };
  if (job.planVerdict) return { t: 'Plan Review Did Not Finish' + saved, k: 'warn' };
  return { t: 'Plan Review Did Not Finish', k: 'warn' };
}
// Honest status badge. A stop is "clean" only when nothing had to be force-killed and no cleanup warning was raised.
function jobLabel(job) {
  const unconfirmed = Boolean(job.cleanupWarning || job.forcedKill);
  if (job.cancelled && job.status === 'running') return { t: 'Stopping…', k: 'warn' };
  if (unconfirmed) return { t: job.cancelled ? 'Stop Unconfirmed' : 'Cleanup Unconfirmed', k: 'err' };
  if (job.cancelled) return { t: 'Stopped cleanly', k: '' };
  if (job.status === 'running') return { t: 'Running', k: '' };
  if (job.mode === 'plan-review' && !job.dryRun) return planJobLabel(job);
  if (job.status !== 'done') return { t: 'Needs Your Eye', k: 'warn' };
  if (job.dryRun) return { t: 'Dry Run Plan Checked', k: 'ok' };
  if (job.prUrl) return { t: 'PR Ready', k: 'ok' };
  return job.pr ? { t: 'Finished (No PR Opened)', k: 'warn' } : { t: 'Passed Locally', k: 'ok' };
}
function jobPlainSummary(job) {
  if (job.cleanupWarning) return job.cleanupWarning;
  if (job.cancelled) return 'The run was stopped and every worker process was confirmed gone.';
  if (job.mode === 'plan-review' && !job.dryRun) {
    const saved = job.planSaved ? 'The plan card was saved.' : 'The plan card was NOT saved.';
    if (job.planVerdict === 'APPROVE') return 'The plan was approved. ' + saved;
    if (job.planVerdict === 'REVISE') return 'The plan needs changes before building. ' + saved;
    return 'The plan review did not finish. ' + saved;
  }
  if (job.status !== 'done') return 'The run stopped before finishing and needs a look. Nothing was merged.';
  if (job.dryRun) return 'Practice run only: the plan checked out and nothing was changed.';
  if (job.prUrl) return 'Passed review and a pull request is open, ready for your merge decision.';
  return job.pr ? 'Finished, but no pull request was opened — check the run card for details.' : 'Passed review on this machine. No pull request was requested.';
}

// Explicit per-step evidence from the server (job.stepStatus: sync, check, build, test, review, pr → pending | running |
// done | skipped | failed | unknown). A step the run moved past without doing is shown as skipped, never ticked.
// Checks and Tests are separate steps, each with its OWN evidence: a skipped test run is never folded into a tick.
const STEP_CLASS = { done: 'done', running: 'active', failed: 'failed', skipped: 'skipped', unknown: 'unknown', pending: '' };
function evidenceSteps(job) {
  const s = job.stepStatus;
  const last = job.pr
    ? [s.pr, s.pr === 'done' ? 'PR Ready' : s.pr === 'failed' ? 'PR Not Opened' : s.pr === 'unknown' ? 'Finished (No PR Opened)' : 'Open PR']
    : [job.status === 'done' ? 'done' : job.status === 'failed' ? 'skipped' : 'pending', 'Passed Locally'];
  return [
    [s.sync, 'Sync main'], [s.build, 'Claude Build'], [s.check, 'Project Checks'], [s.test, 'Tests'], [s.review, 'Codex Review'], last,
  ].map(([st, label]) => [STEP_CLASS[st] ?? '', label, st]);
}
// Idle copy never contradicts the Run button: "press Run" only when Run is actually enabled for the selected gear.
function idleNote(blocked, gearId) {
  if (!blocked) return 'No run launched from Studio yet. Pick a gear, then press Run.';
  if (blocked === 'needs-brief') return 'Ready to run once a fresh brief is prepared.';
  if (blocked === 'needs-queue') return 'Ready to run once briefs are queued.';
  if (blocked === 'queue-refused') return 'Ready to run once the queued briefs above are fixed.';
  if (blocked === 'unverifiable') return gearId === 'single' ? 'This brief can only be run from the terminal.' : 'This batch can only be run from the terminal.';
  return 'Loading…';
}
function jobView(job, blocked, gearId) {
  if (!job) return [h('div', { class: 'note', text: idleNote(blocked, gearId) })];
  let rows;
  if (job.stepStatus && !job.dryRun && job.mode !== 'plan-review') rows = evidenceSteps(job);
  else {
    const rail = jobSteps(job);
    const reached = reachedStage(job);
    // Rails without a matching key for the current stage (dry run, plan review) sit on their first step until done.
    const at = Math.max(0, rail.findIndex(([k]) => k === reached));
    rows = rail.map(([, label], i) => [job.status === 'done' || i < at ? 'done' : i === at ? (job.status === 'failed' ? 'failed' : 'active') : '', label, null]);
  }
  const steps = h('ol', { class: 'steps' }, rows.map(([cls, label, st], i) => h('li', { class: 'step ' + cls, 'data-step-status': st || null },
    h('span', { class: 'n', text: cls === 'done' ? '✓' : cls === 'failed' ? '!' : cls === 'skipped' ? '–' : cls === 'unknown' ? '?' : String(i + 1) }),
    h('span', { text: label + (cls === 'skipped' ? ' · skipped' : cls === 'unknown' ? ' · not confirmed' : '') }))));
  const label = jobLabel(job);
  const gear = GEARS.find((g) => g.id === job.mode);
  const name = job.mode === 'plan-review' ? 'Check Plan First' : gear ? gear.name : job.mode;
  const safePr = safeUrl(job.prUrl);
  return [
    steps,
    h('div', { class: 'jobmeta' },
      h('span', { class: 'badge ' + label.k, text: label.t }),
      h('span', { class: 'meta', text: name + (job.dryRun ? ' · Dry Run' : '') + ' · started ' + ago(job.startedAt) }),
      safePr ? h('a', { class: 'btn', href: safePr, target: '_blank', rel: 'noopener noreferrer' }, 'Open PR on GitHub ↗') : null,
      h('span', { class: 'meta mono dev-only', text: (job.branch || '') + (job.exitCode !== null && job.exitCode !== undefined ? '  ·  exit ' + job.exitCode : '') })),
    job.cancelled && job.status === 'running' ? h('div', { class: 'note', text: 'Stopping… giving the workers a few seconds to shut down safely.' }) : null,
    // Shown in BOTH Founder and Developer View: a surviving worker is never hidden behind a toggle.
    job.cleanupWarning || job.forcedKill ? h('div', { class: 'note err', role: 'alert', text: job.cleanupWarning || 'Stop required a forced kill — check for leftover processes before retrying.' }) : null,
    job.logTail?.length ? h('details', { class: 'dev-only' }, h('summary', { text: 'Raw output' }), h('pre', { class: 'mono', text: job.logTail.join('\n') })) : null,
  ];
}

// Gear 1 plan-review badge. "Plan Rubric Ready" only when the saved card is APPROVE, has criteria, matches the exact
// brief bytes, AND was approved for the branch this run would really use (typed branch, else the brief's branch).
// The ONE Gear 1 branch rule, shared by the plan badge and the launch request: the typed branch, else the brief's.
// A closed brief (merged / archived) never pre-fills its dead branch.
function effectiveBranch(st) {
  const typed = (S.launch.singleBranch || '').trim();
  if (typed) return typed;
  return st?.project && !st.project.briefClosedReason ? st.project.builderBriefBranch || '' : '';
}
// Gear 1 can only run a FRESH brief: a missing brief or one that already ran and closed blocks Run + Check Plan First.
function singleBlocked(st) {
  return !st?.project?.hasBuilderBrief || Boolean(st.project.briefClosedReason);
}
// The batch Gears 2 and 3 would really run, under the SAME selection contract as the queue runner (lib/queue.mjs):
// briefs in name order, the first maxItems of them (default 5) form the batch, and the whole batch is refused when the
// queue folder holds a brief the runner refuses to start on (secret-style name, symlink, non-file) or when a brief
// INSIDE the batch fails its preflight. Briefs past the cap simply wait for a later batch.
// The server leaves UNREADABLE briefs out of the pending list (it only warns), but the runner still lists them in name order
// and fails its preflight when one lands inside the batch — so they are folded back in here, in that same order.
// Gear 2 also enforces the runner's per-brief branch rules (no protected branch, no two briefs on one branch); Gear 3
// sends every step to the one mission branch, so per-brief branches do not matter there.
const QUEUE_REFUSED = /refuse to start|queue folder could not be read/;
const QUEUE_UNREADABLE = /^(.+): could not be read safely$/;
const QUEUE_OVERSIZED = /: larger than 2 MB/;
const PROTECTED_BRANCHES = ['main', 'master', 'HEAD'];
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// Full git check-ref-format --branch rules in pure JS so Gear 2 never advertises or submits a branch Git will reject.
function isValidGitBranch(name) {
  if (typeof name !== 'string' || !name || name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  if (/[\x00-\x1f\x7f\s~^:?*[\\]/.test(name) || name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  return name.split('/').every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'));
}
function queueBatch(st, gearId) {
  const q = (st && st.queue) || {};
  const pending = Array.isArray(q.pending) ? q.pending.filter((b) => b && typeof b === 'object') : [];
  const max = Number.isInteger(q.maxItems) && q.maxItems > 0 ? q.maxItems : 5;
  const warnings = Array.isArray(q.warnings) ? q.warnings.filter((w) => typeof w === 'string') : [];
  const unreadable = warnings.map((w) => QUEUE_UNREADABLE.exec(w)).filter(Boolean)
    .map((m) => ({ file: m[1], title: m[1], branch: null, eligible: false, unreadable: true }));
  const all = [...pending, ...unreadable].sort((a, b) => byCodeUnit(String(a.file || ''), String(b.file || '')));
  const batch = all.slice(0, max);
  const inBatch = new Set(batch.map((b) => b.file));
  const fileOf = (w) => (all.find((b) => b.file && w.startsWith(b.file + ': ')) || {}).file;
  const branchProblems = [];
  const modelProblems = [];
  const L = S.launch || {};
  const ovBuild = (L.modelBuild || '').trim();
  const ovReview = (L.modelReview || '').trim();
  const envBuild = (st && st.doctor && st.doctor.env && st.doctor.env.model_build) || '';
  const envReview = (st && st.doctor && st.doctor.env && st.doctor.env.model_review) || '';
  const effModel = (ov, briefM, envM) => {
    const raw = ov || (typeof briefM === 'string' ? briefM.trim() : '') || (typeof envM === 'string' ? envM.trim() : '');
    return raw && raw.toLowerCase() === 'auto' ? '' : raw;
  };
  for (const b of batch) {
    if (b.eligible === false) continue;
    const mb = effModel(ovBuild, b.modelBuild, envBuild);
    const mr = effModel(ovReview, b.modelReview, envReview);
    if (mb && mb.startsWith('-')) modelProblems.push(briefName(b) + ' has an invalid build model (' + mb + ')');
    if (mr && mr.startsWith('-')) modelProblems.push(briefName(b) + ' has an invalid review model (' + mr + ')');
  }
  if (gearId !== 'mission') {
    const seen = new Map();
    for (const b of batch) {
      if (b.eligible === false || typeof b.branch !== 'string' || !b.branch) continue;
      if (PROTECTED_BRANCHES.includes(b.branch)) branchProblems.push(briefName(b) + ' targets ' + b.branch + ', which is protected (use a feature branch)');
      else if (!isValidGitBranch(b.branch)) branchProblems.push(briefName(b) + ' has an invalid branch name (' + b.branch + ')');
      else if (seen.has(b.branch)) branchProblems.push(briefName(seen.get(b.branch)) + ' and ' + briefName(b) + ' both target ' + b.branch);
      if (!seen.has(b.branch)) seen.set(b.branch, b);
    }
  }
  return {
    waiting: all.length, max, batch, later: all.length - batch.length,
    refusal: warnings.find((w) => QUEUE_REFUSED.test(w)) || '',
    broken: batch.filter((b) => b.eligible === false),
    branchProblems,
    modelProblems,
    // Only heads-ups about the batch Run would really start (a problem file past the cap is not this batch's concern).
    otherWarnings: warnings.filter((w) => {
      if (QUEUE_REFUSED.test(w) || /preflight will fail/.test(w) || QUEUE_UNREADABLE.test(w)) return false;
      const f = fileOf(w);
      if (f && !inBatch.has(f)) return false;
      // An oversized brief only blocks while Studio cannot verify its models; otherwise its "will not launch" text would lie.
      if (QUEUE_OVERSIZED.test(w) && !launchUnverifiable(st, gearId)) return false;
      return true;
    }),
  };
}
// Why the selected gear cannot launch right now ('' when it can). The ONE guard shared by the Run button, the job
// panel refresh, and doLaunch — so a blocked gear can never be submitted.
function launchBlockedReason(st, gearId) {
  if (!st) return 'Loading…';
  if (gearId === 'single' && singleBlocked(st)) return 'needs-brief';
  if (gearId === 'queue' || gearId === 'mission') {
    const q = queueBatch(st, gearId);
    if (q.refusal) return 'queue-refused';
    if (!q.waiting) return 'needs-queue';
    if (q.broken.length || q.branchProblems.length || q.modelProblems.length) return 'queue-refused';
  }
  return launchUnverifiable(st, gearId) ? 'unverifiable' : '';
}
const briefName = (b) => String((b && (b.title || b.file)) || 'Untitled brief');
// "What will run next", shown ABOVE the Run controls: exactly what pressing Run would start, or why it cannot.
function nextRunPreview(st, g) {
  const box = (kind, title, ...kids) => h('div', { class: 'nextrun' + (kind ? ' ' + kind : ''), 'data-nextrun': g.id }, h('strong', { text: title }), ...kids);
  if (g.id === 'single') {
    const p = st.project || {};
    if (!p.hasBuilderBrief) return box('', 'Waiting for brief from Antigravity', h('div', { class: 'muted', text: 'Approve a brief with your Architect in Antigravity, then run it here.' }));
    if (p.briefClosedReason) return box('', 'Last brief already closed', h('div', { class: 'muted', text: 'That brief already ran and its branch is closed. Gear 1 unlocks when your Architect writes a fresh brief.' }));
    const br = effectiveBranch(st);
    return box('', 'What will run next',
      h('div', { text: 'Next brief: ' + (p.builderBriefTitle || 'Untitled brief') }),
      h('div', { id: 'nextbranch', class: 'muted', text: br ? 'Branch: ' + br : 'Branch: not set yet' }));
  }
  const q = queueBatch(st, g.id);
  // A refusal comes first: a queue holding only refused files is NOT empty, and saying so would hide the real problem.
  if (q.refusal) return box('warn', 'This batch will not start', h('div', { text: 'The queue would refuse to start: ' + q.refusal + '. Fix or remove that file, then run.' }));
  if (!q.waiting) return box('', 'Waiting for queued briefs', h('div', { class: 'muted', text: 'No briefs are queued yet. Gear ' + g.n + ' unlocks once your Architect queues approved briefs.' }));
  if (q.broken.length) {
    return box('warn', 'This batch will not start', h('div', { text: (q.broken.length === 1 ? 'A brief in this batch could not be read (' : 'Briefs in this batch could not be read (')
      + q.broken.map(briefName).join(', ') + '), so the whole batch would stop before its first step. Fix ' + (q.broken.length === 1 ? 'it' : 'them') + ', then run.' }));
  }
  if (q.branchProblems.length) {
    return box('warn', 'This batch will not start', h('div', { text: 'The queue would stop before its first step: ' + q.branchProblems.join('; ') + '. Give each brief its own feature branch, then run.' }));
  }
  if (q.modelProblems.length) {
    return box('warn', 'This batch will not start', h('div', { text: 'The queue would stop before its first step: ' + q.modelProblems.join('; ') + '. Use a valid model name (cannot start with "-"), then run.' }));
  }
  const n = q.batch.length;
  return box('', 'Next batch: ' + n + ' brief' + (n === 1 ? '' : 's') + (q.later ? ' of ' + q.waiting + ' waiting' : ''),
    h('ol', {}, q.batch.map((b) => h('li', { text: briefName(b) }))),
    q.later ? h('div', { class: 'muted', text: q.later + ' more brief' + (q.later === 1 ? ' waits' : 's wait') + ' for a later batch (up to ' + q.max + ' run per batch).' }) : null,
    q.otherWarnings.length ? h('div', { class: 'muted', text: 'Heads up: ' + q.otherWarnings.join('; ') }) : null);
}
// Expanded when there is something to launch or watch (fresh brief, waiting queue briefs, a running job), or when the
// founder opened it for this project; otherwise it rests as one slim bar.
function launcherAuto(st) {
  const fresh = Boolean(st.project.hasBuilderBrief && !st.project.briefClosedReason);
  return fresh || (st.queue?.pending?.length || 0) > 0;
}
// Launcher state follows the brief's identity: when a fresh brief arrives, a brief closes, or new briefs are queued, a
// manual collapse and a branch typed for the OLD brief are both dropped (auto open/close again, branch from the new
// brief). Gear 1's branch follows a FRESH brief until typed over; a closed brief never pre-fills its dead branch.
function briefIdentity(st) {
  const p = st.project || {};
  if (p.hasBuilderBrief && !p.briefClosedReason) return 'fresh:' + (p.builderBriefSha256 || p.builderBriefTitle || '') + '|' + (p.builderBriefBranch || '');
  return p.briefClosedReason ? 'closed:' + (p.builderBriefSha256 || p.builderBriefTitle || '') : 'none';
}
function reconcileLauncher(L, st) {
  const brief = briefIdentity(st);
  const queued = ((st.queue && st.queue.pending) || []).map((b) => b.file || b.title || '').join(',');
  if (L.briefId !== undefined && L.briefId !== brief) { L.singleBranchEdited = false; L.singleBranch = ''; L.expanded = null; }
  if (L.queueId !== undefined && L.queueId !== queued && queued) L.expanded = null;
  L.briefId = brief;
  L.queueId = queued;
  if (!L.singleBranchEdited) L.singleBranch = st.project.briefClosedReason ? '' : st.project.builderBriefBranch || '';
}
function launcherExpanded(st) {
  if (S.job?.status === 'running') return true;
  const L = S.launch;
  return typeof L.expanded === 'boolean' ? L.expanded : launcherAuto(st);
}
function planBadge(st) {
  const pr = st.planReview;
  const eff = effectiveBranch(st);
  // A brief whose branch is confirmed closed (merged or gone, with a logged run) is history: its old review is not a blocker.
  if (st.project && st.project.briefClosedReason) return { t: 'Merged / Archived', k: '', note: 'This brief already ran and its branch is closed, so its old plan review no longer applies. Write a new brief for the next task.' };
  if (!pr) return { t: 'No Plan Review Yet', k: '', note: 'Optional: Check Plan First reviews the brief before any code is written.' };
  const v = String(pr.verdict || '').toUpperCase();
  // The saved card is about a DIFFERENT brief: its verdict (approve or revise) says nothing about this one.
  if (!pr.briefHashMatches) {
    return { t: 'Brief changed', k: 'warn', note: v === 'APPROVE'
      ? 'The brief was edited after it was approved — its checklist will not be used until you review again.'
      : 'The brief was edited after its last plan review, so that review no longer applies — check the plan again for a fresh verdict.' };
  }
  if (v === 'REVISE') return { t: 'Revise requested', k: 'warn', note: 'The last plan review asked for changes' + (pr.blockerCount ? ' (' + pr.blockerCount + ' to fix)' : '') + ' — update the brief, then review again.' };
  if (v !== 'APPROVE') return { t: 'Plan review did not finish', k: 'warn', note: 'Run Check Plan First again to get a verdict.' };
  if (!pr.rubricEligibleBase) return { t: 'No checklist saved', k: 'warn', note: 'The approved plan has no acceptance checklist — review again.' };
  if (pr.branch !== eff) return { t: 'Different branch', k: 'warn', note: 'The plan was approved for a different branch, so its checklist will not be used for this one.' };
  return { t: 'Plan Rubric Ready', k: 'ok', note: pr.criteriaCount + ' acceptance check' + (pr.criteriaCount === 1 ? '' : 's') + ' locked in for this run.' };
}
function planBox(st) {
  const b = planBadge(st);
  return [h('span', { class: 'badge ' + b.k, text: b.t }), h('span', { class: 'muted small', text: b.note }),
    st.planReview?.branch && !st.project?.briefClosedReason ? h('span', { class: 'meta mono dev-only', text: 'approved for ' + st.planReview.branch }) : null];
}
function updateNextBranch() {
  const el = $('#nextbranch');
  if (el && S.state) { const br = effectiveBranch(S.state); el.textContent = br ? 'Branch: ' + br : 'Branch: not set yet'; }
}
function updatePlanBox() {
  const box = $('#planbox');
  if (box && S.state) box.replaceChildren(...planBox(S.state).filter(Boolean));
}
function updateLaunchPreview() {
  if (!S.state) return;
  const g = GEARS.find((x) => x.id === S.gear) || GEARS[0];
  const wrap = $('#nextrunwrap');
  if (wrap) wrap.replaceChildren(nextRunPreview(S.state, g));
  const unv = $('#unverifiable-note');
  if (unv) {
    const msg = launchUnverifiable(S.state, g.id);
    unv.textContent = msg || '';
    unv.hidden = !msg;
  }
  updateJob();
}

const HINTS = {
  'Open PR on PASS': 'Push branch and open a GitHub PR automatically after Codex approves',
  'Dry Run': 'Preview exact commands and checks without editing files or calling AI models',
  'Check Plan First': 'Ask Codex to check the brief for traps and broken seams before coding',
};
function launchPanel(st) {
  const g = GEARS.find((x) => x.id === S.gear) || GEARS[0];
  const L = S.launch;
  const running = S.job?.status === 'running';
  const toggle = (open) => { L.expanded = open; renderCanvas(); };
  if (!launcherExpanded(st)) {
    // The slim bar tells the truth about what is waiting even when the founder collapsed it by hand.
    const waitingN = st.queue?.pending?.length || 0;
    const fresh = Boolean(st.project.hasBuilderBrief && !st.project.briefClosedReason);
    const why = fresh ? 'Fresh brief ready' + (st.project.builderBriefTitle ? ': ' + st.project.builderBriefTitle : '')
      : waitingN ? waitingN + ' queued brief' + (waitingN === 1 ? '' : 's') + ' waiting' : 'Waiting for brief from Antigravity';
    return h('section', { class: 'panel launcher-panel collapsed dev-only', 'data-launcher': 'collapsed' },
      h('strong', { text: 'Run Approved Brief from Antigravity' }), why ? h('span', { class: 'muted small', text: '· ' + why }) : null,
      h('span', { class: 'spacer' }), helpLink('launch'),
      h('button', { type: 'button', id: 'launcher-toggle', class: 'btn', 'aria-expanded': 'false', onclick: () => toggle(true) }, 'Expand'));
  }
  const blocked = g.id === 'single' && singleBlocked(st);
  const runBlocked = Boolean(launchBlockedReason(st, g.id));
  const unverifiable = launchUnverifiable(st, g.id);
  // Gear 1 and Gear 3 keep SEPARATE branch fields: a Gear 3 mission never inherits Gear 1's branch (or vice versa).
  const branchKey = g.id === 'single' ? 'singleBranch' : 'missionBranch';
  const field = (key, attrs) => h('input', { class: 'field', value: L[key], oninput: (e) => {
    L[key] = e.target.value;
    if (key === 'singleBranch') { L.singleBranchEdited = e.target.value.trim() !== ''; updatePlanBox(); updateNextBranch(); }
    if (key === 'modelBuild' || key === 'modelReview') { renderInspector(); updateLaunchPreview(); } // 3-LLM CREW, preview, and Run guard follow overrides live
  }, ...attrs });
  const check = (key, label, cls) => h('label', { class: 'toggle ' + (cls || ''), title: HINTS[label] }, h('input', { type: 'checkbox', checked: L[key], onchange: (e) => { L[key] = e.target.checked; } }), h('span', { text: label }));
  const hint = (label) => h('div', { class: 'hint' }, h('strong', { text: label }), ' — ' + HINTS[label]);
  const placeholder = g.id === 'single' ? (st.project.briefClosedReason || !st.project.builderBriefBranch ? 'feat/my-next-task' : st.project.builderBriefBranch) : 'feat/my-mission';
  return h('section', { class: 'panel launcher-panel dev-only', 'data-launcher': 'expanded' },
    h('div', { class: 'phead' }, h('strong', { text: 'Run Approved Brief from Antigravity' }), h('span', { class: 'muted small', text: 'Runs on this machine · Single-Pass Review · Max 2 Attempts' }),
      h('span', { class: 'spacer' }), helpLink('launch'),
      running ? null : h('button', { type: 'button', id: 'launcher-toggle', class: 'btn', 'aria-expanded': 'true', onclick: () => toggle(false) }, 'Collapse')),
    h('p', { class: 'sub', text: 'Antigravity runs this automatically after GO — use this panel to launch or stop briefs manually.' }),
    h('div', { class: 'gears' }, GEARS.map((x) => h('button', {
      class: 'gear' + (x.id === g.id ? ' sel' : ''), 'aria-pressed': x.id === g.id ? 'true' : 'false',
      onclick: () => { S.gear = x.id; renderCanvas(); renderInspector(); },
    }, h('span', { class: 'gname', text: x.name }), h('span', { class: 'gdesc', text: x.desc })))),
    h('div', { id: 'nextrunwrap' }, nextRunPreview(st, g)),
    h('div', { class: 'controls' },
      g.id !== 'queue' ? field(branchKey, { class: 'field branch mono', placeholder, 'aria-label': g.id === 'single' ? 'Gear 1 branch name' : 'Gear 3 mission branch name', maxlength: '200' }) : null,
      check('pr', 'Open PR on PASS'),
      check('dryRun', 'Dry Run', 'subtle'),
      field('modelBuild', { class: 'field dev-only mono', placeholder: 'build model', 'aria-label': 'Build model override', maxlength: '120' }),
      field('modelReview', { class: 'field dev-only mono', placeholder: 'review model', 'aria-label': 'Review model override', maxlength: '120' }),
      h('span', { class: 'spacer' }),
      h('button', { id: 'stopbtn', class: 'btn', hidden: !running, onclick: doStop }, 'Stop'),
      g.id === 'single' ? h('button', { id: 'planbtn', class: 'btn', disabled: running || blocked, title: HINTS['Check Plan First'], onclick: doPlanReview }, 'Check Plan First') : null,
      h('button', { id: 'runbtn', class: 'btn primary', disabled: running || runBlocked, onclick: doLaunch }, '▶ Run Gear ' + g.n)),
    h('div', { id: 'unverifiable-note', class: 'muted small', style: 'margin-top:8px', hidden: !unverifiable, text: unverifiable || '' }),
    h('div', { class: 'hints' }, hint('Open PR on PASS'), hint('Dry Run'), g.id === 'single' ? hint('Check Plan First') : null),
    g.id === 'single' && st.project.hasBuilderBrief ? h('div', { id: 'planbox', class: 'planbox' }, planBox(st)) : null,
    g.id === 'single' && st.project.builderBriefTitle && st.project.briefClosedReason ? h('div', { class: 'muted small', style: 'margin-top:8px', text: 'Last brief (already closed): ' + st.project.builderBriefTitle }) : null,
    h('div', { id: 'jobpanel' }, jobView(S.job, launchBlockedReason(st, g.id), g.id)));
}

// Board lists. The server classifies the FULL receipt history (st.activeRuns uncapped, st.historyRuns = newest 50);
// this browser only moves locally dismissed cards into History. Older servers without those lists fall back to splitRuns.
function boardLists(st, dismissed) {
  const byTime = (a, b) => (Date.parse(b[0].timestamp) || 0) - (Date.parse(a[0].timestamp) || 0);
  if (!Array.isArray(st.activeRuns) || !Array.isArray(st.historyRuns)) {
    const { activeRuns, archivedLatest, superseded, closed } = splitRuns(st.runs, dismissed, st.git);
    const history = [
      ...archivedLatest.map((r) => [r, dismissed.has(runKey(r)) ? 'dismissed' : 'archived']),
      ...closed.map(([r, why]) => [r, 'closed', why]),
      ...superseded.map((r) => [r, 'superseded']),
    ].sort(byTime);
    return { activeRuns, history, hiddenHistory: 0 };
  }
  const activeRuns = [];
  const history = [];
  for (const r of st.activeRuns) {
    if (dismissed.has(runKey(r))) history.push([r, 'dismissed']);
    else activeRuns.push(r);
  }
  for (const r of st.historyRuns) {
    const m = r.board && r.board.mode;
    history.push(m === 'closed' ? [r, 'closed', r.board.closedReason] : m === 'superseded' ? [r, 'superseded'] : [r, dismissed.has(runKey(r)) ? 'dismissed' : 'archived']);
  }
  const total = st.boardSummary && Number.isFinite(st.boardSummary.historyCount) ? st.boardSummary.historyCount : st.historyRuns.length;
  return { activeRuns, history: history.sort(byTime), hiddenHistory: Math.max(0, total - st.historyRuns.length) };
}

// The ONE visible-count rule shared by the Board metrics and the left rail: what is on the Board in THIS browser
// (server classification minus locally dismissed cards). The server's open-PR count also covers PRs without a card,
// so only the open PRs whose every card was dismissed here are subtracted from it — never twice.
function visibleBoardCounts(st, dismissed) {
  const { activeRuns } = boardLists(st, dismissed);
  const readyCount = activeRuns.filter((r) => (r.board ? r.board.status === 'ready' : r.verdict === 'PASS' && safeUrl(r.pr_url))).length;
  const needsEyeCount = activeRuns.filter(needsEye).length;
  const openPrKey = (r) => (r && r.board && r.board.pr && r.board.pr.state === 'OPEN' ? String(r.board.pr.url || r.pr_url || r.branch || '') : '');
  const visiblePrKeys = new Set(activeRuns.map(openPrKey).filter(Boolean));
  const hasServerOpenCount = Boolean(st.boardSummary && Number.isFinite(st.boardSummary.openPrCount));
  let openPrCount = visiblePrKeys.size;
  if (hasServerOpenCount) {
    openPrCount = st.boardSummary.openPrCount;
    if (Array.isArray(st.activeRuns) && dismissed.size > 0) {
      const hiddenKeys = new Set();
      for (const r of st.activeRuns) {
        if (!dismissed.has(runKey(r))) continue;
        const k = openPrKey(r);
        if (k && !visiblePrKeys.has(k)) hiddenKeys.add(k);
      }
      openPrCount = Math.max(0, openPrCount - hiddenKeys.size);
    }
  }
  return { activeCount: activeRuns.length, readyCount, needsEyeCount, openPrCount };
}
// How many items of each kind this browser's dismissals hide from a state reply (used to adjust fresh server rail counts).
function dismissalDeltas(st, dismissed) {
  const all = visibleBoardCounts(st, new Set());
  const vis = visibleBoardCounts(st, dismissed);
  return {
    active: Math.max(0, all.activeCount - vis.activeCount),
    needsEye: Math.max(0, all.needsEyeCount - vis.needsEyeCount),
    ready: Math.max(0, all.readyCount - vis.readyCount),
    openPr: Math.max(0, all.openPrCount - vis.openPrCount),
  };
}

function renderBoard(st) {
  const dismissed = dismissedSet(S.activeId);
  const { activeRuns, history, hiddenHistory } = boardLists(st, dismissed);
  // Top metrics: live GitHub open PRs + what is on the Board right now. "Needs Your Eye" counts exactly the cards
  // that say so (an open PR updated since the last run is calm, so it is not counted).
  const counts = visibleBoardCounts(st, dismissed);
  const ready = counts.readyCount;
  const openPrs = counts.openPrCount;
  const eye = counts.needsEyeCount;
  const view = S.boardView === 'history' ? 'history' : 'active';
  const seg = (id, label) => h('button', { class: 'pill', 'aria-pressed': view === id ? 'true' : 'false', onclick: () => { S.boardView = id; renderCanvas(); } }, label);
  const cards = view === 'active'
    ? (activeRuns.length
        ? h('div', { class: 'cards' }, activeRuns.map((r) => runCard(r, 'active', null, st.git)))
        : h('div', { class: 'empty', text: st.runs.length ? 'Board is clear. Merged, closed, and hidden runs live under History & Archive.' : 'No runs yet. When the Builder finishes a task, its Learning Card lands here.' }))
    : (history.length
        ? h('div', { class: 'cards' }, history.map(([r, mode, why]) => runCard(r, mode, why, st.git)))
        : h('div', { class: 'empty', text: 'Nothing in history yet. Merged, closed, hidden, paused, and replaced runs appear here.' }));
  const historyCount = history.length + hiddenHistory;
  const ghNote = st.github && st.github.status && st.github.status !== 'ok' ? 'Live GitHub status is not available right now, so PR counts may be incomplete.' : '';
  if (!isDev()) return founderBoard(st, { activeRuns, history, hiddenHistory, historyCount, ready, openPrs, eye });
  // Decision-first order: what needs a decision sits ABOVE the manual Launch Engine.
  return [
    h('div', { class: 'phead' }, h('h2', { text: 'Mission Board' }), h('span', { class: 'spacer' }), helpLink('board')),
    h('p', { class: 'lede', text: 'Your morning coffee view: open pull requests, what needs your decision, and what is queued next.' }),
    h('div', { class: 'metrics' },
      metric('Open PRs / Ready', openPrs + ' / ' + ready, 'ok', ready ? ready + ' ready for your decision' : null,
        () => focusBoard(() => document.querySelector('.cards'))),
      metric('Needs Your Eye', eye, 'warn', null,
        // Exactly the cards counted above (data-needs-eye), never an unrelated warning card such as an unreviewed PR.
        () => focusBoard(() => [...document.querySelectorAll('.card')].find((c) => c.getAttribute('data-needs-eye') === 'true'))),
      metric('Queued Next', st.queue.pending.length, 'info', null, () => goTab('queue'))),
    ghNote ? h('div', { class: 'muted small', style: 'margin:-10px 0 16px', text: ghNote }) : null,
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Board view' }, seg('active', 'Active (' + activeRuns.length + ')'), seg('history', 'History & Archive (' + historyCount + ')')),
    cards,
    view === 'history' && hiddenHistory ? h('div', { class: 'muted small', text: 'Showing the newest ' + history.length + ' of ' + historyCount + ' history items.' }) : null,
    h('div', { style: 'height:20px' }),
    launchPanel(st),
  ];
}

// ── Founder View Mission Board: Present · Future · Past ──
// The ONE all-clear rule. "Nothing waiting on you" is only ever said when every source of truth agrees: no open board
// card (server list AND this browser's view), no running job, a working tree Git confirmed clean, a live GitHub answer
// that is not mid-refresh, and no OS upgrade due. Anything unknown is never shown as clear.
// A Studio job the founder must still see on the Founder board: a run in progress, or ANY run whose worker cleanup
// could not be confirmed (forced kill / cleanup warning) — a surviving worker is never hidden, and never "all clear".
function founderJobLive(job) {
  return Boolean(job && (job.status === 'running' || job.cleanupWarning || job.forcedKill));
}
function boardAllClear(st, activeRuns) {
  const p = (st && st.project) || {};
  const gh = (st && st.github) || {};
  // Independent of this browser's dismissals (legacy payloads re-split with nothing dismissed): hiding a card locally
  // never makes the board "All clear".
  const serverActive = Array.isArray(st && st.activeRuns) ? st.activeRuns.length
    : splitRuns((st && st.runs) || [], new Set(), st && st.git).activeRuns.length;
  return serverActive === 0 && activeRuns.length === 0
    && (p.dirtyCount ?? 0) === 0
    && (st.git ? st.git.statusOk : undefined) !== false && p.statusOk !== false
    && gh.status === 'ok' && !gh.refreshing
    && !(p.osUpdate && p.osUpdate.updateAvailable)
    && !founderJobLive(S.job) && !founderJobLive(st && st.job)
    && !S.jobRefreshPending;
}
function boardSection(id, title, sub, ...kids) {
  return h('section', { class: 'bsect', 'data-board-section': id, 'aria-labelledby': 'bsect-' + id },
    h('div', { class: 'bhead' }, h('h3', { id: 'bsect-' + id, text: title }), sub ? h('span', { class: 'muted', text: sub }) : null), ...kids);
}
function activeNorthStar(cycles) {
  const c = asCyclesDoc(cycles);
  // Only a cycle that is really active counts: the server may keep an archived cycle's id after every cycle is closed.
  const isActive = (x) => x && x.status === 'active';
  const byId = c.cycles.find((x) => x.id === c.activeCycleId);
  const cy = isActive(byId) ? byId : c.cycles.find(isActive) || null;
  return cy ? { title: plain(cy.cycleTitle).trim(), northStar: plain(cy.northStar).replace(/\s+/g, ' ').trim() } : null;
}
function founderBoard(st, b) {
  const p = st.project || {};
  const gh = st.github || {};
  const live = founderJobLive(S.job);
  const notes = [];
  const note = (kind, text, ...extra) => notes.push(h('div', { class: 'bnote' + (kind ? ' ' + kind : ''), role: kind === 'warn' ? 'status' : null }, h('span', { text }), ...extra));
  // A run in progress is live work: its progress rail shows here even though the Launch Engine is Developer View only.
  // A worker whose cleanup was not confirmed stays here too, with the same warning banner Developer View shows.
  if (live) notes.push(h('div', { class: 'bnote', id: 'founderjob' }, h('div', { class: 'grow' }, jobView(S.job, '', S.gear))));
  else if (S.jobRefreshPending) note('', 'Refreshing latest run status…');
  if (p.statusOk === false || (st.git && st.git.statusOk === false)) {
    note('warn', 'Studio could not read Git status for this project, so it cannot confirm that nothing is left unsaved.');
  } else if ((p.dirtyCount ?? 0) !== 0) {
    const n = Number(p.dirtyCount) || 0;
    note('warn', (n > 0 ? n + ' uncommitted change' + (n === 1 ? '' : 's') : 'Uncommitted changes') + ' on ' + (p.branch || 'this branch') + ' — not saved to Git yet.');
  }
  if (p.osUpdate && p.osUpdate.updateAvailable) {
    note('', 'Project 000 v' + p.osUpdate.cliVersion + ' is ready for this project.', h('button', { type: 'button', class: 'btn', onclick: () => goTab('setup') }, "See What's New"));
  }
  if (gh.status === 'loading' || gh.refreshing) note('', 'Checking GitHub for live pull requests…');
  else if (gh.status !== 'ok') note('', 'Live GitHub status is not available right now, so open pull requests may be missing here.');
  const allClear = boardAllClear(st, b.activeRuns);
  const present = boardSection('present', 'Present', 'Waiting on you',
    notes.length ? h('div', { class: 'bnotes' }, notes) : null,
    allClear ? h('div', { class: 'allclear', role: 'status', 'data-all-clear': 'true' }, h('span', { 'aria-hidden': 'true', text: '✓' }), h('span', { text: 'All clear on ' + (p.branch || 'this branch') + ' — nothing waiting on you.' })) : null,
    b.activeRuns.length ? h('div', { class: 'cards' }, b.activeRuns.map((r) => runCard(r, 'active', null, st.git))) : null,
    !allClear && !b.activeRuns.length && !notes.length ? h('div', { class: 'empty', text: st.runs.length ? 'No open cards right now.' : 'No runs yet. When the Builder finishes a task, its Learning Card lands here.' }) : null);
  const ns = activeNorthStar(st.cycles);
  const next = plain(st.activeTask).trim();
  const open = st.futureTasks && Array.isArray(st.futureTasks.open) ? st.futureTasks.open.map((x) => (typeof x === 'string' ? plain(x).trim() : '')).filter(Boolean) : [];
  const futureKids = [
    ns && ns.northStar ? [h('div', { class: 'flabel', text: 'NORTH STAR' + (ns.title ? ' · ' + ns.title.toUpperCase() : '') }), h('p', { text: ns.northStar })] : null,
    next ? [h('div', { class: 'flabel', text: 'NEXT PRIORITY' }), h('p', { text: next })] : null,
    open.length ? [h('div', { class: 'flabel', text: 'PLANNED NEXT' }), h('ul', { 'data-future-tasks': String(open.length) }, open.map((t) => h('li', { text: t })))] : null,
  ].filter(Boolean).flat();
  const future = boardSection('future', 'Future', 'Planned ahead',
    futureKids.length ? h('div', { class: 'future' }, futureKids)
      : h('div', { class: 'empty', text: 'Nothing planned yet. Add checklist items to the active section of TASKS.md, or set a North Star on Cycles & Weeks.' }));
  const pastBox = h('details', { class: 'pastbox', open: S.pastOpen ? true : null },
    h('summary', { text: 'Recently shipped & archived (' + b.historyCount + ')' }),
    b.history.length
      ? h('div', { class: 'cards' }, b.history.map(([r, mode, why]) => runCard(r, mode, why, st.git)))
      : h('div', { class: 'empty', text: 'Nothing shipped yet. Merged, closed, and hidden runs appear here.' }),
    b.hiddenHistory ? h('div', { class: 'muted small', text: 'Showing the newest ' + b.history.length + ' of ' + b.historyCount + ' history items.' }) : null);
  pastBox.addEventListener('toggle', () => { S.pastOpen = Boolean(pastBox.open); });
  const past = boardSection('past', 'Past', 'Recently shipped', pastBox);
  return [
    h('div', { class: 'phead' }, h('h2', { text: 'Mission Board' }), h('span', { class: 'spacer' }), helpLink('board')),
    h('p', { class: 'lede', text: 'Your morning coffee view: what is waiting on you now, what is planned next, and what already shipped.' }),
    // Calm read-only counters in Founder View (Developer View keeps them as clickable shortcuts).
    h('div', { class: 'metrics' },
      metric('Open PRs / Ready', b.openPrs + ' / ' + b.ready, 'ok', b.ready ? b.ready + ' ready for your decision' : null),
      metric('Needs Your Eye', b.eye, 'warn', null),
      metric('Queued Next', (st.queue && Array.isArray(st.queue.pending) ? st.queue.pending.length : 0), 'info', null)),
    present, future, past,
  ];
}

// ── Cycles & Weeks ──
const newId = () => 'o-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
// One save at a time per project: rapid edits wait for the previous PUT, only the newest pending edit is sent
// (intermediate ones are coalesced), and every PUT carries the version the server last confirmed — so two quick
// edits can never race each other, and a save from another tab is detected (409) instead of overwritten.
//
// The queue also OWNS the cycle while it has work: q.local is the newest copy the user has seen (every edit applied)
// and q.version the last version the server confirmed. A full state reload that overlaps a save (Refresh, a job
// finishing, switching away and back) must never put an older server copy back on screen — otherwise the next edit
// would be built on it and silently delete the edit that is still being saved. applyCycleOwnership() enforces that.
const cycleQueue = new Map(); // project id -> { pending, saving, version, local, epoch }
function saveCycles(c) {
  const targetId = S.activeId;
  if (!targetId || !S.state) return;
  const prev = S.state.cycles;
  S.state.cycles = c;
  renderCanvas();
  let q = cycleQueue.get(targetId);
  if (!q) { q = { pending: null, saving: false, version: S.state.cyclesVersion, local: null, server: null, epoch: 0 }; cycleQueue.set(targetId, q); }
  // q.server = the newest copy the server confirmed: every not-yet-confirmed edit is built on it, so a rejected save
  // can later be replayed as just the founder's own changes on top of whatever the server holds by then.
  if (!q.saving) { q.version = S.state.cyclesVersion; q.server = prev ? JSON.parse(JSON.stringify(prev)) : null; }
  q.pending = c;
  q.local = c;
  setSaveState(targetId, 'saving');
  if (!q.saving) drainCycles(targetId, q);
}
const SAVE_TEXT = { saving: ['Saving…', ''], saved: ['Saved', 'ok'], conflict: ['Conflict — review', 'warn'], error: ['Not saved', 'warn'] };
function savePill(id) {
  const s = SAVE_TEXT[S.cycleSave[id]];
  return h('span', { id: 'cycle-save', class: 'badge savepill ' + (s ? s[1] : ''), role: 'status', 'aria-live': 'polite', text: s ? s[0] : '', hidden: !s });
}
// Updates the live save pill in place (no re-render, so typing is never interrupted).
function setSaveState(id, v) {
  S.cycleSave[id] = v;
  if (id !== S.activeId) return;
  const el = $('#cycle-save');
  if (!el) return;
  const s = SAVE_TEXT[v];
  el.textContent = s ? s[0] : '';
  el.className = 'badge savepill ' + (s ? s[1] : '');
  el.hidden = !s;
}
// Called by loadState with the queue epoch captured BEFORE its request. If a save was running at any point during the
// reload (still saving, edits pending, or a save finished meanwhile), the reply's cycle fields are older than what the
// queue knows, so the queue's copy + confirmed version win. With no overlapping save the server copy is used as-is
// (that is how another tab's changes arrive).
function cycleEpoch(id) { return cycleQueue.get(id)?.epoch ?? 0; }
function applyCycleOwnership(id, st, epochAtRequest) {
  const q = cycleQueue.get(id);
  if (!q || !q.local || !(q.saving || q.pending || q.epoch !== epochAtRequest)) return;
  st.cycles = q.local;
  st.cyclesVersion = q.version;
  st.cyclesStatus = 'ok';
  st.cyclesError = null;
}
async function drainCycles(targetId, q) {
  q.saving = true;
  let reload = false; // the server copy is unknown (failed save): re-read it once the queue has let go
  let refreshReviews = false; // a saved change moved cycle dates / status: re-read state so the reviews follow
  try {
    while (q.pending) {
      const next = q.pending;
      q.pending = null;
      const body = typeof q.version === 'string' && q.version ? { ...next, expectedVersion: q.version } : next;
      const r = await fetch(projUrl(targetId, 'cycles'), { method: 'PUT', headers: { 'X-Project000-Studio': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      const current = targetId === S.activeId && S.state;
      if (r.ok) {
        // Cycle dates / status / active cycle moved: the Review buckets (Selected Cycle) are recomputed by the server.
        if (cycleShape(q.server) !== cycleShape(data.cycles)) refreshReviews = true;
        delete S.cycleConflicts[targetId];
        q.version = data.cyclesVersion;
        q.server = data.cycles;
        if (!q.pending) q.local = data.cycles;
        if (current) {
          S.state.cyclesVersion = data.cyclesVersion;
          S.state.cyclesStatus = data.cyclesStatus || 'ok';
          if (!q.pending) S.state.cycles = data.cycles;
          renderCanvas();
        }
        continue;
      }
      // A rejected save is NEVER silently discarded: the newest edit the founder made (a coalesced one typed during the
      // request, else the rejected one) is kept per project until they choose Retry or Discard — even if they were
      // looking at another project when the 409 came back.
      const rejected = q.pending || next;
      q.pending = null;
      if (r.status === 409) {
        const unreadable = data.cyclesStatus === 'unreadable';
        // EVERY 409 keeps the rejected edit (preserving the original base across repeated conflicts so earlier edits survive).
        const prev = S.cycleConflicts[targetId];
        S.cycleConflicts[targetId] = { doc: rejected, base: prev?.base || q.server, at: Date.now(), unreadable };
        q.version = data.cyclesVersion ?? null;
        q.local = unreadable ? null : data.cycles;
        q.server = unreadable ? null : data.cycles;
        if (unreadable) reload = true;
        setSaveState(targetId, 'conflict');
        if (current) {
          S.state.cycles = data.cycles;
          S.state.cyclesVersion = data.cyclesVersion ?? null;
          S.state.cyclesStatus = data.cyclesStatus || 'ok';
          S.state.cyclesError = data.cyclesStatus === 'unreadable' ? data.error : null;
          renderCanvas();
          toast('err', data.cyclesStatus === 'unreadable' ? 'Cycle file needs fixing' : 'Cycle changed in another tab',
            data.cyclesStatus === 'unreadable' ? { plain: 'Editing is paused to protect the saved file. Your edit was kept aside, not lost.', detail: data.error } : { plain: 'Your edit was kept, not lost — choose Retry my changes or Discard local draft on Cycles & Weeks.' });
        }
      } else {
        q.local = null;
        reload = true;
        setSaveState(targetId, 'error');
        if (current) toast('err', 'Could not save cycle', { plain: 'Your last cycle edit was not saved. Studio reloaded the saved version.', detail: data.error || ('HTTP ' + r.status) });
      }
    }
    if (!q.pending && S.cycleSave[targetId] === 'saving') setSaveState(targetId, 'saved');
  } catch (err) {
    q.pending = null;
    q.local = null;
    reload = true;
    setSaveState(targetId, 'error');
    if (targetId === S.activeId) toast('err', 'Could not save cycle', { plain: 'Your last cycle edit was not saved. Studio could not be reached.', detail: err.message });
  } finally {
    q.saving = false;
    q.epoch++;
    if (q.pending) drainCycles(targetId, q);
  }
  if ((reload || refreshReviews) && !q.saving && targetId === S.activeId) await loadState();
}
// What the Review buckets depend on: each cycle's id, status and dates, plus which cycle is active.
function cycleShape(c) {
  if (!c || !Array.isArray(c.cycles)) return '';
  return JSON.stringify([c.activeCycleId, c.cycles.map((x) => [x.id, x.status, x.startedAt, x.endedAt])]);
}
// Three-way merge for Retry: replays ONLY what the founder changed (mine vs. the base it was built on) onto the latest
// server copy, so another tab's edits (a new title, a newly added outcome) survive. Without a base, only additions are
// replayed. Content edits to a cycle that is archived on the server are skipped (read-only until reopened).
// Returns { doc, skipped } — skipped counts edits that could not be applied.
const CYCLE_FIELDS = ['cycleTitle', 'northStar', 'reflection'];
function mergeCyclesDoc(base, mine, latest) {
  const out = asCyclesDoc(JSON.parse(JSON.stringify(latest)));
  const b = base ? asCyclesDoc(base) : null;
  const m = asCyclesDoc(mine);
  let skipped = 0;
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const changed = (bv, mv) => (b ? !same(bv, mv) : false);
  const findItem = (cyc, id) => {
    for (const w of (cyc && cyc.weeks) || []) {
      const hit = (w.items || []).find((x) => x.id === id);
      if (hit) return { week: w, item: hit };
    }
    return null;
  };
  for (const mc of m.cycles) {
    const bc = b ? b.cycles.find((x) => x.id === mc.id) || null : null;
    const lc = out.cycles.find((x) => x.id === mc.id);
    if (!lc) {
      if (!bc && out.cycles.length < MAX_CYCLES) out.cycles.push(JSON.parse(JSON.stringify(mc))); // a cycle the founder added
      continue; // removed on the server meanwhile: never resurrected
    }
    for (const f of ['status', 'startedAt', 'endedAt']) if (bc && changed(bc[f], mc[f])) lc[f] = mc[f];
    const ro = lc.status === 'archived';
    for (const f of CYCLE_FIELDS) {
      if (!(bc && changed(bc[f] || '', mc[f] || ''))) continue;
      if (ro) skipped++; else lc[f] = mc[f];
    }
    for (const mw of mc.weeks || []) {
      const bw = bc ? (bc.weeks || []).find((x) => x.id === mw.id) || null : null;
      let lw = lc.weeks.find((x) => x.id === mw.id);
      if (!lw) {
        if (bw) continue; // the week was removed on the server
        if (ro || lc.weeks.length >= MAX_UI_WEEKS) { skipped++; continue; }
        lw = { id: mw.id, label: mw.label, items: [] };
        lc.weeks.push(lw);
      }
      const bItems = bw ? bw.items : [];
      for (const it of mw.items) {
        const bi = bItems.find((x) => x.id === it.id);
        const li = lw.items.find((x) => x.id === it.id);
        if (!bi && !li) {
          if (ro) { skipped++; continue; }
          // Capacity check BEFORE removing from the old week: a full destination leaves the outcome intact where it is.
          if (lw.items.length >= 30) { skipped++; continue; }
          const existing = findItem(lc, it.id);
          const baseAny = findItem(bc, it.id);
          const merged = existing ? JSON.parse(JSON.stringify(existing.item)) : JSON.parse(JSON.stringify(it));
          // Preserve concurrent title/done edits on a moved outcome by merging by outcome ID against base.
          if (existing && baseAny) {
            if (baseAny.item.title !== it.title) merged.title = it.title;
            if (baseAny.item.done !== it.done) merged.done = it.done;
          }
          if (existing) existing.week.items = existing.week.items.filter((x) => x.id !== it.id);
          lw.items.push(merged);
        } else if (bi && li && !same(bi, it)) {
          if (ro) { skipped++; continue; }
          if (bi.title !== it.title) li.title = it.title;
          if (bi.done !== it.done) li.done = it.done;
        }
      }
      // Only delete items truly removed from the entire cycle (never delete an item whose move was skipped at cap).
      for (const bi of bItems) {
        if (findItem(mc, bi.id) || !lw.items.some((x) => x.id === bi.id)) continue;
        if (ro) { skipped++; continue; }
        lw.items = lw.items.filter((x) => x.id !== bi.id);
      }
    }
  }
  // Resolve activeCycleId AFTER inserting newly created cycles, and guarantee the server's single-active invariant.
  if (b && m.activeCycleId !== b.activeCycleId && out.cycles.some((x) => x.id === m.activeCycleId)) out.activeCycleId = m.activeCycleId;
  const target = out.cycles.find((x) => x.id === out.activeCycleId);
  if (target && target.status === 'active') {
    for (const x of out.cycles) if (x !== target && x.status === 'active') { x.status = 'archived'; x.endedAt = x.endedAt || todayIso(); }
  } else {
    const activeOne = out.cycles.find((x) => x.status === 'active');
    if (activeOne) out.activeCycleId = activeOne.id;
  }
  return { doc: out, skipped };
}
// The cycles document is always v2 ({ schemaVersion: 2, activeCycleId, cycles[] }); an older flat v1 shape is wrapped
// as one active cycle so the screen never breaks on it.
function asCyclesDoc(c) {
  if (c && Array.isArray(c.cycles) && c.cycles.length) return c;
  return { schemaVersion: 2, activeCycleId: 'c-1', cycles: [{ id: 'c-1', cycleTitle: (c && c.cycleTitle) || 'Cycle 1', northStar: (c && c.northStar) || '',
    status: 'active', startedAt: null, endedAt: null, reflection: '', weeks: (c && Array.isArray(c.weeks)) ? c.weeks : [] }] };
}
function mutate(fn) {
  if (!S.state || S.state.cyclesStatus === 'unreadable') return;
  if (S.cycleConflicts[S.activeId]) {
    toast('err', 'Resolve your unsaved cycle conflict first', { plain: 'Choose Retry my changes or Discard local draft above before making further edits.' });
    return;
  }
  const c = asCyclesDoc(JSON.parse(JSON.stringify(S.state.cycles)));
  if (fn(c) === false) return;
  saveCycles(c);
}
// The cycle on screen: S.viewCycleId when it still exists, else the active cycle (else the first).
function viewedCycle(c) {
  let cy = c.cycles.find((x) => x.id === S.viewCycleId);
  if (!cy) {
    cy = c.cycles.find((x) => x.id === c.activeCycleId) || c.cycles[0];
    S.viewCycleId = cy.id;
  }
  return cy;
}
// Applies fn to the cycle with this id inside a fresh copy (a no-op if it disappeared meanwhile). An archived cycle is
// read-only HERE, not only in the markup: just Archive / Reopen (allowArchived) may change it.
function mutateCycle(cycleId, fn, opts) {
  mutate((x) => {
    const cy = x.cycles.find((y) => y.id === cycleId);
    if (!cy) return false;
    if (cy.status === 'archived' && !(opts && opts.allowArchived)) {
      toast('err', 'This cycle is archived', { plain: 'Archived cycles are read-only. Press Reopen Cycle first to edit it on purpose.' });
      return false;
    }
    return fn(cy, x);
  });
}
const MAX_CYCLES = 24;
const MAX_UI_WEEKS = 4;
function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
const fourWeeks = () => [1, 2, 3, 4].map((n) => ({ id: 'w' + n, label: 'Week ' + n, items: [] }));
function newCycle() {
  const st = S.state;
  if (!st || st.cyclesStatus === 'unreadable') return;
  if (asCyclesDoc(st.cycles).cycles.length >= MAX_CYCLES) return toast('err', 'Cycle limit reached', 'Up to ' + MAX_CYCLES + ' cycles are kept. Archived cycles stay in the list.');
  mutate((x) => {
    const today = todayIso();
    const prev = x.cycles.find((y) => y.id === x.activeCycleId);
    if (prev && prev.status === 'active') { prev.status = 'archived'; prev.endedAt = today; }
    let n = x.cycles.length + 1;
    while (x.cycles.some((y) => y.id === 'c-' + n)) n++;
    const id = 'c-' + n;
    const carry = plain((prev || x.cycles[x.cycles.length - 1]).northStar).replace(/\s+/g, ' ').trim().slice(0, 300);
    x.cycles.push({ id, cycleTitle: 'Cycle ' + (x.cycles.length + 1), northStar: carry, status: 'active', startedAt: today, endedAt: null, reflection: '', weeks: fourWeeks() });
    x.activeCycleId = id;
    S.viewCycleId = id;
  });
}
function archiveCycle(cycleId) {
  mutateCycle(cycleId, (cy) => {
    if (cy.status === 'archived') return false;
    cy.status = 'archived';
    cy.endedAt = todayIso();
  }, { allowArchived: true });
}
// Make Active: this cycle becomes the one active cycle; any other active cycle is archived (ended today).
function activateCycle(cycleId) {
  mutateCycle(cycleId, (cy, x) => {
    const today = todayIso();
    for (const y of x.cycles) if (y.id !== cy.id && y.status === 'active') { y.status = 'archived'; y.endedAt = y.endedAt || today; }
    cy.status = 'active';
    cy.endedAt = null;
    x.activeCycleId = cy.id;
  }, { allowArchived: true });
}
// + Add Week only tops an older (migrated) cycle up to 4 weeks — never a 5th week from the UI.
function addWeek(cycleId) {
  mutateCycle(cycleId, (cy) => {
    if (cy.weeks.length >= MAX_UI_WEEKS) { toast('err', 'A cycle has 4 weeks', 'Start a + New Cycle for the next 4 weeks.'); return false; }
    let n = cy.weeks.length + 1;
    while (cy.weeks.some((w) => w.id === 'w' + n)) n++;
    cy.weeks.push({ id: 'w' + n, label: 'Week ' + (cy.weeks.length + 1), items: [] });
  });
}
// "This Week" for the active cycle, counted from its start date in UTC (matching the server's UTC-day byCycle grouping;
// Week 1 when undated); archived cycles have none.
function currentWeekIndex(cy) {
  if (cy.status !== 'active') return -1;
  const t = cy.startedAt ? Date.parse(cy.startedAt + 'T00:00:00Z') : NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.min(cy.weeks.length - 1, Math.max(0, Math.floor((Date.now() - t) / (7 * 86400000))));
}

function weekCard(cy, w, wi, nowIdx, readOnly) {
  const last = cy.weeks.length - 1;
  const ro = Boolean(readOnly);
  const mutate = (fn) => mutateCycle(cy.id, fn); // every edit lands on the cycle being viewed
  const move = (ii, dir) => mutate((x) => {
    const to = x.weeks[wi + dir];
    if (!to) return false;
    if (to.items.length >= 30) { toast('err', 'That week is full', 'Max 30 missions per week.'); return false; }
    to.items.push(...x.weeks[wi].items.splice(ii, 1));
  });
  const input = h('input', { class: 'field', id: 'add-' + w.id, maxlength: '160', placeholder: '+ Add mission', 'aria-label': 'Add mission to ' + w.label, disabled: ro });
  const add = (e) => {
    e.preventDefault();
    if (ro) return;
    const t = input.value.trim();
    if (!t) return;
    if (w.items.length >= 30) return toast('err', 'That week is full', 'Max 30 missions per week.');
    S.focus = input.id;
    mutate((x) => { x.weeks[wi].items.push({ id: newId(), title: t, done: false }); });
  };
  const doneN = w.items.filter((i) => i.done).length;
  const now = wi === nowIdx;
  return h('section', { class: 'week' + (now ? ' now' : '') },
    h('div', { class: 'phead' }, h('strong', { text: w.label }), now ? h('span', { class: 'badge ok', text: 'This Week' }) : null,
      h('span', { class: 'spacer' }), h('span', { class: 'muted num small', text: doneN + '/' + w.items.length })),
    w.items.length
      ? h('ul', { class: 'items' }, w.items.map((it, ii) => h('li', { class: 'item' + (it.done ? ' done' : '') },
          h('input', { type: 'checkbox', checked: it.done, disabled: ro, 'aria-label': 'Done: ' + it.title, onchange: () => mutate((x) => { x.weeks[wi].items[ii].done = !it.done; }) }),
          h('span', { class: 'grow', text: plain(it.title) }),
          !ro && wi > 0 ? h('button', { class: 'mini', title: 'Pull forward to ' + cy.weeks[wi - 1].label, onclick: () => move(ii, -1) }, '← Pull') : null,
          !ro && wi < last ? h('button', { class: 'mini', title: 'Roll to ' + cy.weeks[wi + 1].label, onclick: () => move(ii, 1) }, 'Roll →') : null,
          !ro ? h('button', { class: 'mini rm', title: 'Delete mission', 'aria-label': 'Delete ' + it.title, onclick: () => mutate((x) => { x.weeks[wi].items.splice(ii, 1); }) }, '×') : null)))
      : h('div', { class: 'muted small', text: 'No missions yet.' }),
    ro ? null : h('form', { class: 'addrow', onsubmit: add }, input, h('button', { type: 'submit', class: 'btn' }, 'Add')));
}

// ── Unsaved cycle drafts (title, North Star, reflection) ──
// Typing is recorded per (project, cycle, field) with the server value it started from. A background reload re-shows the
// draft while the server still holds that base value; if another tab changed it meanwhile, BOTH versions are shown and
// the founder picks one — a remote edit is never silently overwritten, and a draft is never silently wiped.
const DRAFT_MAX = { cycleTitle: 120, northStar: 300, reflection: 500 };
const DRAFT_LABEL = { cycleTitle: 'The cycle title', northStar: 'The North Star', reflection: 'The reflection' };
const draftKey = (cycleId, field) => (S.activeId || '') + '|' + cycleId + '|' + field;
function noteDraft(cy, field, value) {
  const k = draftKey(cy.id, field);
  const d = S.cycleDrafts[k];
  if (d) d.value = value;
  else S.cycleDrafts[k] = { value, baseVersion: S.state?.cyclesVersion ?? null, baseValue: cy[field] || '' };
}
function clearDraft(cycleId, field) { delete S.cycleDrafts[draftKey(cycleId, field)]; }
// { value, conflict } for a field: value = what the box shows; conflict = the other tab's value when it moved under a draft.
function draftView(cy, field, shown) {
  const d = S.cycleDrafts[draftKey(cy.id, field)];
  const remote = cy[field] || '';
  if (!d) return { value: shown, conflict: null };
  if (d.value.trim() === remote) { clearDraft(cy.id, field); return { value: shown, conflict: null }; } // already saved
  if (remote === d.baseValue) return { value: d.value, conflict: null };
  return { value: d.value, conflict: remote };
}
function keepDraft(cycleId, field) {
  const cur = S.state ? asCyclesDoc(S.state.cycles).cycles.find((x) => x.id === cycleId) : null;
  if (cur && cur.status === 'archived') {
    // Read-only: the draft stays where it is (nothing is lost) until the founder reopens the cycle on purpose.
    return toast('err', 'This cycle is archived', { plain: 'Archived cycles are read-only. Press Reopen Cycle first, then Keep my draft.' });
  }
  const d = S.cycleDrafts[draftKey(cycleId, field)];
  clearDraft(cycleId, field);
  if (!d) return renderCanvas();
  const v = d.value.trim().slice(0, DRAFT_MAX[field]);
  if (field === 'cycleTitle' && !v) return renderCanvas();
  mutateCycle(cycleId, (x) => { if ((x[field] || '') === v) return false; x[field] = v; });
  renderCanvas();
}
function useServerVersion(cycleId, field) { clearDraft(cycleId, field); renderCanvas(); }
function conflictNote(cy, field, remote, readOnly) {
  return h('div', { class: 'note warn conflict', role: 'alert', 'data-conflict': field },
    h('div', { text: DRAFT_LABEL[field] + ' was changed in another tab to “' + (plain(remote) || '(empty)') + '”. Your unsaved draft is still in the box.' + (readOnly ? ' This cycle is archived — reopen it to keep your draft.' : '') }),
    h('div', { class: 'bacts' },
      h('button', { type: 'button', class: 'btn', disabled: Boolean(readOnly), onclick: () => keepDraft(cy.id, field) }, 'Keep my draft'),
      h('button', { type: 'button', class: 'btn', onclick: () => useServerVersion(cy.id, field) }, 'Use server version')));
}
// A whole-save rejection (409) kept for this project: shown until the founder retries or discards it.
// Retry re-reads the latest server copy first, then replays only the founder's own edits on top of it (three-way
// merge) — never the stale whole document — so another tab's changes are kept. While the saved file is unreadable the
// kept edit simply stays kept.
async function retryConflict(id) {
  const c = S.cycleConflicts[id];
  if (!c || id !== S.activeId) return renderCanvas();
  await loadState();
  if (id !== S.activeId || S.cycleConflicts[id] !== c) return;
  if (!S.state || S.state.cyclesStatus === 'unreadable') {
    renderCanvas();
    return toast('err', 'Cycle file needs fixing first', { plain: 'Your edit is still kept aside. Fix the saved cycle file, press Refresh, then Retry my changes.' });
  }
  const latest = asCyclesDoc(S.state.cycles);
  const { doc, skipped } = mergeCyclesDoc(c.base, c.doc, latest);
  if (skipped) toast('err', 'Some edits were not re-applied', { plain: skipped + ' change' + (skipped === 1 ? ' was' : 's were') + ' skipped (week full or cycle archived).' });
  if (JSON.stringify(doc) === JSON.stringify(latest)) { delete S.cycleConflicts[id]; setSaveState(id, 'saved'); return renderCanvas(); }
  // Keep S.cycleConflicts[id] intact until drainCycles receives HTTP 200 (cleared on r.ok).
  saveCycles(doc);
}
function discardConflict(id) {
  delete S.cycleConflicts[id];
  setSaveState(id, null);
  renderCanvas();
}
function conflictBanner(id) {
  const c = S.cycleConflicts[id];
  if (!c) return null;
  return h('div', { class: 'banner', role: 'alert', 'data-cycle-conflict': 'true' },
    h('div', { class: 'btext' }, h('strong', { text: 'Your last cycle edit was not saved' }), ' ',
      h('span', { text: c.unreadable
        ? 'The saved cycle file could not be read safely, so Studio kept your edit aside instead of throwing it away. Fix the file, press Refresh, then Retry.'
        : 'The cycle changed in another tab at the same time, so Studio kept your edit aside instead of throwing it away. Retry re-applies only your changes on top of the latest version.' })),
    h('div', { class: 'bacts' },
      h('button', { type: 'button', class: 'btn primary', onclick: () => retryConflict(id) }, 'Retry my changes'),
      h('button', { type: 'button', class: 'btn', onclick: () => discardConflict(id) }, 'Discard local draft')));
}

// Review buckets for the selected mode, newest first. Without server buckets the weekly view falls back to weeklyReview.
function reviewBuckets(st, mode) {
  const rv = st.reviews && Array.isArray(st.reviews[mode]) ? st.reviews[mode] : [];
  if (rv.length) return rv;
  const wr = st.weeklyReview;
  if (mode !== 'weekly' || !wr) return [];
  return [{ offset: 0, label: wr.scope === 'all_time' ? 'All time (no runs in last 7d)' : 'Last 7 days', rangeLabel: '', windowDays: 7,
    scope: wr.scope === 'all_time' ? 'all_time' : 'window', totalRuns: wr.totalRuns, passCount: wr.passCount, uniqueBranchesPassed: 0, verifiedMerges: 0,
    failCount: wr.failCount, attempt1PassRate: wr.attempt1PassRate, recentWins: wr.recentWins || [] }];
}
function reviewSubtitle(b, mode) {
  const runs = ' · ' + b.totalRuns + ' runs';
  if (b.offset > 0) return (b.rangeLabel || b.label) + runs;
  // The current period names its UTC calendar days too, so "Last 7 days" is never read as a rolling 7×24h window.
  const range = b.scope === 'window' && b.rangeLabel ? ' · ' + b.rangeLabel + ' (UTC)' : '';
  if (mode === 'weekly') return (b.scope === 'all_time' ? 'All time (no runs in last ' + b.windowDays + 'd)' : 'Last ' + b.windowDays + ' days') + runs + range;
  return b.label + runs + range;
}
const REVIEW_MODES = [['weekly', 'Last 7 days', 'Weekly Review'], ['monthly', 'Last 28 days', 'Monthly Review'], ['cycle', 'Selected Cycle', 'Cycle Review'], ['all', 'All time', 'All-Time Review']];
function reviewPanel(st, cy, readOnly) {
  const mode = REVIEW_MODES.some(([m]) => m === S.reviewMode) ? S.reviewMode : 'weekly';
  const paged = mode === 'weekly' || mode === 'monthly';
  let b = null;
  let buckets = [];
  let emptyText = 'No receipts yet';
  if (paged) {
    buckets = reviewBuckets(st, mode);
    if (S.reviewOffset > buckets.length - 1) S.reviewOffset = Math.max(0, buckets.length - 1);
    if (!(S.reviewOffset >= 0)) S.reviewOffset = 0;
    b = buckets[S.reviewOffset] || null;
  } else if (mode === 'cycle') {
    // Brick A's full-history bucket for THIS cycle's own dates; an undated legacy cycle gets no invented numbers.
    b = st.reviews && st.reviews.byCycle ? st.reviews.byCycle[cy.id] || null : null;
    emptyText = 'Cycle has no dates yet — figures appear once it has a start date.';
  } else {
    b = st.reviews && st.reviews.allTime ? st.reviews.allTime : null;
  }
  const setMode = (m) => { if (S.reviewMode === m) return; S.reviewMode = m; S.reviewOffset = 0; renderCanvas(); };
  const step = (d) => { S.reviewOffset += d; renderCanvas(); };
  const seg = (m, label) => h('button', { class: 'pill', 'data-review-mode': m, 'aria-pressed': mode === m ? 'true' : 'false', onclick: () => setMode(m) }, label);
  const missions = cy.weeks.flatMap((w) => w.items); // on disk these stay each week's items
  // Passing review is not shipping: only merges with real proof (merged commit or confirmed merged PR) are "verified".
  const nPassed = b ? b.uniqueBranchesPassed || 0 : 0;
  const nMerged = b ? b.verifiedMerges || 0 : 0;
  // Both grains side by side: branches that passed review AND the merges proven so far. When GitHub's closed-PR list hit
  // its cap, the merge count is a floor ("+"), never a claim that the rest did not merge.
  const mergesCapped = Boolean(st.github && st.github.incompleteClosed && nPassed > nMerged);
  const branchText = nPassed + (nPassed === 1 ? ' branch' : ' branches') + ' passed';
  const passedSub = nMerged > 0 ? branchText + ' · ' + nMerged + (mergesCapped ? '+' : '') + ' verified merge' + (nMerged === 1 ? '' : 's') : branchText;
  const subtitle = !b ? emptyText
    : paged ? reviewSubtitle(b, mode)
    : (mode === 'cycle' ? plain(cy.cycleTitle) + (b.rangeLabel ? ' · ' + b.rangeLabel : '') : 'All time' + (b.rangeLabel ? ' · ' + b.rangeLabel : '')) + ' · ' + b.totalRuns + ' runs';
  const wins = b ? [...new Set((b.recentWins || []).map((w) => String(w).trim()).filter(Boolean))] : [];
  const rf = draftView(cy, 'reflection', cy.reflection || '');
  const note = h('textarea', { id: 'cy-reflection', class: 'field', rows: '2', maxlength: '500', placeholder: 'Founder reflection: what shipped well, and what changes next cycle?', 'aria-label': 'Cycle reflection', disabled: readOnly });
  note.value = rf.value;
  note.addEventListener('input', () => noteDraft(cy, 'reflection', note.value));
  note.addEventListener('change', () => {
    if (rf.conflict !== null && S.cycleDrafts[draftKey(cy.id, 'reflection')]) return; // the founder picks a version first
    clearDraft(cy.id, 'reflection');
    mutateCycle(cy.id, (x) => {
      const v = note.value.trim().slice(0, 500);
      if ((x.reflection || '') === v) return false;
      x.reflection = v;
    });
  });
  const title = (REVIEW_MODES.find(([m]) => m === mode) || REVIEW_MODES[0])[2];
  // Brick 1 servers send Kaizen-aligned review fields; older payloads keep their legacy labels.
  const aligned = Boolean(b && typeof b.caughtByReviewer === 'number' && b.firstTryPassRate !== undefined);
  return h('section', { class: 'panel' },
    h('div', { class: 'phead' }, h('strong', { text: title }), h('span', { class: 'badge', text: 'CLI-Logged Runs' }),
      h('span', { class: 'spacer' }), helpLink('cycles'),
      h('span', { class: 'seg', role: 'group', 'aria-label': 'Review period', style: 'margin:0' }, REVIEW_MODES.map(([m, label]) => seg(m, label)))),
    h('div', { class: 'cyclebar' },
      paged ? h('button', { class: 'btn', 'aria-label': 'Older period', disabled: !b || S.reviewOffset >= buckets.length - 1, onclick: () => step(1) }, '< Prev') : null,
      h('span', { class: 'muted small grow', text: subtitle }),
      paged ? h('button', { class: 'btn', 'aria-label': 'Newer period', disabled: S.reviewOffset === 0, onclick: () => step(-1) }, 'Next >') : null),
    h('div', { class: 'muted small', style: 'margin:-6px 0 10px', 'data-review-scope': 'true', text: 'Totals count CLI-logged Gear runs only — not every GitHub pull request.'
      + (st.github && st.github.incompleteClosed ? ' Verified merges check the newest 50 closed GitHub PRs plus local Git ancestry, so older legacy merges without a saved commit SHA may be omitted.' : '') }),
    b ? h('div', { class: 'metrics' },
      ...(aligned ? [
        metric('Approved Runs', b.passCount, 'ok', passedSub),
        metric('First-Try Pass %', b.firstTryPassRate === null ? '—' : b.firstTryPassRate + '%', 'info', b.reviewedCount ? b.approvedTry1 + ' / ' + b.reviewedCount + ' reviewed' : 'No reviewed runs'),
        metric('Caught by Reviewer', b.caughtByReviewer, b.caughtByReviewer ? 'warn' : 'info', b.stoppedBeforeReview ? b.stoppedBeforeReview + ' stopped before review' : 'Sent back by Reviewer'),
      ] : [
        // An older server without the Kaizen-aligned fields: honest legacy labels (never blames every stop on the Reviewer).
        metric('Runs passed', b.passCount, 'ok', passedSub),
        metric('Passed on try 1', b.attempt1PassRate === null ? '—' : b.attempt1PassRate + '%', 'info'),
        metric('Stopped Runs', b.failCount, 'info'),
      ]),
      mode === 'cycle' ? metric('Cycle missions', missions.filter((i) => i.done).length + ' / ' + missions.length, 'info') : null) : null,
    b && wins.length
      ? [h('div', { class: 'muted small', text: 'Recorded improvements' }), h('ul', { class: 'wins' }, wins.map((w) => h('li', { text: w })))]
      : b ? h('div', { class: 'muted small', text: 'No recorded improvements in this period yet — they appear after a PASS.' }) : null,
    h('div', { style: 'border-top:1px solid var(--border);margin-top:14px;padding-top:2px' }),
    h('label', { class: 'reflect' }, h('span', { class: 'muted small', text: 'Founder reflection · ' + plain(cy.cycleTitle) }), note),
    rf.conflict !== null ? conflictNote(cy, 'reflection', rf.conflict, readOnly) : null);
}

// One format for every cycle, active or archived: title · status · dates (the same Active / Archived the header badge shows).
function cycleOptionText(cy) {
  const dates = cy.startedAt ? ' · ' + cy.startedAt + (cy.endedAt ? ' – ' + cy.endedAt : '') : '';
  return plain(cy.cycleTitle) + ' · ' + (cy.status === 'archived' ? 'Archived' : 'Active') + dates;
}
function renderCycles(st) {
  const c = asCyclesDoc(st.cycles);
  const cy = viewedCycle(c);
  const idx = c.cycles.indexOf(cy);
  const all = cy.weeks.flatMap((w) => w.items);
  const done = all.filter((i) => i.done).length;
  const pct = all.length ? Math.round((done / all.length) * 100) : 0;
  const archived = cy.status === 'archived';
  // An existing cycles file that cannot be read safely is never overwritten: editing is locked until it is fixed.
  const locked = st.cyclesStatus === 'unreadable';
  // An archived cycle is read-only until the founder deliberately reopens it.
  const readOnly = locked || archived;
  const nsView = draftView(cy, 'northStar', plain(cy.northStar));
  const ns = h('textarea', { id: 'cy-northstar', class: 'field nsarea', rows: '2', maxlength: '300', placeholder: 'What does winning this cycle look like?', 'aria-label': 'North Star', disabled: readOnly });
  ns.value = nsView.value; // a textarea's content is its .value (a value attribute is ignored by browsers)
  ns.addEventListener('input', () => noteDraft(cy, 'northStar', ns.value));
  ns.addEventListener('change', () => {
    if (nsView.conflict !== null && S.cycleDrafts[draftKey(cy.id, 'northStar')]) return;
    clearDraft(cy.id, 'northStar');
    mutateCycle(cy.id, (x) => { if (x.northStar === ns.value.trim()) return false; x.northStar = ns.value.trim(); });
  });
  const tView = draftView(cy, 'cycleTitle', plain(cy.cycleTitle));
  const title = h('input', { id: 'cy-title', class: 'field ctitle', maxlength: '120', 'aria-label': 'Cycle title', disabled: readOnly });
  title.value = tView.value;
  title.addEventListener('input', () => noteDraft(cy, 'cycleTitle', title.value));
  title.addEventListener('change', () => {
    if (tView.conflict !== null && S.cycleDrafts[draftKey(cy.id, 'cycleTitle')]) return;
    const v = title.value.trim();
    clearDraft(cy.id, 'cycleTitle');
    if (!v) { title.value = plain(cy.cycleTitle); return toast('err', 'A cycle needs a title', 'Type a short name, for example Cycle 2.'); }
    mutateCycle(cy.id, (x) => { if (x.cycleTitle === v) return false; x.cycleTitle = v; });
  });
  const pick = h('select', { class: 'field', 'aria-label': 'Select cycle' }, c.cycles.map((x) => h('option', { value: x.id, selected: x.id === cy.id }, cycleOptionText(x))));
  pick.value = cy.id;
  const show = (id) => { S.viewCycleId = id; renderCanvas(); };
  pick.addEventListener('change', () => show(pick.value));
  const atCap = c.cycles.length >= MAX_CYCLES;
  return [
    h('div', { class: 'phead' }, h('h2', { text: 'Cycles & Weeks' }), h('span', { class: 'spacer' }), helpLink('cycles')),
    h('p', { class: 'lede', text: 'Your 10-minute morning bridge briefing: the active 4-week cycle, this week, and what rolls forward.' }),
    locked ? h('div', { class: 'note warn', role: 'alert', style: 'margin:0 0 16px', text: 'Your saved cycle file could not be read safely, so editing is paused to protect it. ' + (st.cyclesError || '') + ' Then press Refresh.' }) : null,
    conflictBanner(S.activeId),
    h('fieldset', { class: 'plainfs', disabled: locked },
      h('div', { class: 'cyclebar' },
        h('button', { class: 'btn', 'aria-label': 'Previous cycle', disabled: idx <= 0, onclick: () => show(c.cycles[idx - 1].id) }, '< Prev'),
        pick,
        h('button', { class: 'btn', 'aria-label': 'Next cycle', disabled: idx >= c.cycles.length - 1, onclick: () => show(c.cycles[idx + 1].id) }, 'Next >'),
        h('button', { class: 'btn primary', 'aria-disabled': atCap ? 'true' : null, title: atCap ? 'Up to ' + MAX_CYCLES + ' cycles' : 'Start the next 4-week cycle and archive the current one', onclick: newCycle }, '+ New Cycle'),
        archived
          ? h('button', { class: 'btn', onclick: () => activateCycle(cy.id) }, 'Make Active')
          : h('button', { class: 'btn', onclick: () => archiveCycle(cy.id) }, 'Archive Cycle')),
      archived && !locked ? h('div', { class: 'banner', role: 'status', 'data-cycle-readonly': 'true' },
        h('div', { class: 'btext' }, h('strong', { text: 'Archived (read-only)' }), ' ', h('span', { text: 'This cycle is finished, so its title, North Star, missions and reflection are locked. Reopen it to edit on purpose.' })),
        h('div', { class: 'bacts' }, h('button', { type: 'button', class: 'btn', title: 'Make Active', onclick: () => activateCycle(cy.id) }, 'Reopen Cycle'))) : null,
      h('fieldset', { class: 'plainfs', disabled: readOnly },
        h('section', { class: 'panel' },
          // North Star leads the cycle card as its own banner, above the title, status and progress.
          h('div', { class: 'nsbanner', 'data-northstar-banner': 'true' },
            h('label', { class: 'eyebrow', for: 'cy-northstar', text: 'NORTH STAR' }), ns,
            nsView.conflict !== null ? conflictNote(cy, 'northStar', nsView.conflict, readOnly) : null),
          h('div', { class: 'phead' }, title, archived ? h('span', { class: 'badge', text: 'Archived' }) : h('span', { class: 'badge ok', text: 'Active' }),
            h('span', { class: 'muted num small', text: done + ' / ' + all.length + ' missions done' }), savePill(S.activeId)),
          tView.conflict !== null ? conflictNote(cy, 'cycleTitle', tView.conflict, readOnly) : null,
          h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { style: 'width:' + pct + '%' }))),
        h('div', { class: 'weeks' }, cy.weeks.map((w, wi) => weekCard(cy, w, wi, currentWeekIndex(cy), readOnly))),
        cy.weeks.length < MAX_UI_WEEKS ? h('div', { class: 'cyclebar' }, h('button', { class: 'btn', disabled: readOnly, onclick: () => addWeek(cy.id) }, '+ Add Week')) : null)),
    reviewPanel(st, cy, readOnly),
  ];
}

// Plain-English digest numbers from the digest table (| BRIEF | BRANCH | VERDICT | ...): counts only, never raw text.
// It honours the queue's own failure rules: a PASS whose brief could not be filed as finished ("brief not moved") is a
// FAILED queue step that stays in the queue and would run again; skipped tasks and a failed combined PR also count.
// The digest's own "Counts" line is the floor for failures, so a row this parser misreads can never hide one.
function digestCounts(text) {
  const d = { passed: 0, unfiled: 0, unfiledBriefs: [], skipped: 0, failed: 0, prFailed: false, parsed: false };
  for (const line of String(text || '').split('\n')) {
    if (/^- \*\*Combined PR:\*\* FAILED\b/.test(line)) d.prFailed = true;
    const counts = /^- \*\*Counts:\*\* PASS (\d+) · FAIL\/NEEDS_HUMAN (\d+) · SKIPPED (\d+)/.exec(line);
    if (counts) d.counts = { passed: Number(counts[1]), failed: Number(counts[2]), skipped: Number(counts[3]) };
    const cells = line.split('|').map((x) => x.trim());
    if (cells.length < 7 || cells[1] === 'BRIEF' || /^:?-+:?$/.test(cells[1])) continue;
    d.parsed = true;
    const detail = cells.slice(5, -1).join('|');
    if (cells[3] === 'PASS') { if (/brief not moved/i.test(detail)) { d.unfiled++; d.unfiledBriefs.push(cells[1]); } else d.passed++; }
    else if (cells[3] === 'SKIPPED') d.skipped++;
    else d.failed++;
  }
  if (d.counts) {
    d.parsed = true;
    // The queue counts an unfiled PASS as a failure: whatever the rows explain, the total never drops below its count.
    d.failed = Math.max(d.failed, d.counts.failed - d.unfiled);
    d.skipped = Math.max(d.skipped, d.counts.skipped);
    d.passed = Math.min(d.passed + d.unfiled ? d.passed : d.counts.passed, d.counts.passed);
  }
  d.total = d.passed + d.unfiled + d.skipped + d.failed;
  d.attention = d.unfiled + d.skipped + d.failed + (d.prFailed ? 1 : 0);
  return d;
}
function digestPanel(q) {
  const d = digestCounts(q.lastDigest);
  const n = (k, one, many) => k + ' ' + (k === 1 ? one : many);
  const parts = [];
  if (d.failed) parts.push(n(d.failed, 'needs', 'need') + ' your eye');
  if (d.unfiled) parts.push(n(d.unfiled, 'passed review but could not be filed as finished', 'passed review but could not be filed as finished'));
  if (d.skipped) parts.push(n(d.skipped, 'was skipped', 'were skipped'));
  const note = !d.parsed ? 'Your last queue run has finished, but its summary could not be read here.'
    : 'Last queue run handled ' + n(d.total, 'task', 'tasks') + ': ' + d.passed + ' passed review' + (parts.length ? ', ' + parts.join(', ') : '') + '.';
  const risks = [];
  // Present tense only with proof from the CURRENT inventory: an unfiled brief is "still in the queue" only while it
  // really is still waiting there (never alongside Waiting: 0).
  const base = (f) => String(f || '').split('/').pop();
  const waitingNow = new Set((q.pending || []).map((b) => base(b.file)));
  const stillQueued = d.unfiledBriefs.filter((f) => waitingNow.has(base(f)));
  if (stillQueued.length) risks.push('A task that already passed review is still in the queue, so the next queue run would do it again. Move its brief out of the queue (or ask your developer to) before launching the queue.');
  if (d.prFailed) risks.push('The combined pull request could not be opened — the work is saved on this machine but has not been sent for review.');
  if (d.skipped && q.pending.length) risks.push(n(d.skipped, 'task was', 'tasks were') + ' not attempted in that run — check Queue Now above for what is still waiting.');
  const calm = d.parsed && !d.attention && !q.failedCount;
  // Past tense only: these numbers describe the LAST run, never what is waiting now (that is "Queue Now" above).
  const next = calm ? 'Nothing went wrong in that run.'
    : !d.parsed ? 'Turn on Developer View to read the full digest before launching the queue again.'
    : 'Open the Mission Board to see what each one needs. Full technical detail is under Developer View.';
  const finished = (q.lastRun && q.lastRun.finishedAt) || (q.lastDigestMeta && q.lastDigestMeta.finishedAt) || null;
  const needed = d.failed + d.unfiled;
  const summary = d.parsed ? d.passed + ' passed · ' + needed + ' needed review · ' + d.skipped + ' skipped at the time' : null;
  return h('section', { class: 'panel plain-only', 'data-last-queue-run': 'true' },
    h('div', { class: 'phead' }, h('strong', { text: finished ? 'Last queue run · ' + fullTime(finished) : 'Last queue run' })),
    summary ? h('div', { class: 'num', style: 'font-weight:600', text: summary }) : null,
    h('div', { class: 'muted small', text: note }),
    risks.map((t) => h('div', { class: 'note warn', role: 'alert', text: t })),
    h('div', { class: 'muted small', style: 'margin-top:6px', text: next }));
}

// ── Queue / Workbooks / Setup & Updates ──
function renderQueue(st) {
  const q = st.queue;
  const waiting = q.pending.length;
  const running = S.job?.status === 'running' && (S.job.mode === 'queue' || S.job.mode === 'mission') ? 1 : 0;
  // Gear 2 changes the crew too: the inspector is redrawn with the queue batch's real models, not Gear 1's.
  const review = () => { S.gear = 'queue'; S.launch.expanded = true; goTab('board'); renderInspector(); };
  return [
    h('div', { class: 'phead' }, h('h2', { text: 'Queue' }), h('span', { class: 'spacer' }), helpLink('launch')),
    h('p', { class: 'lede', text: 'Briefs waiting for the next queue run, and what happened in the last one.' }),
    h('h3', { class: 'sect', style: 'margin-top:0', text: 'Queue Now' }),
    h('div', { class: 'metrics' }, metric('Waiting', waiting, 'info'), metric('Running', running, 'info'), metric('Parked', q.failedCount, 'info', 'Stopped briefs archived in queue/failed/')),
    waiting
      ? h('div', { class: 'list' }, q.pending.map((b, i) => h('div', { class: 'row' },
          h('span', { class: 'badge num', text: String(i + 1) }),
          h('div', { class: 'grow' }, h('div', { text: b.title }), h('div', { class: 'meta mono dev-only muted', text: b.file + (b.branch ? '  →  ' + b.branch : '') })),
          b.eligible === false ? h('span', { class: 'badge warn', text: 'Will be refused' }) : null)))
      : h('div', { class: 'empty', text: 'Nothing is waiting. Ask your Architect to prepare briefs in .handoff/queue/.' }),
    (q.warnings || []).map((w) => h('div', { class: 'note warn', role: 'alert', text: 'Preflight: ' + w })),
    h('div', { style: 'margin-top:14px;display:flex;gap:10px;flex-wrap:wrap' },
      h('button', { id: 'queue-review', class: 'btn primary', disabled: waiting === 0, title: waiting ? 'Open the Launch Engine with Gear 2 selected' : 'Nothing is waiting in the queue', onclick: review }, 'Review Queue Settings')),
    h('div', { style: 'margin-top:10px' }, cmdRow('project000 queue . --pr --on-fail stash'), cmdRow('project000 logs . --failures')),
    h('h3', { class: 'sect', text: 'Last Queue Run' }),
    // Founder View gets a clean summary; the raw digest (which can quote Reviewer output) stays behind Developer View.
    q.lastDigest ? [digestPanel(q), h('pre', { class: 'mono dev-only', text: q.lastDigest })] : h('div', { class: 'empty', text: 'No queue run yet — a summary appears here after the first one.' }),
  ];
}

// ── Kaizen ──
const KAIZEN_WINDOWS = [['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['all', 'All time']];
// Founder View wording for a repeated pattern: categories only, never the raw Reviewer sentence.
// A strict allowlist: an unknown key never falls back to the raw label (which can quote CLI output).
const PATTERN_PLAIN = {
  local_test_fail: 'Local tests failed before review',
  check_fail: 'Project rules check failed',
  builder_error: 'Builder stopped with an error',
  reviewer_timeout: 'Reviewer timed out',
  reviewer_error: 'Reviewer CLI error',
  reviewer_refusal: 'Reviewer declined to answer',
  secret_guard: 'Secret guard blocked the run',
  tamper: 'Working tree changed unexpectedly',
  legacy_stop: 'Earlier run stopped before passing',
  // The exact keys lib/kaizen.mjs classifyRun emits today (same curated wording family).
  local_test_failure: 'Local tests failed before review',
  local_check_failure: 'Project rules check failed',
  local_timeout: 'Local checks ran out of time',
  local_cleanup_failed: 'A local check could not be confirmed stopped',
  builder_timeout: 'Builder ran out of time',
  reviewer_policy_refusal: 'Reviewer declined to answer',
  reviewer_tamper: 'Working tree changed unexpectedly',
  pr_error: 'Opening the pull request failed after approval',
  branch_integrity: 'The branch changed underneath the run',
  queue_brief_changed: 'A queued brief changed after its check',
  lock_tests_violation: 'Locked tests or the branch were changed',
  watchdog_cleanup_failed: 'A background process could not be confirmed stopped',
};
function plainPattern(p) {
  const key = String((p && p.key) || '');
  if (key.startsWith('reviewer_fail:')) return 'The Reviewer flagged the same kind of problem';
  return Object.prototype.hasOwnProperty.call(PATTERN_PLAIN, key) ? PATTERN_PLAIN[key] : 'The same stop reason came up again';
}
const kDay = (ts) => { const t = Date.parse(ts); return t ? new Date(t).toLocaleDateString() : ''; };
// Curated prompts for Antigravity: project name, plain categories, counts, dates and branches — never raw run text.
function buildPatternPrompt(p, project) {
  const runs = (Array.isArray(p.runs) ? p.runs : []).slice(0, 10);
  const n = Number(p.count) || runs.length;
  return [
    'Project: ' + ((project && project.name) || 'this project'),
    'Repeated mistake: ' + plainPattern(p) + ' (' + n + ' time' + (n === 1 ? '' : 's') + ')',
    runs.length ? 'Recent runs:' : null,
    ...runs.map((x) => '- ' + ([kDay(x.timestamp), typeof x.branch === 'string' ? x.branch : ''].filter(Boolean).join(' · ') || '(date and branch not recorded)')),
    '',
    'Inspect .handoff/runs.jsonl read-only for these runs, diagnose the shared root cause in plain English, and propose either one crisp rule for future briefs or an automated check that stops it for good.',
  ].filter((x) => x !== null).join('\n');
}
// The prompt keeps the same evidence distinction as the Founder card: absent vs inferred vs recorded review history.
function auditHistoryLine(ma) {
  const counter = ma.commits + ' / ' + ma.threshold;
  if (!ma.last_audit) return 'Review history: no full project review recorded yet — ' + counter + ' commits so far';
  if (ma.last_audit.source === 'commit') return 'Review history: no recorded full review; the last one is inferred from commit history — ' + counter + ' commits since then';
  return 'Review history: ' + counter + ' commits since the last recorded full project review';
}
function buildAuditPrompt(ma, project) {
  return [
    'Project: ' + ((project && project.name) || 'this project'),
    auditHistoryLine(ma) + (ma.due ? ' (due now)' : ''),
    '',
    'Run a read-only whole-project Milestone Dual-Vendor Audit (GPT-6.3 Astra + Claude Fable 5.2): review the full codebase for drift, duplication, dead code and risky seams, then return one prioritized consolidation plan.',
  ].join('\n');
}
// Founder View names for a logged "builder → reviewer" pairing (raw IDs stay in Developer View).
function plainModel(slug, seat) {
  const s = String(slug || '').trim();
  if (!s || /^\(not recorded\)$/i.test(s)) return 'Not recorded';
  return seat === 'reviewer' ? fmtReviewerModel(s).replace(/ \(High\)$/, '') : fmtBuilderModel(s);
}
function plainPairing(model) {
  const [b, r] = String(model).split(' → ');
  return r === undefined ? plainModel(b, 'builder') : plainModel(b, 'builder') + ' → ' + plainModel(r, 'reviewer');
}
// "builder (claude-opus-5-5): ..." → "Builder · Claude Opus 5.5: ..." (the measured change itself is kept word for word).
function plainDrift(a) {
  const m = /^(builder|reviewer) \(([^)]*)\): (.*)$/.exec(String(a));
  return m ? (m[1] === 'builder' ? 'Builder' : 'Reviewer') + ' · ' + plainModel(m[2], m[1]) + ': ' + m[3] : String(a);
}
function renderKaizen(st) {
  // Figures are shown only when they were loaded for the window that is selected right now — never another window's.
  const k = S.kaizenData && S.kaizenFor === S.kaizenWindow && S.kaizenData.window === S.kaizenWindow ? S.kaizenData : null;
  const winLabel = (KAIZEN_WINDOWS.find(([id]) => id === S.kaizenWindow) || KAIZEN_WINDOWS[0])[1];
  const pills = h('div', { class: 'seg', role: 'group', 'aria-label': 'Kaizen window' }, KAIZEN_WINDOWS.map(([id, label]) =>
    h('button', { class: 'pill', 'aria-pressed': S.kaizenWindow === id ? 'true' : 'false', onclick: () => loadKaizen(id) }, label)));
  const head = [
    h('div', { class: 'phead' }, h('h2', { text: 'Weekly Kaizen' }), h('span', { class: 'spacer' }), helpLink('cycles')),
    h('p', { class: 'lede', text: 'Small weekly improvements from your real run history: what passed, what got caught, and what keeps repeating.' }),
    pills,
    h('div', { class: 'muted small', 'data-kaizen-window-note': 'true', style: 'margin:-6px 0 12px', text: S.kaizenWindow === 'all'
      ? 'All recorded runs in .handoff/runs.jsonl.'
      : 'Rolling ' + (S.kaizenWindow === '30d' ? 30 : 7) + '×24h window (+24h clock-skew tolerance); Cycles Review groups by UTC calendar days.' }),
  ];
  if (!k) {
    // No report for this window: no figures and no placeholder cards (an empty screen must never look like a loaded one).
    const failed = S.kaizenError === S.kaizenWindow || S.kaizenWindow === '7d';
    return [...head, failed
      ? h('div', { class: 'note warn', role: 'alert', 'data-kaizen-state': 'unavailable', text: 'The ' + winLabel.toLowerCase() + ' report could not be loaded, so no figures are shown. Press Refresh to try again.' })
      : h('div', { class: 'empty', 'data-kaizen-state': 'loading', text: 'Loading the ' + winLabel.toLowerCase() + ' report…' })];
  }
  const f = k.funnel;
  const pl = k.planner;
  const pc = k.prune_check;
  const ma = k.milestone_audit;
  const over = pc.layer1_lines > pc.layer1_limit;
  const row = (...kids) => h('div', { class: 'row krow' }, ...kids);
  // Brick D's Wilson 95% interval shows how sure the first-try rate is; older payloads without it show the bare rate.
  const pairCi = (p) => (p.round1_ci && Number.isFinite(p.round1_ci.low_pct) && Number.isFinite(p.round1_ci.high_pct) ? p.round1_ci : null);
  const firstTryBadge = (p) => {
    const ci = pairCi(p);
    return ci
      ? h('span', { class: 'badge', 'data-kaizen-ci': 'true', text: p.round1_rate + '% first try (95% CI ' + ci.low_pct + '–' + ci.high_pct + '%)',
        title: 'Wilson 95% confidence interval across ' + p.runs + ' reviewed run' + (p.runs === 1 ? '' : 's') + ': ' + ci.low_pct + '%–' + ci.high_pct + '%.' })
      : h('span', { class: 'badge', text: p.round1_rate + '% first try' });
  };
  const pairRow = (p) => h('div', { class: 'row krow', 'data-krow': 'model' },
    h('div', { class: 'grow' },
      h('div', { class: 'plain-only', style: 'font-weight:600', text: plainPairing(p.model) }),
      h('div', { class: 'dev-only mono', style: 'font-weight:600;overflow-wrap:anywhere', text: p.model }),
      h('div', { class: 'fix', text: 'Typical time ' + (typeof p.median_duration_ms === 'number' ? dur(p.median_duration_ms) : '—') })),
    h('div', { class: 'kstats' },
      h('span', { class: 'badge', text: p.runs + ' reviewed' }),
      h('span', { class: 'badge ok', text: p.pass + ' approved' }),
      firstTryBadge(p),
      h('span', { class: 'badge ' + (p.hard_stops ? 'warn' : ''), text: p.hard_stops + ' caught' })));
  // Legacy rows from before model names were logged are kept (CLI parity) but never compete with real pairings.
  const isLegacy = (p) => String(p.model).includes('(not recorded)');
  const recorded = k.pairings.filter((p) => !isLegacy(p));
  const legacy = k.pairings.filter(isLegacy);
  const legacyRuns = legacy.reduce((n, p) => n + (Number(p.runs) || 0), 0);
  const legacyTitle = 'Legacy pre-logging runs (' + legacyRuns + ')';
  const pairings = !k.pairings.length ? h('div', { class: 'empty', text: 'No reviewed jobs in this window yet.' }) : h('div', {},
    recorded.length ? h('div', { class: 'list' }, recorded.map(pairRow)) : null,
    legacy.length && recorded.length
      ? h('details', { class: 'legacy-pairings' }, h('summary', { text: legacyTitle }), h('div', { class: 'list' }, legacy.map(pairRow)))
      : legacy.length ? h('div', { class: 'legacy-only' }, h('div', { class: 'muted small', style: 'margin-bottom:6px', text: legacyTitle + ' — model names were not recorded yet' }), h('div', { class: 'list' }, legacy.map(pairRow))) : null);
  const day = (ts) => { const t = Date.parse(ts); return t ? new Date(t).toLocaleDateString() : ''; };
  // Founder View shows only the date, the branch, and the plain category; the raw 1-line cause is Developer View only.
  const patternRow = (p) => {
    const runs = Array.isArray(p.runs) ? p.runs : [];
    const summaryRow = h('div', { class: 'row krow', 'data-krow': 'pattern' },
      h('span', { class: 'badge warn num', text: p.count + '×' }),
      h('div', { class: 'grow' },
        h('div', { class: 'plain-only', text: plainPattern(p) }),
        h('div', { class: 'dev-only', style: 'overflow-wrap:anywhere', text: p.label }),
        p.key === 'legacy_stop' ? null : h('div', { class: 'fix', text: 'Fix it once at the source: turn it into an automatic check or one crisp rule.' })),
      runs.length ? h('span', { class: 'muted small', text: 'Show ' + runs.length + ' run' + (runs.length === 1 ? '' : 's') }) : null,
      // Inside <summary>: the click copies without toggling the run list open or closed.
      h('div', { class: 'kacts' }, h('button', { type: 'button', class: 'btn', 'data-action': 'copy-pattern-prompt', title: 'Copies a plain-English prompt (no raw logs) to paste into Antigravity',
        onclick: (e) => { e.stopPropagation(); e.preventDefault(); copyText(buildPatternPrompt(p, st && st.project), 'Copied prompt for Antigravity', 'Paste it into Antigravity to diagnose this repeated mistake.'); } }, 'Copy Prompt for Antigravity')));
    if (!runs.length) return summaryRow;
    return h('details', { class: 'krow-details' }, h('summary', {}, summaryRow),
      h('ul', { class: 'kruns' }, runs.map((x) => h('li', {},
        h('span', { text: [day(x.timestamp), x.branch, plainPattern(p)].filter(Boolean).join(' · ') }),
        x.summary ? h('span', { class: 'dev-only mono', text: ' — ' + x.summary }) : null))));
  };
  const anchorText = (a) => {
    const when = day(a.date);
    if (a.source === 'commit') return 'commit ' + a.sha + (a.subject ? ' "' + plain(a.subject) + '"' : '') + (when ? ', ' + when : '');
    return 'logged sweep' + (a.sha ? ' at ' + a.sha : '') + (when ? ', ' + when : '');
  };
  // CUSUM change-point alerts share the "seat (model): ..." prefix, so plainDrift() names them the same way.
  const driftAll = k.drift_alerts.concat(Array.isArray(k.cusum_alerts) ? k.cusum_alerts.map((c) => c.message) : []);
  const driftLegacy = driftAll.filter((a) => /\(not recorded\)/i.test(a));
  const driftRecorded = driftAll.filter((a) => !/\(not recorded\)/i.test(a));
  const unverified = pc.unverified_custom_files || [];
  const renewalsDue = unverified.reduce((n, u) => n + (Number(u.custom_blocks) || 1), 0);
  // A sweep found only by grepping commit messages is an estimate, never presented as a verified audit receipt.
  const estimated = ma && ma.last_audit && ma.last_audit.source === 'commit' ? ' (estimated from commit history)' : '';
  // Health Read: what the recorded outcomes say, in plain English — never claims a fix or a prevented merge.
  const firstTryPct = f.reached_reviewer ? Math.round((f.approved_try1 / f.reached_reviewer) * 100) : null;
  const caught = Number(f.caught_by_reviewer) || 0;
  const healthLines = [];
  if (pl.traps_caught > 0) healthLines.push(pl.traps_caught + ' pre-build blocker' + (pl.traps_caught === 1 ? '' : 's') + ' flagged before coding across ' + pl.total_reviews + ' plan review' + (pl.total_reviews === 1 ? '' : 's') + '.');
  if (firstTryPct !== null) {
    const base = 'First-Try Pass is ' + firstTryPct + '% (' + f.approved_try1 + '/' + f.reached_reviewer + ' reviewed)';
    healthLines.push(firstTryPct < 60 && caught > 0
      ? base + ' with ' + caught + ' run' + (caught === 1 ? '' : 's') + ' not passing review — lower first-try rates with active review stops show review gates halting runs before approval, while Repeated Mistakes below shows which brief rules to tighten.'
      : firstTryPct >= 60 ? base + ' — most reviewed runs passed on Round 1.' : base + '.');
  } else healthLines.push('No reviewed Gear runs in this window yet — run a task to populate first-try pass rate and review-stop telemetry.');
  const healthBadge = firstTryPct === null ? { t: 'Waiting for data', k: '' } : firstTryPct >= 60 ? { t: 'Steady', k: 'ok' } : { t: 'Worth a look', k: 'warn' };
  const healthRead = h('div', { class: 'health-read', 'data-health-read': 'true' },
    h('div', { class: 'hhead' }, h('span', { text: 'How to read your crew health' }), h('span', { class: 'badge ' + healthBadge.k, text: healthBadge.t })),
    healthLines.map((t) => h('p', { text: t })),
    h('div', { class: 'hkey', text: 'First-Try Pass % = approved on Round 1 · Caught by Reviewer = reviewed runs that did not pass (fails, timeouts, or review stops) · Pre-Build Plan Reviews = blockers flagged before coding.' }));
  const auditBtn = () => h('button', { type: 'button', class: 'btn', 'data-action': 'copy-audit-prompt', title: 'Copies a plain-English audit prompt to paste into Antigravity',
    onclick: () => copyText(buildAuditPrompt(ma, st && st.project), 'Copied prompt for Antigravity', 'Paste it into Antigravity to run the whole-project review.') }, 'Copy Prompt for Antigravity');
  // Founder View: recorded vs inferred vs absent review history, in plain words (technical anchors stay in Developer View).
  const src = ma && ma.last_audit ? ma.last_audit.source : null;
  const founderAuditText = !ma ? 'Not available yet — this project has no countable Git history.'
    : !ma.last_audit ? 'No full project review recorded yet — ' + ma.commits + ' / ' + ma.threshold + ' commits so far'
    : src === 'commit' ? ma.commits + ' / ' + ma.threshold + ' commits since the last inferred full review'
    : ma.commits + ' / ' + ma.threshold + ' commits since last recorded full review';
  const auditText = !ma ? 'No countable Git history in this project yet.'
    : ma.last_audit
      ? ma.commits + ' / ' + ma.threshold + ' commits on HEAD since last dual-vendor sweep (' + anchorText(ma.last_audit) + ')' + estimated + ' — triggers every ' + ma.threshold + ' commits' + (ma.due ? '. Run one before the next release.' : '')
      : 'No prior dual-vendor sweep logged yet — ' + ma.commits + ' / ' + ma.threshold + ' commits on HEAD; triggers every ' + ma.threshold + ' commits on HEAD' + (ma.due ? '. Run one before the next release.' : '');
  return [...head,
    // Labels match the real denominators in the Kaizen report: every figure counts CLI-logged Gear runs only.
    h('div', { class: 'metrics', 'data-kaizen-window': k.window },
      metric('CLI Runs Logged', k.window_runs, 'info', 'Gear runs recorded in this window'),
      metric('Approved Runs', f.approved, 'ok', 'Whole run passed review · early stops and post-approval failures not included'),
      metric('Caught by Reviewer', f.caught_by_reviewer, 'warn', 'Sent back by the Reviewer · CLI-logged Gear runs only, not manual PRs')),
    h('div', { class: 'muted small', style: 'margin:-10px 0 4px', text: k.window_runs
      ? [f.approved_try1 + ' approved on the first try', f.stopped_before_review + ' stopped before review',
        f.post_review_failed ? f.post_review_failed + ' failed after approval' : null,
        f.refused_by_reviewer ? f.refused_by_reviewer + ' declined by the Reviewer' : null,
        k.total_runs + ' runs logged overall'].filter(Boolean).join(' · ')
      : 'No CLI runs in this window yet — ' + k.total_runs + ' logged overall.' }),
    healthRead,

    h('h3', { class: 'sect', text: 'Model Track Record' }),
    h('div', { class: 'muted small', style: 'margin:-4px 0 8px', text: 'First-try pass rates for each Builder and Reviewer pair.' }),
    pairings,

    h('h3', { class: 'sect', text: 'Pre-Build Plan Reviews' }),
    h('div', { class: 'muted small', style: 'margin:-4px 0 8px', text: '1-pass pre-build check: blockers are fixed before coding begins.' }),
    h('div', { class: 'list' }, h('div', { class: 'row krow', 'data-krow': 'plan' },
      h('div', { class: 'grow', text: pl.total_reviews
        ? pl.total_reviews + ' plan' + (pl.total_reviews === 1 ? '' : 's') + ' checked before building'
        : 'No plan reviews in this window yet — use Check Plan First on risky or multi-file briefs.' }),
      pl.total_reviews ? h('div', { class: 'kstats' },
        h('span', { class: 'badge ok', text: pl.approved + ' approved' }),
        h('span', { class: 'badge', text: pl.revised + ' changes requested' }),
        h('span', { class: 'badge', text: pl.traps_caught + ' blockers reported' }),
        pl.errors ? h('span', { class: 'badge err', text: pl.errors + ' unfinished' }) : null) : null),
      // Per reviewer model: friendly name in Founder View, exact recorded model ID in Developer View so dated snapshots stay distinct.
      (Array.isArray(pl.by_model) ? pl.by_model : []).map((m) => {
        const stats = ': ' + m.reviews + ' checked · ' + m.revised + ' changes requested · ' + m.blockers + ' blocker' + (m.blockers === 1 ? '' : 's') + (m.errors ? ' · ' + m.errors + ' unfinished' : '');
        const raw = m.model === '(not recorded)' ? 'Model not recorded' : m.model;
        const plain = m.model === '(not recorded)' ? 'Model not recorded' : fmtReviewerModel(m.model).replace(/ \(High\)$/, '');
        return row(h('div', { class: 'grow', 'data-plan-model': m.model, style: 'overflow-wrap:anywhere' },
          h('div', { class: 'plain-only', text: plain + stats }),
          h('div', { class: 'dev-only', text: raw + stats })));
      })),

    h('h3', { class: 'sect', text: 'Drift Alerts' }),
    driftRecorded.length
      ? h('div', { class: 'list' }, driftRecorded.map((a) => row(h('span', { class: 'badge warn', text: 'Heads-up' }),
          h('div', { class: 'grow' }, h('div', { class: 'plain-only', text: plainDrift(a) }), h('div', { class: 'dev-only', text: a })))))
      : h('div', { class: 'note' + (driftLegacy.length ? ' plain-only' : ''), text: 'No significant change detected (models need 6+ dated runs to assess drift).' }),
    // Alerts about runs logged before model names were recorded are engineering history: Developer View only.
    driftLegacy.length
      ? h('div', { class: 'list dev-only', 'data-drift-legacy': 'true', style: driftRecorded.length ? 'margin-top:8px' : null },
          driftLegacy.map((a) => row(h('span', { class: 'badge', text: 'Legacy' }), h('div', { class: 'grow', text: a }))))
      : null,

    h('h3', { class: 'sect', text: 'Repeated Mistakes (2+×)' }),
    k.repeated_patterns.length
      ? h('div', { class: 'list' }, k.repeated_patterns.map(patternRow))
      : h('div', { class: 'note', text: 'None — no failure repeated 2 or more times. One-off accidents are never promoted to rules.' }),

    h('h3', { class: 'sect', text: 'Rules Checkup' }),
    // Founder View: a calm status. Developer View: every per-file detail, exactly as before.
    h('div', { class: 'list plain-only' },
      row(h('span', { class: 'badge ' + (over ? 'warn' : 'ok'), text: over ? 'Over budget' : 'Healthy' }),
        h('div', { class: 'grow', text: 'Core rules: ' + pc.layer1_lines + ' / ' + pc.layer1_limit + ' lines' + (over ? ' — trim them before adding more.' : '') })),
      row(h('span', { class: 'badge', text: String(pc.custom_rule_blocks) }),
        h('div', { class: 'grow', text: 'Custom project rule block' + (pc.custom_rule_blocks === 1 ? '' : 's') })),
      renewalsDue ? row(h('span', { class: 'badge warn', text: 'Check-in' }),
        h('div', { class: 'grow', text: renewalsDue + ' project rule' + (renewalsDue === 1 ? ' is' : 's are') + ' due for a quick check-in' })) : null,
      pc.warnings.length ? row(h('span', { class: 'badge warn', text: 'Check' }),
        h('div', { class: 'grow', text: 'Some rule files could not be read cleanly — Developer View has the details.' })) : null),
    h('h3', { class: 'sect plain-only', text: 'Milestone Audit' }),
    h('div', { class: 'list plain-only', 'data-founder-audit': 'true' },
      h('div', { class: 'row krow', 'data-krow': 'audit' },
        h('span', { class: 'badge ' + (ma ? (ma.due ? 'warn' : 'ok') : ''), text: ma ? (ma.due ? 'Due' : 'On track') : 'Not available' }),
        h('div', { class: 'grow', style: 'overflow-wrap:anywhere', text: founderAuditText }),
        ma ? h('div', { class: 'kacts' }, auditBtn()) : null),
      ma && ma.due ? h('div', { class: 'note warn', 'data-audit-due': 'true', text: 'A deeper whole-project review is due before your next release.' }) : null),
    h('div', { class: 'list dev-only' },
      row(h('span', { class: 'badge ' + (over ? 'warn' : 'ok'), text: over ? 'Over budget' : 'Healthy' }),
        h('div', { class: 'grow', text: 'Core rule files: ' + pc.layer1_lines + ' / ' + pc.layer1_limit + ' lines' + (over ? ' — prune before adding rules.' : '') })),
      row(h('span', { class: 'badge', text: String(pc.custom_rule_blocks) }),
        h('div', { class: 'grow', text: 'Custom project rule block' + (pc.custom_rule_blocks === 1 ? '' : 's') + ' · ' + pc.stale_custom_files.length + ' untouched for ' + pc.stale_days + '+ days' })),
      pc.stale_custom_files.map((s) => row(h('span', { class: 'badge warn', text: 'Stale' }),
        h('div', { class: 'grow', text: s.file + ' — untouched for ' + s.age_days + ' days. Is it still earning its place?' }))),
      (pc.unverified_custom_files || []).map((u) => row(h('span', { class: 'badge warn', text: 'Renewal due' }),
        h('div', { class: 'grow', text: u.file + ' — Tony Bui renewal rule: add a PR / incident reference or a dated trigger, or retire the rule.' }))),
      pc.warnings.map((w) => row(h('span', { class: 'badge warn', text: 'Check' }), h('div', { class: 'grow', style: 'overflow-wrap:anywhere', text: w })))),

    h('h3', { class: 'sect dev-only', text: 'Tier 3 Milestone Audit' }),
    h('div', { class: 'list dev-only' }, row(
      h('span', { class: 'badge ' + (ma ? (ma.due ? 'warn' : 'ok') : ''), text: ma ? (ma.due ? 'Due' : 'On track') : 'Not available' }),
      h('div', { class: 'grow', style: 'overflow-wrap:anywhere', text: auditText }),
      ma ? h('div', { class: 'kacts' }, auditBtn()) : null)),
    h('div', { style: 'margin-top:12px' }, cmdRow('project000 kaizen . ' + (S.kaizenWindow === 'all' ? '--all' : '--days ' + (S.kaizenWindow === '30d' ? 30 : 7)))),
  ];
}

function wbHref(id, theme) { return '/api/projects/' + encodeURIComponent(id) + '/workbook?theme=' + theme; }

function renderWorkbooks(st) {
  const p = st.project;
  return [
    h('h2', { text: 'Project Whitepaper' }),
    h('p', { class: 'lede', text: 'A fresh investor-grade Word book compiled from WORKBOOK.md every time you click — nothing is saved to disk.' }),
    p.hasWorkbook
      ? h('div', { class: 'wb' }, h('div', { class: 'icon', 'aria-hidden': 'true' }, svgIcon(ICONS.book, 'wbicon')),
          h('div', {}, h('div', { style: 'font-weight:650;font-size:16px', text: p.name + ' Whitepaper' }),
            h('div', { class: 'muted', text: 'Investor-grade Word book · cover, contents, diagrams, plain-English glossary' }),
            h('div', { class: 'actions' },
              h('a', { class: 'btn primary', href: wbHref(p.id, 'light'), download: '' }, 'Download Light Whitepaper (.docx)'),
              h('a', { class: 'btn', href: wbHref(p.id, 'dark'), download: '' }, 'Download Dark Whitepaper (.docx)'))))
      : h('div', { class: 'empty', text: 'This project has no WORKBOOK.md yet.' }),
  ];
}

const SCOPE_LABEL = { engine: 'Live automatically', templates: 'Optional template update', both: 'Engine + templates' };
// The exact 5 rule files an OS upgrade may rewrite (ZONE1_FILES in lib/upgrade.mjs) — always spelled out before applying.
const ZONE1_FILES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md'];
function upgradeConfirmText(name, u) {
  return 'Upgrade the Project 000 OS rules for "' + name + '"' + (u?.cliVersion ? ' to v' + u.cliVersion : '') + '?\n\n'
    + 'These 5 rule files will be updated:\n' + ZONE1_FILES.map((f) => '  • ' + f).join('\n') + '\n\n'
    + 'Left untouched: Zone 2 Project Brain, Zone 3 App Code, and everything inside your <' + '!-- PROJECT-SPECIFIC --' + '> blocks.\n'
    + 'Nothing is committed — you review the changes afterwards.';
}
function upgradeButtons() {
  const preview = h('button', { class: 'btn', onclick: () => doUpgrade(true, preview) }, 'Preview Upgrade');
  const apply = h('button', { class: 'btn primary', onclick: () => doUpgrade(false, apply) }, 'Upgrade OS Rules');
  return [preview, apply];
}
// A failed upgrade never claims "nothing was changed" on trust: the server compares the 5 rule files before and after
// (changedFiles). [] = verified untouched · [files] = the upgrade failed partway · missing/null = could not be verified.
function upgradeFailure(up) {
  const touched = Array.isArray(up.changedFiles) ? up.changedFiles : null;
  if (touched && !touched.length) {
    return { partial: false, title: up.dryRun ? 'Preview found something to fix first' : 'Upgrade did not run — nothing was changed',
      plain: 'Stopped before changing any file (checked against the 5 rule files). Usual causes: unsaved edits in the rule files, or custom sections outside the protected blocks. Details are under Developer View.' };
  }
  if (touched) {
    return { partial: true, title: 'Upgrade stopped partway — ' + touched.length + ' rule file' + (touched.length === 1 ? ' was' : 's were') + ' already changed',
      plain: 'The upgrade failed after rewriting: ' + touched.join(', ') + '. Your rule files are now a mix of old and new. Nothing was committed — review those files, then run the upgrade again to finish it or restore them.' };
  }
  return { partial: true, title: 'Upgrade failed — check the rule files',
    plain: 'Studio could not confirm whether any rule file was changed. Inspect these files before continuing: ' + ZONE1_FILES.join(', ') + '. Nothing was committed.' };
}
// Result of the last Preview / Upgrade for this project, in plain English (raw CLI text stays behind Developer View).
function upgradeResultPanel() {
  const up = S.upgradePreview;
  if (!up) return null;
  const r = up.result;
  const changed = (r?.files || []).filter((f) => f.action !== 'up-to-date');
  const fail = up.ok ? null : upgradeFailure(up);
  const title = fail ? fail.title
    : up.dryRun ? 'Preview — nothing was changed' : r?.status === 'upgraded' ? 'Upgrade applied — nothing was committed' : 'Already up to date';
  return h('div', { class: 'note' + (up.ok ? '' : fail.partial ? ' err' : ' warn'), role: fail?.partial ? 'alert' : null },
    h('strong', { text: title }),
    up.ok && r ? h('div', { text: changed.length
      ? (up.dryRun ? 'Would update ' : 'Updated ') + changed.length + ' of ' + ZONE1_FILES.length + ' rule files:'
      : 'All ' + ZONE1_FILES.length + ' rule files already match this version.' }) : null,
    up.ok && changed.length ? h('ul', { class: 'uplist' }, changed.map((f) => h('li', { text: f.rel + (f.action === 'create' ? ' (new)' : '') }))) : null,
    // Shown in BOTH views: a half-applied upgrade is never hidden behind a toggle.
    fail ? h('div', { text: fail.plain }) : null,
    (r?.warnings || []).length ? h('div', { text: r.warnings.length + ' file(s) have custom sections outside the protected blocks — wrap them before upgrading.' }) : null,
    (r?.dirty || []).length ? h('div', { text: 'Unsaved edits in: ' + r.dirty.join(', ') + ' — commit or stash them first.' }) : null,
    up.output || r?.error ? h('pre', { class: 'mono dev-only', text: [r?.error, up.output].filter(Boolean).join('\n') }) : null);
}
function upgradeBanner(st) {
  const u = st.project.osUpdate;
  if (!u?.updateAvailable) return null;
  return h('div', { class: 'banner upd', role: 'status' },
    h('div', { class: 'btext' },
      h('strong', { text: 'Upgrade Due' }), ' ',
      h('span', { text: 'Project 000 v' + u.cliVersion + ' is ready — this project is on ' + (u.repoVersion ? 'v' + u.repoVersion : 'an unstamped version') + '.' })),
    h('div', { class: 'bacts' }, h('button', { class: 'btn', onclick: () => goTab('setup') }, "See What's New"), upgradeButtons()));
}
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
    h('div', { class: 'note', text: 'Engine updates are already live through the CLI. Upgrading the OS rules updates only these 5 rule files: ' + ZONE1_FILES.join(', ') + '. Nothing changes automatically and nothing is committed.' }),
    h('div', { class: 'bacts', style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px' }, upgradeButtons()),
    upgradeResultPanel(),
    cmdRow('project000 whats-new .'), cmdRow('project000 upgrade . --dry-run'));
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
        // The fix line can carry raw commands: Developer View only. Founder View gets a calm plain-English hint.
        c.fix ? h('div', { class: 'fix dev-only', text: 'Fix: ' + c.fix }) : null,
        c.fix && c.status !== 'PASS' ? h('div', { class: 'fix plain-only', text: c.status === 'WARN'
          ? 'Optional — turn on Developer View for the exact steps to enable it.'
          : 'Needs a one-time setup step on this machine — turn on Developer View for the exact fix, or ask your developer.' }) : null)))),
    cmdRow('project000 doctor . --json'),
  ];
}

// ── Built-in Guide (works with zero projects) ──
const GUIDE = [
  ['start', '1. Start Here', [
    ['What it is', 'Your cockpit for every Project 000 project on this machine: what needs a decision, what is running, what is next.'],
    ['When to use it', 'Each morning and whenever a run finishes — add a project from the left rail.'],
    ['What changes', 'Founder View is plain English; Developer View adds branches, model IDs, commands and raw output.'],
    ['If something goes wrong', 'Press Refresh; removing a missing project from the list never deletes its files.'],
  ]],
  ['crew', '2. Your 3-LLM Crew', [
    ['What it is', 'You are the Boss: the Architect (Antigravity Gemini) plans, the Builder (Claude Code) codes, the Reviewer (Codex) checks.'],
    ['When to use it', 'Say GO on a plan and the Architect hands the brief to the Builder — nothing merges without your decision.'],
    ['What changes', 'Every run is a Single-Pass Review with Max 2 Attempts, and the inspector shows the exact models in use.'],
    ['If something goes wrong', 'A failed review stops safely and lands on the Mission Board as Needs Your Eye.'],
  ]],
  ['board', '3. Mission Board & PR Status', [
    ['What it is', 'Decisions first: open pull requests, Ready for Decision, and Needs Your Eye, above the Launch Engine.'],
    ['When to use it', 'Ready for Decision means the reviewed code is exactly what sits in the open pull request.'],
    ['What changes', 'Hide from board only affects this browser; History keeps merged, closed, hidden and paused work.'],
    ['If something goes wrong', 'Offline, pull request counts may be incomplete — press Refresh once you are back online.'],
  ]],
  ['launch', '4. Launch Engine & 3 Gears', [
    ['What it is', 'Antigravity launches runs after GO; the manual Launch Engine lets you start or stop one yourself.'],
    ['When to use it', 'Gear 1 runs one brief, Gear 2 runs unrelated queued briefs, Gear 3 stacks linked briefs on one branch.'],
    ['What changes', 'Dry Run only previews, Check Plan First reviews a brief before coding, and Open PR on PASS opens a pull request.'],
    ['If something goes wrong', 'Press Stop — Studio confirms the run really ended, or tells you plainly that it could not.'],
  ]],
  ['cycles', '5. Cycles, Reviews & Kaizen', [
    ['What it is', 'A cycle is 4 weeks of missions under one North Star, with reviews built from CLI-logged runs.'],
    ['When to use it', 'Plan the week on Cycles & Weeks; read Kaizen weekly for repeated mistakes and each model’s track record.'],
    ['What changes', 'Archived cycles stay read-only until you press Reopen Cycle, and unsaved typing survives a refresh.'],
    ['If something goes wrong', 'If another tab saved first, your edit is kept aside — choose Retry my changes or Discard local draft.'],
  ]],
  ['sync', '6. Sync, Archives & Recovery', [
    ['What it is', 'Sync & Clean Up updates your base branch, tidies merged branches and archives closed briefs.'],
    ['When to use it', 'After you merge a pull request, or when the board still shows finished work.'],
    ['What changes', 'Only stopped briefs archived in queue/failed/ count as Parked (never deleted); hard stops and linked-mission failures stay in the queue.'],
    ['If something goes wrong', 'Sync stops safely when there is unsaved work; offline, Studio keeps working on this machine.'],
  ]],
];
function renderGuide() {
  return [
    h('h2', { text: 'Mission Studio Guide' }),
    h('p', { class: 'lede', text: 'Six short cards: what each part of Studio is, when to use it, what it changes, and what to do if something goes wrong.' }),
    h('div', { class: 'guide' }, GUIDE.map(([id, title, rows]) => h('section', { id: 'guide-' + id, class: 'panel guide-card', tabindex: '-1', 'aria-labelledby': 'guide-' + id + '-h' },
      h('h3', { id: 'guide-' + id + '-h', text: title }),
      h('dl', {}, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))))),
  ];
}

// ── Live Engine ──
// The 5-step Tri-Lab loop, drawn from .handoff/live-state.json (pushed over a loopback EventSource while this tab is
// open) or — when nothing is live — replayed from the newest run receipt. Safe DOM / SVG only, never markup strings.
const ENGINE_NODES = [
  { num: '01', lab: 'arch', name: 'Architect', role: 'Brief Packet' },
  { num: '02', lab: 'astra', name: 'GPT-6.3 Astra', role: 'Plan Gate', model: 'review' },
  { num: '03', lab: 'claude', name: 'Claude Opus 5.5', role: 'Builder', model: 'build' },
  { num: '04', lab: 'astra', name: 'GPT-6.3 Astra', role: 'Diff Gate', model: 'review' },
  { num: '05', lab: 'human', name: 'Human', role: 'Final GO' },
];
const GITHUB_PR_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,9}$/;
const PHASE_NODE = { architect_handoff: 0, plan_audit: 1, build: 2, retry_loop: 2, sandbox_verify: 2, diff_audit: 3, passed: 4, needs_human: 4 };
const PHASE_LABEL = {
  architect_handoff: 'Brief handed over', plan_audit: 'Plan gate reviewing', build: 'Builder writing code', retry_loop: 'Self-healing retry',
  sandbox_verify: 'SawStop checks running', diff_audit: 'Diff gate reviewing', passed: 'Passed', needs_human: 'Needs your eye', idle: 'Idle',
};
let liveES = null;
let liveESFor = null;
let engineWatchTimer = null;
let engineReplayTimer = null;
function stopEngine() {
  try { liveES?.close(); } catch { /* already closed */ }
  liveES = null;
  liveESFor = null;
  clearTimeout(engineWatchTimer);
  engineWatchTimer = null;
  clearTimeout(engineReplayTimer);
  engineReplayTimer = null;
  S.engineReplay = null;
}
// Opens the loopback stream for the active project (once); every pulse repaints the tab only while it is still showing.
function ensureLive() {
  if (S.tab !== 'engine' || !S.activeId || typeof EventSource !== 'function') return;
  if (liveES && liveESFor === S.activeId) return;
  try { liveES?.close(); } catch { /* already closed */ }
  liveES = null;
  liveESFor = null;
  const id = S.activeId;
  try { liveES = new EventSource(projUrl(id, 'live')); } catch { liveES = null; return; }
  liveESFor = id;
  liveES.addEventListener('live', (e) => {
    if (liveESFor !== id || id !== S.activeId || S.tab !== 'engine') return;
    let v = null;
    try { v = JSON.parse(e.data); } catch { return; }
    S.liveState = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    if (S.engineReplay === null) renderCanvas();
  });
}
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// What the circuit shows: the live pulse, else the newest receipt (Idle / Replay), else a calm idle circuit.
function engineModel(st) {
  const ls = S.liveState !== undefined ? S.liveState : st.liveState;
  if (ls && typeof ls === 'object') return { origin: 'live', ...ls };
  const r = Array.isArray(st.runs) ? st.runs[0] : null;
  if (r) {
    return {
      origin: 'receipt', active: false, phase: r.verdict === 'PASS' ? 'passed' : 'needs_human', branch: r.branch || null, brief: r.brief || null,
      round: r.rounds ?? null, max_rounds: r.max_rounds ?? null, model_build: r.model_build || null, model_review: r.model_review || null,
      sandbox: r.sandbox || null, sandbox_checks: { check: r.check_passed ?? null, tests: r.tests_passed ?? null }, verdict: r.verdict || null,
      pr_url: r.pr_url || null, started_at: null, updated_at: r.timestamp || null, duration_ms: r.duration_ms ?? null, queue: null, stream: [],
    };
  }
  return { origin: 'none', active: false, phase: 'idle', stream: [], queue: null };
}
// Which of the 5 nodes stopped a needs_human run. Verdicts that name their own stage win (a Builder crash or .git tamper
// is the Builder's, a PR / post-approval failure happens after the Diff Gate passed); otherwise the runner's "stage"
// (the working phase it was in when it stopped) decides; a bare NEEDS_HUMAN with no stage is the Diff Gate's call.
const VERDICT_FAIL_NODE = {
  BUILDER_ERROR: 2, BUILDER_GIT_TAMPER: 2, WATCHDOG_CLEANUP_FAILED: 2,
  REVIEWER_ERROR: 3, REVIEWER_TAMPER: 3,
  PR_ERROR: 4, APPROVED_STATE_CHANGED: 4, SECRET_GUARD_BLOCKED: 4, MISSION_INCOMPLETE: 4,
};
const STAGE_FAIL_NODE = { architect_handoff: 0, plan_audit: 1, build: 2, retry_loop: 2, sandbox_verify: 2, diff_audit: 3 };
function failNode(m) {
  const v = String(m.verdict || '');
  if (/^(REVISE|PLAN_)/.test(v)) return 1;
  if (Object.hasOwn(VERDICT_FAIL_NODE, v)) return VERDICT_FAIL_NODE[v];
  if (typeof m.stage === 'string' && Object.hasOwn(STAGE_FAIL_NODE, m.stage)) return STAGE_FAIL_NODE[m.stage];
  if (v === 'NEEDS_HUMAN') return 3;
  return 4;
}
function nodeStates(m) {
  const out = ENGINE_NODES.map(() => 'pending');
  if (S.engineReplay !== null) {
    for (let i = 0; i < out.length; i++) out[i] = i < S.engineReplay ? 'done' : i === S.engineReplay ? 'active' : 'pending';
    return out;
  }
  if (m.phase === 'idle' || !(m.phase in PHASE_NODE)) return out;
  if (m.phase === 'plan_audit' && !m.active) {
    out[0] = 'done';
    out[1] = m.verdict === 'APPROVE' ? 'done' : 'fail';
    return out;
  }
  if (m.phase === 'needs_human') {
    // Only the node that actually stopped the run is failed; nodes before it are done, nodes after it never ran.
    const at = failNode(m);
    for (let i = 0; i < out.length; i++) out[i] = i < at ? 'done' : i === at ? 'fail' : 'pending';
    return out;
  }
  if (m.phase === 'passed') { for (let i = 0; i < 4; i++) out[i] = 'done'; out[4] = 'surge'; return out; }
  const cur = PHASE_NODE[m.phase];
  for (let i = 0; i < out.length; i++) out[i] = i < cur ? 'done' : i === cur ? (m.active ? 'active' : 'pending') : 'pending';
  return out;
}
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return (hh ? hh + ':' : '') + mm + ':' + ss;
}
function engineElapsed(m) {
  const start = Date.parse(m.started_at || '');
  if (Number.isFinite(start)) {
    const end = m.active ? Date.now() : Date.parse(m.updated_at || '');
    return Number.isFinite(end) ? fmtElapsed(end - start) : null;
  }
  return Number.isFinite(m.duration_ms) ? fmtElapsed(m.duration_ms) : null;
}
// Live stopwatch: patches one text node each second (no repaint, no animation restart) while a run is active.
function tickWatch() {
  clearTimeout(engineWatchTimer);
  engineWatchTimer = null;
  if (S.tab !== 'engine' || !S.state) return;
  const m = engineModel(S.state);
  const el = $('#engine-watch');
  if (el) el.textContent = engineElapsed(m) || '00:00';
  if (m.active) engineWatchTimer = setTimeout(tickWatch, 1000);
}
function startReplay() {
  clearTimeout(engineReplayTimer);
  if (reducedMotion()) { S.engineReplay = null; renderCanvas(); return; }
  S.engineReplay = 0;
  renderCanvas();
  const step = () => {
    if (S.tab !== 'engine' || S.engineReplay === null) return;
    if (S.engineReplay >= ENGINE_NODES.length - 1) { S.engineReplay = null; renderCanvas(); return; }
    S.engineReplay++;
    renderCanvas();
    engineReplayTimer = setTimeout(step, 650);
  };
  engineReplayTimer = setTimeout(step, 650);
}
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}
function engineOrb() {
  const svg = svgEl('svg', { viewBox: '0 0 52 52', class: 'eorb', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(
    svgEl('circle', { cx: 26, cy: 26, r: 22, fill: 'none', class: 'etrack', 'stroke-width': 2 }),
    svgEl('circle', { cx: 26, cy: 26, r: 22, fill: 'none', class: 'ering', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-dasharray': '34 104' }),
    svgEl('circle', { cx: 26, cy: 26, r: 9, class: 'ecore' }));
  return svg;
}
function openXray() {
  if (S.xrayOpen) return;
  S.xrayOpen = true;
  renderCanvas();
}
function renderEngine(st) {
  ensureLive();
  const m = engineModel(st);
  const states = nodeStates(m);
  const live = Boolean(m.active) && S.engineReplay === null;
  const phase = PHASE_NODE[m.phase] !== undefined || m.phase === 'idle' ? m.phase : 'idle';
  const statusKind = live ? 'info' : m.phase === 'passed' ? 'ok' : m.phase === 'needs_human' || (m.phase === 'plan_audit' && m.verdict && m.verdict !== 'APPROVE') ? 'warn' : m.phase === 'plan_audit' ? 'ok' : '';
  const statusText = S.engineReplay !== null ? 'Replaying' : live ? 'Live · ' + PHASE_LABEL[phase]
    : m.phase === 'plan_audit' ? (m.verdict === 'APPROVE' ? 'Plan approved' : 'Plan needs changes')
    : m.origin === 'receipt' ? 'Idle · last run ' + (m.phase === 'passed' ? 'passed' : 'needs your eye') : PHASE_LABEL[phase] + (m.stale ? ' (stale pulse)' : '');
  const modelName = (n) => {
    if (n.model === 'build' && m.model_build) return fmtBuilderModel(m.model_build).replace(/\s*\(.*\)$/, '');
    if (n.model === 'review' && m.model_review) return fmtReviewerModel(m.model_review).replace(/\s*\(.*\)$/, '');
    return n.name;
  };
  const retry = (Number(m.round) > 1 || m.phase === 'retry_loop') && S.engineReplay === null;
  // The shield only claims protection the run really had: lit ONLY when checks run inside srt. A "--sandbox none" run (or an
  // srt fallback) shows an amber "no sandbox" pill instead; an unknown sandbox never borrows the srt name.
  const sandboxed = m.sandbox === 'srt';
  const shieldLit = sandboxed && live && m.phase === 'sandbox_verify';
  const nodes = ENGINE_NODES.map((n, i) => {
    const s = states[i];
    const flow = live && (s === 'done' && states[i + 1] === 'active');
    return h('button', {
      type: 'button', class: 'enode lab-' + n.lab + ' ' + s + (flow ? ' flow' : ''), 'data-node': n.num,
      'aria-label': n.num + ' ' + modelName(n) + ' (' + n.role + '): ' + s + ' — open the X-Ray terminal',
      onclick: openXray,
    }, engineOrb(), h('span', { class: 'enum', text: n.num }), h('span', { class: 'ename', text: modelName(n) }), h('span', { class: 'erole', text: '(' + n.role + ')' }));
  });
  const arc = h('div', { class: 'earc' + (retry && live ? ' live' : ''), 'aria-hidden': 'true', hidden: !retry });
  const arcSvg = svgEl('svg', { viewBox: '0 0 100 30', preserveAspectRatio: 'none', focusable: 'false' });
  arcSvg.append(svgEl('path', { d: 'M100 0 C100 30 0 30 0 0', 'vector-effect': 'non-scaling-stroke' }));
  arc.append(arcSvg);
  const q = m.queue && Array.isArray(m.queue.items) && m.queue.items.length ? m.queue : null;
  const mark = { done: '✓', running: '●', pending: '○', failed: '✕', skipped: '–', error: '✕' };
  const rail = q ? h('div', { class: 'erail', 'aria-label': 'Overnight mission rail' },
    h('span', { class: 'elabel', text: 'OVERNIGHT MISSION' }),
    q.items.flatMap((it, i) => [
      i ? h('span', { class: 'earrow', 'aria-hidden': 'true', text: '→' }) : null,
      h('span', { class: 'badge' + (it.status === 'done' ? ' ok' : it.status === 'running' ? ' info' : it.status === 'failed' || it.status === 'error' ? ' warn' : ''),
        text: 'Brick ' + (i + 1) + ' ' + (mark[it.status] || '○'), title: String(it.name || '') }),
    ])) : null;
  // Client twin of the runner's LIVE_PR_URL_RE: the button only ever leads to a github.com pull-request page.
  const pr = m.phase === 'passed' && typeof m.pr_url === 'string' && GITHUB_PR_URL_RE.test(m.pr_url) ? m.pr_url : null;
  const checks = m.sandbox_checks || {};
  const checkText = checks.check === true ? 'check PASS' : checks.check === false ? 'check FAIL' : 'check pending';
  const elapsed = engineElapsed(m);
  if (live) { clearTimeout(engineWatchTimer); engineWatchTimer = setTimeout(tickWatch, 1000); }
  const lines = Array.isArray(m.stream) ? m.stream.filter((l) => typeof l === 'string') : [];
  const term = h('pre', { class: 'xray-term mono', id: 'xray-term', 'aria-live': 'off' });
  term.textContent = lines.length ? lines.join('\n') : (m.origin === 'live' ? 'Waiting for the next pulse…' : 'No live stream yet — start a run and the scrubbed terminal appears here.');
  const out = [
    h('div', { class: 'phead' }, h('h2', { text: 'Live Engine' }), h('span', { class: 'spacer' }),
      h('span', { class: 'badge' + (statusKind ? ' ' + statusKind : ''), id: 'engine-status', text: statusText })),
    h('div', { class: 'engine' },
      rail,
      h('div', { class: 'emeta' },
        h('span', { class: 'muted small', text: m.brief ? plain(m.brief) : 'No run yet' }),
        m.branch ? h('span', { class: 'badge branchpill mono', text: m.branch }) : null,
        Number(m.round) ? h('span', { class: 'badge', text: 'Round ' + m.round + (m.max_rounds ? '/' + m.max_rounds : '') }) : null,
        h('span', { class: 'ewatch', id: 'engine-watch', 'aria-label': 'Elapsed time', text: elapsed || '00:00' })),
      h('div', { class: 'engine-circuit', role: 'group', 'aria-label': '5-step Tri-Lab loop' },
        h('div', { class: 'enodes' }, nodes, arc),
        h('div', { class: 'ebelow' },
          h('span', {
            class: 'eshield' + (shieldLit ? ' lit' : '') + (sandboxed ? '' : ' off'),
            title: sandboxed ? 'Local checks and tests run inside the srt OS sandbox'
              : m.sandbox ? 'This run\'s checks and tests ran WITHOUT the srt OS sandbox (sandbox: ' + m.sandbox + ')'
                : 'No sandbox recorded for this run',
          }, svgIcon(ICONS.shield), (sandboxed ? 'SawStop srt Shield' : m.sandbox ? 'No sandbox (' + m.sandbox + ')' : 'Sandbox unknown') + ' · ' + checkText),
          retry ? h('span', { class: 'badge warn', text: '↺ Self-healing feedback · Diff Gate → Builder' }) : null,
          pr ? h('a', { class: 'btn primary', href: pr, target: '_blank', rel: 'noopener noreferrer' }, 'Open PR on GitHub ↗') : null,
          !live ? h('button', { type: 'button', class: 'btn', id: 'engine-replay', onclick: startReplay, disabled: S.engineReplay !== null }, 'Replay') : null)),
      h('section', { class: 'xray' },
        h('div', { class: 'xray-head' },
          h('button', { type: 'button', class: 'btn', id: 'xray-toggle', 'aria-expanded': S.xrayOpen ? 'true' : 'false', 'aria-controls': 'xray-drawer',
            onclick: () => { S.xrayOpen = !S.xrayOpen; renderCanvas(); } }, S.xrayOpen ? 'Hide X-Ray' : 'Peek Inside'),
          h('span', { class: 'muted small', text: 'Scrubbed terminal · secrets and tokens masked · last 80 lines' })),
        h('div', { id: 'xray-drawer', class: 'xray-drawer', hidden: !S.xrayOpen }, term))),
  ];
  if (S.xrayOpen && typeof term.scrollHeight === 'number') setTimeout(() => { term.scrollTop = term.scrollHeight; }, 0);
  return out;
}

function renderCanvas() {
  const c = $('#canvas');
  const st = S.state;
  const focusId = document.activeElement && document.activeElement.id;
  // Founder View never renders a Developer-only tab (e.g. a stored 'queue'): it lands on the board instead.
  const allowed = allowedTab(S.tab);
  if (allowed !== S.tab) { S.tab = allowed; renderTabs(); }
  // Leaving the Live Engine (any tab switch, view flip, or project change) closes its stream and timers.
  if (S.tab !== 'engine') stopEngine();
  if (S.tab === 'guide') {
    c.replaceChildren(...renderGuide().flat().filter(Boolean));
    if (S.focus) { document.getElementById(S.focus)?.focus(); S.focus = null; }
    return;
  }
  if (!st) {
    c.replaceChildren(h('div', { class: 'empty', text: S.projects.length ? 'Loading…' : 'Add a project folder on the left to open your cockpit.' }));
    return;
  }
  const view = { board: renderBoard, engine: renderEngine, cycles: renderCycles, queue: renderQueue, workbooks: renderWorkbooks, kaizen: renderKaizen, setup: renderSetup }[S.tab] || renderBoard;
  // The Upgrade Due banner sits above every tab until the project is on the current OS version.
  c.replaceChildren(...[upgradeBanner(st), ...view(st).flat()].filter(Boolean));
  if (S.focus) { document.getElementById(S.focus)?.focus(); S.focus = null; }
  // A background repaint keeps the founder's cursor in the field they were typing in.
  else if (focusId && /^(cy-|xray-|engine-)/.test(focusId)) document.getElementById(focusId)?.focus();
}

// ── Inspector + top bar ──
// Client twins of lib/studio.mjs formatBuilderModel / formatReviewerModel (Builder auto is never labelled Codex).
// It also reads the full model IDs the runner logs (claude-opus-5-5 → Claude Opus 5.5), so Founder View never shows a raw ID.
function fmtBuilderModel(slug) {
  const s = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (!s || s === 'auto') return 'Claude (auto)';
  // Own-property lookups only: a pulse naming "constructor" / "__proto__" must never resolve to an inherited value.
  const aliases = { opus: 'Claude Opus 5.5', fable: 'Claude Fable 5.2', sonnet: 'Claude Sonnet' };
  if (Object.hasOwn(aliases, s)) return aliases[s];
  const m = /^claude-(opus|sonnet|fable|haiku)-(\d+)(?:[-.](\d{1,2}))?(?:-(?:\d{8}|\d{4}-\d{2}-\d{2}))?$/.exec(s);
  if (m) return 'Claude ' + m[1][0].toUpperCase() + m[1].slice(1) + ' ' + m[2] + (m[3] ? '.' + m[3] : '');
  return slug.trim();
}
function fmtReviewerModel(slug) {
  const s = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (!s || s === 'auto') return 'Codex (auto)';
  const base = s.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  const names = { 'gpt-6.3-astra': 'GPT-6.3 Astra (High)', 'gpt-6.2-astra': 'GPT-6.2 Astra', 'gpt-5.6-luna': 'GPT-5.6 Luna' };
  return Object.hasOwn(names, base) ? names[base] : slug.trim();
}
// The crew the NEXT launch really uses: a Developer View model override is passed to the run as a flag, and a flag
// beats brief > env > default — so it wins here too and is tagged 'launch override'. Same "auto" opt-out as the runner.
function effectiveCrew(crew, L) {
  if (!crew) return null;
  const out = { ...crew };
  const b = (L?.modelBuild || '').trim();
  const r = (L?.modelReview || '').trim();
  if (b) Object.assign(out, b.toLowerCase() === 'auto'
    ? { builderSlug: null, builderLabel: fmtBuilderModel(null), builderSource: 'launch override' }
    : { builderSlug: b, builderLabel: fmtBuilderModel(b), builderSource: 'launch override' });
  if (r) Object.assign(out, r.toLowerCase() === 'auto'
    ? { reviewerSlug: null, reviewerLabel: fmtReviewerModel(null), reviewerSource: 'launch override' }
    : { reviewerSlug: r, reviewerLabel: fmtReviewerModel(r), reviewerSource: 'launch override' });
  return out;
}
function renderInspector() {
  const i = $('#insp');
  const st = S.state;
  const p = st?.project;
  const u = p?.osUpdate;
  // #ptitle holds the project name ALONE; its logo / monogram lives in the sibling #plogo just before it.
  $('#ptitle').textContent = p ? p.name : 'No project selected';
  const plogo = $('#plogo');
  if (plogo) { const mark = repoMark(p); if (mark) plogo.replaceChildren(mark); else plogo.replaceChildren(); }
  if (typeof document !== 'undefined') document.title = p ? p.name + ' · Mission Studio' : 'Mission Studio';
  $('#pver').textContent = p?.osVersion || '';
  $('#pver').hidden = !p?.osVersion;
  $('#pbranch').textContent = p?.branch ? p.branch + (p.headSha ? ' @ ' + p.headSha : '') + (p.dirtyCount ? ' · ' + p.dirtyCount + ' changed' : '') : '';
  $('#osupd').hidden = !u?.updateAvailable;
  $('#osupd').textContent = u?.updateAvailable ? 'OS Update · v' + u.cliVersion : '';
  if (!st) { i.replaceChildren(); return; }
  const srt = st.doctor.checks.find((c) => c.id === 'srt');
  const syncBtn = h('button', { class: 'btn primary', onclick: () => doSync(syncBtn) }, 'Sync & Clean Up');
  const cb = plain(st.coffeeBrief);
  const longBrief = cb.length > 180 || /\n/.test(cb);
  // The crew of the SELECTED gear: Gear 1 reads builder.md; Gears 2/3 resolve each brief of the selected queue batch.
  const gearCrew = st.crewByGear ? st.crewByGear[S.gear] || st.crewByGear[S.gear === 'single' ? 'single' : 'queue'] : null;
  const crew = effectiveCrew(gearCrew || st.crew || null, S.launch);
  const srcTag = (s) => (s === 'brief' || s === 'env' || s === 'launch override' || s === 'per brief' ? ' · ' + s : '');
  const gearName = (GEARS.find((g) => g.id === S.gear) || GEARS[0]).name;
  const batch = S.gear !== 'single' && gearCrew && Number.isFinite(gearCrew.batchSize) ? ' · next batch of ' + gearCrew.batchSize : '';
  i.replaceChildren(
    h('section', {}, h('h4', { text: 'OS VERSION' }),
      h('div', { class: 'osbox' + (u?.updateAvailable ? ' upd' : '') },
        h('span', { class: 'num', text: u?.repoVersion ? 'v' + u.repoVersion : p.osVersion || 'Unknown' }),
        u?.updateAvailable
          ? h('button', { class: 'badge ok', onclick: () => goTab('setup'), text: 'Update → v' + u.cliVersion })
          : u?.ahead ? h('span', { class: 'badge', title: 'This project was stamped by a newer Project 000 CLI than the one installed here', text: 'Newer than CLI' })
          : h('span', { class: 'badge' + (u?.repoVersion ? ' ok' : ''), text: u?.repoVersion ? 'Up to date' : 'Not stamped' }))),
    h('section', {}, h('h4', { class: 'insp-h4' }, h('span', { text: 'WHERE THIS PROJECT STANDS' }), h('span', { class: 'src-tag', text: 'from STATUS.md' })),
      h('p', { class: 'cbrief' + (longBrief && !S.briefExpanded ? ' clamped' : ''), text: cb || 'No STATUS.md brief yet.' }),
      longBrief ? h('button', { class: 'btn linkbtn', 'aria-expanded': S.briefExpanded ? 'true' : 'false', onclick: () => { S.briefExpanded = !S.briefExpanded; renderInspector(); } }, S.briefExpanded ? 'Show less' : 'Show more') : null),
    h('section', {}, h('h4', { text: 'NEXT PRIORITY' }), h('p', { text: plain(st.activeTask) || 'No TASKS.md task yet.' })),
    h('section', {}, h('h4', { text: 'QUICK ACTIONS' }),
      h('div', { class: 'stack' }, syncBtn,
        h('div', { class: 'muted', style: 'font-size:12px;text-align:center', text: 'Fetches origin, switches to base branch, fast-forwards, prunes merged PASS branches, and archives confirmed closed briefs.' }),
        h('div', { class: 'muted', style: 'font-size:12px;text-align:center', text: 'Stops safely if anything is unsaved.' }),
        h('code', { class: 'dev-only muted', style: 'text-align:center', text: 'project000 sync' }),
        p.hasWorkbook ? h('a', { class: 'btn', href: wbHref(p.id, 'light'), download: '' }, 'Download Light .docx') : null,
        p.hasWorkbook ? h('a', { class: 'btn', href: wbHref(p.id, 'dark'), download: '' }, 'Download Dark .docx') : null)),
    h('section', {}, h('h4', { text: '3-LLM CREW' }),
      h('p', { class: 'muted small', style: 'margin:0 8px 6px', text: 'For ' + gearName + batch }),
      h('div', { class: 'crew' },
        h('div', {}, h('span', { text: 'Architect' }), h('span', { class: 'muted', text: 'Antigravity Gemini · Gemini 4 Neon (High)' })),
        h('div', {}, h('span', { text: 'Builder' }), h('span', { class: 'muted', text: 'Claude Code' + (crew ? ' · ' + crew.builderLabel + srcTag(crew.builderSource) : '') })),
        h('div', {}, h('span', { text: 'Reviewer' }), h('span', { class: 'muted', text: 'Codex' + (crew ? ' · ' + crew.reviewerLabel + srcTag(crew.reviewerSource) : '') + ' (Single-Pass Review · Max 2 Attempts)' })),
        h('div', { class: 'dev-only' }, h('span', { text: 'build / review' }), h('span', { class: 'mono muted', text: crew
          ? (crew.builderSlug || 'auto') + ' (' + crew.builderSource + ') / ' + (crew.reviewerSlug || 'auto') + ' (' + crew.reviewerSource + ')'
          : (st.doctor.env.model_build || 'default') + ' / ' + (st.doctor.env.model_review || 'default') })),
        h('div', { class: 'dev-only' }, h('span', { text: 'sandbox' }), h('span', { class: 'mono muted', text: srt?.status === 'PASS' ? 'srt' : 'none (fallback)' })))));
}

// ── Launch engine ──
// Every action captures its target project when it starts (targetId) and drops the reply if the user has since
// switched projects — a late answer for project A can never repaint or toast over project B.
// GitHub PR status (and the Setup gh check) fill in on the server in the background. While they are still loading, an
// idle Board re-reads state a bounded number of times so the result appears without another click.
const GH_FOLLOW_MAX = 8;
const GH_FOLLOW_MS = 1500;
function ghPending(st) {
  if (!st) return false;
  const g = st.github;
  return Boolean(g && (g.status === 'loading' || g.refreshing)) || Boolean(st.doctor?.checks?.some((c) => c.pending));
}
// Why Studio refuses to launch this gear (text), or '' — it never launches brief bytes it could not fingerprint, nor a
// batch whose models it could not read.
function launchUnverifiable(st, gearId) {
  if (gearId === 'single') {
    return st.project && st.project.hasBuilderBrief && st.project.builderBriefUnverifiable
      ? 'This brief is too large for Studio to verify, so it will not launch it. Run it from the terminal instead.' : '';
  }
  const q = st.crewByGear && st.crewByGear.queue;
  const L = S.launch || {};
  return q && q.unverified && !((L.modelBuild || '').trim() && (L.modelReview || '').trim())
    ? 'A queued brief in the next batch is too large for Studio to verify its models. Run the queue from the terminal instead.' : '';
}
function schedulePoll() {
  clearTimeout(pollTimer);
  if (S.job?.status === 'running') { pollTimer = setTimeout(pollJob, 1200); return; }
  pollTimer = ghPending(S.state) && S.ghFollows < GH_FOLLOW_MAX ? setTimeout(ghFollowUp, GH_FOLLOW_MS) : null;
}
function ghFollowUp() {
  pollTimer = null;
  // Never repaint under the founder's cursor: wait while a field is being edited (still bounded by GH_FOLLOW_MAX).
  const a = document.activeElement;
  S.ghFollows++;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { schedulePoll(); return; }
  loadState({ follow: true });
}
function updateJob() {
  const box = $('#jobpanel');
  const why = launchBlockedReason(S.state, S.gear);
  if (box) box.replaceChildren(...jobView(S.job, why, S.gear).filter(Boolean));
  const fj = $('#founderjob');
  // Founder board: the job block (and so the all-clear strip) must follow the job. When a launch returns a running
  // job, or a run ends with an unconfirmed cleanup, the board is repainted instead of patching a block that is absent.
  if (!isDev() && S.tab === 'board' && S.state && Boolean(fj) !== founderJobLive(S.job)) renderCanvas();
  else if (fj && S.job) fj.replaceChildren(h('div', { class: 'grow' }, jobView(S.job, '', S.gear)));
  const running = S.job?.status === 'running';
  const blocked = Boolean(why);
  const run = $('#runbtn');
  const stop = $('#stopbtn');
  const plan = $('#planbtn');
  if (run) run.disabled = running || blocked;
  if (plan) plan.disabled = running || (S.gear === 'single' && singleBlocked(S.state));
  if (stop) { stop.hidden = !running; stop.disabled = Boolean(S.job?.cancelled); }
}
function jobToastTitle(job) {
  if (job.cleanupWarning || job.forcedKill) return job.cancelled ? 'Stop could not be confirmed' : 'Cleanup could not be confirmed';
  if (job.cancelled) return 'Run stopped cleanly';
  if (job.mode === 'plan-review' && !job.dryRun) return job.planVerdict === 'APPROVE' ? 'Plan approved' : job.planVerdict === 'REVISE' ? 'Plan needs changes' : 'Plan review did not finish';
  return job.status === 'done' ? 'Run finished' : 'Run needs your eye';
}
async function pollJob() {
  const targetId = S.activeId;
  const wasRunning = S.job?.status === 'running';
  try {
    const r = await api('GET', projUrl(targetId, 'job'));
    if (targetId !== S.activeId) return;
    S.job = r.job;
    const finishedNow = wasRunning && (!S.job || S.job.status !== 'running');
    if (finishedNow) { S.loadSeq++; S.jobRefreshPending = true; }
    updateJob();
    if (wasRunning && S.job && S.job.status !== 'running') {
      const job = S.job;
      const clean = job.status === 'done' && !job.cleanupWarning && !job.forcedKill && !(job.mode === 'plan-review' && !job.dryRun && job.planVerdict !== 'APPROVE');
      // Founder View: plain-English summary (or the cleanup warning). Raw log lines only with Developer View on.
      toast(clean || (job.cancelled && !job.cleanupWarning && !job.forcedKill) ? 'ok' : 'err', jobToastTitle(job), { plain: jobPlainSummary(job), raw: (job.logTail || []).slice(-6).join('\n') });
      // The left rail (open decisions, status dot, running badge) updates by itself — no manual Refresh needed.
      try { await loadProjects(); } catch { /* the rail keeps its last known values */ }
      if (targetId !== S.activeId) return;
      await loadState();
      return;
    }
    if (finishedNow) {
      await loadState();
      return;
    }
  } catch (err) {
    if (err?.status === 404) {
      if (targetId === S.activeId) {
        if (wasRunning) { S.loadSeq++; S.jobRefreshPending = true; }
        S.job = null;
        updateJob();
      }
      await refresh();
      return;
    }
    // transient: keep polling while the job is believed to be running
  }
  if (targetId === S.activeId) schedulePoll();
}
async function doLaunch() {
  const targetId = S.activeId;
  const L = S.launch;
  const gearId = S.gear;
  if (launchBlockedReason(S.state, gearId)) return;
  const body = { mode: gearId, pr: L.pr, dryRun: L.dryRun };
  // Gear 1 launches on exactly the branch the plan badge was computed for (typed, else the brief's branch); Gear 3
  // uses its own mission branch field.
  if (gearId !== 'queue') body.branch = gearId === 'single' ? effectiveBranch(S.state) : L.missionBranch.trim();
  if (L.modelBuild.trim()) body.modelBuild = L.modelBuild.trim();
  if (L.modelReview.trim()) body.modelReview = L.modelReview.trim();
  // Gear 1 runs exactly the brief bytes shown here: the run refuses if builder.md changed since this page loaded it.
  if (gearId === 'single' && S.state?.project.builderBriefSha256) body.expectedBriefSha256 = S.state.project.builderBriefSha256;
  try {
    const r = await api('POST', projUrl(targetId, 'launch'), body);
    if (targetId !== S.activeId) return;
    S.job = r.job;
    updateJob();
    syncRailJob(targetId, r.job);
    toast('ok', (GEARS.find((g) => g.id === gearId)?.name || 'Run') + ' launched', { plain: body.dryRun ? 'Dry Run: plan check only, nothing is changed.' : 'Watch the progress rail for live steps.' });
    schedulePoll();
  } catch (err) { if (targetId === S.activeId) toast('err', 'Could not launch', friendlyError(err, 'Studio could not start this run. Nothing was changed.')); }
}
async function doPlanReview() {
  const targetId = S.activeId;
  const L = S.launch;
  if (singleBlocked(S.state)) return;
  const body = { dryRun: L.dryRun };
  if (L.modelReview.trim()) body.modelReview = L.modelReview.trim();
  try {
    const r = await api('POST', projUrl(targetId, 'plan-review'), body);
    if (targetId !== S.activeId) return;
    S.job = r.job;
    updateJob();
    syncRailJob(targetId, r.job);
    toast('ok', 'Plan check started', { plain: body.dryRun ? 'Dry Run: checks the setup only, no review is run.' : 'An independent reviewer is checking the brief. No code is written.' });
    schedulePoll();
  } catch (err) { if (targetId === S.activeId) toast('err', 'Could not start the plan review', friendlyError(err, 'Studio could not start the plan check. Nothing was changed.')); }
}
async function doStop() {
  const targetId = S.activeId;
  const wasRunning = S.job?.status === 'running';
  try {
    // Job-scoped: names the job this page is showing, so a replacement job started elsewhere is never stopped.
    const r = await api('POST', projUrl(targetId, 'job/cancel'), { jobId: S.job?.jobId });
    if (targetId !== S.activeId) return;
    S.job = r.job;
    const finishedNow = wasRunning && (!S.job || S.job.status !== 'running');
    if (finishedNow) { S.loadSeq++; S.jobRefreshPending = true; }
    updateJob();
    if (finishedNow) { await loadState(); return; }
    schedulePoll();
  } catch (err) { if (targetId === S.activeId) toast('err', 'Could not stop run', friendlyError(err, 'Studio could not send the stop request. Try Stop again.')); }
}
async function loadKaizen(win) {
  const targetId = S.activeId;
  if (!targetId) return;
  const seq = ++S.kaizenSeq;
  S.kaizenWindow = win;
  S.kaizenError = null;
  renderCanvas(); // figures from another window are hidden at once (kaizenFor no longer matches)
  try {
    const r = await api('GET', projUrl(targetId, 'kaizen') + '?window=' + encodeURIComponent(win));
    if (targetId !== S.activeId || seq !== S.kaizenSeq) return; // stale: project or window changed meanwhile
    // The report states its own window; figures are accepted only when it is the window that was asked for.
    if (!r.kaizen || r.kaizen.window !== win) throw new Error('The report came back for a different period than the one requested.');
    S.kaizenData = r.kaizen;
    S.kaizenFor = win;
    renderCanvas();
  } catch (err) {
    if (targetId !== S.activeId || seq !== S.kaizenSeq) return;
    S.kaizenData = null;
    S.kaizenFor = null;
    S.kaizenError = win;
    renderCanvas();
    toast('err', 'Could not load Kaizen', friendlyError(err, 'The report for this period could not be loaded. Press Refresh to try again.'));
  }
}
async function doUpgrade(dryRun, btn) {
  const targetId = S.activeId;
  const p = S.state?.project;
  if (!targetId || !p) return;
  if (!dryRun && !confirm(upgradeConfirmText(p.name, p.osUpdate))) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = dryRun ? 'Checking…' : 'Upgrading…';
  try {
    const r = await api('POST', projUrl(targetId, 'upgrade'), { dryRun });
    if (targetId !== S.activeId) return;
    S.upgradePreview = r;
    const applied = r.ok && !dryRun && r.result?.status === 'upgraded';
    const fail = r.ok ? null : upgradeFailure(r);
    toast(r.ok ? 'ok' : 'err', fail ? fail.title : dryRun ? 'Preview ready' : applied ? 'OS rules upgraded' : 'Already up to date',
      { plain: fail ? fail.plain : dryRun ? 'Nothing was changed. See Setup & Updates for the file list.' : applied ? 'Only the 5 rule files changed. Nothing was committed — review the changes when ready.' : 'No files needed changing.', raw: r.output });
    if (applied) { await refresh(); return; }
    // A half-applied upgrade changed what is on disk: reload the project (version, banner) but keep the warning panel.
    if (fail?.partial) { await refresh(); if (targetId !== S.activeId) return; S.upgradePreview = r; }
    if (S.tab !== 'setup') goTab('setup'); else renderCanvas();
  } catch (err) {
    if (targetId === S.activeId) toast('err', 'Upgrade could not start', friendlyError(err, 'Nothing was changed. Try again in a moment.'));
  } finally {
    if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
  }
}

// ── Actions ──
async function loadProjects() {
  const r = await api('GET', '/api/projects');
  S.projects = r.projects;
  S.pickerSupported = Boolean(r.pickerSupported);
  const browse = $('#browsebtn');
  if (browse) browse.hidden = !S.pickerSupported;
  syncAddBtn();
  if (r.registryError) toast('err', 'Project list could not be re-read', { plain: 'Showing the last known list. The saved project list on disk needs fixing.', detail: r.registryError });
  const switched = !S.projects.some((p) => p.id === S.activeId);
  if (switched) setActiveProject(S.projects[0]?.id || null);
  // The fresh server counts and running job are the raw baseline. Local dismissals are re-applied card-by-card via
  // activeCards (or cached-state deltas on older servers) without ever touching runningJobId/runningMode.
  for (const p of S.projects) S.railRaw[p.id] = railCountsOf(p, p.activeCards);
  for (const p of S.projects) applyRailCounts(p.id);
  renderProjects();
}
// force: the founder pressed Refresh — the server re-checks GitHub PR status in the background (?refresh=1).
async function loadState(opts) {
  if (!S.activeId) { S.state = null; S.job = null; S.jobRefreshPending = false; renderCanvas(); renderInspector(); return; }
  const targetId = S.activeId;
  const seq = ++S.loadSeq;
  const stale = () => targetId !== S.activeId || seq !== S.loadSeq;
  const epoch = cycleEpoch(targetId);
  if (!(opts && opts.follow)) S.ghFollows = 0; // a fresh load (incl. Refresh) restarts the bounded GitHub follow-up
  try {
    const st = await api('GET', projUrl(targetId, 'state') + (opts && opts.force ? '?refresh=1' : ''));
    if (stale()) return;
    applyCycleOwnership(targetId, st, epoch); // never roll the cycle back under a save that overlapped this reload
    S.state = st;
    S.job = st.job;
    S.jobRefreshPending = false;
    // The state reply only ever carries the 7-day report. Any other selected window is re-requested below, so a
    // refresh can never leave 7-day figures under a 30-day / all-time label.
    if (S.kaizenWindow === '7d') {
      S.kaizenFor = st.kaizen && st.kaizen.window === '7d' ? '7d' : null;
      S.kaizenData = S.kaizenFor ? st.kaizen : null;
      S.kaizenError = null;
    }
    reconcileLauncher(launchFor(targetId), st);
    syncRailJob(targetId, st.job, st);
  } catch (err) {
    if (stale()) return;
    S.state = null;
    toast('err', 'Could not load project', friendlyError(err, 'Studio could not read this project right now. Press Refresh to try again.'));
  }
  renderCanvas();
  renderInspector();
  schedulePoll();
  if (S.state && S.kaizenWindow !== '7d' && !(opts && opts.follow)) loadKaizen(S.kaizenWindow);
}
async function refresh(opts) {
  try { await loadProjects(); } catch (err) { toast('err', 'Could not load projects', friendlyError(err, 'Studio could not read the project list.')); }
  await loadState(opts);
}
async function selectProject(id) {
  setActiveProject(id);
  renderProjects();
  renderCanvas();
  renderInspector();
  await loadState();
}
async function removeProject(p) {
  if (!confirm('Remove "' + p.name + '" from Mission Studio?\nNo files are deleted.')) return;
  try {
    await api('DELETE', '/api/projects/' + encodeURIComponent(p.id));
    toast('ok', 'Removed ' + p.name, { plain: 'Files on disk were not touched.' });
    await refresh();
  } catch (err) { toast('err', 'Could not remove project', friendlyError(err, 'The project list was not changed.')); }
}
async function doSync(btn) {
  const targetId = S.activeId;
  btn.disabled = true;
  btn.textContent = 'Syncing…';
  try {
    const r = await api('POST', projUrl(targetId, 'sync'));
    if (targetId !== S.activeId) return;
    // A stopped sync shows the server's allowlisted plain-English reason; raw output stays behind Developer View.
    const reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim() : 'Sync stopped before finishing — open Developer View for details.';
    toast(r.ok ? 'ok' : 'err', r.ok ? 'Synced — you are on the latest main' : 'Sync stopped safely',
      { plain: r.ok ? 'Latest merged work downloaded, merged branches pruned, and closed briefs archived.' : reason, detail: r.output });
  } catch (err) { if (targetId === S.activeId) toast('err', 'Sync failed', friendlyError(err, 'Nothing was changed. Try Sync & Clean Up again in a moment.')); }
  if (targetId === S.activeId) await refresh();
}

// One registration path for typed and picked folders: the server validates every path the same way.
async function addProjectPath(value) {
  const input = $('#addpath');
  try {
    const r = await api('POST', '/api/projects', { path: value });
    input.value = '';
    syncAddBtn();
    toast('ok', 'Added ' + r.project.name);
    await selectProject(r.project.id);
    await loadProjects();
  } catch (err) { toast('err', 'Could not add project', friendlyError(err, 'Check that the path is a real project folder (not a link) and try again.')); }
}
// + Add is enabled only once a path is typed (or picked); its tooltip says what to do first.
function syncAddBtn() {
  const addBtn = $('#addbtn');
  if (!addBtn) return;
  const empty = !$('#addpath').value.trim();
  addBtn.disabled = empty;
  addBtn.title = empty ? (S.pickerSupported ? 'Enter a project folder path first, or click Browse…' : 'Enter a project folder path first') : 'Add this project folder';
}
// An empty path never dead-ends: Enter / submit opens the Finder picker where supported, otherwise says what to do.
function handleEmptyAdd() {
  if (S.pickerSupported) { browseFolder(); return; }
  const input = $('#addpath');
  if (input && typeof input.focus === 'function') input.focus();
  toast('err', 'Enter a project folder path', 'Paste a local project folder path first, then press + Add.');
}
$('#addpath').addEventListener('input', syncAddBtn);
// With + Add disabled, the browser skips implicit (Enter) submission entirely — so empty Enter is handled here.
$('#addpath').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !$('#addpath').value.trim()) { e.preventDefault(); handleEmptyAdd(); }
});
$('#addform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = $('#addpath').value.trim();
  if (!value) { handleEmptyAdd(); return; }
  await addProjectPath(value);
});
// macOS only (S.pickerSupported): opens the native Finder folder picker; Cancel is silent, typing stays the fallback.
async function browseFolder() {
  const btn = $('#browsebtn');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Picking…';
  try {
    const r = await api('POST', '/api/browse-folder', {});
    if (r.cancelled || !r.path) return;
    $('#addpath').value = r.path;
    syncAddBtn(); // a failed registration below leaves the picked path in place with + Add ready to retry
    await addProjectPath(r.path);
  } catch (err) {
    toast('err', 'Could not open the folder picker', friendlyError(err, 'Type the project folder path instead and press + Add.'));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Browse…';
  }
}
$('#browsebtn')?.addEventListener('click', browseFolder);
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
  if (key !== 'dev') return;
  // Switching views re-renders the board (Founder: Present · Future · Past; Developer: Active / History + Launch Engine)
  // and never leaves Founder View stranded on a Developer-only tab.
  if (allowedTab(S.tab) !== S.tab) goTab(allowedTab(S.tab));
  else { renderTabs(); renderCanvas(); }
}
$('#devbtn').addEventListener('click', () => flip('dev', 'p000-dev', 'true', 'false'));
$('#themebtn').addEventListener('click', () => flip('theme', 'p000-theme', 'dark', 'light'));
$('#toggle-rail').addEventListener('click', () => flip('rail', 'p000-rail', 'closed', 'open'));
$('#toggle-insp').addEventListener('click', () => flip('insp', 'p000-insp', 'closed', 'open'));
$('#osupd').addEventListener('click', () => goTab('setup'));
$('#guidebtn')?.addEventListener('click', () => goTab('guide'));
$('#refresh').addEventListener('click', () => refresh({ force: true }));
$('#menu').addEventListener('click', () => $('#rail').classList.toggle('open'));

syncToggles();
syncAddBtn();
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
<link rel="icon" type="image/svg+xml" href="${FAVICON_HREF}">
<title>Project 000 · Mission Studio</title>
<script>${HEAD_JS}</script>
<style>${CSS}</style>
</head>
<body>
<div class="app">
  <header class="top">
    <button id="menu" class="menu icon-btn" aria-label="Toggle projects">☰</button>
    <button id="toggle-rail" class="icon-btn" aria-label="Collapse or expand the left rail" title="Toggle left rail (p000-rail)"></button>
    <div class="brand"><span class="mark" aria-hidden="true">${BRAND_SVG}</span><span class="bname">Mission Studio</span></div>
    <div class="title"><span id="plogo" class="plogo" aria-hidden="true"></span><h1 id="ptitle" class="projpill">Loading…</h1><span id="pver" class="badge" hidden></span><span id="pbranch" class="badge mono dev-only"></span></div>
    <div class="spacer"></div>
    <button id="osupd" class="pill update" hidden title="Project 000 has upgraded — see Setup &amp; Updates"></button>
    <button id="guidebtn" type="button" class="pill" aria-label="Open Mission Studio Guide" title="Mission Studio Guide">?</button>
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
        <button type="button" id="browsebtn" title="Choose a project folder in Finder" hidden>Browse…</button>
        <button type="submit" id="addbtn">+ Add</button>
      </form>
      <h4>PLAN &amp; COMMAND</h4>
      <ul class="tabs">
        <li><button type="button" class="tab" data-tab="board">Mission Board</button></li>
        <li><button type="button" class="tab" data-tab="engine">Live Engine</button></li>
        <li><button type="button" class="tab" data-tab="cycles">Cycles &amp; Weeks</button></li>
        <li><button type="button" class="tab dev-only" data-tab="queue">Queue</button></li>
      </ul>
      <h4>DELIVER &amp; HEALTH</h4>
      <ul class="tabs">
        <li><button type="button" class="tab" data-tab="workbooks">Whitepaper</button></li>
        <li><button type="button" class="tab" data-tab="kaizen">Kaizen</button></li>
        <li><button type="button" class="tab" data-tab="setup">Setup &amp; Updates</button></li>
        <li><button type="button" class="tab dev-only" data-tab="guide">Guide</button></li>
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
