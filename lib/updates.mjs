// `project000 whats-new` + OS update detection. Zero dependencies (Node.js >= 22 built-ins only).
// Read-only: compares the repo's stamped OS revision (AGENTS.md) with the installed CLI. Never modifies any file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const PKG_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
export const CLI_VERSION = String(JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')).version).trim();
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

// Newest first. scope: 'engine' (live automatically via the CLI) | 'templates' (optional repo file updates) | 'both'.
export const RELEASES = [
  {
    version: '2.5.0',
    date: '2026-12-21',
    title: 'CS Context Engine, Local MCP Bridge, Quant-Grade Kaizen & Mission Studio Whitepaper Polish',
    scope: 'both',
    highlights: [
      'New zero-dependency project000 map CS Context Engine gives every crew a fast code overview, seam list, and search, and plan-review now auto-wires the 1-hop neighbor seams of the files a brief touches (Brick A).',
      'New offline, read-only stdio project000 mcp bridge exposes map, doctor, and status tools to MCP-aware editors, shipped with a portable antigravity-plugin/ bundle whose version always matches the CLI (Brick B).',
      'Quant-Grade Kaizen reports Wilson 95% confidence intervals on pass rates and a Page\'s CUSUM drift detector, so a model\'s slide is flagged from evidence instead of a lucky or unlucky week (Brick D).',
      'Mission Studio data-grain truth fixes, Wilson CI parity with Kaizen, and consistent Project Whitepaper naming across the CLI help, Studio, and Zone 1 templates (Brick C).',
    ],
  },
  {
    version: '2.4.3',
    date: '2026-12-20',
    title: 'Test-Skip Radar, Gear 3 Shared Rubrics, Master-Teacher Whitepaper Engine & Studio v2.7',
    scope: 'both',
    highlights: [
      'Deterministic 0.01s Test-Skip / Reward-Hacking Radar in inspectDiffSecuritySignals flags newly skipped or disabled tests across JS/TS, Python, Go, Rust, and Java, surfacing on Codex review and final-round NEEDS_HUMAN receipts, plus a new npm run test:sandbox script (PR #76).',
      'Gear 3 --mission-branch runs auto-wire Brief SHA-256 Acceptance Rubrics, plan-review gains a --branch override and a macOS caffeinate sleep guard, Zone 1 templates add the Red-lane Milestone Audit Peak-RAM / Scale Gate rule, and ONBOARDING.md ships a verified GitHub push guide (PR #74–#75).',
      'Master-Teacher .docx Whitepaper engine in lib/workbook.mjs (chapter pageBreakBefore, Word Navigation outlineLvl, compact table glue, clickable TOC and external URLs, 16.5 cm container-aware PNGs, How to read it. helper glue) with Master-Teacher presets and template (PR #77), plus Mission Studio v2.7 Calm Cockpit with Live Engine (PR #73).',
    ],
  },
  {
    version: '2.4.2',
    date: '2026-12-17',
    title: 'Overnight Reliability Guards, Inspector-Not-Planner Calibration & Mission Studio v2.6',
    scope: 'both',
    highlights: [
      'Overnight reliability: run and queue keep a macOS Mac awake with a built-in caffeinate sleep guard, every CLI gh call runs non-interactively (GH_PROMPT_DISABLED=1), and plan-review --max-revise is a fail-closed REVISE loop breaker.',
      'Inspector-not-Planner calibration in plan-review and Build Review: every [S0]/[S1] defect category stays, but the Reviewer no longer invents scope, adds optional nice-to-have rubric reminders, or FAILs builds over wording/style; Zone 1 templates add a zero-friction 2-line FYI Triage Receipt and a max-1 re-check rule (--max-revise 2).',
      'Mission Studio v2.6 Real Founder Upgrade: standalone branding, actionable Needs Your Eye and Work Parked cards, honest allowlisted sync notices, Kaizen Health Read and Architect prompts, and North Star Cycles.',
    ],
  },
  {
    version: '2.4.1',
    date: '2026-12-13',
    title: 'Opus Default Builder, Anti-Tautological Test Gates, Code-First Kaizen & Extension Rules',
    scope: 'both',
    highlights: [
      'Default Builder is now opus (DEFAULT_MODEL_BUILD) across run and queue, mirroring the default Reviewer: pass auto (flag, brief model_build, or env) to fall back to your Claude CLI config default, and queue now forwards auto so it never silently becomes opus.',
      'No Tautological Tests [S1] gates in plan-review and Build Review (tests that mirror implementation logic or assert stubbed mocks are blockers), plus Code-First promotion in project000 kaizen (architecture/test/lint guard first, prose rule last) and a buffered gardening hint for .handoff/garden.md.',
      'Zone 1 templates add Research Subagent Delegation (4+ large files go to a read-only research subagent), Personal Repo Extensions that upgrade never overwrites, and tighter Tier 2 guidance: stay on Opus 5.5 for ~90% of builds, fable only for heavy state, money, or ML/math work.',
    ],
  },
  {
    version: '2.4.0',
    date: '2026-12-12',
    title: 'SawStop Builder Sandbox, Seam Prevention & S0–S3 Stopping Law',
    scope: 'both',
    highlights: [
      'SawStop Builder: the headless Builder can now run tests inside an OS sandbox (zero network unless the brief opts in with allow_domains:, .env and credential files blocked in both file tools and the sandbox), and secret-shaped env vars are scrubbed from the Builder and the local check/test fence (opt in with pass_env:).',
      'Seam prevention: plan-review now flags every genuine [S0]/[S1] blocker (zero S2/S3 nitpicks), plan and build reviews run a 1-hop Neighbor Seam & Invariant Check, and the Acceptance Rubric only loads for an APPROVE verdict on the same branch and the same brief SHA-256.',
      'S0–S3 Stopping Law plus CLI hardening: --allow-dirty can no longer be combined with --pr, tests are skipped when project000 check fails, tracked .handoff logs and digests are refused, and upgrade refuses to downgrade a newer repo, fails closed on Git errors, and writes files atomically with AGENTS.md last.',
    ],
  },
  {
    version: '2.3.3',
    date: '2026-12-12',
    title: 'GPT-6.3 Astra Default Reviewer, CLI & Studio Hardening, Tier 2/3 Nudges & Renewal Rule',
    scope: 'both',
    highlights: [
      'Default Plan & Build Reviewer is now gpt-6.3-astra (pass auto to fall back to your Codex config default), plus calm Tier 2 nudges to try --model-build fable on heavy briefs (4+ core code files) and Tier 3 Milestone Audit tracking in sync and kaizen every 15 commits.',
      'Closed every verified CLI and Mission Studio catch from the blind GPT-6.3 Astra audit: sanitized child env across watchdogs, sandboxes and Studio, a process-group watchdog for plan-review, SHA-256 checks that queued briefs never change, workbook inode/realpath and escaped-pipe fixes, and Studio fixes for the 64 KB cycles reload wipe, tracked files, deleting running jobs and the OS revision.',
      'New Evidence-Bearing Renewal Rule (credit: Tony Bui) in project000 kaizen: custom <!-- PROJECT-SPECIFIC --> blocks must cite a concrete PR, incident or issue, or a dated trigger/revisit (YYYY-MM-DD).',
    ],
  },
  {
    version: '2.3.2',
    date: '2026-12-08',
    title: 'Smooth Auto-Upgrade Nudge, Repo Registry & Stranger-Proof Onboarding',
    scope: 'both',
    highlights: [
      'New project000 register (--scan, --list, --remove, --dry-run, --json) keeps one shared list of your repos, and project000 sync now prints a non-blocking INFO nudge whenever an OS upgrade is ready on clean main.',
      'Unified 2-Bullet Flight Card and the run-the-local-CLI-after-GO rule in Architect templates (GEMINI.md), plus a Builder LEARNING_WATCH prompt fix so passing PRs never claim "untested".',
      'Stranger-proof ONBOARDING.md rewrite (Antigravity setup first, ~/code/ home, Git vs. GitHub, Path A/B safety), 1-line .gitignore FIX hints in check/init, and a macOS /tmp registry guard fix.',
    ],
  },
  {
    version: '2.3.1',
    date: '2026-12-07',
    title: 'Pre-Build Plan Review, Opt-In OS Upgrades & Forensic Tamper Hashes',
    scope: 'both',
    highlights: [
      'New project000 plan-review: a read-only pre-build red-team check with a 15-Second Plan Check Card and Max-3-Blockers anti-hypnosis guardrails, plus fixed-command project000 run . --pr that reads its settings from .handoff/builder.md frontmatter.',
      'New opt-in project000 upgrade: syncs Zone 1 OS rules (--dry-run, --all), automatically preserves <!-- PROJECT-SPECIFIC --> blocks, never touches Zone 2/3, and project000 whats-new now shows only the latest highlights by default.',
      'REVIEWER_TAMPER runs now log forensic tamper_before_hash and tamper_after_hash (reviewed_hash stays null), plus the Zero-Amnesia Capture Law and Adaptive Builder rule in starter templates.',
    ],
  },
  {
    version: '2.3.0',
    date: '2026-12-06',
    title: 'Mission Studio v2.3, Single-Pass Review Vocabulary & Release Sync Law',
    scope: 'both',
    highlights: [
      'Mission Studio v2.3: Google AI Studio Dark/Day UI, collapsible panels, Gear 1/2/3 Launcher with live 5-step progress rail, Cycles & Weeks with Pull/Roll + Weekly Review, and live OS update alerts.',
      'Unified plain-English vocabulary everywhere: Single-Pass Review · Max 2 Attempts, plus Zero-GitHub local-only mode documented.',
      'Added Release Sync Law (keep code, docs, white paper, and public visuals synced on every release) and 1-Click Copy Trigger rule.',
    ],
  },
  {
    version: '2.2.3',
    date: '2026-12-06',
    title: 'Product-First README & Executive White-Paper Workbook Templates',
    scope: 'templates',
    highlights: [
      'Starter README now focuses 85% on the product itself with Project 000 folded neatly at the bottom.',
      'Starter WORKBOOK.md upgraded to an 8-chapter executive white-paper blueprint ready for Word (.docx) export.',
    ],
  },
  {
    version: '2.2.2',
    date: '2026-12-06',
    title: 'Switchboard Workflow Polish',
    scope: 'both',
    highlights: [
      'Verified check and test receipts are handed to the Codex reviewer.',
      'Reviews audit skipped, disabled, or excluded tests.',
      'Run logs record the full SHA-256 reviewed_hash and 40-character commit_sha.',
      'Plain-English Coffee Cards and Gear 1/2/3 labels.',
      'Live step-checklist guidance in the starter rules.',
    ],
  },
  {
    version: '2.2.1',
    date: '2026-12-06',
    title: 'Smarter Failures, Test-Tampering Review & Sandbox Guard',
    scope: 'engine',
    highlights: [
      'Smarter test-failure summaries.',
      'Reviewer checks for test tampering.',
      'Strict validation that the srt sandbox binary is a real executable.',
    ],
  },
  {
    version: '2.2.0',
    date: '2026-12-06',
    title: 'Smart Architect: Doctor, Queue Gears & Onboarding',
    scope: 'both',
    highlights: [
      'project000 doctor machine & setup readiness check.',
      'Gear 2 Independent Queue and Gear 3 Linked Mission.',
      'project000 logs --failures for quick diagnosis.',
      'ONBOARDING.md zero-to-one guide.',
    ],
  },
];

function parseSemver(v) {
  const m = typeof v === 'string' ? v.trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?$/) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

// Returns the repo's OS revision (falls back to OS Version), or null if missing/symlinked/unreadable.
export function readRepoOsVersion(targetDir) {
  let fd = null;
  try {
    if (!fs.lstatSync(targetDir).isDirectory()) return null; // lstat: a symlinked dir is not a directory
    const realDir = fs.realpathSync(targetDir);
    const file = path.join(targetDir, 'AGENTS.md');
    if (!fs.lstatSync(file).isFile()) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    if (!fs.fstatSync(fd).isFile()) return null;
    if (path.dirname(fs.realpathSync(file)) !== realDir) return null;
    const text = fs.readFileSync(fd, 'utf8');
    const m =
      text.match(/^\*\*OS Revision:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m) ??
      text.match(/^\*\*OS Version:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m);
    return m ? m[1] : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

export function checkOsUpdate(targetDir, { cliVersion = CLI_VERSION } = {}) {
  const repoVersion = readRepoOsVersion(targetDir);
  if (repoVersion === null) {
    return { cliVersion, repoVersion: null, updateAvailable: false, ahead: false, pendingReleases: [], hasTemplateUpdates: false, summary: null };
  }
  const cmp = compareSemver(repoVersion, cliVersion);
  const updateAvailable = cmp !== null && cmp < 0;
  const ahead = cmp !== null && cmp > 0; // repo stamped by a NEWER CLI: `upgrade` refuses to downgrade it by default
  const pendingReleases = updateAvailable
    ? RELEASES.filter((r) => compareSemver(r.version, repoVersion) > 0 && compareSemver(r.version, cliVersion) <= 0)
    : [];
  const hasTemplateUpdates = pendingReleases.some((r) => r.scope === 'templates' || r.scope === 'both');
  const summary = updateAvailable
    ? `repo is v${repoVersion}, CLI is v${cliVersion} (${pendingReleases.length} release(s) newer — run: project000 whats-new .)`
    : null;
  return { cliVersion, repoVersion, updateAvailable, ahead, pendingReleases, hasTemplateUpdates, summary };
}

// Default: newest release only (max 3 highlights) + a 1-line note; showAll prints every release in full.
function printReleases(releases, showAll) {
  const shown = showAll ? releases : releases.slice(0, 1);
  for (const r of shown) {
    console.log(`\nv${r.version}  (${r.date}, ${r.scope})  ${r.title}`);
    for (const h of showAll ? r.highlights : r.highlights.slice(0, 3)) console.log(`  - ${h}`);
  }
  const older = releases.length - shown.length;
  if (older > 0) console.log(`\n(+ ${older} older release(s) — pass --all to view full history)`);
}

export function runWhatsNew(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, all: { type: 'boolean' } } });
  } catch (err) {
    console.error(`ERROR  ${err.message}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) {
    console.error('ERROR  whats-new takes at most one [target-dir]. See --help.');
    return 1;
  }

  if (positionals.length === 0) {
    if (values.json) {
      console.log(JSON.stringify({ cliVersion: CLI_VERSION, releases: RELEASES }, null, 2));
      return 0;
    }
    console.log(`Project 000 — what's new (CLI v${CLI_VERSION})`);
    printReleases(RELEASES, Boolean(values.all));
    return 0;
  }

  const target = path.resolve(positionals[0]);
  let st = null;
  try {
    st = fs.lstatSync(target);
  } catch {
    // handled below
  }
  if (st?.isSymbolicLink()) {
    console.error(`ERROR  target is a symlink (refusing to follow): ${target}`);
    return 1;
  }
  if (!st?.isDirectory()) {
    console.error(`ERROR  target is not a directory: ${target}`);
    return 1;
  }

  const u = checkOsUpdate(target);
  const releases = values.all ? RELEASES : u.pendingReleases;
  if (values.json) {
    const { cliVersion, repoVersion, updateAvailable, ahead, hasTemplateUpdates } = u;
    console.log(JSON.stringify({ cliVersion, repoVersion, updateAvailable, ahead, hasTemplateUpdates, releases }, null, 2));
    return 0;
  }

  console.log(`Project 000 — what's new  →  ${target}\n`);
  console.log(`CLI version:  v${u.cliVersion}`);
  console.log(`Repo version: ${u.repoVersion ? `v${u.repoVersion}` : 'unknown (no readable OS Version/Revision in AGENTS.md)'}`);
  if (u.updateAvailable) {
    console.log(`Status:       BEHIND — ${u.pendingReleases.length} release(s) newer than this repo`);
    const engine = u.pendingReleases.filter((r) => r.scope === 'engine' || r.scope === 'both');
    const templates = u.pendingReleases.filter((r) => r.scope === 'templates' || r.scope === 'both');
    // Concise by default: newest pending version per group only; --all lists every pending version.
    const versions = (list) => {
      if (!list.length) return 'none';
      if (values.all) return list.map((r) => `v${r.version}`).join(', ');
      return `v${list[0].version}${list.length > 1 ? ` (+ ${list.length - 1} older)` : ''}`;
    };
    console.log(`\nAlready live automatically through the CLI engine: ${versions(engine)}`);
    console.log(`Optional template/rule updates you can adopt:      ${versions(templates)}`);
    console.log('(Nothing is changed automatically — preview with: project000 upgrade . --dry-run, or apply with: project000 upgrade .)');
  } else if (u.ahead) {
    console.log(`Status:       AHEAD — repo v${u.repoVersion} is newer than CLI v${u.cliVersion} (downgrade refused by default)`);
  } else if (u.repoVersion) {
    console.log('Status:       UP TO DATE');
  }
  if (releases.length) printReleases(releases, Boolean(values.all));
  else console.log('\nNo pending releases. Run with --all to see the full history.');
  return 0;
}
