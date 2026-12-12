# Project 000 — Active Task

## T06.6 · Live CLI Stranger-Onboarding & Stress Test (Path B on Hardened `v2.3.3`)
- **Status:** Active — starts right after the `v2.3.3` Full Release Sync merges
- **Owner:** Antigravity Gemini (Architect) · David (Final GO) · Claude Code (Builder) · Codex `gpt-6.3-astra` (Reviewer · Single-Pass Build Review · Max 2 Attempts)
- **Goal:** Live Path B Day-1 test following `ONBOARDING.md` (`doctor` → tidy `~/code/` → read-only audit → `.gitignore` first → `init` → `register` → `plan-review` → `run`/`queue` → `kaizen` → `sync` → `upgrade` → `workbook`) on a safe copy of an external repo, ending with `project000 check . --strict` → PASS.

## Next Up (Foundation-First Queue)
- **T06.7 · Mission Studio UX Polish + Kaizen Dashboard:** Fix sidebar collapse CSS glitch (wide Chrome & narrow side-pane), split Main Mission Board (active + unresolved) from History / Archive (+ 1-click Dismiss), full readable card titles & timing, hide raw `reviewer FAIL` traces behind Developer View, wire 1-click **Upgrade OS Rules**, **Red-Team Plan**, and **`project000 kaizen` Weekly Reflection**, include before/after UI PR screenshots (`P000-v2-008`), and add a persistent **"Upgrade Due"** banner.
- **T06.8 · Release Sync & Public Launch:**
  - [x] Export fresh Light & Dark Word `.docx` (`project000 workbook . --both`) & GitHub Social Preview uploaded
  - [x] Published: Pre-Build Plan Review (`project000 plan-review`) + 3 Anti-Hypnosis Guardrails X Article
  - [ ] Add spotless Mission Studio Day & Dark screenshots to `README.md` (after `T06.7`)
  - [ ] Run `project000 upgrade --all` across registered repos
  - [ ] Publish 3-Article X Series (with creative Dan Koe / Dean Cohen–style editorial covers): (1) *"86% Non-Overlapping Bugs Across 2 Repos (0 False Alarms)"* + 3-Gear Model Routing, (2) *"Zero-Token Weekly Kaizen & 80/20 Last Mile"*, (3) *"Hardening a Multi-AI OS + Mission Studio Launch"*

## Next Up (v2.4+ Roadmap · Default-Cut Rule: Survival Costs an Action, Not Inertia)
- **Optional `project000 audit` (Automated Milestone Dual-Vendor Sweep: Astra + Fable 5.2 in parallel):** *Revisit when `T06.8` public launch ships (double-replicated `21 / 86%` non-overlap already proved value).*
- **Bi-Weekly Lab Radar (`/schedule` check of Anthropic/OpenAI/Google official changelogs + `srt`):** *Revisit when `T06.6` finishes so major model/CLI changes trigger blind A/B tests early.*
- **Swappable Seats & Local Open-Weight Models (Ollama / LM Studio):** *Revisit when an external user requests non-Claude/Codex CLIs or local open-weight models match Opus 5.5 / Astra on our Kaizen scorecard.*
- **Parallel Gear 2 via Git worktrees (max 2 lanes + scope-overlap guard, `arXiv:2604.03551`):** *Revisit when sequential overnight `project000 queue` durations exceed 30 minutes across 4+ independent briefs.*
- **1-tap `Merge & Sync`, `REVIEW.md` auto-load & local MCP diary bridge:** *Revisit when `T06.7` Mission Studio UX polish is merged and daily cockpit use reveals top friction.*
- **Mission Studio Pro / Cloud (`v2.5+`, see `P000-v2-007` — Mobile Bridge PWA, Pro Intelligence Tab, Team Seats):** *Revisit when `T06.8` public launch proves external founder demand (≥50 GitHub stars or ≥10 active external users).*
- **Security Audit & Reviewer Role Research Pass:** *Revisit right after `v2.4.0` PR-B — arXiv + lab docs + blind cross-lab A/B of `6.3 Astra` cyber refusals vs. `6.2 Astra` / `Fable 5.2` / `Gemini 4 Neon` for `project000 audit` so no vendor grades its own homework.*
- **Tony Bui Fire-Event Hit Clock (`lib/kaizen.mjs`):** *Revisit right after `v2.4.0` PR-B — drive the 30-day rule renewal clock off real fire events in `.handoff/runs.jsonl` & `.handoff/plan-reviews.jsonl` (did the rule actually change a verdict?) instead of last Git touch.*

