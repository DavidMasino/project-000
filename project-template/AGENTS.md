# <Project Name> — Operating Rules

**OS Version:** v2.1
**Source of Truth:** This Git repository.
**Final Approver:** Human Owner.
**Parent OS:** Project 000 (`AGENTS.md` two-layer model).

## Two-Layer Brain
- **Layer 1 (Always-On):** `AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md` (+ thin adapters `GEMINI.md` / `CLAUDE.md`).
- **Layer 2 (On-Demand):** `SECURITY.md`, `DECISIONS.md`, `WORKBOOK.md`, `README.md`.

## Crew Lanes
- **Architect (Antigravity / Gemini):** Planning, architecture, complete zero-placeholder prompts, Model Audit.
- **Builder (Claude Code):** Implementing approved tasks on a feature branch with real test receipts.
- **Reviewer (Codex):** 1-round independent review → crisp `VERDICT: PASS` / `FAIL`.
- **Approver (Human):** Explicit GO required for writes, commits, pushes, deploys, live servers, and spend.

## Session Start
Declare surface, model (or unavailable), and role, then run:
`pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch`

## Workflow & Automation
- **1-Line Handoffs:** Approved briefs live in gitignored `.handoff/builder.md` and `.handoff/reviewer.md`.
- **Automated Switchboard:** `project000 run --pr` runs Builder → sandboxed `check`/tests → 1-round Codex review → PR with a **30-Second Learning Card** (on `VERDICT: PASS` only).
- **Post-Merge Sync:** Run `project000 sync` after merging a PR to fast-forward `main` and safely prune merged local branches.
- **Human Workbook:** Keep `WORKBOOK.md` current in Git and export styled Word (`.docx`) copies via `project000 workbook`.

## Boundaries
- Follow `SECURITY.md` unweakened (zero secrets, human-only purchases, explicit metered spend gate, OS sandboxing).
- Adaptive path, fixed North Star: pivot cleanly only on verified evidence.
