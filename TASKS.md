# Project 000 — Active Task

## T04.3b · project000 workbook Zero-Dep Word Premium Style v3.1 Exporter (Brick 2 of 3)
- **Status:** In Progress (`feat/t04-3b-workbook-export`)
- **Owner:** Claude Code (Builder) · Antigravity (Architect) · Codex (1-Round Reviewer) · David (Final GO)
- **Checklist:**
  - [x] `lib/workbook.mjs`: native zero-dep OOXML `.docx` generator (boxes, tables, checklists, code) + light & dark v3.1 palettes
  - [x] `bin/project000.mjs`: `workbook [target-dir] [--out] [--dark | --both] [--dry-run]` (symlink-safe, lazy import)
  - [x] `tests/workbook.test.mjs`: parser, ZIP/OOXML read-back, dry-run, safety, and real cross-platform export tests
  - [ ] Codex 1-round review → PASS
  - [ ] David approves merge to `main`

## Done
- **T04.3a · v2.1 Template, WORKBOOK.md, Presets & Version-Drift Check** — merged on `main` at `da32ca7` (PR #4).
- **T04.2 · Auto-Sync (`project000 sync`) & Reviewer Error Diagnostics** — merged on `main` at `0c18923` (PR #3).
- **T04.1 · 30-Second PR Learning Card & Big-Repo Hash Cap** — merged on `main` at `ec432ae` (PR #2).
- **T04 · CLI Switchboard v1 (`project000 run`), Sandbox Adapter & Run Logbook** — merged on `main` at `01afe16` (PR #1).
- **T03 · Child-Project Rollout (Crew Inventory + Solquante)** — merged on `main` at `d94d7c8`.
- **T02 · Init CLI, `srt` Sandbox, 1-Line Handoffs & `~/code/project-000` Rename** — merged at `5833766`.
- **T01 · v2.0 Lean OS Reset & 3-LLM Stress Test** — merged at `370807a`.

## Up Next (Not Authorized Yet)
- **T04.3c (Brick 3):** Public-ready GitHub polish (`banner.svg`, `README.md`, `LICENSE`, CI workflow) + `project000 init --github` (private by default).
- **Solquante Phase 1 & v2.1 Upgrade** · **T05 Mission Studio (`project000 studio`)**.
