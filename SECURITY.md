# Security

Security is a standing rule for every project using Project 000. This file is the canonical Project 000 policy for secret handling, approval-gated security actions, least-privilege permissions, the spending gate, and Git-lock and index guidance.

## Never Commit Secrets

Do not place any of the following in this repo or child project repos:

- API keys.
- Private keys.
- Seed phrases.
- Wallet secrets.
- Passwords.
- Recovery phrases.
- Production credentials.
- Unredacted `.env` files.

## Environment Files

`.env` and `.env.*` files containing actual values must be ignored in project repos.

A sanitized `.env.example` may be tracked only when it contains placeholder names and safe example values, never real secrets.

## Agent Rules

Secret values are human-managed. David enters, rotates, and deletes actual values through safe local or provider controls.

Agents must not request, read, expose, modify, print, copy, store, or commit secret values.

Agents may work with variable names, sanitized placeholders, `.env.example`, and approved commands that use already-configured credentials without exposing them.

If a task appears to require a secret value, the agent should stop and ask David for a safe method that keeps the value out of chat, command output, logs, and the repo.

## Spending Gate

David retains sole spending authority, exercised through two distinct rules (P000-0017):

- Human-only commercial and account actions: purchase, subscription, plan upgrade or change, paid activation, and billing-setting changes. Agents may recommend them; only David authorizes and personally performs them, and no task approval delegates them.
- Delegable bounded spend: metered model usage, paid tool calls, overage, and other incremental consumption may be triggered by an approved executor only inside David's exact, explicitly approved task budget or cost boundary, stopping before that boundary is exceeded. Any new or larger boundary requires new approval.

Selecting a model already available inside an approved plan is not itself a purchase, subscription, activation, upgrade, or plan change; it may still incur metered usage, overage, tool, or other incremental cost, which remains spending and must fit the approved boundary. Unknown incremental cost is reported as unknown and never treated as zero. Model capability confers no authority of any kind.

## Approval-Gated Commands

The following commands and actions are not banned, but they are approval-gated. Agents must ask David before running them and explain the likely consequence first:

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

These approval gates do not override the secret-value boundary. If an action would reveal, copy, or modify an actual secret value, the agent must stop and David must perform that part.

If the agent is unsure whether a command is destructive, state-changing, secret-touching, or release-triggering, it should stop and ask David.

## Least-Privilege Agent Permissions

Agents should receive only the minimum permission required for the approved task.

- Deny broad permission requested for a narrow issue and seek a narrower workaround.
- A blocker does not expand task scope. Documentation-only tasks must remain documentation-only.
- If verification is blocked, report the limitation or use safe read-only alternatives.
- Approve cleanup only for a specific target. Do not grant broad folder-wide delete permission for narrow cleanup.
- David may perform narrow manual cleanup when that is safer.
- Agents must explain why a permission is necessary and whether a narrower permission would work.

### Git Lock And Index Guidance

Agents must not request broad delete permission just to handle `.git/index.lock`. Inspect the lock and the logical state with commands that do not need the index lock:

```bash
ls -la .git/index.lock
GIT_OPTIONAL_LOCKS=0 git ls-files --stage
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum
GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory
GIT_OPTIONAL_LOCKS=0 git symbolic-ref HEAD
```

`GIT_OPTIONAL_LOCKS=0 git status --short --branch` and worktree `git diff --check` remain ordinary inspection on a native local filesystem, but on a bridged, mounted, networked, virtualized, synchronized, or translated filesystem they may refresh `.git/index` stat-cache metadata, and a lock is exactly the condition under which that refresh is least reliable; `PLAYBOOK.md` owns the transport-aware classification.

An inspection-side metadata refresh authorizes no lock removal, index restoration, staging, restaging, cleanup, or other mutation. Raw `.git/index` checksums and timestamps are observations and are never restored or normalized. If a lock blocks inspection, report the limitation. David can manually remove `.git/index.lock` later if needed. An agent may remove it only when David explicitly approves removal of that exact file.

### Observed Transport Side Effects

Attributed observations, recorded so that nobody mistakes them for rules or for authority; none of them expands any permission:

- 2026-09-03: a bridged worktree `git diff` inspection of Project 000 refreshed `.git/index` stat-cache metadata, a Git-metadata write, while the staged paths, modes, stages, blob identities, and working files stayed unchanged.
- 2026-09-01: four files written through the Claude Cowork desktop bridge landed with native mode 0600 and needed a separately approved native repair to 0644; Git mode 100644 was unaffected. This is an observed behaviour of that write path on that day, not a rule about every write. Native filesystem permissions are distinct from Git modes, cannot be observed through the bridge, and remain an acceptance condition whenever the approved task requires a native mode.
- Tool-managed checkpoint refs and objects under `refs/codex/` have been observed in this repository's `.git`. A task that changes only such refs is not thereby read-only; they are reported as observed side effects. Their inspection and disposition are separate questions for a separately approved task, not automatic cleanup requirements.

### Permission Authority Ladder

| Level | Permission | Boundary |
| --- | --- | --- |
| 1 | Read-only inspection | Inspect only the approved project state. |
| 2 | Specific file edit | Edit only the named file or files within the approved task. |
| 3 | Project state change | Change dependencies, Git state, generated output, or other durable project state only with task-specific approval. |
| 4 | Broad folder permission | Grant recursive or folder-wide access only when narrower permission cannot complete an approved task and David explicitly approves it. |
| 5 | Secret-adjacent / wallet / production / destructive actions | Secret-adjacent actions may be approved only when values stay hidden or are already configured. Production and destructive actions require exact, consequence-aware approval for the specific action and target. |

Use the lowest level that can complete the approved action. Approval at one level does not authorize a higher level or any future chained action.

## High-Risk Projects

Security is especially important for Solquante and Wallet Lab because they may involve trading workflows, wallet analysis, market data, or sensitive operational context.

No project should claim safety, profitability, or trustworthiness unless the evidence is captured and reviewable.
