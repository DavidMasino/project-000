# <Project Name>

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

- [`WORKBOOK.md`](WORKBOOK.md) — the living executive white paper for <Project Name> (source for the Word `.docx` book).
- [`DECISIONS.md`](DECISIONS.md) — append-only log of key decisions and retired ideas.

---

<details>
<summary>Workflow · Powered by Project 000 v2.2</summary>

```bash
project000 doctor                      # verify local tools (node, git, gh, claude, codex, srt)
project000 check . --strict            # verify repo hygiene and v2.2 alignment
project000 run . --pr                  # Builder → sandboxed tests → 1-round Reviewer → PR on PASS
project000 queue . --pr --on-fail stash  # run 2–5 briefs from .handoff/queue/*.md
project000 sync                        # sync main and prune merged branches
project000 workbook . --both           # export WORKBOOK.md to Light & Dark Word .docx in exports/
project000 kaizen                      # weekly zero-token funnel, pairing score & rule pruning
project000 studio                      # open local Mission Studio preview (in final UX polish)
```

| File | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | Layer 1 | Crew roles, OS v2.2 rules, and approval gates |
| `STATUS.md` / `TASKS.md` | Layer 1 | Current status, scope fence, and active task card |
| `WORKBOOK.md` | Layer 2 | Living executive white paper (Word `.docx` source) |
| `DECISIONS.md` | Layer 2 | Append-only decision log |
| `SECURITY.md` | Layer 2 | Non-negotiable secrets, spend, and sandbox rules |

</details>
