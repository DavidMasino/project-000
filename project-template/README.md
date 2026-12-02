# [PROJECT NAME]

[ONE-SENTENCE DESCRIPTION OF THE PROJECT AND THE VALUE IT SHOULD CREATE.]

## Purpose

- Problem: `[WHAT PROBLEM DOES THIS PROJECT SOLVE?]`
- Intended user: `[WHO IS IT FOR?]`
- Smallest useful outcome: `[WHAT IS THE FIRST OPERATING VERSION?]`
- Current stage: `[DISCOVERY / PLANNING / BUILD / REVIEW / OPERATIONS]`
- Final approval: David.

## Start Here

1. Read `AGENTS.md` for the shared human-AI operating contract.
2. Read `PROJECT_STATUS.md` for the current truth and next gate.
3. Read `TASKS.md` for the active task, assigned roles, scope, and approvals.
4. Read `SECURITY.md` before secret-adjacent, wallet, production, or destructive work.
5. Check `DECISIONS.md` before changing an established direction.

## How We Work

- Chats are work surfaces; this repo is the durable source of truth.
- David selects the primary builder and independent reviewer task by task.
- The builder works inside the approved scope and returns evidence.
- The reviewer checks independently and does not edit by default.
- David gives final approval. Commit, push, and deployment are separate gates.
- Meaningful work returns reusable lessons to Project 000.

## Canonical Working Files

| File | Purpose |
| --- | --- |
| `README.md` | Project identity, purpose, and operating entry point. |
| `AGENTS.md` | Canonical shared rules for AI agents. |
| `CLAUDE.md` | Thin Claude Code adapter importing `AGENTS.md`. |
| `PROJECT_STATUS.md` | Current phase, focus, last decision, next action, and risks. |
| `TASKS.md` | Active task state, roles, evidence, findings, and approval gates. |
| `DECISIONS.md` | Append-only project decision log. |
| `SECURITY.md` | Project security boundaries and secret-handling rules. |

This README is the canonical home for adoption mapping. If an established project already has equivalent files, record the mapping here instead of creating duplicate sources of truth.

## Project Commands

- Setup: `[COMMAND OR NOT YET DEFINED]`
- Targeted verification: `[COMMAND OR NOT YET DEFINED]`
- Full relevant verification: `[COMMAND OR NOT YET DEFINED]`
- Run locally: `[COMMAND OR NOT YET DEFINED]`

Commands that install dependencies, change durable state, access production, or trigger a release still require the approvals defined in `AGENTS.md`.

## Boundaries

- In scope now: `[CURRENT APPROVED BOUNDARY]`
- Not in scope yet: `[DEFERRED WORK]`
- Known risks: `[CURRENT RISKS]`
- External systems or deployment branches: `[SYSTEMS / BRANCHES / NONE]`
