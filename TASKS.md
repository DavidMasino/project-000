# Project 000 — Active Task

## T06.6 · Live CLI Stranger-Onboarding & Stress Test (Path B on `v2.3.2`)
- **Status:** Active — ready on clean `main` (`v2.3.2` at `dce827d`, PR #34 merged)
- **Owner:** Antigravity Gemini (Architect) · David (Final GO) · Claude Code (Builder) · Codex (Reviewer · Single-Pass Review · Max 2 Attempts)
- **Goal:** Live Path B Day-1 test following the new `ONBOARDING.md` (`doctor` → find & move folder into `~/code/` → read-only audit → `.gitignore` first → `init` → `register` → `plan-review` → `run`/`queue` → `sync` → `upgrade` → `workbook`) on a simulated fresh external repo (built by Claude/Codex), ending with `project000 check . --strict` → PASS.

## Next Up (Foundation-First Queue)
- **T06.7 · Mission Studio UX Polish + Weekly Pattern Reflection (Cherry on Top):** Fix sidebar collapse CSS glitch (wide Chrome & narrow side-pane), split Main Mission Board (active + unresolved) from History / Archive (+ 1-click Dismiss), full readable card titles & `took 7m 35s` timing, hide raw `reviewer FAIL` traces behind Developer View, wire 1-click **Upgrade OS Rules** & **Red-Team Plan** UI controls to our proven CLI engines, include before/after UI screenshots in the PR (`P000-v2-008`), and add the **Weekly Pattern Reflection / Kaizen Pruning Loop** (Episodic `.handoff/runs.jsonl` + recurring failed tool calls → max 5 distilled Semantic golden rules promoted/pruned weekly, `arXiv:2510.19897`), plus a persistent **"Upgrade Due"** banner when a repo lags behind the CLI.
- **T06.8 · `v2.3.1` Release Sync & Public Launch** — surgical checklist:
  - [x] `v2.3.1` CLI/Docs/Diagrams Release Sync — version stamps, `RELEASES`, `README.md`, `ONBOARDING.md`, `WORKBOOK.md`, refreshed Light & Dark diagrams + banner, tests (`T06.8a`, PR #26)
  - [x] Export fresh Light & Dark Word `.docx` (`project000 workbook . --both`)
  - [x] Upload GitHub Social Preview image
  - [ ] Add spotless Mission Studio Day & Dark screenshots to `README.md`
  - [ ] Run `project000 upgrade --all` across registered repos
  - [ ] 1-time Cold-Eyes Pre-Launch Roast (fresh blind model) before launch
  - [x] Published: (3) **Pre-Build Plan Review (`project000 plan-review`) + 3 Anti-Hypnosis Guardrails** X Article
  - [ ] Publish queued X content: (1) Mirror-Gloss Yacht Varnish + Mission Studio launch post, (2) 3-Gear Automation X Article

## Next Up (v2.4+ Roadmap)
- Swappable Seats & Local Open-Weight Models (Ollama / LM Studio), Scheduled Weekly Builder Pain-Point Radar, local MCP diary bridge for Mission Studio, and **1-tap `Merge & Sync`** in Mission Studio (merges approved GitHub PR + runs local `project000 sync`, or merges local feature branch in Local-Only Mode).
- **Mission Studio Pro / Cloud (`v2.5+` · after public launch proves demand, see `P000-v2-007`):** Remote Mobile Bridge (installable PWA + push notifications + 1-tap pocket `Merge & Sync` & Gear launches), **Pro Intelligence Tab** (live cross-repo Model Drift Alerts on pass-rate drops / latency spikes + cross-repo mistake patterns), and **Team / Agency Seats** (shared cockpit, role-gated Final Merge GO, `reviewed_hash` client audit trail).
- Parallel Gear 2 via Git worktrees (max 2 independent PR lanes, with pre-flight scope-overlap guard to auto-serialize overlapping briefs, `arXiv:2604.03551`), optional `REVIEW.md` checklist auto-load, **Plan-Review Fixed Acceptance Checklist** (`plan-review` emits a locked 3–5 item acceptance checklist passed directly to the diff reviewer — fail-closed: any unmapped/missing item triggers `VERDICT: FAIL`, never a soft warning, `arXiv:2607.17937`), Mission Studio Next-Action quick chips, and local looped-transformer seat evaluation.
- **arXiv-Backed CLI Hardening (Parking Lot · Weekly Promote/Prune):** Zero-dep **Context-Rot Detector** in `project000 check` (warn on dead Layer 1 file paths, `arXiv:2606.09090`), **"Swallowed Errors" + optional `lock_tests: true`** anti-cheating guard (`arXiv:2511.21654` / `2605.21384`), and **Zone-1 & Hidden-Comment Tamper Alert** in diff review + Learning Cards (`arXiv:2611.28763`).

## Done
- **T06.6b · `v2.3.2` Release Sync — Stranger-Proof Onboarding, Docs Sync & CLI Polish** — merged on `main` at `dce827d` (PR #34; plain-English `ONBOARDING.md`, `.gitignore` `FIX` hints in `check`/`init`, macOS `/tmp` full-ancestor registry guard, version stamps + docs synced; `173/173` tests green).
- **T06.6a · Smooth Auto-Upgrade Nudge (`sync` OS Upgrade Notice + `project000 register`)** — merged on `main` at `1943223` (PR #30, preceded by 1-pass `plan-review` catching 3 security/test traps before build; plus PR #29 cockpit visibility rules).
- **T06.5b · Preserved `<!-- PROJECT-SPECIFIC -->` Blocks, Forensic Tamper Hashes & Adaptive Builder Template** — merged on `main` at `d2c3dd7` (PR #25).
- **T06.5 · CLI Opt-In OS Upgrades (`project000 upgrade`) & Zero-Amnesia Capture Law** — merged on `main` at `262bba9` (PR #24).
- **T06.4 · CLI Pre-Build Plan Review (`project000 plan-review`) & Fixed-Command `run` Frontmatter** — merged on `main` at `3fc642b` (PR #23).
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
