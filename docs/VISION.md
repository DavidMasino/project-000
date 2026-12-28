# Project 000 — Master Vision & Long-Term Product Blueprint

**Status:** Locked Strategic North Star (Layer 2 Reference — On-Demand, never loaded on Message #1)  
**Last Updated:** 2026-12-23  
**Reviewed By:** Dual-Vendor Strategy Grill — Antigravity Architect (`Gemini 4 Neon`) + Codex Red-Team (`gpt-6.3-astra`, read-only) · Final Approver: David Masino

> **North Star Statement:**  
> **Project 000 is the independent verification layer for human-owned AI engineering.**  
> AI agents can plan, build, and review software across any lab or editor. Project 000 establishes what was authorized, what actually happened, which safeguards held, and what reached production.  
> **Every claim must be verifiable. Every exception must be visible. Missing evidence must remain visible.**

---

## 1. Strategic Positioning (What We Keep, Reframe & Explicitly Exclude)

- **Core Wedge:** Independent, cross-vendor verification and human authority over AI-assisted software engineering — expanding sequentially along one buyer chain:  
  `AI-generated code → Software release approval → Production infra changes → Enterprise AI agent operations`.
- **Keep:** Open-source zero-dependency CLI (`project000`), calm local Mission Studio cockpit, Test-Skip Radar v2, cross-vendor review, honest statistical Kaizen (within comparable task categories), Antigravity Marketplace native plugin, and a tightly bounded (1–2 weekend, post-`v3.0`) ambient desk cockpit prototype (`Zero Key`).
- **Reframe:**
  - `Zero Proof` → portable, independently verifiable release evidence built on open **in-toto** / **SLSA** / CI OIDC standards (algorithm-agile for future NIST `FIPS 204 ML-DSA` post-quantum co-signing under the hood, without leading v1 marketing with quantum buzzwords).
  - `SAWSTOP` → explicit permission-freeze control with separately reported local-inhibition vs. remote-revocation status (never claiming universal `< 50ms` cloud revocation).
  - Physical hardware (`Zero Key`) → **always-visible ambient Mission Studio desk cockpit & tactile local control** (solving multi-agent awareness that MacBook Touch ID / iPhone Face ID lack), not a Touch ID replacement.
  - Pricing → **organization-based tiers (`$149` / `$499/mo` per org)** rather than per-seat developer pricing.
- **Explicitly Excluded / Parked (Protect Focus & Cash):**
  - Consumer payment & flight-booking authorization (owned by Apple Pay, Visa/Mastercard, Google AP2).
  - Commercial CNC titanium hardware manufacturing (`Zero One`) until paying Teams demand and DIY community pull justify pre-orders.
  - Blanket "zero skipped tests" or "SOC 2 certified" marketing claims (instead: *"all required tests executed; every exclusion declared, authorized, and recorded"* and *"evidence supporting customer controls"*).

---

## 2. `Zero Proof` Evidence Model — 4 Honest Trust Stamps

Every `.zero-proof.json` bundle carries an explicit trust level so missing or local-only claims never masquerade as enforced guarantees:

| Stamp | Meaning | Typical Producer |
| :--- | :--- | :--- |
| **`REPORTED`** | Local workstation asserts the check occurred | Local `project000 run` on developer laptop |
| **`WITNESSED`** | Separate authenticated CI runner observed and signed the run | GitHub Actions (`actions/attest` / OIDC + in-toto/SLSA) |
| **`ENFORCED`** | Trusted deployment/release gate refused release without valid proof | Protected branch + release/deploy policy gate |
| **`UNKNOWN`** | Required evidence is missing, malformed, or unlinked | Fail-closed — never renders green |

The core verifier (`project000 verify` / ~150-line open-source checker) stays **100% free and open-source** so any customer or security engineer can inspect the math directly without trusting Project 000's servers.

---

## 3. Open-Core vs. `Project 000 Teams` & The 3 Unfair Moats

| Tier | Model | Scope |
| :--- | :--- | :--- |
| **Project 000 Open Core (Apache 2.0)** | Free forever | Zero-dep CLI (`npm`), Antigravity Marketplace Plugin, local Mission Studio, Test-Skip Radar v2, free open-source `Zero Proof` verifier, GitHub Starter Missions, DIY `Zero Key` firmware. |
| **Teams Starter** | `$149/mo` per org *(experimental)* | Multi-repo receipt collection, centralized policy visibility, exception tracking. |
| **Teams Pro** | `$499/mo` per org *(168 orgs = `$1M` ARR)* | Release enforcement, **`Zero Challenge`**, **`Zero Recall`**, **`Zero Standard Library`** client/agency audit packs. |
| **Enterprise** | Custom *(post-pilots)* | SSO/RBAC, retention policies, self-hosted / dedicated deployment options. |

### The 3 Defensible Moats
1. **`Zero Challenge` (Controlled Regression Fire Drills):** Opt-in mutation-style verification along a brief's 1-hop seams proving AI-written tests actually catch real failures — not just tautological passing assertions.
2. **`Zero Recall` (Surgical Release Impact Ledger):** 1-second historical query linking briefs, models, reviewers, policies, commits, and production deployments so teams instantly isolate the exact affected releases whenever a model or rule flaw is discovered post-ship.
3. **`The Zero Standard Library` (Portable Acceptance Policies):** Machine-readable client-to-agency delivery checklists (`project000-policy.json`) verifiable by anyone with our free verifier — spreading Project 000's trust format even across teams using Cursor, Claude Code, or Codex without requiring them to switch editors.

---

## 4. Physical Cockpit Track (`Zero Key` → Optional `Zero One`)

- **Software Companion First:** Lightweight Mac menu-bar mini Mission Studio indicator + Mission Studio `v3.0` + optional muted-by-default calm spoken milestone callouts.
- **Gen 0 · `Zero Key` (Post-`v3.0` · Strictly 1–2 Weekends):** Programmable CNC-metal rotary touch display (**Waveshare `ESP32-S3-Knob-Touch-LCD-1.8`** + optional custom angled stand) connected over USB-C to Mission Studio's live SSE stream (`GET /api/projects/:id/live`). Scope: glanceable multi-repo mission status, rotary switching, press to jump to the active Mission Studio card, local pause switch, and open-source firmware recipe for the community.
- **Gen 1 · `Zero One` (Parked):** Custom machined titanium collector hardware — reopened only after recurring Teams revenue and repeated user demand validate it.

---

## 5. Ranked 5-Domino Execution Plan

1. **Domino 1 — Brick 6B (`Test-Skip Radar v2`):** Hard non-zero gate with Brief-SHA-256-locked declared exclusions, config/`conftest` detection, and `(runner, flags)` executed test-count delta.
2. **Domino 2 — Mission Studio `v3.0` + Public Distribution:** `presets/ui-craft/DESIGN.md` refresh + flagship brand icons + `npm` 1-command install + `$0` Antigravity Marketplace listing + GitHub Starter Missions + 15-second proof-first launch video (*"AI writes code → all tests pass → Project 000 catches a weakened safeguard → release stops"*). **Validation Gate:** 10 unrelated strangers complete a real mission, and ≥5 return within 14 days.
3. **Domino 3 — `Zero Proof v0.1` + Bounded `Zero Key` Prototype:** End-to-end CI-witnessed proof on Project 000's own GitHub release (verifiable without trusting the author's laptop) + bounded 1–2 weekend ambient desk cockpit demo.
4. **Domino 4 — First Paid Teams Pilots:** 15 discovery calls with AI-native dev teams & agencies → 5 workflow evaluations → 3 paying pilots (`$149–$499/mo`). Prioritize whichever moat customers pay for first (`Zero Challenge`, `Zero Recall`, or `Zero Standard Library`).
5. **Domino 5 — Scale `Project 000 Teams`:** Compound toward 168 paying orgs (`$1M` ARR); revisit `Zero One` commercial hardware only if real user pull justifies it.
