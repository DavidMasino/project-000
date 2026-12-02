# Security

## Project Security Rules

This file is the canonical project policy for secret handling, approval-gated security actions, least-privilege permissions, the spending gate, and Git-lock and index guidance.

This project must not commit or expose:

- API keys.
- Private keys.
- Seed phrases.
- Recovery phrases.
- Wallet secrets.
- Passwords.
- Production credentials.
- Unredacted `.env` files.

## Environment Files

`.env` and `.env.*` files containing actual values must stay ignored.

A sanitized `.env.example` may be tracked only when it contains placeholder variable names and safe example values, never real secrets.

## Agent Rules

Secret values are human-managed. David enters, rotates, and deletes actual values through safe local or provider controls.

Agents must not request, read, expose, modify, print, copy, store, or commit secret values.

Agents may work with variable names, sanitized placeholders, `.env.example`, and approved commands that use already-configured credentials without exposing them.

If a task appears to require a secret value, stop and ask David for a safe process that keeps the value out of chat, command output, logs, and the repo.

## Spending Gate

David retains sole spending authority. Purchase, subscription, plan upgrade or change, paid activation, and billing-setting changes are human-only commercial and account actions: agents may recommend them, and only David authorizes and personally performs them. Metered model usage, paid tool calls, overage, and other incremental consumption are delegable bounded spend that an approved executor may trigger only inside David's exact, explicitly approved task budget or cost boundary, stopping before it is exceeded; any new or larger boundary requires new approval. Selecting a model already available inside an approved plan is not a purchase or plan change but may still incur incremental cost, which remains spending; unknown incremental cost is reported as unknown, never treated as zero. Model capability confers no authority.

## Approval-Gated Commands

The following commands and actions are not banned, but they require explicit approval before execution:

- `rm` or `rm -rf`.
- `git reset --hard`.
- `git clean -fd`.
- `git push`.
- `git push --force`.
- Deployment commands.
- Database migrations or deletes.
- Creation, deletion, or structural edits of `.env` files, only when secret values remain hidden and David handles value entry.
- Secret-adjacent actions involving API keys, wallet keys, private keys, seed phrases, secrets, or credentials, only when values remain hidden or are already configured.
- Metered or paid usage that would exceed an explicitly approved task budget or cost boundary (see Spending Gate).

Before running one of these actions, explain the likely consequence and wait for David's approval.

Approval does not override the secret-value boundary. If an action would reveal, copy, or modify an actual secret value, stop and have David perform that part.

Cleanup approval must name the exact target. Do not request broad folder-wide delete permission for narrow cleanup.

If unsure whether a command is destructive, state-changing, secret-touching, or release-triggering, stop and ask David.

## Least-Privilege Agent Permissions

- Request only the minimum permission required for the approved task.
- Deny broad permission requested for a narrow issue and seek a narrower workaround.
- A blocker does not expand task scope. Documentation-only tasks must remain documentation-only.
- If verification is blocked, report the limitation or use safe read-only alternatives.
- Approve cleanup only for a specific target. David may perform narrow manual cleanup when safer.
- Explain why a requested permission is necessary and whether a narrower permission would work.

### Git Lock And Index Guidance

Do not request broad delete permission just to handle `.git/index.lock`. Inspect the lock and the logical state with commands that do not need the index lock:

```bash
ls -la .git/index.lock
GIT_OPTIONAL_LOCKS=0 git ls-files --stage
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum
GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory
GIT_OPTIONAL_LOCKS=0 git symbolic-ref HEAD
```

`GIT_OPTIONAL_LOCKS=0` is required for Git inspection but is not a byte-for-byte no-write guarantee: on a bridged, mounted, networked, virtualized, synchronized, or translated filesystem, `git status` and worktree `git diff` may refresh `.git/index` stat-cache metadata; on a native local filesystem they remain ordinary inspection. Raw `.git/index` checksums and timestamps are observations, never content identities, and are never restored or normalized. File modes seen through a bridge are not native evidence; when a native mode matters, verify natively or report the limitation. An inspection-side metadata refresh authorizes no lock removal, index restoration, staging, restaging, or cleanup. If a lock blocks inspection, report it. Remove `.git/index.lock` only when David explicitly approves removal of that exact file.

### Permission Authority Ladder

| Level | Permission | Boundary |
| --- | --- | --- |
| 1 | Read-only inspection | Inspect only the approved project state. |
| 2 | Specific file edit | Edit only the named file or files within the approved task. |
| 3 | Project state change | Change dependencies, Git state, generated output, or other durable project state only with task-specific approval. |
| 4 | Broad folder permission | Grant recursive or folder-wide access only when narrower permission cannot complete an approved task and David explicitly approves it. |
| 5 | Secret-adjacent / wallet / production / destructive actions | Require exact, consequence-aware approval for the specific action and target; secret values must remain hidden and human-managed. |

Use the lowest level that can complete the approved action. Approval at one level does not authorize a higher level or a future chained action.

## Project-Specific Risks

- `[RISK]`
- `[RISK]`
- `[RISK]`
