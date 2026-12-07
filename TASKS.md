# Project 000 — Active Task

## T06.4 · CLI Pre-Build Plan Review (`project000 plan-review`) & Fixed-Command `run` Frontmatter
- **Status:** In progress — drafting brief + running first live Codex Plan Review
- **Owner:** Antigravity Gemini (Architect) · David (Final GO) · Claude Code (Builder) · Codex (Reviewer · Single-Pass Review · Max 2 Attempts)
- **Goal:** Close the Architect blind spot with read-only Codex Plan Review before coding starts, and teach `project000 run` to read `.handoff/builder.md` frontmatter so Gear 1 stays a fixed 1-line command (`project000 run . --pr`).
- **Checklist:**
  - [x] `project000 plan-review [target-dir] [--brief <file>] [--model-review <m>] [--json] [--dry-run]` (100% read-only `codex exec -s read-only`, zero branches/PRs/code edits, 15-Second Plan Check Card printed + saved to `.handoff/plan-review.md` & `.handoff/plan-reviews.jsonl`)
  - [x] `project000 run [target-dir] [--brief <file>]` defaults `--brief` to `.handoff/builder.md` and reads optional YAML frontmatter (`branch`, `title`, `test_cmd`, `max_rounds`, `model_build`, `model_review`) with CLI flags overriding frontmatter
  - [x] Unit + CLI regression tests (`tests/plan-review.test.mjs`, `tests/run.test.mjs`)

## Next Up (Foundation-First Queue)
- **T06.5 · CLI Opt-In OS Upgrades (`project000 upgrade`) & Zero-Amnesia Capture Law:** Opt-in `project000 upgrade [dir] [--dry-run] [--all]` syncing Zone 1 OS rules (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`, PR template) while preserving Project Name & Owner Name and strictly leaving Zone 2 Project Brain & Zone 3 App Code untouched; concise 2–3 bullet latest changelog in `whats-new` (`--all` for older releases); bake **Zero-Amnesia Capture Law** into `AGENTS.md` & `project-template/AGENTS.md`.
- **T06.6 · Live CLI Stranger-Onboarding & Stress Test:** Full Day-1 CLI onboarding test (`doctor` → `ONBOARDING.md` → `init` → `plan-review` → `run`/`queue` → `upgrade` → `workbook`) on an existing legacy repo to harden the CLI foundation end-to-end.
- **T06.7 · Mission Studio `v2.3.1` UX Polish (Cherry on Top):** Fix sidebar collapse CSS glitch (wide Chrome & narrow side-pane), split Main Mission Board (active + unresolved) from History / Archive (+ 1-click Dismiss), full readable card titles & `took 7m 35s` timing, hide raw `reviewer FAIL` traces behind Developer View, and wire 1-click **Upgrade OS Rules** & **Red-Team Plan** UI controls to our proven CLI engines.
- **T06.8 · `v2.3.1` Release Sync Visuals, Word Export & Public Launch:** Document Adaptive Builder, Pre-Build Red-Team Plan Review (+ 3 Anti-Hypnosis Guardrails), `project000 upgrade`, and Zero-Amnesia Capture Law in `README.md`, `ONBOARDING.md`, and `WORKBOOK.md`; swap `1-Round Audit` → `Single-Pass Review` on banners/social cards; add spotless Mission Studio Day & Dark screenshots to `README.md`; export fresh Light & Dark `.docx` books; run a 1-time Cold-Eyes Pre-Launch Roast (fresh blind model) before launch; then publish queued X content: (1) Mirror-Gloss Yacht Varnish + Mission Studio launch post, (2) 3-Gear Automation X Article, and (3) **Pre-Build Red-Team Plan Review (`project000 plan-review`) + 3 Anti-Hypnosis Guardrails** post.

## Next Up (v2.4+ Roadmap)
- Swappable Seats & Local Open-Weight Models (Ollama / LM Studio), Scheduled Weekly Builder Pain-Point Radar, local MCP diary bridge for Mission Studio, Open-Core Remote Mobile Bridge.

## Done
- **T06.3 · v2.3.0 Release Sync — Vocabulary, Mission Studio Polish, Docs, White Paper & Standing Rules** — merged on `main` at `924cdc9` (PR #22).
- **T06.2 · v2.3 Mission Studio Brick 2 — Gear 1/2/3 Launcher, Cycles & Weeks, OS Update Alerts** — merged on `main` at `7a1104b` (PR #21).
- **T06.1 · v2.3 Mission Studio Brick 1 — Local Visual Founder Cockpit (`project000 studio`)** — merged on `main` at `64db065` (PR #16); v2.2.1–v2.2.3 polish, templates & `whats-new` OS update alerts via PR #15, #17–#20.
- **T05.3 · v2.2 Brick 3 — Day-1 Onboarding Kit (`project000 doctor`, Smart Architect v2.2 templates, `ONBOARDING.md`)** — merged on `main` at `7a3089f` (PR #14).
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
