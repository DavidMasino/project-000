<p align="center">
  <img src="assets/banner.svg" alt="PROJECT-000 — The Zero Layer" width="100%" />
</p>

<h1 align="center">Project 000 — The Zero Layer</h1>

<p align="center">
  <strong>One human in command of AI crews.</strong><br/>
  Zero-dependency, Git-first Multi-AI Operating System with hard circuit breakers, OS sandboxing, 30-Second PR Learning Cards, and native Word v3.1 Workbooks.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ARCHITECT-ANTIGRAVITY%20GEMINI-38BDF8?style=flat-square&labelColor=0F172A" alt="Architect: Antigravity Gemini" />
  <img src="https://img.shields.io/badge/BUILDER-CLAUDE%20CODE-F59E0B?style=flat-square&labelColor=0F172A" alt="Builder: Claude Code" />
  <img src="https://img.shields.io/badge/REVIEWER-CODEX%201--ROUND-A78BFA?style=flat-square&labelColor=0F172A" alt="Reviewer: Codex 1-Round" />
  <img src="https://img.shields.io/badge/GATE-HUMAN%20FINAL%20GO-10B981?style=flat-square&labelColor=0F172A" alt="Gate: Human Final GO" />
</p>

<p align="center">
  <a href="https://github.com/DavidMasino/project-000/actions/workflows/ci.yml"><img src="https://github.com/DavidMasino/project-000/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/VERSION-v2.1.0-FACC15?style=flat-square&labelColor=0F172A" alt="Version v2.1.0" />
  <img src="https://img.shields.io/badge/RUNTIME-NODE%20%3E%3D%2022-339933?style=flat-square&labelColor=0F172A" alt="Node >= 22" />
  <img src="https://img.shields.io/badge/DEPS-ZERO-10B981?style=flat-square&labelColor=0F172A" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/LICENSE-MIT-64748B?style=flat-square&labelColor=0F172A" alt="MIT License" />
</p>

---

## Why Project 000?

Prose rules in `AGENTS.md` break down the moment an AI coding loop gets trapped in multi-round review pressure. Project 000 puts the guardrails in **code**, not wishes:

1. **No context bloat:** Always-on Layer 1 files are hard-capped at **200 lines** (`project000 check`). Deep docs (`WORKBOOK.md`, `DECISIONS.md`, `SECURITY.md`, skills) load only on demand.
2. **No 19-round AI slop spirals:** `project000 run` enforces a **hard 2-round circuit breaker** and a **1-round read-only cross-vendor review** (`Claude Code` builds → `srt` sandbox runs checks & tests → `Codex` reviews once → stops for human decision).
3. **No blind "zombie merges":** Every passing PR auto-embeds a plain-English **30-Second Learning Card** (*What changed / How it works / Why it matters / Watch out for*) so you can audit and merge safely — even from your phone.
4. **Human-ready Word Workbooks from Git:** Keep `WORKBOOK.md` as the single source of truth in Git and export executive **Light & Dark `.docx` Word files** anytime with zero dependencies (`project000 workbook --both`).

---

## Install & Prerequisites

- **Required:** Node.js `>= 22` (zero npm packages to install) and Git.
- **Optional (for automated runs & GitHub):** `claude` (Claude Code CLI), `codex` (OpenAI Codex CLI), `gh` (GitHub CLI), and `@anthropic-ai/sandbox-runtime` (`srt`).

```bash
git clone https://github.com/DavidMasino/project-000.git
cd project-000
npm test

# Optional: expose `project000` globally on your PATH
npm link
```

---

## Quickstart (`project000` v2.1 CLI)

```bash
# 1. Preview what a new v2.1 project stamps (zero filesystem or network writes)
project000 init ../my-app --name "My App" --github --dry-run

# 2. Stamp the canonical 12-file v2.1 workspace (safe-by-default: never overwrites existing files)
#    Add --github to initialize Git + create a PRIVATE GitHub repo automatically
project000 init ../my-app --name "My App" --github

# 3. Verify repo hygiene (Layer 1 <= 200 lines, .gitignore, zero tracked secrets, v2.1 check)
project000 check ../my-app --strict

# 4. Run the automated Switchboard: Builder → srt sandbox check/tests → 1-round Codex review
#    Add --pr to commit, push, and open a GitHub PR with a 30-Second Learning Card on PASS only
project000 run ../my-app --brief .handoff/builder.md --branch feat/my-task --test-cmd "npm test" --pr

# 5. Post-merge cleanup: fast-forward main from origin and safely prune merged branches
project000 sync ../my-app

# 6. Export WORKBOOK.md to native Word (.docx) Light + Dark editions (zero dependencies)
project000 workbook ../my-app --both

# 7. Inspect the JSONL run logbook (.handoff/runs.jsonl)
project000 logs ../my-app
```

