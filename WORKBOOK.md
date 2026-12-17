# Project 000 — The Zero Layer

Investor-grade Project Encyclopedia · One human in command of AI crews.

**Version:** v2.4.2 (CLI) · v2.6 (Studio) · **Last Updated:** 2026-12-17 · **OS Version:** v2.2 (rev 2.4.2) · **Prepared for:** Founders, partners, investors, and AI crews

> **In short.** Project 000 is the Zero Layer above AI coding crews — one human owner commanding structured AI seats (Architect, Builder, Single-Pass Reviewer) across every project from a single Git source of truth. It replaces 19-round AI slop spirals, context bloat, and blind merges with executable code breakers, OS sandboxing, 30-Second Learning Cards, and a native Light & Dark Word Project Encyclopedia.

---

## 1. Project 000 in One Page

Project 000 is the operating layer where a human owner stays in command of multiple AI models without becoming a full-time prompt postman or reading thousand-line diffs blind. Every project shares the same four seats, the same lean two-layer file structure, and the same code-enforced safety gates.

- **Core idea:** Put the crew rules, round limits, sandbox checks, and teaching summaries in tested code rather than polite prompt prose.
- **Main user:** Founders, solo builders, and small teams running multiple AI tools across real repositories who want speed without losing control.
- **Main output:** Clean, reviewed, hygiene-verified pull requests (with automated tests whenever configured) carrying a parsed 30-Second Learning Card, plus a living investor-grade `.docx` Project Encyclopedia compiled from the working copy of `WORKBOOK.md`.
- **Success signal:** One owner ships reliable software across multiple projects, learns on every merge, and can safely approve work from desktop or mobile without runaway loops or secret leaks.

**Plain explanation.** Think of a well-run workshop. One owner decides what gets built and inspects the finished piece before it leaves the bench. An architect draws exact measurements on a single sheet, a master carpenter builds inside a fenced workbench, and an independent inspector from another shop checks the finished work once against the drawing before the owner signs off.

**Decided.** The lean Two-Layer OS (`<= 200` always-on lines + Context-Rot Detector), the empirically verified 3-lab production lineup (`Antigravity · Gemini 4 Neon (High)` Architect, `Claude Code · Claude Opus 5.5` Builder, `Codex · GPT-6.3 Astra (High)` Reviewer — `P000-v2-009` + `P000-v2-010`), the `srt` verification sandbox plus Claude's SawStop native Bash sandbox settings, 10-minute idle and 60-minute hard process-group `SIGKILL` watchdogs on supervised Builder/check/test/Reviewer steps, the PR #53 Reviewer env/MCP isolation and `BUILDER_GIT_TAMPER` Git-metadata guard, **Single-Pass Build Review · Max 2 Attempts** (default 2 attempts, executable `--max-rounds` range `1–3`), Green/Yellow/Red 3-Lane `plan-review` + `Big Map, Small Bricks` split hints, Fail-Closed Acceptance Rubrics, uncapped `[S0]`/`[S1]` plan-review blockers, `lock_tests: true`, `opus` as the default Builder model, 30-Second PR Learning Cards, `project000 kaizen` Weekly Reflection, private-by-default `init --github`, the zero-dependency native Word Premium Style v3.1 exporter, overnight queues, Linked Missions, `doctor`, `whats-new`, `register`, opt-in `upgrade` with `<!-- PROJECT-SPECIFIC -->` preservation, proven `T06.6` Path B stranger-onboarding (`ONBOARDING.md`), the `project000 ui-check` Real-Eyes UI gate, **Mission Studio `v2.5` Calm Mirror** (`project000 studio` — Decision-First Mission Board, clickable metrics, native macOS Finder `Browse...` picker, 4-Week Multi-Cycle Manager, built-in 6-section Guide, Kaizen tab, Upgrade Due banner, and 600px split-screen layout), the **`v2.4.2`** overnight reliability guards (macOS `caffeinate` sleep guard, non-interactive `GH_PROMPT_DISABLED=1`, fail-closed `plan-review --max-revise` loop breaker) with Inspector-not-Planner Reviewer calibration, the official Tri-Lab Zero Ribbon brand identity with a pro starter `project-template/README.md`, and the **Mission Studio `v2.6` Real Founder Upgrade** (actionable `Needs Your Eye` / `Work Parked` cards, honest allowlisted sync notices, Kaizen Health Read, North Star Cycles) are all built, tested, and merged on `main`.

**Waits.** Live Mission Studio Walkthrough #2 across real repositories, the `T06.8` isometric Remotion launch video (separate local repo), and — post-launch / conditional — Local MCP Bridge, Google Stitch `v3.0` Studio refresh, Swappable Seats with local open-weight models (Ollama / LM Studio), Weekly Builder Pain-Point Radar, and Mission Studio Pro / Cloud Mobile Bridge (`P000-v2-007`).

## 2. The Problem We Solve

Working with one AI in one chat is easy. Running serious software across parallel repositories with multiple AI models breaks down in five predictable ways:

- **The owner becomes a human postman:** Copying plans, diffs, and review comments by hand between three AI tools burns hours and introduces silent copy-paste truncation.
- **Context bloat poisons every session:** Rule files and chat memories swell to thousands of lines, slowing every turn and steering new sessions with stale instructions.
- **Multi-round AI slop spirals:** Soft prose rules in `AGENTS.md` crumble under multi-round review pressure — an uncapped Builder/Reviewer loop can inflate a tight 400-line feature into 5,000 lines of over-engineered bloat.
- **Nobody checks the checker:** When the same AI model plans, builds, and reviews its own output, its blind spots sail straight through to production.
- **Blind zombie merges:** Dense technical diffs push busy founders into clicking Merge on faith — exactly when hidden regressions, unapproved scope creep, or leaked secrets slip in.

Individual tools solve pieces of this puzzle for full-time software engineers. Almost nothing joins them into one calm, owner-first operating layer backed by hard code gates.

## 3. The Answer: The Zero Layer

**Build systems that build better systems.** Project 000 does not replace your AI models — it sits above them as the Zero Layer, assigning each model one clear seat with hard boundaries enforced in code.

![The Zero Layer & 4 Seats — Human Final GO above Architect, Builder, and Single-Pass Reviewer](assets/diagrams/01-zero-layer-seats.png)

*How to read it. Read top down: authority flows from the Human Owner into three strictly separated AI seats, while review findings and test receipts travel back up to the owner before anything touches `main`.*

| Seat | Surface / Model | Owns | Hard Boundary (Never Does) |
| :--- | :--- | :--- | :--- |
| **Human Owner** | **Founder / Boss** | Vision, priorities, and final GO on plans, merges, deploys, and spend | Manual copy-paste glue or blind merging |
| **Architect** | **Antigravity · Gemini 4 Neon (High)** | Bounded architecture, zero-placeholder `.handoff/builder.md` briefs, and objective 3-LLM Model Audits | Silent scope creep or unapproved repo mutations |
| **Builder** | **Claude Code · Claude Opus 5.5 (xHigh)** | Implements approved briefs on feature branches, writes tests, and returns clean diffs & command receipts | Committing to `main`, pushing remotes unapproved, or touching `.env` |
| **Reviewer** | **Codex · GPT-6.3 Astra (High)** *(Single-Pass Build Review · Max 2 Attempts)* | One read-only cross-lab audit pass per attempt returning crisp `VERDICT: PASS` or concrete blockers | Editing repo files, rewriting briefs, or endless nitpick loops |

**Seats, not brands.** The four seats stay fixed even as models evolve. Because every seat reads the same plain Markdown contracts in Git (`AGENTS.md` plus thin seat adapters), any model can be audited or swapped cleanly whenever benchmarks or real-world performance shift.

**Human authorization gates.** Discussion never authorizes execution. Project 000 groups the human workflow into three checkpoints — **Lock** (approve the bounded brief), **Accept** (verify the tested diff and independent review), and **GO** (authorize the merge, deploy, or spend) — backed by four separate approval categories in `AGENTS.md` (brief authority, file writes/edits, Git commits/merges/pushes, and installs/live changes/spend) that the owner approves before invoking the CLI.

**Adaptive Builder fast lane.** Heavy process should never slow down a 3-line polish. With the owner's explicit GO, the Architect can execute small, obvious, low-risk fixes directly — skipping a full Builder handoff while keeping full honesty (every direct edit is either explicitly labeled `Self-verified (no independent review)` or routed into the PR's Codex Single-Pass Review).

**Zero-Amnesia Capture Law.** Whenever the owner and Architect lock an idea, UX fix, rule change, or roadmap item in chat, the Architect immediately offers a 1-click GO to log it into `TASKS.md` or `DECISIONS.md`. Agreed plans never live only in a chat window that a fresh session will forget.

