# Agents

## Project Identity

- Project name: `[PROJECT NAME]`
- Project purpose: `[ONE OR TWO SENTENCES]`
- Source of truth: this repo.
- Final approval: David.

## Universal Project 000 Rules

- Preserve the full vision, but work in small reviewable steps.
- Keep chats as work surfaces and the repo as source of truth.
- Update status, tasks, and decisions when the working truth changes.
- Prefer evidence from files, tests, logs, and docs over memory.
- Inspect the current workspace, baseline, and existing changes before editing. Do not overwrite unexpected work; report it and determine whether it belongs to the approved task.
- Explain tradeoffs before making risky changes.
- Keep security boundaries explicit.
- Ask before destructive, state-changing, or release-triggering commands.
- Explain the consequence before running destructive, state-changing, or release-triggering commands.
- If unsure, stop and ask David.
- For projects with auto-deployment, pushing to the deployment branch is a release action.
- Prefer bounded, surgical changes.
- Check existing artifact and provenance conventions before creating new fixtures, reports, or evidence files.
- Do not broaden scope without approval.
- Remove temporary scripts after use only through exact-target cleanup approved with the task or separately; otherwise report the remaining cleanup.
- Do not commit or push until approved.

## Shared guidance: scope, pointers and access

Read “Shared guidance and alignment ownership” in /Users/davidmasino/code/Project-000-Capisco-Blueprint/PLAYBOOK.md. Project 000 owns the shared rules in PLAYBOOK.md. Its accepted role card assigns who drafts, applies and independently reviews changes to them. Keep shared masters in their canonical homes. Use pointers that name each master’s owner and scope.

- Lane boundary: Read and follow the **Stay in your lane — David, 16 October 2026** rule in `/Users/davidmasino/code/Project-000-Capisco-Blueprint/PLAYBOOK.md`, “Shared guidance and alignment ownership”. Project 000 owns this shared rule. Its accepted role card assigns drafting, application and independent review. The rule applies to all David's projects, including coordination and advisory lanes. Use this pointer rather than copying the rule. Follow the shared-master access rule there; a pointer grants no access or action authority.
- Routing headers and Desks: Read and follow **Routing headers and Desks — David, 19 October 2026** in `/Users/davidmasino/code/Project-000-Capisco-Blueprint/PLAYBOOK.md`, section "Shared guidance and alignment ownership". Project 000 owns this shared rule. Its accepted role card assigns drafting, application and independent review. The rule applies to every project chat. Preserve this project's existing builder/reviewer assignments and record the applicable chat identities. Record a Desk only for Radar or X Tracker. This pointer creates no chat or role.
- Communication style: `/Users/davidmasino/Claude/Projects/Claude Atlas/Manuals/Capisco_Checkpoint_Answer_Style_v2.txt`; owner: Claude Atlas; scope: David-facing communication, subject to this project's roles, permissions and safety rules.
- Machine North Star: `/Users/davidmasino/Claude/Projects/Trench Dev Intel/NORTH-STAR.md`; Claude Atlas keeps its alignment, David decides its direction; scope: the Solquante Intelligence Lab machine only. Use it only if this project is part of that machine. For other projects, retain their own purpose and North Star; do not impose crypto goals. Project 000 and Mission Studio are not machine lanes.
- Grant only the smallest supported read-only access needed on each surface and verify a real read. A pointer is not permission. If unavailable, report **“master unavailable”** and fix access before dependent work; do not invent a copy, move a master or bypass permissions. Unrelated authorized work may continue.
- Alignment rounds belong to the Atlas keepers, with one carrier per job and one writer per file, under the governing rule above. This does not replace this project's builder/reviewer assignments or grant action authority.

## Least-Privilege Agent Permissions

`SECURITY.md` owns the canonical secret-handling, least-privilege, Git-lock, and permission-authority rules.

- Request only the minimum permission needed for the approved task and explain why it is necessary.
- A blocker does not expand scope. Use a narrower workaround or report the limitation.
- Limit cleanup to an explicitly approved target; broad permission does not follow from a narrow problem.
- If unsure, stop and ask David.

## Document Precedence

- `SECURITY.md` governs security, secrets, permissions, and approval-gated risk.
- `README.md` governs project identity and canonical-file mapping.
- `AGENTS.md` governs shared agent behavior.
- Tool-specific adapters such as `CLAUDE.md` may add guidance but must not override `AGENTS.md`.
- `TASKS.md` and the Task Brief narrow current work but must not weaken higher-level boundaries.
- When an approved decision changes a rule, update the canonical owner in the same task. If files conflict, stop and ask David.

## Adaptive builder selection for child projects

The following task-by-task defaults apply to a child that uses the general method. Before this template becomes a child’s working instructions, read David’s crew decision for that project. If it has a standing crew, use that crew in its own instructions, adapter and briefs. Project 000’s own crew is in its PLAYBOOK.md.

