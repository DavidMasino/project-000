# <Project Name>

Short plain-English summary of what this project does and why it exists.

## Quick Start

```bash
# Verify local tools (node, git, gh, claude, codex, srt) are ready
project000 doctor

# Verify repo hygiene and Project 000 v2.2 alignment
project000 check

# Run Builder → sandboxed tests → 1-round Reviewer (add --pr to open PR on PASS)
project000 run . --brief .handoff/builder.md --branch feat/my-task --test-cmd "npm test"

# Run 2–5 briefs from .handoff/queue/*.md (separate PRs, or add --mission-branch for 1 combined PR)
project000 queue . --pr --on-fail stash

# Sync main and safely prune merged branches after a PR merge
project000 sync

# Export WORKBOOK.md to a styled Word (.docx) file in exports/
project000 workbook
```

## Project Map

| File | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | Layer 1 | Shared crew roles, OS v2.2 rules, and explicit approval gates |
| `STATUS.md` / `TASKS.md` | Layer 1 | Current status, scope fence, and single active task card |
| `WORKBOOK.md` | Layer 2 | Living master project book (source for Word `.docx` exports) |
| `DECISIONS.md` | Layer 2 | Append-only decision log (including retired ideas) |
| `SECURITY.md` | Layer 2 | Non-negotiable secrets, spending, and sandbox rules |