## Done
- **`v2.3.3` Studio Hardening & Full Release Sync:** `lib/studio.mjs` 5 catches (64 KB cycles reload wipe, tracked-file guard, running-job DELETE 409, Host/env/SIGTERM, OS revision), `P000-v2-010`, version stamps, docs & PNGs synced to `v2.3.3` / `GPT-6.3 Astra (High)`.
- **PR #46 · GPT-6.3 Astra CLI Hardening, Default Reviewer & Tier 2/3 Nudges:** Closed verified CLI catches from the blind `GPT-6.3 Astra` audit, `gpt-6.3-astra` default Reviewer (`auto` opt-out), Tier 2 `--model-build fable` & Tier 3 Milestone Audit nudges, Tony Bui renewal rule in `kaizen`.
- **PR #45 · Dual-Vendor Super-Review Hardening & Day-1 Stranger Polish:** Closed all 21/21 verified catches from Project 000's blind `Astra` vs. `Fable 5.2` sweep (10 P1 security/Git/Studio fixes, 6 Stranger Friction fixes incl. `<Owner Name>` template + `GPT-6.2 Astra` PNG refresh + `--version`, 5 blind spots + Claude auth-expiry & Milestone Audit nudges).
- **PR #40–#44 · Hardened Switchboard, Telemetry, Kaizen & Cross-Lab Calibration (`v2.3.2` Hardening):** Process-group `SIGKILL` watchdog across Builder/Local Fence/Reviewer + `WATCHDOG_CLEANUP_FAILED` hard stop + `srt` env isolation, `lock_tests: true`, Zone-1/hidden-comment security alerts, real resolved model logging, Layer 1 Context-Rot Detector (`arXiv:2606.09090`), Fail-Closed Acceptance Rubric (`arXiv:2607.17937`), `project000 kaizen` Weekly Reflection CLI (`arXiv:2510.19897`), Milestone Docs Sync nudge, `NEEDS_HUMAN`, `Build Review` / Live Heartbeat / Rooms-Tools-Dominoes rules, `P000-v2-008` + `P000-v2-009` (`gpt-6.2-astra` default Reviewer).
- **PR #36–#39 · Day-1 Onboarding & Zone-1 Shield:** 2-Part `ONBOARDING.md`, Zone-1 unwrapped-section fail-closed guard (`lib/upgrade.mjs`), `P000-v2-007` Open-Core vs. Pro, `P000-v2-008` 80/20 Human Last-Mile Principle.
- **T06.6a–b (`v2.3.2`, PR #29–#34):** `project000 register`, `sync` OS upgrade nudge, Unified 2-Bullet Flight Card, `.gitignore` `FIX` hints, macOS `/tmp` guard.
- **T06.4–T06.5b (`v2.3.1`, PR #23–#26):** `project000 plan-review`, fixed-command `run . --pr`, opt-in `project000 upgrade` + `<!-- PROJECT-SPECIFIC -->`, forensic tamper hashes, Adaptive Builder & Zero-Amnesia Capture Law.
- **T06.1–T06.3 (`v2.3.0`, PR #16, #21–#22):** Mission Studio (`project000 studio`), Gear 1/2/3 launcher, Cycles & Weeks, `whats-new`, Release Sync Law.
- **T05 (`v2.2`, PR #10–#15, #17–#20):** Overnight `queue`, Linked Mission (`--mission-branch`), `logs --failures`, `doctor`, `ONBOARDING.md`.
- **T01–T04 (`v2.0–v2.1`, PR #1–#9):** Lean `<200`-line Two-Layer OS, `init`/`check`/`run`/`sync`/`workbook` (zero-dep Word v3.1 Light & Dark `.docx`), `srt` sandbox, 30-Second Learning Cards, CI & public launch.
