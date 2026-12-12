# Project 000 — The Zero Layer

One human in command of AI crews.

**Version:** v2.3.3 · **Last Updated:** 2026-12-12 · **OS Version:** v2.2 (rev 2.3.3) · **Prepared for:** Founders, partners, investors, and AI crews

> **In short.** Project 000 is the Zero Layer above AI coding crews — one human owner commanding structured AI seats (Architect, Builder, Single-Pass Reviewer) across every project from a single Git source of truth. It replaces 19-round AI slop spirals, context bloat, and blind merges with executable code breakers, OS sandboxing, 30-Second Learning Cards, and native Light & Dark Word Workbooks.

---

## 1. Project 000 in One Page

Project 000 is the operating layer where a human owner stays in command of multiple AI models without becoming a full-time prompt postman or reading thousand-line diffs blind. Every project shares the same four seats, the same lean two-layer file structure, and the same code-enforced safety gates.

- **Core idea:** Put the crew rules, round limits, sandbox checks, and teaching summaries in tested code rather than polite prompt prose.
- **Main user:** Founders, solo builders, and small teams running multiple AI tools across real repositories who want speed without losing control.
- **Main output:** Clean, reviewed, test-verified pull requests carrying a 30-Second Learning Card, plus living executive `.docx` Workbooks generated straight from Git.
- **Success signal:** One owner ships reliable software across multiple projects, learns on every merge, and can safely approve work from desktop or mobile without runaway loops or secret leaks.

**Plain explanation.** Think of a well-run workshop. One owner decides what gets built and inspects the finished piece before it leaves the bench. An architect draws exact measurements on a single sheet, a master carpenter builds inside a fenced workbench, and an independent inspector from another shop checks the finished work once against the drawing before the owner signs off.

**Decided.** The lean Two-Layer OS (`<= 200` always-on lines + Context-Rot Detector), the empirically verified 3-lab production lineup (`Antigravity · Gemini 4 Neon (High)` Architect, `Claude Code · Claude Opus 5.5 (xHigh)` Builder, `Codex · GPT-6.3 Astra (High)` Reviewer — `P000-v2-009` + `P000-v2-010`), the `srt` OS sandbox with process-group `SIGKILL` watchdogs across every step, **Single-Pass Build Review · Max 2 Attempts** enforced in code, Fail-Closed Acceptance Rubrics, `lock_tests: true`, 30-Second PR Learning Cards, `project000 kaizen` Weekly Reflection, private-by-default `init --github`, the zero-dependency native Word Premium Style v3.1 exporter, overnight queues, Linked Missions, `doctor`, `whats-new`, `register`, opt-in `upgrade` with `<!-- PROJECT-SPECIFIC -->` preservation, and **Mission Studio** (`project000 studio`) are all built, tested, and merged on `main`.

**Waits.** Mission Studio Weekly Pattern Reflection, Swappable Seats with local open-weight models (Ollama / LM Studio), a Weekly Builder Pain-Point Radar, and an Open-Core Mobile Bridge sit next on the `v2.4+` roadmap.

## 2. The Problem We Solve

Working with one AI in one chat is easy. Running serious software across parallel repositories with multiple AI models breaks down in five predictable ways:

- **The owner becomes a human postman:** Copying plans, diffs, and review comments by hand between three AI tools burns hours and introduces silent copy-paste truncation.
- **Context bloat poisons every session:** Rule files and chat memories swell to thousands of lines, slowing every turn and steering new sessions with stale instructions.
- **Multi-round AI slop spirals:** Soft prose rules in `AGENTS.md` crumble under multi-round review pressure — an uncapped Builder/Reviewer loop can inflate a tight 400-line feature into 5,000 lines of over-engineered bloat.
- **Nobody checks the checker:** When the same AI model plans, builds, and reviews its own output, its blind spots sail straight through to production.
- **Blind zombie merges:** Dense technical diffs push busy founders into clicking Merge on faith — exactly when hidden regressions, unapproved scope creep, or leaked secrets slip in.

Individual tools solve pieces of this puzzle for full-time software engineers. Almost nothing joins them into one calm, owner-first operating layer backed by hard code gates.

## 3. The Answer: The Zero Layer

**Build systems that build better systems.** Project 000 does not replace your AI models — it sits above them as the Zero Layer, assigning each model one clear seat with hard boundaries enforced in code.

![The Zero Layer & 4 Seats — Human Final GO above Architect, Builder, and Single-Pass Reviewer](assets/diagrams/01-zero-layer-seats.png)

*How to read it. Read top down: authority flows from the Human Owner into three strictly separated AI seats, while review findings and test receipts travel back up to the owner before anything touches `main`.*

| Seat | Surface / Model | Owns | Hard Boundary (Never Does) |
| :--- | :--- | :--- | :--- |
| **Human Owner** | **Founder / Boss** | Vision, priorities, and final GO on plans, merges, deploys, and spend | Manual copy-paste glue or blind merging |
| **Architect** | **Antigravity · Gemini 4 Neon (High)** | Bounded architecture, zero-placeholder `.handoff/builder.md` briefs, and objective 3-LLM Model Audits | Silent scope creep or unapproved repo mutations |
| **Builder** | **Claude Code · Claude Opus 5.5 (xHigh)** | Implements approved briefs on feature branches, writes tests, and returns clean diffs & command receipts | Committing to `main`, pushing remotes unapproved, or touching `.env` |
| **Reviewer** | **Codex · GPT-6.3 Astra (High)** *(Single-Pass Build Review · Max 2 Attempts)* | One read-only cross-lab audit pass per attempt returning crisp `VERDICT: PASS` or concrete blockers | Editing repo files, rewriting briefs, or endless nitpick loops |

