# Project 000 — Single A-to-Z Blueprint (`v3.0` Canonical Recipe)

**Status:** LOCKED by Boss GO (`2026-12-28`, `P000-v2-017`) · **Code Baseline:** `main @ 1b78481` (`v2.5.0`, Apache 2.0 + `NOTICE`, Hardening Freeze intact)  
**Verified By:** Fresh-Eyes Pre-Feature Scout (100% read-only audit of live `lib/*.mjs`, `srt/`, `.github/workflows/ci.yml`, `.handoff/`)

> **One Recipe, Three Surfaces (Zero Drift Law):** Every node, safeguard name, color state, and honest boundary below is shared verbatim across:
> 1. **The Bible-Grade A-to-Z Whitepaper** (`WORKBOOK.md` + Light/Dark `.docx`)
> 2. **Flat Calm Swiss 2D Mission Studio `v3.0`** (daily founder cockpit, zero GPU tax, zero fake animations)
> 3. **Future Read-Only *Déjà Vu* 3D Live-Engine Hologram** (strictly separate, post-`v3.0`, 100% real telemetry)

---

## 1. Visual Circuit — Always-On Spine + Standby Safeguards

```mermaid
flowchart TD
    S1["01 · Architect Context (map + mcp · Read-Only)"] --> S2["02 · Pre-Build Plan Audit (plan-review · Yellow/Red Lanes)"]
    S2 --> S3["03 · Preflight & Lock-In (Brief SHA-256 · Rubric · Baseline)"]
    S3 --> S4["04 · Builder Workbench (Claude Code + SawStop Bash Fence)"]
    S4 --> S5["05 · Local Fence & Deterministic Gates (check · tests · Radar v2 · Delta)"]
    S5 --> S6["06 · Cross-Lab Diff Audit (Codex read-only · Tamper Hash)"]
    S6 --> S7["07 · Tamper-Locked Logbooks (attempts.jsonl + runs.jsonl)"]
    S7 --> S8["08 · Verified Commit, Push Guard & 2-Layer PR"]
    S8 --> S9["09 · Boss Final Merge GO & Sync (Human Command)"]
    S9 --> S10["10 · Compounding Memory (Kaizen Wilson/CUSUM + Ghost Capture/Haunt)"]

    G_RETRY["Standby · Round 2/2 Self-Healing Arc"] -.-> S4
    S5 -. "Check / Test / Radar Fail" .-> G_RETRY
    S6 -. "Codex FAIL (S0/S1 Blockers)" .-> G_RETRY

    G_STOP["Standby · Hard Stop-Ships (Watchdogs · Git Tamper · Policy Refusal · Push Guard)"] -.-> S7
    S4 -. "Tamper / Timeout / Auth" .-> G_STOP
    S6 -. "Reviewer Tamper / Refusal" .-> G_STOP
    S8 -. "Merged PR / Secret / Tree Mismatch" .-> G_STOP

    G_GHOST["Standby On-Demand · 000/GHOSTS Replay (ghost capture + haunt)"] -.-> S10
```

---

## 2. The 10-Node Always-On Spine (Plain-English Anatomy + Real Code Truth)

Every normal feature or fix flows top-to-bottom through these exact 10 stations. Both `WORKBOOK.md` chapters and Mission Studio `v3.0` anatomy pop-ups use these exact titles and plain-English descriptions.

