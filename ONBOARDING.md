# Project 000 — Day-1 Onboarding Guide

**Version:** Project 000 `v2.3.1`

This guide takes you from zero to your first approved task. It works whether you are starting a brand-new project or bringing over an existing repo you have been building with Claude, Codex, or another tool.

Go one step at a time. Every command goes in your Terminal app.

---

## 1. Before You Start — Check Your Computer

You need a few free tools. If you already have one, skip that step.

**Step 1 · Install Node.js 22 or newer.** Download the LTS installer from [nodejs.org](https://nodejs.org) and run it. Then check:

```bash
node --version
```

**Step 2 · Install Git.** On macOS:

```bash
xcode-select --install
```

On Windows or Linux, download Git from [git-scm.com](https://git-scm.com).

**Step 3 · (Optional) Create a free GitHub account and install the GitHub CLI.** Skip this if you want **Zero-GitHub / Local-Only Mode** — just leave `--github` and `--pr` off every command and Project 000 runs 100% on your computer with zero GitHub access. Otherwise, sign up at [github.com](https://github.com). On macOS (with [Homebrew](https://brew.sh)):

```bash
brew install gh
gh auth login && gh auth setup-git
```

`gh auth setup-git` lets automated runs push without stopping to ask for a password.

**Step 4 · Clone and link Project 000.** This puts the `project000` command on your computer:

```bash
git clone https://github.com/DavidMasino/project-000.git && cd project-000 && npm link
```

`npm link` makes `project000` a global command (no packages are installed — Project 000 has zero dependencies). From then on, inside **any** repo you can type clean commands like `project000 check .` or the fixed Gear 1 command `project000 run . --pr` — no long paths. When you `git pull` inside the `project-000` folder, every repo picks up the new CLI engine automatically.

**Step 5 · Run the doctor.** It checks your setup in about a second, with zero network calls:

```bash
project000 doctor
```

| Tool | Status | What it's for |
| :--- | :--- | :--- |
| `node` (>= 22), `git` | **Required** — doctor FAILs without them | Runs the CLI and tracks your work |
| `gh` (+ logged in) | Recommended — WARN only | Creates private repos and opens PRs |
| `claude` (Claude Code CLI) | Optional — WARN only | The Builder seat (Claude Opus 5.5 · xHigh) for automated runs |
| `codex` (Codex CLI) | Optional — WARN only | The Reviewer seat (GPT-5.6 Luna · High · Single-Pass Review · Max 2 Attempts) for automated runs |
| `srt` (sandbox runtime) | Optional — WARN only | Runs checks and tests inside an OS sandbox |

Every warning prints a one-line fix. You can start planning with only the required tools and add the rest when you're ready for automated runs.

> **Verified production lineup:** Antigravity **Gemini 4 Neon (High)** Architect · Claude Code **Claude Opus 5.5 (xHigh)** Builder · Codex **GPT-5.6 Luna (High)** Reviewer (configurable anytime via `--model-build` / `--model-review`).

**Step 6 · Check for OS updates.** If `doctor` or `check` shows an update notice, see what's new (read-only, never changes your files). It shows only the latest release's highlights; add `--all` for the full history:

```bash
project000 whats-new .
```

**Step 7 · (Optional) Upgrade your OS rules.** Upgrades are always opt-in. Preview first — nothing is written:

```bash
project000 upgrade . --dry-run
```

If the preview looks right, apply it:

```bash
project000 upgrade .
```

What `upgrade` touches, in plain English:

- **Zone 1 · OS Rules** (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`, `.github/pull_request_template.md`) — refreshed from the latest template. Your Project Name, Owner Name, and anything inside `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->` blocks are kept.
- **Zone 2 · Project Brain** (`STATUS.md`, `TASKS.md`, `DECISIONS.md`, `WORKBOOK.md`, and friends) — never touched.
- **Zone 3 · App Code** — never touched.

**Keep your custom rules safe:** wrap any repo-specific rule you added to a Zone 1 file like this (each marker on its own line) so upgrades never wipe it:

```markdown
<!-- PROJECT-SPECIFIC -->
- Always run the data-validation script before any merge.
<!-- /PROJECT-SPECIFIC -->
```

`upgrade` never stages, commits, or pushes — you review the diff and commit it yourself.

---

## 2. Our Tested 3-Seat Crew (and How Model Selection Works)

The stack we test and run every day:

**Antigravity · Gemini 4 Neon (High) Architect · Claude Code · Claude Opus 5.5 (xHigh) Builder · Codex · GPT-5.6 Luna (High) Reviewer (Single-Pass Review · Max 2 Attempts)** — and you, the human, give the final GO.

You can pick the model inside each seat:

| Seat | How to choose the model |
| :--- | :--- |
| Architect (Antigravity) | The model picker inside Antigravity |
| Builder (Claude Code) | `--model-build <model>` or env `PROJECT000_MODEL_BUILD` |
| Reviewer (Codex) | `--model-review <model>` or env `PROJECT000_MODEL_REVIEW` |

Swapping the vendor CLI itself (for example, a different tool in the Builder seat) is not supported yet. It is on the roadmap.

**Tip — make your choice stick.** Add one line to `~/.zshrc` so it survives Terminal restarts:

```bash
export PROJECT000_MODEL_REVIEW="your-preferred-codex-model"
```

Then run `source ~/.zshrc` or open a new Terminal window. Every run records the exact models used in `.handoff/runs.jsonl`.

---

## 3. First Clicks in Antigravity — Two Paths

### Path A · Brand-New Project (Starting From an Empty Folder)

**Step 1 · Create a folder.**

```bash
mkdir -p ~/code/my-app
```

**Step 2 · Preview, then initialize.** The preview writes nothing:

```bash
project000 init ~/code/my-app --name "My App" --github --dry-run
```

If it looks right, run it for real:

```bash
project000 init ~/code/my-app --name "My App" --github
```

This stamps the 12 Project 000 OS files, sets up Git, and creates a **private** GitHub repo (leave off `--github` to stay local-only). It never creates a public one. You can make the repo public later if you choose to.

**Step 3 · Open `~/code/my-app` in Antigravity** (File → Open Folder) and paste this as your first message:

```text
You are my Architect for this project. Read AGENTS.md, PROFILE.md, STATUS.md, and TASKS.md first (read-only).
Then declare your surface, model, and role, and run: pwd && git status --short --branch
Ask me what I want to build, then propose ONE small first task as a complete, zero-placeholder brief.
Do not write, commit, or install anything until I say GO.
```

### Path B · Existing Project (Coming From Claude / Codex / Another Tool)

**Step 1 · Gather what to bring over.**

- **Your project folder** — the code stays exactly where it is.
- **Your useful notes** — specs, decisions, and "why we did it this way" context sitting in old Claude or Codex chats. Paste them into a temporary note, or into your first message to the Architect, so nothing valuable gets lost.

**Step 2 · Open your existing project folder in Antigravity** (File → Open Folder).

**Step 3 · Paste this audit prompt as Message #1.** Replace `My Project` with your project's name:

```text
You are my Architect. This is an EXISTING project I'm moving onto Project 000. Stay READ-ONLY until I say GO.

1. Declare your surface, model, and role, then run: pwd && git status --short --branch
2. Audit the repo: what is solid, and what is cluttered, outdated, or duplicated (old rule files, stale
   AI-instruction files, dead notes). List concrete file paths.
3. Run these two read-only commands and show me the output:
     project000 doctor
     project000 init . --name "My Project" --dry-run
   Explain in plain English which Project 000 files would be added and which already exist.
4. Propose ONE clean PR plan that:
   - adds the missing Project 000 OS files,
   - archives legacy rule clutter (move, don't delete),
   - carries over the important notes and decisions I paste below into STATUS.md, TASKS.md, or DECISIONS.md,
   - ends with: project000 check . --strict → PASS
5. Wait for my GO before writing anything.

My notes from earlier chats:
(paste here, or write "none")
```

**What `init` does to an existing repo:**

- Normal `project000 init .` **never overwrites** an existing file. It only adds the Project 000 files you're missing.
- `--force` overwrites only the 12 Project 000 OS files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md`, `SECURITY.md`, `DECISIONS.md`, `WORKBOOK.md`, `README.md`, `.gitignore`, `.github/pull_request_template.md`). It never touches your app code.
- **Watch out:** that list includes `README.md` and `.gitignore`. If your repo already has its own versions, don't use `--force`. Let the Architect merge them by hand in the PR plan.

---

## 4. Your Living `WORKBOOK.md` (Customizable, Not Rigid)

`init` gives you a starter `WORKBOOK.md` skeleton. It's a starting point, not a form you have to fill in. Add, rename, cut, or reshape sections with your Architect anytime. It grows with your project.

When you want a shareable copy, export Light and Dark Word files (zero dependencies):

```bash
project000 workbook . --both
```

The `.docx` files go to `exports/`. Git keeps `WORKBOOK.md` as the source of truth.

---

## 5. Pre-Build Plan Review — Sanity-Check the Plan Before Any Code

For risky or multi-file briefs only (skip it for small, obvious tasks), ask Codex to red-team the plan **before** anything gets built:

```bash
project000 plan-review .
```

It reads `.handoff/builder.md` against your real repo — read-only, zero writes to your code, zero branches, zero PRs — and saves a **15-Second Plan Check Card** to `.handoff/plan-review.md`.

The **3 Anti-Hypnosis Guardrails** keep it from turning into endless debate:

1. **1 pass only** — one review, never a loop.
2. **Max 3 blockers** — only the issues that truly matter.
3. **Architect triage** — your Architect marks every blocker `ACCEPT / REJECT / DEFER` before any code is written.

---

## 6. The 3 Ways of Working (Your Architect Advises Which One Fits)

**Tip — one fixed command.** Put the run settings in YAML frontmatter at the top of `.handoff/builder.md`, and Single Run becomes the same 4 words every time (`project000 run . --pr`). Supported keys: `branch`, `title`, `test_cmd`, `max_rounds`, `model_build`, `model_review`. Flags you type still win.

```markdown
---
branch: feat/my-task
title: Add the signup form
test_cmd: npm test
max_rounds: 2
---
# The approved brief starts here...
```

| Mode | Use it when | Command |
| :--- | :--- | :--- |
| **Single Run** | One approved task, start to finish | `project000 run . --pr` |
| **Independent Queue** | Several unrelated tasks overnight, each with its own PR | `project000 queue . --pr --on-fail stash` |
| **Linked Mission** | Steps that build on each other (A → B → C) on one branch with one combined PR | `project000 queue . --mission-branch feat/my-mission --pr` |

Queue briefs go in `.handoff/queue/*.md` and run in filename order. With `--on-fail stash`, a failed task is set aside and the queue moves on. A Linked Mission stops at the first failure, because later steps depend on it.

**When something fails,** read the saved reasons straight from disk (no copy-paste needed):

```bash
project000 logs . --failures
```

Every run follows **Single-Pass Review · Max 2 Attempts**: the Reviewer checks each attempt in one pass, and the run stops after at most 2 attempts by default (3 max) and hands the decision back to you. Nothing merges without your GO. Drop `--pr` from any command above for **Zero-GitHub / Local-Only Mode** — the work stays on a local branch for you to review.

---

## 7. Two Habits That Keep the Crew Sharp

**Adaptive Builder.** For small, obvious, low-risk steps, you may explicitly tell your Architect to make the change directly instead of handing it to the Builder. The result must be labeled `Self-verified (no independent review)` — or sent to Codex for an independent check. Your explicit GO is still required.

**Zero-Amnesia Capture Law.** Whenever you and your Architect lock an idea, fix, rule, or roadmap item in chat, the Architect immediately offers a 1-click GO to log it into `TASKS.md` or `DECISIONS.md`. Nothing you agreed on is allowed to live only in a chat window.

---

## 8. Mission Studio — Your Visual Cockpit (v2.3)

Prefer buttons over Terminal? Open Mission Studio. It runs only on your own computer (`127.0.0.1`):

```bash
project000 studio
```

Pick Gear 1 / 2 / 3 to launch a run or queue and watch the live 5-step progress rail, plan work in Cycles & Weeks, and see OS update alerts for every connected project.