- The default home workflow is David → Codex ↔ Claude Cowork → David. Codex architects one complete bounded prompt, challenges assumptions, audits returned evidence, and reconciles options; Claude Cowork performs the approved hands-on work; David approves every meaningful gate.
- Claude Cowork is the stable name of the primary hands-on worker and its work surface; the actual model identifier running there is a task-specific fact the surface reports and the Task Brief records, and no model is permanently paired with a worker. Claude Code in VS Code is a different surface and is never the same worker as Claude Cowork.
- Codex and Claude Cowork both provide technical opinions and may challenge and rechallenge each other through bounded convergence rounds. This cooperative technical challenge is not permission for a worker to independently certify its own work.
- David selects the primary builder and independent reviewer for each meaningful task. No agent has permanent builder status.
- Claude Code is an optional capability and acceleration lane for separately approved terminal, repository-implementation, local-test, automation, or Git work that preflight or attempted work shows Claude Cowork cannot safely or efficiently perform. It receives its own complete bounded prompt, acts only after David's separate approval, and returns its evidence to the home workflow.
- A role assignment applies only to the approved task and does not expand scope, permissions, or command authority.
- David may approve single-agent execution for routine low-risk work.
- No Claude surface may be launched headlessly, and hidden sub-agents must not replace the declared workers.
- Every handoff to Claude Cowork or Claude Code must be one complete, self-contained prompt with no placeholders left for David to fill; David must never assemble, combine, repair, or edit prompt fragments.
- Routing: the human approver, worker role, work surface, actual model identifier, capability class, reasoning or context level, tool and environment capability, and cost and spending authority are eight independent facts. Record selection provenance in the Task Brief for meaningful work (one compact field for routine low-risk work), use the minimum sufficient capability class, escalate only on a named trigger, and remember that model capability confers no authority. Project 000 `PLAYBOOK.md` owns the routing policy; this project's `SECURITY.md` owns its spending gate.

### Default role assignment for a child using the general method

- David directs and gives final approval.
- Codex defaults to architecture, orchestration, context governance, task planning, technical challenge, evidence audit, and final technical audit. Codex does not silently become the builder; before meaningful direct execution, Codex must ask David using David's exact rule, "Bro, may I do this directly because…?"
- Claude Cowork defaults to hands-on implementation, research, authorized file work, verification, and bounded correction.
- Independent challenge and second-opinion review defaults to a worker that did not produce the work under review; additional declared debate roles such as strengthener, challenger, or specialist may be assigned per task.
- Record selected roles, additional declared roles, and any David-approved exception in the Task Brief before work begins.
- If Codex or any other worker builds meaningful work, a separate reviewer must inspect it; no worker may label its own work independently verified.
- Independent review is required for meaningful architecture, data-contract, schema, paid-source, live-collection, production, secret-adjacent, pattern-discovery, and release-significant commit work. Tiny mechanical tasks may use the approved single-agent lane.

## Builder-Reviewer Rotation

- The primary builder owns the bounded implementation and verification.
- The independent reviewer inspects the changed files and evidence without editing by default.
- The reviewer must not broaden scope or act on findings without David approval.
- The builder addresses only findings David approves.
- Many minds may contribute, but only one approved builder may edit a working tree at a time.
- Commit, push, and deployment require separate approvals.

## Task Relay

1. The task brief defines the verified baseline, objective, scope, acceptance criteria, authorized verification, forbidden actions, selected roles, and required return evidence.
2. The builder performs preflight before editing and returns a Builder Evidence Receipt with changed files, exact checks, limitations, temporary artifacts, cleanup state, and current Git state.
3. The reviewer independently inspects the repo and evidence before accepting the builder's conclusion. The reviewer returns findings without editing by default.
4. Each correction round states its number, findings closed, new findings, findings still open, and whether scope changed.
5. If the same finding survives two consecutive correction rounds or the work stops converging, stop and ask David to re-brief the task, change roles, or accept the limitation.
6. The final human-facing handoff follows the live Capisco style master identified under Shared guidance above; read that master instead of copying its wording into this template.
7. When no independent reviewer is assigned, the builder labels the result self-verified and states that no independent review occurred.

David may authorize the compact routine-task block in `TASKS.md` for low-risk single-agent work. Meaningful, risky, or multi-agent work uses the full task block.

## Evidence And Git Language

