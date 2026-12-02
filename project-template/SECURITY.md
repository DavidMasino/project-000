# <Project Name> — Security & Spending Law

1. **Secrets are human-only:** Never request, read, print, copy, commit, or store `.env`, API keys, SSH keys, or wallet keys (zero exceptions).
2. **Explicit spend gate:** Purchases, subscriptions, and plan upgrades are **human-only** (never agent-performed). Paid or metered API/cloud usage requires David's explicit approval and stated budget cap beforehand.
3. **Least privilege:** Work inside OS sandbox (`srt` when installed); never run destructive commands or force-push without explicit approval.
4. **Safe Git checks:** Use `GIT_OPTIONAL_LOCKS=0` for read-only inspection.
