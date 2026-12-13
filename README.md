<p align="center">
  <img src="assets/banner.png" alt="Project 000 — The Zero Layer" width="100%" />
</p>

<h1 align="center">Project 000 — The Zero Layer</h1>

<p align="center">
  <strong>One human in command of AI crews.</strong><br/>
  Zero-dependency, Git-first Multi-AI Operating System with hard circuit breakers, OS sandboxing, 30-Second PR Learning Cards, and a native Word v3.1 Investor-Grade Project Encyclopedia.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ARCHITECT-GEMINI%204%20NEON%20(HIGH)-38BDF8?style=flat-square&labelColor=0F172A" alt="Architect: Gemini 4 Neon (High)" />
  <img src="https://img.shields.io/badge/BUILDER-CLAUDE%20OPUS%205.5%20(XHIGH)-F59E0B?style=flat-square&labelColor=0F172A" alt="Builder: Claude Opus 5.5 (xHigh)" />
  <img src="https://img.shields.io/badge/REVIEWER-CODEX%20GPT--6.3%20ASTRA%20(HIGH)-A78BFA?style=flat-square&labelColor=0F172A" alt="Reviewer: Codex GPT-6.3 Astra (High)" />
  <img src="https://img.shields.io/badge/GATE-HUMAN%20FINAL%20GO-10B981?style=flat-square&labelColor=0F172A" alt="Gate: Human Final GO" />
</p>

<p align="center">
  <a href="https://github.com/DavidMasino/project-000/actions/workflows/ci.yml"><img src="https://github.com/DavidMasino/project-000/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/VERSION-v2.4.1-FACC15?style=flat-square&labelColor=0F172A" alt="Version v2.4.1" />
  <img src="https://img.shields.io/badge/RUNTIME-NODE%20%3E%3D%2022-339933?style=flat-square&labelColor=0F172A" alt="Node >= 22" />
  <img src="https://img.shields.io/badge/DEPS-ZERO-10B981?style=flat-square&labelColor=0F172A" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/LICENSE-MIT-64748B?style=flat-square&labelColor=0F172A" alt="MIT License" />
</p>

<p align="center">
  <strong>Read the full 13-Chapter Project Encyclopedia:</strong> <a href="WORKBOOK.md">Project 000 — The Zero Layer (v2.4.1)</a> · <em>Export Light &amp; Dark Word (<code>.docx</code>) editions locally with <code>project000 workbook . --both</code></em>
</p>

---

## Why Project 000?

Prose rules in `AGENTS.md` break down the moment an AI coding loop gets trapped in multi-round review pressure. Project 000 puts the guardrails in **code**, not wishes:

