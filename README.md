# Project 000

Motto: Build systems that build better systems.

Project 000 is David's system for working with AI on large, multi-project builds. Mission Studio and both Atlases are parts of that system. It defines how projects are discovered, challenged, documented, built, reviewed, and improved by a coordinated human + AI team.

This workspace is the canonical working source for the Project 000 operating method. Current phase, acceptance status, open risks, and the next action live in `PROJECT_STATUS.md`; approved decisions live in `DECISIONS.md`; the active task and its gates live in `TASKS.md`; Git state is derived from the logical read-only commands in `AGENTS.md` at the start of each session rather than recorded here. Chats can be fast and flexible, Word and PDF can be useful for review, and future knowledge systems can organize learning across projects, but this workspace is where the working rules live.

## What This Repo Is For

- Preserve the full vision while keeping the first operating kernel small.
- Standardize the minimum files every serious project using Project 000 should have.
- Make the AI team model explicit enough that each agent knows its role.
- Give new projects a reusable starting structure without forcing every project to look identical.
- Capture decisions, risks, status, and security rules in reviewable Markdown.

## How To Use This Repo

1. Read `CONSTITUTION.md` first to understand the stable foundation.
2. Use `PLAYBOOK.md` to run the Project 000 workflow.
3. Use `project-template/` when starting a child project.
4. Keep project-specific truth inside each project repo.
5. Return important lessons from real projects back into Project 000 through decisions and playbook updates.

## Support Directories

- `project-template/`: Standard starting files for child projects.
- `reviews/claude/`, `reviews/chatgpt/`, and `reviews/codex/`: Approved review artifacts worth preserving by reviewer surface.
- `exports/word/` and `exports/pdf/`: Non-canonical review or presentation exports.
- `archive/word-overviews/`: Historical overview artifacts that no longer carry current operating truth.
- [`archive/t007-source-artifacts/`](archive/t007-source-artifacts/): Verified preservation copies of the T007 handoff, approval, and v2/v3 reconciliation packets. Use these copies for current retrieval; P000-0020 in `DECISIONS.md` records their identities and original location. Historical references are preserved, and this archive does not change the frozen execution target or authorize replaying it.

Support directories are used only when an approved artifact belongs there. Empty directories do not need placeholder files merely to survive a future Git baseline.

Project 000 should stay small enough to use daily and strong enough to guide many future projects.
