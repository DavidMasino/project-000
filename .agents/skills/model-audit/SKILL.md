---
name: model-audit
description: >-
  Objectively grade Gemini, Claude Code, and Codex performance after real build and review tasks
  to catch model drift, bloat, hallucinations, or weak reviews early.
---

# 3-LLM Model Performance Scorecard

Use this skill after any significant build + review cycle (or when David asks how the crew performed) to distinguish **workflow issues** from **model quality issues**.

## Scoring Rubric (1 = Poor, 5 = Elite)
Evaluate each participating worker strictly on actual diff & command receipts:

| Worker | Instruction Following | Signal-to-Noise (No Bloat) | Verification Honesty | Speed / Friction | Verdict |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Antigravity (Gemini)** | /5 | /5 | /5 | /5 | Keep / Tune / Swap |
| **Claude Code** | /5 | /5 | /5 | /5 | Keep / Tune / Swap |
| **Codex** | /5 | /5 | /5 | /5 | Keep / Tune / Swap |

## Red Flags (Call Out Immediately to David)
- **Builder Drift:** Ignored brief constraints, added unrequested refactors/bloat, claimed tests passed without running them, or touched out-of-scope files.
- **Reviewer Theater:** Invented bureaucratic nitpicks instead of checking real bugs, missed an obvious error, or pushed past the 1-round cap.
- **Planner Bloat:** Sent ambiguous prompts with placeholders or missed real repo state.

Always close with **one straight recommendation**: keep the current seat, adjust the prompt/model tier, or swap the worker for the next task.
