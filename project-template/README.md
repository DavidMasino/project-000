# <Project Name>

<p>
  <img src="https://img.shields.io/badge/STATUS-ACTIVE-10B981?style=flat-square&labelColor=0F172A" alt="Status: Active" />
  <img src="https://img.shields.io/badge/OS-PROJECT%20000%20v2.2-38BDF8?style=flat-square&labelColor=0F172A" alt="OS: Project 000 v2.2" />
</p>

One plain-English line: what <Project Name> does and the result it gives its users.

## Why <Project Name> Exists

- **The problem:** Describe the concrete, real-world pain <Project Name> removes.
- **Who it helps:** Name the people or teams who feel that pain most.
- **The promise:** State the measurable outcome they get by using it.

## Architecture & Core Modules

| Module | Purpose | Status |
| :--- | :--- | :--- |
| **Core** | Primary user-facing workflow or engine of <Project Name> | Planned |
| **Data / Integrations** | Inputs, storage, and outside services <Project Name> relies on | Planned |
| **Verification** | Automated tests that prove <Project Name> works | Active |

## Live Status & Verified Proof

- Repository initialized and verified under Project 000 v2.2.
- *Add only receipt-backed proof here: real metrics, working demos, merged milestones, passing test runs. No hype.*

## Quick Start

```bash
# 1. Get the code (replace with this repository's clone URL and folder)
# e.g. git clone https://github.com/your-org/your-repo.git && cd your-repo

# 2. Install dependencies (replace with <Project Name>'s own install command)
# e.g. npm install

# 3. Configure (copy the example env file and fill it in locally — never commit secrets)
# e.g. cp .env.example .env

# 4. Run <Project Name> (replace with the real start command)
# e.g. npm start

# 5. Test (replace with the real test command)
# e.g. npm test
```

## Roadmap

- **Now:** Deliver and verify the first core milestone.
- **Next:** Expand modules based on real usage and evidence.
- **Later:** Polish, distribution, and compounding automation.

## Documentation

- [`STATUS.md`](STATUS.md) — 2-sentence coffee brief, current phase, and scope fence.
- [`TASKS.md`](TASKS.md) — active task card and next priorities.
- [`WORKBOOK.md`](WORKBOOK.md) — living Project Encyclopedia for <Project Name> (source for Light & Dark Word `.docx` exports).
- [`DECISIONS.md`](DECISIONS.md) — append-only log of key decisions and retired ideas.
- [`SECURITY.md`](SECURITY.md) — non-negotiable secrets, spend, and sandbox guardrails.

---

<details>
<summary>Workflow · Powered by Project 000 v2.2</summary>

```bash
project000 doctor                      # verify local tools (node, git, gh, claude, codex, srt)
project000 check . --strict            # verify repo hygiene and v2.2 alignment
project000 plan-review .               # read-only 1-pass Codex check of .handoff/builder.md (Yellow/Red lanes)
project000 run . --pr                  # Builder → sandboxed checks/tests → Single-Pass Review (Max 2 Attempts) → PR on PASS
project000 queue . --pr --on-fail stash  # run 2–5 independent briefs from .handoff/queue/*.md
project000 sync                        # fast-forward main and prune merged branches
project000 workbook . --both           # export WORKBOOK.md to Light & Dark Word .docx in exports/
project000 kaizen                      # weekly zero-token funnel, pairing score & rule pruning
project000 studio                      # open Mission Studio local visual cockpit on 127.0.0.1
project000 ui-check .                  # headless-Chrome loopback UI gate (optional)
```

| File | Layer | Purpose |
| :--- | :--- | :--- |
| [`AGENTS.md`](AGENTS.md) | Layer 1 | Crew roles, OS v2.2 rules, and approval gates |
| [`STATUS.md`](STATUS.md) / [`TASKS.md`](TASKS.md) | Layer 1 | Current status, scope fence, and active task card |
| [`WORKBOOK.md`](WORKBOOK.md) | Layer 2 | Living Project Encyclopedia (Word `.docx` source) |
| [`DECISIONS.md`](DECISIONS.md) | Layer 2 | Append-only decision log |
| [`SECURITY.md`](SECURITY.md) | Layer 2 | Non-negotiable secrets, spend, and sandbox rules |

</details>
