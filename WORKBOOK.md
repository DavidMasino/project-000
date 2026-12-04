# Project 000 — Project Workbook

**Version:** v2.1 · **Last Updated:** 2026-12-04 · **OS Version:** v2.1

> **In short.** Project 000 is a lean, zero-dependency, Git-first operating system for building and shipping software with a structured 3-LLM crew (Architect, Builder, 1-Round Reviewer) under explicit human approval gates. Every repository stays fast, auditable, and bloat-free.

---

## 1. Vision & North Star
**Build systems that build better systems.** Project 000 removes AI context bloat, infinite review loops, and blind merges by capping always-on context at 200 lines, routing every task through sandboxed verification and a single independent review round, and requiring explicit human GO for writes, commits, pushes, deploys, and spend.

## 2. What We Are Building (Active Modules)

| Module | Purpose | Status |
| :--- | :--- | :--- |
| **Starter Kit (`project000 init`)** | Stamps a clean 12-file v2.1 workspace (two-layer brain, `WORKBOOK.md`, PR template, Git hygiene) | Active (`v2.1`) |
| **Hygiene Gate (`project000 check`)** | Verifies Layer 1 <= 200 lines, `.gitignore` rules, zero tracked secrets/handoffs, and OS version alignment | Active (`v2.1`) |
| **Switchboard (`project000 run`)** | Orchestrates Claude Code → sandboxed tests (`srt`) → 1-round Codex review → PR with 30-Second Learning Card | Active (`v2.1`) |
| **Git Hygiene (`project000 sync` / `logs`)** | Safe post-merge fast-forward of `main`, safe prune of merged branches, and JSONL run logbook | Active (`v2.1`) |
| **Document Style (`presets/document-style/`)** | Canonical Word Premium Style v3.1 and writing grammar shared across all projects | Active (`v2.1`) |
| **Workbook Exporter (`project000 workbook`)** | Zero-dependency export of `WORKBOOK.md` to styled Word (`.docx`) light & dark editions | Next (`T04.3b`) |
| **GitHub Auto-Setup (`init --github`)** | Public-ready repo polish + automatic private GitHub creation on `init --github` | Next (`T04.3c`) |
| **Mission Studio (`project000 studio`)** | Visual cockpit, Start button, Task Cards, logbook analytics, and draft-only X Craft | Planned (`T05`) |

## 3. Where It Stands

> **Where it stands · 2026-12-04.**
> - [x] Lean two-layer OS (`T01`–`T03`) deployed across `project-000`, `solquante-mvp`, and `crew-inventory`
> - [x] Zero-dependency CLI (`init`, `check`, `run --pr`, `logs`, `sync`) verified on `main` (PR #1–#3 merged)
> - [x] Live hands-free `project000 run --pr` verified end-to-end with 30-Second Learning Card and `srt` sandbox
> - [x] Canonical `WORKBOOK.md`, v2.1 template, `presets/document-style/`, and version-drift check (`T04.3a`)
> - [ ] `project000 workbook` Word Premium Style v3.1 `.docx` exporter (`T04.3b`)
> - [ ] Public GitHub polish + `project000 init --github` private repo automation (`T04.3c`)
> - [ ] Mission Studio visual cockpit (`T05`)
>
> *A tick means a file or command receipt proves it; an empty box is work, not a wish.*

## 4. Roadmap
- **Now (`v2.1`):** Complete the 3-PR v2.1 upgrade (`T04.3a` template & version check → `T04.3b` Word workbook exporter → `T04.3c` public GitHub polish + `init --github`).
- **Next:** Upgrade onboarded projects (`solquante-mvp`, `crew-inventory`) to v2.1 and kick off Solquante Phase 1.
- **Later (`T05`):** Ship Mission Studio (`project000 studio`) visual cockpit on top of the proven CLI engine.

---

*Canonical source of truth in Git. Export a styled Word (`.docx`) copy anytime with `project000 workbook` (coming in T04.3b). Retired decisions live in `DECISIONS.md`.*
