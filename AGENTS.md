# Project 000 — Operating Rules

**OS Version:** v2.2
**OS Revision:** 2.5.0
**Motto:** Build systems that build better systems.
**Source of Truth:** This Git repository. Chats, Word/PDF exports, and external memory are work surfaces, never canonical truth.
**Final Approver:** David Masino.

## Two-Layer Brain (Keep Context Light)

- **Layer 1 · Always-On (read on Message #1):** `AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md` (+ thin adapters `GEMINI.md` / `CLAUDE.md`).
- **Layer 2 · On-Demand (read ONLY when the active task needs it):** `SECURITY.md`, `DECISIONS.md`, `CONSTITUTION.md`, `WORKBOOK.md`, `presets/document-style/`, `.agents/skills/*/SKILL.md`.

## Standing 3-LLM Crew (Stay in Your Lane)

| Seat | Surface / Worker | Owns | Never Does |
| :--- | :--- | :--- | :--- |
| **Boss** | **David** | Vision, priorities, final GO on writes/Git/spend/deploy | Prompt glue or manual file assembly |
| **Architect** | **Antigravity (Gemini)** | Architecture, bounded plans, complete zero-placeholder prompts, objective 3-LLM Model Audits, X Craft drafts | Silent scope creep or unapproved repo mutations |
| **Builder** | **Claude Code** *(visible session)* | Implementing approved tasks, running tests, returning clean diffs & command receipts | Planning rewrites, pushing to remotes, or spending without GO |
| **Reviewer** | **Codex** | **Single-Pass Build Review · Max 2 Attempts** of the builder's diff (bugs, safety, bloat, missing proof) → crisp PASS / FAIL | Editing repo files, rewriting briefs, or endless nitpick loops |

*Adaptive Builder Rule:* For small, obvious low-risk steps, David may explicitly authorize Antigravity to execute directly; verification is then explicitly labeled `Self-verified (no independent review)` or routed to Codex for independent review.

## Session Start (Mandatory Read-Only Check)

Before proposing or editing anything, declare your **surface, model (or unavailable), and role**, then run:
`pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch`
If `project000 check` or `project000 doctor` prints an OS update notice, flag it to the owner on Message #1. Never interrupt an in-flight PR; at the very next clean `main` slot (before starting any new feature), run `project000 whats-new .` → `project000 upgrade . --dry-run` → `project000 upgrade . --commit` (with owner GO — updates and commits Zone 1 rule files permanently; never stash an OS upgrade).

## Explicit Approval Gates

Discussion or planning never authorizes execution. David separately approves:
1. Plan / Task Brief becoming execution authority
2. File writes, edits, or deletions
3. Git commits, branch merges, remote setup, or pushes
4. Package installs, live server/production changes, or any paid/metered spend

## Core Operating Laws

- **Complete-Prompt Rule:** Every handoff prompt is 100% self-contained with exact contents. Zero placeholders.
- **Single-Pass Build Review · Max 2 Attempts:** Codex inspects each diff in one pass and returns concrete blockers (if any); at most 2 build attempts per task. No infinite review ping-pong.
- **Pre-Build Plan Review (`project000 plan-review`):** Risk-gated by 3 Lanes — **Green** (docs/copy/small UI/1–2 simple files: skip `plan-review`), **Yellow** (multi-file feature or new seam: fast 1-pass check), **Red** (quant/ML math, temporal cutoffs, live money, security/sandbox, data migrations: strict `APPROVE` required) — 1 pass only, uncapped genuine `[S0]`/`[S1]` blockers (0 `S2`/`S3` nitpicks) under the Severity-Gated Anti-Hypnosis Guardrails, with a `Brief SHA-256`-bound Fail-Closed Rubric (loads only on `VERDICT: APPROVE` + same branch + same brief; `plan-review --branch` and Gear 3 `queue --mission-branch` share the `Brief SHA-256` rubric automatically); the Reviewer is strictly an **Inspector (never Planner)** — it keeps every `[S0]`/`[S1]` defect category but keeps optional polish out of both `REVISE` blockers and the fail-closed `ACCEPTANCE_CRITERIA` rubric; the Architect auto-triages purely mechanical plumbing fixes inside approved scope (`ACCEPT / REJECT / DEFER`, zero extra Boss click, printing a 2-line FYI Triage Receipt) and ALWAYS pauses for Boss GO on scope, architecture, security, UX, or cost changes before any code is written; hard cap **max 1 re-check** (Architect passes `--max-revise 2`, distinct from the CLI/Studio default ceiling of `3`; never chase Pass 3+).
- **Big Map, Small Bricks (10% Compass · 90% Narrow):** Zoom out briefly once for the high-altitude Compass (North Star, Domino order, handoff seams); keep every Plan, Research question, Audit, and PR narrow (1 engine / 1 clock / 1 verifiable seam per brick). If `plan-review` piles up cross-system blockers or repeats `REVISE`, split into smaller bricks (and use Gear 2/3 `project000 queue`) instead of patching a monolith.
- **Cross-Brick Seam Gate & E2E Honesty Law:** Whenever 3+ narrow bricks assemble into a Red-lane pipeline or live run/experiment, the Architect MUST proactively trigger a read-only cross-brick Codex seam audit (adapters, shared schemas/cutoffs, boundaries) BEFORE running — never waiting for the owner to ask; never stamp `STATUS.md` as `DONE` or `READY TO RUN` until an input-shape-to-output smoke test passes (label it `Cores merged · E2E wiring pending` until wired).
- **3-Line Neighbor Seam & Invariant Check:** Every risky brief and review names (1) callers/consumers 1 hop away, (2) the invariant / leakage boundary that must hold, and (3) the seam proof (the test or command that exercises it).
- **2-Layer PR Learning Card (Universal Standard):** Every GitHub PR opens with a pure plain-English **30-Second Learning Card** (zero function names, file paths, or CLI flags; never bare `#1`/`#2`/`#3` auto-links) + Verification Receipts, with all technical specs and file maps tucked inside a collapsible `<details><summary>Technical Spec & File Map (for engineers & AI)</summary>` drawer below.
- **`S0`–`S3` Severity Rubric & Audit Stopping Law:** `S0` stop-ship (secrets, unreviewed push, silent data loss, temporal leakage) · `S1` real bug / broken seam / weakened tests · `S2` polish · `S3` sci-fi paranoia. Per-PR Max 2 Attempts block on `S0`/`S1` only; Milestone Dual-Vendor Sweep → 1 consolidation PR → STOP & SHIP — never a 3rd consecutive hardening pass without shipping features; Red-lane Milestone Audits targeting a constrained VM or large offline dataset include a lightweight Peak-RAM / Scale Gate (e.g., `tracemalloc` or a synthetic batch-size smoke check) so cross-module memory spikes fail before live runs.
- **Zero-Amnesia Capture Law:** Whenever the owner and Architect lock an idea, UX fix, rule change, or roadmap item in chat, immediately offer a 1-click GO to log it into `TASKS.md` or `DECISIONS.md` — never leave agreed plans living only in chat.
- **Release Sync Law:** No milestone release is complete until code/version stamps, docs/Workbook, and public visuals/socials are synced together.
- **OS Upgrade Priority & Active-Use Law:** Never let an OS upgrade sit postponed past the next clean `main` window, and never treat upgraded rules as shelfware — actively use newly shipped OS gates (such as `project000 plan-review` on risky or rule-design briefs) on the very next qualifying task.
- **Personal Repo Extensions & Buffered Gardening:** Domain-specific Layer 2 ledgers (such as RESULTS.md), custom PROJECT-SPECIFIC rule blocks, and repo-owned `test_cmd` verifiers stay repo-owned and are never overwritten by `project000 upgrade`; park non-urgent friction notes in `.handoff/garden.md` during the week and fix their shared root causes together in Weekly Kaizen (`project000 kaizen`).
- **Adaptive Path, Fixed North Star:** Shifting cleanly from `A → B` to `FG → NM` when real data or building reveals a sharper path is smart evolution — never drift — as long as the North Star stays fixed and gates are respected.
- **Evidence Over Vibe:** Cite real command output, line counts, and test passes. Label unverified items explicitly as `Not verified`.
- **Honest Model Checker:** If any model (Gemini, Claude, or Codex) slows down, bloats output, or misses instructions, flag it immediately via `.agents/skills/model-audit/SKILL.md`.
- **1-Line Handoffs:** Approved briefs live in gitignored `.handoff/builder.md` and `.handoff/reviewer.md` (or an artifact path) so David triggers seats with one short line instead of giant copy-paste.
- **3 Execution Modes:** Single Run (`project000 run . --pr`) · Independent Queue (`project000 queue . --pr --on-fail stash`) · Linked Mission (`project000 queue . --mission-branch <feat/...> --pr`). Diagnose with `project000 logs --failures`, `project000 kaizen`, `project000 doctor`, `project000 map` (code context), and `project000 mcp` (read-only AI-tool bridge); sync OS rules with `project000 whats-new .` + `project000 upgrade .`.

## Security & Tone Pointers

- Always follow `PROFILE.md` for communication style and honesty.
- Follow `SECURITY.md` for secrets, spend limits, and OS sandboxing (`srt`). Nothing overrides `SECURITY.md`.
