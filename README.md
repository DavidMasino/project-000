```text
┌──────────────────────────────────────────────────────────────────────┐
│  PROJECT 000  //  v2.0.0  ·  LEAN MULTI-AI OPERATING SYSTEM          │
│  "Build systems that build better systems."                          │
├──────────────────────────────────────────────────────────────────────┤
│  CREW   Antigravity (Gemini)  ──▶  Claude Code  ──▶  Codex (1-Round) │
│  ROLE   Architect & Auditor        Builder           Reviewer        │
│  GATE   David Masino  ·  Final GO on writes, Git, spend & deploy     │
├──────────────────────────────────────────────────────────────────────┤
│  STACK  Zero-dep Node >= 22 CLI · 14/14 tests · srt OS sandbox       │
│  BRAIN  Git-first Markdown · Layer 1 <= 200 lines · 1-line handoffs  │
└──────────────────────────────────────────────────────────────────────┘
```

# Project 000

David Masino's lean, Git-first operating system for building and shipping serious software across parallel projects — pairing a lightweight two-layer Markdown brain (`project000 init` / `check`) with **Mission Studio** (`project000 studio`) as its built-in visual cockpit.

## CLI Quickstart (Zero Dependencies · Node >= 22)

```bash
$ node bin/project000.mjs init ../my-app --name "My App" --dry-run   # preview, zero writes
$ node bin/project000.mjs init ../my-app --name "My App"             # safe-by-default (no overwrite)
$ node bin/project000.mjs check ../my-app                            # hygiene check (exit 0 = PASS)
$ npm test                                                           # 14/14 built-in node:test checks
```

```text
Project 000 check  →  /Users/davidmasino/code/my-app

PASS  Layer 1 files present
PASS  Layer 2 files present
PASS  Layer 1 total lines: 66 (limit 200)
PASS  .gitignore has .env, .env.*, .handoff/
PASS  Zero tracked .env files
PASS  Zero tracked .handoff/ files
PASS  Git confirms ignored: .env, .env.local, .handoff/probe.md

RESULT: PASS (7 checks)
```

## 3-LLM Operating Loop

```text
[1. PLAN]    Antigravity (Gemini)  ──▶ writes zero-placeholder brief (.handoff/builder.md)
[2. BUILD]   Claude Code           ──▶ implements on feature branch + real terminal receipts
[3. VERIFY]  Codex (1-Round Cap)   ──▶ read-only independent review → PASS / FAIL
[4. DECIDE]  David Masino          ──▶ explicit GO for commits, merges, pushes, deploys & spend
```

## Repository Layout

| Path | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | Layer 1 (Always-On) | Shared crew lanes, explicit gates, and operating laws |
| `GEMINI.md` / `CLAUDE.md` | Layer 1 (Always-On) | Thin native adapters for Antigravity (Gemini) and Claude Code |
| `PROFILE.md` | Layer 1 (Always-On) | Founder tone, radical honesty, and focus/cash guardrails |
| `STATUS.md` / `TASKS.md` | Layer 1 (Always-On) | Current verified state and single active task card |
| `SECURITY.md` | Layer 2 (On-Demand) | Non-negotiable secrets, spending, Git safety, and `srt` sandbox rules |
| `DECISIONS.md` / `CONSTITUTION.md` | Layer 2 (On-Demand) | Append-only decision log and stable mission boundaries |
| `.agents/skills/` | Layer 2 (On-Demand) | Progressive-disclosure skills (`model-audit`, `x-craft`) |
| `bin/project000.mjs` / `tests/` | Tooling | Zero-dependency `init` / `check` CLI and `node:test` suite |
| `srt/` | Tooling | Verified `srt` 0.0.83 OS-sandbox example config and guide |
| `project-template/` | Starter Kit | Canonical 10-file template stamped onto every child project |
| `archive/` & `reviews/` | Evidence | Historical preservation records (read-only) |

## Onboarded Portfolio

```text
project-000      [v2.0]  Core OS + CLI (14/14 tests) + Mission Studio roadmap
solquante-mvp    [v2.0]  On-chain intelligence lab (51 days live collection)
crew-inventory   [v2.0]  Mobile-first yacht crew PWA (quick-win launch)
```
