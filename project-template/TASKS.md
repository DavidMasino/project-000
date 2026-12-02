# Tasks

Track only current, active, and near-term tasks here.

Keep one block for the active task, using the full form unless David approves the compact routine option. Keep the near-term queue short. Move completed history to the project's established archive or task log instead of letting this file become a second source of truth.

## Compact Routine Task Option

David may approve this seven-field block for routine, low-risk, single-agent work. Use either the compact block or the full block for a task, never both.

### T000 - [ROUTINE TASK NAME]

- Status: `[STATUS]`
- Selection provenance, all eight facts: `[HUMAN APPROVER; WORKER ROLE; WORK SURFACE; ACTUAL MODEL IDENTIFIER AS REPORTED OR NOT EXPOSED; CAPABILITY CLASS (DETERMINISTIC / ROUTINE / STANDARD / HIGH-REASONING) AND WHETHER AN INDEPENDENT REVIEWER IS ASSIGNED; REASONING OR CONTEXT LEVEL OR NOT EXPOSED; TOOL AND ENVIRONMENT CAPABILITY; COST AND SPENDING AUTHORITY OR NONE]`
- Verified baseline and scope: `[CURRENT STATE + INCLUDED FILES OR ACTIONS]`
- Acceptance criteria: `[TESTABLE COMPLETION CONDITIONS]`
- Verification and evidence label: `[NAMED CHECKS + OFFICIAL VERIFICATION / SUBSTITUTE VERIFICATION / NOT VERIFIED]`
- Current Git state, all that apply: `[NO GIT / CLEAN / UNSTAGED / STAGED / COMMITTED / PUSHED / RELEASED]`
- Exact next gate: `[NEXT DECISION OR APPROVAL]`

If a compact task includes an approval-gated action, add the approval provenance and verified outcome before closure.

## Active Task

A task that involves Git initialization or reconfiguration, staging, commit, remote creation or reconfiguration, push, or deployment must use this full block, not the compact routine block.

### T001 - [TASK NAME]

- Status: Todo
- Primary builder: `[BUILDER]`
- Independent reviewer: `[REVIEWER OR NOT REQUIRED]`
- Additional declared roles: `[NONE / STRENGTHENER, CHALLENGER, SPECIALIST, OR OTHER DECLARED ROLE + ASSIGNED AGENT]`
- Role assignment basis: `[DEFAULT / DAVID-APPROVED EXCEPTION + REASON]`
- Human approver: David
- Worker role: `[ARCHITECT / HANDS-ON BUILDER / INDEPENDENT REVIEWER / STRENGTHENER / CHALLENGER / SPECIALIST]`
- Work surface: `[CLAUDE COWORK / CLAUDE CODE IN VS CODE / CODEX / OTHER DECLARED SURFACE]`
- Actual model identifier as reported by the surface: `[IDENTIFIER / NOT EXPOSED]`
- Capability class and independence: `[DETERMINISTIC / ROUTINE / STANDARD / HIGH-REASONING] + [INDEPENDENT REVIEWER ASSIGNED: YES / NO]`
- Reasoning or context level: `[LEVEL / NOT EXPOSED]`
- Tool and environment capability: `[NATIVE LOCAL / BRIDGED / CLOUD + RELEVANT LIMITS]`
- Cost and spending authority: `[APPROVED TASK BUDGET OR COST BOUNDARY / NONE]`
- Routing notes: `[NAMED ESCALATION OR DE-ESCALATION TRIGGER / NONE]`
- Reviewer and additional-role provenance: `[THE SAME EIGHT FACTS FOR EACH ADDITIONAL DECLARED WORKER / NOT REQUIRED]`
- Review round: 0
- Verified baseline: `[COMMIT / BRANCH / CURRENT STATE]`
- Scope boundary: `[FILES, SYSTEMS, AND ACTIONS INCLUDED]`
- Out of scope: `[EXPLICIT EXCLUSIONS]`
- Acceptance criteria: `[TESTABLE COMPLETION CONDITIONS]`
- Verification plan: `[OFFICIAL COMMANDS AND APPROVED BOUNDED CHECKS]`
- Verification requirement: `[OFFICIAL VERIFICATION / SUBSTITUTE VERIFICATION ACCEPTABLE / DOCUMENTATION-ONLY INSPECTION]`
- Evidence label achieved: `[OFFICIAL VERIFICATION / SUBSTITUTE VERIFICATION / NOT VERIFIED]`
- Temporary files or tools: None
- Cleanup required: No
- Findings closed this round: None
- Open findings: None
- Reviewer outcome: Pending
- Current Git state, report all that apply: `[NO GIT / CLEAN / UNSTAGED / STAGED / COMMITTED / PUSHED / RELEASED]`
- Approval provenance: `[NONE / DATE + EXACT ACTION AND SCOPE + WHERE DAVID APPROVED]`
- Approved-action outcome: `[NOT RUN / VERIFIED RESULT]`
- Git initialization approval: Not requested
- Staging approval: Not requested
- Commit approval: Not requested
- Remote-creation approval: Not requested
- Push approval: Not requested
- Deployment approval: Not requested
- Exact next gate: `[NEXT DECISION OR APPROVAL]`
- Notes: `[ONLY INFORMATION NEEDED TO CONTINUE THE TASK]`

## Near-Term Queue

- T002 - `[TASK]` - `[WHY IT IS NEXT OR WHAT BLOCKS IT]`

## Status Values

- Todo
- In Progress
- Pending Review
- Ready for David Approval
- Changes Requested
- Blocked
- Approved Complete

## Review Outcome Values

- Pending
- Accepted
- Changes Requested
- Not Required

## Evidence Labels

- Official verification: the named project toolchain or required command passed in the intended environment.
- Substitute verification: an alternate method passed with its limitation stated.
- Not verified: the check was not run or was blocked, with the remaining risk stated.

Documentation-only work earns official verification when the named inspection and consistency checks complete in the intended workspace. Otherwise use substitute verification or not verified and state the limitation.

Git states are command-derived facts and may coexist. Use `NO GIT` only when the workspace is not inside a Git repository.

Commit, push, and deployment approvals are recorded separately. Approval of one does not approve the next, and an approved action is not marked completed until its result is verified. Before task closure, preserve the exact approval and outcome in this file or the project's canonical decision or closure record.
