#!/usr/bin/env node
// Deterministic, code-rendered architecture diagrams (HTML/SVG → PNG via local headless Chrome).
// Zero npm dependencies, zero network, zero AI image generators. Usage: node scripts/render-diagrams.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'assets', 'diagrams');
const VIEW_W = 800;
const VIEW_H = 460;
const SCALE = 2;
const FORBIDDEN = ['Made with AI', 'Midjourney', 'DALL-E', 'Imagen', 'Adobe Firefly'];

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Aptos, Helvetica, Arial, sans-serif';
const MONO = '"SF Mono", ui-monospace, "Courier New", monospace';

const THEMES = {
  light: {
    bg: '#FFFFFF', card: '#F8FAFC', cardBorder: '#E5E7EB', heading: '#0B1220', body: '#1F2937', muted: '#6B7280',
    blue: '#3B82F6', blueTint: '#EFF6FF', blueInk: '#1D4ED8',
    green: '#10B981', greenTint: '#ECFDF5', greenInk: '#047857',
    amber: '#D97706', amberTint: '#FFFBEB', amberInk: '#B45309',
    red: '#EF4444', redTint: '#FEF2F2', redInk: '#B91C1C',
    band: '#F3F4F6', bandBorder: '#D1D5DB', surface: '#FFFFFF',
  },
  dark: {
    bg: '#0E1117', card: '#161B22', cardBorder: '#2B3442', heading: '#F3F4F6', body: '#E5E7EB', muted: '#9CA3AF',
    blue: '#60A5FA', blueTint: '#15233A', blueInk: '#93C5FD',
    green: '#34D399', greenTint: '#0D281E', greenInk: '#6EE7B7',
    amber: '#F59E0B', amberTint: '#271C0B', amberInk: '#FCD34D',
    red: '#F87171', redTint: '#2D1418', redInk: '#FCA5A5',
    band: '#1A202A', bandBorder: '#374151', surface: '#0E1117',
  },
};

// ── Tiny layout helpers (absolute positioning on the 800×460 CSS canvas) ───────────────────────
const box = (x, y, w, h, style, inner, cls = 'box') =>
  `<div class="${cls}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;${style}">${inner}</div>`;
const text = (x, y, w, style, inner) => `<div class="abs" style="left:${x}px;top:${y}px;width:${w}px;${style}">${inner}</div>`;
const c = (s) => `<code>${s}</code>`;

function svg(p, paths) {
  const colors = { blue: p.blue, green: p.green, red: p.red, amber: p.amber, muted: p.muted };
  const defs = Object.entries(colors)
    .map(([k, v]) => `<marker id="ah-${k}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${v}"/></marker>`)
    .join('');
  const body = paths
    .map(({ d, color = 'blue', dash = false, end = true }) =>
      `<path d="${d}" fill="none" stroke="${colors[color]}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"${dash ? ' stroke-dasharray="4 3"' : ''}${end ? ` marker-end="url(#ah-${color})"` : ''}/>`)
    .join('');
  return `<svg class="wires" width="${VIEW_W}" height="${VIEW_H}" viewBox="0 0 ${VIEW_W} ${VIEW_H}"><defs>${defs}</defs>${body}</svg>`;
}

