<p align="center">
  <img src="assets/banner.svg" alt="PROJECT-000 — Lean Multi-AI Operating System" width="100%" />
</p>

<h1 align="center">Project 000</h1>

<p align="center">
  <strong>Lean Git-first Multi-AI Operating System + Mission Studio Cockpit</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ARCHITECT-ANTIGRAVITY%20GEMINI-38BDF8?style=flat-square&labelColor=0F172A" alt="Architect: Antigravity Gemini" />
  <img src="https://img.shields.io/badge/BUILDER-CLAUDE%20CODE-F59E0B?style=flat-square&labelColor=0F172A" alt="Builder: Claude Code" />
  <img src="https://img.shields.io/badge/REVIEWER-CODEX%201--ROUND-A78BFA?style=flat-square&labelColor=0F172A" alt="Reviewer: Codex 1-Round" />
  <img src="https://img.shields.io/badge/GATE-DAVID%20FINAL%20GO-10B981?style=flat-square&labelColor=0F172A" alt="Gate: David Final GO" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/VERSION-v2.0.0-FACC15?style=flat-square&labelColor=0F172A" alt="Version v2.0.0" />
  <img src="https://img.shields.io/badge/RUNTIME-NODE%20%3E%3D%2022-339933?style=flat-square&labelColor=0F172A" alt="Node >= 22" />
  <img src="https://img.shields.io/badge/DEPS-ZERO-10B981?style=flat-square&labelColor=0F172A" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/TESTS-30%2F30%20PASS-10B981?style=flat-square&labelColor=0F172A" alt="30/30 Tests Pass" />
  <img src="https://img.shields.io/badge/SANDBOX-SRT%200.0.83-64748B?style=flat-square&labelColor=0F172A" alt="srt 0.0.83 Sandbox" />
</p>

---

**Build systems that build better systems.** Project 000 is David Masino's lean, Git-first operating system for building and shipping serious software across parallel projects — pairing a two-layer Markdown brain (`project000 init` / `check`) with **Mission Studio** (`project000 studio`) as its built-in visual cockpit.

Every repository stays fast, auditable, and bloat-free: **Layer 1 context is capped at 200 lines**, handoffs run on **1-line gitignored briefs**, reviews stop at **1 independent round**, and **nothing ships, commits, or spends without explicit human GO**.

---

## Quickstart (`Node >= 22` · Zero Dependencies)

```bash
# 1. Preview what will be stamped (zero filesystem writes)
node bin/project000.mjs init ../my-app --name "My App" --dry-run

# 2. Stamp the canonical v2.0 template (safe-by-default: never overwrites existing files)
node bin/project000.mjs init ../my-app --name "My App"

# 3. Verify repo hygiene (Layer 1 <= 200 lines, .gitignore rules, zero tracked .env / .handoff)
node bin/project000.mjs check ../my-app

# 4. Preview a Switchboard run: claude → sandboxed check/tests → codex read-only review (zero writes, zero CLI calls)
node bin/project000.mjs run ../my-app --brief .handoff/builder.md --branch feat/my-task --test-cmd "npm test" --dry-run

# 5. Run it for real (hard 2-round breaker; add --pr to commit/push/open a PR on Codex PASS only)
node bin/project000.mjs run ../my-app --brief .handoff/builder.md --branch feat/my-task --test-cmd "npm test"

# 6. Review the run logbook (.handoff/runs.jsonl)
node bin/project000.mjs logs ../my-app

# 7. Run the full built-in test suite
npm test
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

---

## 3-LLM Crew Architecture

```text
[1. PLAN]    Antigravity (Gemini)  ──▶ Architecture, zero-placeholder .handoff/ briefs & Model Audits
[2. BUILD]   Claude Code           ──▶ Feature-branch execution, real tests & exact command receipts
[3. VERIFY]  Codex (1-Round Cap)   ──▶ Read-only independent review → crisp PASS / FAIL (zero nitpick loops)
[4. DECIDE]  David Masino          ──▶ Explicit GO on plans, file writes, Git commits/pushes, deploys & spend
```

---

## Two-Layer Brain & Repository Layout

| Path | Layer | Purpose |
| :--- | :--- | :--- |
| `AGENTS.md` | **Layer 1** *(Always-On)* | Shared crew roles, explicit gates, and operating laws |
| `GEMINI.md` / `CLAUDE.md` | **Layer 1** *(Always-On)* | Thin native adapters for Antigravity (Gemini) and Claude Code |
| `PROFILE.md` | **Layer 1** *(Always-On)* | Founder tone, radical honesty, and focus/cash guardrails |
| `STATUS.md` / `TASKS.md` | **Layer 1** *(Always-On)* | Plain-English current state and single active task card |
| `SECURITY.md` | **Layer 2** *(On-Demand)* | Non-negotiable secrets, spending, Git safety, and `srt` sandbox rules |
| `DECISIONS.md` / `CONSTITUTION.md` | **Layer 2** *(On-Demand)* | Append-only decision log and stable mission principles |
| `.agents/skills/` | **Layer 2** *(On-Demand)* | Progressive-disclosure skills (`model-audit`, `x-craft`) |
| `bin/project000.mjs` / `tests/` | **Tooling** | Zero-dependency `init` / `check` / `run` / `logs` CLI and `node:test` suite |
| `lib/` | **Tooling** | Switchboard runner (`runner.mjs`) and pluggable OS sandbox adapter (`sandbox.mjs`: `srt` / `none`) |
| `srt/` | **Tooling** | Verified `srt` 0.0.83 OS-sandbox example config and guide |
| `project-template/` | **Starter Kit** | Canonical 10-file template stamped onto every child project |
| `archive/` & `reviews/` | **Evidence** | Historical preservation records (read-only) |

---

## Live Onboarded Portfolio

| Repository | OS Version | Lane |
| :--- | :---: | :--- |
| **`project-000`** | `v2.0` | Core Multi-AI OS, CLI (`30/30` tests), and **Mission Studio** cockpit |
| **`solquante-mvp`** | `v2.0` | On-chain market intelligence & wallet research lab *(51 days live collection)* |
| **`crew-inventory`** | `v2.0` | Mobile-first yacht crew PWA *(quick-win launch)* |
