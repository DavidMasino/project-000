# <Project Name> — Project Workbook

The living executive white paper for <Project Name>, kept in Git.

**Version:** v1.0 · **Last Updated:** YYYY-MM-DD · **OS Version:** v2.2

> **In short.** Write one or two plain-English sentences describing what <Project Name> does, who it helps, and why it exists.

---

## 1. <Project Name> in One Page

Summarize <Project Name> so a partner, teammate, or investor understands it in 30 seconds.

- **Core idea:** The one sentence that explains how <Project Name> works.
- **Main user:** The specific person or team who uses <Project Name> every day.
- **Main output:** The concrete result <Project Name> produces for that user.
- **Success signal:** The measurable sign that <Project Name> is working in the real world.

**Plain explanation.** Explain <Project Name> with an everyday analogy — a kitchen, a workshop, a post office — so a non-technical reader instantly gets the idea.

**Decided.** List what is already built, tested, and settled, citing the receipts that prove it.

**Waits.** List what is intentionally deferred, and the evidence that would move it forward.

## 2. The Problem We Solve

Describe the real-world situation before <Project Name> exists, then name three or four concrete pain points:

- **Pain point one:** What breaks, who feels it, and what it costs them in time or money.
- **Pain point two:** The workaround people use today and why it falls short.
- **Pain point three:** The risk or hidden cost that grows when nothing changes.
- **Pain point four (optional):** Any gap that existing tools leave open.

## 3. The Answer & System Architecture

Explain in plain English how <Project Name> solves the problem: what goes in, what the system does with it, and what comes out. Keep it to one short paragraph a newcomer can follow.

| Module | Purpose | Status |
| :--- | :--- | :--- |
| **Core** | Primary user-facing workflow or engine | Planned |
| **Data / Integrations** | Inputs, storage, and outside services | Planned |
| **Verification** | Automated tests and repo hygiene (`project000 check`) | Active |

*Authoring note. To add a diagram, save a PNG in `assets/diagrams/` (plus an optional `_dark.png` sibling for the Dark edition), then reference it here with standard Markdown image syntax. Only link images that already exist so the Word export stays clean.*

## 4. Why This Approach Wins

| Dimension | <Project Name> | Typical Alternative |
| :--- | :--- | :--- |
| **Speed** | How fast users reach the result | How long the usual path takes |
| **Cost** | What it costs to run | What the alternative costs |
| **Reliability** | How results are verified | How the alternative is checked |
| **Control** | Who stays in charge of decisions | Where control is lost |

## 5. End-to-End Workflow

Walk through one real job from start to finish:

1. **Input:** The user provides the starting material or request.
2. **Process:** <Project Name> runs its core logic on that input.
3. **Check:** Automated tests or rules verify the result.
4. **Approve:** A human reviews the outcome and gives the final GO.
5. **Output:** The verified result is delivered and recorded.

## 6. Safety, Guardrails & Boundaries

- **Human approval gates:** Plans, file writes, commits, pushes, deploys, and any paid spend each need an explicit human GO.
- **Secrets & privacy:** Secrets live only in local, gitignored `.env` files and never enter the repository, prompts, or logs. Personal and customer data stay private by default.
- **Verification rules:** Nothing counts as done without a real receipt — a passing test, a command output, or a reviewed diff. Unverified items are labeled `Not verified`.
- **Scope boundaries:** State what <Project Name> deliberately does not do.

## 7. Proof & Current Status

> **Where it stands · YYYY-MM-DD.**
> - [x] Repository initialized under Project 000 v2.2
> - [ ] First core milestone delivered and verified
>
> *A tick means a file or command receipt proves it; an empty box is work, not a wish.*

## 8. Roadmap

- **Now:** Complete initial setup and deliver the first verified milestone.
- **Next:** Expand active modules based on real usage and evidence.
- **Later:** Polish, distribution, and compounding automation.

---

*`WORKBOOK.md` is the canonical source of truth in Git. Compile it into Light & Dark Word Premium Style `.docx` books anytime with `project000 workbook . --both` (or 1-click inside Mission Studio). Retired ideas and historical choices live in `DECISIONS.md`.*
