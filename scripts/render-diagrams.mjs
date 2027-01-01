#!/usr/bin/env node
// Deterministic, code-rendered architecture diagrams (HTML/SVG → PNG via local headless Chrome).
// Zero npm dependencies, zero network, zero AI image generators.
// Usage: node scripts/render-diagrams.mjs
// Note: assets/banner.png (2560×800 dual-gate banner, PR #62) is maintained separately and is never overwritten by default.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'assets', 'diagrams');
const BANNER_OUT = path.join(ROOT, 'assets', 'banner.png');
const VIEW_W = 1600;
const VIEW_H = 900;
const BANNER_W = 1280;
const BANNER_H = 380;
const SCALE = 2;
const FORBIDDEN = ['Made with AI', 'Midjourney', 'DALL-E', 'Imagen', 'Adobe Firefly'];

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Aptos, Helvetica, Arial, sans-serif';
const MONO = '"SF Mono", ui-monospace, "Courier New", monospace';

const THEMES = {
  light: {
    bg: '#F8FAFC', card: '#FFFFFF', cardBorder: '#E2E8F0', heading: '#0B1220', body: '#1F2937', muted: '#64748B',
    blue: '#2563EB', blueTint: '#EFF6FF', blueInk: '#1D4ED8',
    green: '#059669', greenTint: '#ECFDF5', greenInk: '#047857',
    amber: '#D97706', amberTint: '#FFFBEB', amberInk: '#B45309',
    red: '#DC2626', redTint: '#FEF2F2', redInk: '#B91C1C',
    band: '#F1F5F9', bandBorder: '#CBD5E1', surface: '#FFFFFF',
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

const c = (s) => `<code>${s}</code>`;

// ── GitHub Hero Banner (1280×380 @2x = 2560×760) ───────────────────────────────────────────────
function bannerHtml() {
  const card = (eyebrow, title, sub, accent, extra = '') => `
    <div class="node" style="${extra}">
      <div class="ey">${eyebrow}</div>
      <div class="nt">${title}</div>
      <div class="ns" style="color:${accent}">${sub}</div>
    </div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${BANNER_W}px;height:${BANNER_H}px;overflow:hidden;background:#0A0E14;-webkit-font-smoothing:antialiased}
body{
  position:relative;font-family:${SANS};color:#E5E7EB;
  background-color:#0A0E14;
  background-image:
    radial-gradient(ellipse 520px 320px at 18% 92%, rgba(56,189,248,0.14), transparent 70%),
    radial-gradient(ellipse 500px 300px at 88% 12%, rgba(16,185,129,0.15), transparent 70%),
    linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px);
  background-size:100% 100%, 100% 100%, 40px 40px, 40px 40px;
  padding:36px 56px;display:flex;flex-direction:column;justify-content:space-between;
}
.top{display:flex;justify-content:space-between;align-items:center}
.badge{display:inline-flex;align-items:center;gap:10px;border:1px solid #2A3342;background:rgba(22,27,34,0.75);border-radius:999px;padding:7px 16px;font-family:${MONO};font-size:12px;letter-spacing:.1em;color:#CBD5E1}
.dot{width:8px;height:8px;border-radius:50%;background:#10B981;box-shadow:0 0 10px #10B981}
.meta{font-family:${MONO};font-size:12.5px;color:#94A3B8;letter-spacing:.03em}
.mid{display:flex;align-items:center;justify-content:space-between;gap:28px}
.brand h1{font-size:58px;font-weight:800;letter-spacing:-.03em;line-height:1.05;color:#F8FAFC}
.brand h1 span{background:linear-gradient(90deg,#10B981 0%,#38BDF8 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.brand p{margin-top:10px;font-size:16.5px;color:#CBD5E1;font-weight:400;white-space:nowrap}
.brand p b{color:#F8FAFC;font-weight:700}
.flow{display:flex;align-items:center;gap:10px}
.node{border:1px solid #2D3748;background:rgba(22,27,34,0.88);border-radius:12px;padding:14px 15px;min-width:124px}
.ey{font-family:${MONO};font-size:9.5px;letter-spacing:.09em;color:#94A3B8;text-transform:uppercase;margin-bottom:5px}
.nt{font-size:14.5px;font-weight:700;color:#F8FAFC;white-space:nowrap}
.ns{font-family:${MONO};font-size:11px;margin-top:4px;white-space:nowrap}
.arr{color:#64748B;font-size:16px;font-weight:600}
.foot{display:flex;justify-content:space-between;align-items:center;border-top:1px solid #1E293B;padding-top:18px;font-family:${MONO};font-size:12.5px;color:#94A3B8}
.motto{color:#7DD3FC}
</style></head><body>
  <div class="top">
    <div class="badge"><span class="dot"></span>OPEN-SOURCE · THE ZERO LAYER</div>
    <div class="meta">Node.js ≥ 22 · Zero Dependencies · OS Sandboxed (srt) · Apache 2.0</div>
  </div>
  <div class="mid">
    <div class="brand">
      <h1>Project <span>000</span></h1>
      <p><b>One human in command</b> of a 3-lab AI crew.</p>
    </div>
    <div class="flow">
      ${card('FINAL GO', 'Human Owner', 'Boss · Approver', '#94A3B8')}
      <span class="arr">→</span>
      ${card('ARCHITECT', 'Gemini 4 Neon', 'High effort', '#38BDF8')}
      <span class="arr">→</span>
      ${card('BUILDER', 'Claude Opus 5.6', 'xHigh effort', '#F59E0B')}
      <span class="arr">→</span>
      ${card('BUILD REVIEW', 'GPT-6.3 Astra','Codex · High', '#A78BFA')}
      <span class="arr">→</span>
      ${card('VERIFIED PR', 'Coffee Card ✓', '30-Sec Audit', '#34D399', 'border-color:#059669;background:rgba(6,78,59,0.28)')}
    </div>
  </div>
  <div class="foot">
    <div>Plan Review · Gear 1–3 Switchboard · Watchdog · Kaizen · Opt-In Upgrades · .docx</div>
    <div class="motto">Build systems that build better systems.</div>
  </div>
</body></html>`;
}

// ── Shared 1600×900 Diagram Frame (@2x = 3200×1800) ────────────────────────────────────────────
function page(p, eyebrow, title, inner, footerLeft = '', footerRight = 'Project 000 · v2.5.0') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${VIEW_W}px;height:${VIEW_H}px;overflow:hidden;background:${p.bg};-webkit-font-smoothing:antialiased}
body{font-family:${SANS};color:${p.body};padding:28px;display:flex}
.frame{flex:1;background:${p.card};border:2px solid ${p.cardBorder};border-radius:24px;padding:40px 48px 34px;display:flex;flex-direction:column;justify-content:space-between;position:relative}
.eyebrow{font-family:${MONO};font-size:15px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${p.blueInk}}
.title{font-family:${SERIF};font-weight:700;font-size:38px;line-height:1.18;color:${p.heading};margin-top:8px}
.role{font-family:${MONO};font-size:13px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}
.card{border:2.5px solid;border-radius:18px;padding:22px 26px}
.pill{display:inline-flex;align-items:center;border:2px solid;border-radius:999px;padding:6px 18px;font-family:${MONO};font-size:13px;font-weight:700;letter-spacing:.07em}
code{font-family:${MONO};font-size:15px;font-weight:700;color:${p.heading}}
.never{margin-top:14px;font-size:17px;line-height:1.45}
.never b{color:${p.redInk}}
.foot{display:flex;justify-content:space-between;align-items:center;font-family:${MONO};font-size:14.5px;color:${p.muted};padding-top:6px}
</style></head><body><div class="frame">
  <div>
    <div class="eyebrow">${eyebrow}</div>
    <div class="title">${title}</div>
  </div>
  ${inner}
  ${footerLeft ? `<div class="foot"><div>${footerLeft}</div><div>${footerRight}</div></div>` : ''}
</div></body></html>`;
}

// ── Diagram 01 · The Zero Layer & 4 Seats ──────────────────────────────────────────────────────
function seats(p) {
  const cols = [
    {
      role: 'ARCHITECT · ADAPTIVE BUILDER', name: 'Gemini 4 Neon (High)', sub: 'Antigravity IDE · Read-Only MCP',
      down: 'lock brief ↓', up: '↑ plan + triage',
      body: `Maps 1-hop seams (${c('map')}/${c('mcp')}), writes frontmatter ${c('.handoff/builder.md')}, triages Plan Review (${c('ACCEPT/REJECT/DEFER')}), runs 3-LLM Audits. Small fixes only with GO.`,
      never: 'silent scope creep or unapproved repo edits.',
    },
    {
      role: 'BUILDER', name: 'Claude Opus 5.6 (xHigh)', sub: 'Claude Code CLI · Fable 5.2 on heavy engines',
      down: 'approved brief ↓', up: '↑ diff + receipts',
      body: `Implements approved briefs on feature branches inside SawStop (${c('srt')}) + Radar v2 + watchdog, returning real test receipts and plain-English 30-Second Learning Cards.`,
      never: `push ${c('main')}, skip/weaken tests, or touch ${c('.env')}.`,
    },
    {
      role: 'REVIEWER · SINGLE-PASS BUILD REVIEW', name: 'GPT-6.3 Astra (High)', sub: 'OpenAI Codex CLI · Read-Only',
      down: 'plan or diff ↓', up: '↑ verdict',
      body: `Pre-build plan audit (${c('plan-review')}: 1 pass, uncapped [S0]/[S1] blockers + SHA-256 Rubric) + Single-Pass Build Review (${c('VERDICT: PASS/FAIL')}, tamper &amp; test-skip check).`,
      never: 'edit files, hijack planning, or loop endlessly.',
    },
  ];
  const inner = `
  <div class="card" style="background:${p.greenTint};border-color:${p.green};display:flex;align-items:center;gap:30px;padding:20px 30px">
    <div style="flex:0 0 auto">
      <div class="role" style="color:${p.blueInk}">THE ZERO LAYER</div>
      <div style="font-size:24px;font-weight:800;color:${p.heading};margin-top:4px">Human Owner · Final GO</div>
    </div>
    <div style="width:2.5px;align-self:stretch;background:${p.green};opacity:.6"></div>
    <div style="font-size:19px;line-height:1.5">
      Locks bounded briefs · Approves major plan-review pivots · Gives Final GO on merges, deploys &amp; spend<br>
      <b style="color:${p.redInk}">Never does:</b> copy-paste glue, silent pushes, or blind merges.
    </div>
  </div>

  <div style="display:flex;align-items:center;justify-content:space-between">
    <div class="role" style="color:${p.muted}">THREE SEPARATE GATES</div>
    <div style="display:flex;gap:14px">
      <span class="pill" style="background:${p.blueTint};border-color:${p.blue};color:${p.blueInk}">1. LOCK &amp; RED-TEAM BRIEF</span>
      <span class="pill" style="background:${p.amberTint};border-color:${p.amber};color:${p.amberInk}">2. ACCEPT DIFF &amp; RECEIPTS</span>
      <span class="pill" style="background:${p.greenTint};border-color:${p.green};color:${p.greenInk}">3. MERGE GO</span>
    </div>
  </div>

  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:24px">
    ${cols.map((col) => `
      <div>
        <div style="display:flex;justify-content:center;gap:24px;font-size:14.5px;font-weight:700;margin-bottom:12px">
          <span style="color:${p.blueInk}">${col.down}</span>
          <span style="color:${p.greenInk}">${col.up}</span>
        </div>
        <div class="card" style="background:${p.surface};border-color:${p.blue};height:330px;display:flex;flex-direction:column;justify-content:space-between">
          <div>
            <div class="role" style="color:${p.blueInk}">${col.role}</div>
            <div style="font-size:25px;font-weight:800;color:${p.heading};margin-top:8px">${col.name}</div>
            <div style="font-size:14.5px;font-weight:600;color:${p.blueInk};margin-top:3px;margin-bottom:14px">${col.sub}</div>
            <div style="font-size:17px;line-height:1.48">${col.body}</div>
          </div>
          <div class="never"><b>Never does:</b> ${col.never}</div>
        </div>
      </div>`).join('')}
  </div>

  <div class="card" style="background:${p.band};border-color:${p.bandBorder};display:flex;align-items:center;justify-content:space-between;padding:18px 28px">
    <div>
      <div class="role" style="color:${p.muted}">FOUNDATION</div>
      <div style="font-size:22px;font-weight:800;color:${p.heading};margin-top:4px">Git Repository · Single Source of Truth</div>
    </div>
    <div style="font-family:${MONO};font-size:14.5px;color:${p.body}">
      AGENTS.md (v2.5.0) + SawStop srt + Radar v2 + 000 / GHOSTS + reviewed_hash
    </div>
  </div>`;
  return page(p, 'Diagram 01 · The Zero Layer (v2.5.0)', 'Four seats, one human owner: authority flows down, findings flow up', inner);
}

// ── Diagram 02 · One Job End-to-End ────────────────────────────────────────────────────────────
function oneJob(p) {
  const step = (n, t, body, col, tint, ink, h = 230) => `
    <div class="card" style="background:${tint};border-color:${col};height:${h}px;padding:20px 22px">
      <div class="role" style="color:${ink};margin-bottom:10px">${n} · ${t}</div>
      <div style="font-size:17px;line-height:1.48">${body}</div>
    </div>`;
  const inner = `
  <div style="display:grid;grid-template-columns:1fr 22px 1fr 22px 1fr 22px 1fr 22px 150px;align-items:center">
    ${step('01', 'PLAN + AUDIT', `Gemini 4 Neon maps seams (${c('map')}/${c('mcp')}) &amp; writes ${c('builder.md')}. Green/Yellow/Red 3-Lane ${c('plan-review')} locks SHA-256 Rubric → Human GO.`, p.amber, p.amberTint, p.amberInk)}
    <div style="text-align:center;color:${p.blue};font-size:24px;font-weight:800">→</div>
    ${step('02', 'BUILD', `Claude Opus 5.6 edits feature branch + tests inside SawStop ${c('srt')} + watchdog. Gear 1 ${c('run . --pr')} · Gear 2 ${c('queue')} · Gear 3 mission.`, p.blue, p.surface, p.blueInk)}
    <div style="text-align:center;color:${p.blue};font-size:24px;font-weight:800">→</div>
    ${step('03', 'VERIFY (srt)', `${c('project000 check')} + ${c('--test-cmd')} in OS sandbox + ${c('0.01s')} Test-Skip Radar v2, Count Delta Guard &amp; hidden-file scan.`, p.blue, p.surface, p.blueInk)}
    <div style="text-align:center;color:${p.blue};font-size:24px;font-weight:800">→</div>
    ${step('04', 'BUILD REVIEW', `Codex ${c('GPT-6.3 Astra (High)')} Single-Pass read-only audit against Fail-Closed Rubric, ${c('lock_tests')}, and before/after tamper hash.`, p.blue, p.surface, p.blueInk)}
    <div style="text-align:center;color:${p.blue};font-size:24px;font-weight:800">→</div>
    <div style="display:flex;flex-direction:column;align-items:center;gap:14px">
      <div style="width:106px;height:106px;transform:rotate(45deg);border:3px solid ${p.amber};background:${p.amberTint};border-radius:12px;display:flex;align-items:center;justify-content:center">
        <span style="transform:rotate(-45deg);font-family:${MONO};font-size:17px;font-weight:800;color:${p.amberInk}">PASS?</span>
      </div>
      <div style="font-family:${MONO};font-size:13px;font-weight:700;margin-top:8px">
        <span style="color:${p.greenInk}">YES ↓</span> · <span style="color:${p.redInk}">NO ↙</span>
      </div>
    </div>
  </div>

  <div style="display:grid;grid-template-columns:310px 1fr;gap:24px;align-items:stretch">
    <div class="card" style="background:${p.band};border-color:${p.bandBorder};padding:18px 22px;font-size:16.5px;line-height:1.45">
      <b style="color:${p.heading}">Code, not prose.</b> ${c('project000 run . --pr')} &amp; ${c('queue')} enforce build, sandbox, review &amp; retry breakers; ${c('plan-review')} runs ahead of builds by 3-Lane policy.
    </div>
    <div class="card" style="background:${p.redTint};border-color:${p.red};padding:18px 24px">
      <div class="role" style="color:${p.redInk};margin-bottom:8px">SINGLE-PASS BUILD REVIEW · MAX 2 ATTEMPTS (HARD BREAKER + WATCHDOG)</div>
      <div style="font-size:17px;line-height:1.48">
        Auto-retry up to ${c('--max-rounds')} (default ${c('2')}, hard cap ${c('3')}) with ${c('--step-timeout')} SIGKILL watchdog. Still FAIL → halt cleanly, log ${c('.handoff/runs.jsonl')}, escalate <b style="color:${p.redInk}">${c('NEEDS_HUMAN')}</b> (or hard-stop ${c('REVIEWER_ERROR')} / ${c('WATCHDOG_CLEANUP_FAILED')}).
      </div>
    </div>
  </div>

  <div style="display:grid;grid-template-columns:1fr 24px 1fr 24px 1fr;align-items:center">
    ${step('05', 'RECEIPTS &amp; PR', `Logs per-round ${c('attempts.jsonl')} + SHA-256 ${c('reviewed_hash')} in ${c('runs.jsonl')}, runs Push Guard, and opens a 2-Layer PR Learning Card.`, p.green, p.greenTint, p.greenInk, 185)}
    <div style="text-align:center;color:${p.green};font-size:24px;font-weight:800">→</div>
    ${step('06', 'HUMAN MERGE GO', `Owner audits the 30-Second Learning Card (GitHub or Mission Studio v3.0) and clicks Merge — zero blind commits, zero unreviewed bytes.`, p.green, p.greenTint, p.greenInk, 185)}
    <div style="text-align:center;color:${p.green};font-size:24px;font-weight:800">→</div>
    ${step('07', 'SYNC, KAIZEN &amp; GHOSTS', `${c('sync')} fast-forwards ${c('main')} · ${c('kaizen')} (Wilson 95% CI + CUSUM) scores health · ${c('ghost haunt')} replays past bugs in ${c('srt')} copies.`, p.green, p.greenTint, p.greenInk, 185)}
  </div>`;
  return page(
    p,
    'Diagram 02 · One Job End-to-End (v2.5.0)',
    'One job end-to-end: pre-build plan check + hard breakers stop AI slop',
    inner,
    `Per-round catches log to ${c('.handoff/attempts.jsonl')} · Runs to ${c('runs.jsonl')} · Plan audits to ${c('plan-reviews.jsonl')}.`,
  );
}

// ── Diagram 03 · Two-Layer Brain & 3-Zone Upgrades ─────────────────────────────────────────────
function twoLayer(p) {
  const row = (f, d) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid ${p.cardBorder};font-size:16px"><code>${f}</code><span style="color:${p.muted};text-align:right">${d}</span></div>`;
  const rowStack = (f, d) => `<div style="padding:10px 0;border-top:1px solid ${p.cardBorder}"><div><code>${f}</code></div><div style="font-size:15px;color:${p.muted};margin-top:2px">${d}</div></div>`;
  const inner = `
  <div style="display:grid;grid-template-columns:1.15fr 52px 1fr 42px 0.95fr;align-items:stretch;gap:0">
    <div class="card" style="background:${p.surface};border-color:${p.blue};display:flex;flex-direction:column;justify-content:space-between">
      <div>
        <div class="role" style="color:${p.blueInk}">LAYER 1 · ALWAYS-ON (&lt;= 200 LINES)</div>
        <div style="font-size:26px;font-weight:800;color:${p.heading};margin:6px 0 10px">Hard cap &lt;= 200 lines</div>
        <span class="pill" style="background:${p.blueTint};border-color:${p.blue};color:${p.blueInk};margin-bottom:14px">project000 check --strict</span>
        <div style="font-size:14.5px;color:${p.muted};margin-bottom:8px">Loaded on Message #1 (Context-Rot Detector checks inline repo paths):</div>
        ${row('AGENTS.md', 'Zone 1 · OS v2.5.0 laws &amp; Build Review')}
        ${row('PROFILE.md', 'Zone 1 · partner tone &amp; guardrails')}
        ${row('GEMINI.md', 'Zone 1 · Architect adapter &amp; Gears 1–3')}
        ${row('CLAUDE.md', 'Zone 1 · Builder adapter &amp; custom blocks')}
        ${row('STATUS.md', 'Zone 2 · Coffee Brief (never overwritten)')}
        ${row('TASKS.md', 'Zone 2 · active card (never overwritten)')}
      </div>
      <div style="margin-top:14px">
        <span class="pill" style="background:${p.greenTint};border-color:${p.green};color:${p.greenInk}">&lt;=200 lines · checked repo paths</span>
      </div>
    </div>

    <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;color:${p.muted};font-family:${MONO};font-size:14px;gap:6px">
      <div>on</div><div style="font-size:22px">→</div><div>need</div>
    </div>

    <div class="card" style="background:${p.surface};border-color:${p.cardBorder}">
      <div class="role" style="color:${p.muted}">LAYER 2 · ON-DEMAND · ZONE 2 BRAIN</div>
      <div style="font-size:26px;font-weight:800;color:${p.heading};margin:6px 0 14px">Untouched by OS upgrades</div>
      ${rowStack('WORKBOOK.md', 'Project Encyclopedia &amp; Light/Dark diagrams')}
      ${rowStack('README.md', 'Product-First GitHub hub + 18-command CLI')}
      ${rowStack('SECURITY.md', 'Secrets, spend gates &amp; srt sandbox law')}
      ${rowStack('DECISIONS.md', 'Append-only architecture &amp; benchmark log')}
      ${rowStack('.agents/skills/', 'model-audit, x-craft (editorial covers)')}
      ${rowStack('Zone 3 · App Code', 'Your actual code &amp; tests (100% isolated)')}
    </div>

    <div style="display:flex;align-items:center;justify-content:center;color:${p.blue};font-size:24px;font-weight:800">→</div>

    <div style="display:flex;flex-direction:column;justify-content:space-between;gap:14px">
      <div>
        <div class="role" style="color:${p.greenInk}">NATIVE OUTPUTS &amp; REFLECTION</div>
        <div style="font-size:14.5px;color:${p.muted};margin-top:3px">Zero dependencies · Node.js ≥ 22</div>
      </div>
      <div class="card" style="background:${p.band};border-color:${p.bandBorder};padding:16px 20px;font-size:15.5px;line-height:1.5">
        ${c('WORKBOOK.md')} +<br>${c('assets/diagrams/*.png')}<br><span style="color:${p.muted}">(+ ${c('_dark.png')})</span>
      </div>
      <div style="text-align:center;color:${p.blue};font-size:20px;font-weight:800">↓</div>
      <div class="card" style="background:${p.blueTint};border-color:${p.blue};padding:14px 18px;text-align:center">
        <code style="color:${p.blueInk};font-size:16px">project000 workbook --both</code>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="card" style="background:#FFFFFF;border-color:${p.blue};padding:14px 16px;color:#1F2937">
          <div style="font-weight:800;font-size:17px;color:#0B1220">Light .docx</div>
          <div style="font-size:13.5px;color:#64748B;margin-top:3px">Print, PDF, Investors</div>
        </div>
        <div class="card" style="background:#0E1117;border-color:${p.blue};padding:14px 16px;color:#E5E7EB">
          <div style="font-weight:800;font-size:17px;color:#F8FAFC">Dark .docx</div>
          <div style="font-size:13.5px;color:#9CA3AF;margin-top:3px">Screen, #0E1117</div>
        </div>
      </div>
      <div class="card" style="background:${p.greenTint};border-color:${p.green};padding:15px 18px">
        <code style="color:${p.greenInk};font-size:15.5px">project000 studio · kaizen · ghost</code>
        <div style="font-size:14.5px;color:${p.body};margin-top:4px;line-height:1.4">Mission Studio v3.0 cockpit · Wilson/CUSUM Kaizen · 000 / GHOSTS replay</div>
      </div>
    </div>
  </div>

  <div class="card" style="background:${p.band};border-color:${p.bandBorder};padding:16px 26px;font-size:16.5px;line-height:1.45">
    <span class="role" style="color:${p.muted};margin-right:14px">INIT &amp; OPT-IN UPGRADES</span>
    ${c('project000 init --github')} stamps a private-by-default repo · ${c('project000 upgrade --commit')} / ${c('--all')} refreshes the 5 Zone 1 OS rule files while keeping ${c('&lt;!-- PROJECT-SPECIFIC --&gt;')} blocks &amp; Zone 2/3 intact.
  </div>`;
  return page(p, 'Diagram 03 · Two-Layer Brain & 3-Zone Upgrades (v2.5.0)', 'Lean always-on context, rich on-demand truth, safe opt-in upgrades', inner);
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

function assertPng(file, expW, expH) {
  const buf = fs.readFileSync(file);
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(magic) || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`${file}: not a valid PNG`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== expW || height !== expH) throw new Error(`${file}: expected ${expW}×${expH}, got ${width}×${height}`);
  const latin = buf.toString('latin1');
  const hit = FORBIDDEN.find((s) => latin.includes(s));
  if (hit) throw new Error(`${file}: forbidden metadata string "${hit}"`);
  return { width, height, bytes: buf.length };
}

