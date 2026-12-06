# Project 000 — Active Task

## T06.2 · v2.3 Mission Studio Brick 2 — Gear 1/2/3 Launcher, Cycles & Weeks, OS Update Alerts
- **Status:** In progress — branch `feat/v2-3-studio-brick-2` (Builder done → awaiting Codex Single-Pass Review)
- **Owner:** Antigravity Gemini (Architect) · David (Final GO) · Claude Code (Builder) · Codex (Reviewer · Single-Pass Review · Max 2 Attempts)
- **Goal:** Google AI Studio–style cockpit (matte charcoal / pure-white themes, collapsible rail + inspector) that launches `run` / `queue` from `127.0.0.1` with a live 5-step progress rail.
- **Checklist:**
  - [x] `lib/studio.mjs`: `launch` / `job` / `job/cancel` (argv-only spawn, `shell: false`), `PUT cycles`, `weeklyReview`, `osUpdate`, `hasBuilderBrief`
  - [x] `lib/studio-ui.mjs`: Gear cards + progress rail, Cycles & Weeks (Pull / Roll / done / add), Setup & Updates, 3-LLM Crew
  - [x] `tests/studio.test.mjs`: UI, cycles, weekly review, argv shapes, real Gear 1 dry-run launch + 409
  - [ ] Codex Single-Pass Review → David merge GO

## Next Up (v2.3.0 Release Sync & v2.4 Roadmap)
- **v2.3.0 Release Sync:** Sweep `Single-Pass Review · Max 2 Attempts`, live Mission Studio Day/Dark screenshots, `README.md`, `WORKBOOK.md` (+ `.docx`), `ONBOARDING.md`, and the Release Sync Law across `AGENTS.md`.
- **v2.4+ Roadmap:** Swappable Seats & Local Open-Weight Models (Ollama / LM Studio), Scheduled Weekly Builder Pain-Point Radar, Open-Core Mobile Bridge.

## Done
- **T06.1 · v2.3 Mission Studio Brick 1 — Local Visual Founder Cockpit (`project000 studio`)** — merged on `main` at `64db065` (PR #16); v2.2.1–v2.2.3 polish, templates & `whats-new` OS update alerts via PR #15, #17–#20.
- **T05.3 · v2.2 Brick 3 — Day-1 Onboarding Kit (`project000 doctor`, Smart Architect v2.2 templates, `ONBOARDING.md`)** — branch `feat/v2-2-brick-3-onboarding` (`2dbc2a4`, `ba7a97b`, + onboarding docs).
- **T05.2 · v2.2 Brick 2 — Linked Mission (`--mission-branch`) & Non-Interactive Git Guard** — merged on `main` at `571c585` (PR #12 + docs PR #11 & #13).
- **T05.1 · v2.2 Brick 1 — Diagnostic Logbook & Gear 1 Overnight Queue (`project000 queue`)** — merged on `main` at `4e41ae7` (PR #10).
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
