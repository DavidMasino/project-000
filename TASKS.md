# Project 000 — Active Task

## `v2.4.1` Release Sync & `T06.6` Live CLI Stranger-Onboarding
- **Status:** Active — Move 1 Release Sync PR ready for merge (Codex fact-check, diagrams, `.docx`, and 2x Studio PNGs verified); `upgrade --all` & `T06.6` next
- **Owner:** Antigravity Gemini (Architect) · David (Final GO) · Claude Code (Builder) · Codex `gpt-6.3-astra` (Reviewer · Single-Pass Build Review · Max 2 Attempts)
- **Goal:** Merge Move 1 PR → run `project000 upgrade --all` across registered repos → run `T06.6` Path B (`ONBOARDING.md` end-to-end on a safe copy of an external repo) on hardened `v2.4.1`, ending with `project000 check . --strict` → PASS.

## Next Up (`T06.8` · Public Launch & X Growth)
- [x] Published X Articles: Pre-Build Plan Review (`project000 plan-review`) + "Same Codebase. Two Frontier Labs. 86% Different Bugs." (Dec 11)
- [ ] Run `project000 upgrade --all` across registered repos (upgrading onboarded repos cleanly while preserving repo-owned files & `<!-- PROJECT-SPECIFIC -->` blocks)
- [ ] Publish **5-Article Weekly X Growth Plan** with anonymized 2x retina cards & editorial covers (rules: `.agents/skills/x-craft/SKILL.md` §4)
- [ ] Build **Isometric `solid.tech`-style Remotion 4-seat Cockpit Explainer Video** (local render, capped 1-scene prototype first)
- [ ] Enforce **Milestone Codex `WORKBOOK.md` Fact-Check** before every release `.docx` export (`P000-v2-011`)

## Next Up (v2.4+ Roadmap · Default-Cut Rule: Survival Costs an Action, Not Inertia)
- **Optional `project000 audit` (Automated Milestone Dual-Vendor Sweep: Astra + Fable 5.2 in parallel):** *Revisit when `T06.8` public launch ships (double-replicated `21 / 86%` non-overlap already proved value).*
- **Bi-Weekly Lab Radar (`/schedule` check of Anthropic/OpenAI/Google official changelogs + `srt`):** *Revisit when `T06.6` finishes so major model/CLI changes trigger blind A/B tests early.*
- **Swappable Seats & Local Open-Weight Models (Ollama / LM Studio):** *Revisit when an external user requests non-Claude/Codex CLIs or local open-weight models match Opus 5.5 / Astra on our Kaizen scorecard.*
- **Parallel Gear 2 via Git worktrees (max 2 lanes + scope-overlap guard, `arXiv:2604.03551`):** *Revisit when sequential overnight `project000 queue` durations exceed 30 minutes across 4+ independent briefs.*
- **1-tap `Merge & Sync`, `REVIEW.md` auto-load & local MCP diary bridge:** *Revisit when daily Mission Studio cockpit use (post-`T06.7`) reveals top friction.*
- **Mission Studio Pro / Cloud (`v2.5+`, see `P000-v2-007` — Mobile Bridge PWA, Pro Intelligence Tab, Team Seats):** *Revisit when `T06.8` public launch proves external founder demand (≥50 GitHub stars or ≥10 active external users).*
- **Security Audit & Reviewer Role Research Pass:** *Revisit after `v2.4.1` publication — arXiv + lab docs + blind cross-lab A/B of `6.3 Astra` cyber refusals vs. `6.2 Astra` / `Fable 5.2` / `Gemini 4 Neon` for `project000 audit` so no vendor grades its own homework.*
- **Tony Bui Fire-Event Hit Clock (`lib/kaizen.mjs`):** *Revisit after `v2.4.1` publication — drive the 30-day rule renewal clock off real fire events in `.handoff/runs.jsonl` & `.handoff/plan-reviews.jsonl` (did the rule actually change a verdict?) instead of last Git touch.*
- **S2 Async Registry Lock (`lib/registry.mjs`):** *Revisit when two concurrent `register` / `upgrade --all` / Studio writers are observed racing on the shared registry JSON.*

## Done
- **PR #48–#53 + Move 1 Assets · `v2.4.0` SawStop Engine → `v2.4.1` 5-Lock Hardening & Encyclopedia Sync:** SawStop Builder sandbox, 10m/60m Idle/Step Watchdog & Reviewer Refusal Guard, `project000 ui-check` Real-Eyes Gate, `T06.7` Mission Studio UX Polish & Kaizen Tab, `v2.4.1` Opus Default Builder & Anti-Tautological Gate, PR #53 5-Lock Security Hardening, Investor-Grade Project Encyclopedia (Codex fact-checked + `.docx`), `v2.4.1` diagrams & 2x Studio PNGs *(Move 1 PR awaiting merge; `upgrade --all` next)*.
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
