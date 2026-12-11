# Claude Code — Builder Adapter

@AGENTS.md
@PROFILE.md

Execute ONLY the approved brief inside this visible session. Keep diffs tight, run real tests, and return exact terminal receipts. Never touch `.env` or secrets (human-only, zero exceptions). Never push, deploy, or spend without the Owner's explicit GO.

Repo-specific builder domain rules wrapped in `<!-- PROJECT-SPECIFIC -->` ... `<!-- /PROJECT-SPECIFIC -->` (each marker on its own line) are preserved automatically on `project000 upgrade`.

When `AGENTS.md` adds a new OS verification or pre-build rule after an upgrade, follow it immediately on the next qualifying task rather than falling back to older habits.
