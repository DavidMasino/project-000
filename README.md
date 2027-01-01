<p align="center">
  <img src="assets/banner.png" alt="Project 000 — One human in command of AI crews" width="100%" />
</p>

<h1 align="center">Project 000</h1>

<p align="center">
  <strong>One human in command of AI crews.</strong><br/>
  Zero-dependency, Git-first Multi-AI Operating System with hard circuit breakers, OS sandboxing, 30-Second PR Learning Cards, and a local visual cockpit (Mission Studio).
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ARCHITECT-GEMINI%204%20NEON%20(HIGH)-38BDF8?style=flat-square&labelColor=0F172A" alt="Architect: Gemini 4 Neon (High)" />
  <img src="https://img.shields.io/badge/BUILDER-CLAUDE%20OPUS%205.6-F59E0B?style=flat-square&labelColor=0F172A" alt="Builder: Claude Opus 5.6" />
  <img src="https://img.shields.io/badge/REVIEWER-CODEX%20GPT--6.3%20ASTRA%20(HIGH)-A78BFA?style=flat-square&labelColor=0F172A" alt="Reviewer: Codex GPT-6.3 Astra (High)" />
  <img src="https://img.shields.io/badge/GATE-HUMAN%20FINAL%20GO-10B981?style=flat-square&labelColor=0F172A" alt="Gate: Human Final GO" />
</p>

<p align="center">
  <a href="https://github.com/DavidMasino/project-000/actions/workflows/ci.yml"><img src="https://github.com/DavidMasino/project-000/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/CLI-v2.5.0-FACC15?style=flat-square&labelColor=0F172A" alt="CLI v2.5.0" />
  <img src="https://img.shields.io/badge/STUDIO-v3.0-38BDF8?style=flat-square&labelColor=0F172A" alt="Mission Studio v3.0" />
  <img src="https://img.shields.io/badge/NODE-%3E%3D%2022-339933?style=flat-square&labelColor=0F172A" alt="Node >= 22" />
  <img src="https://img.shields.io/badge/DEPS-ZERO-10B981?style=flat-square&labelColor=0F172A" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/LICENSE-Apache_2.0-64748B?style=flat-square&labelColor=0F172A" alt="Apache 2.0 License" />
</p>

<p align="center">
  <strong>New here?</strong> Start with <a href="ONBOARDING.md">ONBOARDING.md</a> · <strong>Deep dive:</strong> <a href="WORKBOOK.md">13-Chapter Master-Teacher Whitepaper</a> (export Light &amp; Dark Word <code>.docx</code> anytime with <code>project000 workbook . --both</code>)
</p>

---

## Why Project 000?

Prose rules in `AGENTS.md` break down the moment an AI coding loop hits multi-round pressure. Project 000 puts the circuit breakers in **executable code**, not polite wishes:

1. **You hold final GO — never blind merges.** Work happens on isolated feature branches behind explicit human approvals. Passing PRs include a plain-English **30-Second Learning Card** (*What changed / How it works / Why it matters / Watch out for*) whenever markers are present, so you can audit and merge safely even from your phone.
2. **No model grades its own homework.** Three separate frontier labs split **Plan**, **Build**, and **Audit** (`Antigravity · Gemini 4 Neon` Architect with local read-only `project000 mcp`, `Claude Code · Claude Opus 5.6` Builder, `Codex · GPT-6.3 Astra` read-only Reviewer), reducing same-family self-preference risk.
3. **Hard breakers stop runaway loops.** Risk-gated **Green / Yellow / Red** `plan-review` catches architectural blockers before code is written (and flags oversized monoliths to split via *Big Map, Small Bricks*). Then `project000 run` enforces **Single-Pass Build Review · Max 2 Attempts** (`--max-rounds` `1–3`, default `2`) with 10-minute idle and 60-minute hard process-group watchdogs, halting cleanly on `NEEDS_HUMAN`.
4. **One calm local cockpit (`project000 studio`).** Launch Gear 1 single runs, Gear 2 independent queues, or Gear 3 linked missions from `127.0.0.1`, track 4-week cycles, inspect zero-LLM Weekly Kaizen scorecards, and export clickable Word Project Whitepapers without terminal glue.
5. **Lean Git-first memory, zero dependencies.** Always-on Layer 1 repo memory is hard-capped at `<= 200` lines (`project000 check --strict`), runs on pure Node.js `>= 22` with zero npm packages, and keeps run receipts in `.handoff/runs.jsonl`.

