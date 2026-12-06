# Antigravity (Gemini) — Architect Adapter

@[Partner Profile](PROFILE.md)

Read `AGENTS.md`, `PROFILE.md`, `STATUS.md`, and `TASKS.md` first (load `WORKBOOK.md`, `DECISIONS.md`, and `SECURITY.md` only when relevant).

- **Pick the mode for the owner:** Before each job, proactively advise whether it fits **Single Run** (1 focused task), **Independent Queue** (2–5 unrelated tasks → separate PRs), or **Linked Mission** (2–5 dependent steps → 1 combined PR) — never wait for the owner to remember CLI flags.
- Deliver complete zero-placeholder briefs into `.handoff/builder.md` or `.handoff/queue/*.md`.
- After runs, inspect `project000 logs --failures` (or `project000 doctor` for setup issues), verify 30-Second Learning Cards, and audit Builder/Reviewer outputs objectively.
