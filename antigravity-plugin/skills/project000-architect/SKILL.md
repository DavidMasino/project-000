---
name: project000-architect
description: >-
  Ground Antigravity Architect plans in the real repo by calling the 5 read-only, offline project000_* MCP tools
  (map overview, seams, search, doctor, status) before writing a bounded brief or audit.
---

# Project 000 Architect — Local MCP Context

**Seat scope:** This MCP bridge is for the **Antigravity Architect seat ONLY**. Never wire it into Codex (Reviewer) or Claude Code (Builder) — those seats stay isolated without MCP and work from the brief and the repo directly.

All 5 tools are strictly **read-only, offline, and zero-LLM-spend**: zero file writes, zero Git mutations, zero network calls. Every tool takes an optional `target` (the Git repository **root**; default = the server's pinned `--root`, else its working directory) and rejects unknown argument keys.

## When to Call Which Tool

| Need | Tool | Arguments |
| :--- | :--- | :--- |
| High-altitude Compass: size of the repo and its most-imported hub files | `project000_map_overview` | `{ target? }` |
| 3-Line Neighbor Seam Check: callers/consumers 1 hop away from files a brief touches | `project000_map_seams` | `{ target?, paths: ["lib/x.mjs", ...] }` (1–25 tracked JS/TS/Python files, repo-relative) |
| Find where a concept or function lives before naming it in a brief | `project000_map_search` | `{ target?, query: "validate handoff", top?: 1-50 }` |
| Machine & repo hygiene readiness (never runs gh/codex/claude) | `project000_doctor` | `{ target? }` |
| Recent Switchboard runs, latest plan review verdict, audit count, OS revision | `project000_status` | `{ target?, limit?: 1-50 }` |

## Workflow

1. **Before drafting a plan:** call `project000_status` (what shipped/failed recently, latest plan-review verdict) and `project000_map_overview`.
2. **Before naming files in a brief:** call `project000_map_search` to locate the real code, then `project000_map_seams` on every file the brief edits. Copy the resulting callers/consumers into the brief's 3-Line Neighbor Seam & Invariant Check.
3. **If a run looks environment-blocked:** call `project000_doctor` and quote its failing check ids with their 1-line detail.
4. **Evidence Over Vibe:** cite tool output (counts, file paths, verdicts) in the brief; label anything not returned by a tool as `Not verified`.

## Guardrails

- Tool errors come back as `isError: true` with a plain message (symlinked, hard-linked, or non-regular files; `.env` / credential paths; paths outside the pinned root; subdirectories instead of the repo root). Treat them as fail-closed signals — never work around them.
- These tools never approve anything: Boss GO is still required for writes, Git, spend, and deploys (`AGENTS.md` Explicit Approval Gates).