**Seats, not brands.** The four seats stay fixed even as models evolve. Because every seat reads the same plain Markdown contracts in Git (`AGENTS.md` plus thin seat adapters), any model can be audited or swapped cleanly whenever benchmarks or real-world performance shift.

**Three separate human decisions.** Discussion never authorizes execution. Project 000 keeps three checkpoints strictly separate: **Lock** approves the bounded brief, **Accept** verifies the tested diff and independent review, and **GO** authorizes the merge, deploy, or spend.

**Adaptive Builder fast lane.** Heavy process should never slow down a 3-line polish. With the owner's explicit GO, the Architect can execute small, obvious, low-risk fixes directly — skipping a full Builder handoff while keeping full honesty (every direct edit is either explicitly labeled `Self-verified (no independent review)` or routed into the PR's Codex Single-Pass Review).

**Zero-Amnesia Capture Law.** Whenever the owner and Architect lock an idea, UX fix, rule change, or roadmap item in chat, the Architect immediately offers a 1-click GO to log it into `TASKS.md` or `DECISIONS.md`. Agreed plans never live only in a chat window that a fresh session will forget.

**Release Sync Law.** No milestone release is complete until code/version stamps, docs and this Workbook, and public visuals/socials are synced together — the release you read about is the release you run.

## 4. Why Project 000 Is Different

Most agent frameworks either target full-time engineers who want autonomous multi-agent swarms running unguarded, or ship massive prompt packs with zero executable enforcement. Project 000 takes the opposite stance: minimal prose, maximum executable discipline.

| Dimension | Project 000 (`v2.3.3`) | Typical Market Alternative |
| :--- | :--- | :--- |
| **Control model** | Owner-first with 30-Second Learning Cards and explicit Lock / Accept / GO gates | Assumes the operator reads every raw diff or runs fully unattended |
| **Guardrail enforcement** | Executable code: `project000 check`, `srt` sandbox, Max 2 Attempts cap, `REVIEWER_TAMPER` hash | Polite Markdown instructions that models ignore under pressure |
| **Cross-vendor review** | Standing read-only Codex Single-Pass Review of Claude Code's diff | Self-review by the same model or uncapped multi-round ping-pong |
| **Context hygiene** | Hard `<= 200`-line Layer 1 cap verified on every check and CI run | Multi-thousand-line instruction files and opaque app memories |
| **Runtime footprint** | Zero npm dependencies — pure Node.js `>= 22` built-ins and Git | Heavy framework stacks, background daemons, and fragile plugin chains |
| **Executive reporting** | `WORKBOOK.md` in Git compiles natively to Light & Dark Word `.docx` | Hand-edited Word/PDF exports that rot the day after they are written |

**Built from proven parts.** Like the best infrastructure tools, Project 000 invents no exotic protocol. It wires together battle-tested primitives — Git commit history, cryptographic tree hashing, OS-level sandboxing (`srt`), standard OOXML packaging, and plain Markdown — into one coherent rule book built for a human owner.

## 5. The Seven Values

Every feature, command, and rule in Project 000 is judged against seven standing values. An addition that boosts one value by silently breaking another does not ship.

| Value | What It Means in Practice |
| :--- | :--- |
| **Quality of work** | Match the right model to the right seat and prove every claim with automated tests and receipts. |
| **Organisation** | Every repository starts from the same 12-file `v2.2` layout, naming logic, and two-layer brain. |
| **Workflow automation** | Eliminate manual copy-paste relaying via `project000 run` without surrendering human authority. |
| **Speed** | Fewer wasted rounds beat frantic typing — clear zero-placeholder briefs pass on Round 1. |
| **Safety** | Hard fences (`srt`, `.env` blocks, symlink checks, private-by-default repos) that protect without paralyzing. |
| **Clarity & learning** | Plain English first: every PR teaches the owner what changed and why in under 30 seconds. |
| **Lean focus** | Zero npm dependencies, `< 200`-line always-on context, and zero speculative features before proof. |

## 6. One Job End-to-End

Every task in Project 000 follows one repeatable pipeline from bounded brief to clean `main`, orchestrated by `project000 run` and closed by `project000 sync`.

![One Job End-to-End — Automated Switchboard flow with Single-Pass Review · Max 2 Attempts](assets/diagrams/02-one-job-end-to-end.png)

*How to read it. Follow the top row left to right from Plan to Build Review. A passing review generates a 30-Second Learning Card for Human Merge GO and `sync`; a failing review triggers the bounded retry loop and halts cleanly at the Max 2 Attempts circuit breaker (`NEEDS_HUMAN`).*

