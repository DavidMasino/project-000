# <Project Name> — Operating Rules

**OS Version:** v2.2
**OS Revision:** 2.3.0
**Source of Truth:** This Git repository.
**Final Approver:** Human Owner.
**Parent OS:** Project 000 (`AGENTS.md` two-layer model).

## Two-Layer Brain
- **Layer 1 (Always-On):** `AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md` (+ thin adapters `GEMINI.md` / `CLAUDE.md`).
- **Layer 2 (On-Demand):** `SECURITY.md`, `DECISIONS.md`, `WORKBOOK.md`, `README.md`.

## Crew Lanes
- **Architect (Antigravity / Gemini):** Planning, architecture, complete zero-placeholder prompts, Model Audit.
- **Builder (Claude Code):** Implementing approved tasks on a feature branch with real test receipts.
- **Reviewer (Codex):** Single-Pass Review · Max 2 Attempts → crisp `VERDICT: PASS` / `FAIL`.
- **Approver (Human):** Explicit GO required for writes, commits, pushes, deploys, live servers, and spend.

## Session Start
Declare surface, model (or unavailable), and role, then run:
`pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch`
If `project000 check` or `project000 doctor` prints an OS update notice, flag it to the owner on Message #1 so they can review `project000 whats-new .`.

## Workflow & Automation
- **1-Line Handoffs:** Approved briefs live in gitignored `.handoff/builder.md` (single run) or `.handoff/queue/*.md` (multi-step runs).
- **3 Execution Modes (Architect recommends the best fit before each job):**
  1. **Single Run (`project000 run . --pr`):** One focused task or quick fix.
  2. **Independent Queue (`project000 queue . --pr --on-fail stash`):** 2–5 unrelated tasks while you work or sleep → separate PRs + Morning Coffee Digest.
  3. **Linked Mission (`project000 queue . --mission-branch feat/... --pr`):** 2–5 dependent steps (`A → B → C`) auto-rolling on 1 feature branch into 1 combined PR; stops cleanly on any fail.
- Every run: Builder → sandboxed `check`/tests → Codex Single-Pass Review (Max 2 Attempts) → PR with a **30-Second Learning Card** (on `VERDICT: PASS` only).
- **Diagnostics, Sync & Setup:** Run `project000 logs --failures` to read saved blockers off disk (zero Terminal copy-paste), `project000 doctor` to verify tools, `project000 sync` after merges, and `project000 workbook --both` for Word `.docx` exports.

## Boundaries
- Follow `SECURITY.md` unweakened (zero secrets, human-only purchases, explicit metered spend gate, OS sandboxing).
- Adaptive path, fixed North Star: pivot cleanly only on verified evidence.
- **Release Sync Law:** No milestone release is complete until code/version stamps, docs/Workbook, and public visuals/socials are synced together.
