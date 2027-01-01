# Project 000 — Day-1 Onboarding Guide

**Version:** Project 000 `v2.5.0`

**Tested on macOS (Apple Silicon).** The `project000` tool is plain Node.js, so it also works on Linux and Windows — the commands below are the macOS versions.

This guide takes you from zero to your first approved, reviewed task in **two simple parts**:

```text
PART 1 · Section 1 — Quick Mac Setup (everyone does this ONCE · ~5 min)
         Install basics + download Project 000 + run `project000 doctor`
                  │
                  ├──▶ Brand-new project?  → PART 2 · Section 2 (Path A)
                  └──▶ Existing project    → PART 2 · Section 3 (Path B)
                       (Claude, Codex, ChatGPT, or Grok Build)
```

> *Adding a 2nd or 3rd project later? Skip Part 1 completely — jump straight to **Path A** or **Path B**.*

> **Before You Start (20 Seconds) — Git vs. GitHub**
>
> - **Git** is like **Time Machine** on your Mac. **It is required** — Project 000 cannot run without it, because it gives you safe branches, clear "what changed" diffs, and 1-click undo.
> - **GitHub** is like **iCloud** for your code. **It is optional** — add it if you want cloud backup and merging pull requests from your phone. Skip it to run 100% locally on your Mac (**Local-Only Mode**).

> **Fastest Way: Let Antigravity Walk You Through Part 1**
>
> 1. Install **Antigravity** and pick **Gemini 4 Neon (High)** in its model picker.
> 2. On GitHub's `ONBOARDING.md` page, click **Copy raw file** or **Download raw file**.
> 3. In Antigravity, open a **+ New Conversation** (a no-project/Playground chat or your `~/code` folder), attach or paste `ONBOARDING.md`, and send this short Setup Copilot prompt:
>
> ```text
> Walk me through Part 1 (Quick Mac Setup) of this guide one step at a time. Check what's already installed on my Mac first and skip anything that's ready.
> Pause for my GO before any install or change.
> For interactive password/browser logins (Homebrew install and `gh auth login`), give me exact Mac Terminal copy-paste commands to run myself.
> ```
>
> *Prefer running it yourself? The full manual step-by-step guide stays right below.*

---

## 1. Quick Mac Setup (4 Short Steps · Skip Anything You Already Have)

Every command below goes in your Mac **Terminal** app (press `⌘ + Space`, type `Terminal`, press Enter). Go one step at a time.

### Step 1 · Install the Mac Basics (Check First — Skip Anything You Already Have)

**1. Antigravity (install first — normal Mac app, zero Terminal)**
- Download **Antigravity**, sign in, and pick **Gemini 4 Neon (High)** in its model picker.
- *Tip:* Because Antigravity is open first, if any Terminal command below ever prints something confusing, paste it into Antigravity and ask it to walk you through it.

**2. Check what's already on your Mac**

Open **Terminal** and run these three safe check commands:

```bash
brew --version
node -v
git --version
```