function page(p, eyebrow, title, inner) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${VIEW_W}px;height:${VIEW_H}px;overflow:hidden;background:${p.bg};-webkit-font-smoothing:antialiased}
body{position:relative;font-family:${SANS};color:${p.body};font-size:10.5px;line-height:1.38}
.frame{position:absolute;left:12px;top:12px;width:776px;height:436px;background:${p.card};border:1.5px solid ${p.cardBorder};border-radius:12px}
.box,.abs{position:absolute}
.box{border:1.5px solid;border-radius:10px;padding:9px 11px}
.wires{position:absolute;left:0;top:0}
.eyebrow{font-size:9px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.title{font-family:${SERIF};font-weight:700;font-size:19px;line-height:1.2;color:${p.heading}}
.role{font-size:8.5px;font-weight:700;letter-spacing:.11em;text-transform:uppercase}
.name{font-weight:700;font-size:12px;color:${p.heading};margin:1px 0 4px}
.never{margin-top:5px}
.never b{color:${p.redInk}}
.pill{position:absolute;border:1.5px solid;border-radius:999px;font-size:9px;font-weight:700;letter-spacing:.08em;text-align:center;line-height:18px;height:21px}
.lbl{position:absolute;font-size:8.5px;font-weight:600;color:${p.muted};white-space:nowrap}
code{font-family:${MONO};font-size:9.5px;color:${p.heading}}
.row{display:flex;gap:6px;align-items:baseline;padding:3px 0;border-top:1px solid ${p.cardBorder}}
.row:first-of-type{border-top:0}
.row code{flex:0 0 auto;font-weight:600}
.row span{color:${p.muted}}
</style></head><body><div class="frame"></div>
${text(32, 26, 736, `color:${p.blueInk}`, `<div class="eyebrow">${eyebrow}</div>`)}
${text(32, 41, 736, '', `<div class="title">${title}</div>`)}
${inner}
</body></html>`;
}

// ── Diagram 01 · The Zero Layer & 4 seats ──────────────────────────────────────────────────────
function seats(p) {
  const cols = [
    { x: 32, role: 'Architect', name: 'Antigravity (Gemini)', color: p.blueInk,
      body: `Plans architecture, writes zero-placeholder ${c('.handoff/builder.md')}, runs 3-LLM Model Audits.`,
      never: 'silent scope creep or unapproved repo edits.', down: 'lock brief', up: 'plan' },
    { x: 283, role: 'Builder', name: 'Claude Code', color: p.blueInk,
      body: 'Implements approved briefs on feature branches, writes &amp; runs tests, returns clean diffs.',
      never: `push ${c('main')}, touch ${c('.env')}, or invent scope.`, down: 'approved brief', up: 'diff + receipts' },
    { x: 534, role: 'Reviewer · 1-Round', name: 'Codex', color: p.blueInk,
      body: `Single read-only cross-vendor audit → crisp ${c('VERDICT: PASS / FAIL')} with concrete blockers.`,
      never: 'edit files, rewrite briefs, or loop endlessly.', down: 'diff', up: 'verdict' },
  ];
  const W = 234;
  let inner = box(32, 80, 736, 56, `background:${p.greenTint};border-color:${p.green};display:flex;align-items:center;gap:18px;padding:0 16px`,
    `<div style="flex:0 0 auto"><div class="role" style="color:${p.blueInk}">The Zero Layer</div>` +
    `<div style="font-family:${SERIF};font-weight:700;font-size:16px;color:${p.heading};white-space:nowrap">Human Owner · Final GO</div></div>` +
    `<div style="flex:0 0 1.5px;align-self:stretch;margin:10px 0;background:${p.green}"></div>` +
    `<div style="font-size:11px">Locks bounded briefs · Approves merges, deploys &amp; spend<br><b style="color:${p.redInk}">Never does:</b> copy-paste glue or blind merges.</div>`);
  inner += `<div class="lbl" style="left:32px;top:148px">THREE SEPARATE DECISIONS</div>`;
  const pills = [
    { x: 214, w: 118, t: '1. LOCK BRIEF', col: p.blue, tint: p.blueTint, ink: p.blueInk },
    { x: 344, w: 196, t: '2. ACCEPT DIFF &amp; RECEIPTS', col: p.amber, tint: p.amberTint, ink: p.amberInk },
    { x: 552, w: 108, t: '3. MERGE GO', col: p.green, tint: p.greenTint, ink: p.greenInk },
  ];
  for (const q of pills) inner += `<div class="pill" style="left:${q.x}px;top:144px;width:${q.w}px;background:${q.tint};border-color:${q.col};color:${q.ink}">${q.t}</div>`;
  const wires = [];
  for (const col of cols) {
    const cx = col.x + W / 2;
    wires.push({ d: `M${cx - 14},172 L${cx - 14},208`, color: 'blue' }, { d: `M${cx + 14},208 L${cx + 14},172`, color: 'green' });
    inner += `<div class="lbl" style="left:${cx - 22 - 80}px;top:183px;width:80px;text-align:right;color:${p.blueInk}">${col.down} ↓</div>`;
    inner += `<div class="lbl" style="left:${cx + 22}px;top:183px;color:${p.greenInk}">↑ ${col.up}</div>`;
    inner += box(col.x, 212, W, 142, `background:${p.surface};border-color:${p.blue}`,
      `<div class="role" style="color:${col.color}">${col.role}</div><div class="name">${col.name}</div>` +
      `<div>${col.body}</div><div class="never"><b>Never does:</b> ${col.never}</div>`);
  }
  inner += box(32, 366, 736, 62, `background:${p.band};border-color:${p.bandBorder};padding:10px 16px`,
    `<div class="role" style="color:${p.muted}">Foundation</div>` +
    `<div style="font-weight:700;font-size:12px;color:${p.heading};margin:2px 0 3px">Git Repository · Single Source of Truth</div>` +
    `<div>${c('AGENTS.md')} &nbsp;+&nbsp; ${c('srt')} OS Sandbox &nbsp;+&nbsp; ${c('O_NOFOLLOW')} symlink guards &nbsp;+&nbsp; ${c('REVIEWER_TAMPER')} hash check</div>`);
  return page(p, 'Diagram 01 · The Zero Layer', 'Four seats, one human owner: authority flows down, findings flow up', svg(p, wires) + inner);
}

// ── Diagram 02 · One job end-to-end ────────────────────────────────────────────────────────────
function oneJob(p) {
  const step = (x, y, w, h, n, t, body, col, tint, ink) =>
    box(x, y, w, h, `background:${tint};border-color:${col}`,
      `<div style="font-weight:700;font-size:11px;color:${ink};margin-bottom:3px"><span style="font-family:${MONO}">${n}</span> · ${t}</div><div>${body}</div>`);
  const top = [
    ['01', 'PLAN', `Architect writes bounded ${c('.handoff/builder.md')} <b>(Human Locks)</b>`],
    ['02', 'BUILD', 'Claude Code edits feature branch + tests'],
    ['03', `VERIFY (${c('srt')})`, `${c('project000 check')} + ${c('--test-cmd')} inside OS sandbox (no ${c('.env')}, no network)`],
    ['04', 'REVIEW', `1-round Codex read-only audit + ${c('REVIEWER_TAMPER')} hash`],
  ];
  const SW = 146;
  const xs = [32, 196, 360, 524];
  let inner = '';
  top.forEach(([n, t, b], i) => (inner += step(xs[i], 82, SW, 102, n, t, b, p.blue, p.surface, p.blueInk)));
  // Decision diamond (centre 732,133).
  inner += `<div class="abs" style="left:711px;top:112px;width:42px;height:42px;transform:rotate(45deg);border:1.5px solid ${p.amber};background:${p.amberTint};border-radius:5px"></div>`;
  inner += `<div class="abs" style="left:702px;top:126px;width:60px;text-align:center;font-size:9px;font-weight:700;color:${p.amberInk}">PASS?</div>`;
  const wires = [
    { d: 'M178,133 L194,133' }, { d: 'M342,133 L358,133' }, { d: 'M506,133 L522,133' }, { d: 'M670,133 L708,133' },
    { d: 'M732,163 L732,237 L672,237', color: 'red' },
    { d: 'M269,206 L269,186', color: 'amber', dash: true },
    { d: 'M756,133 L764,133 L764,283 L146,283 L146,296', color: 'green' },
    { d: 'M261,349 L283,349', color: 'green' }, { d: 'M514,349 L537,349', color: 'green' },
  ];
  inner += `<div class="lbl" style="left:738px;top:196px;color:${p.redInk};font-weight:700">FAIL</div>`;
  inner += `<div class="lbl" style="left:618px;top:269px;color:${p.greenInk};font-weight:700">PASS → Learning Card</div>`;
  inner += `<div class="lbl" style="left:275px;top:189px;color:${p.amberInk}">repair pass</div>`;
  inner += box(196, 206, 474, 62, `background:${p.redTint};border-color:${p.red};padding:8px 12px`,
    `<div style="font-weight:700;font-size:10px;letter-spacing:.08em;color:${p.redInk};margin-bottom:2px">HARD 2-ROUND CIRCUIT BREAKER</div>` +
    `<div>Auto-retry up to ${c('--max-rounds')} (default ${c('2')}, max ${c('3')}). If still FAIL → halt immediately, log ${c('.handoff/runs.jsonl')}, escalate <b style="color:${p.redInk}">${c('NEEDS_DAVID')}</b>.</div>`);
  inner += box(32, 206, SW, 62, `background:${p.band};border-color:${p.bandBorder};padding:8px 10px;font-size:9.5px;color:${p.muted}`,
    `<b style="color:${p.heading}">Code, not prose.</b> Every gate here is enforced by ${c('project000 run')}.`);
  const bottom = [
    ['05', 'LEARNING CARD', 'Auto-embeds 4 plain-English lines (<i>What changed / How it works / Why it matters / Watch out for</i>) in PR'],
    ['06', 'HUMAN MERGE GO', 'Owner audits 30-Second Learning Card (desktop or mobile) &amp; clicks Merge'],
    ['07', 'SYNC', `${c('project000 sync')} fast-forwards ${c('main')} &amp; safely prunes merged local branch`],
  ];
  const BW = 229;
  [32, 285, 539].forEach((x, i) => (inner += step(x, 298, BW, 102, ...bottom[i], p.green, p.greenTint, p.greenInk)));
  inner += `<div class="lbl" style="left:32px;top:412px">Every run appends a receipt to ${c('.handoff/runs.jsonl')} — rounds, verdict, duration.</div>`;
  return page(p, 'Diagram 02 · One job end-to-end', 'One job end-to-end: hard code breakers stop AI slop before human GO', svg(p, wires) + inner);
}

// ── Diagram 03 · The Two-Layer Brain ───────────────────────────────────────────────────────────
function twoLayer(p) {
  const rows = (list) => list.map(([f, d]) => `<div class="row"><code>${f}</code><span>${d}</span></div>`).join('');
  let inner = box(32, 80, 300, 276, `background:${p.surface};border-color:${p.blue};padding:11px 13px`,
    `<div class="role" style="color:${p.blueInk}">Layer 1 · Always-On</div>` +
    `<div class="name" style="font-size:13px">Hard cap ${c('<= 200')} lines</div>` +
    `<div style="display:inline-block;border:1.5px solid ${p.blue};background:${p.blueTint};color:${p.blueInk};border-radius:6px;padding:1px 7px;margin:1px 0 6px;font-size:9px"><code style="color:${p.blueInk}">project000 check --strict</code></div>` +
    `<div style="font-size:9px;color:${p.muted};margin-bottom:2px">Loaded on Message #1:</div>` +
    rows([
      ['AGENTS.md', 'OS v2.1 rules'], ['PROFILE.md', 'partner tone'], ['STATUS.md', '2-line brief'],
      ['TASKS.md', '1 active card'], ['GEMINI.md', 'thin seat adapter'], ['CLAUDE.md', 'thin seat adapter'],
    ]) +
    `<div style="position:absolute;left:13px;bottom:11px;border:1.5px solid ${p.green};background:${p.greenTint};color:${p.greenInk};border-radius:999px;padding:2px 10px;font-size:9.5px;font-weight:700">~130 lines live · zero bloat</div>`);
  inner += box(360, 80, 220, 276, `background:${p.surface};border-color:${p.bandBorder};padding:11px 13px`,
    `<div class="role" style="color:${p.muted}">Layer 2 · On-Demand</div>` +
    `<div class="name" style="font-size:13px">Load only when needed</div>` +
    `<div style="height:4px"></div>` +
    rows([
      ['WORKBOOK.md', 'Master Book'], ['SECURITY.md', `Secrets &amp; ${c('srt')} law`], ['DECISIONS.md', 'Append-only log'],
    ]) +
    `<div class="row" style="flex-direction:column;gap:0"><code>presets/document-style/</code><span>Word v3.1</span></div>` +
    `<div class="row" style="flex-direction:column;gap:0"><code>.agents/skills/</code><span>${c('model-audit')}, ${c('x-craft')}</span></div>`);
  inner += `<div class="lbl" style="left:334px;top:196px;width:24px;text-align:center">on</div><div class="lbl" style="left:334px;top:226px;width:24px;text-align:center">need</div>`;
  // Right column: native outputs.
  inner += `<div class="abs" style="left:608px;top:80px;width:160px"><div class="role" style="color:${p.greenInk}">Native Outputs</div><div style="font-size:9px;color:${p.muted}">Zero dependencies</div></div>`;
  inner += box(608, 112, 160, 52, `background:${p.band};border-color:${p.bandBorder};padding:6px 9px;font-size:9.5px`,
    `${c('WORKBOOK.md')} +<br>${c('assets/diagrams/*.png')}<br><span style="color:${p.muted}">(+ ${c('_dark.png')})</span>`);
  inner += box(608, 186, 160, 32, `background:${p.blueTint};border-color:${p.blue};padding:0;display:flex;align-items:center;justify-content:center`,
    `<code style="color:${p.blueInk};font-weight:700">project000 workbook --both</code>`);
  inner += box(608, 240, 160, 50, `background:#FFFFFF;border-color:${p.blue};padding:6px 10px;color:#1F2937`,
    `<div style="font-weight:700;font-size:11px;color:#0B1220">Light .docx</div><div style="font-size:9.5px;color:#6B7280">Print, PDF, Investors</div>`);
  inner += box(608, 304, 160, 52, `background:#0E1117;border-color:${p.blue};padding:6px 10px;color:#E5E7EB`,
    `<div style="font-weight:700;font-size:11px;color:#F3F4F6">Dark .docx</div><div style="font-size:9.5px;color:#9CA3AF">Screen reading, <span style="font-family:${MONO}">#0E1117</span></div>`);
  const wires = [
    { d: 'M334,218 L358,218', color: 'muted' },
    { d: 'M580,138 L606,138', color: 'blue' },
    { d: 'M688,164 L688,184', color: 'blue' },
    { d: 'M688,218 L688,238', color: 'green' },
    { d: 'M768,202 L778,202 L778,330 L770,330', color: 'green' },
  ];
  inner += box(32, 370, 736, 58, `background:${p.band};border-color:${p.bandBorder};padding:0 16px;display:flex;align-items:center;gap:14px;font-size:11px`,
    `<div class="role" style="color:${p.muted};flex:0 0 auto">New project</div>` +
    `<div>${c('project000 init --github')} stamps the 12-file v2.1 template + <b style="color:${p.greenInk}">private-by-default</b> GitHub repo in seconds.</div>`);
  return page(p, 'Diagram 03 · The Two-Layer Brain', 'The Two-Layer Brain: lean always-on context, rich on-demand truth', svg(p, wires) + inner);
}

