# Project 000 — Current Status

**Last Updated:** 2026-12-31
**Phase:** `v2.5.0` CLI + Apache 2.0 + `docs/BLUEPRINT.md` + Studio `v3.0` (`S2.1` Board Dismiss/Restore & >14d Stale, 2D Hardware Live Engine + Safeguard Flashes, `S2.3-C` Plain-English Kaizen, `S2.3-B2b` Historical PR Auto-Replay + Risk-Lane Ambient Tint merged through PR #130 on `main @ 5c52733`) · **Hardening FROZEN** · Live queue in `TASKS.md`

## 2-Sentence Coffee Brief
Project 000 ships an Apache-2.0, zero-runtime-dependency 18-command `v2.5.0` CLI plus the compiled Mission Studio `v3.0` cockpit (`studio-ui/` → `lib/studio-assets/`), now featuring server-backed Board Dismiss/Restore with >14-day stale and Past orphan drawers, a 2D hardware Live Engine with real-time safeguard flashes, Historical PR Play/Pause Auto-Replay, subtle Green/Yellow/Red risk-lane ambient tint, and plain-English Weekly Kaizen & Upkeep in Founder View (PRs #115–#130 on `main @ 5c52733`). All onboarded repos (`project-000`, `solquante-intelligence-lab`, `crew-inventory`) are on `v2.5.0` — protecting Crew Inventory's Jan 4 target while `TASKS.md` drives the remaining `P000-v2-019` Studio `v3.0` bricks (Live Engine Part 2 `Adaptive Builder` 4-gear visibility → `S2.2` Mother Hub & IA) and `S3` Whitepaper.

## Scope Fence
- **In scope now:** Remaining `P000-v2-019` Mission Studio `v3.0` bricks (Live Engine Part 2: honest 4-gear `Adaptive Builder` visibility → `S2.2` Mother Hub & IA) → Brick `S3` Bible-grade `WORKBOOK.md` + `.docx` → parallel Lane 3 `project000-web` + `v3.0` public launch (exact order owned exclusively by `TASKS.md`).
- **Next (post-launch `v3.1`):** Narrow `GHOSTS` Right Alarm pilot (`Caught it / Missed it / Couldn't tell`), X-demand telemetry metrics (`build_ms`/`test_ms`/`review_ms` + stop-category breakdown + 10-task 5.5-vs-5.6 replay), and timeboxed half-day 6-case offline synthetic Chronos exam (with hard kill criteria).
- **Not now:** Further CLI/Studio hardening passes (Hardening Freeze active on `lib/runner.mjs`; `6B-2b-2` and append-only `plan-review` cards deferred), autonomous rule-rewriting, 3D showcase before `v3.0` launch, hardware purchases, or paid SaaS before stranger pull.

## Ecosystem Map
- **Project 000 (`project000` CLI)** *(Priority #1 Now)* — Open-core, zero-dependency 18-command Multi-AI OS (`init`/`check`/`doctor`/`plan-review`/`run`/`queue`/`logs`/`kaizen`/`sync`/`workbook`/`studio`/`ui-check`/`whats-new`/`upgrade`/`register`/`map`/`mcp`/`ghost`).
- **Mission Studio (`project000 studio`)** *(v3.0 Cockpit Active · PRs #115–#130)* — Standalone visual founder cockpit on `127.0.0.1` compiled from isolated `studio-ui/` into zero-dep `lib/studio-assets/` with strict CSP, server-side dismissal store (`studio-settings.json`), 2D hardware Live Engine with safeguard flashes, Historical PR Auto-Replay & risk-lane tint, plain-English Kaizen/Upkeep, read-only telemetry joins (`runs.jsonl`, `attempts.jsonl`, `plan-reviews.jsonl`, `.handoff/ghosts/*.json`), and OS-wide wraps.
- **Onboarded Projects** *(Private)* — Independent software and data-research repos powered by the Project 000 OS (Crew Inventory Jan 4 launch protected).
