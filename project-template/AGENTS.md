# <Project Name> — Operating Rules

**OS Version:** v2.2
**OS Revision:** 2.5.0
**Source of Truth:** This Git repository.
**Final Approver:** Human Owner.
**Parent OS:** Project 000 (`AGENTS.md` two-layer model).

## Two-Layer Brain
- **Layer 1 (Always-On):** `AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md` (+ thin adapters `GEMINI.md` / `CLAUDE.md`).
- **Layer 2 (On-Demand):** `SECURITY.md`, `DECISIONS.md`, `WORKBOOK.md`, `README.md`.

## Crew Lanes
- **Architect (Antigravity / Gemini):** Planning, architecture, complete zero-placeholder prompts, Model Audit.
- **Builder (Claude Code):** Implementing approved tasks on a feature branch with real test receipts.
- **Reviewer (Codex):** Single-Pass Build Review · Max 2 Attempts → crisp `VERDICT: PASS` / `FAIL`.
- **Approver (Human):** Explicit GO required for writes, commits, pushes, deploys, live servers, and spend.
- *Adaptive Builder:* For small, obvious low-risk steps, the owner may explicitly authorize the Architect to execute directly; verification is labeled `Self-verified (no independent review)` or routed to Codex.

## Session Start
Declare surface, model (or unavailable), and role, then run:
`pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch`
If `project000 check` or `project000 doctor` prints an OS update notice, flag it to the owner on Message #1. Never interrupt an in-flight PR; at the very next clean `main` slot (before starting any new feature), run `project000 whats-new .` → `project000 upgrade . --dry-run` → `project000 upgrade . --commit` (with owner GO — updates and commits Zone 1 rule files permanently; never stash an OS upgrade).

## Workflow & Automation
- **1-Line Handoffs:** Approved briefs live in gitignored `.handoff/builder.md` (single run) or `.handoff/queue/*.md` (multi-step runs).
- **3 Execution Modes (Architect recommends the best fit before each job):**
  1. **Single Run (`project000 run . --pr`):** One focused task or quick fix; the fixed command reads brief frontmatter (branch, title, test_cmd, ...) from `.handoff/builder.md`.
  2. **Independent Queue (`project000 queue . --pr --on-fail stash`):** 2–5 unrelated tasks while you work or sleep → separate PRs + Morning Coffee Digest.
  3. **Linked Mission (`project000 queue . --mission-branch feat/... --pr`):** 2–5 dependent steps (`A → B → C`) auto-rolling on 1 feature branch into 1 combined PR; stops cleanly on any fail.