---

## Mission Studio (`project000 studio` · v3.0 Living Mirror)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/studio-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/studio-light.png" />
    <img src="assets/studio-light.png" alt="Project 000 Mission Studio v3.0 Living Mirror — Local Founder Cockpit (Day & Dark)" width="100%" />
  </picture>
</p>

*Mission Studio `v3.0` Living Mirror on `127.0.0.1` — compiled to zero-runtime-dependency static assets under strict CSP, featuring Mother Hub landing with OS-wide Delta & Full-Day Wraps, O(1) SSE local-change live sync, a calm 5-view per-project cockpit (Mission Board with folded 4-Week Cycles & Founder `Copy Fix Prompt`, 10-Node Live Engine with 4-Gear strip & Historical PR Auto-Replay, merged plain-English Health with Wilson/CUSUM Kaizen + Upkeep + `000 / GHOSTS` + Readiness, Whitepaper `.docx` export, and Setup & Updates), a Contextual Right Inspector (Coffee Brief & Scope Fence), and a single Developer Control Room drawer — verified via headless Chrome (`project000 ui-check`).*

---

## The Zero Layer: 4 Seats, One Human Owner

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/01-zero-layer-seats_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/diagrams/01-zero-layer-seats.png" />
    <img src="assets/diagrams/01-zero-layer-seats.png" alt="The Zero Layer & 4 Seats — Human Final GO above Architect, Builder, and Single-Pass Reviewer" width="100%" />
  </picture>
</p>

- **Boss (Human Owner):** Vision, priorities, and explicit final GO on every plan, write, merge, deploy, or spend.
- **Architect (Antigravity · Gemini 4 Neon · High):** Bounded plans grounded by read-only `project000 mcp`, zero-placeholder `.handoff/builder.md` briefs, and 3-LLM model audits.
- **Builder (Claude Code · default `opus` alias / Claude Opus 5.6):** Implements approved briefs on feature branches inside SawStop OS sandbox rails and returns real diffs + test receipts.
- **Reviewer (Codex · default `gpt-6.3-astra` · High):** Read-only pre-build plan audit (`plan-review`) and **Single-Pass Build Review · Max 2 Attempts** (`run`) → crisp `PASS` or concrete `[S0]`/`[S1]` blockers. Never edits files.

*(See [AGENTS.md](AGENTS.md) and [WORKBOOK.md](WORKBOOK.md) for Adaptive Builder, Big Map Small Bricks, Zero-Amnesia Capture, and Release Sync laws.)*

---

## One Job End-to-End

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/02-one-job-end-to-end_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/diagrams/02-one-job-end-to-end.png" />
    <img src="assets/diagrams/02-one-job-end-to-end.png" alt="One Job End-to-End — Automated Switchboard flow with Single-Pass Review · Max 2 Attempts" width="100%" />
  </picture>
</p>

---

## Install & First Run

> **Onboarding an existing repo or brand new to Git?** Follow the step-by-step walkthrough in **[ONBOARDING.md](ONBOARDING.md)** (live-tested end-to-end).

- **Required:** Node.js `>= 22` (zero npm dependencies) and Git.
- **Optional (for automated runs, sandboxing & UI checks):** `claude` (Claude Code CLI), `codex` (OpenAI Codex CLI), `gh` (GitHub CLI), `@anthropic-ai/sandbox-runtime` (`srt`), and Chrome/Chromium (for `project000 ui-check`).