- **Official verification:** The named project toolchain or required command ran successfully in the intended environment.
- **Substitute verification:** An alternate harness, stub, static check, or bounded probe passed. State the method and limitation; do not present it as official verification.
- **Not verified:** The check did not run or was blocked. State why and name the remaining risk.
- Documentation-only work earns official verification when its named inspection and consistency checks complete in the intended workspace; otherwise use substitute verification or not verified and state why.
- Derive file counts, line counts, and Git state from repository commands, not UI activity summaries or memory.
- Report `no Git` when the workspace is not inside a Git repository. Otherwise report every Git state that applies: `clean`, `unstaged`, `staged`, `committed`, `pushed`, and `released` are command-derived facts, not a single-choice sequence.
- A push to an auto-deploy branch is release-triggering, but do not claim the release completed until its result is verified.

## Experimental Build Lane

- Use separately approved, isolated working contexts for competing variants.
- Give each builder the same brief, scope boundary, and acceptance criteria.
- Keep experiments local-only unless David separately approves a push or deployment.
- Do not include backend, database, production-data, or secret-adjacent actions unless explicitly approved. Secret values must never enter an experiment.
- Return changed files, verification results, screenshots or interaction evidence when relevant, known limitations, and implementation complexity for comparison.
- David selects the preferred direction before integration or release.

## Project-Specific Rules

Add project-specific rules here.

- `[RULE]`
- `[RULE]`
- `[RULE]`

## Forbidden Actions

Agents must not:

- Commit secrets, API keys, private keys, seed phrases, recovery phrases, wallet secrets, or credentials.
- Request, read, print, copy, store, or modify actual secret values.
- Delete files or run destructive commands without explicit approval.
- Install packages without explicit approval.
- Purchase, subscribe, upgrade or change a plan, activate paid features, or change billing settings, which are human-only actions, or trigger metered or paid usage outside David's explicitly approved task budget or cost boundary (see `SECURITY.md`).
- Initialize or reconfigure Git without explicit approval.
- Stage or commit changes without explicit approval.
- Create or reconfigure a remote without explicit approval.
- Push without explicit approval.
- Deploy without explicit approval.
- Rewrite history or force push without explicit approval.
- Claim tests passed unless they were actually run.
- Claim security, profitability, or correctness beyond the evidence.

## Safe Commands

Generally safe read-only commands, classified by actual side effect (Project 000 `PLAYBOOK.md` owns the transport-aware classification; this project's `SECURITY.md` owns Git-lock handling):

```bash
pwd
ls -la
git ls-files
GIT_OPTIONAL_LOCKS=0 git symbolic-ref HEAD
GIT_OPTIONAL_LOCKS=0 git ls-files --stage
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum
GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory
git hash-object <path>
GIT_OPTIONAL_LOCKS=0 git status --short --branch
rg "search term"
```

`GIT_OPTIONAL_LOCKS=0` is required for Git inspection but is not a byte-for-byte no-write guarantee: on a bridged, mounted, networked, virtualized, synchronized, or translated filesystem, `git status` and worktree `git diff` may refresh `.git/index` stat-cache metadata, a Git-metadata write even when the logical staged state is unchanged; on a native local filesystem they remain ordinary inspection. Prefer the logical commands for staged-content audits, treat raw `.git/index` checksums as observations rather than content identities, and report a transport limitation instead of working around it; it authorizes nothing.

Project-specific build, test, or lint commands should be documented here after the project defines them.

## Verification Steps

Before reporting completion:

1. Confirm the workspace, baseline, branch, and pre-existing changes.
2. Confirm changed files and review the exact diff.
3. Identify whether verification will write files, caches, lockfiles, snapshots, generated output, temporary probes, or durable environment state.
4. Treat verification with those side effects as state-changing and ask before running it unless the task already approved the exact action.
5. Run the smallest relevant approved verification command.
6. Label the result as official verification, substitute verification, or not verified.
7. Report temporary artifacts, cleanup state, exact Git state, and what remains unverified.
8. Update `PROJECT_STATUS.md` or `TASKS.md` when the current state changes.

## Approval Rules

Ask David before:

- Destructive commands.
- State-changing commands with durable project impact.
- Release-triggering commands, including deployment-branch pushes.
- Dependency installation.
- Spending beyond an explicitly approved task budget or cost boundary.
- Git initialization or reconfiguration.
- Staging.
- Commit.
- Remote creation or reconfiguration.
- Push.
- Deployment.
- Exact-target cleanup not already approved with the task.
- Large rewrites.
- Architecture changes.
- Security-sensitive changes.
- Secret-adjacent actions that use already-configured credentials without exposing their values.

Approval of a task or edit does not approve a later staging, commit, remote creation or reconfiguration, push, or deployment. Approval of one gate does not authorize another; one explicit approval may name several gates for one bounded task.

Before marking a task `Approved Complete`, record the approval date, exact approved action and scope, and verified outcome in `TASKS.md`, `DECISIONS.md`, or the project's canonical closure record. A chat approval authorizes only its stated action, and recording it does not broaden it.

No approval permits an agent to receive, reveal, copy, or modify an actual secret value. David manages secret values.

David makes final approval decisions.
