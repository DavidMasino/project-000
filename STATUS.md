# Project 000 — Current Status

**Last Updated:** 2026-12-07
**Phase:** v2.3.0 live on `main` (`924cdc9`, PR #1–#22) — Foundation-First CLI hardening (`T06.4` `plan-review` → `T06.5` `upgrade` → `T06.7` Mission Studio UX)

## 2-Sentence Coffee Brief
Project 000 v2.3.0 is live on `main`, giving you the full 3-Gear Switchboard CLI and your local Mission Studio cockpit on a globally linked `project000` command. Next up for `v2.3.1`, we are hardening the CLI foundation first — adding read-only Codex Plan Review, fixed-command `run` frontmatter, and opt-in OS upgrades across repos — before polishing Mission Studio and launching publicly.

## Scope Fence
- **In scope now:** `T06.4` CLI Pre-Build Plan Review (`project000 plan-review`) + fixed-command `project000 run` frontmatter support.
- **Next:** `T06.5` Opt-In OS Upgrades (`project000 upgrade`) + Zero-Amnesia Capture Law → `T06.6` Live CLI Onboarding Test → `T06.7` Mission Studio UX Polish → `T06.8` Release Sync & Public Launch.
- **Not now:** `v2.4+` Swappable Seats / Local Open-Weight Models (Ollama / LM Studio), Weekly Pain-Point Radar, MCP diary bridge, Mobile Bridge.

## Ecosystem Map
- **Project 000 (`project000` CLI)** *(Priority #1 Now)* — Open-core, zero-dependency Multi-AI OS (`init`/`check`/`doctor`/`run`/`queue`/`logs`/`sync`/`workbook`/`studio`/`whats-new`).
- **Mission Studio (`project000 studio`)** *(Shipped · `v2.3`)* — Visual founder cockpit that reads and launches the CLI on `127.0.0.1`, backed by the `.handoff/runs.jsonl` logbook.
- **Onboarded Projects** *(Private)* — Independent software and data-research repos powered by the Project 000 OS.
