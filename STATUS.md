# Project 000 — Current Status

**Last Updated:** 2026-12-08
**Phase:** `v2.3.1` + Smooth Auto-Upgrade Nudge (`1943223`, PRs #23–#30) — CLI foundation hardened (`plan-review`, `upgrade`, `register`, `sync` upgrade nudge, unified chat Flight Card)

## 2-Sentence Coffee Brief
Project 000 v2.3.1 hardens the CLI + chat foundation: read-only pre-build `plan-review`, fixed one-line `run . --pr`, opt-in `upgrade` that preserves `<!-- PROJECT-SPECIFIC -->` rules, `sync` auto-upgrade notices, effortless `project000 register` (`--scan`, `--list`, `--remove`), and forensic tamper hashes. Next up is a live stranger-onboarding test on a fresh external repo (`T06.6`), then Mission Studio UX Polish with Weekly Pattern Reflection (`T06.7`).

## Scope Fence
- **In scope now:** `T06.6` Live CLI Stranger-Onboarding Test (fresh simulated external repo) + small Codex diff-review receipt prompt fix.
- **Next:** `T06.7` Mission Studio UX Polish + Weekly Pattern Reflection (cherry on top) → remaining `T06.8` public launch items.
- **Not now:** `v2.4+` Swappable Seats / Local Open-Weight Models (Ollama / LM Studio), Weekly Pain-Point Radar, MCP diary bridge, Mobile Bridge.

## Ecosystem Map
- **Project 000 (`project000` CLI)** *(Priority #1 Now)* — Open-core, zero-dependency Multi-AI OS (`init`/`check`/`doctor`/`plan-review`/`run`/`queue`/`logs`/`sync`/`workbook`/`studio`/`whats-new`/`upgrade`).
- **Mission Studio (`project000 studio`)** *(Shipped · `v2.3`)* — Visual founder cockpit that reads and launches the CLI on `127.0.0.1`, backed by the `.handoff/runs.jsonl` logbook.
- **Onboarded Projects** *(Private)* — Independent software and data-research repos powered by the Project 000 OS.
