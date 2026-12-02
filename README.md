# Project 000

**Motto:** Build systems that build better systems.

Project 000 is David Masino's lean multi-AI operating system for building and shipping serious software across parallel projects — pairing a lightweight Git-first Markdown brain (`project000 init`) with **Mission Studio** (`project000 studio`) as its built-in visual cockpit.

## Repository Layout

| Path | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | Layer 1 (Always-On) | Shared crew roles, gates, and operating laws (read by Antigravity, Claude Code, Codex) |
| `GEMINI.md` / `CLAUDE.md` | Layer 1 (Always-On) | Thin native adapters for Antigravity and Claude Code |
| `PROFILE.md` | Layer 1 (Always-On) | David's human-connected partner tone and founder priorities |
| `STATUS.md` / `TASKS.md` | Layer 1 (Always-On) | Plain-English current state and single active task card |
| `SECURITY.md` | Layer 2 (On-Demand) | Non-negotiable secrets, spending, Git safety, and `srt` sandbox rules |
| `DECISIONS.md` | Layer 2 (On-Demand) | Compact append-only decision log |
| `CONSTITUTION.md` | Layer 2 (On-Demand) | Stable mission, principles, and boundaries |
| `.agents/skills/` | Layer 2 (On-Demand) | Progressive-disclosure skills (`x-craft`, `model-audit`) |
| `bin/project000.mjs` / `tests/` | Tooling | Zero-dependency `init` / `check` CLI and its `node --test` suite |
| `srt/` | Tooling | Verified `srt` OS-sandbox example config and how-to |
| `project-template/` | Starter Kit | Ultra-lean template stamped onto every new child project |
| `archive/` & `reviews/` | Evidence | Historical preservation records (read-only) |

## Quick Workflow
1. **Plan** in Antigravity (Gemini) → outputs one complete, zero-placeholder Builder prompt.
2. **Build** in Claude Code on a clean feature branch → returns code + command receipts.
3. **Verify** in Codex (**1-round cap**) → returns PASS / FAIL.
4. **Decide** by David → explicit GO to merge, deploy, or spend.

## CLI Usage (Node 22, zero dependencies)
```bash
node bin/project000.mjs init ../my-app --name "My App" --dry-run   # preview, zero writes
node bin/project000.mjs init ../my-app --name "My App"             # stamp template (never overwrites without --force)
node bin/project000.mjs check ../my-app                            # hygiene checklist, exit 0 = PASS
```