**Release Sync Law.** No milestone release is complete until code/version stamps, docs and this Encyclopedia, and public visuals/socials are synced together — the release you read about is the release you run.

## 4. Why Project 000 Is Different

Most agent frameworks either target full-time engineers who want autonomous multi-agent swarms running unguarded, or ship massive prompt packs with zero executable enforcement. Project 000 takes the opposite stance: minimal prose, maximum executable discipline.

| Dimension | Project 000 (`v2.4.2`) | Typical Market Alternative |
| :--- | :--- | :--- |
| **Control model** | Owner-first with 30-Second Learning Cards and explicit Lock / Accept / GO gates | Assumes the operator reads every raw diff or runs fully unattended |
| **Guardrail enforcement** | Executable code: `project000 check`, `srt` sandbox, default 2-attempt breaker (`--max-rounds` `1–3`), `REVIEWER_TAMPER` hash, `BUILDER_GIT_TAMPER` guard | Polite Markdown instructions that models ignore under pressure |
| **Cross-vendor review** | Standing read-only Codex Single-Pass Review of Claude Code's diff | Self-review by the same model or uncapped multi-round ping-pong |
| **Context hygiene** | Hard `<= 200`-line Layer 1 cap verified on every check and CI run | Multi-thousand-line instruction files and opaque app memories |
| **Runtime footprint** | Zero npm dependencies — pure Node.js `>= 22` built-ins and Git | Heavy framework stacks, background daemons, and fragile plugin chains |
| **Executive reporting** | `WORKBOOK.md` in Git compiles natively to a Light & Dark Word `.docx` Project Encyclopedia | Hand-edited Word/PDF exports that rot the day after they are written |

**Built from proven parts.** Like the best infrastructure tools, Project 000 invents no exotic protocol. It wires together battle-tested primitives — Git commit history, cryptographic tree hashing, OS-level sandboxing (`srt`), standard OOXML packaging, and plain Markdown — into one coherent rule book built for a human owner.

## 5. The Seven Values

Every feature, command, and rule in Project 000 is judged against seven standing values. An addition that boosts one value by silently breaking another does not ship.

| Value | What It Means in Practice |
| :--- | :--- |
| **Quality of work** | Match the right model to the right seat and prove every claim with automated tests and receipts. |
| **Organisation** | Every repository starts from the same 12-file `v2.2` layout, naming logic, and two-layer brain. |
| **Workflow automation** | Eliminate manual copy-paste relaying via `project000 run` without surrendering human authority. |
| **Speed** | Fewer wasted rounds beat frantic typing — clear zero-placeholder briefs pass on Round 1. |
| **Safety** | Hard fences (`srt`, `.env` blocks, symlink checks, private-by-default repos) that protect without paralyzing. |
| **Clarity & learning** | Plain English first: passing PRs with parsed Learning Cards teach the owner what changed and why in under 30 seconds. |
| **Lean focus** | Zero npm dependencies, `<= 200`-line always-on context, and zero speculative features before proof. |

## 6. One Job End-to-End

Every task in Project 000 follows one repeatable pipeline from bounded brief to clean `main`, orchestrated by `project000 run` and closed by `project000 sync`.

![One Job End-to-End — Automated Switchboard flow with Single-Pass Review · Max 2 Attempts](assets/diagrams/02-one-job-end-to-end.png)

*How to read it. Follow the top row left to right from Plan to Build Review. A passing review embeds the parsed 30-Second Learning Card when markers are present (missing markers never block `PASS`) and records hash receipts in `.handoff/runs.jsonl` for Human Merge GO and `sync`; eligible verification or review failures trigger bounded retries and halt cleanly at the configured round cap (default 2 attempts, `--max-rounds` `1–3`, escalating to `NEEDS_HUMAN`).*