- **Pre-Build Plan Review (`project000 plan-review`):** Risk-gated by 3 Lanes — **Green** (docs/copy/small UI/1–2 simple files: skip `plan-review`), **Yellow** (multi-file feature or new seam: fast 1-pass check), **Red** (quant/ML math, temporal cutoffs, live money, security/sandbox, data migrations: strict `APPROVE` required) — 1 pass only, uncapped genuine `[S0]`/`[S1]` blockers (0 `S2`/`S3` nitpicks), with a `Brief SHA-256`-bound Fail-Closed Rubric (loads only on `VERDICT: APPROVE` + same branch + same brief; `plan-review --branch` and Gear 3 `queue --mission-branch` share the `Brief SHA-256` rubric automatically); the Reviewer is strictly an **Inspector (never Planner)** — it keeps every `[S0]`/`[S1]` defect category but keeps optional polish out of both `REVISE` blockers and the fail-closed `ACCEPTANCE_CRITERIA` rubric; the Architect auto-triages purely mechanical plumbing fixes inside approved scope (`ACCEPT / REJECT / DEFER`, zero extra Owner click, printing a 2-line FYI Triage Receipt) and ALWAYS pauses for Owner GO on scope, architecture, security, UX, or cost changes before any code is written; hard cap **max 1 re-check** (Architect passes `--max-revise 2`, distinct from the CLI/Studio default ceiling of `3`; never chase Pass 3+).
- **Big Map, Small Bricks (10% Compass · 90% Narrow):** Zoom out briefly once for the high-altitude Compass (North Star, Domino order, handoff seams); keep every Plan, Research question, Audit, and PR narrow (1 engine / 1 clock / 1 verifiable seam per brick). If `plan-review` piles up cross-system blockers or repeats `REVISE`, split into smaller bricks (and use Gear 2/3 `project000 queue`) instead of patching a monolith.
- **Cross-Brick Seam Gate & E2E Honesty Law:** Whenever 3+ narrow bricks assemble into a Red-lane pipeline or live run/experiment, the Architect MUST proactively trigger a read-only cross-brick Codex seam audit (adapters, shared schemas/cutoffs, boundaries) BEFORE running — never waiting for the owner to ask; never stamp `STATUS.md` as `DONE` or `READY TO RUN` until an input-shape-to-output smoke test passes (label it `Cores merged · E2E wiring pending` until wired).
- **3-Line Neighbor Seam & Invariant Check:** Every risky brief and review names (1) callers/consumers 1 hop away, (2) the invariant / leakage boundary that must hold, and (3) the seam proof (the test or command that exercises it).
- **`S0`–`S3` Severity Rubric & Audit Stopping Law:** `S0` stop-ship (secrets, unreviewed push, silent data loss, temporal leakage) · `S1` real bug / broken seam / weakened tests · `S2` polish · `S3` sci-fi paranoia. Per-PR Max 2 Attempts block on `S0`/`S1` only; Milestone Dual-Vendor Sweep → 1 consolidation PR → STOP & SHIP — never a 3rd consecutive hardening pass without shipping features; Red-lane Milestone Audits targeting a constrained VM or large offline dataset include a lightweight Peak-RAM / Scale Gate (e.g., `tracemalloc` or a synthetic batch-size smoke check) so cross-module memory spikes fail before live runs.
- Every run: Builder → sandboxed `check`/tests (with watchdog) → Codex Single-Pass Build Review (Max 2 Attempts) → PR with a **2-Layer PR Learning Card** (on `VERDICT: PASS` only): top always visible = pure plain-English **30-Second Learning Card** (zero function names, file paths, or CLI flags; never bare `#1`/`#2`/`#3` auto-links) + Verification Receipts; bottom = collapsible `<details><summary>Technical Spec & File Map (for engineers & AI)</summary>` drawer.
- **Diagnostics, Sync & Setup:** Run `project000 logs --failures` for saved blockers, `project000 kaizen` for weekly model/mistake reflection, `project000 doctor` to verify tools, `project000 map` for code context, `project000 mcp` for a read-only AI-tool bridge, `project000 sync` after merges, and `project000 workbook --both` for Word `.docx` exports.

## Boundaries
- Follow `SECURITY.md` unweakened (zero secrets, human-only purchases, explicit metered spend gate, OS sandboxing).
- Adaptive path, fixed North Star: pivot cleanly only on verified evidence.
- **Project-Specific Rules (Auto-Wrapped):** Whenever the owner asks to add a repo-specific rule to any Zone 1 file (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`), the Architect/Builder MUST place it inside `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->` (each marker on its own line) automatically so `project000 upgrade` always preserves it — never expect the human to remember the tags.
- **Zero-Amnesia Capture Law:** Whenever the owner and Architect lock an idea, UX fix, rule change, or roadmap item in chat, immediately offer a 1-click GO to log it into `TASKS.md` or `DECISIONS.md` — never leave agreed plans living only in chat.
- **Release Sync Law:** No milestone release is complete until code/version stamps, docs/Workbook, and public visuals/socials are synced together.
- **OS Upgrade Priority & Active-Use Law:** Never postpone an OS upgrade past the next clean `main` window, and actively use newly upgraded OS tools (e.g. `project000 plan-review` before coding risky or rule-design briefs) instead of leaving them idle.
- **Personal Repo Extensions & Buffered Gardening:** Domain-specific Layer 2 ledgers (such as RESULTS.md), custom PROJECT-SPECIFIC rule blocks, and repo-owned `test_cmd` verifiers stay repo-owned and are never overwritten by `project000 upgrade`; park non-urgent friction notes in `.handoff/garden.md` during the week and fix their shared root causes together in Weekly Kaizen (`project000 kaizen`).

<!-- PROJECT-SPECIFIC -->
<!-- Repo-specific rules go here — project000 upgrade always preserves this block -->
<!-- /PROJECT-SPECIFIC -->
