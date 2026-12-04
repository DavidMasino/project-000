# Project 000 — Active Task

## T04 · CLI Switchboard v1 (`project000 run`) & Run Logbook
- **Status:** In Review (`feat/t04-cli-switchboard`)
- **Owner:** Claude Code (Builder) · Antigravity (Architect) · Codex (1-Round Reviewer) · David (Final GO)
- **Checklist:**
  - [x] `lib/sandbox.mjs`: pluggable OS sandbox adapter (`srt` / `none`, cross-platform ready)
  - [x] `lib/runner.mjs` + `bin/project000.mjs`: `run` relay (`claude` → `srt` checks/tests → `codex exec -s read-only` → optional `--pr`) + `.handoff/runs.jsonl` logbook + `logs`
  - [x] `tests/run.test.mjs`: deterministic mock-runner test suite (`node --test`) + all 14 existing `tests/init.test.mjs` passing
  - [x] `PROFILE.md` (+ template) copy-paste fenced block rule & `README.md` CLI docs updated
  - [ ] Codex 1-round review → PASS
  - [ ] David approves merge to `main`

## Done
- **T03 · Child-Project Rollout (Crew Inventory + Solquante)** — merged on `main` at `d94d7c8`.
- **T02 · Init CLI, `srt` Sandbox, 1-Line Handoffs & `~/code/project-000` Rename** — merged at `5833766`.
- **T01 · v2.0 Lean OS Reset & 3-LLM Stress Test** — merged at `370807a`.

## Up Next (Not Authorized Yet)
- **Solquante Phase 1 Kickoff:** 50-day DuckDB census, `ears-2` swap (~12 Dec), 1h PumpSwap credit check, Wallet Lab Case #001.
- **T05 · Mission Studio (`project000 studio`):** Visual cockpit, Start button, Task Cards, Logbook analytics & draft-only X Craft.