1. **Plan & Lock:** The Architect (production lineup: Gemini 4 Neon (High)) aligns with the Human Owner — using plain-English **Rooms, Tools & Dominoes** on complex multi-part systems and **Big Map, Small Bricks** (10% Compass, 90% Narrow) — and writes a complete, zero-placeholder brief into gitignored `.handoff/builder.md`. Under crew policy's **Green / Yellow / Red 3-Lane** rule (Green docs/copy/1–2 simple files skip `plan-review`; Yellow multi-file features/new seams run 1 fast pass; Red math/security/migrations/live money require `APPROVE`), `project000 plan-review` runs a read-only Codex plan check (`gpt-6.3-astra`), prints an advisory dirty-tree `NOTE` or a **Monolith Split `HINT`** (on `REVISE` with `>= 6` blockers or repeated `REVISE` on the same branch), and saves a **15-Second Plan Check Card** plus a **Fail-Closed Acceptance Rubric** (`arXiv:2607.17937`, required on `VERDICT: APPROVE`, bound to the Brief SHA-256, skipped if handoff protection fails, and loaded by `run` only when an eligible matching `APPROVE` card exists; otherwise `run` proceeds without a rubric) under the Severity-Gated Anti-Hypnosis Guardrails: 1 pass only, every genuine `[S0]`/`[S1]` blocker (uncapped, zero `S2`/`S3` nitpicks, tautological test plans flagged `[S1]`), a 1-hop Neighbor Seam & Invariant Check, a calm first-party reliability and boundary review framing, the `S0`–`S3` **Audit Stopping Law** (per-PR Max 2 Attempts block on `S0`/`S1` only; at milestones, one Dual-Vendor Sweep → one consolidation PR → STOP & SHIP — never a third consecutive hardening pass without shipping features), and Architect triage (`ACCEPT / REJECT / DEFER` — auto-triaging purely mechanical plumbing fixes inside approved scope and always pausing for Owner GO on scope, architecture, security, UX, or cost changes). Since `v2.4.2`, both `plan-review` and Build Review run under **Inspector-not-Planner** calibration (every `[S0]`/`[S1]` defect category stays, but the Reviewer no longer invents scope, adds optional nice-to-have rubric items, or fails work over wording/style); the Architect logs triage as a zero-friction 2-line FYI **Triage Receipt** and allows at most one re-check (`--max-revise 2` by crew rule; the CLI default stays `3`, executable range `1–10`), after which `plan-review` fails closed on repeated `REVISE` unless `--force` is passed.
2. **Build on a feature branch:** `project000 run` creates or checks out the task branch and invokes Claude Code (`--model-build opus` alias default with `auto` opt-out; preferred production lineup: Claude Opus 5.5 (xHigh), with an informational hint to escalate explicitly to Fable 5.2 on heavy multi-file core engines of ≥4 core files — seats, not brands). When the `srt` adapter is selected, the runner generates settings enabling **SawStop Builder** (Claude's native OS-sandboxed Bash, zero network unless the brief sets `allow_domains:`, `.env`/credential deny rules, and `.git/**` denied to Claude's native `Edit`/`Write` tools). Environment scrubbing is distinct per step: `scrubbedBuilderEnv()` removes recognized secret-shaped env vars while automatically preserving Claude's own two auth vars (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`) plus three non-secret transport/config vars (`ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`), with `pass_env:` opting in extra vars. Supervised Builder, check, test, and Reviewer subprocesses run under two process-group `SIGKILL` watchdogs (`taskkill` on Windows): a 10-minute observable-activity `--idle-timeout` (default `600s`) and a 60-minute hard `--step-timeout` circuit breaker (default `3600s`). Combining `--allow-dirty` with `--pr` is refused. With YAML frontmatter in `.handoff/builder.md`, Gear 1 is always one fixed 4-word command: `project000 run . --pr`. The Architect posts a 2-line **Live Heartbeat** on long async runs. On macOS, `run` and `queue` keep the Mac awake for overnight jobs with a built-in `caffeinate -ims -w <pid>` sleep guard, and every CLI `gh` call runs non-interactively (`GH_PROMPT_DISABLED=1`) so an unattended job never hangs on a hidden prompt.
3. **Verify inside `srt` OS sandbox (Local Fence):** Before any reviewer spends a single token, mandatory `project000 check` (including the Layer 1 Context-Rot Detector, `arXiv:2606.09090`) and any brief/flag-configured `--test-cmd` (which runs only after `check` passes) execute through the separate `srt` adapter with configured network blocks, credential/env path denylists, and `scrubbedVerificationEnv()` (which removes recognized secret-shaped vars — including `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` unless `pass_env:` opts them in — and loader vars, while other non-secret inherited env vars such as `DATABASE_URL` can survive). *(Fail-closed for tests when `srt` is missing: under `--sandbox auto`, a configured `--test-cmd` / `test_cmd:` aborts before the Builder runs until the owner explicitly passes `--sandbox none`; if no test command is configured, the Builder runs first on the host with restricted Bash permissions, then a loud `WARN` prints immediately before host `project000 check`.)*
4. **Read-Only Codex Single-Pass Build Review:** Codex (production lineup: **GPT-6.3 Astra (High)**, a separate lab from both Architect and Builder to reduce the same-family self-preference risk highlighted in `arXiv:2604.06996` / `arXiv:2506.02592`) audits the diff against any loaded Acceptance Rubric, optional `lock_tests: true` integrity, swallowed errors, and targeted Zone-1/hidden-comment security signals, returning `VERDICT: PASS` or concrete blockers. Codex runs with a strict positive-allowlist environment (`scrubbedReviewerEnv()`), `--ignore-user-config --ignore-rules` with hooks/plugins/apps disabled, and a fail-closed guard refuses a project `.codex/config.toml` that defines MCP servers or hooks. A policy-refusal guard catches a Reviewer that declines to review instead of returning a verdict and stops immediately. `project000 run` compares covered pre-review and post-review tree-hash snapshots (excluding 3 ignored handoff outputs, with metadata-only checks on selected ignored/protected paths) — any detected change aborts immediately with `REVIEWER_TAMPER`.
5. **Bounded Retry Circuit Breaker (Default 2 Attempts):** Eligible verification or Build Review failures trigger bounded repair passes up to `--max-rounds` (default `2`, executable range `1–3`). Specific failures — builder timeouts, policy refusals, infrastructure/integrity failures, or `WATCHDOG_CLEANUP_FAILED` — stop immediately with their own verdict or an early `NEEDS_HUMAN`. Completed and failed build runs normally log best-available model IDs and bounded blocker excerpts to `.handoff/runs.jsonl` (early preflight rejections and `BUILDER_GIT_TAMPER` intentionally exit without telemetry writes).
6. **Human Merge GO via 30-Second Learning Card:** On `PASS` with `--pr`, `project000 run` opens a GitHub pull request and includes the parsed 4-line Learning Card (*What changed / How it works / Why it matters / Watch out for*) when markers are present (partial cards receive fallback dashes; missing markers never block `PASS`). **Zero-GitHub / Local-Only Mode:** omit `--pr` / `--github` and pass `--no-sync` to `run` / `queue` to skip automatic GitHub synchronization and PR publication (without `--no-sync`, both still fetch from an existing GitHub `origin` before a fresh branch; AI-provider CLI calls and permitted subprocess network access remain outside that switch).
7. **Auto-Sync & Weekly Kaizen:** Running `project000 sync` fast-forwards `main`, prunes merged branches *(use GitHub's standard Merge commit rather than Squash-merge so `git branch --merged` prunes automatically)*, and prints calm `INFO` nudges when `README.md`/`WORKBOOK.md` lag >15 commits or a Milestone Dual-Vendor Audit is due. Weekly, `project000 kaizen` (100% read-only, zero LLM spend, `arXiv:2510.19897`) prints the straight-line job funnel, `Builder → Reviewer` pairing score, repeated-mistake radar, and 30-day rule-pruning check.

**Example from real work.** During `T04.3d`, the Architect wrote a bounded brief to upgrade `lib/workbook.mjs` with zero-squiggle OOXML flags, a cover page, auto Contents, and native PNG diagram embedding. Claude Code implemented the feature and test suite on `feat/t04-3d-workbook-book-engine`, `srt` verified sandboxed hygiene (`check`) and tests (with `check --strict` running separately in CI), Codex audited the diff and returned `PASS` with a 30-Second Learning Card, and PR #7 merged cleanly onto `main` at `f392722`.

## 7. Safety & The Builder's Fence

Rules written only in English fail the first time a tool misbehaves or an agent takes a shortcut. Project 000 enforces key technical guardrails from `SECURITY.md` in code alongside human pre-invocation approval gates:

- **Secrets are strictly human-only:** Protected `.env` and `.env.*` filenames (exempting `.env.example` in Git and brief guards) are blocked from `.gitignore` gaps (`project000 check`), blocked from `--brief` reads, and blocked from `init --github` staging and filename-based Git history push checks. Inside the sandbox and Claude native file-tool deny lists (`srt/srt-settings.example.json` and generated Claude settings), `.env.*` patterns apply without a `.env.example` exemption.
- **OS-level sandboxing (`srt`) & fail-closed `auto`:** When `srt` is installed, Step 2 verification gates and configured test commands run through the `srt` adapter with a denylist of configured env/credential paths, write access limited to the repository and temp directories, and configured outbound network blocks. If `srt` is unavailable, `--sandbox auto` aborts before the Builder whenever `--test-cmd` / `test_cmd:` is configured (explicit `--sandbox none` is required to permit host tests); a run with no test command proceeds with the Builder running first on the host (restricted Bash permissions) and a loud `WARN` emitted immediately before host `project000 check`.
- **SawStop Builder settings & split env scrubbing:** When the `srt` adapter is selected, generated Claude settings enable Claude's native OS-sandboxed Bash (network only for brief-approved `allow_domains:`), deny reads/writes on configured `.env`/credential paths, and deny Claude's native `Edit`/`Write` tools on `.git/**`. Environment filtering differs by step: `scrubbedBuilderEnv()` scrubs recognized secret-shaped env vars while automatically preserving Claude's two auth vars (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`) and three non-secret transport/config vars (`ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`), whereas `scrubbedVerificationEnv()` strips both auth vars unless `pass_env:` opts them in (non-secret inherited vars can still survive).
- **Reviewer isolation (PR #53):** Both Codex call sites (`plan-review` and `run`) receive a strict positive-allowlist environment (`scrubbedReviewerEnv()`), ignore user config and rules, disable hooks/plugins/apps, and refuse a project `.codex/config.toml` that defines MCP servers or hooks.
- **Git-metadata tamper guard:** The hardened `run`/`queue`/`check`/`init` Git helpers (`git`, `gitAsync`, and `reviewedTreeHash` in `lib/runner.mjs`, plus `check` and `init` in `bin/project000.mjs`) pass `-c core.fsmonitor=false`, and a two-phase `gitMetaSnapshot()` hard-stops with `BUILDER_GIT_TAMPER` if the Builder changes Git config or hooks — legitimate repo hooks stay intact (`SECURITY.md`) and no `.env` file is ever read.
- **Rule-file security signals:** `inspectDiffSecuritySignals()` emits targeted security warnings (capped at 10 alerts; untracked text scans capped at 1 MiB; protected env files excluded) when a diff touches Zone-1 rule files, `.agents/skills/**`, `.github/workflows/**`, `.claude/**`, `.codex/**`, or `package.json`, plus invisible Unicode and hidden HTML comments on scoped file types (with selected marker exemptions).
- **Symlink & path-escape defense:** `init`, `run`, and `workbook` refuse symlinks via `lstatSync` and `O_NOFOLLOW` file descriptors; diagram image paths are strictly confined inside the project root, while explicit `--out` and `--brief` paths may resolve outside the repository subject to symlink and self-overwrite checks.
- **Reviewer tamper detection:** `project000 run` compares covered pre-review and post-review file-tree hash snapshots around every Codex invocation (with a safety cap for large repositories, 3 ignored handoff outputs excluded, and metadata-only checks on selected ignored/protected paths) and halts immediately on `REVIEWER_TAMPER` if a state change is detected.
- **Test-Tampering Audit:** Codex is explicitly instructed to fail any diff that dodges or weakens tests (`.skip`, `@Disabled`, excluded files, early-return guards, or tautological assertions), backed by optional deterministic `lock_tests: true` file-change enforcement.
- **Cryptographic Audit Receipts:** Every `PASS` in `.handoff/runs.jsonl` records the full SHA-256 `reviewed_hash` of the covered reviewed snapshot; `commit_sha` is a separate, optional field — the 40-character commit when the run actually created one (e.g. `--pr`), and `null` for local passes or linked-mission steps that create no commit (neither proves a merge). Build-review `REVIEWER_TAMPER` records in `.handoff/runs.jsonl` log `reviewed_hash: null` plus aggregate `tamper_before_hash` and `tamper_after_hash`; plan-review `REVIEWER_TAMPER` records in `.handoff/plan-reviews.jsonl` omit `reviewed_hash` and log `tamper_before_hash` / `tamper_after_hash` (where the after-hash can be `null` if post-review snapshotting fails), establishing a detected state change while separate inspection identifies the exact files.
- **3-Zone Upgrade Model:** `project000 upgrade` is opt-in (`--dry-run` previews; `--all` covers eligible registered repos while skipping Project 000's own source checkout), replaces each **Zone 1 · OS Rules** file atomically (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`, PR template — `AGENTS.md` written last), refuses downgrades by default unless `--force` is passed, and preserves Project Name, Owner Name, and valid standalone `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->` blocks. **Zone 2 · Project Brain** (`STATUS.md`, `TASKS.md`, `DECISIONS.md`, `WORKBOOK.md`) and **Zone 3 · App Code** are never touched, and nothing is staged, committed, or pushed. `project000 whats-new` shows only the latest release's highlights by default (`--all` for full history).
- **Private by default:** `project000 init --github` ALWAYS passes `--private` to `gh repo create` and validates repository slugs against flag injection (rejecting leading `-` segments). A repository only becomes public when the human explicitly flips it after a Public-Safety Audit.
- **Explicit spending gate:** Purchases, subscriptions, plan upgrades, domain purchases, and billing changes are strictly human-only; paid or metered API/cloud usage requires the owner's prior explicit approval and a stated budget cap; unknown costs are reported as unknown rather than assumed zero.

## 8. Proof: Running Live Today

Project 000 is not a slide deck or a paper proposal. It builds, checks, reviews, and ships itself using its own Switchboard, sandbox, and CI pipeline.

| Milestone | Merged PR / Commit | Verified Capability Delivered |
| :--- | :--- | :--- |
| **T01 · Lean v2.0 Reset** | `370807a` | Archived legacy v0.4.2 baseline (`904ab0e`); cut 1,729 lines down to `< 200`-line Layer 1 |
| **T02 · Init & `srt` Sandbox** | `5833766` | Built `project000 init` & `check`, verified `srt` sandbox blocks `.env` & network |
| **T03 · Child-Project Rollout** | `d94d7c8` | Proven two-layer template rollout across live external repositories |
| **T04 · CLI Switchboard v1** | PR #1 (`01afe16`) | Built `project000 run`, `logs`, sandbox adapter, Max 2 Attempts breaker, tamper hash |
| **T04.1 · 30-Sec Learning Card** | PR #2 (`ec432ae`) | Auto-embedded 4-line Learning Cards in PRs & `.handoff/runs.jsonl` + big-repo hash cap |
| **T04.2 · Auto-Sync** | PR #3 (`0c18923`) | Built `project000 sync` safe branch cleanup, pre-run sync & reviewer stderr diagnostics |
| **T04.3a · v2.1 Template & Presets** | PR #4 (`da32ca7`) | Added `v2.1` 12-file template, `WORKBOOK.md`, Word Premium Style v3.1, `check --strict` |
| **T04.3b · Native `.docx` Exporter** | PR #5 (`d2ffb6d`) | Zero-dep OOXML + PKZIP `project000 workbook` engine (Light & Dark editions) |
| **T04.3c · Public GitHub Polish** | PR #6 (`5f4f023`) | MIT `LICENSE`, GitHub Actions CI, `HUMAN · FINAL GO` SVG banner, private `init --github` |
| **T04.3d · Book Engine Upgrade** | PR #7 (`f392722`) | Zero Word squiggles (`<w:noProof/>`), Cover Page, auto Contents, native PNG & `_dark.png` swap |
| **T04.3e · 13-Part Master Book** | PR #8 (`747ec62`) | Full 13-Part Zero Layer v2.1 Master Book, 6 code-rendered Light/Dark PNGs, `keepNext` & header code fix |
| **T04.3f · Anti-Amnesia & Public Launch** | PR #9 (`16e8cc0`) | Model-slug logging in `runs.jsonl`/`logs`, `model_not_found` hint, Public-Safety Scrub, repo flipped Public, Launch X Article live |
| **T05.1 · v2.2 Brick 1 (Overnight Queue)** | PR #10 (`4e41ae7`) | Saved `issue`/`last_blockers` in `runs.jsonl`, `logs --verbose/--failures`, Independent Overnight Queue (`project000 queue`) & Morning Coffee Digest |
| **T05.2 · v2.2 Brick 2 (Linked Mission)** | PR #11–#13 (`571c585`) | Linked Mission chains (`--mission-branch`), non-interactive Git guard, v2.2 README & Workbook receipts |
| **T05.3 · v2.2 Brick 3 (Day-1 Onboarding)** | PR #14 (`7a3089f`) | `project000 doctor`, Smart Architect v2.2 templates, `ONBOARDING.md` |
| **v2.2.1–v2.2.3 · Switchboard Polish & OS Alerts** | PR #15, #17–#20 (`b896b7e`) | Gear 1/2/3 labels, verified Codex check/test receipts, SHA-256 tamper logging, Plain-English Coffee Cards, starter templates, `whats-new` OS update alerts |
| **T06.1 · v2.3 Mission Studio Brick 1** | PR #16 (`64db065`) | Local visual founder cockpit (`project000 studio`) on `127.0.0.1` with Developer View |
| **T06.2 · v2.3 Mission Studio Brick 2** | PR #21 (`7a1104b`) | Google AI Studio Dark/Day UI, Gear 1/2/3 launcher + live 5-step progress rail, Cycles & Weeks + Weekly Review, OS update alerts |
| **T06.3 · v2.3.0 Release Sync** | PR #22 (`924cdc9`) | Single-Pass Review vocabulary, Mission Studio polish, Release Sync Law, docs & white paper sync |
| **T06.4 · Pre-Build Plan Review** | PR #23 (`3fc642b`) | `project000 plan-review` + 15-Second Plan Check Card, 3 Anti-Hypnosis Guardrails, fixed-command `run` frontmatter |
| **T06.5 · Opt-In OS Upgrades** | PR #24 (`262bba9`) | `project000 upgrade` (`--dry-run`, `--all`), concise `whats-new`, Zero-Amnesia Capture Law |
| **T06.5b · Preserved Blocks & Tamper Hashes** | PR #25 (`d2c3dd7`) | `<!-- PROJECT-SPECIFIC -->` preservation, forensic `tamper_before_hash` / `tamper_after_hash`, Adaptive Builder template rule |
| **T06.6a–b · v2.3.2 Onboarding & CLI Polish** | PR #30–#33 + `v2.3.2` release | `project000 register` + `sync` upgrade nudge, Unified 2-Bullet Flight Card, local-CLI-after-GO rule, stranger-proof `ONBOARDING.md`, `.gitignore` `FIX` hints, macOS `/tmp` registry guard |
| **v2.3.3 · CLI + Studio Hardening & Release Sync** | PR #45–#46 + `v2.3.3` release | `gpt-6.3-astra` default Reviewer (`auto` opt-out), sanitized child env, `plan-review` watchdog, immutable queue brief hashes, workbook inode/realpath fixes, Studio 64 KB cycles wipe / tracked-file / running-job delete fixes, Tier 2/3 nudges, Tony Bui renewal rule (`P000-v2-010`) |
| **v2.4.0 · SawStop Engine, Watchdogs, Real-Eyes & Studio Polish** | PR #48–#51 (`ab9e941`) | SawStop Builder native Bash sandbox (`allow_domains:`, `pass_env:`, split env scrubbing), 10m idle / 60m step watchdog + Reviewer policy-refusal guard, uncapped `[S0]`/`[S1]` plan-review blockers + 1-hop Neighbor Seam Check, `--allow-dirty` + `--pr` refusal, per-file atomic `upgrade` with default downgrade guard (`--force` override), standalone `project000 ui-check` headless-Chrome Real-Eyes gate, `T06.7` Mission Studio UX polish with Kaizen tab, Upgrade Due banner, and 7 A12 layout/state fixes |
| **v2.4.1 · Opus Builder, Anti-Tautology & 5-Lock Hardening** | PR #52–#54 (`09121e2`) | `opus` default Builder (`auto` opt-out), Anti-Tautological Tests `[S1]` gate, Code-First Kaizen + `.handoff/garden.md` buffered gardening, PR #53 Reviewer env/MCP isolation, `.git` deny + `BUILDER_GIT_TAMPER`, fail-closed `--sandbox auto`, expanded rule signals, Co-Founder Challenge First rule & Codex fact-checked Project Encyclopedia |
| **v2.5 Studio · Reality Polish, 4-Week Cycles & Guide** | PR #55 (`497f954`) | Mission Studio `v2.5` Decision-First board, race-safe brief archives & cycle saves, stashed-failure protection, cached GitHub PR reconciliation, 4-Week Multi-Cycle Manager with Weekly/Monthly (28-day) reviews, collapsible launcher, and built-in 6-section Guide tab |
| **OS v2.4.1 · Big Map Small Bricks & 3-Lane Plan Review** | PR #56–#58 (`8ce8394`) | `Big Map, Small Bricks` law, `plan-review` dirty-tree `NOTE` & Monolith Split `HINT` (`>= 6` blockers / repeat `REVISE`), split-first heavy-brief guidance, Green/Yellow/Red 3-Lane `plan-review` policy, and YAML frontmatter quoted-value `unquote()` fix |
| **T06.6 · Live Path B Stranger-Onboarding** | PR #59 (`bc37cf0`) | Cold GitHub-Mode onboarding walkthrough on an existing repository (Checkpoints 1–4 `10/10 PASS`) + 10 stranger UX fixes shipped in `ONBOARDING.md` |
| **Studio v2.5 · Calm Mirror (Bricks 1–3) & Dual-Gate Banner** | PR #60–#62 (`d991268`) | Clickable Mission Board metric cards, honest Launch Engine & `"Older attempt"` run cards, `PROJECT SNAPSHOT` / `NEXT PRIORITY`, native macOS Finder `Browse...` folder picker (manual fallback everywhere), 600px split-screen fix + populated `ui-check`, clean Founder View model labels, and refreshed `2560×800` dual-gate Plan + Diff `assets/banner.png` |
| **Front Page, Starter README & Tri-Lab Zero Ribbon Brand** | PR #63–#65 (`492cb17`) | Front-page & Workbook `v2.5` sync, pro starter `project-template/README.md` GitHub standard + Checkpoint 4 onboarding polish, official Tri-Lab Zero Ribbon logo (`assets/logo.svg`), Mission Studio icon/favicon, authentic Anthropic Claude starburst SVG, and refreshed banners |
| **Studio v2.6 · Real Founder Upgrade** | PR #66 (`71b6c8f`) | Honest allowlisted sync notices, Kaizen-aligned cycle metrics, standalone branding, actionable `Needs Your Eye` / `Work Parked` cards with 1-click `Copy Fix Prompt for Architect`, Kaizen Health Read & Architect prompts, North Star Cycles & Inspector polish |
| **OS v2.4.2 · Overnight Reliability & Inspector-not-Planner** | PR #67–#70 (`a6db47c`) | macOS `caffeinate` sleep guard in `run`/`queue`, non-interactive `GH_PROMPT_DISABLED=1`, fail-closed `plan-review --max-revise` loop breaker, Inspector-not-Planner calibration across `plan-review` & Build Review, 2-line FYI Triage Receipt & `--max-revise 2` rule, `v2.4.2` release stamp, and refreshed `v2.6` Studio screenshots & `v2.4.2` README banner |

| Active CLI Command | Module | Purpose |
| :--- | :--- | :--- |
| `project000 init <target-dir> --name "<Project Name>" [--github]` | `bin/project000.mjs` | Stamps 12-file `v2.2` workspace; `--github` creates a private repo with filename-based `.env`/`.handoff/` Git history guard |
| `project000 check [--strict]` | `bin/project000.mjs` | Enforces Layer 1 `<= 200` lines, `.gitignore`, and no tracked `.env`/`.handoff/` files; `--strict` escalates OS-version drift, missing `WORKBOOK.md`, and dead Layer 1 paths to failures |
| `project000 doctor` / `whats-new` | `lib/doctor.mjs` / `lib/updates.mjs` | Verifies local tools in ~1 second; shows the latest OS release highlights a repo is behind on (read-only, `--all` for full history) |
| `project000 upgrade [--dry-run] [--all]` | `lib/upgrade.mjs` | Opt-in Zone 1 OS rule sync (per-file atomic, default downgrade guard with `--force` override, `--all` skips source checkout) preserving Project/Owner Name and standalone `<!-- PROJECT-SPECIFIC -->` blocks; Zone 2 & 3 untouched |
| `project000 register --scan <parent-dir>` / `--list` | `lib/registry.mjs` | Shared local repo registry for `upgrade --all` and `studio` (`--scan` and `--list` are separate modes; registry JSON only; symlinks & secret paths refused) |
| `project000 plan-review` | `lib/plan-review.mjs` | Read-only, 1-pass Codex plan check of the brief under Inspector-not-Planner calibration → 15-Second Plan Check Card (every genuine `[S0]`/`[S1]` blocker, zero `S2`/`S3`) + Brief SHA-256-bound rubric; fail-closed `--max-revise` loop breaker (default `3`) stops repeated `REVISE` on one branch |
| `project000 run [--pr]` | `lib/runner.mjs` | Executes Builder → `srt` sandbox → Codex Single-Pass Review (default 2 attempts, `--max-rounds` `1–3`) → PR with parsed 30-Second Learning Card (omit `--pr` + pass `--no-sync` to skip GitHub sync/PR); reads brief frontmatter for `project000 run . --pr` |
| `project000 queue <target-dir> [--pr]` | `lib/queue.mjs` | Runs independent `.handoff/queue/*.md` briefs (default 5, up to 10) off `main`/`master` with `--on-fail stop\|stash` & Morning Coffee Digest (without `--pr`, an independent queue stops after the first local PASS while Linked Missions continue) |
| `project000 sync` / `logs` | `lib/runner.mjs` *(via `bin/project000.mjs`)* | Fast-forwards `main`, prunes merged branches safely, and inspects `.handoff/runs.jsonl` (`--failures` / `--verbose` show saved blocker diagnostics) |
| `project000 kaizen` | `lib/kaizen.mjs` | Read-only, zero-LLM Weekly Kaizen: Model Health scorecard, Repeated Mistake Radar (code-first promotion), 30-Day Rule Prune Check |
| `project000 workbook [--dark \| --both]` | `lib/workbook.mjs` | Compiles working-copy `WORKBOOK.md` + PNG diagrams into native Word Premium Style v3.1 `.docx` Project Encyclopedia (defaults to Light; `--both` for Light + Dark) |
| `project000 studio` | `lib/studio.mjs` / `lib/studio-ui.mjs` | Mission Studio `v2.6` Real Founder Upgrade — local visual cockpit on `127.0.0.1` (actionable `Needs Your Eye` / `Work Parked` cards, clickable metrics, Gear 1/2/3 launcher, native macOS Finder `Browse...` picker, 4-Week Cycles & Weeks, built-in Guide, Encyclopedia downloads, Kaizen tab, Upgrade Due banner) |
| `project000 ui-check` | `lib/ui-check.mjs` | Standalone, human-invoked headless-Chrome (CDP) Real-Eyes UI verifier (Chrome navigation/requests confined to loopback; optional `--ui-cmd` runs on host); never run by `run`/`queue` |

> **Where it stands · 2026-12-17.**
> - [x] Two-Layer Brain (`<= 200` always-on lines) enforced by `project000 check --strict` and live GitHub Actions CI
> - [x] End-to-end Switchboard (`project000 run --pr`), `srt` OS sandbox, Single-Pass Review · Max 2 Attempts, and `project000 sync` proven across `main`
> - [x] Zero-dependency native Word Premium Style v3.1 `.docx` engine (`project000 workbook --both`) verified in Microsoft Word (Light & Dark, zero squiggles, Cover + Contents + PNG diagrams)
> - [x] MIT `LICENSE`, PR template, `v2.4.2` hero banner (`assets/banner.png`, PR #65/#70) with the official Tri-Lab Zero Ribbon logo, and private-by-default `init --github` shipped on `main`
> - [x] Public-Safety Audit, flipping `project-000` Public on GitHub, and publishing the Launch X Article
> - [x] `v2.2`: Overnight Queue (`project000 queue`), `logs --failures`, Linked Missions (`--mission-branch`), Day-1 Onboarding Kit (`project000 doctor` + `ONBOARDING.md`), Gear 1/2/3, and `whats-new` (PR #10–#20)
> - [x] `v2.3`–`v2.3.3`: Mission Studio foundation, Pre-Build Plan Review (`plan-review`), opt-in `upgrade` + 3-Zone model, `register`, `gpt-6.3-astra` default Reviewer, and dual-vendor hardening sweep (PR #16, #21–#46)
> - [x] `v2.4.0`–`v2.4.1`: SawStop Builder sandbox, 10m/60m watchdogs, `project000 ui-check`, `opus` default Builder, Anti-Tautology gate, PR #53 5-Lock Security Hardening, and Investor-Grade Project Encyclopedia (PR #48–#54)
> - [x] `v2.5` Studio & OS Polish: Mission Studio `v2.5` Reality Polish + 4-Week Multi-Cycle Manager + Guide (PR #55), `Big Map, Small Bricks` + Green/Yellow/Red 3-Lane `plan-review` (PR #56–#58), `T06.6` Live Path B Stranger-Onboarding (PR #59), and Studio Calm Mirror Bricks 1–3 + Finder `Browse...` picker (PR #60–#61)
> - [x] `v2.4.2` OS + Mission Studio `v2.6`: overnight reliability guards, Inspector-not-Planner calibration, 2-line FYI Triage Receipt, Tri-Lab Zero Ribbon brand + pro starter README, and Studio Real Founder Upgrade (PR #63–#70)
> - [ ] Next: Live Mission Studio Walkthrough #2 across real repos, `T06.8` Remotion explainer video (separate repo), and remaining X launch articles
> - [ ] Post-launch / conditional: Local MCP Bridge, Google Stitch `v3.0` Studio refresh, Swappable Seats & Local Open-Weight Models, Weekly Builder Pain-Point Radar, Mission Studio Pro / Cloud Mobile Bridge (`P000-v2-007`)
>
> *A tick means a file, commit, or command receipt proves it; an empty box is work, not a wish.*

## 9. The Two-Layer Brain & Living Encyclopedia

AI sessions lose accuracy when every prompt carries thousands of lines of mixed history, rules, and notes. Project 000 reduces context drift by capping always-on repository memory and detecting selected stale file references across two strict layers, while generating human-facing documents directly from the working copy of `WORKBOOK.md`.

![The Two-Layer Brain — Lean Layer 1 cap, on-demand Layer 2, and native Word export](assets/diagrams/03-two-layer-brain.png)

*How to read it. Layer 1 stays tiny and loads at the start of every chat. Layer 2 holds deep policies, decisions, skills, and this Project Encyclopedia, loading only when relevant — and compiling cleanly into native Light & Dark Word editions on demand.*

- **Layer 1 · Always-On (`<= 200` lines total):** Six small files read on Message #1 — `AGENTS.md` (roles, gates, OS version), `PROFILE.md` (communication style and focus guardrails), `STATUS.md` (2-sentence coffee brief and scope fence), `TASKS.md` (single active task card), plus thin adapters `GEMINI.md` and `CLAUDE.md`. `project000 check` fails immediately if Layer 1 crosses 200 lines.
- **Layer 2 · On-Demand:** Loaded only when the active job requires it — `WORKBOOK.md` (living Project Encyclopedia), `SECURITY.md` (non-negotiable safety law), `DECISIONS.md` (append-only decision log), `CONSTITUTION.md` (stable mission principles), `presets/document-style/` (Word Premium Style v3.1), and `.agents/skills/` (`model-audit`, `x-craft`).
- **One canonical truth, zero stale Word files:** Nobody edits `.docx` files by hand. Updates go into `WORKBOOK.md` in Git first, then `project000 workbook . --both` builds matching Project Encyclopedia Light (print/sharing) and Dark (`#0E1117` screen reading) `.docx` editions with automatic `*_dark.png` diagram swapping and zero external dependencies.

```bash
# Verify strict v2.2 hygiene and export Light + Dark Word editions from Git
project000 check . --strict
project000 workbook . --both
```

## 10. Risks, Honest Limits & Guards

A credible operating system states its risks and its current limits as plainly as its wins.

| Risk | What Could Go Wrong | Active Guard in Project 000 |
| :--- | :--- | :--- |
| **AI vendors catch up** | A built-in vendor feature replaces part of our workflow glue | Keep Project 000 ultra-thin (zero deps); adopt vendor tools for machinery and own the cross-vendor Zero Layer |
| **Runaway token burn** | Autonomous loops retry endlessly on an unclear brief | Default 2-attempt breaker in `lib/runner.mjs` (`NEEDS_HUMAN`, `--max-rounds` `1–3`), plus 10m `--idle-timeout` and 60m `--step-timeout` process-group watchdogs on supervised steps |
| **Tool or CLI breakage** | Upstream CLI flags (`claude`, `codex`, `gh`, `srt`) change | Modular adapters (`lib/sandbox.mjs`, `lib/runner.mjs`), mock-CLI test suites, and zero external npm deps |
| **Secret or private-data leak** | `.env` or internal notes slip into a public repository | `.gitignore` check, `srt` + SawStop Builder sandbox deny `.env` and credentials, secret-env scrubbing, `init --github` defaults `--private` + scans Git history |
| **Over-process fatigue** | Small obvious fixes get bogged down in ceremony | Adaptive Builder Rule for low-risk steps (explicitly labeled `Self-verified` or routed to Codex Single-Pass Review) |

**Honest limits today (`v2.4.2`):**

- **Single-founder field testing so far:** Every live run, PR, and rollout has been proven by one founder across his own repositories; external open-source contributors have not stress-tested the CLI yet.
- **Local-first cockpit, fixed vendor CLIs:** Mission Studio (`project000 studio`) launches runs and queues with a live progress rail on `127.0.0.1` only, and per-seat model selection works today — but swapping the vendor CLI itself (or running local open-weight models) waits for `v2.4+`.
- **Cross-platform CI vs. local macOS tools:** Core CLI tests (`npm test`) and `project000 workbook` run identically on Linux CI (`ubuntu-latest`) and macOS with zero dependencies, while optional `srt` sandboxing, `project000 ui-check`, and headless Chrome diagram re-rendering assume local developer tooling (Chrome/Chromium for the UI gate). Without `srt`, test commands only run after an explicit `--sandbox none` opt-in.
- **No automated cost-baseline meter yet:** `.handoff/runs.jsonl` captures durations, rounds, and verdicts, but formal before-and-after token savings benchmarks wait for Mission Studio logbook analytics.

## 11. The Opportunity & Roadmap

The fastest-growing segment of software creators is founders, operators, and domain experts who build real products with AI coding crews across multiple vendors — and almost every tool on the market still assumes a full-time staff engineer babysitting raw diffs.

**Four compounding pillars:**
1. **Open-Core Zero Layer CLI (`project-000`):** MIT-licensed, zero-dependency 15-command operating system (`init`, `check`, `doctor`, `plan-review`, `run`, `queue`, `sync`, `logs`, `kaizen`, `workbook`, `studio`, `ui-check`, `whats-new`, `upgrade`, `register`) that anyone can clone and run in 60 seconds.
2. **Investor-Grade Project Encyclopedia:** Compile any authored `WORKBOOK.md` in Git (including your plain-English tech stack and glossary) into calm Light & Dark Word books in one command (`project000 workbook . --both`) — bridging engineering repos and business stakeholders.
3. **Mission Studio (`project000 studio`):** A visual founder cockpit built directly on top of the CLI and `.handoff/runs.jsonl` logbook, giving non-engineers live visibility, Task Cards, a Kaizen tab, and one-click PR access & local sync (with human approval and merge kept separate) — verified by the `project000 ui-check` Real-Eyes gate.
4. **Build-in-Public Playbook & Community:** Real verified shipping receipts, objective 3-LLM Model Audits, and plain-English engineering literacy shared openly in English and Italian.

| Release | Scope & Milestone | Status |
| :--- | :--- | :--- |
| **`v2.0` Core OS & Switchboard** | Two-Layer `< 200`-line brain, `init`/`check`/`run --pr`/`logs`/`sync`, `srt` sandbox, 30-Second Learning Cards | **Complete** (PR #1–#3) |
| **`v2.1` Living Workbooks & Public Kit** | 12-file template, `check --strict`, native zero-dep Word v3.1 `.docx` engine (Cover, TOC, PNGs), MIT license, CI, private `init --github`, 13-Part Master Book | **Complete** (PR #4–#9 · Public Launch) |
| **`v2.2` Overnight Queues & Day-1 Onboarding (`T05`)** | Independent Queue & `logs --failures`, Linked Mission (`--mission-branch`), `project000 doctor` + `ONBOARDING.md`, Gear 1/2/3, verified Codex receipts, SHA-256 tamper logging, Plain-English Coffee Cards, `whats-new` | **Complete** (PR #10–#15, #17–#20) |
| **`v2.3` Mission Studio (`project000 studio`, `T06`)** | Google AI Studio–style Dark/Day local cockpit, Gear 1/2/3 launcher + live 5-step progress rail, Cycles & Weeks + Weekly Review, OS update alerts, Single-Pass Review vocabulary, Release Sync Law | **Complete** (PR #16, #21, #22 · `v2.3.0`) |
| **`v2.3.1` CLI Foundation Hardening (`T06.4`–`T06.5b`)** | Pre-Build Plan Review + 3 Anti-Hypnosis Guardrails, fixed-command `run . --pr` frontmatter, opt-in `upgrade` + 3-Zone model with `<!-- PROJECT-SPECIFIC -->` preservation, concise `whats-new`, forensic tamper hashes, Adaptive Builder rule, Zero-Amnesia Capture Law | **Complete** (PR #23–#26 · `v2.3.1`) |
| **`v2.3.2` Stranger-Proof Onboarding & CLI Polish (`T06.6a`–`T06.6b`)** | `project000 register` repo registry, `sync` OS upgrade nudge, Unified 2-Bullet Flight Card, local-CLI-after-GO rule, plain-English `ONBOARDING.md` (Antigravity first, `~/code/` home, Git vs. GitHub, Path A/B safety), `.gitignore` `FIX` hints, macOS `/tmp` registry guard | **Complete** (`v2.3.2`) |
| **`v2.3.3` Hardened OS, `GPT-6.3 Astra` Default & Studio Safety** | `gpt-6.3-astra` default Plan & Build Reviewer (`auto` opt-out), CLI + Mission Studio hardening from the blind 3-model audit, Tier 2 `--model-build fable` & Tier 3 Milestone Audit nudges, Tony Bui's Evidence-Bearing Renewal Rule in `kaizen` | **Complete** (PR #45–#46 + `v2.3.3` release) |
| **`v2.4.0` SawStop Engine, Real-Eyes & Studio Polish (`T06.7`)** | SawStop Builder native Bash sandbox, 10m idle / 60m step watchdog + Reviewer refusal guard, uncapped `[S0]`/`[S1]` plan review, per-file atomic `upgrade` with default downgrade guard (`--force` override), `project000 ui-check` (15th command), Mission Studio UX polish with Kaizen tab, Upgrade Due banner, and 7 A12 layout/state fixes | **Complete** (PR #48–#51) |
| **`v2.4.1` Opus Builder, 5-Lock Hardening & Project Encyclopedia** | `opus` default Builder, Anti-Tautological Tests gate, Code-First Kaizen, PR #53 Reviewer env/MCP isolation + `.git` tamper guard + fail-closed `--sandbox auto`, Co-Founder Challenge First rule, Investor-Grade Project Encyclopedia (Codex fact-checked + `.docx`), `Big Map, Small Bricks` + Green/Yellow/Red 3-Lane `plan-review`, and `T06.6` live stranger-onboarding | **Complete** (PR #52–#54, #56–#59) |
| **`v2.5` Mission Studio Reality Polish & Calm Mirror** | Decision-First board, 4-Week Multi-Cycle Manager (Weekly/Monthly 28-day reviews), built-in 6-section Guide, cached PR reconciliation, clickable metrics, honest Launch Engine, native macOS Finder `Browse...` picker, 600px split-screen fix + populated `ui-check`, and PR #62 Dual-Gate banner | **Complete** (PR #55, #60–#62) |
| **`v2.4.2` Overnight Reliability, Inspector-not-Planner & Mission Studio `v2.6`** | macOS `caffeinate` sleep guard, `GH_PROMPT_DISABLED=1`, fail-closed `plan-review --max-revise` loop breaker, Inspector-not-Planner calibration, 2-line FYI Triage Receipt, Tri-Lab Zero Ribbon brand + pro starter `project-template/README.md`, and Mission Studio `v2.6` Real Founder Upgrade | **Complete** (PR #63–#70) |
| **Next · Walkthrough & Public Launch** | Live Mission Studio Walkthrough #2 across real repos, `T06.8` Remotion explainer video (separate repo), and remaining X launch articles | **Active** |
| **Post-Launch / Conditional** | Local MCP Bridge, Google Stitch `v3.0` Studio refresh, Guided Spotlight Tour, and (demand-triggered) Swappable Seats / Local Open-Weight Models, Weekly Builder Pain-Point Radar, Mission Studio Pro / Cloud Mobile Bridge (`P000-v2-007`) | **Conditional** |

## 12. Lessons Learned the Hard Way

Every guardrail inside Project 000 exists because something actually broke in real work:

- **Prose rules lose to multi-round pressure:** Asking AIs politely in `AGENTS.md` to "keep diffs small" failed under uncapped review loops. Enforcing Single-Pass Review · Max 2 Attempts (default `--max-rounds` of 2, hard cap 3, plus a read-only Codex seat) in `lib/runner.mjs` stopped uncapped AI slop loops.
- **Instructions and diaries must never share a file:** An early project let standing rules and daily logs live in the same document until it swelled to 7,017 lines. Enforcing an inclusive 200-line Layer 1 cap and stale-path checks via `project000 check` reined in context rot across sessions.
- **Shelf first before building custom walls:** Days were spent hand-crafting custom sandbox wrappers before checking Anthropic's official Sandbox Runtime (`srt`). Checking proven upstream tools first is now a standing design law.
- **Verify tool capabilities before writing them into a brief:** Requiring a desktop "read-only mode" that an app did not actually ship halted an entire review cycle. Now `project000 run` enforces read-only integrity in code with a pre/post tree hash (`REVIEWER_TAMPER`).
- **Name exact files, never "the old files":** Vague cleanup phrasing once cost a freshly created file alongside stale ones. Every brief now names exact target paths and explicit out-of-scope fences.
- **No blind merges — teach in 30 seconds:** Even when tests pass, a founder who cannot explain what just changed loses command of the codebase. The 30-Second Learning Card turned reviewed PRs into a 30-second compounding lesson.
- **Never leave working CLI flags or model slugs in chat memory:** Opening a fresh chat erased which `--model-review` slug worked 12 hours earlier and turned an automated review into guesswork. `project000 run` now logs best-available `model_build` and `model_review` in `.handoff/runs.jsonl`, displays them in `project000 logs`, supports `PROJECT000_MODEL_BUILD` / `PROJECT000_MODEL_REVIEW` defaults, and suggests the last passing reviewer slug (when available and different) on `model_not_found`.
- **Green tests inside a sandbox still need a sharp cross-lab second brain (replicated across two domains):** In a head-to-head read-only A/B benchmark on the same unfixed PR #40 diff, `gpt-6.2-astra` caught **5/5** real bugs in ~1m18s while `gpt-5.6-luna` returned `VERDICT: PASS` (**0/5**). In blind dual-vendor full-repo sweeps (`gpt-6.2-astra` vs. `claude-fable-5-2`, **0 false alarms** from either) across **two completely different repos** — an anonymized multi-lane production ML + live-listener repo and Project 000 itself — BOTH landed on **21 verified catches · 3 BOTH · 11 Astra-only · 7 Fable-only (86% non-overlap)** (`P000-v2-009`), confirming why 3-lab separation (`arXiv:2604.06996`) meaningfully reduces self-preference risk beyond green tests alone.
- **A sharper reviewer still misses things — keep milestone dual-vendor sweeps:** In a blind read-only 3-model benchmark on the same pre-fix commit (`5d67003`), `GPT-6.3 Astra (High)` surfaced **37 findings** (`6m54s`, +12.6% tokens) vs. **14** for `GPT-6.2 Astra` and **10** for `Fable 5.2`, using live read-only repros to catch bugs both missed (the `WORKBOOK.md` inode overwrite risk and Studio's 64 KB `cycles.json` reload wipe) — yet it still missed ~7 earlier catches. So `gpt-6.3-astra` became the default Reviewer, and blind dual-vendor sweeps stay on at every ≥15-commit milestone (`P000-v2-010`).

## 13. Plain-English Tech Stack & Glossary

**Plain-English Tech Stack.** Project 000 is built from a few proven, boring parts on purpose — fewer moving pieces means fewer things that can break or leak.

| Layer | Technology | Plain-English Role & Why We Chose It |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>= 22`, zero npm dependencies | The engine that runs every command, using only built-in parts so nothing downloaded can break or sneak in. |
| **Memory & proof** | Git + SHA-256 fingerprints | Git records every change; SHA-256 tree hashes detect state changes across a covered review snapshot. |
| **Safety fence** | `srt` OS sandbox (Anthropic Sandbox Runtime) + Claude native Bash sandbox | When installed, `srt` fences verification checks/tests with network/credential denylists and secret-env filtering, and enables Claude's native Bash sandbox. Without `srt`, `--sandbox auto` aborts runs with a configured test command before the Builder (requiring `--sandbox none`), while no-test runs proceed on the host. |
| **Real eyes** | Headless Chrome via CDP | An invisible browser that checks desktop/narrow (incl. populated 600px) viewports and Light/Dark themes for console/request errors, horizontal overflow, minimum canvas width, and clipped buttons (with full 7-tab walkthrough on Mission Studio, including its 6-section Guide). |
| **Word books** | Native OOXML + PKZIP `.docx` compiler | Writes real Word files directly from `WORKBOOK.md`, with no Word installation or add-ons required. |
| **AI crew seats** | 3-lab CLIs: Antigravity (Gemini), Claude Code, Codex | Three different AI labs plan, build, and review, so no model grades its own homework. |

**Plain-English Glossary.**

| Term | Plain-English Meaning |
| :--- | :--- |
| **Rubric (Fail-Closed Acceptance Rubric)** | The checklist of what "done" means, required on an approved `plan-review` and tied to the exact brief SHA-256. Loaded automatically by `run` when an eligible matching `APPROVE` card exists; any unmet item must fail review. |
| **Sandbox (`srt`)** | A fenced workbench configured with credential/env path denylists, repo + temp write limits, and network restrictions. Available when `srt` is installed; without it, `--sandbox auto` aborts runs with a configured test command before the Builder (explicit `--sandbox none` permits host tests), while no-test runs proceed on the host. |
| **CLI (Command-Line Interface)** | A tool you drive by typing short commands (like `project000 check .`) instead of clicking buttons. |
| **SHA-256** | A digital fingerprint. Change one letter in a file and the fingerprint changes, so we can detect state changes across reviewed snapshots. |
| **Zero-Dependency** | Project 000 uses only Node.js built-ins — no downloaded packages that could break, go stale, or hide security risks. |
| **CDP (Chrome DevTools Protocol)** | The remote control that lets `project000 ui-check` drive an invisible Chrome browser and read console, page, and request errors. |
| **JSONL** | A logbook file with one record per line (like `.handoff/runs.jsonl`), easy to append to and easy for tools to read. |
| **SawStop Builder** | Named after the table saw that stops on contact: when `srt` is selected, generated Claude settings enable Claude's native OS-sandboxed Bash with configured credential/env denylists, `.git/**` edit/write deny rules, and `scrubbedBuilderEnv()` (scrubbing recognized secret-shaped vars while preserving Claude's own auth/transport vars, non-secret inherited vars, and any `pass_env:` opt-ins). |
| **`BUILDER_GIT_TAMPER`** | Hard stop raised when the Builder changes Git's own settings or hooks during a run; nothing is committed, pushed, or logged as a pass. |
| **`project000 ui-check`** | The Real-Eyes gate: a human-run command whose Chrome navigation and intercepted requests stay on loopback (an optional `--ui-cmd` runs separately on the host), checking desktop/narrow viewports and Light/Dark themes for console/request errors, overflow, canvas width, and clipped buttons. |
| **`S0`–`S3` Severity Rubric** | Four bug levels: `S0` stop-ship (secrets, data loss, unreviewed push), `S1` real bug or broken test, `S2` polish, `S3` far-fetched worry. Only `S0`/`S1` block. **Audit Stopping Law:** at each milestone, one Dual-Vendor Sweep → one consolidation PR → stop and ship — never a third consecutive hardening pass before shipping features. |
| **Zero Layer** | The thin governance layer above AI tools where the human owner sets rules, approves plans, and holds final GO. |
| **Seat** | A fixed role in the crew (Owner, Architect, Builder, Reviewer) with clear duties and hard "Never Does" limits, independent of brand. |
| **Two-Layer Brain** | Splitting repo docs into tiny Always-On files (`<= 200` lines, Layer 1) and deep On-Demand files (Layer 2) to reduce context bloat. |
| **Complete-Prompt Rule** | Every `.handoff/builder.md` brief must be 100% self-contained with exact paths and requirements — zero vague placeholders. |
| **Single-Pass Review · Max 2 Attempts** | The independent cross-vendor reviewer (Codex) audits each diff in one pass and returns `PASS` or concrete blockers; crew policy and CLI default give 2 attempts (`--max-rounds` executable range `1–3`) — no endless nitpick loops. |
| **Release Sync Law** | No milestone release is complete until code/version stamps, docs/Encyclopedia, and public visuals/socials are synced together. |
| **Zero-GitHub / Local-Only Mode** | Omitting `--pr` / `--github` and passing `--no-sync` to `run` / `queue` skips automatic GitHub synchronization and PR publication (AI-provider CLI calls and permitted subprocess network access remain outside that switch; without `--no-sync`, a repo with a GitHub `origin` still fetches first, and without `--pr`, an independent local `queue` stops after its first local PASS while Linked Missions continue). |
| **Hard Circuit Breaker** | Executable code inside `project000 run` that halts retries at `--max-rounds` (default `2`, range `1–3`) and escalates cleanly to `NEEDS_HUMAN`. |
| **`NEEDS_HUMAN`** | Clean escalation state recorded in `.handoff/runs.jsonl` when retries hit the round limit or an eligible stop condition needs a human decision *(specific failures like policy refusals or `WATCHDOG_CLEANUP_FAILED` stop immediately; backwards-compatible with legacy `NEEDS_DAVID` logs)*. |
| **`project000 kaizen`** | Zero-LLM-spend weekly reflection CLI reading `.handoff/runs.jsonl` + `.handoff/plan-reviews.jsonl` to surface job funnels, `Builder → Reviewer` pairing scores, repeated mistakes, and 30-day rule-pruning alerts. |
| **30-Second Learning Card** | Four plain-English lines (*What changed / How it works / Why it matters / Watch out for*) requested from the Builder and embedded in passing PRs when parsed (partial cards fall back to dashes). |
| **`srt` (Sandbox Runtime)** | Anthropic's OS-level sandbox adapter used by `project000 run` for Step 2 verification checks and tests (and paired with Claude's native Bash sandbox settings when selected); without `srt`, `--sandbox auto` aborts runs with a configured test command before the Builder (requiring `--sandbox none`), while no-test runs proceed on the host. |
| **`REVIEWER_TAMPER`** | Hard abort triggered when the covered pre-review and post-review file-tree hash snapshots differ during a read-only Codex review pass. |
| **Watchdogs (`--idle-timeout` / `--step-timeout`)** | Two timers on supervised Builder, check, test, and Reviewer subprocesses: a 10-minute observable-activity timer (`600s`) and a 60-minute hard cap (`3600s`), terminating the process group (`taskkill` on Windows), with unconfirmed cleanup hard-stopping via `WATCHDOG_CLEANUP_FAILED`. |
| **3-LLM Model Audit** | Objective post-task scorecard (`.agents/skills/model-audit/SKILL.md`) catching model drift, bloat, hallucinations, or weak reviews early. |
| **`WORKBOOK.md`** | Living Markdown source of the Project Encyclopedia in Git whose working copy compiles into Light & Dark Word Premium Style v3.1 `.docx` files. |
| **Word Premium Style v3.1** | Locked visual standard (Georgia/Aptos, calm blue/grey callouts, navy tables, zero squiggles, Light & Dark editions). |
| **Switchboard (`project000 run`)** | Zero-dependency CLI orchestrator chaining Builder → `srt` verification → Codex Single-Pass Review → PR creation. |
| **Adaptive Builder Rule** | Allows the owner to authorize the Architect to execute small, obvious low-risk steps directly, explicitly labeled `Self-verified` or routed to Codex for confirmation. |
| **Pre-Build Plan Review** | `project000 plan-review` — a read-only, 1-pass Codex check of the brief before coding under Green/Yellow/Red 3-Lane crew policy (Green skips, Yellow runs 1 pass, Red requires `APPROVE`); lists every genuine `[S0]`/`[S1]` blocker (uncapped, zero `S2`/`S3` nitpicks), prints an advisory dirty-tree `NOTE` or Monolith Split `HINT` (`>= 6` blockers / repeat `REVISE`), and each blocker is triaged `ACCEPT / REJECT / DEFER` by the Architect. |
| **Zero-Amnesia Capture Law** | Anything the owner and Architect lock in chat gets a 1-click GO into `TASKS.md` or `DECISIONS.md` — never left only in chat. |
| **3-Zone Upgrade Model** | `project000 upgrade` refreshes Zone 1 OS rules only (per-file atomic, default downgrade guard with `--force` override, keeping standalone `<!-- PROJECT-SPECIFIC -->` blocks); Zone 2 Project Brain and Zone 3 App Code are never touched. |
| **Test-Tampering Audit** | Explicit Codex review instruction to fail diffs that skip, disable, exclude, or weaken tests, backed by optional deterministic `lock_tests: true` enforcement. |
| **`tamper_before_hash` / `tamper_after_hash`** | Aggregate pre/post tree hashes logged on `REVIEWER_TAMPER` establishing a detected state change during a read-only review (build-review records in `.handoff/runs.jsonl` also log `reviewed_hash: null`; plan-review records in `.handoff/plan-reviews.jsonl` omit `reviewed_hash` and may log a `null` after-hash if post-review snapshotting fails; separate inspection identifies exact changed files). |
| **Mission Studio (`v2.6` Real Founder Upgrade)** | Shipped local visual cockpit (`project000 studio`) layered on top of the CLI and `.handoff/runs.jsonl` logbook — Decision-First Mission Board with actionable `Needs Your Eye` / `Work Parked` cards, Kaizen Health Read, North Star Cycles, with clickable metrics, Gear 1/2/3 launcher, native macOS Finder `Browse...` picker (manual fallback everywhere), 4-Week Cycles & Weekly/Monthly reviews, built-in 6-section Guide, Encyclopedia downloads, Kaizen tab, Upgrade Due banner, and 600px split-screen support. |

---

*Canonical source of truth in Git (`WORKBOOK.md`). Export styled Light & Dark Word (`.docx`) Project Encyclopedia editions anytime with `project000 workbook . --both`. Retired decisions live in `DECISIONS.md`.*