1. **No context bloat or dead links:** Always-on Layer 1 files are hard-capped at **200 lines** and checked for dead file paths (`project000 check --strict`, Context-Rot Detector `arXiv:2606.09090`). Deep docs (`WORKBOOK.md`, `DECISIONS.md`, `SECURITY.md`, skills) load only on demand.
2. **No 19-round AI slop spirals:** `project000 run` enforces **Single-Pass Build Review · Max 2 Attempts** by default (`--max-rounds`, default `2`, hard cap `3`) in code — a 5-step loop (**Plan → Plan Review + Rubric → SawStop Build → Sandboxed Local Fence with 10m Idle / 60m Step Watchdogs → Build Review**) that stops cleanly for human decision (`NEEDS_HUMAN`) instead of looping forever.
3. **No blind "zombie merges":** Every passing PR auto-embeds a plain-English **30-Second Learning Card** (*What changed / How it works / Why it matters / Watch out for*) so you can audit and merge safely — even from your phone.
4. **Cross-lab specialist seats & zero chat amnesia:** Our empirically tested production lineup uses **3 separate labs** (eliminating same-family self-preference bias, `arXiv:2604.06996` / `arXiv:2506.02592`): **Antigravity · Gemini 4 Neon (High) Architect · Claude Code · Claude Opus 5.5 (xHigh) Builder · Codex · GPT-6.3 Astra (High) Reviewer** (`gpt-6.2-astra` caught **5/5** real bugs vs. **0/5** on our head-to-head A/B benchmark and **86%** non-overlapping catches alongside Fable 5.2 — `P000-v2-009`; then `gpt-6.3-astra` surfaced **37 findings** vs. 14 (6.2 Astra) and 10 (Fable 5.2) in a blind 3-model benchmark on the same commit, so it is now the default with an explicit `auto` opt-out — `P000-v2-010`). Every run logs resolved models, rounds, verdicts, and blockers to `.handoff/runs.jsonl`, readable via `project000 logs --failures` and `project000 kaizen`.
5. **Investor-Grade Project Encyclopedia from Git:** Keep [WORKBOOK.md](WORKBOOK.md) as the single source of truth in Git and compile an investor-grade **Light & Dark `.docx` Project Encyclopedia** (cover, contents, diagrams, plain-English tech stack & glossary) anytime with zero dependencies (`project000 workbook . --both`).
6. **Mission Studio, Real-Eyes UI gate & proactive OS nudges:** `project000 studio` opens the shipped local visual cockpit on `127.0.0.1` (`T06.7` UX polish complete: Kaizen tab, persistent Upgrade Due banner, Encyclopedia downloads), `project000 ui-check` verifies it in headless Chrome on loopback only, `project000 whats-new` shows OS releases your repo is behind on, `project000 doctor` warns early on expiring Claude auth, and `project000 sync` prints calm `INFO` nudges when docs drift >15 commits or a Milestone Dual-Vendor Audit is due.
7. **Zero-GitHub / Local-Only Mode:** Omit `--pr` / `--github` and pass `--no-sync` to `run` / `queue` to skip automatic GitHub synchronization and PR publication (AI-provider CLI calls to Claude/Codex and permitted subprocess network access remain outside that switch; without `--pr`, an independent local `queue` stops after its first local PASS, while Linked Missions continue across items).
8. **Pre-build plan check + fail-closed rubric:** `project000 plan-review` runs a 1-pass read-only Codex check on the brief, saves a **15-Second Plan Check Card** listing every genuine `[S0]`/`[S1]` blocker (uncapped, zero `S2`/`S3` nitpicks), and writes a Brief SHA-256-bound **Fail-Closed Acceptance Rubric** (`arXiv:2607.17937`) that `run` loads automatically whenever an eligible matching `APPROVE` card exists (missing, stale, or mismatched cards allow execution without a rubric).
9. **Opt-in OS upgrades + Weekly Kaizen:** `project000 upgrade` syncs Zone 1 OS rules while preserving `<!-- PROJECT-SPECIFIC -->` blocks (fail-closed on unwrapped custom sections), and `project000 kaizen` gives a zero-LLM-spend weekly funnel, `Builder → Reviewer` scorecard, repeated-mistake radar, and 30-day rule-pruning check (`arXiv:2510.19897`).

---

## The Zero Layer & 4 Seats

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/01-zero-layer-seats_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/diagrams/01-zero-layer-seats.png" />
    <img src="assets/diagrams/01-zero-layer-seats.png" alt="The Zero Layer & 4 Seats — Human Final GO above Architect, Builder, and Single-Pass Reviewer" width="100%" />
  </picture>
</p>

- **Boss (David):** vision, priorities, and the final GO on every write, Git action, spend, or deploy.
- **Architect (Antigravity · Gemini 4 Neon · High):** bounded plans and complete, zero-placeholder briefs.
- **Builder (Claude Code · Claude Opus 5.5 · xHigh):** implements the approved brief and returns real diffs and test receipts.
- **Reviewer (Codex · GPT-6.3 Astra · High):** **Single-Pass Build Review · Max 2 Attempts** → crisp `PASS` / `FAIL`, never edits files.
- **Adaptive Builder Rule:** for small, obvious, low-risk steps — and only with the owner's explicit GO — the Architect may build directly; the result is labeled `Self-verified (no independent review)` or routed to Codex for confirmation.
- **Zero-Amnesia Capture Law:** any idea, fix, rule, or roadmap item locked in chat gets a 1-click GO to land in `TASKS.md` or `DECISIONS.md` — nothing agreed lives only in chat.
- **Release Sync Law:** no milestone ships until code/version stamps, docs/Encyclopedia, and public visuals move together.

---

## One Job End-to-End (Single-Pass Review · Max 2 Attempts)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/02-one-job-end-to-end_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/diagrams/02-one-job-end-to-end.png" />
    <img src="assets/diagrams/02-one-job-end-to-end.png" alt="One Job End-to-End — Automated Switchboard flow with Single-Pass Review · Max 2 Attempts" width="100%" />
  </picture>
</p>

---

## Mission Studio (`project000 studio` · v2.4.1)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/studio-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/studio-light.png" />
    <img src="assets/studio-light.png" alt="Project 000 Mission Studio — Local Founder Cockpit (v2.4.1 Day & Dark)" width="100%" />
  </picture>
