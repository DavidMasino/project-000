# <Project Name> — Operating Rules

**Source of Truth:** This Git repository.
**Final Approver:** David Masino.
**Parent OS:** Project 000 (`AGENTS.md` two-layer model).

## Two-Layer Brain
- **Layer 1 (Always-On):** `AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md` (+ thin adapters `GEMINI.md` / `CLAUDE.md`).
- **Layer 2 (On-Demand):** `SECURITY.md`, `DECISIONS.md`, `README.md`.

## Crew Lanes
- **Architect (Antigravity / Gemini):** Planning, architecture, complete zero-placeholder prompts, Model Audit.
- **Builder (Claude Code):** Implementing approved tasks on a feature branch with test receipts.
- **Reviewer (Codex):** 1-round independent review → crisp PASS / FAIL.
- **Approver (David):** Explicit GO required for writes, commits, pushes, deploys, live servers, and spend.

## Session Start
Declare surface, model (or unavailable), and role, then run:
`pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch`

## Boundaries
- Follow `SECURITY.md` unweakened (zero secrets, human-only purchases, explicit metered spend gate, OS sandboxing).
- Adaptive path, fixed North Star: pivot cleanly only on verified evidence.
- **1-Line Handoffs:** Approved briefs live in gitignored `.handoff/builder.md` and `.handoff/reviewer.md` (or an artifact path) so David triggers seats with one short line instead of giant copy-paste.