- **Homebrew (`brew --version`) — your Mac's 1-command installer (recommended):**
  - If it prints `Homebrew 4...` (or higher), **skip this — you already have it.**
  - If it prints `command not found`, install Homebrew once with the official command from [brew.sh](https://brew.sh) *(this also installs **Git** automatically if it's missing)*:
    ```bash
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    ```
  - Enter your Mac login password when asked (characters stay hidden as you type — that's normal).
  - **Apple Silicon Mac (M1–M4) tip:** At the very end, Homebrew prints 2 short **"Next steps"** lines (`echo ...` and `eval ...`). Copy-paste and run those 2 lines so `brew` works immediately, then confirm with `brew --version`.

- **Node.js 22+ (`node -v`):**
  - If it prints `v22...` or higher, **skip this — you already have it.**
  - Otherwise, install it in 1 command:
    ```bash
    brew install node
    ```
  - **Close and reopen Terminal**, then confirm `v22` or higher with `node -v`.

- **Git (`git --version`):**
  - If it prints `git version 2...`, **skip this — you already have it.** *(Do not run `xcode-select --install` if Git already works, or macOS will print a harmless "already installed" error.)*
  - If Homebrew didn't already install it, run `xcode-select --install`, click **Install** in the macOS popup (2–5 min), click **Done**, and confirm with `git --version`.

> *Prefer not to install Homebrew? You can still run Local-Only Mode by downloading the macOS `.pkg` installer from [nodejs.org](https://nodejs.org) and installing Git with `xcode-select --install`.*

**Optional AI Seats (for automated building & reviewing):**
- **Claude Code CLI** (`Claude Opus 5.6 · xHigh`) — the **Builder** seat that writes code and runs tests during automated runs.
- **Codex CLI** (`GPT-6.3 Astra · High`) — the **Reviewer** seat that double-checks the Builder's diff in one read-only pass (**Single-Pass Build Review · Max 2 Attempts**).

> *You can start onboarding and planning with Antigravity + Node + Git alone, and add Claude Code / Codex later — or use them right away if you already have them.*

---

### Step 2 · Quick Choice — Do You Also Want GitHub?

- **If NO (100% Local-Only Mode on your Mac):** Skip this step completely and go straight to **Step 3**. Everything (`init`, `plan-review`, Gear 1/2/3, Mission Studio, Workbooks) still works locally — just leave `--github` and `--pr` off commands.
- **If YES (Cloud backup + merging PRs from your phone):** Install the GitHub CLI with [Homebrew](https://brew.sh) and sign in once.

Having a GitHub account in your browser (`github.com`) is separate from having the `gh` Terminal tool installed and signed in. **Check first:**

```bash
gh auth status
```

- Prints `Logged in to github.com ...` → **skip Step 2 — you're already set!**
- Prints `not logged in` → skip `brew install gh` and run `gh auth login && gh auth setup-git`.
- Prints `command not found` → run both lines below:

```bash
brew install gh
gh auth login && gh auth setup-git
```

`gh auth setup-git` lets automated runs push branches without stopping to ask for a password.

---

### Step 3 · Create Your Tidy `~/code/` Home & Download Project 000

**Already installed?** Run `project000 --version` — if it prints `v2.5.0` (or higher), **skip Step 3** (running `git clone` again just stops harmlessly with `already exists`).

Otherwise, run these 3 lines in Terminal:

```bash
mkdir -p ~/code && cd ~/code
git clone https://github.com/DavidMasino/project-000.git
cd project-000 && npm link
```

What each line does in plain English:
- `mkdir -p ~/code` creates one tidy `code` folder inside your Mac Home folder where all your projects live.
- `git clone https://github.com/DavidMasino/project-000.git` downloads the free, open-source Project 000 engine (**no GitHub account required**).
- `npm link` makes the `project000` command work from any folder on your Mac (zero packages are installed — Project 000 has zero dependencies). Whenever you run `git pull` inside `~/code/project-000` later, every project automatically gets the latest CLI.

**What exists on your Mac right now (just the engine folder — your own project comes next in Path A or Path B):**

```text
~/code/project-000/                         ← Created right now by `git clone` (the OS tool — leave it alone except `git pull`)
├── bin/ & lib/                             ← The 18-command `project000` CLI, Switchboard, Studio & Real-Eyes `ui-check`
├── project-template/                       ← The canonical 12-file starter kit stamped by `init` & `upgrade`
├── srt/                                    ← Safe OS sandbox runtime config
├── presets/ & tests/                       ← Word v3.1 workbook presets & automated test suite
└── README.md · ONBOARDING.md · WORKBOOK.md ← Docs & Project Whitepaper
```

---

### Step 4 · Run the Health Check Once in Terminal

Still in Terminal, run:

```bash
project000 doctor
```

It checks each tool and prints one of 3 clear labels:
- **`PASS`** — Installed and ready.
- **`WARN`** — An optional tool isn't installed yet (**nothing is broken!**). Right underneath each `WARN`, `doctor` prints the exact 1-line command to install it whenever you're ready.
- **`FAIL`** — A required tool (`node` or `git`) is missing and must be installed before continuing.

| Tool | Required? | What it does |
| :--- | :--- | :--- |
| `node` (>= 22), `git` | **Required** (`FAIL` if missing) | Runs Project 000 and tracks your work safely |
| `gh` (+ logged in) | Optional (`WARN` if missing) | Creates private GitHub repos and opens PRs |
| `claude` (Claude Code CLI) | Optional (`WARN` if missing) | Builder seat (`Claude Opus 5.6 · xHigh`) for automated runs |
| `codex` (Codex CLI) | Optional (`WARN` if missing) | Reviewer seat (`GPT-6.3 Astra · High · Single-Pass Build Review · Max 2 Attempts`) |
| `srt` (sandbox runtime) | Optional (`WARN` if missing) | SawStop OS sandbox for Builder & tests (`run` fails closed without it unless you pass `--sandbox none`) |

**What good output looks like:**

- **Minimum to start** *(enough to onboard, plan, and run Local-Only Mode)*:
  ```text
  PASS  node          v22.x.x
  PASS  git           git version 2.x.x
  WARN  gh            not found: gh
  WARN  claude        not found: claude
  WARN  codex         not found: codex
  WARN  srt           sandbox falls back to none (...)

  RESULT: READY (all required checks passed, 4 optional warnings)
  ```
- **Best setup** *(full 3-seat automation: Claude builds → `srt` sandbox tests → Codex reviews → GitHub PRs)*:
  ```text
  PASS  node          v22.x.x
  PASS  git           git version 2.x.x
  PASS  gh            gh authenticated (gh version 2.x.x)
  PASS  claude        claude present
  PASS  codex         codex present
  PASS  srt           srt OS sandbox ready
  INFO  model_build   PROJECT000_MODEL_BUILD=(CLI default)
  INFO  model_review  PROJECT000_MODEL_REVIEW=(CLI default)

  RESULT: READY (all required checks passed)
  ```

As long as the bottom line says **`RESULT: READY`**, **Project 000 is installed on your Mac!** Now pick **your path** right below:
- Starting a brand-new project? Go to **Section 2 · Path A**.
- Bringing an existing project? Skip straight to **Section 3 · Path B**.

---

## 2. Path A · Brand-New Project (Example: `my-web-app`)

> **Replace the 2 example names with yours!** Swap both in every command below (for example: `~/code/fitness-tracker --name "Fitness Tracker"`):
>
> - **`~/code/my-web-app`** = your **Mac folder name** (lowercase, hyphens, no spaces — e.g. `~/code/fitness-tracker`).
> - **`"My Web App"`** = your **pretty display title** stamped in docs & the Word Whitepaper (keep the `"quotes"`; `--name` is required — to reuse your folder name as the title, just pass it, e.g. `--name "fitness-tracker"`).

### Step 1 · Create Your New Project Folder (Pick GitHub or Local-Only)

> **What is `--dry-run`?** Adding `--dry-run` runs a **safe preview** — it prints the exact folder path and 12 files it *plans* to create **without writing a single file or touching GitHub yet**. Once the folder name and title look right, run the second command (without `--dry-run`) to actually create the project.

**Option 1 · With GitHub** *(creates your Mac folder + Git + a **private** GitHub repo)*:

```bash
# 1. Safe preview (writes nothing yet — check your folder name & title)
project000 init ~/code/my-web-app --name "My Web App" --github --dry-run

# 2. Actually create the project + private GitHub repo
project000 init ~/code/my-web-app --name "My Web App" --github
```

**Option 2 · Local-Only Mode** *(100% on your Mac — zero GitHub account or network needed)*:

```bash
# 1. Safe preview (writes nothing yet — check your folder name & title)
project000 init ~/code/my-web-app --name "My Web App" --dry-run

# 2. Actually create the project on your Mac
project000 init ~/code/my-web-app --name "My Web App"

# 3. Initialize local Git on `main` (plain `init` without `--github` doesn't run `git init`)
cd ~/code/my-web-app && git init -b main && git add -A && git commit -m "chore: initialize Project 000"
```

Option 1 creates `~/code/my-web-app`, stamps the 12 Project 000 files, initializes Git, and creates a private GitHub repo automatically; Option 2 stamps the 12 files and sets up local Git on your Mac. Either way, `~/code/my-web-app` sits **right next to** `~/code/project-000/` (never inside it!):

```text
~/code/
├── project-000/                     ← The OS engine (from Section 1 — leave alone)
└── my-web-app/                      ← Created just now (your project folder!)
    ├── AGENTS.md                    ← [Layer 1 · Zone 1] Shared crew roles, approval gates & OS laws
    ├── GEMINI.md                    ← [Layer 1 · Zone 1] Architect seat adapter (Antigravity)
    ├── CLAUDE.md                    ← [Layer 1 · Zone 1] Builder seat adapter (Claude Code)
    ├── PROFILE.md                   ← [Layer 1 · Zone 1] Your communication tone & founder priorities
    ├── STATUS.md                    ← [Layer 1 · Zone 2] 2-sentence status & scope fence
    ├── TASKS.md                     ← [Layer 1 · Zone 2] Active task card & next queue
    ├── WORKBOOK.md                  ← [Layer 2 · Zone 2] Deep investor-grade blueprint (source for .docx)
    ├── SECURITY.md                  ← [Layer 2 · Zone 2] Secrets, spend & sandbox guardrails
    ├── DECISIONS.md                 ← [Layer 2 · Zone 2] Append-only log of key project decisions
    ├── README.md                    ← Project overview
    ├── .gitignore                   ← Protects .env, .handoff/, exports/ from Git
    ├── .github/
    │   └── pull_request_template.md ← [Zone 1] PR checklist + 30-Second Learning Card
    ├── .handoff/                    ← (gitignored · auto-created) Briefs, plan-review cards & runs.jsonl
    └── exports/                     ← (gitignored · auto-created) Exported Light & Dark .docx Workbooks
```

> **2 Layers & 3 Zones in 20 seconds:** Only the 6 tiny **Layer 1** files load on every session (≤ 200 lines total so AI stays sharp); **Layer 2** loads only on demand. Future `project000 upgrade` commands refresh **Zone 1** (OS rules) while keeping your custom `<!-- PROJECT-SPECIFIC -->` rules safe — and **never touch** Zone 2 (your project brain) or your app code (Zone 3).

### Step 2 · Open It in Antigravity & Start Your Guided Copilot

1. Open **Antigravity** → click **+ New Conversation** and select/add `~/code/my-web-app` as your project folder *(or use **File → Open Folder...** if you are in the IDE view)*.
2. Confirm **Gemini 4 Neon (High)** is selected in the model picker.
3. Paste this Starter Prompt into that conversation:

```text
You are my Architect and Guided Onboarding Copilot for this NEW Project 000 repo.

OPERATING RULES:
- Guide me ONE checkpoint at a time and pause for my GO before each write or command:
  (1) Read-only check: declare your surface, model, and role, run `pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch`, run `project000 register .` (after my GO) and `project000 check . --strict`.
  (2) Interview me briefly (3-4 plain-English questions) about what I want to build, then update STATUS.md, TASKS.md, and co-author a deep, investor-grade WORKBOOK.md + export Light/Dark Word files (`project000 workbook . --both`), also customize `README.md` (replace the `<Project Name>` / Quick Start placeholders with the Project 000 product-first GitHub standard), then commit these setup files after my GO so `git status` is clean. If we are connected to GitHub (an `origin` remote exists), have me verify the actual `origin` push destination(s) directly in Terminal (confirm `git remote -v` shows a single matching fetch & push repo — never print raw remote URLs in chat that could embed tokens), refresh the remote branch first (`git fetch origin <branch>` when it exists on `origin`) and inspect outgoing commits (`git log --oneline FETCH_HEAD..HEAD`, or `git log --oneline` on first push) to confirm no unrelated unreviewed commits will be published, and on my explicit GO push only the verified commit explicitly (`git push -u origin <verified-sha>:refs/heads/<branch>`, never bare `git push`) so GitHub is immediately live and clean.
  (3) Propose ONE small first task as a complete, zero-placeholder brief in `.handoff/builder.md` and walk me through my first real run.
- Stay 100% READ-ONLY until I say GO.

Start Checkpoint 1 (read-only check) now.
```

---

## 3. Path B · Existing Project (Example: `my-existing-app` — Coming From Claude, Codex, ChatGPT, or One Model)

> **Example name:** `my-existing-app` below is just an example — use **your own project's real folder name** (the Step 4 prompt auto-detects your display name unless you type one).
>
> **One project = one folder.** Project 000 adds its small rule and "brain" files right inside your existing project folder, next to your code.
>
> **Coming from Claude + Codex?** Both Claude and Codex point at the **same single project folder** on your Mac — you do **not** bring two folders, and it works identically whether Claude was your planner/builder + Codex your reviewer, or flipped. *(If you ever made a duplicate copy by hand, pick the newest one as your main folder and rename the older one `my-existing-app-BACKUP`.)*

### Step 1 · Find Your Project Folder (If You Aren't Sure Where It Lives)

Pick whichever is fastest:
- Open your old Claude or Codex chat and ask: *"What is the exact full folder path of this project on my Mac?"* — OR
- Press `⌘ + F` in **Finder**, search for a file you know is inside your project, then right-click the result → **Show in Enclosing Folder**.

### Step 2 · Grab a 10-Second Handoff Summary From Your Old AI Chat (Do This BEFORE Moving Your Folder!)

**Why first?** macOS tracks connected folders, so moving or renaming your folder first makes Claude Desktop pop up a *"connected folder was renamed or moved"* warning.

All your code and docs move automatically with your folder, **but** key decisions ("why we avoided X", known gotchas, next priorities) often live only inside old chat history. Paste this 1 line into your old Claude, Codex, ChatGPT, or Grok Build chat, and copy the answer to paste into line 2 of the **Step 4** Starter Prompt:

```text
Answer from our chat history only (no need to run commands or check files on disk): summarize our project's current architecture, key decisions (including what we ruled out and why), known gotchas, and top next priorities in 10 short bullets so I can hand them to my new Architect.
```

> *Don't have an old chat anymore? No problem — skip to **Step 3** and leave the Step 4 summary line as `none`; your Architect reads all your repo files automatically.*

### Step 3 · Bring the WHOLE Folder Into `~/code/`

> **Important:** Move or copy the **entire folder itself** — never open the folder and drag individual files, because macOS hides `.git` and `.env` by default and dragging individual files leaves them behind.

**Already inside `~/code/`** (e.g. from Antigravity, Claude Code, or Codex)? Duplicate it as `my-existing-app-BACKUP` if you want a rollback copy, then move straight to **Step 4**.

Otherwise, pick one:

| Choice | What to do in Finder | Best when |
| :--- | :--- | :--- |
| **Safe Copy (Recommended for Day 1)** | Copy your project folder into `~/code/`, then rename the old folder in its original spot to `my-existing-app-BACKUP` | You want an untouched rollback copy until onboarding is 100% green |
| **Clean Move** | Drag your project folder directly into `~/code/` | You are comfortable and want zero duplicates right away |

> **Finder naming:** Use lowercase letters and hyphens with **no spaces** — especially watch for an accidental **trailing space** at the end when renaming a duplicated folder in Finder!

If you chose Safe Copy, always work inside `~/code/my-existing-app` from now on. Leave `-BACKUP` untouched until everything works, then delete it when you're ready.

Your `~/code/` folder now has **two separate sibling folders** (never inside each other):

```text
~/code/project-000/        ← The OS engine (from Section 1 — leave alone)
~/code/my-existing-app/    ← Your existing project folder (just moved/copied here)
```

---

### Step 4 · Open in Antigravity & Run Your Read-Only Project Audit First (5-Checkpoint Copilot)

Before touching a single file, Git branch, or `project000 init`, Antigravity runs a **100% read-only audit** of your existing project (Checkpoint 1), then walks you one checkpoint at a time through all 5 steps:

| Stage | Checkpoint | What happens | Can you pause & ask questions? | Can it edit app code? |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 1 · Lock the OS (~5 min)** | **1 · Read-Only Project Audit** | 100% read-only inspection of your code, Git/GitHub state, `.gitignore`/`.env` safety, old `CLAUDE.md`/`AGENTS.md` collisions, `doctor`, and `init --dry-run` | Yes — anytime | **No** |
| **Stage 1 · Lock the OS** | **2 · Safe Foundation** | Protects `.env` in `.gitignore` FIRST → checks filenames on disk (and if `.git` already exists, checks tracked/staged filenames via `git ls-files` / `git diff --cached`) for `.env`/`.handoff/` before initializing Git or snapshotting uncommitted work → if connecting GitHub, also scans Git history filenames (stops if found!) before pushing to a private repo | Yes — anytime | **No** |
| **Stage 1 · Lock the OS** | **3 · Install & Register** | Saves custom rules from old `CLAUDE.md`/`AGENTS.md` → moves colliding files to `archive/` (never deletes) → runs `project000 init .` → places custom rules in `<!-- PROJECT-SPECIFIC -->` → fills `STATUS`/`TASKS`/`DECISIONS` → runs `project000 register .` → **`project000 check . --strict` PASS** | Yes — anytime | **No** *(any bug/feature idea is parked for Checkpoint 5!)* |
| **Stage 2 · Deepen & Ship** | **4 · Deep Workbook & README** | Co-authors an investor-grade `WORKBOOK.md` tailored to your project → reviews with you → exports Light & Dark `.docx` (`project000 workbook . --both`) → if your existing `README.md` is bare or missing links, offers to upgrade it to the Project 000 product-first GitHub standard (`project-template/README.md` layout) with your GO → commits finished setup files and upgraded `README.md` after your GO so `git status` is clean → whenever connected to GitHub (`origin` remote exists), have you verify the actual `origin` push destination(s) directly in Terminal (confirm `git remote -v` shows a single matching fetch & push repo — never print raw remote URLs in chat), refresh the remote branch (`git fetch origin <branch>` when it exists on `origin`) and inspect outgoing commits (`git log --oneline FETCH_HEAD..HEAD`, or unpublished local commits on first push) to confirm no unrelated unreviewed commits will be published, and on explicit owner GO push only the verified commit explicitly (`git push -u origin <verified-sha>:refs/heads/<branch>`, never bare `git push`) | **Yes — open discussion & reshaping** | Docs/Workbook only |
| **Stage 2 · Deepen & Ship** | **5 · First Real Run** | Picks 1 small task (or your parked idea) → writes `.handoff/builder.md` → optional `plan-review` → `project000 run .` → 30-Second Learning Card → merge & `sync` | **Yes — full control** | **Yes** *(Builder builds, Codex reviews, you give Final GO!)* |

> **What if you close Antigravity halfway through?** No problem. Because `project000 check . --strict` is an automatic mechanical check, the next time you open the folder, your Architect immediately sees onboarding isn't finished yet and picks up right at the incomplete checkpoint.

**Now start Checkpoint 1 (Read-Only Audit):**
1. Open **Antigravity** → click **+ New Conversation** and select/add `~/code/my-existing-app` as your project folder *(or use **File → Open Folder...** if you are in the IDE view)*.
2. Confirm **Gemini 4 Neon (High)** is selected in the model picker.
3. Paste this exact prompt into that conversation — you only ever edit the **top 2 fields** (leave them as `auto` / `none` if you like):

```text
PROJECT NAME (or leave as "auto" to detect from my folder name): auto
OLD CHAT SUMMARY (paste your Step 2 bullets below, or leave as "none"):
none

You are my Architect and Guided Onboarding Copilot. This is an EXISTING project I am moving onto Project 000.

HOW WE WILL WORK TOGETHER (FOLLOW STRICTLY):
1. Guide me ONE checkpoint at a time through these exact 5 checkpoints — never skip ahead, never combine checkpoints, and NEVER write, move, commit, or run state-changing commands until I explicitly reply GO for that checkpoint:
   - Checkpoint 1 · Read-Only Audit & Safety Check (100% read-only)
   - Checkpoint 2 · Safe Foundation (.gitignore secrets first → verify no unignored `.env`/`.env.*`/`.handoff/` files on disk before any `git init`, and if `.git` already exists also check `git ls-files` and `git diff --cached --name-only` before any baseline snapshot commit → if I chose GitHub, also scan full Git history filenames via `git log --all --pretty=format: --name-only` and STOP if any match before creating/pushing a private GitHub repo)
   - Checkpoint 3 · Clean OS Install (extract custom rules from old CLAUDE.md/AGENTS.md → move colliding old AI files & dead clutter to archive/ without deleting anything → run `project000 init . --name "<my project name from line 1 (or detected from the folder name)>"` → preserve custom rules inside <!-- PROJECT-SPECIFIC --> blocks → fill STATUS.md, TASKS.md, DECISIONS.md → run `project000 register .` → verify `project000 check . --strict` passes)
   - Checkpoint 4 · Deep Investor-Grade WORKBOOK.md & GitHub README (co-author a deep, project-specific living blueprint covering architecture, engine flow, decisions, risks, and roadmap — review every section with me first, export Light & Dark Word files via `project000 workbook . --both`, and if my existing `README.md` is bare or missing clickable links, offer to upgrade it to the Project 000 product-first GitHub standard with my GO — then commit the finished onboarding files and upgraded `README.md` after my GO and confirm `git status --porcelain` is empty; whenever connected to GitHub (`origin` remote exists), have me verify the actual `origin` push destination(s) directly in Terminal (confirm `git remote -v` shows a single matching fetch & push repo — never print raw remote URLs in chat), refresh the remote branch (`git fetch origin <branch>` when it exists on `origin`) and inspect outgoing commits (`git log --oneline FETCH_HEAD..HEAD`, or unpublished local commits on first push) to confirm no unrelated unreviewed commits will be published, and on explicit owner GO push only the verified commit explicitly (`git push -u origin <verified-sha>:refs/heads/<branch>`, never bare `git push`), before Checkpoint 5)
   - Checkpoint 5 · First Real Task Loop (pick 1 small real task, write `.handoff/builder.md`, run optional `plan-review`, run `project000 run .` after my GO, walk me through the 30-Second Learning Card, and merge/sync)
2. Secrets safety: NEVER open, print, or read any `.env` or `.env.*` file.
3. Never overwrite my existing `README.md` or app code during Checkpoint 3 `init` (any `README.md` polish waits for Checkpoint 4 with my explicit GO).
4. No-Derail Guardrail (CRITICAL — protects me from half-finished setup):
   - BEFORE Checkpoint 3 passes `project000 check . --strict`, NEVER edit my app code or start building features:
     * If I ask a question (e.g., "Why is this file clutter?") or request an onboarding tweak (e.g., "Keep my old README", "Skip GitHub"), answer clearly or apply that onboarding tweak right away, then end your reply with a 1-line anchor: `▶ Back to Checkpoint X of 5` + the exact next action so I never lose my place.
     * If I bring up a bug fix or new feature for my app mid-setup, DO NOT touch app code yet. Instead, record it as a candidate Task #1 (so we don't lose it), remind me we are ~2 minutes away from locking the OS safety net, and snap back to `▶ Back to Checkpoint X of 5` so we build that exact idea safely in Checkpoint 5.
   - ONCE Checkpoint 3 passes `project000 check . --strict`, Checkpoints 4 and 5 are completely open for free questions, debate, and reshaping before we export or run anything.
5. At the end of every checkpoint, tell me in plain English: (a) what we just finished, (b) what the next checkpoint will do, and (c) give me a 1-click copy-paste `GO` reply — or invite me to ask/tweak anything first.

START CHECKPOINT 1 (100% READ-ONLY) NOW:
1. Declare your surface, model, and role, then run:
   pwd && GIT_OPTIONAL_LOCKS=0 git status --short --branch
   Explain in plain English whether this folder already uses Git, has uncommitted work, or is connected to GitHub. Also flag if the folder name contains any spaces or a hidden trailing space.
2. Check whether `.gitignore` exists and whether it ignores `.env`, `.env.*`, `.handoff/`, and `exports/`.
3. Audit the folder: list concrete file paths for (a) solid app code/docs, (b) colliding AI rule files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, old prompt files), and (c) dead clutter that should move to `archive/`.
4. Run these two read-only commands and explain the output in plain English:
   project000 doctor
   project000 init . --name "<my project name from line 1 (or detected from the folder name)>" --dry-run
5. Ask me one simple question: whether I want GitHub connected or Local-Only Mode, and whether I have any questions or want to proceed to Checkpoint 2.
```

---

### What `project000 init` Adds in Checkpoint 3 (and Never Touches)

When Checkpoint 3 runs `project000 init .`, it adds **only the missing Project 000 files** right next to your existing code (and never touches your app code or overwrites your existing `README.md` or `.gitignore`):

```text
~/code/my-existing-app/
├── AGENTS.md                    ← [Layer 1 · Zone 1] Shared crew roles, approval gates & OS laws
├── GEMINI.md                    ← [Layer 1 · Zone 1] Architect seat adapter (Antigravity)
├── CLAUDE.md                    ← [Layer 1 · Zone 1] Builder seat adapter (Claude Code)
├── PROFILE.md                   ← [Layer 1 · Zone 1] Your communication tone & founder priorities
├── STATUS.md                    ← [Layer 1 · Zone 2] 2-sentence status & scope fence
├── TASKS.md                     ← [Layer 1 · Zone 2] Active task card & next queue
├── WORKBOOK.md                  ← [Layer 2 · Zone 2] Deep investor-grade blueprint (source for .docx)
├── SECURITY.md                  ← [Layer 2 · Zone 2] Secrets, spend & sandbox guardrails
├── DECISIONS.md                 ← [Layer 2 · Zone 2] Append-only log of key project decisions
├── README.md                    ← Your existing README.md (kept untouched!)
├── .gitignore                   ← Your existing .gitignore (updated safely in Checkpoint 2!)
├── .github/
│   └── pull_request_template.md ← [Zone 1] PR checklist + 30-Second Learning Card
├── archive/                     ← Old colliding rule files (e.g. old CLAUDE.md) moved here safely
├── .handoff/                    ← (gitignored · auto-created) Briefs, plan-review cards & runs.jsonl
├── exports/                     ← (gitignored · auto-created) Exported Light & Dark .docx Workbooks
└── src/ ...                     ← [Zone 3] Your existing app code — completely untouched!
```

> **2 Layers & 3 Zones in 20 seconds:** Only the 6 tiny **Layer 1** files load on every session (≤ 200 lines total so AI stays sharp); **Layer 2** loads only on demand. Future `project000 upgrade` commands refresh **Zone 1** (OS rules) while keeping your custom `<!-- PROJECT-SPECIFIC -->` rules safe — and **never touch** Zone 2 (your project brain) or Zone 3 (your app code).

- Normal `project000 init .` **never overwrites** an existing file — it only adds missing Project 000 files.
- That is why **Checkpoint 3 moves old colliding rule files (like an old `CLAUDE.md` or `AGENTS.md`) to `archive/` BEFORE running `init`**, after copying any useful project rules into `<!-- PROJECT-SPECIFIC -->` blocks.
- If you already have a `.gitignore`, `init` keeps it and prints a reminder; `project000 check . --strict` prints a 1-line `FIX` if `.env`, `.env.*`, or `.handoff/` is missing.
- `--force` overwrites only the 12 Project 000 template files (which includes `README.md` and `.gitignore`). **Do not use `--force` on an existing project** — let Checkpoint 3 handle it cleanly without touching your `README.md`.

---

> **You're Done With Day-1 Setup!**
> Sections 4–8 below are your **Day-2+ Reference Guide**. You do **not** need to memorize these today — come back whenever you need them, and remember that after you say `GO`, your Architect runs these local commands for you inside Antigravity.

---

## 4. Keeping Your Projects Updated Later

Three simple everyday moments once you're up and running:

### A. After You Merge a PR on GitHub → Auto-Sync Your Mac (`project000 sync`)

After every PR opens, your Architect always hands you a **1-click copy-paste `merged` reply box**. Once you click **Merge pull request** on GitHub *(use a standard merge commit rather than Squash-merge so `git branch --merged` can auto-prune your local branch cleanly)*, just paste `merged` in Antigravity — your Architect automatically runs `project000 sync` to pull the merged code back to your Mac, clean up the finished feature branch, and leave `main` spotless for your next task. *(Prefer running it yourself in Terminal?)*

```bash
project000 sync
```

*Bonus:* On a clean `main`, `sync` also checks whether a newer Project 000 release is waiting on your Mac and prints a friendly reminder line (never interrupts or blocks your work).

### B. When a New Project 000 Release Comes Out → `whats-new` & `upgrade`

1. First, pull the latest Project 000 engine once on your Mac:
   ```bash
   cd ~/code/project-000 && git checkout main && git pull
   ```
2. Then, inside your project folder, check what changed and upgrade safely:
   ```bash
   project000 whats-new .           # Read-only summary of what's new (add --all for full history)
   project000 upgrade . --dry-run   # Safe preview — shows what would change without writing anything
   project000 upgrade .             # Apply the OS rule update to this project
   project000 upgrade --all         # Or update every project in your address book at once
   ```

What `upgrade` touches (and never touches):
- **Zone 1 · OS Rules** (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `PROFILE.md`, `.github/pull_request_template.md`) — refreshed from the latest template while keeping your Project Name, Owner Name, and anything inside `<!-- PROJECT-SPECIFIC --> ... <!-- /PROJECT-SPECIFIC -->` blocks.
- **Zone 2 · Project Brain** (`STATUS.md`, `TASKS.md`, `DECISIONS.md`, `WORKBOOK.md`) — **never touched**.
- **Zone 3 · App Code** — **never touched**.
- `upgrade` never stages, commits, or pushes — you review the changes first.

**How your custom project rules stay protected (automatic!):**
Whenever you tell your Architect to add a special rule just for this project (for example, *"always run our payment tests before merging"*), **your Architect automatically places it inside a `<!-- PROJECT-SPECIFIC -->` safe box** so future `project000 upgrade` commands always keep it intact. *(If you ever edit a Zone 1 file by hand, just keep your custom line between those two markers — each on its own line:)*

```markdown
<!-- PROJECT-SPECIFIC -->
- Example custom rule: Always run `npm run test:payments` before any merge.
<!-- /PROJECT-SPECIFIC -->
```

### C. Your Project Address Book → `project000 register`

Project 000 keeps a small **address book** of your project folders on your Mac so **Mission Studio** and **`project000 upgrade --all`** know where your projects live. *(It only updates that list — it never touches your project files, and Checkpoint 3 already registers your project for you.)*

```bash
project000 register .                  # Add the current project to your address book
project000 register --scan ~/code      # Auto-find and add all Project 000 folders inside ~/code
project000 register --list             # Show every registered project and whether its OS is up to date
project000 register --remove ~/code/old-app  # Remove an old project from the list
```

---

## 5. Your Living `WORKBOOK.md` (Deep Investor-Grade Blueprint)

`WORKBOOK.md` is not a throwaway form — it is the living master map of your entire project (vision, architecture, how the engine works, data/security guardrails, key decisions, risks, and roadmap). Keep `WORKBOOK.md` in Git as the single source of truth, reshape sections anytime with your Architect, and export clean Light & Dark Word files whenever you want to read or share it:

```bash
project000 workbook . --both
```

The `.docx` files save into `exports/` (which stays in `.gitignore`).

---

## 6. Pre-Build Plan Review & The 3 Gears

### Pre-Build Plan Review (3 Risk Lanes: Green / Yellow / Red)

Before writing code on a non-trivial brief, let Codex run a defensive boundary & invariant check of `.handoff/builder.md` against your real repo (100% read-only, saves a **15-Second Plan Check Card** to `.handoff/plan-review.md`):

```bash
project000 plan-review .
```

**3 Risk Lanes (only pay strictness where it pays you back):**
- **Green Lane (Skip `plan-review` · 0 min):** Docs, copy, small UI polish, 1–2 simple files, zero math/money/security/data-loss risk → go straight to Gear 1 (or Adaptive Builder).
- **Yellow Lane (Fast 1-Pass `plan-review` · ~1 min):** Multi-file feature or new seam → 1 narrow brick passes cleanly in one pass.
- **Red Lane (Strict `plan-review` · `APPROVE` required):** Quant/ML math, temporal cutoffs, live money, security/sandbox, or data migrations → welcome strictness up front before Claude burns build tokens.

**Severity-Gated Anti-Hypnosis Guardrails & Big Map, Small Bricks:**
1. **1 pass only** — never an endless debate loop.
2. **Uncapped genuine `[S0]`/`[S1]` blockers (0 `S2`/`S3` nitpicks)** — every real security, data-loss, leakage, or broken-seam bug is caught up front, while polish/style noise is banned.
3. **Big Map, Small Bricks (10% Compass · 90% Narrow):** Zoom out briefly once for the high-altitude Compass (North Star, Domino order, handoff seams); keep every Plan, Research question, Audit, and PR narrow (**1 engine / 1 clock / 1 verifiable seam per brick**). `plan-review` prints a non-blocking **dirty-tree `NOTE`** if uncommitted edits exist (since `run --pr` refuses dirty trees) and a **Monolith Split `HINT`** if `REVISE` returns ≥ 6 blockers or repeats on the same branch — split into smaller bricks (and use Gear 2/3 `queue`) instead of patching a monolith.
4. **Architect triage + Fail-Closed Rubric:** Your Architect auto-triages purely mechanical plumbing fixes inside approved scope (`ACCEPT` / `REJECT` / `DEFER`), and **always pauses for your GO** on any scope, architecture, security, UX, or cost change before code is written. On `VERDICT: APPROVE`, `plan-review` locks a `Brief SHA-256`-bound **Fail-Closed Acceptance Rubric** (3–6 concrete criteria, up to 8 parsed) automatically enforced during Build Review.

### The 3 Gears (Always One Simple Command)

You never have to memorize long Terminal flags. When you approve a task, **your Architect automatically puts a small header (YAML frontmatter) at the top of `.handoff/builder.md`** — so running Gear 1 is always the exact same 4 words (`project000 run . --pr`). *(Supported keys: `branch`, `title`, `test_cmd`, `max_rounds`, `model_build`, `model_review`, `lock_tests`, `step_timeout`, `idle_timeout`, `allow_domains`, `pass_env`; any flag you type manually still wins.)*

```markdown
---
branch: feat/my-task
title: Add the signup form
test_cmd: npm test
max_rounds: 2
---
# Your Architect's approved task brief starts here...
```

| Gear | Use it when | Command (GitHub Mode) | Local-Only Mode |
| :--- | :--- | :--- | :--- |
| **Gear 1 · Single Run** | One approved task, start to finish | `project000 run . --pr` | `project000 run .` |
| **Gear 2 · Independent Queue** | Several unrelated briefs in `.handoff/queue/*.md` overnight | `project000 queue . --pr --on-fail stash` | `project000 queue . --on-fail stash` *(1 local brief per pass)* |
| **Gear 3 · Linked Mission** | Steps A → B → C on one branch, stopping on first failure | `project000 queue . --mission-branch feat/my-mission --pr` | `project000 queue . --mission-branch feat/my-mission` |

- **GitHub Mode finish:** Read the **30-Second Learning Card** on the PR → merge on GitHub → paste `merged` in Antigravity (`project000 sync`).
- **Local-Only Mode finish:** Without `--pr`, a passing Gear 1 run (or Gear 2 local pass, which stops after the first PASS so nothing commits behind your back) leaves verified changes uncommitted on the feature branch. Read the **30-Second Learning Card**, then tell your Architect `GO commit & merge into main` before starting the next local brief. *(Gear 3 `--mission-branch` commits each passing step onto the mission branch locally.)*
- **If a run fails:** Read saved blockers straight off disk with `project000 logs . --failures`, and run `project000 kaizen .` weekly (100% read-only, zero LLM spend) to see your funnel, crew pairing score (`Builder → Reviewer`), repeated mistakes, and 30-day rule-pruning alerts.
- **Hard Circuit Breaker & SawStop Watchdog:** Every run follows a 5-step loop (**Plan → Plan Review + Rubric → Sandboxed Build → Sandboxed Local Fence → Single-Pass Build Review**). By default, it enforces **Max 2 Attempts** (`--max-rounds`, default `2`, hard cap `3`, stopping cleanly on `NEEDS_HUMAN`) and kills stalled or runaway process groups automatically (`--idle-timeout`, default `10m`; `--step-timeout`, default `60m`). `srt` (SawStop) sandboxes **both Step 1 (Builder) and Step 2 (`project000 check` and `--test-cmd`)**, and `--sandbox auto` fails closed if `srt` is missing — pass `--sandbox none` explicitly only when you intentionally choose to run without `srt`.
- **Anti-Chaos Cap (Max 2 Lanes):** Today's Gear 2 runs queued tasks cleanly one by one in filename order so branches never collide, and our strict OS cap is **never more than 2 parallel lanes** — keeping diffs conflict-free and your review load sharp instead of burying you in "zombie PRs."

---

## 7. Model Selection & Daily Crew Habits

Our tested production lineup is **Antigravity (`Gemini 4 Neon · High`) Architect · Claude Code (`Claude Opus 5.6 · xHigh`) Builder · Codex (`GPT-6.3 Astra · High`) Reviewer** *(3 separate labs so no model reviews its own family — see `DECISIONS.md` `P000-v2-009` and `P000-v2-010`)*. You can pick any model inside each seat:

| Seat | How to choose the model |
| :--- | :--- |
| Architect (Antigravity) | The model picker inside Antigravity |
| Builder (Claude Code) | `--model-build <model>` or env `PROJECT000_MODEL_BUILD` *(escalate to Fable 5.2 only for heavy multi-file core engines)* |
| Reviewer (Codex) | `--model-review <model>` or env `PROJECT000_MODEL_REVIEW` *(built-in default: `gpt-6.3-astra`; pass `auto` to use your Codex config default instead — `P000-v2-010`)* |

To pin a different Reviewer model across Terminal restarts, add `export PROJECT000_MODEL_REVIEW="gpt-6.3-astra"` (or `"auto"`) to `~/.zshrc` and run `source ~/.zshrc`. Every run logs the real resolved models used in `.handoff/runs.jsonl`.

**Daily habits that keep the crew sharp:**

- **Unified 2-Bullet Flight Card & Live Heartbeat:** Before every GO, your Architect shows one clean 2-bullet card (**Mode & Reviews** + **Loop**: `✓` done → `▶` now → next), and posts a 2-line live heartbeat during long async Gear runs so you're never guessing.
- **Rooms, Tools & Dominoes (Complex Systems):** On multi-server or multi-file projects, your Architect pairs memorable plain-English nicknames with real hosts/files and opens checkpoints with 2 short Domino lines so you never lose the mental thread.
- **1-Click Copy-Paste Next Actions:** At every checkpoint and after every PR, your Architect gives you a 1-click copy-paste reply box (`GO ...`, `merged`) — so you never have to remember commands or type long prompts.
- **Architect Runs Local CLI After GO:** Once you say `GO`, your Architect executes local `project000` commands (`plan-review`, `run`, `queue`, `sync`, `kaizen`, `upgrade`, `register`, `workbook`) directly inside Antigravity — no copy-pasting local commands into Terminal.
- **Adaptive Builder:** For small, obvious, low-risk edits, you can explicitly authorize your Architect to edit directly (labeled `Self-verified (no independent review)` or sent to Codex for confirmation).
- **Zero-Amnesia Capture Law:** Any agreed idea, fix, rule, or roadmap item in chat gets an immediate 1-click GO to land in `TASKS.md` or `DECISIONS.md`.

---

## 8. Mission Studio (Visual Cockpit) & Real-Eyes `ui-check`

Prefer visual buttons over Terminal? Run **`project000 studio`** to open **Mission Studio `v3.0`** on `127.0.0.1` — your local founder cockpit featuring Mother Hub landing with OS-wide Wraps, a 5-view per-project layout (Mission Board with folded 4-Week Cycles & Founder `Copy Fix Prompt`, 10-Node Live Engine with Historical PR Auto-Replay, merged plain-English Health with Wilson/CUSUM Kaizen + Upkeep + `000 / GHOSTS`, Project Whitepaper `.docx` export, and Setup & Updates), Contextual Right Inspector, and a single Developer Control Room drawer. For web UIs, **`project000 ui-check`** runs headless Chrome layout, console, and WCAG contrast checks automatically. Three read-only / replay helpers round out the 18 commands: **`project000 map .`** prints a code overview (top hub files, 1-hop import seams, and keyword function search) so your Architect sees a change's neighbors before planning, **`project000 mcp`** runs an offline, read-only bridge that lets the Antigravity Architect seat (via the bundled `antigravity-plugin/`) read `map`, `doctor`, and status without ever editing files, and **`project000 ghost <capture|list|haunt>`** replays captured fixed bugs in throwaway `srt`-sandboxed copies to prove tests still catch them.
