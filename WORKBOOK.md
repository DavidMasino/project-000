# Project 000 — Project Workbook

**Version:** v2.1 · **Last Updated:** 2026-12-05 · **OS Version:** v2.1

> **In short.** Project 000 is the Zero Layer above AI coding crews — one human in command of structured AI seats (Architect, Builder, 1-Round Reviewer) across every project. It replaces 19-round AI slop loops, context bloat, and blind merges with hard code breakers, OS sandboxing, 30-Second Learning Cards, and native executive Word Workbooks.

---

## 1. The Problem We Solve
Working with one AI in one chat is easy. Running serious software across parallel projects with multiple AI models breaks down in four predictable ways:

- **Context bloat:** Instruction files grow to thousands of lines, slowing every turn and confusing new chats with stale rules.
- **Multi-round AI slop spirals:** Soft prose rules in `AGENTS.md` lose under multi-round review pressure — an uncapped Builder/Reviewer loop can turn a 400-line feature into 5,000 lines of over-engineered bloat.
- **Blind merges:** Long technical diffs tempt busy founders to click Merge without understanding what changed or what risk was introduced.
- **Manual setup drift:** Every new repository starts with inconsistent folders, missing `.gitignore` secret guards, and stale hand-edited Word documents.

## 2. The Zero Layer & 3-LLM Crew
**Build systems that build better systems.** Project 000 does not replace your AI models — it assigns each model one clear seat with hard boundaries enforced in code:

| Seat | Role & Responsibility | Hard Boundary (Never Does) |
| :--- | :--- | :--- |
| **Human Owner** | Vision, priorities, and final GO on plans, merges, deploys, and spend | Manual copy-paste glue or blind merging |
| **Architect (Antigravity / Gemini)** | Bounded architecture, zero-placeholder `.handoff/builder.md` briefs, and objective 3-LLM Model Audits | Silent scope creep or unapproved repo mutations |
| **Builder (Claude Code)** | Implements approved briefs on feature branches with automated tests and receipts | Committing to `main`, pushing remotes, or touching `.env` |
| **Reviewer (Codex)** | Single read-only independent audit returning crisp `VERDICT: PASS` or concrete blockers | Editing repo files, rewriting briefs, or multi-round nitpick loops |

## 3. Why Hard Code Breakers Beat Prompt Prose
Architecture beats raw model size. Inside Project 000, every critical guardrail lives in executable, tested code rather than polite prompt instructions:

- **200-Line Layer 1 Cap:** `project000 check` enforces that always-on context (`AGENTS.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md`, `GEMINI.md`, `CLAUDE.md`) stays at or under 200 lines total.
- **Hard 2-Round Circuit Breaker:** `project000 run` physically halts Builder→Reviewer cycles at `--max-rounds` (default `2`, max `3`) and hands back to the human (`NEEDS_DAVID`) instead of spiraling.
- **OS Sandboxing (`srt`):** Verification checks and test suites run inside Anthropic's Sandbox Runtime with `.env`, SSH keys, and network access blocked.
- **Tamper & Symlink Defense:** `init`, `run`, and `workbook` refuse symlinks (`lstatSync` + `O_NOFOLLOW`), and `run` hashes the repo around Codex to abort immediately if a read-only reviewer modifies any file.
- **30-Second Learning Cards:** Every passing PR includes four plain-English lines (*What changed / How it works / Why it matters / Watch out for*) so the owner learns on every merge and can approve safely from mobile.

## 4. Active v2.1 Modules

| Module | Purpose | Status |
| :--- | :--- | :--- |
| **Starter Kit (`project000 init`)** | Stamps a clean 12-file v2.1 workspace (two-layer brain, `WORKBOOK.md`, PR template, Git hygiene) | Active (`v2.1`) |
| **Private GitHub Setup (`init --github`)** | Initializes `main`, creates initial commit, and spins up a private GitHub repo via `gh` | Active (`v2.1`) |
| **Hygiene Gate (`project000 check`)** | Verifies Layer 1 <= 200 lines, `.gitignore`, zero tracked secrets, and `v2.1` alignment (`--strict`) | Active (`v2.1`) |
| **Switchboard (`project000 run`)** | Runs Builder → `srt` sandbox check & tests → 1-round Codex review → PR with 30-Second Learning Card | Active (`v2.1`) |
| **Git Hygiene (`project000 sync` / `logs`)** | Fast-forwards `main`, safely prunes merged local branches, and displays JSONL run history | Active (`v2.1`) |
| **Document Style (`presets/document-style/`)** | Canonical Word Premium Style v3.1 (Georgia/Aptos, calm blue/grey boxes, navy tables, light + dark) | Active (`v2.1`) |
| **Workbook Exporter (`project000 workbook`)** | Cross-platform, zero-dep native OOXML `.docx` generator matching Word Premium Style v3.1 | Active (`v2.1`) |
| **Mission Studio (`project000 studio`)** | Visual cockpit, live Builder/Reviewer stream (`--live`), Task Cards, logbook analytics, and X Craft | Next (`v2.2 / T05`) |

## 5. Where It Stands

> **Where it stands · 2026-12-05.**
> - [x] Lean two-layer OS (`T01`–`T03`) proven with Layer 1 well below the 200-line cap
> - [x] Hands-free Switchboard (`project000 run --pr`), `srt` sandbox, `project000 sync`, and 30-Second Learning Cards verified live on GitHub (PR #1–#5 merged)
> - [x] Cross-platform native OOXML Word Premium Style v3.1 exporter (`project000 workbook --both`) verified in Microsoft Word (Light & Dark editions)
> - [x] Public GitHub infrastructure (`LICENSE` MIT, GitHub Actions CI, `HUMAN · FINAL GO` banner, private-by-default `init --github`) delivered in `T04.3c`
> - [ ] Real-time `--live` Builder/Reviewer progress streaming & Mission Studio visual cockpit (`T05`)
>
> *A tick means a file or command receipt proves it; an empty box is work, not a wish.*

## 6. Roadmap
- **Now (`v2.1` Complete):** Public-ready `project-000` repository on GitHub with live CI, MIT license, native Light/Dark Word Workbooks, and private-by-default `init --github`.
- **Next (`v2.2`):** Add `--live` real-time streaming to `project000 run`, roll v2.1 out across onboarded projects, and launch Build-in-Public X Article using real verified receipts.
- **Later (`T05`):** Ship **Mission Studio (`project000 studio`)** — a visual founder cockpit built directly on top of the zero-dependency CLI engine.

---

*Canonical source of truth in Git. Export styled Light & Dark Word (`.docx`) editions anytime with `project000 workbook . --both`. Retired decisions live in `DECISIONS.md`.*