function renderOne(chrome, work, htmlContent, out, w, h) {
  const html = path.join(work, `${path.basename(out, '.png')}.html`);
  fs.writeFileSync(html, htmlContent);
  // Render into the private work dir and validate there first: the published PNG is never deleted up front and is only
  // replaced (atomically) by a screenshot that already passed assertPng.
  const tmpPng = path.join(work, path.basename(out));
  fs.rmSync(tmpPng, { force: true });
  const r = spawnSync(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', `--user-data-dir=${path.join(work, 'profile')}`,
    `--force-device-scale-factor=${SCALE}`, `--window-size=${w},${h}`, `--screenshot=${tmpPng}`,
    `file://${html}`,
  ], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0 || !fs.existsSync(tmpPng)) {
    throw new Error(`Chrome failed for ${out} (status ${r.status}): ${(r.stderr || r.error?.message || '').trim().slice(-400)}`);
  }
  const { width, height, bytes } = assertPng(tmpPng, w * SCALE, h * SCALE);
  // Sibling temp file + rename: `work` lives under os.tmpdir() (possibly another device), so copy next to `out` first.
  const sibling = path.join(path.dirname(out), `.${path.basename(out)}.${process.pid}.tmp`);
  try {
    fs.copyFileSync(tmpPng, sibling);
    fs.renameSync(sibling, out);
  } catch (err) {
    fs.rmSync(sibling, { force: true });
    throw err;
  }
  console.log(`RENDER  ${path.relative(ROOT, out)}  ${width}×${height}  ${bytes} bytes`);
}

function main() {
  const chrome = findChrome();
  if (!chrome) {
    console.error('ERROR  headless Chrome not found. Set CHROME_BIN or install Google Chrome / Chromium.');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const includeLegacyBanner = process.argv.includes('--include-legacy-banner');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-diagrams-'));
  try {
    if (includeLegacyBanner) {
      renderOne(chrome, work, bannerHtml(), BANNER_OUT, BANNER_W, BANNER_H);
    }
    for (const [name, render] of DIAGRAMS) {
      for (const theme of ['light', 'dark']) {
        const file = `${name}${theme === 'dark' ? '_dark' : ''}.png`;
        renderOne(chrome, work, render(THEMES[theme]), path.join(OUT_DIR, file), VIEW_W, VIEW_H);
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