| # | Station Name | Kitchen-Table Anatomy (Plain English) | Real Code & Receipts (`main @ 1b78481`) | Honest Boundary (What It Does NOT Do) |
| :-: | :--- | :--- | :--- | :--- |
| **01** | **Architect Context** | Before writing a single instruction, the Architect maps which files depend on which (1 hop away) and searches real functions offline — zero guessing from memory. | `lib/map.mjs` (1-hop import graph + Okapi BM25, max `5,000` files / `512 KiB`) · `lib/mcp.mjs` (5 offline read-only tools, Architect seat ONLY, `O_NOFOLLOW` + `dev/ino` root pin). | Never edits files, never talks to the internet, never wired into Builder or Reviewer. |
| **02** | **Pre-Build Plan Audit** | *Risk-gated (Yellow/Red lanes; skipped on Green).* An independent competing model reads the brief cold against the real repo before code is written, blocks genuine `[S0]`/`[S1]` flaws, and stamps a cryptographic **Brief SHA-256 Acceptance Rubric** (`3–8` criteria). | `lib/plan-review.mjs` (`codex exec -s read-only`, before/after tamper hash, `DEFAULT_MAX_REVISE=3`, Architect passes `--max-revise 2`) → writes `.handoff/plan-review.md` & `.handoff/plan-reviews.jsonl`. | Skipped on Green-lane docs/copy edits. Reviewer is Inspector only — never writes code or rewrites scope without Boss GO. |
| **03** | **Preflight & Lock-In** | Before waking the Builder, Project 000 checks the workshop doors: clean branch (never `main`), exact Brief SHA-256 match, hidden-file baseline, ancestor passing test count, `.git` config/hooks fingerprint, `.codex/config.toml` safety, and Push Guard preflight. | `lib/runner.mjs` (`validateHandoffPaths`, `validateAttemptLogPath`, `gitMetaSnapshot`, `loadTestCountBaseline`, `loadMatchingAcceptanceRubric`, `assertSafeProjectCodexConfig`, `checkBranchPrPushGuard`) + `lib/queue.mjs` batch preflight + macOS `caffeinate -i`. | Does not run tests yet; only freezes the clean baseline so nothing can be silently tampered with later. |
| **04** | **Builder Workbench** | The coding AI builds inside a stripped-down workbench: isolated permissions, zero MCP servers, zero web access, scrubbed environment variables, and Claude's Bash tool locked inside the **SawStop OS Sandbox (`srt`)**. Outputs a plain-English 30-Second Learning Card. | `lib/runner.mjs` (`buildClaudeSettings`: `72` deny rules, `19` `denyRead`, `3` `allowWrite`, `9` `denyWrite`, `deniedDomains: ['*']`; `scrubbedBuilderEnv`; `runWithGroupWatchdog`). | `srt` fences Claude's **Bash tool** (not the outer `claude` binary itself); native Read/Edit/Write tools are fenced by the `72` deny rules + post-run guards. |
| **05** | **Local Fence & Deterministic Gates** | Pure deterministic code (zero AI opinion, ~$0) inspects the Builder's work in strict order: `.git` tamper check → hidden tracked-file check → optional `lock_tests` → sandboxed `project000 check` → sandboxed test suite → **Test-Skip Radar v2** → **Test-Count Delta Guard**. | `lib/runner.mjs:4105-4412` (`gitTamperReason`, `inspectHiddenTrackedFiles`, `runSandboxed`, `runTestSkipRadar`, `parseTestCountSummary` across `node:test`, `pytest`, `jest`, `vitest`). | Radar v2 catches known skip syntax & count drops, not weak assertions that pass vacuously (that's why Node 06 + `GHOSTS` exist). |
| **06** | **Cross-Lab Diff Audit** | A competing lab's model (`Codex`, strictly read-only) inspects the exact diff, security signals (hidden Unicode/HTML comments, Zone-1 rule edits), and the SHA-256 Acceptance Rubric in one pass — returning `VERDICT: PASS` or concrete `[S0]`/`[S1]` blockers. | `lib/runner.mjs:4414-4665` (`codex exec -s read-only --ephemeral --ignore-user-config --ignore-rules --disable hooks/plugins/apps`, strict `44`-var allowlist env, before/after `gitStatusAndDiffHash` tamper check). | Uses Codex's native `-s read-only` + tamper hash (not `srt`). Max `2` rounds default (`3` hard cap) — never infinite ping-pong. |
| **07** | **Tamper-Locked Logbooks** | Every finished round — including Round-1 catches fixed on Round 2 — is masked for secrets and permanently recorded in the SawStop-locked private Attempt Journal (`0600`, `O_NOFOLLOW`, `nlink=1`), followed by the final summary in the Run Logbook. | `.handoff/attempts.jsonl` (per-round record, PR #105) + `.handoff/runs.jsonl` (per-run summary + Learning Card) + `.handoff/live-state.json` (live terminal state for Studio SSE). | Both `.handoff/*.jsonl` files are local & gitignored (private). Older pre-PR-#105 runs do not have `attempts.jsonl` rows. |
| **08** | **Verified Commit, Push Guard & 2-Layer PR** | *Only on `VERDICT: PASS` + `--pr`.* Verifies zero secrets/symlinks/hard-links, confirms the exact reviewed Git tree hash didn't shift (even across pre-commit hooks), confirms no merged/closed PR exists on that branch, pushes the exact full SHA, and opens a 2-Layer PR Learning Card. | `lib/runner.mjs:4667-4847` (`SECRET_GUARD_BLOCKED`, `APPROVED_STATE_CHANGED`, `git write-tree === approved.tree`, `checkBranchPrPushGuard`, `formatTwoLayerPrBody`) + `lib/queue.mjs:openMissionPr`. | Host-side `git commit` hooks run outside `srt`, so Project 000 protects them via pre-run `.git` fingerprinting + post-commit tree-hash verification. |
| **09** | **Boss Final Merge GO & Sync** | The human founder reads the 30-Second Learning Card in plain English, checks CI + receipts, clicks Merge on GitHub, and runs `project000 sync` to pull `main`, safely prune merged branches, and archive the closed brief. | Human GitHub Merge + `lib/runner.mjs:5300-5417` (`project000 sync`, `archiveClosedBrief`, read-only OS/Docs/Milestone INFO nudges). | Project 000 **never** merges its own PRs, never pushes directly to `main`, and never spends money without Boss GO. |
| **10** | **Compounding Memory (Kaizen + Ghosts)** | Offline zero-LLM math turns run history into founder wisdom: **Wilson 95% CI** + **Page's CUSUM** drift alerts + repeated mistakes + 30-day rule pruning. On demand, **`000 / GHOSTS`** captures fixed bugs and replays them in throwaway sandboxed copies to prove tests still catch them. | `lib/kaizen.mjs` (read-only over `runs.jsonl` + `plan-reviews.jsonl`) · `lib/ghost.mjs` + `lib/ghost-replay.mjs` (`capture`/`list`/`haunt` → `PROTECTED` / `UNPROTECTED` / `DRIFTED`). | `ghost capture`/`haunt` is currently **Standby / On-Demand** (not auto-called inside `run`, `queue`, or CI yet). `v3.0` describes replay honestly as *"a selected test failed during replay"* until `v3.1` Right Alarm. |

---

## 3. Standby Conditional Safeguards (Dormant Until Triggered)

In Mission Studio `v3.0` and the Whitepaper, these sit cleanly in a **calm muted Standby rail** — lighting up **only** when a real event activates them (zero fake blinking lights):

| Safeguard | Triggers When… | Verified Threshold / Rule | Outcome |
| :--- | :--- | :--- | :--- |
| **Round 2/2 Self-Healing Arc** | Check, test, Radar v2, or Codex Reviewer fails on Round 1 | Default `max_rounds = 2` (hard cap `3`); feeds ≤`4,000` test chars or ≤`6,000` head-preserved blocker chars back to Builder | Retries Builder cleanly or escalates to `NEEDS_HUMAN` |
| **Process-Group Watchdogs** | Idle stdout/disk or wall-clock limit hit | `10 min` idle (`600s`) · `60 min` step (`3600s`) · `64 MiB` cap · `1500ms` PGID reap confirm | Kills entire process tree (`ETIMEDOUT` / `WATCHDOG_CLEANUP_FAILED`) |
| **`.git` Metadata Tamper Guard** | Builder or tests alter `.git/config`, `config.worktree`, or hooks | 2-phase SHA-256 fingerprint (max `5,000` entries, depth `16`) | Immediate `BUILDER_GIT_TAMPER` with zero further host `git` calls |
| **Reviewer Tamper & Policy-Refusal Guard** | Read-only Codex alters files (`afterHash !== beforeHash`) or refuses on policy | Full working-tree SHA-256 + first-person refusal detector outside code fences | Hard stop (`REVIEWER_TAMPER` / `NEEDS_HUMAN`, 0 extra Builder retries) |
| **Hidden Tracked-File Guard** | `--assume-unchanged` / `--skip-worktree` edits or flag toggles | Pure-Node Git blob hashing (≤`16 MiB` per file) at 6 checkpoints | Blocks before tests, review, or commit |
| **Test-Skip Radar v2 & Count Delta Guard** | Undeclared `.skip`/`@pytest.mark.skip`, config excludes (`-k not`), or passing test count drops | `10` code patterns + `8` config patterns + ancestor `PASS` count baseline (`node:test`/`pytest`/`jest`/`vitest`) | Hard pre-Codex block unless pre-declared in Brief SHA-256 frontmatter |
| **Merged/Closed-PR Push Guard** | Target branch already has a same-repo `MERGED` or `CLOSED` PR | Checked at preflight AND right before `git push` (`timeout 15s`) | Refuses push; directs `project000 sync` + fresh branch |
| **SawStop `denyWrite` & Secret Alias Guard** | Write to `.env*`, `.git/hooks`, `.git/config`, `runs.jsonl`, `attempts.jsonl`, or symlink/hard-link | `72` Claude deny rules · `19` `denyRead` · `9` `denyWrite` · `O_NOFOLLOW` + `nlink === 1` | Kernel `EPERM` inside `srt` + preflight `SECRET_GUARD_BLOCKED` |
| **Plan-Review Loop Breaker** | Repeated `REVISE` verdicts on the same branch | CLI default `DEFAULT_MAX_REVISE = 3` · Architect rule `--max-revise 2` (`--force` override) | Refuses extra Codex spend; suggests splitting into smaller bricks |
| **Kaizen Drift & Tier 3 Milestone Counter** | Pass rate drops ≥`25` pts, duration `2×`, CUSUM `h ≥ 2.0`, or `≥ 15` commits since sweep | Half-split (`≥ 6` runs) · CUSUM (`k = 0.1`, `h = 2.0`) · Milestone counter (`15` commits) | Calm alert in `kaizen`, `sync`, and Studio `v3.0` |
| **Zone-1 OS Template Drift** | Onboarded repo's Zone-1 rules differ from installed CLI template | Offline compare of 5 Zone-1 files (preserving `<!-- PROJECT-SPECIFIC -->` blocks) | Calm `INFO` nudge in `check`/`doctor` → `project000 upgrade . --commit` |
| **`000 / GHOSTS` On-Demand Fire Drill** | Founder runs `project000 ghost haunt` (full or `--changed` 1-hop seams) | Throwaway `/tmp` snapshot (max `10,000` files / `128 MiB`), `30s` default timeout, `srt` enforced | `Green = PROTECTED` · `Red = UNPROTECTED` · `Amber = DRIFTED` |

---

## 4. The Honest 3-Wall Boundary Table (Whitepaper Bible Pillar)

Every serious engineer asks *"Where do the walls actually stop?"* — publishing this table verbatim builds instant credibility:

| Wall | What Runs Inside It | What It Actually Enforces | What It Explicitly Does NOT Enforce |
| :--- | :--- | :--- | :--- |
| **Wall 1 · SawStop OS Sandbox (`srt`)** | Claude's **Bash tool**, Step 2 `project000 check` & `--test-cmd`, `project000 ghost haunt` replays | OS kernel denies reading `19` `.env*`/credential paths, restricts writes to `[".", "/tmp", "/private/tmp"]` minus `9` `denyWrite` paths (incl. `.git/hooks`, `runs.jsonl`, `attempts.jsonl`), blocks local port binding & AppleEvents, blocks network unless `allow_domains:` opt-in. | Does **not** wrap the outer `claude` binary itself (fenced by `72` deny rules + env scrub + post-run guards), does **not** wrap `codex exec` (uses Codex `-s read-only` + `44`-var allowlist + tamper hash), unavailable on native Windows, and does not protect repos located inside `/tmp`. |
| **Wall 2 · Linux CI (`.github/workflows/ci.yml`)** | Fresh `ubuntu-latest` VM on Node `22` on every PR and push to `main` | Runs `node bin/project000.mjs check . --strict` (Layer 1/2 hygiene, `≤ 200` lines, zero dead paths, zero tracked `.env`/`.handoff/`) + full `npm test` suite on clean Linux. | Does **not** run `srt`, `ghost haunt`, Test-Skip Radar v2, Test-Count Delta Guard, `plan-review`, or AI code review. |
| **Wall 3 · Bare-Host MacBook (Host Process)** | `project000` Node CLI, `git` (`core.fsmonitor=false`), `gh`, `studio` (`127.0.0.1` loopback + CSRF checks), `ui-check`, `mcp`, `workbook`, `sync` | Owns `.handoff/runs.jsonl`, `.handoff/attempts.jsonl`, verified Git commits (`write-tree === approved.tree`), exact-SHA `git push`, `gh pr create`, and macOS `caffeinate -i`. Builder never gets commit/push authority; Boss owns GitHub Merge GO. | No OS sandbox around `git commit` pre-commit hooks (mitigated by 2-phase `.git` tamper fingerprint + post-commit tree-hash check), `studio`, `ui-check`, or explicit `--sandbox none` runs. |

---

## 5. Mission Studio `v3.0` Data Contract & Build Bricks (Zero Freeze Violations)

Studio `v3.0` ships in 4 narrow, verifiable bricks **without touching `lib/runner.mjs`** (Hardening Freeze intact):

1. **Brick S1a (`lib/kaizen.mjs` + tests):** Fix `opus` / `sonnet` alias normalization (`claude-opus-5-6` / `claude-sonnet-5-6`) and add **Wilson Lower Bound** ranking (`Early Sample (<10 runs)` vs. `Supported (10+ runs)` confidence tier) alongside existing Page's CUSUM.
2. **Brick S1b (`lib/studio.mjs` + tests):** Read-only telemetry joins over existing `.handoff/plan-reviews.jsonl` (by `brief_sha256` + `branch`), `.handoff/attempts.jsonl`, `.handoff/runs.jsonl`, `.handoff/ghosts/*.json` (via `lib/ghost.mjs`), and GitHub PR state (linking Gear 3 `queue_id` bricks where `pr_url: null`), returning honest **PR Playback** timelines (stamping pre-PR-#105 runs `"Round-level history not recorded"`), **OS-Wide Delta + Full-Day Wraps**, and per-project **Model Picker** persistence.
3. **Brick S2 (`lib/studio-ui.mjs` + headless Chrome `ui-check`):** Flat calm Swiss 2D Mission Studio `v3.0` Living Mirror (zero GPU tax): **10-Node Always-On Spine + Standby Safeguards Rail**, plain-English Anatomy Pop-ups verbatim from Section 2, honest step-by-step PR Playback (replaces the decorative 650 ms replay animation), OS-Wide Delta & Full-Day Wraps, Ghost Cards (`Green = PROTECTED`, `Red = UNPROTECTED`, `Amber = DRIFTED`, honest *"a selected test failed during replay"* copy), Per-Project Model Picker & Smart Lane Builder Routing (`Sonnet 5.6` / `Opus 5.6` / `Fable` on Builder, `gpt-6.3-astra` default on Reviewer), Wilson Lower Bound badges, Flagship App Icon, and Guided Spotlight Tour.
4. **Brick S3 (`WORKBOOK.md` + Light/Dark `.docx`):** Bible-grade A-to-Z Whitepaper synced 1:1 to this Blueprint (incl. Section 4 Honest 3-Wall Boundary Table) + mandatory read-only Codex fact-check (`P000-v2-011`).

**Explicit `v3.0` Cuts (Locked):**
- **Cut `.handoff/scorecards.jsonl`** (does not exist in code; Kaizen Wilson Lower Bound + CUSUM + `attempts.jsonl` power the 3-LLM Crew readout directly).
- **Keep *Déjà Vu* 3D Live-Engine Hologram strictly separate & post-`v3.0`** (consumes the exact same JSONL schema later).
