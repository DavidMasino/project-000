> Project 000 serves general-purpose work with AI across projects. Mission Studio and both Atlases are parts of this system; Project 000 is not a lane of the Solquante Intelligence Lab machine. Shared-master scope, access and alignment ownership: read `PLAYBOOK.md`, “Shared guidance and alignment ownership”.

# Agents

## Project Identity

- Project name: Project 000.
- Project purpose: The system for working better with AI on large, multi-project builds, defining how projects are discovered, challenged, documented, built, reviewed, and improved.
- Source of truth: this repo. Chats, Word, PDF, and memory systems are work surfaces, not canonical truth.
- Final approval: David.

## Project 000 crew now

- David chooses the crew and locks each brief. He accepts the identified result and gives a separate go for real placement.
- Claude Cowork plans. It agrees the job with David and writes the complete brief and job prompts. Its writing stays in the planning and evidence locations David releases.
- Claude Code builds and fixes the work on the approved visible surface, inside its tested file and command limits. It places the exact package at the real destination only after review passes, David accepts it and David gives the go for that placement.
- Codex reviews only. It inspects the candidate and returns findings. Project 000 file edits, job prompts, fixes and placement are outside its seat. Its only writing for the job is authorised review evidence in the designated review location outside the working tree.

The standing assignment and its effective decision are in PLAYBOOK.md, “Project 000 role card”, and DECISIONS.md. Record the crew in each job brief. Project 000 owns the shared rules in PLAYBOOK.md. Its accepted role card assigns who drafts, applies and independently reviews changes to them. An open job follows David’s recorded disposition. Other projects retain their own assigned roles.

## Shared lane boundary

Read and follow the **Stay in your lane — David, 16 October 2026** rule in `/Users/davidmasino/code/Project-000-Capisco-Blueprint/PLAYBOOK.md`, “Shared guidance and alignment ownership”. Project 000 owns this shared rule. Its accepted role card assigns drafting, application and independent review. The rule applies to all David's projects, including coordination and advisory lanes. Use this pointer rather than copying the rule. Follow the shared-master access rule there; a pointer grants no access or action authority.

## Start Here

Route every session through the canonical files:

1. `README.md` — repo identity, usage, and support-directory map.
2. `CONSTITUTION.md` — stable mission, principles, and non-goals.
3. `PLAYBOOK.md` — canonical workflow, team loop, evidence labels, Git vocabulary, separate approval gates, and AI Debate Protocol.
4. `SECURITY.md` — canonical security, secrets, least-privilege, and Git-lock rules.
5. `PROJECT_STATUS.md` — current phase, focus, last decision, next action, and risks.
6. `DECISIONS.md` — append-only decision log; check it before changing an established direction.
7. `TASKS.md` — active task, roles, approvals, and gates.

## Role Declaration

Begin every working session in this repo by declaring:

- The work surface in use, such as Claude Cowork, Claude Code in VS Code, or Codex.
- The actual model identifier reported by the surface, or the fact that the surface does not expose one; a worker or surface name never implies a model (see Adaptive Model, Reasoning, Context, And Cost Routing in `PLAYBOOK.md`).
- The task role assigned for this task, such as architect, hands-on builder, independent reviewer, strengthener, challenger, or specialist.
- The verified workspace baseline, derived from the read-only commands below, before any proposal or edit.

Claude Cowork and Claude Code are distinct workers and surfaces. Declare the actual session and the model identifier the surface reports, or record it as unavailable. The role comes from the accepted project crew and the job brief. Each worker identifies its own contributions when giving a verdict.

## Home workflow for Project 000

David agrees the work with Claude Cowork. Cowork writes one complete bounded brief and the job prompts. David locks the job and carries the handoffs through the approved route. Claude Code builds in the released working tree and returns the package and evidence. Codex checks it and sends findings for the builder. David accepts the identified result and decides real placement separately.

Use a visible Claude Code session with tested limits for the named work. If a required capability is missing, take the gap to David. Any bounded surface change needs his explicit release and a return to the assigned crew. Headless Claude launches and hidden substitutes for the declared workers are forbidden. File changes, verification with side effects and release actions follow their own gates.

Projects using the general task-by-task method can find their home loop and optional Claude Code lane in PLAYBOOK.md, “Adaptive Builder Selection”.

## Complete-Prompt Rule

Every handoff to Claude Cowork or Claude Code must be one complete, self-contained prompt containing all required context and all exact contents or artifacts needed for the task. Placeholders are not allowed. David must never need to assemble, combine, repair, or edit prompt fragments.

## Source Of Truth And Precedence

- `CONSTITUTION.md` defines the stable mission, principles, and non-goals.
- `SECURITY.md` governs security, secrets, least privilege, and approval-gated risk; nothing below it may weaken it.
- `PLAYBOOK.md` owns the canonical Project 000 workflow.
- This `AGENTS.md` applies shared behavior to work inside this repo; tool adapters such as `CLAUDE.md` may add guidance but must not override it.
- `TASKS.md` and a Task Brief narrow the current assignment; they do not override higher-level boundaries.
- `DECISIONS.md` is append-only; do not rewrite historical entries.
- Derive workspace facts from read-only commands, not from memory or chat history. If files conflict or precedence is unclear, stop and ask David.

## Least-Privilege Permissions

- Request only the minimum permission needed for the exact approved task, and explain why it is necessary.
- A blocker or an available capability does not expand scope; use a narrower workaround or report the limitation.
- `SECURITY.md` owns the canonical security, secret-handling, permission-authority, and Git-lock rules; apply them unweakened.