---

## 3-LLM Crew & End-to-End Flow

```text
[1. PLAN]    Architect (Antigravity / Gemini) ──▶ Bounded plan + zero-placeholder .handoff/builder.md
[2. BUILD]   Builder (Claude Code)            ──▶ Feature-branch diff + tests (never commits to main)
[3. VERIFY]  OS Sandbox (srt)                 ──▶ project000 check + --test-cmd (no .env / no network)
[4. REVIEW]  Reviewer (Codex, read-only)      ──▶ 1-round independent audit → VERDICT: PASS / FAIL
[5. DECIDE]  Human Owner                      ──▶ Reads 30-Second Learning Card → explicit Merge GO
[6. SYNC]    project000 sync                  ──▶ Fast-forwards main + safely prunes merged branch
```

---

## Two-Layer Brain & Repository Layout

| Path | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | **Layer 1** *(Always-On)* | Shared crew roles, `OS Version: v2.1`, explicit gates, and operating laws |
| `GEMINI.md` / `CLAUDE.md` | **Layer 1** *(Always-On)* | Thin native adapters for Antigravity (Gemini) and Claude Code |
| `PROFILE.md` | **Layer 1** *(Always-On)* | Partner communication tone and founder focus/cash guardrails |
| `STATUS.md` / `TASKS.md` | **Layer 1** *(Always-On)* | 2-sentence status, scope fence, and single active task card |
| `WORKBOOK.md` | **Layer 2** *(On-Demand)* | Living master project book (canonical source for Word `.docx` exports) |
| `SECURITY.md` | **Layer 2** *(On-Demand)* | Non-negotiable secrets, spending, Git safety, and `srt` sandbox rules |
| `DECISIONS.md` / `CONSTITUTION.md` | **Layer 2** *(On-Demand)* | Append-only decision log and stable mission principles |
| `presets/document-style/` | **Layer 2** *(On-Demand)* | Locked Word Premium Style v3.1 & writing grammar shared by all projects |
| `.agents/skills/` | **Layer 2** *(On-Demand)* | Progressive-disclosure skills (`model-audit`, `x-craft`) |
| `bin/project000.mjs` / `lib/` | **Tooling** | Zero-dep CLI (`init`, `check`, `run`, `logs`, `sync`, `workbook`), Switchboard, sandbox & native OOXML builder |
| `project-template/` | **Starter Kit** | Canonical 12-file v2.1 template stamped onto every new project |
| `srt/` & `tests/` | **Verification** | Verified `srt` sandbox config and cross-platform `node:test` suite |

---

## Security & Hard Guardrails

- **Secrets are human-only:** `.env` and `.env.*` are blocked from staging, PRs, `--brief` reads, and `srt` sandbox reads.
- **Private by default:** `project000 init --github` ALWAYS creates a `--private` repository — you decide later if a project goes public.
- **Symlink & tamper defense:** `init`, `run`, and `workbook` refuse symlinks (`lstatSync` + `O_NOFOLLOW`), and `run` hashes the working tree around Codex to abort on any reviewer tampering (`REVIEWER_TAMPER`).
- **Hard round cap:** `project000 run` enforces `--max-rounds` (default `2`, max `3`) in code and escalates cleanly to the human instead of looping endlessly.

---

## Roadmap

- **`v2.0` Core OS & Switchboard** — Two-layer `<200`-line brain, `init`/`check`/`run --pr`/`logs`/`sync`, `srt` sandbox, 30-Second Learning Cards. *(Complete)*
- **`v2.1` Workbook & GitHub Automation** — `WORKBOOK.md`, native cross-platform Word Premium Style v3.1 `.docx` exporter (`workbook`), `check --strict` version-drift detection, MIT license, GitHub Actions CI, and private-by-default `init --github`. *(Complete)*
- **`v2.2` Live-Action Runner & Mission Studio (`project000 studio`)** — Real-time Builder/Reviewer progress streaming (`--live`), visual task cockpit, logbook analytics, and draft-only Build-in-Public X Craft. *(Next)*

---

## License

MIT — see [LICENSE](LICENSE).
