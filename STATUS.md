# Project 000 — Current Status

**Last Updated:** 2026-12-06
**Phase:** v2.2 Brick 1 Live (`4e41ae7`, PR #10 merged) — Building v2.2 Brick 2 (`T05.2` Linked Mission)

## 2-Sentence Coffee Brief
Project 000 v2.2 Brick 1 is live on `main` (`4e41ae7`): diagnostic `.handoff/runs.jsonl` (`logs --verbose`/`--failures`) and the Gear 1 Overnight Queue (`project000 queue`) on top of the `srt`-sandboxed Switchboard, Learning Cards, `project000 sync`, and the anti-amnesia model logbook. Now building **v2.2 Brick 2 (`T05.2`)**: Linked Mission (`queue --mission-branch`) that chains dependent briefs into ONE branch + ONE combined PR, plus a non-interactive Git guard (`GIT_TERMINAL_PROMPT=0` + `gh auth setup-git` hint).

## Scope Fence
- **In scope now:** `T05.2` Linked Mission `--mission-branch` & non-interactive git guard.
- **Not now:** `T05.3` Day-1 Onboarding Kit (`project000 doctor` + `ONBOARDING.md`) & `v2.3` Mission Studio.

## Ecosystem Map
- **Project 000 (`project000` CLI)** *(Priority #1 Now)* — Open-core, zero-dependency Multi-AI OS (`init`/`check`/`run`/`queue`/`logs`/`sync`/`workbook`).
- **Mission Studio (`project000 studio`)** *(Planned · `v2.3`)* — Visual founder cockpit layered on top of the CLI and `.handoff/runs.jsonl` logbook.
- **Onboarded Projects** *(Private)* — Independent software and data-research repos powered by the Project 000 OS.
