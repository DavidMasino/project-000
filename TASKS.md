# Project 000 — Active Task

## T04.2 · Auto-Sync (project000 sync) & Reviewer Error Diagnostics
- **Status:** In Review (`feat/t04-2-auto-sync`)
- **Owner:** Claude Code (Builder) · Antigravity (Architect) · Codex (1-Round Reviewer) · David (Final GO)
- **Checklist:**
  - [x] `project000 sync [target-dir] [--no-prune]`: fetch origin, ff-only `main`/`master`, safe `git branch -d` of merged branches
  - [x] `project000 run`: auto-fast-forward `main` from `origin` before creating a fresh branch on a clean tree (`--no-sync` to skip)
  - [x] Reviewer errors surface the real `codex` error line in `ISSUE` (benign cache warnings skipped)
  - [x] `tests/run.test.mjs`: sync, run auto-sync / `--no-sync`, and reviewer-diagnostics tests
  - [ ] Codex 1-round review → PASS
  - [ ] David approves merge to `main`

## Done
- **T04.1 · 30-Second PR Learning Card & Big-Repo Hash Cap** — merged on `main` at `ec432ae` (PR #2).
- **T04 · CLI Switchboard v1 (project000 run), Sandbox Adapter & Run Logbook** — merged on `main` at `01afe16` (PR #1).
- **T03 · Child-Project Rollout (Crew Inventory + Solquante)** — merged on `main` at `d94d7c8`.
- **T02 · Init CLI, `srt` Sandbox, 1-Line Handoffs & `~/code/project-000` Rename** — merged at `5833766`.
- **T01 · v2.0 Lean OS Reset & 3-LLM Stress Test** — merged at `370807a`.

## Up Next (Not Authorized Yet)
- **Solquante Phase 1 Kickoff:** 50-day DuckDB census, `ears-2` swap (~12 Dec), 1h PumpSwap credit check, Wallet Lab Case #001.
- **T05 · Mission Studio (`project000 studio`):** Visual cockpit, Start button, Task Cards, Logbook analytics & draft-only X Craft.
