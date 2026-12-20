# <Project Name> — Project Encyclopedia

The living investor-grade Project Encyclopedia for <Project Name>, kept in Git and written so anyone can follow it over a cup of coffee.

**Version:** v1.0 · **Last Updated:** YYYY-MM-DD · **OS Version:** v2.2 · **Prepared for:** Founders, partners, investors, and crew

> **In short.** Write one or two plain-English sentences describing what <Project Name> does, who it helps, and why it exists. A reader who stops here should still know the whole story.

---

## 1. <Project Name> in One Page

> **In short.** Say the whole project in two or three sentences: the problem, the answer, and who it is for. If a partner reads only this box, they should be able to explain <Project Name> to someone else.

Summarize <Project Name> so a partner, teammate, or investor understands it in 30 seconds. Keep each paragraph breathable: three to five short lines, one idea each.

- **Core idea:** The one sentence that explains how <Project Name> works.
- **Main user:** The specific person or team who uses <Project Name> every day.
- **Main output:** The concrete result <Project Name> produces for that user.
- **Success signal:** The measurable sign that <Project Name> is working in the real world.

**Plain explanation.** Explain <Project Name> with an everyday kitchen-table analogy — a kitchen, a workshop, a post office — so a non-technical reader instantly gets the idea. Use one comparison only, and keep it here; the chapters after this one stay literal.

**Decided.** List what is already built, tested, and settled, citing the receipts that prove it.

**Waits.** List what is intentionally deferred, and the evidence that would move it forward.

## 2. The Problem We Solve

> **In short.** Name the three problems in one breath, in the order a newcomer feels them. Chapter 3 answers each one, so keep the list short and concrete.

Describe the real-world situation before <Project Name> exists, in three to five plain lines. Then name the three problems that the rest of this book solves, one short paragraph each:

- **Problem 1 — the daily pain:** What breaks, who feels it, and what it costs them in time or money.
- **Problem 2 — the broken workaround:** What people do today instead, and why it quietly falls short.
- **Problem 3 — the hidden risk:** The cost or danger that keeps growing while nothing changes.

**Example.** Tell one short, real story of a person hitting all three problems in a single day. If no real case exists yet, start the line with "Invented example." so the reader knows.

## 3. The Answer & System Architecture

> **In short.** <Project Name> answers the three problems with four layers that stack like floors in a building. Each layer has one job, and each problem from Chapter 2 is solved by a named layer.

Explain in plain English how <Project Name> solves the problem: what goes in, what the system does with it, and what comes out. Keep it to one short paragraph a newcomer can follow.

**The four layers.** Walk the reader from the ground floor up. Each layer gets one plain sentence and points back to the problem it fixes:

1. **Layer 1 — Input:** How work or data enters <Project Name> (answers Problem 1).
2. **Layer 2 — Engine:** The core logic that turns the input into a result (answers Problem 2).
3. **Layer 3 — Proof:** The automated checks that verify every result before anyone relies on it (answers Problem 3).
4. **Layer 4 — Human control:** The person who reviews, approves, and stays in charge of every decision (answers Problems 1–3 by keeping final sign-off human).

| Module | Purpose | Status |
| :--- | :--- | :--- |
| **Core** | Primary user-facing workflow or engine | Planned |
| **Data / Integrations** | Inputs, storage, and outside services | Planned |
| **Verification** | Automated tests and repo hygiene (`project000 check`) | Active |

*Authoring note. To add a diagram, save a PNG in `assets/diagrams/` (plus an optional `_dark.png` sibling for the Dark edition), then reference it here with standard Markdown image syntax, followed by one line that starts with "How to read it." Only link images that already exist so the Word export stays clean.*

## 4. Why This Approach Wins

> **In short.** Compare <Project Name> with the usual way of doing the job on the four things a buyer cares about. Let the table do the talking; keep the claims honest and traceable.

| Dimension | <Project Name> | Typical Alternative |
| :--- | :--- | :--- |
| **Speed** | How fast users reach the result | How long the usual path takes |
| **Cost** | What it costs to run | What the alternative costs |
| **Reliability** | How results are verified | How the alternative is checked |
| **Control** | Who stays in charge of decisions | Where control is lost |

## 5. End-to-End Workflow

> **In short.** Follow one real job from the first request to the final, verified result. Seeing a single item travel through every step teaches more than any diagram.

Walk through one real job from start to finish:

1. **Input:** The user provides the starting material or request.
2. **Process:** <Project Name> runs its core logic on that input.
3. **Check:** Automated tests or rules verify the result.
4. **Approve:** A human reviews the outcome and gives the final GO.
5. **Output:** The verified result is delivered and recorded.

**Worked walkthrough example.** *(Illustrative — replace it with a real job from your own project as soon as you have one.)* Maya runs operations for a small bakery. On Monday morning she asks <Project Name> to turn last week's 42 supplier invoices into one tidy spending summary for her accountant.

**Input.** Maya drops the 42 invoice files into the project folder and types one plain sentence: "Summarize last week's supplier spend by vendor." That sentence and the file list are saved as the starting record.

**Process and check.** <Project Name> reads every invoice and groups the totals by vendor: flour, dairy, packaging, and delivery. An automated check sums the 41 readable invoices and flags the 1 invoice with an unreadable total as `Not verified` instead of guessing it, holding the summary in draft until all 42 figures are complete.

**Approve.** Maya opens the draft summary, sees the single `Not verified` invoice, and types in the missing amount from her paper copy. The automated check immediately re-runs across all 42 invoices, confirms the complete sum matches the summary to the cent, and clears the flag — only then does Maya give the final GO.

**Output and receipt.** The verified summary goes to the accountant, and the project records a receipt: the date, all 42 input files, Maya's paper-copy entry, the passing full-42 recheck, and her final approval. Next Monday anyone can see exactly what was done and why it can be trusted.

## 6. Safety, Guardrails & Boundaries

> **In short.** Nothing risky happens without a human GO, secrets never leave the local machine, and nothing counts as done without a receipt. This chapter lists exactly where those lines are drawn.

- **Human approval gates:** Plans, file writes, commits, pushes, deploys, and any paid spend each need an explicit human GO.
- **Secrets & privacy:** Secrets live only in local, gitignored `.env` files and never enter the repository, prompts, or logs. Personal and customer data stay private by default.
- **Verification rules:** Nothing counts as done without a real receipt — a passing test, a command output, or a reviewed diff. Unverified items are labeled `Not verified`.
- **Scope boundaries:** State what <Project Name> deliberately does not do.

## 7. Proof & Current Status

> **In short.** This is the honest scoreboard: what a file or command receipt already proves, and what is still open work. Read the ticks as facts and the empty boxes as the to-do list.

> **Where it stands · YYYY-MM-DD.**
> - [x] Repository initialized under Project 000 v2.2
> - [ ] First core milestone delivered and verified
>
> *A tick means a file or command receipt proves it; an empty box is work, not a wish.*

## 8. Roadmap

> **In short.** What happens now, next, and later, in plain words. Each step is earned by evidence from the one before it.

- **Now:** Complete initial setup and deliver the first verified milestone.
- **Next:** Expand active modules based on real usage and evidence.
- **Later:** Polish, distribution, and compounding automation.

## 9. Plain-English Tech Stack & Glossary

> **In short.** Every building block and every technical word in this book, explained as if over the kitchen table. Nobody should need a search engine to read <Project Name>'s Encyclopedia.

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
