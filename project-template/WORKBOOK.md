# <Project Name> — Project Encyclopedia

The living investor-grade Project Encyclopedia for <Project Name>, kept in Git.

**Version:** v1.0 · **Last Updated:** YYYY-MM-DD · **OS Version:** v2.2 · **Prepared for:** Founders, partners, investors, and crew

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

## 9. Plain-English Tech Stack & Glossary

**Tech Stack.** Name each building block and say in one plain sentence why it was chosen.

| Layer | Technology | Plain-English Role & Why We Chose It |
| :--- | :--- | :--- |
| **Runtime & Language** | The language and runtime <Project Name> runs on | What it does for us and why it beat the alternatives |
| **Storage & Data** | Where <Project Name> keeps its data | How data is saved, backed up, and kept private |
| **Verification & Tooling** | Tests, Git, and `project000 check` | How every change is proven before it ships |

**Plain-English Glossary.** Every technical word a partner or investor might meet in this book, explained over the kitchen table.

| Term | Plain-English Meaning |
| :--- | :--- |
| **Rubric** | A short checklist of exactly what "done" looks like, agreed before work starts, so the finished work is judged against it instead of against opinions. |
| **Sandbox** | A fenced play area on the computer: tools inside it can work, but cannot reach private files, passwords, or the internet unless we allow it. |
| **CLI** | Command-Line Interface: a tool you drive by typing short commands into a terminal window instead of clicking buttons. |
| **SHA-256** | A digital fingerprint of a file or folder. Change even one letter and the fingerprint changes, so we can prove nothing was swapped. |
| **Zero-dependency** | The software uses only built-in tools, with no extra downloaded packages that could break, go stale, or hide security risks. |
| **Git** | A time machine for files: it records every saved change, who made it, and why, so any version can be restored. |
| **`WORKBOOK.md`** | This document's plain-text source, kept in Git. It is the single truth that the Word books are built from. |

---

*`WORKBOOK.md` is the canonical source of truth in Git. Compile it into Light & Dark Project Encyclopedia `.docx` books anytime with `project000 workbook . --both` (or 1-click inside Mission Studio). Retired ideas and historical choices live in `DECISIONS.md`.*
