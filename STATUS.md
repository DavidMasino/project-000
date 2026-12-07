# Project 000 — Current Status

**Last Updated:** 2026-12-07
**Phase:** v2.3.1 Release Sync (`T06.8a`, PR #26) — CLI foundation hardened on `main` (`d2c3dd7`, PR #23–#25)

## 2-Sentence Coffee Brief
Project 000 v2.3.1 hardens the CLI foundation: a read-only pre-build `plan-review`, the fixed one-line `run . --pr`, opt-in `upgrade` that keeps your `<!-- PROJECT-SPECIFIC -->` rules, and forensic tamper hashes on every reviewer-tamper abort — now synced across code, docs, white paper, and diagrams. Next up is a live stranger-onboarding test of the whole CLI, then Mission Studio UX Polish with a Weekly Pattern Reflection learning loop.

## Scope Fence
- **In scope now:** `T06.8a` v2.3.1 Release Sync (versions, `README.md`, `ONBOARDING.md`, `WORKBOOK.md`, diagrams, tests).
- **Next:** `T06.6` Live CLI Stranger-Onboarding Test → `T06.7` Mission Studio UX Polish + Weekly Pattern Reflection → `T06.8` post-merge launch items.
- **Not now:** `v2.4+` Swappable Seats / Local Open-Weight Models (Ollama / LM Studio), Weekly Pain-Point Radar, MCP diary bridge, Mobile Bridge.

## Ecosystem Map
- **Project 000 (`project000` CLI)** *(Priority #1 Now)* — Open-core, zero-dependency Multi-AI OS (`init`/`check`/`doctor`/`plan-review`/`run`/`queue`/`logs`/`sync`/`workbook`/`studio`/`whats-new`/`upgrade`).
- **Mission Studio (`project000 studio`)** *(Shipped · `v2.3`)* — Visual founder cockpit that reads and launches the CLI on `127.0.0.1`, backed by the `.handoff/runs.jsonl` logbook.
- **Onboarded Projects** *(Private)* — Independent software and data-research repos powered by the Project 000 OS.