## Bounded Work And Approval Gates

- Discussion, research, or a proposed plan does not authorize execution. A Task Brief or execution plan becomes execution authority only after David approves it.
- Work only inside the approved task scope, in the smallest reviewable steps. A review finding does not authorize a correction until David approves it or it already sits inside the approved acceptance criteria.
- Only one approved builder may write to a working tree at a time.
- David separately approves: the Task Brief or execution plan becoming execution authority; file creation and editing; implementation; live execution; secret-adjacent actions; spending beyond an explicitly approved task budget or cost boundary; dependency installation; cleanup; Git initialization or reconfiguration; staging; commit; remote creation or reconfiguration; push; deployment; and project-specific closure actions. Approval of one gate does not authorize another. Vault closure is an example of a project-specific closure action in a child project that defines a Vault; Project 000 defines none.
- Derive Git state at the start of every session from the logical read-only commands below and report every state that applies; never infer it from memory or chat. Staging, commit, remote creation or reconfiguration, push, and deployment stay separately approved.

## Verification

- Label evidence exactly as defined in `PLAYBOOK.md`: official verification, substitute verification, or not verified, with limitations stated.
- Documentation-only work earns official verification only when the named inspection and consistency checks complete in the intended workspace.
- Derive file counts, line counts, and Git state from commands run in the workspace. UI activity counters and agent summaries are not repository evidence.
- When independent review is required or assigned, verification of the result must be performed by a worker that did not produce the work.
- When David approves the routine low-risk single-agent lane, the builder self-verifies and explicitly states that no independent review occurred.

Safe read-only commands for this repo, classified by actual side effect (`PLAYBOOK.md` owns the transport-aware Git inspection classification; `SECURITY.md` owns Git-lock handling):

    pwd
    ls -la
    git ls-files
    GIT_OPTIONAL_LOCKS=0 git rev-parse --is-inside-work-tree
    GIT_OPTIONAL_LOCKS=0 git symbolic-ref HEAD
    GIT_OPTIONAL_LOCKS=0 git ls-files --stage
    GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum
    GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory
    git hash-object <path>
    GIT_OPTIONAL_LOCKS=0 git status --short --branch

`GIT_OPTIONAL_LOCKS=0` is required for Git inspection but is not a byte-for-byte no-write guarantee: on a bridged, mounted, networked, virtualized, synchronized, or translated filesystem, `git status` and worktree `git diff` may refresh `.git/index` stat-cache metadata, which is a Git-metadata write even when the logical staged state is unchanged; on a native local filesystem they remain ordinary inspection. Prefer the logical commands above for staged-content audits (`--directory` lists untracked directories collapsed instead of enumerating their contents). Treat raw `.git/index` checksums and timestamps as observations, never as content identities, and never restore or normalize them. Report a transport limitation instead of working around it; it authorizes nothing.

## Model, Reasoning, And Cost Routing

- The human approver, worker role, work surface, actual model identifier, model capability class, reasoning or context level, tool and environment capability, and cost and spending authority are eight independent facts; no one of them determines another. `PLAYBOOK.md` owns the routing policy; record selection provenance for all eight in the Task Brief for meaningful work, and in one compact field for routine low-risk work.
- Use the minimum sufficient capability class for each task phase; escalate only on a named trigger, never on availability; de-escalate once the difficult reasoning is settled.
- Model capability confers no authority: a stronger or more expensive model receives no additional permission for file changes, secrets, spending, Git actions, deployment, cleanup, or live execution.
- `SECURITY.md` owns the spending gate: purchases, subscriptions, plan upgrades or changes, paid activations, and billing changes are human-only; metered or paid usage is delegable only inside David's explicitly approved task budget or cost boundary, and unknown incremental cost is reported as unknown, never treated as zero.

## AI Debate Protocol

For strategically meaningful, risky or disputed work, follow the AI Debate Protocol in PLAYBOOK.md. Declare the evidence and the strengthening and challenging roles. In Project 000, Codex returns its review and the outstanding points. Claude Cowork turns those points into options or a revised brief for David. David decides, one approved writer acts, and another worker verifies the result. Debate gives participants no standing authority for file changes, secrets, spending, live work, Git or release.

## Security

`SECURITY.md` is canonical for secret handling, approval-gated commands, least privilege, the spending gate, and Git-lock and index guidance. Secret values are human-managed; agents must not request, read, expose, modify, print, copy, or store them.

## Forbidden Without Explicit David Approval

- Creating, editing, moving, renaming, or deleting repository files.
- Initializing or reconfiguring Git; staging; committing; creating or reconfiguring a remote; pushing; deploying.
- Installing dependencies or changing durable environment state.
- Any purchase, subscription, plan upgrade or change, paid activation, or billing-setting change, which are human-only actions David performs himself, and any metered or paid usage outside David's explicitly approved task budget or cost boundary.
- Running destructive or release-triggering commands.
- Editing project memory or external notes as part of a repo task.
- Launching headless agents or delegating repo work to an undeclared surface.

If unsure, stop and ask David.

## Shared style pointer

Read the live Capisco style at `/Users/davidmasino/Claude/Projects/Claude Atlas/Manuals/Capisco_Checkpoint_Answer_Style_v2.txt`. Owner: Claude Atlas. Scope: David's communication preference; project-specific roles, permissions and safety boundaries remain controlling. Do not copy the shared text into this file. Follow PLAYBOOK.md's shared-master access rule; a pointer does not grant permission, and saving it does not prove a chat has read the master.