1. **Plan & Lock:** The Architect (production lineup: Gemini 4 Neon (High)) aligns with the Human Owner — using plain-English **Rooms, Tools & Dominoes** on complex multi-part systems — and writes a complete, zero-placeholder brief into gitignored `.handoff/builder.md`. For risky or multi-file briefs, `project000 plan-review` runs a read-only Codex red-team (`gpt-6.3-astra`) and saves a **15-Second Plan Check Card** plus a **Fail-Closed Acceptance Rubric** (`arXiv:2607.17937`) under 3 Anti-Hypnosis Guardrails: 1 pass only, max 3 blockers, and Architect triage (`ACCEPT / REJECT / DEFER` — auto-triaging purely mechanical plumbing fixes inside approved scope and always pausing for Owner GO on scope, architecture, security, UX, or cost changes).
2. **Build on a feature branch:** `project000 run` creates or checks out the task branch and invokes Claude Code (production lineup: Claude Opus 5.5 (xHigh), escalating to Fable 5.2 only for heavy multi-file core engines — seats, not brands) under a `SIGKILL` process-group watchdog (`--step-timeout`, default `20m`). With YAML frontmatter in `.handoff/builder.md`, Gear 1 is always one fixed 4-word command: `project000 run . --pr`. The Architect posts a 2-line **Live Heartbeat** on long async runs.
3. **Verify inside `srt` OS sandbox (Local Fence):** Before any reviewer spends a single token, `project000 check` (including the Layer 1 Context-Rot Detector, `arXiv:2606.09090`) and `--test-cmd` execute inside Anthropic's Sandbox Runtime with network access, SSH keys, `.env`, and caller-env isolation enforced — wrapped in the same `SIGKILL` process-group watchdog so a hanging test can never stall an overnight run. *(When `srt` is not installed yet, `--sandbox auto` falls back explicitly to `(none)`; the Builder CLI itself runs outside `srt` under branch/HEAD/secret guards.)*
4. **Read-Only Codex Single-Pass Build Review:** Codex (production lineup: **GPT-6.3 Astra (High)**, a separate lab from both Architect and Builder to eliminate the >50% same-family self-preference bias proven in `arXiv:2604.06996` / `arXiv:2506.02592`) audits the diff against the locked Acceptance Rubric, `lock_tests: true` integrity, swallowed errors, and Zone-1/hidden-comment security signals, returning `VERDICT: PASS` or concrete blockers. `project000 run` hashes the working tree before and after Codex — any mutation aborts immediately with `REVIEWER_TAMPER`.
5. **Max 2 Attempts Circuit Breaker:** If verification or Build Review fails, the builder gets one bounded repair pass (`--max-rounds`, default `2`, hard max `3`). If it still fails, the runner stops, logs exact resolved models and blockers to `.handoff/runs.jsonl`, and hands back cleanly to the human (`NEEDS_HUMAN`, or hard-stop `WATCHDOG_CLEANUP_FAILED` if process-group cleanup cannot be confirmed).
6. **Human Merge GO via 30-Second Learning Card:** On `PASS` with `--pr`, `project000 run` opens a GitHub pull request carrying four plain-English lines (*What changed / How it works / Why it matters / Watch out for*). **Zero-GitHub / Local-Only Mode:** omit `--pr` / `--github` and the whole loop runs 100% locally.
7. **Auto-Sync & Weekly Kaizen:** Running `project000 sync` fast-forwards `main`, prunes merged branches *(use GitHub's standard Merge commit rather than Squash-merge so `git branch --merged` prunes automatically)*, and prints calm `INFO` nudges when `README.md`/`WORKBOOK.md` lag >15 commits or a Milestone Dual-Vendor Audit is due. Weekly, `project000 kaizen` (100% read-only, zero LLM spend, `arXiv:2510.19897`) prints the straight-line job funnel, `Builder → Reviewer` pairing score, repeated-mistake radar, and 30-day rule-pruning check.

**Example from real work.** During `T04.3d`, the Architect wrote a bounded brief to upgrade `lib/workbook.mjs` with zero-squiggle OOXML flags, a cover page, auto Contents, and native PNG diagram embedding. Claude Code implemented the feature and test suite on `feat/t04-3d-workbook-book-engine`, `srt` verified strict hygiene and tests, Codex audited the diff and returned `PASS` with a 30-Second Learning Card, and PR #7 merged cleanly onto `main` at `f392722`.

## 7. Safety & The Builder's Fence

Rules written only in English fail the first time a tool misbehaves or an agent takes a shortcut. Project 000 enforces its security boundary (`SECURITY.md`) directly in code:

- **Secrets are strictly human-only:** `.env` and `.env.*` (except `.env.example`) are blocked from `.gitignore` gaps (`project000 check`), blocked from `--brief` reads, blocked from `init --github` staging and Git history push checks, and blocked inside `srt/srt-settings.json`.
- **OS-level sandboxing (`srt`):** Verification gates and test commands run inside Anthropic's Sandbox Runtime, denying outbound network traffic and restricting filesystem reads outside the active repository.
- **Symlink & path-escape defense:** `init`, `run`, and `workbook` refuse symlinks via `lstatSync` and `O_NOFOLLOW` file descriptors, and verify resolved real paths remain strictly inside the project root before reading diagrams or writing outputs.
- **Reviewer tamper detection:** `project000 run` snapshots a deterministic file-tree hash around every Codex invocation (with a safety cap for large repositories) and halts immediately on `REVIEWER_TAMPER` if any file changes during a read-only audit.
- **Test-Tampering Audit:** Codex rejects any diff that makes tests pass by dodging them — `.skip`, `@Disabled`, excluded files, early-return guards, or weakened assertions.
- **Cryptographic Audit Receipts:** Every `PASS` records the full SHA-256 `reviewed_hash` of exactly what Codex reviewed plus the 40-character `commit_sha` that shipped. Every `REVIEWER_TAMPER` records `reviewed_hash: null` (nothing trustworthy was reviewed) plus forensic `tamper_before_hash` and `tamper_after_hash`, so the owner can prove what changed mid-review.
- **3-Zone Upgrade Model:** `project000 upgrade` is opt-in (`--dry-run` previews, `--all` covers every registered repo) and only rewrites **Zone 1 · OS Rules** (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`, PR template) — preserving Project Name, Owner Name, and every `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->` block. **Zone 2 · Project Brain** (`STATUS.md`, `TASKS.md`, `DECISIONS.md`, `WORKBOOK.md`) and **Zone 3 · App Code** are never touched, and nothing is staged, committed, or pushed. `project000 whats-new` shows only the latest release's highlights by default (`--all` for full history).
- **Private by default:** `project000 init --github` ALWAYS passes `--private` to `gh repo create` and validates repository slugs against flag injection (rejecting leading `-` segments). A repository only becomes public when the human explicitly flips it after a Public-Safety Audit.
- **Explicit spending gate:** Purchases, subscriptions, plan upgrades, and metered cloud spend remain strictly human-only actions; unknown costs are reported as unknown rather than assumed zero.

## 8. Proof: Running Live Today

Project 000 is not a slide deck or a paper proposal. It builds, checks, reviews, and ships itself using its own Switchboard, sandbox, and CI pipeline.

| Milestone | Merged PR / Commit | Verified Capability Delivered |
| :--- | :--- | :--- |
| **T01 · Lean v2.0 Reset** | `370807a` | Archived legacy v0.4.2 baseline (`904ab0e`); cut 1,729 lines down to `< 200`-line Layer 1 |
| **T02 · Init & `srt` Sandbox** | `5833766` | Built `project000 init` & `check`, verified `srt` sandbox blocks `.env` & network |
| **T03 · Child-Project Rollout** | `d94d7c8` | Proven two-layer template rollout across live external repositories |
| **T04 · CLI Switchboard v1** | PR #1 (`01afe16`) | Built `project000 run`, `logs`, sandbox adapter, Max 2 Attempts breaker, tamper hash |
| **T04.1 · 30-Sec Learning Card** | PR #2 (`ec432ae`) | Auto-embedded 4-line Learning Cards in PRs & `.handoff/runs.jsonl` + big-repo hash cap |
| **T04.2 · Auto-Sync** | PR #3 (`0c18923`) | Built `project000 sync` safe branch cleanup, pre-run sync & reviewer stderr diagnostics |
| **T04.3a · v2.1 Template & Presets** | PR #4 (`da32ca7`) | Added `v2.1` 12-file template, `WORKBOOK.md`, Word Premium Style v3.1, `check --strict` |
| **T04.3b · Native `.docx` Exporter** | PR #5 (`d2ffb6d`) | Zero-dep OOXML + PKZIP `project000 workbook` engine (Light & Dark editions) |
| **T04.3c · Public GitHub Polish** | PR #6 (`5f4f023`) | MIT `LICENSE`, GitHub Actions CI, `HUMAN · FINAL GO` SVG banner, private `init --github` |
| **T04.3d · Book Engine Upgrade** | PR #7 (`f392722`) | Zero Word squiggles (`<w:noProof/>`), Cover Page, auto Contents, native PNG & `_dark.png` swap |
| **T04.3e · 13-Part Master Book** | PR #8 (`747ec62`) | Full 13-Part Zero Layer v2.1 Master Book, 6 code-rendered Light/Dark PNGs, `keepNext` & header code fix |
| **T04.3f · Anti-Amnesia & Public Launch** | PR #9 (`16e8cc0`) | Model-slug logging in `runs.jsonl`/`logs`, `model_not_found` hint, Public-Safety Scrub, repo flipped Public, Launch X Article live |
| **T05.1 · v2.2 Brick 1 (Overnight Queue)** | PR #10 (`4e41ae7`) | Saved `issue`/`last_blockers` in `runs.jsonl`, `logs --verbose/--failures`, Independent Overnight Queue (`project000 queue`) & Morning Coffee Digest |
| **T05.2 · v2.2 Brick 2 (Linked Mission)** | PR #11–#13 (`571c585`) | Linked Mission chains (`--mission-branch`), non-interactive Git guard, v2.2 README & Workbook receipts |
| **T05.3 · v2.2 Brick 3 (Day-1 Onboarding)** | PR #14 (`7a3089f`) | `project000 doctor`, Smart Architect v2.2 templates, `ONBOARDING.md` |
| **v2.2.1–v2.2.3 · Switchboard Polish & OS Alerts** | PR #15, #17–#20 (`b896b7e`) | Gear 1/2/3 labels, verified Codex check/test receipts, SHA-256 tamper logging, Plain-English Coffee Cards, starter templates, `whats-new` OS update alerts |
| **T06.1 · v2.3 Mission Studio Brick 1** | PR #16 (`64db065`) | Local visual founder cockpit (`project000 studio`) on `127.0.0.1` with Developer View |
| **T06.2 · v2.3 Mission Studio Brick 2** | PR #21 (`7a1104b`) | Google AI Studio Dark/Day UI, Gear 1/2/3 launcher + live 5-step progress rail, Cycles & Weeks + Weekly Review, OS update alerts |
| **T06.3 · v2.3.0 Release Sync** | PR #22 (`924cdc9`) | Single-Pass Review vocabulary, Mission Studio polish, Release Sync Law, docs & white paper sync |
| **T06.4 · Pre-Build Plan Review** | PR #23 (`3fc642b`) | `project000 plan-review` + 15-Second Plan Check Card, 3 Anti-Hypnosis Guardrails, fixed-command `run` frontmatter |
| **T06.5 · Opt-In OS Upgrades** | PR #24 (`262bba9`) | `project000 upgrade` (`--dry-run`, `--all`), concise `whats-new`, Zero-Amnesia Capture Law |
| **T06.5b · Preserved Blocks & Tamper Hashes** | PR #25 (`d2c3dd7`) | `<!-- PROJECT-SPECIFIC -->` preservation, forensic `tamper_before_hash` / `tamper_after_hash`, Adaptive Builder template rule |
| **T06.6a–b · v2.3.2 Onboarding & CLI Polish** | PR #30–#33 + `v2.3.2` release | `project000 register` + `sync` upgrade nudge, Unified 2-Bullet Flight Card, local-CLI-after-GO rule, stranger-proof `ONBOARDING.md`, `.gitignore` `FIX` hints, macOS `/tmp` registry guard |
| **v2.3.3 · CLI + Studio Hardening & Release Sync** | PR #45–#46 + `v2.3.3` release | `gpt-6.3-astra` default Reviewer (`auto` opt-out), sanitized child env, `plan-review` watchdog, immutable queue brief hashes, workbook inode/realpath fixes, Studio 64 KB cycles wipe / tracked-file / running-job delete fixes, Tier 2/3 nudges, Tony Bui renewal rule (`P000-v2-010`) |

| Active CLI Command | Module | Purpose |
| :--- | :--- | :--- |
| `project000 init [--github]` | `bin/project000.mjs` | Stamps 12-file `v2.2` workspace; `--github` creates a private repo with secret-history guard |
| `project000 check [--strict]` | `bin/project000.mjs` | Enforces Layer 1 `<= 200` lines, `.gitignore`, zero tracked secrets, and `v2.2` alignment |
| `project000 doctor` / `whats-new` | `lib/doctor.mjs` / `lib/updates.mjs` | Verifies local tools in ~1 second; shows the latest OS release highlights a repo is behind on (read-only, `--all` for full history) |
| `project000 upgrade [--dry-run] [--all]` | `lib/upgrade.mjs` | Opt-in Zone 1 OS rule sync preserving Project/Owner Name and `<!-- PROJECT-SPECIFIC -->` blocks; Zone 2 & 3 untouched |
| `project000 register [--scan] [--list]` | `lib/registry.mjs` | Shared local repo registry for `upgrade --all` and `studio` (registry JSON only; symlinks & secret paths refused) |
| `project000 plan-review` | `lib/plan-review.mjs` | Read-only, 1-pass Codex red-team of the brief → 15-Second Plan Check Card (max 3 blockers) |
| `project000 run [--pr]` | `lib/runner.mjs` | Executes Builder → `srt` sandbox → Codex Single-Pass Review (Max 2 Attempts) → PR with 30-Second Learning Card (omit `--pr` for local-only); reads brief frontmatter for the fixed `project000 run . --pr` |
| `project000 queue [--pr]` | `lib/queue.mjs` | Runs 1–10 independent `.handoff/queue/*.md` briefs off `main` with `--on-fail stop\|stash` & Morning Coffee Digest |
| `project000 sync` / `logs` | `bin/project000.mjs` | Fast-forwards `main`, prunes merged branches safely, and inspects `.handoff/runs.jsonl` (`--failures` / `--verbose` show saved blocker diagnostics) |
| `project000 workbook [--both]` | `lib/workbook.mjs` | Compiles `WORKBOOK.md` + PNG diagrams into native Light & Dark Word Premium Style v3.1 `.docx` |
| `project000 studio` | `lib/studio.mjs` / `lib/studio-ui.mjs` | Mission Studio v2.3 — local visual cockpit on `127.0.0.1` (Gear 1/2/3 launcher, Cycles & Weeks, OS update alerts) |

> **Where it stands · 2026-12-12.**
> - [x] Two-Layer Brain (`<= 200` always-on lines) enforced by `project000 check --strict` and live GitHub Actions CI
> - [x] End-to-end Switchboard (`project000 run --pr`), `srt` OS sandbox, Single-Pass Review · Max 2 Attempts, and `project000 sync` proven across PR #1–#21 on `main`
> - [x] Zero-dependency native Word Premium Style v3.1 `.docx` engine (`project000 workbook --both`) verified in Microsoft Word (Light & Dark, zero squiggles, Cover + Contents + PNG diagrams)
> - [x] MIT `LICENSE`, PR template, `HUMAN · FINAL GO` hero banner, and private-by-default `init --github` shipped on `main`
> - [x] Public-Safety Audit, flipping `project-000` Public on GitHub, and publishing the Launch X Article
> - [x] `v2.2 Brick 1`: zero-copy-paste failure diagnostics (`runs.jsonl` + `logs --failures`) and Independent Overnight Queue (`project000 queue`) shipped on `main` (`4e41ae7`)
> - [x] `v2.2`: Linked Mission chains (`--mission-branch`), Day-1 Onboarding Kit (`project000 doctor` + `ONBOARDING.md`), Gear 1/2/3, `whats-new` OS update alerts, verified Codex check/test receipts, SHA-256 tamper logging, and Plain-English Coffee Cards shipped on `main` (PR #11–#15, #17–#20)
> - [x] `v2.3`: Mission Studio Bricks 1 & 2 (`project000 studio` — Dark/Day cockpit, Gear 1/2/3 launcher, Cycles & Weeks) shipped on `main` (PR #16, #21 · `7a1104b`)
> - [x] `v2.3.1`: Pre-Build Plan Review (`project000 plan-review`), fixed-command `project000 run . --pr`, opt-in `project000 upgrade` with `<!-- PROJECT-SPECIFIC -->` preservation, and forensic tamper hashes shipped on `main` (PR #23–#25 · `d2c3dd7`)
> - [x] `v2.3.2`: `project000 register`, `sync` OS upgrade nudge, Unified 2-Bullet Flight Card, stranger-proof `ONBOARDING.md`, and `.gitignore` `FIX` hints
> - [x] `v2.3.3`: `gpt-6.3-astra` default Reviewer, CLI + Mission Studio hardening, Tier 2/3 nudges, and the Evidence-Bearing Renewal Rule (PR #45–#46 + `v2.3.3` release)
> - [ ] `v2.4+`: Mission Studio Weekly Pattern Reflection, Swappable Seats & Local Open-Weight Models (Ollama / LM Studio), Weekly Builder Pain-Point Radar, Open-Core Mobile Bridge
>
> *A tick means a file, commit, or command receipt proves it; an empty box is work, not a wish.*

## 9. The Two-Layer Brain & Living Workbooks

AI sessions lose accuracy when every prompt carries thousands of lines of mixed history, rules, and notes. Project 000 solves context drift permanently by splitting repository memory into two strict layers and generating human-facing documents directly from Git.

![The Two-Layer Brain — Lean Layer 1 cap, on-demand Layer 2, and native Word export](assets/diagrams/03-two-layer-brain.png)

*How to read it. Layer 1 stays tiny and loads at the start of every chat. Layer 2 holds deep policies, decisions, skills, and this Master Book, loading only when relevant — and compiling cleanly into native Light & Dark Word editions on demand.*

- **Layer 1 · Always-On (`<= 200` lines total):** Six small files read on Message #1 — `AGENTS.md` (roles, gates, OS version), `PROFILE.md` (communication style and focus guardrails), `STATUS.md` (2-sentence coffee brief and scope fence), `TASKS.md` (single active task card), plus thin adapters `GEMINI.md` and `CLAUDE.md`. `project000 check` fails immediately if Layer 1 crosses 200 lines.
- **Layer 2 · On-Demand:** Loaded only when the active job requires it — `WORKBOOK.md` (living master book), `SECURITY.md` (non-negotiable safety law), `DECISIONS.md` (append-only decision log), `CONSTITUTION.md` (stable mission principles), `presets/document-style/` (Word Premium Style v3.1), and `.agents/skills/` (`model-audit`, `x-craft`).
- **One canonical truth, zero stale Word files:** Nobody edits `.docx` files by hand. Updates go into `WORKBOOK.md` in Git first, then `project000 workbook . --both` builds matching Light (print/sharing) and Dark (`#0E1117` screen reading) `.docx` editions with automatic `*_dark.png` diagram swapping and zero external dependencies.

```bash
# Verify strict v2.2 hygiene and export Light + Dark Word editions from Git
project000 check . --strict
project000 workbook . --both
```

## 10. Risks, Honest Limits & Guards

A credible operating system states its risks and its current limits as plainly as its wins.

| Risk | What Could Go Wrong | Active Guard in Project 000 |
| :--- | :--- | :--- |
| **AI vendors catch up** | A built-in vendor feature replaces part of our workflow glue | Keep Project 000 ultra-thin (zero deps); adopt vendor tools for machinery and own the cross-vendor Zero Layer |
| **Runaway token burn** | Autonomous loops retry endlessly on an unclear brief | Max 2 Attempts circuit breaker in `lib/runner.mjs` (`NEEDS_HUMAN`), `--max-rounds` cap of 3, and `--step-timeout` process-group watchdog |
| **Tool or CLI breakage** | Upstream CLI flags (`claude`, `codex`, `gh`, `srt`) change | Modular adapters (`lib/sandbox.mjs`, `lib/runner.mjs`), mock-CLI test suites, and zero external npm deps |
| **Secret or private-data leak** | `.env` or internal notes slip into a public repository | `.gitignore` check, `srt` sandbox denies `.env`, `init --github` defaults `--private` + scans Git history |
| **Over-process fatigue** | Small obvious fixes get bogged down in ceremony | Adaptive Builder Rule for low-risk steps (explicitly labeled `Self-verified` or routed to Codex Single-Pass Review) |

**Honest limits today (`v2.3.3`):**

- **Single-founder field testing so far:** Every live run, PR, and rollout has been proven by one founder across his own repositories; external open-source contributors have not stress-tested the CLI yet.
- **Local-first cockpit, fixed vendor CLIs:** Mission Studio (`project000 studio`) launches runs and queues with a live progress rail on `127.0.0.1` only, and per-seat model selection works today — but swapping the vendor CLI itself (or running local open-weight models) waits for `v2.4+`.
- **Cross-platform CI vs. local macOS tools:** Core CLI tests (`npm test`) and `project000 workbook` run identically on Linux CI (`ubuntu-latest`) and macOS with zero dependencies, while optional `srt` sandboxing and headless Chrome diagram re-rendering assume local developer tooling.
- **No automated cost-baseline meter yet:** `.handoff/runs.jsonl` captures durations, rounds, and verdicts, but formal before-and-after token savings benchmarks wait for Mission Studio logbook analytics.

## 11. The Opportunity & Roadmap

The fastest-growing segment of software creators is founders, operators, and domain experts who build real products with AI coding crews across multiple vendors — and almost every tool on the market still assumes a full-time staff engineer babysitting raw diffs.

**Four compounding pillars:**
1. **Open-Core Zero Layer CLI (`project-000`):** MIT-licensed, zero-dependency 14-command operating system (`init`, `check`, `doctor`, `plan-review`, `run`, `queue`, `sync`, `logs`, `kaizen`, `workbook`, `studio`, `whats-new`, `upgrade`, `register`) that anyone can clone and run in 60 seconds.
2. **Living Executive Workbooks:** Turn every Git repository into an investor-ready, calm Light & Dark Word book with one command — bridging the gap between engineering repos and business stakeholders.
3. **Mission Studio (`project000 studio`):** A visual founder cockpit built directly on top of the CLI and `.handoff/runs.jsonl` logbook, giving non-engineers live visibility, Task Cards, and one-click approvals.
4. **Build-in-Public Playbook & Community:** Real verified shipping receipts, objective 3-LLM Model Audits, and plain-English engineering literacy shared openly in English and Italian.

| Release | Scope & Milestone | Status |
| :--- | :--- | :--- |
| **`v2.0` Core OS & Switchboard** | Two-Layer `< 200`-line brain, `init`/`check`/`run --pr`/`logs`/`sync`, `srt` sandbox, 30-Second Learning Cards | **Complete** (PR #1–#3) |
| **`v2.1` Living Workbooks & Public Kit** | 12-file template, `check --strict`, native zero-dep Word v3.1 `.docx` engine (Cover, TOC, PNGs), MIT license, CI, private `init --github`, 13-Part Master Book | **Complete** (PR #4–#9 · Public Launch) |
| **`v2.2` Overnight Queues & Day-1 Onboarding (`T05`)** | Independent Queue & `logs --failures`, Linked Mission (`--mission-branch`), `project000 doctor` + `ONBOARDING.md`, Gear 1/2/3, verified Codex receipts, SHA-256 tamper logging, Plain-English Coffee Cards, `whats-new` | **Complete** (PR #10–#15, #17–#20) |
| **`v2.3` Mission Studio (`project000 studio`, `T06`)** | Google AI Studio–style Dark/Day local cockpit, Gear 1/2/3 launcher + live 5-step progress rail, Cycles & Weeks + Weekly Review, OS update alerts, Single-Pass Review vocabulary, Release Sync Law | **Complete** (PR #16, #21 · `v2.3.0`) |
| **`v2.3.1` CLI Foundation Hardening (`T06.4`–`T06.5b`)** | Pre-Build Plan Review + 3 Anti-Hypnosis Guardrails, fixed-command `run . --pr` frontmatter, opt-in `upgrade` + 3-Zone model with `<!-- PROJECT-SPECIFIC -->` preservation, concise `whats-new`, forensic tamper hashes, Adaptive Builder rule, Zero-Amnesia Capture Law | **Complete** (PR #23–#26 · `v2.3.1`) |
| **`v2.3.2` Stranger-Proof Onboarding & CLI Polish (`T06.6a`–`T06.6b`)** | `project000 register` repo registry, `sync` OS upgrade nudge, Unified 2-Bullet Flight Card, local-CLI-after-GO rule, plain-English `ONBOARDING.md` (Antigravity first, `~/code/` home, Git vs. GitHub, Path A/B safety), `.gitignore` `FIX` hints, macOS `/tmp` registry guard | **Complete** (`v2.3.2`) |
| **`v2.3.3` Hardened OS, `GPT-6.3 Astra` Default & Studio Safety** | `gpt-6.3-astra` default Plan & Build Reviewer (`auto` opt-out), CLI + Mission Studio hardening from the blind 3-model audit, Tier 2 `--model-build fable` & Tier 3 Milestone Audit nudges, Tony Bui's Evidence-Bearing Renewal Rule in `kaizen` | **Complete** (PR #45–#46 + `v2.3.3` release) |
| **`v2.3.3` → `v2.4` Mission Studio Learning Loop (`T06.7`)** | Mission Studio UX polish plus **Weekly Pattern Reflection** — learning from logged Builder, Reviewer, Architect, and Owner mistakes across weekly & cycle reviews so the same slip never repeats | **Next** |
| **`v2.4+` Open Seats & Reach** | Swappable Seats & Local Open-Weight Models (Ollama / LM Studio), Weekly Builder Pain-Point Radar, Open-Core Mobile Bridge | **Planned** |

## 12. Lessons Learned the Hard Way

Every guardrail inside Project 000 exists because something actually broke in real work:

- **Prose rules lose to multi-round pressure:** Asking AIs politely in `AGENTS.md` to "keep diffs small" failed under uncapped review loops. Enforcing Single-Pass Review · Max 2 Attempts (a hard `--max-rounds` cap plus a read-only Codex seat) in `lib/runner.mjs` stopped AI slop permanently.
- **Instructions and diaries must never share a file:** An early project let standing rules and daily logs live in the same document until it swelled to 7,017 lines. Enforcing a hard 200-line Layer 1 cap via `project000 check` fixed context rot for good.
- **Shelf first before building custom walls:** Days were spent hand-crafting custom sandbox wrappers before checking Anthropic's official Sandbox Runtime (`srt`). Checking proven upstream tools first is now a standing design law.
- **Verify tool capabilities before writing them into a brief:** Requiring a desktop "read-only mode" that an app did not actually ship halted an entire review cycle. Now `project000 run` enforces read-only integrity in code with a pre/post tree hash (`REVIEWER_TAMPER`).
- **Name exact files, never "the old files":** Vague cleanup phrasing once cost a freshly created file alongside stale ones. Every brief now names exact target paths and explicit out-of-scope fences.
- **No blind merges — teach in 30 seconds:** Even when tests pass, a founder who cannot explain what just changed loses command of the codebase. The 30-Second Learning Card turned every PR into a 30-second compounding lesson.
- **Never leave working CLI flags or model slugs in chat memory:** Opening a fresh chat erased which `--model-review` slug worked 12 hours earlier and turned an automated review into guesswork. `project000 run` now logs `model_build` and `model_review` in `.handoff/runs.jsonl`, displays them in `project000 logs`, supports `PROJECT000_MODEL_BUILD` / `PROJECT000_MODEL_REVIEW` defaults, and prints the last passing reviewer slug on `model_not_found`.
- **Green tests inside a sandbox still need a sharp cross-lab second brain (replicated across two domains):** In a head-to-head read-only A/B benchmark on the same unfixed PR #40 diff, `gpt-6.2-astra` caught **5/5** real bugs in ~1m18s while `gpt-5.6-luna` returned `VERDICT: PASS` (**0/5**). In blind dual-vendor full-repo sweeps (`gpt-6.2-astra` vs. `claude-fable-5-2`, **0 false alarms** from either) across **two completely different repos** — an anonymized multi-lane production ML + live-listener repo and Project 000 itself — BOTH landed on **21 verified catches · 3 BOTH · 11 Astra-only · 7 Fable-only (86% non-overlap)** (`P000-v2-009`), confirming why 3-lab separation (`arXiv:2604.06996`) turns "tests are green" into genuinely safe merges.
- **A sharper reviewer still misses things — keep milestone dual-vendor sweeps:** In a blind read-only 3-model benchmark on the same pre-fix commit (`5d67003`), `GPT-6.3 Astra (High)` surfaced **37 findings** (`6m54s`, +12.6% tokens) vs. **14** for `GPT-6.2 Astra` and **10** for `Fable 5.2`, using live read-only repros to catch bugs both missed (the `WORKBOOK.md` inode overwrite risk and Studio's 64 KB `cycles.json` reload wipe) — yet it still missed ~7 earlier catches. So `gpt-6.3-astra` became the default Reviewer, and blind dual-vendor sweeps stay on at every ≥15-commit milestone (`P000-v2-010`).

## 13. Plain-English Glossary

| Term | Plain-English Meaning |
| :--- | :--- |
| **Zero Layer** | The thin governance layer above AI tools where the human owner sets rules, approves plans, and holds final GO. |
| **Seat** | A fixed role in the crew (Owner, Architect, Builder, Reviewer) with clear duties and hard "Never Does" limits, independent of brand. |
| **Two-Layer Brain** | Splitting repo docs into tiny Always-On files (`<= 200` lines, Layer 1) and deep On-Demand files (Layer 2) to eliminate context bloat. |
| **Complete-Prompt Rule** | Every `.handoff/builder.md` brief must be 100% self-contained with exact paths and requirements — zero vague placeholders. |
| **Single-Pass Review · Max 2 Attempts** | The independent cross-vendor reviewer (Codex) audits each diff in one pass and returns `PASS` or concrete blockers; the Builder gets at most 2 attempts — no endless nitpick loops. |
| **Release Sync Law** | No milestone release is complete until code/version stamps, docs/Workbook, and public visuals/socials are synced together. |
| **Zero-GitHub / Local-Only Mode** | Omitting `--pr` / `--github` runs the full Project 000 loop on your own machine with zero GitHub access. |
| **Hard Circuit Breaker** | Executable code inside `project000 run` that halts retries at `--max-rounds` (default `2`, max `3`) and escalates cleanly to `NEEDS_HUMAN`. |
| **`NEEDS_HUMAN`** | Clean escalation state recorded in `.handoff/runs.jsonl` whenever automated retries hit the breaker or require a human decision *(backwards-compatible with legacy `NEEDS_DAVID` logs)*. |
| **`project000 kaizen`** | Zero-LLM-spend weekly reflection CLI reading `.handoff/runs.jsonl` + `.handoff/plan-reviews.jsonl` to surface job funnels, `Builder → Reviewer` pairing scores, repeated mistakes, and 30-day rule-pruning alerts. |
| **30-Second Learning Card** | Four plain-English lines (*What changed / How it works / Why it matters / Watch out for*) embedded in every passing PR. |
| **`srt` (Sandbox Runtime)** | Anthropic's OS-level sandbox used by `project000 run` to execute checks and tests with `.env`, SSH keys, and network blocked. |
| **`REVIEWER_TAMPER`** | Hard abort triggered if the repository hash changes during a read-only Codex review pass. |
| **3-LLM Model Audit** | Objective post-task scorecard (`.agents/skills/model-audit/SKILL.md`) catching model drift, bloat, hallucinations, or weak reviews early. |
| **`WORKBOOK.md`** | Living Markdown master book in Git that compiles directly into Light & Dark Word Premium Style v3.1 `.docx` files. |
| **Word Premium Style v3.1** | Locked visual standard (Georgia/Aptos, calm blue/grey callouts, navy tables, zero squiggles, Light & Dark editions). |
| **Switchboard (`project000 run`)** | Zero-dependency CLI orchestrator chaining Builder → `srt` verification → Codex Single-Pass Review → PR creation. |
| **Adaptive Builder Rule** | Allows the owner to authorize the Architect to execute small, obvious low-risk steps directly, explicitly labeled `Self-verified` or routed to Codex for confirmation. |
| **Pre-Build Plan Review** | `project000 plan-review` — a read-only, 1-pass Codex red-team of the brief before coding; max 3 blockers, each triaged `ACCEPT / REJECT / DEFER` by the Architect. |
| **Zero-Amnesia Capture Law** | Anything the owner and Architect lock in chat gets a 1-click GO into `TASKS.md` or `DECISIONS.md` — never left only in chat. |
| **3-Zone Upgrade Model** | `project000 upgrade` refreshes Zone 1 OS rules only (keeping `<!-- PROJECT-SPECIFIC -->` blocks); Zone 2 Project Brain and Zone 3 App Code are never touched. |
| **Test-Tampering Audit** | Codex fails any diff that skips, disables, excludes, or weakens tests to fake a green run. |
| **`tamper_before_hash` / `tamper_after_hash`** | Forensic tree hashes logged on `REVIEWER_TAMPER` (with `reviewed_hash: null`) proving exactly what changed during a read-only review. |
| **Mission Studio (`T06`, v2.3)** | Shipped local visual cockpit (`project000 studio`) layered on top of the CLI and `.handoff/runs.jsonl` logbook — Gear 1/2/3 launcher, Cycles & Weeks, OS update alerts. |

---

*Canonical source of truth in Git (`WORKBOOK.md`). Export styled Light & Dark Word (`.docx`) editions anytime with `project000 workbook . --both`. Retired decisions live in `DECISIONS.md`.*