const DIAGRAMS = [
  ['01-zero-layer-seats', seats],
  ['02-one-job-end-to-end', oneJob],
  ['03-two-layer-brain', twoLayer],
];

// ── Chrome + PNG validation ────────────────────────────────────────────────────────────────────
function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((f) => fs.existsSync(f));
}

function assertPng(file) {
  const buf = fs.readFileSync(file);
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(magic) || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`${file}: not a valid PNG`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== VIEW_W * SCALE || height !== VIEW_H * SCALE) throw new Error(`${file}: expected ${VIEW_W * SCALE}×${VIEW_H * SCALE}, got ${width}×${height}`);
  const latin = buf.toString('latin1');
  const hit = FORBIDDEN.find((s) => latin.includes(s));
  if (hit) throw new Error(`${file}: forbidden metadata string "${hit}"`);
  return { width, height, bytes: buf.length };
}

function main() {
  const chrome = findChrome();
  if (!chrome) {
    console.error('ERROR  headless Chrome not found. Set CHROME_BIN or install Google Chrome / Chromium.');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-diagrams-'));
  try {
    for (const [name, render] of DIAGRAMS) {
      for (const theme of ['light', 'dark']) {
        const file = `${name}${theme === 'dark' ? '_dark' : ''}.png`;
        const html = path.join(work, `${name}-${theme}.html`);
        const out = path.join(OUT_DIR, file);
        fs.writeFileSync(html, render(THEMES[theme]));
        fs.rmSync(out, { force: true });
        const r = spawnSync(chrome, [
          '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
          '--disable-background-networking', '--disable-extensions', `--user-data-dir=${path.join(work, 'profile')}`,
          `--force-device-scale-factor=${SCALE}`, `--window-size=${VIEW_W},${VIEW_H}`, `--screenshot=${out}`,
          `file://${html}`,
        ], { encoding: 'utf8', timeout: 60_000 });
        if (r.status !== 0 || !fs.existsSync(out)) {
          throw new Error(`Chrome failed for ${file} (status ${r.status}): ${(r.stderr || r.error?.message || '').trim().slice(-400)}`);
        }
        const { width, height, bytes } = assertPng(out);
        console.log(`RENDER  ${path.relative(ROOT, out)}  ${width}×${height}  ${bytes} bytes`);
      }
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error(`ERROR  ${err.message}`);
  process.exit(1);
}