</p>

*Local founder cockpit on `127.0.0.1` — Gear 1/2/3 launcher, Active vs. History Mission Board, Cycles & Weeks, Project Encyclopedia `.docx` downloads, Weekly Kaizen tab, and persistent Upgrade Due banner, verified in headless Chrome via `project000 ui-check`.*

---

## Install & Prerequisites

> **New to Project 000, Git, or onboarding an existing repo? Start with [ONBOARDING.md](ONBOARDING.md).**

- **Required:** Node.js `>= 22` (zero npm packages to install) and Git.
- **Optional (for automated runs & GitHub):** `claude` (Claude Code CLI), `codex` (OpenAI Codex CLI), `gh` (GitHub CLI), `@anthropic-ai/sandbox-runtime` (`srt`), and Chrome/Chromium (for `project000 ui-check`).

```bash
git clone https://github.com/DavidMasino/project-000.git
cd project-000
npm test

# Optional: expose `project000` globally on your PATH
npm link
```

---

## Quickstart (`project000` v2.4.1 CLI — all 15 commands)

> **Zero-GitHub / Local-Only Mode:** Drop `--github` and `--pr` from any command below and pass `--no-sync` to `run` / `queue` to skip automatic GitHub synchronization and PR creation (Claude/Codex provider API calls remain active).
>
> **Fixed 4-word Gear 1 command:** put `branch`, `title`, `test_cmd`, `max_rounds`, `model_build`, `model_review`, `lock_tests`, `step_timeout`, `idle_timeout`, `allow_domains`, and `pass_env` in YAML frontmatter at the top of `.handoff/builder.md`, then just run `project000 run . --pr` every time (explicit flags still win).

```bash
# 1. Check your machine & setup (node >= 22 + git required; gh, claude, codex, srt recommended)
project000 doctor

# 2. Preview what a new v2.2 project stamps (zero filesystem or network writes)
project000 init ../my-app --name "My App" --github --dry-run

# 3. Stamp the canonical 12-file v2.2 workspace (safe-by-default: never overwrites existing files)
#    Add --github to initialize Git + create a PRIVATE GitHub repo automatically
project000 init ../my-app --name "My App" --github

# 4. Verify repo hygiene (Layer 1 <= 200 lines, .gitignore, zero tracked secrets, v2.2 check)
project000 check ../my-app --strict

# 5. Pre-Build Plan Review (risky or multi-file briefs only): 1-pass read-only Codex red-team of the brief
#    → 15-Second Plan Check Card in .handoff/plan-review.md. Severity-Gated Anti-Hypnosis Guardrails: 1 pass only,
#    every genuine [S0]/[S1] blocker (zero S2/S3), and the Architect triages each one ACCEPT / REJECT / DEFER
project000 plan-review ../my-app

# 6. Run the automated Switchboard: SawStop Builder (default opus) → srt sandbox check/tests → Codex Single-Pass Review
#    (Max 2 Attempts). Without srt, --test-cmd is refused unless you pass --sandbox none explicitly
#    Fixed command: settings come from .handoff/builder.md frontmatter (or pass --branch / --test-cmd / --model-* flags)
project000 run ../my-app --pr

# 7. Run an overnight queue of independent briefs (.handoff/queue/*.md) → separate PRs + Morning Coffee Digest
project000 queue ../my-app --pr --test-cmd "npm test" --on-fail stash
#    Linked Mission variant (do NOT pass --on-fail stash): ONE branch, ONE combined PR, stops on first failure
project000 queue ../my-app --mission-branch feat/my-mission --pr --test-cmd "npm test"

# 8. Post-merge cleanup: fast-forward main from origin and safely prune merged branches
#    On a clean main it also prints a non-blocking INFO notice whenever an OS upgrade is ready
project000 sync ../my-app

# 9. Compile WORKBOOK.md into the Light + Dark Word (.docx) Project Encyclopedia (zero dependencies)
project000 workbook ../my-app --both

# 10. Inspect the JSONL run logbook (.handoff/runs.jsonl) — add --failures or --verbose for saved blockers
project000 logs ../my-app --failures --limit 5

# 11. Open Mission Studio — local visual cockpit on 127.0.0.1 (Gear 1/2/3 launcher, Cycles & Weeks, Kaizen, Encyclopedia)
project000 studio

# 12a. What's new: concise latest-release highlights by default (read-only); --all shows full history
project000 whats-new ../my-app

# 12b. Opt-in OS upgrade: preview, then apply. Syncs Zone 1 OS rule files only, keeps Project Name, Owner Name,
#      and <!-- PROJECT-SPECIFIC --> ... <!-- /PROJECT-SPECIFIC --> blocks; never touches Zone 2 Project Brain
#      (STATUS/TASKS/DECISIONS/WORKBOOK) or Zone 3 App Code. --all upgrades every registered repo.
project000 upgrade ../my-app --dry-run
project000 upgrade ../my-app

# 13. Register repos in the shared local registry used by upgrade --all and studio (registry JSON only;
#     repo files never touched). --scan registers every initialized repo 1 level deep; --list shows OS status
project000 register --scan ~/code
project000 register --list

# 14. Weekly Kaizen reflection (100% read-only, zero LLM spend): Planner summary, job funnel,
#     Builder → Reviewer pairing scorecard, repeated-mistake radar, and 30-day rule-pruning check
project000 kaizen ../my-app

# 15. Real-Eyes UI gate: headless Chrome (loopback only) clicks through Mission Studio or your own --ui-url page
#     and fails on console errors, bad HTTP statuses, off-loopback requests, or broken layouts
project000 ui-check .
```

