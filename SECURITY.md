# Project 000 — Security & Spending Law

Nothing in `AGENTS.md`, `TASKS.md`, or a child project may weaken these rules.

## 1. Secrets Are Human-Only
- Agents must **never** request, read, print, copy, commit, or store secret values (`.env`, API keys, SSH keys, wallet private keys, cookies, or tokens).
- Every repository `.gitignore` must ignore `.env` and `.env.*` (allowing only `.env.example` with dummy values).
- If a command or diff accidentally exposes a secret, STOP immediately and alert David to rotate it.

## 2. Explicit Spending Gate
- Purchases, subscriptions, plan upgrades, domain buys, and billing changes are **human-only** actions David performs himself.
- Paid or metered API/cloud usage requires David's explicit approval and stated budget cap beforehand.
- If incremental cost is unknown, report it as **unknown** — never assume zero.

## 3. Least Privilege & OS Sandboxing (`srt`)
- Request only the minimum filesystem and command permissions needed for the approved task.
- Prefer OS-level sandboxing (Anthropic `srt` or IDE sandbox) so builders cannot read outside the workspace or leak network traffic by accident.
- Destructive commands (`rm -rf` outside temp scratch, `git push --force`, `git reset --hard`, database drops, production server restarts) require explicit David approval.

## 4. Safe Git Inspection
- Use `GIT_OPTIONAL_LOCKS=0` for read-only Git checks (`git status --short --branch`, `git diff`, `git log`).
- Never bypass hooks, disable signing, or stage unverified giant/audit directories.
