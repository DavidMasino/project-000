# Project 000 — Day-1 Onboarding Guide

**Version:** Project 000 `v2.3.2`

**Tested on macOS (Apple Silicon).** The `project000` tool is plain Node.js, so it also works on Linux and Windows — the commands below are the macOS versions.

This guide takes you from zero to your first approved task. It works for two kinds of people:

- **Brand new to building with AI?** Follow **Path A** (a fresh project we'll call `my-web-app`).
- **Already building with Claude, Codex, ChatGPT, or one AI model?** Follow **Path B** (your current project, which we'll call `my-existing-app`).

Go one step at a time. Every command goes in your **Terminal** app (press `⌘ + Space`, type `Terminal`, press Enter).

---

## 1. Before You Start — Shared Setup (Skip Anything You Already Have)

**Step 1 · Install your AI seats first.**

- **Antigravity** — your **Architect** cockpit. Download it, sign in, and select **Gemini 4 Neon · High** in its model picker. This is the one app you'll talk to every day.
- **Claude Code** *(optional)* — the **Builder** seat that writes the code during automated runs.
- **Codex CLI** *(optional)* — the **Reviewer** seat that double-checks the Builder's work.

> **Seats, not brands.** This is our tested default lineup, so Day 1 is zero guesswork. You can already pick a different model inside each seat today. Swapping the whole tool in a seat (for example, a different Builder app) is on the `v2.4+` roadmap.

**Step 2 · Install the free Mac basics.**

- **Node.js 22 or newer** — download the LTS installer from [nodejs.org](https://nodejs.org) and run it.
- **Git** — run this once:

  ```bash
  xcode-select --install
  ```

- **GitHub CLI** *(optional)* — with [Homebrew](https://brew.sh):

  ```bash
  brew install gh
  gh auth login && gh auth setup-git
  ```

  `gh auth setup-git` lets automated runs push without stopping to ask for a password.

**Step 3 · Git vs. GitHub in 2 sentences.**

**Git** is like **Time Machine** for your project: it lives on your Mac, it's required, and it gives you safe branches, clear "what changed" diffs, and 1-click undo. **GitHub** is like **iCloud** for your project: it's optional, and adds a cloud backup, merging pull requests from your phone (`project000 sync` then pulls those merges back to your Mac), and cloud test runs.

Everything else — `plan-review`, Gear 1/2/3, Mission Studio, and Workbooks — still works 100% on your Mac without GitHub. Just leave `--github` and `--pr` off every command (**Zero-GitHub / Local-Only Mode**).

**Step 4 · Create your tidy `~/code/` home and download Project 000.**

```bash
mkdir -p ~/code && cd ~/code
git clone https://github.com/DavidMasino/project-000.git
cd project-000 && npm link
```

In plain English:

- `mkdir -p ~/code` creates one tidy `code` folder inside your Mac **Home** folder. All your projects live there.
- `git clone https://github.com/DavidMasino/project-000.git` simply downloads the free, public Project 000 tool. **It works for everyone — no GitHub account needed.**
- `npm link` turns it into a `project000` command you can type from any folder (nothing is installed — Project 000 has zero dependencies). When you `git pull` inside `~/code/project-000` later, every project picks up the new engine automatically.

Your folders sit **side by side — never inside each other**:

```text
~/code/project-000/       ← the Project 000 tool itself (don't build your app in here)
~/code/my-web-app/        ← Path A: a brand-new project
~/code/my-existing-app/   ← Path B: a project you already had
```

**Step 5 · Run the doctor.** It checks your setup in about a second, with zero network calls:

```bash
project000 doctor
```

| Tool | Status | What it's for |
| :--- | :--- | :--- |
| `node` (>= 22), `git` | **Required** — doctor FAILs without them | Runs the tool and tracks your work |
| `gh` (+ logged in) | Recommended — WARN only | Creates private repos and opens PRs |
| `claude` (Claude Code CLI) | Optional — WARN only | The Builder seat (Claude Opus 5.5 · xHigh) for automated runs |
| `codex` (Codex CLI) | Optional — WARN only | The Reviewer seat (GPT-5.6 Luna · High · Single-Pass Review · Max 2 Attempts) for automated runs |
| `srt` (sandbox runtime) | Optional — WARN only | Runs checks and tests inside a safe sandbox |

Every warning prints a one-line fix. You can start planning with only the required tools and add the rest when you're ready for automated runs.

> **Verified production lineup:** Antigravity **Gemini 4 Neon (High)** Architect · Claude Code **Claude Opus 5.5 (xHigh)** Builder · Codex **GPT-5.6 Luna (High)** Reviewer (configurable anytime via `--model-build` / `--model-review`).

---

## 2. Our Tested 3-Seat Crew (and How Model Selection Works)

**Antigravity · Gemini 4 Neon (High) Architect · Claude Code · Claude Opus 5.5 (xHigh) Builder · Codex · GPT-5.6 Luna (High) Reviewer (Single-Pass Review · Max 2 Attempts)** — and you, the human, give the final GO.

| Seat | How to choose the model |
| :--- | :--- |
| Architect (Antigravity) | The model picker inside Antigravity |
| Builder (Claude Code) | `--model-build <model>` or env `PROJECT000_MODEL_BUILD` |
| Reviewer (Codex) | `--model-review <model>` or env `PROJECT000_MODEL_REVIEW` |

**Tip — make your choice stick.** Add one line to `~/.zshrc` so it survives Terminal restarts:

```bash
export PROJECT000_MODEL_REVIEW="your-preferred-codex-model"
```

Then run `source ~/.zshrc` or open a new Terminal window. Every run records the exact models used in `.handoff/runs.jsonl`.

---

## 3. First Clicks in Antigravity — Two Clear Paths

### Path A · Brand-New Project (`my-web-app`)

**Step 1 · Preview, then create the project.** The preview writes nothing:

```bash
project000 init ~/code/my-web-app --name "My Web App" --github --dry-run
```

If it looks right, run it for real:

```bash
project000 init ~/code/my-web-app --name "My Web App" --github
```

This creates `~/code/my-web-app`, adds the 12 Project 000 files, sets up Git, and creates a **private** GitHub repo (never a public one). **Local-only?** Just leave off `--github`.

**Step 2 · Open it in Antigravity.**

1. **File → Open Folder...** → pick `~/code/my-web-app` → **Open**.
2. Select **Gemini 4 Neon (High)** in the model picker.
3. Click **+ New Conversation** and paste this Starter Prompt:

```text
You are my Architect for this project. Read AGENTS.md, PROFILE.md, STATUS.md, and TASKS.md first (read-only).
Then declare your surface, model, and role, and run: pwd && git status --short --branch
Ask me what I want to build, then propose ONE small first task as a complete, zero-placeholder brief.
Do not write, commit, or install anything until I say GO.
```

### Path B · Existing Project (`my-existing-app` — Coming From Claude, Codex, ChatGPT, or One Model)

> **Never create a second, duplicate copy of your live project.** Project 000 adds its small rule and "brain" files **right inside your existing project folder**, next to your code. One project = one folder.

**Step 1 · Find your project folder.** Not sure where it lives?

- Ask your old Claude or Codex chat: *"What is the full folder path of this project?"* — or
- Search for a file you know is in it using **Finder** (`⌘ + F`), then right-click the result → **Show in Enclosing Folder**.

**Step 2 · Bring it into `~/code/` — pick one:**

| Choice | What happens | Best when |
| :--- | :--- | :--- |
| **Drag** it into `~/code/` in Finder | Moves it cleanly — still 1 folder, old spot is empty | You're confident and want it tidy |
| **Copy** it into `~/code/`, then rename the old one `my-existing-app-BACKUP` | Untouched rollback copy until you're happy | You want a safety net first |

If you copied, always open and work in the `~/code/my-existing-app` copy — leave the `-BACKUP` folder alone and delete it only once everything works.

**Step 3 · Audit FIRST — 100% read-only.** Before touching Git, GitHub, or `init`:

1. In Antigravity: **File → Open Folder...** → pick `~/code/my-existing-app` → **Open**.
2. Select **Gemini 4 Neon (High)** → click **+ New Conversation**.
3. Paste this audit prompt (replace `My Existing App` with your project's name), plus any important notes from your old chats:

```text
You are my Architect. This is an EXISTING project I'm moving onto Project 000. Stay 100% READ-ONLY until I say GO.

1. Declare your surface, model, and role, then run: pwd && git status --short --branch
   Tell me in plain English whether this folder already uses Git, and whether it is connected to GitHub.
2. Safety first: check whether a .gitignore exists and whether it ignores .env, .env.*, and .handoff/.
   If not, the very first step of your plan must protect secrets BEFORE any Git or GitHub step.
   Never open, print, or read any .env file.
3. Audit the repo: what is solid, and what is cluttered, outdated, or duplicated (old rule files, stale
   AI-instruction files, dead notes). List concrete file paths.
4. Run these read-only commands and show me the output:
     project000 doctor
     project000 init . --name "My Existing App" --dry-run
   Explain in plain English which Project 000 files would be added and which already exist.
5. Propose ONE clean plan that:
   - protects .env in .gitignore first,
   - sets up Git (and GitHub only if I want it),
   - adds the missing Project 000 files,
   - moves old clutter into archive/ (move, never delete),
   - carries over the important notes and decisions I paste below into STATUS.md, TASKS.md, or DECISIONS.md,
   - ends with: project000 check . --strict → PASS
6. Wait for my GO before writing anything.

My notes from earlier chats:
(paste here, or write "none")
```

**What `init` does to an existing project:**

- Normal `project000 init .` **never overwrites** an existing file. It only adds the Project 000 files you're missing.
- If you already have a `.gitignore`, `init` keeps it and prints a reminder to make sure it ignores `.env`, `.env.*`, and `.handoff/`. `project000 check . --strict` then prints a 1-line `FIX` you can copy-paste if anything is missing.
- `--force` overwrites only the 12 Project 000 files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `PROFILE.md`, `STATUS.md`, `TASKS.md`, `SECURITY.md`, `DECISIONS.md`, `WORKBOOK.md`, `README.md`, `.gitignore`, `.github/pull_request_template.md`). It never touches your app code.
- **Watch out:** that list includes `README.md` and `.gitignore`. If your project already has its own versions, don't use `--force`. Let the Architect merge them by hand.

---

## 4. Keeping Projects Updated Later

Once you have one or more projects, these keep them fresh. All are safe and opt-in.

**Register your projects once** (a shared list on your Mac — your project files are never touched):

```bash
project000 register .
project000 register --scan ~/code
project000 register --list
project000 register --remove ~/code/old-app
```

**Pull GitHub merges back to your Mac** (from inside a project). On a clean `main`, it also prints a friendly, non-blocking `INFO` line whenever an OS upgrade is ready:

```bash
project000 sync
```

**See what's new** (read-only, never changes your files; add `--all` for the full history):

```bash
project000 whats-new .
```

**Upgrade your OS rules** — preview first (nothing is written), then apply:

```bash
project000 upgrade . --dry-run
project000 upgrade .
```

Or upgrade every registered project at once (Project 000 itself is always skipped):

```bash
project000 upgrade --all
```

What `upgrade` touches, in plain English:

- **Zone 1 · OS Rules** (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`, `.github/pull_request_template.md`) — refreshed from the latest template. Your Project Name, Owner Name, and anything inside `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->` blocks are kept.
- **Zone 2 · Project Brain** (`STATUS.md`, `TASKS.md`, `DECISIONS.md`, `WORKBOOK.md`, and friends) — never touched.
- **Zone 3 · App Code** — never touched.

**Keep your custom rules safe:** wrap any project-specific rule you added to a Zone 1 file like this (each marker on its own line):

```markdown
<!-- PROJECT-SPECIFIC -->
- Always run the data-validation script before any merge.
<!-- /PROJECT-SPECIFIC -->
```

`upgrade` never stages, commits, or pushes — you review the changes and commit them yourself.

---

## 5. Your Living `WORKBOOK.md` (Customizable, Not Rigid)

`init` gives you a starter `WORKBOOK.md`. It's a starting point, not a form you have to fill in. Add, rename, cut, or reshape sections with your Architect anytime.

When you want a shareable copy, export Light and Dark Word files (zero dependencies):

```bash
project000 workbook . --both
```

The `.docx` files go to `exports/` (keep `exports/` in your `.gitignore`). Git keeps `WORKBOOK.md` as the source of truth.

---

## 6. Pre-Build Plan Review — Sanity-Check the Plan Before Any Code

For risky or multi-file briefs only (skip it for small, obvious tasks), ask Codex to red-team the plan **before** anything gets built:

```bash
project000 plan-review .
```

It reads `.handoff/builder.md` against your real project — read-only, zero code changes, zero branches, zero PRs — and saves a **15-Second Plan Check Card** to `.handoff/plan-review.md`.

The **3 Anti-Hypnosis Guardrails** keep it from turning into endless debate:

1. **1 pass only** — one review, never a loop.
2. **Max 3 blockers** — only the issues that truly matter.
3. **Architect triage** — your Architect marks every blocker `ACCEPT / REJECT / DEFER` before any code is written.

---

## 7. The 3 Gears (Your Architect Advises Which One Fits)

**Tip — one fixed command.** Put the run settings in a small header (YAML frontmatter) at the top of `.handoff/builder.md`, and a Single Run is the same 4 words every time (`project000 run . --pr`). Supported keys: `branch`, `title`, `test_cmd`, `max_rounds`, `model_build`, `model_review`. Flags you type still win.

```markdown
---
branch: feat/my-task
title: Add the signup form
test_cmd: npm test
max_rounds: 2
---
# The approved brief starts here...
```

| Gear | Use it when | Command |
| :--- | :--- | :--- |
| **Gear 1 · Single Run** | One approved task, start to finish | `project000 run . --pr` |
| **Gear 2 · Independent Queue** | Several unrelated tasks overnight, each with its own PR | `project000 queue . --pr --on-fail stash` |
| **Gear 3 · Linked Mission** | Steps that build on each other (A → B → C) on one branch with one combined PR | `project000 queue . --mission-branch feat/my-mission --pr` |

Queue briefs go in `.handoff/queue/*.md` and run in filename order. With `--on-fail stash`, a failed task is set aside and the queue moves on. A Linked Mission stops at the first failure, because later steps depend on it.

**When something fails,** read the saved reasons straight from disk:

```bash
project000 logs . --failures
```

Every run follows **Single-Pass Review · Max 2 Attempts**: the Reviewer checks each attempt in one pass, and the run stops after at most 2 attempts by default (3 max) and hands the decision back to you. Nothing merges without your GO. Drop `--pr` from any command above for **Zero-GitHub / Local-Only Mode**.

---

## 8. Habits That Keep the Crew Sharp

**Unified 2-Bullet Flight Card.** Before every GO, your Architect opens with one short 2-bullet card: **Mode & Reviews** (which Gear, Plan Review on/off, who reviews the diff, OS status) and **Loop** (`✓` done → `▶` now → next). You always know exactly where things stand.

**Your Architect runs the commands after GO.** Once you say `GO`, the Architect runs local `project000` commands (`plan-review`, `run`, `queue`, `sync`, `upgrade`, `register`, `workbook`) itself inside Antigravity — no copy-pasting into Terminal for you.

**Adaptive Builder.** For small, obvious, low-risk steps, you may explicitly tell your Architect to make the change directly instead of handing it to the Builder. The result must be labeled `Self-verified (no independent review)` — or sent to Codex for an independent check. Your explicit GO is still required.

**Zero-Amnesia Capture Law.** Whenever you and your Architect lock an idea, fix, rule, or roadmap item in chat, the Architect immediately offers a 1-click GO to log it into `TASKS.md` or `DECISIONS.md`. Nothing you agreed on lives only in a chat window.

---

## 9. Mission Studio — Your Visual Cockpit (v2.3)

Prefer buttons over Terminal? Open Mission Studio. It runs only on your own computer (`127.0.0.1`):

```bash
project000 studio
```

Pick Gear 1 / 2 / 3 to launch a run or queue and watch the live 5-step progress rail, plan work in Cycles & Weeks, and see OS update alerts for every connected project.