---

## The Two-Layer Brain & Living Encyclopedia

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/03-two-layer-brain_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/diagrams/03-two-layer-brain.png" />
    <img src="assets/diagrams/03-two-layer-brain.png" alt="The Two-Layer Brain — Lean Layer 1 cap, on-demand Layer 2, and native Word export" width="100%" />
  </picture>
</p>

| Path | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | **Layer 1** *(Always-On)* | Shared crew roles, `OS Version: v2.2` + `OS Revision: 2.4.1`, explicit gates, and operating laws (incl. Adaptive Builder, Zero-Amnesia Capture & Release Sync Laws) |
| `GEMINI.md` / `CLAUDE.md` | **Layer 1** *(Always-On)* | Thin native adapters for Architect and Builder seats |
| `PROFILE.md` | **Layer 1** *(Always-On)* | Partner communication tone and founder focus/cash guardrails |
| `STATUS.md` / `TASKS.md` | **Layer 1** *(Always-On)* | 2-sentence status, scope fence, and single active task card |
| [`WORKBOOK.md`](WORKBOOK.md) | **Layer 2** *(On-Demand)* | Living 13-Chapter Investor-Grade Project Encyclopedia (canonical source for Light & Dark `.docx` exports) |
| `SECURITY.md` | **Layer 2** *(On-Demand)* | Non-negotiable secrets, spending, Git safety, and `srt` sandbox rules |
| `DECISIONS.md` / `CONSTITUTION.md` | **Layer 2** *(On-Demand)* | Append-only decision log and stable mission principles |
| `presets/document-style/` | **Layer 2** *(On-Demand)* | Locked Word Premium Style v3.1 & writing grammar shared by all projects |
| `.agents/skills/` | **Layer 2** *(On-Demand)* | Progressive-disclosure skills (`model-audit`, `x-craft`) |
| `bin/project000.mjs` / `lib/` | **Tooling** | Zero-dep 15-command CLI (`init`, `check`, `doctor`, `plan-review`, `run`, `queue`, `logs`, `kaizen`, `sync`, `workbook`, `studio`, `ui-check`, `whats-new`, `upgrade`, `register`), Switchboard, sandbox, headless-Chrome UI gate & native OOXML builder |
| `project-template/` | **Starter Kit** | Canonical 12-file v2.2 template stamped onto every new project |
| `srt/` & `tests/` | **Verification** | Verified `srt` sandbox config and cross-platform `node:test` suite |

---

## Security & Hard Guardrails

