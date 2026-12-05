# Project 000 — Active Task

## T05.1 · v2.2 Brick 1 — Diagnostic Logbook & Gear 1 Overnight Queue (`project000 queue`)
- **Status:** In Progress (`feat/v2-2-brick-1-overnight-queue`)
- **Owner:** Claude Code (Builder) · Antigravity (Architect) · Codex (1-Round Reviewer) · David (Final GO)
- **Checklist:**
  - [ ] `lib/runner.mjs`: save `issue`, `last_blockers`, `brief`, `queue_id` in `.handoff/runs.jsonl`, export `executeRun`, add `logs --verbose` / `--failures`, show model source in `--dry-run`
  - [ ] `lib/queue.mjs` & `bin/project000.mjs`: Gear 1 `project000 queue` (`.handoff/queue/*.md`, frontmatter, fail-fast pre-flight, `--on-fail stop|stash`, base-branch isolation, Morning Coffee Digest)
  - [ ] `tests/run.test.mjs` & `tests/queue.test.mjs`: deterministic unit & integration tests + `project000 check . --strict` & `npm test` green

## Done
- **T04.3f · Anti-Amnesia Model Logbook, Public-Safety Scrub & Visual README** — merged on `main` at `16e8cc0` (PR #9; repo flipped Public, Launch X Article live).
- **T04.3e · 13-Part Zero Layer v2.1 Master Book, 6 Light/Dark Diagrams & Word Polish** — merged on `main` at `747ec62` (PR #8).
- **T04.3d · Workbook Book Engine Upgrade (Zero Squiggles, Cover + TOC, PNG Diagrams)** — merged on `main` at `f392722` (PR #7).
- **T04.3c · Public GitHub Polish, MIT License, CI & Private `init --github`** — merged on `main` at `5f4f023` (PR #6).
- **T04.3b · `project000 workbook` Zero-Dep Word Premium Style v3.1 Exporter** — merged on `main` at `d2ffb6d` (PR #5).
- **T04.3a · v2.1 Template, `WORKBOOK.md`, Presets & Version-Drift Check** — merged on `main` at `da32ca7` (PR #4).
- **T04.2 · Auto-Sync (`project000 sync`) & Reviewer Error Diagnostics** — merged on `main` at `0c18923` (PR #3).
- **T04.1 · 30-Second PR Learning Card & Big-Repo Hash Cap** — merged on `main` at `ec432ae` (PR #2).
- **T04 · CLI Switchboard v1 (`project000 run`), Sandbox Adapter & Run Logbook** — merged on `main` at `01afe16` (PR #1).
- **T01–T03 · v2.0 Lean OS Reset, Init CLI, `srt` Sandbox & Rollout** — merged (`370807a`–`d94d7c8`).

## Up Next (Not Authorized Yet)
- **T05.2 · v2.2 Brick 2:** Gear 2 Linked Mission (`--mission-branch`) for automatic `A → B → C` chains into 1 clean PR.
- **T05.3 · v2.2 Brick 3:** Day-1 Stranger Onboarding Kit (`project000 doctor`, existing-repo audit/upgrade guide, first-click Antigravity setup).
- **v2.3 Mission Studio (`project000 studio`):** Visual founder cockpit + `--live` streaming.