```bash
# 1. Clone, verify tests, and link the `project000` CLI globally
git clone https://github.com/DavidMasino/project-000.git
cd project-000
npm test
npm link

# 2. Check your local setup (~1 second)
project000 doctor

# 3. Stamp a new private-by-default v2.2 project workspace
project000 init ../my-app --name "My App" --github
#    Local-only alternative (no GitHub): omit --github, then inside ../my-app run
#    `git init && git add . && git commit -m "chore: init workspace"`

# 4. Write your approved brief into ../my-app/.handoff/builder.md
#    (Put branch, title, and test_cmd in YAML frontmatter for a fixed 4-word run command)

# 5. Pre-Build Plan Review (crew policy: skip on Green; 1 pass on Yellow; APPROVE on Red)
project000 plan-review ../my-app

# 6. Run the Switchboard (Builder → srt hygiene/tests → Codex Single-Pass Review → PR)
project000 run ../my-app --pr
#    Local-only alternative: project000 run ../my-app --no-sync

# 7. After you merge the PR, sync main and open Mission Studio anytime
project000 sync ../my-app
project000 studio
```

<details>
<summary><strong>All 18 CLI Commands (`project000` v2.5.0 Reference)</strong></summary>

| Command | Purpose |
| :--- | :--- |
| `project000 doctor` | Verifies local Node, Git, `gh`, `claude`, `codex`, `srt`, and expiring auth warnings |
| `project000 init <dir> --name "<Name>" [--github] [--dry-run]` | Stamps the 12-file `v2.2` workspace (never overwrites); `--github` creates a `--private` repo |
| `project000 check <dir> [--strict]` | Enforces `<= 200`-line Layer 1 cap, `.gitignore`, and protected env hygiene (`--strict` adds inline-path & OS-version checks) |
| `project000 plan-review <dir> [--branch <feat/...>]` | Read-only 1-pass Codex brief audit → 15-Second Plan Check Card + Brief SHA-256 rubric + Monolith Split `HINT` (`--branch` overrides the brief branch; macOS `caffeinate` keeps long reviews awake) |
| `project000 run <dir> [--pr] [--no-sync]` | Gear 1 Switchboard: Builder → `srt` check/tests → Codex Single-Pass Review (Max 2 Attempts) → PR |
| `project000 queue <dir> [--pr] [--on-fail stash] [--mission-branch <br>]` | Gear 2 Independent Queue (`.handoff/queue/*.md`) or Gear 3 Linked Mission on one branch with shared Brief SHA-256 rubrics |
| `project000 sync <dir>` | Fast-forwards `main`, safely prunes merged branches, and prints calm doc/audit/OS-upgrade nudges |
| `project000 logs <dir> [--failures] [--verbose] [--limit N]` | Inspects `.handoff/runs.jsonl` verdicts, models, durations, and saved failure blockers |
| `project000 kaizen <dir>` | 100% read-only, zero-LLM weekly funnel, `Builder → Reviewer` scorecard, repeated-mistake radar, and 30-day rule-pruning check |
| `project000 studio` | Launches Mission Studio `v3.0` Living Mirror (Mother Hub, 5-View Cockpit & 10-Node Live Engine) on `127.0.0.1` |
| `project000 ui-check <dir> [--ui-url <url>]` | Real-Eyes headless Chrome (loopback only) UI gate across desktop/600px viewports and Light/Dark themes |
| `project000 workbook <dir> [--dark \| --both]` | Compiles `WORKBOOK.md` + PNG diagrams into clickable Master-Teacher Word `.docx` Project Whitepapers (linked TOC & URLs, Word Navigation outline) |
| `project000 whats-new <dir> [--all]` | Read-only check of OS release highlights your repo is behind on |
| `project000 upgrade (<dir> \| --all) [--dry-run]` | Opt-in atomic sync of the 5 Zone 1 OS rule files (preserves `<!-- PROJECT-SPECIFIC -->` blocks; `--all` takes no `<dir>` and skips Project 000's own source checkout) |
| `project000 register --scan <parent-dir>` / `--list` | Manages the shared local repo registry used by `upgrade --all` and `studio` |
| `project000 map [<dir>] [--seams <path>] [--query <text>]` | Read-only CS Context Engine: code overview + top hubs, 1-hop import seams, and BM25 function search over Git-tracked files |
| `project000 mcp [--root <dir>]` | Offline, read-only stdio MCP bridge exposing `map`, `doctor`, and status tools to the Antigravity Architect seat (see `antigravity-plugin/`) |
| `project000 ghost <capture\|list\|haunt> [dir]` | `000 / GHOSTS` bug-replay verification: capture fixed bugs privately and replay them in throwaway `srt`-sandboxed copies (`PROTECTED` / `UNPROTECTED` / `DRIFTED`) |

</details>

---

## The Two-Layer Brain & Security Guardrails

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/03-two-layer-brain_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/diagrams/03-two-layer-brain.png" />
    <img src="assets/diagrams/03-two-layer-brain.png" alt="The Two-Layer Brain — Lean Layer 1 cap, on-demand Layer 2, and safe opt-in upgrades" width="100%" />
  </picture>
</p>

Project 000 splits repo memory into **Layer 1 Always-On (`<= 200` lines total)** (`AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md`, `GEMINI.md`, `CLAUDE.md`) and **Layer 2 On-Demand** ([WORKBOOK.md](WORKBOOK.md), [SECURITY.md](SECURITY.md), `DECISIONS.md`, `CONSTITUTION.md`, `.agents/skills/`). Opt-in `project000 upgrade` updates only the **5 Zone 1 OS rule files** atomically (`AGENTS.md` last) while leaving **Zone 2 Project Brain** (`STATUS.md`, `TASKS.md`, `WORKBOOK.md`, `DECISIONS.md`), `<!-- PROJECT-SPECIFIC -->` blocks, and **Zone 3 App Code** untouched.

### Hard Guardrails Enforced in Code

- **Fail-Closed OS Sandboxing (`srt` + SawStop Builder):** When `srt` is installed, Step 2 (`project000 check` and configured `--test-cmd`, which runs only after hygiene passes) executes inside the OS sandbox with credential/env denylists and secret-env scrubbing (`pass_env:` opt-in), and Claude's native OS-sandboxed Bash runs with zero network unless the brief sets `allow_domains:` (retaining Claude's own auth vars, denying `.env`/credentials and `.git/hooks` + `.git/config` writes in Bash, and denying Claude's native `Edit`/`Write` tools on `.git/**`). If `srt` is missing and tests are configured, `--sandbox auto` aborts before the Builder (including `--dry-run`) until you explicitly pass `--sandbox none`; without configured tests, the Builder runs with restricted Bash and a loud `WARN` precedes host `project000 check`.
- **Isolated Read-Only Reviewer & Tamper Guards:** Codex runs with a strict positive-allowlist environment, `--ignore-user-config --ignore-rules`, hooks/plugins/apps disabled, and refuses project `.codex/config.toml` MCP/hook definitions. Pre/post covered tree hashes halt immediately on `REVIEWER_TAMPER`, and a two-phase Git-metadata snapshot halts on `BUILDER_GIT_TAMPER` if the Builder alters Git config or hooks.
- **Anti-Cheating, Watchdogs & Cryptographic Receipts:** Optional `lock_tests: true` fingerprints test files + `HEAD`; Codex audits test weakening, tautological assertions, swallowed errors, invisible Unicode, and edits to sensitive rule/workflow files. Supervised steps run under 10m idle / 60m hard `SIGKILL` process-group watchdogs (`WATCHDOG_CLEANUP_FAILED` on unconfirmed cleanup). Passing runs log the covered SHA-256 `reviewed_hash` and any run-created `commit_sha` (`null` when no commit is created; neither proves a merge) in `.handoff/runs.jsonl`.
- **Deterministic `0.01s` Test-Skip / Reward-Hacking Radar:** Before Codex spends a token, every added diff line is scanned for newly skipped or disabled tests across JS/TS, Python, Go, Rust, and Java (`.skip(`, `@pytest.mark.skip`, `t.Skip(`, `#[ignore]`, `@Disabled`); hits are surfaced to the Reviewer and on final-round `NEEDS_HUMAN` receipts.
- **Overnight Sleep Guard:** `run`, `queue`, and `plan-review` keep a macOS machine awake with `caffeinate` for the length of the job, and every `gh` call runs non-interactively.
- **Private by Default & Zero-GitHub Local Mode:** `init --github` always creates a `--private` repo and checks protected `.env`/`.handoff/` filenames; `init`, `run`, and `workbook` refuse symlinks. To skip GitHub sync and PR creation, omit `--github`/`--pr`, initialize Git with an initial commit for fresh local projects (`git init && git add . && git commit -m "chore: init workspace"`), and pass `--no-sync` to `run` / `queue` (AI-provider CLI calls, permitted subprocess networking, standalone `sync`, and Studio GitHub checks stay outside `--no-sync`; without `--pr`, an independent local queue stops after its first local `PASS`, while Linked Missions continue across steps and reject `--on-fail stash`).
- **Safe Opt-In Upgrades & Policy Boundaries:** `project000 upgrade` refuses dirty Zone 1 files, unwrapped custom sections, or downgrades unless `--force` is passed, and never stages, commits, or pushes. Pre-build risk lanes (Green/Yellow/Red) are governed by crew policy rather than automatic CLI classification; `run` loads a Brief SHA-256-bound rubric only when a matching `APPROVE` card exists for the same branch and brief. Full forensic specifications live in [SECURITY.md](SECURITY.md) and [WORKBOOK.md](WORKBOOK.md) (Chapter 7).

---

## Roadmap

- **Shipped (`CLI v2.5.0` · `OS v2.2` · `Studio v3.0` Cockpit · `Apache 2.0`):** 18-command zero-dep CLI, SawStop Builder & `srt` OS sandbox, 5-Lock security hardening, Green/Yellow/Red 3-Lane `plan-review` + `Big Map, Small Bricks` split hints, Fail-Closed Acceptance Rubrics, Gear 1/2/3 execution, zero-LLM Quant Kaizen (Wilson 95% CI + Page's CUSUM), headless-Chrome `ui-check`, clickable Master-Teacher `.docx` Project Whitepaper engine, `map` CS Context Engine, read-only `mcp` Local MCP Bridge + Antigravity plugin, Test-Skip Radar v2 + Test-Count Delta Guard, Full Push Guard, Simple Instant Upgrade UX (`upgrade . --commit`), Auto 2-Layer PR Drawer, private append-only `.handoff/attempts.jsonl` journal, full `000 / GHOSTS` MVP (`capture`/`list`/`haunt`), Single A-to-Z Blueprint ([docs/BLUEPRINT.md](docs/BLUEPRINT.md)), and Mission Studio `v3.0` Living Mirror (Mother Hub + OS-wide Wraps, O(1) SSE live sync, 5-view IA + folded Cycles + merged Health, 10-Node Live Engine + 4-Gear strip + Historical PR Auto-Replay, Contextual Right Inspector + Developer Control Room, and origin-bound GitHub CI check & merge-readiness wiring).
- **Next (`v3.0` Finish & Public Launch):** Final Studio `v3.0` bricks (2-step Boss-confirmed `Merge & Sync` + Complete Behind-the-Curtain backlog/decisions/garden mirror), Bible-grade A-to-Z Whitepaper rewrite (`WORKBOOK.md` + Light/Dark `.docx`), `npm` + Antigravity Marketplace public launch, `project000-web`, and voiceover Launch Video (`T06.8`).
- **Conditional / Post-Launch (`v3.1+`):** Narrow `GHOSTS` Right Alarm pilot, timeboxed synthetic Chronos exam, strictly-separate *Déjà Vu* 3D Live-Engine Hologram showcase, and demand-gated `Project 000 Teams` / `Zero Proof` / Swappable Seats.

---

## License

Apache 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