- **Secrets & fail-closed sandbox:** `.env` and `.env.*` filenames (exempting `.env.example` in Git and brief guards) are blocked from staging, filename-based Git history checks (`init --github`), PRs, and `--brief` reads; `srt` and Claude file-tool `.env.*` deny patterns cover `.env.*` broadly. `srt` sandboxes Step 2 (`project000 check` and `--test-cmd`) with `scrubbedVerificationEnv()` (filtering recognized secret-shaped vars — including `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` unless `pass_env:` opts them in — and loader vars, while non-secret inherited vars can survive); if `srt` is not installed, `--sandbox auto` aborts runs with a configured `--test-cmd` / `test_cmd:` before the Builder until you pass an explicit `--sandbox none`.
- **SawStop Builder:** when the `srt` adapter is selected, generated Claude settings enable Claude's native OS-sandboxed Bash (zero network unless the brief sets `allow_domains:`), deny `.env`/credential reads and writes, and deny Claude's native `Edit`/`Write` tools on `.git/**`. `scrubbedBuilderEnv()` scrubs recognized secret-shaped env vars while automatically preserving Claude's own two auth vars (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`) and three non-secret transport/config vars (`ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`), with `pass_env:` opting in extra vars. The default Builder model is `opus` (`auto` opt-out).
- **Reviewer env & MCP isolation (PR #53):** both Codex call sites get a strict positive-allowlist environment, run with `--ignore-user-config --ignore-rules` and hooks/plugins/apps disabled, and refuse a project `.codex/config.toml` that defines MCP servers or hooks.
- **Git tamper guard:** the hardened `run`/`queue`/`check`/`init` Git helpers (`git`, `gitAsync`, `reviewedTreeHash` in `lib/runner.mjs`; `check` and `init` in `bin/project000.mjs`) pass `-c core.fsmonitor=false`, and a two-phase Git-metadata snapshot hard-stops with `BUILDER_GIT_TAMPER` if the Builder changes Git config or hooks (legitimate repo hooks stay intact; zero `.env` reads).
- **Private by default:** `project000 init --github` ALWAYS creates a `--private` repository — you decide later if a project goes public.
- **Symlink & tamper defense:** `init`, `run`, and `workbook` refuse symlinks (`lstatSync` + `O_NOFOLLOW`), and `run` compares covered pre-review and post-review file-tree hash snapshots around Codex (excluding 3 ignored handoff outputs, with metadata-only checks on selected ignored/protected paths) to abort on detected reviewer tampering (`REVIEWER_TAMPER`).
- **Max 2 Attempts & Process-Group Watchdog:** `project000 run` enforces `--max-rounds` (default `2`, max `3`) in code (`NEEDS_HUMAN`) and wraps Builder, Local Fence (`check` + `--test-cmd`), and Reviewer with `SIGKILL` process-group watchdogs — a 10-minute observable-activity `--idle-timeout` (default `600s`) and a 60-minute hard `--step-timeout` (default `3600s`); unconfirmed cleanup hard-stops with `WATCHDOG_CLEANUP_FAILED`, and a policy-refusal guard catches a Reviewer that declines instead of returning a verdict.
- **Anti-Cheating & Security Alerts:** `lock_tests: true` fingerprints test files + `HEAD` before Builder runs; Codex audits test weakening, tautological tests, swallowed errors, hidden comments, and invisible Unicode characters, and the diff scanner flags edits to Zone-1 rule files, `.agents/skills/**`, `.github/workflows/**`, `.claude/**`, `.codex/**`, and `package.json` (`arXiv:2511.21654` / `2611.28763`).
- **Cryptographic Audit Integrity:** every `PASS` logs the full SHA-256 `reviewed_hash` of the covered reviewed snapshot, plus an optional `commit_sha` (the 40-character commit when the run created one, `null` for local passes or linked-mission steps that create no commit); every `REVIEWER_TAMPER` logs `reviewed_hash: null` plus aggregate `tamper_before_hash` / `tamper_after_hash` establishing a detected state change (separate inspection identifies exact changed files).
- **Pre-Build Anti-Hypnosis Guardrails:** `plan-review` is read-only, 1 pass only, lists every genuine `[S0]`/`[S1]` blocker (uncapped, zero `S2`/`S3` nitpicks), and every blocker gets an Architect `ACCEPT / REJECT / DEFER` call — no endless plan ping-pong.
- **Upgrade fence:** `project000 upgrade` is opt-in, writes only Zone 1 OS rule files, refuses dirty Zone 1 files without `--force`, refuses to downgrade a repo stamped by a newer CLI unless you explicitly pass `--force` (which overrides the downgrade guard), writes files atomically (`AGENTS.md` last), and never stages, commits, or pushes.

---

## Roadmap

- **`v2.0` Core OS & Switchboard** — Two-layer `<200`-line brain, `init`/`check`/`run --pr`/`logs`/`sync`, `srt` sandbox, 30-Second Learning Cards. *(Complete)*
- **`v2.1` Living Workbooks & Public Kit** — 13-Part Master Book ([WORKBOOK.md](WORKBOOK.md)), 6 code-rendered Light/Dark diagrams, native zero-dep Word Premium Style v3.1 `.docx` exporter (`workbook`), `check --strict`, anti-amnesia model logbook, MIT license, GitHub Actions CI, and private-by-default `init --github`. *(Complete)*
- **`v2.2` Overnight Queues & Day-1 Onboarding** — Independent Queue (`project000 queue --on-fail stash`), zero-copy-paste failure blockers in `runs.jsonl` / `logs --failures`, Linked Mission chains (`--mission-branch`), and the Day-1 Onboarding Kit (`project000 doctor`, v2.2 Smart Architect templates, [ONBOARDING.md](ONBOARDING.md)). *(Complete)*
- **`v2.3` Mission Studio (`project000 studio`) & Release Sync** — Google AI Studio–style Dark/Day cockpit on `127.0.0.1` (Developer View toggle, collapsible panels), Gear 1/2/3 launcher with live 5-step progress rail, Cycles & Weeks with Pull/Roll + Weekly Review, `whats-new` OS update alerts, unified Single-Pass Review · Max 2 Attempts vocabulary, and the Release Sync Law. *(Complete)*
- **`v2.3.1` CLI Foundation Hardening** — Pre-Build Plan Review (`project000 plan-review`) + 3 Anti-Hypnosis Guardrails, fixed-command `project000 run . --pr` frontmatter, opt-in `project000 upgrade` with `<!-- PROJECT-SPECIFIC -->` preservation, concise `whats-new`, forensic `tamper_before_hash` / `tamper_after_hash`, Adaptive Builder rule, and Zero-Amnesia Capture Law. *(Complete)*
- **`v2.3.2` Stranger-Proof Onboarding & CLI Polish** — `project000 register` repo registry, `sync` OS upgrade nudge, Unified 2-Bullet Flight Card + local-CLI-after-GO rule, plain-English [ONBOARDING.md](ONBOARDING.md) (Antigravity first, `~/code/` home, Path A/B safety), 1-line `.gitignore` `FIX` hints, and the macOS `/tmp` registry guard fix. *(Complete)*
- **`v2.3.3` Hardened OS, `GPT-6.3 Astra` Default & Studio Safety** — `gpt-6.3-astra` default Plan & Build Reviewer (explicit `auto` opt-out, `P000-v2-010`), sanitized child env across watchdogs/sandboxes/Studio, `plan-review` process-group watchdog, immutable queue brief SHA-256 checks, workbook inode/realpath fixes, Studio 64 KB cycles reload-wipe / tracked-file / running-job delete fixes, Tier 2 `--model-build fable` & Tier 3 Milestone Audit nudges, and Tony Bui's Evidence-Bearing Renewal Rule in `kaizen`. *(Complete)*
- **`v2.4.0` SawStop Engine, Watchdogs, Real-Eyes & Studio Polish** — SawStop Builder sandbox (`allow_domains:`, `pass_env:`, secret-env scrub), 10m idle / 60m step watchdogs + Reviewer policy-refusal guard, uncapped `[S0]`/`[S1]` plan review with 1-hop Neighbor Seam Check, `--allow-dirty` + `--pr` refusal, atomic `upgrade` downgrade guard, `project000 ui-check` Real-Eyes gate, and `T06.7` Mission Studio UX polish (Kaizen tab, Upgrade Due banner, 7 A12 layout/state fixes) — PR #48–#51. *(Complete)*
- **`v2.4.1` Opus Builder, 5-Lock Security Hardening & Project Encyclopedia** — `opus` default Builder (`auto` opt-out), Anti-Tautological Tests `[S1]` gate, Code-First Kaizen + buffered gardening, PR #53 Reviewer env/MCP isolation, `.git` tamper guard, fail-closed `--sandbox auto`, expanded rule signals, Investor-Grade Project Encyclopedia (Codex fact-checked + Light/Dark `.docx`), `v2.4.1` diagrams, and verified 2x Day/Dark Mission Studio PNGs — PR #52–#53 + Move 1 Release Sync PR. *(Ready for merge & `project000 upgrade --all`)*
- **`v2.4+` Next** — Swappable Seats & Local Open-Weight Models (Ollama / LM Studio), Tony Bui Fire-Event Hit Clock, async registry lock, Weekly Builder Pain-Point Radar, Mission Studio Pro / Cloud Mobile Bridge (`P000-v2-007`). *(Planned)*

---

## License

MIT — see [LICENSE](LICENSE).
