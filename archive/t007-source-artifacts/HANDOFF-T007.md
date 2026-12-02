# PROPOSED HANDOFF — T007: apply and restage the P000-0019 candidate v3 (Project 000)

Status: PROPOSED (candidate v3; prepared 2026-09-05, corrected 2026-09-06 by Claude Cowork, correction drafter and self-verifier; model identifier reported by the surface `claude-fable-5-1`). This document confers no authority. It becomes executable only when David separately and distinctly approves the application of exactly this frozen candidate, any narrowly scoped native permission repair, and the restaging, naming the candidate's identities and the worker. Substantive acceptance of P000-0019 is a distinct decision, documented only by a separately approved appended acceptance record in `DECISIONS.md` identifying P000-0019, the actual acceptance date and message, and the exact approved packet; no existing decision-log heading, status line, or earlier text is rewritten. Independent Codex review of this handoff was pending at its correction; it must be the reviewed handoff that David approves.

## Part A — Roles, lane, and boundaries

- Proposed worker: Claude Code in VS Code on David's Mac, as a temporary native execution lane. This is a David-approved role deviation from the Claude Cowork default, not a new default, and it is unapproved until David names it. Reason: native macOS permission evidence cannot be observed through the Claude Cowork desktop bridge (the bridge presents normalized modes), and the 2026-09-01 bridge write left four files at native 0600 and required a separately approved native permission repair, while the acceptance criteria require native 0644 on the eleven written files. Claude Cowork's byte-level content verification through the bridge is demonstrated and is not the limitation. Alternative David may choose instead: Claude Cowork writes through the bridge, followed by a separately approved native mode check and, if needed, a separately approved native repair by another lane; that alternative needs its own handoff, and this document is written only for the proposed native lane.
- Declare before beginning, all eight facts: human approver (David); worker role (approved writer for T007); work surface; actual model identifier as reported by the surface, or that it is not exposed; capability class (this is deterministic work: exact writes and fixed commands; a routine or deterministic class is sufficient) and that no independent reviewer sits inside the execution; reasoning or context level or not exposed; tool and environment capability (native local macOS filesystem, host Git); cost and spending authority (ordinary plan use; no spend beyond it).
- Authorization to quote: at the top of the execution receipt, quote David's approval verbatim with its date. If it does not contain distinct approvals for the application, for the narrowly scoped native permission repair (limited to `chmod 644` on exactly the eleven paths, to be run only if Step 3 finds a written file not at native 644), and for the restaging, naming this candidate's manifest SHA-256 `a602793886892299b6e55557f9d3d160885d5efe2fcc7d941287f0469a0c209f` and fingerprint `1967945574 1250`, the eleven paths, and the worker, stop before Step 1. David's substantive acceptance of P000-0019 is a distinct decision recorded by its own appended acceptance record; this handoff neither records nor requires it.
- Distinct actions, none implied by another: (1) the write of the eleven files; (2) a native permission repair on exactly those eleven paths, only if David's approval explicitly named it and only if Step 3 finds a written file not at native 644; (3) `git add` of exactly those eleven paths; (4) independent verification by a worker that did not execute this handoff, against the frozen target, outside this handoff; (5) the baseline commit, outside this handoff and under its own approval (T005). Substantive acceptance of P000-0019 is documented separately by its appended acceptance record.
- Canonical workspace: `/Users/davidmasino/code/Project-000-Capisco-Blueprint` (no trailing colon). Use no other folder.
- Forbidden: any command not listed; `git add -A`, `git add .`, `git add -u`, `git add -p`; `git commit`; `git reset`, `git checkout`, `git restore`, `git stash`, `git clean`, `git rm`, `git mv`; any remote command other than the read-only `GIT_OPTIONAL_LOCKS=0 git remote` check listed in Steps 1 and 5 (remote creation, deletion, reconfiguration, fetch, pull, and push remain forbidden); any tag or config command; deleting or renaming anything; touching the seven other tracked files (`.gitignore`, `CONSTITUTION.md`, `project-template/.gitignore`, `project-template/CLAUDE.md`, `project-template/DECISIONS.md`, `project-template/PROJECT_STATUS.md`, `project-template/README.md`); entering or enumerating `_to_delete/`, `archive/`, `exports/`, or `reviews/`; inspecting or changing `refs/codex/`; worktree `git diff`; dependency installation; memory, note, or checkpoint writes; cleanup; secrets; spending. If `.git/index.lock` appears at any point after Step 1, stop and report; never delete it.
- Stop rule: on any mismatch with an expected value, any error other than the expected conditions marked below, or any unexpected untracked path, stop immediately, run nothing further, and return the exact observation. Do not repair anything.
- Expected conditions that are not errors: `.git/index.lock` absent (a non-zero exit from `ls`); `HEAD` unborn (`git rev-parse --verify --quiet HEAD` prints nothing and exits 1); the four untracked directories `_to_delete/`, `archive/`, `exports/`, `reviews/` listed collapsed; `GIT_OPTIONAL_LOCKS=0 git remote` printing nothing and exiting 0 (no configured remote). Any remote name in that output, or a non-zero exit from it, is a mismatch: stop without configuring or removing anything.

## Part B — Steps

### Step 1 — Preflight (logical inspection only; no worktree diff)

```bash
cd /Users/davidmasino/code/Project-000-Capisco-Blueprint && pwd
GIT_OPTIONAL_LOCKS=0 git rev-parse --is-inside-work-tree
GIT_OPTIONAL_LOCKS=0 git symbolic-ref HEAD
GIT_OPTIONAL_LOCKS=0 git rev-parse --verify --quiet HEAD; echo "exit=$?"
ls -la .git/index.lock; echo "exit=$?"
GIT_OPTIONAL_LOCKS=0 git ls-files --stage
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | shasum -a 256
GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory
GIT_OPTIONAL_LOCKS=0 git remote
echo "exit=$?"
git ls-files | while read -r f; do printf '%s  %s\n' "$(git hash-object "$f")" "$f"; done
stat -f '%Lp %N' .gitignore AGENTS.md CLAUDE.md CONSTITUTION.md DECISIONS.md PLAYBOOK.md PROJECT_STATUS.md README.md SECURITY.md TASKS.md project-template/.gitignore project-template/AGENTS.md project-template/CLAUDE.md project-template/DECISIONS.md project-template/PROJECT_STATUS.md project-template/README.md project-template/SECURITY.md project-template/TASKS.md
```

Expected: the canonical path; `true`; `refs/heads/main`; no hash and `exit=1` (unborn, expected); `No such file or directory` with a non-zero exit (absent lock, expected); the 18-line Table P manifest exactly; `1418597980 1250`; `69a79ee6bf3c6a995cb840923d9ea9427334238e0bbe64582fb7507d49ccb2f1`; exactly the four lines `_to_delete/`, `archive/`, `exports/`, `reviews/`; from `git remote`, no output and `exit=0` (any configured remote or command failure is a mismatch: stop without configuring or removing anything); the 18 Table P blobs; `644` for all 18 files. Stop on any difference.

Table P — current manifest (`git ls-files --stage`; `cksum` `1418597980 1250`; SHA-256 `69a79ee6bf3c6a995cb840923d9ea9427334238e0bbe64582fb7507d49ccb2f1`), whose blob column must also equal the `git hash-object` output for the 18 working files:

```
100644 2ffb60995ae8736d99203aa739e0e1a7c765b782 0	.gitignore
100644 6ed478fb6e662aee2cd5e721a21c72d3a6a9c5f6 0	AGENTS.md
100644 e6b88ef19d687c059a47aa4ea87a012c25697f4a 0	CLAUDE.md
100644 c3d4d8f21f47aa12274f372594b411246461b7cc 0	CONSTITUTION.md
100644 bbdecf270f690a4e4bd13608337e033429c0e22c 0	DECISIONS.md
100644 7bed3e8af26b5c87d9d0b3067415ac584d0129c3 0	PLAYBOOK.md
100644 705598f0ad8a1f4941546704e69b12d3e25c38a4 0	PROJECT_STATUS.md
100644 34e55577bc0c73fc5973f9ad166e5f069d33eb1a 0	README.md
100644 d544cb3ed23bed2a4520161ee3e9a27b75a0f5bb 0	SECURITY.md
100644 20a7df82c392ba9fa66c40a9c7ee8c35697976d7 0	TASKS.md
100644 2ffb60995ae8736d99203aa739e0e1a7c765b782 0	project-template/.gitignore
100644 71264644f4b342ac83176fbea058b160e02f591b 0	project-template/AGENTS.md
100644 e5f99e3042165343ec84e82207c16b2a5d0a5f86 0	project-template/CLAUDE.md
100644 39ec4406806b3c8f47acefd85a911e957eee625e 0	project-template/DECISIONS.md
100644 66aeddcc4bdc445bbdffe8378456be7a2029c34f 0	project-template/PROJECT_STATUS.md
100644 6484d13db767663d32dfe751b55bad9905e304e3 0	project-template/README.md
100644 bbedde293e61f648306ed9f78b4b8de9262a728e 0	project-template/SECURITY.md
100644 54e4e066d59dc3c7baf9f142f74a85e5bd2e7a17 0	project-template/TASKS.md
```

### Step 2 — Write the eleven files

Replace each file's entire content with exactly the text between its fence lines in Part C: UTF-8, LF line endings, no BOM, no trailing spaces, exactly one newline at the end of the file. Create nothing else.

### Step 3 — Verify the writes and the native modes (read-only)

```bash
for f in README.md PROJECT_STATUS.md TASKS.md DECISIONS.md AGENTS.md PLAYBOOK.md SECURITY.md CLAUDE.md project-template/AGENTS.md project-template/SECURITY.md project-template/TASKS.md; do printf '%s  %s\n' "$(git hash-object "$f")" "$f"; done
stat -f '%Lp %N' README.md PROJECT_STATUS.md TASKS.md DECISIONS.md AGENTS.md PLAYBOOK.md SECURITY.md CLAUDE.md project-template/AGENTS.md project-template/SECURITY.md project-template/TASKS.md
```

Expected: the eleven Table N blobs exactly; `644` for all eleven. If any blob differs, stop before Step 4. Native mode 0644 is a required acceptance condition, not a reporting item: if the `stat` check cannot be performed, record the condition as Not verified, stop before Step 4, and report; the gate then stays pending until David's explicit, separately recorded disposition accepts substitute evidence or alters the requirement — a limitation report alone is not a pass. If the check runs and any mode is not `644`: stop and report, unless David's approval explicitly named the narrowly scoped native permission repair for exactly these eleven paths; only then run the Mac form without `--`:

```bash
chmod 644 README.md PROJECT_STATUS.md TASKS.md DECISIONS.md AGENTS.md PLAYBOOK.md SECURITY.md CLAUDE.md project-template/AGENTS.md project-template/SECURITY.md project-template/TASKS.md
```

and re-run the `stat` line; report the change and the affected paths in the receipt.

Table N — expected blobs after Part C:

```
9c00aeea55439b2a8648b62b5f15b1d489bcb222  README.md
517571d4702586081273ca2fcdf6a5251820bcf0  PROJECT_STATUS.md
2af28f452859ac5f2c156e4296b40e59564d58e1  TASKS.md
4f3e40c22215e9fb50079985f0f8a39e286fd960  DECISIONS.md
60126522e88cda3fc463d9af480e6820cf909aff  AGENTS.md
2f6a956e2dc4ec982350f8605bad1529a3e9802f  PLAYBOOK.md
3804b56f566d94ca9cd622a2b4639e706ab5f878  SECURITY.md
ef18619872ada1c72da483967d937cf91def5a82  CLAUDE.md
cf1ff9c2d7d32e3e5268e2e00ed6628e62d36ef5  project-template/AGENTS.md
1a85a37d355662bda6f5a09afc5738b55e8be0a3  project-template/SECURITY.md
2a577e34cbef8f4df452c5d485affe15c667a57a  project-template/TASKS.md
```

### Step 4 — Restage exactly the eleven paths (the only index-writing command)

```bash
git add README.md PROJECT_STATUS.md TASKS.md DECISIONS.md AGENTS.md PLAYBOOK.md SECURITY.md CLAUDE.md project-template/AGENTS.md project-template/SECURITY.md project-template/TASKS.md
```

### Step 5 — Post-check (logical inspection only)

```bash
GIT_OPTIONAL_LOCKS=0 git ls-files --stage
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum
GIT_OPTIONAL_LOCKS=0 git ls-files --stage | shasum -a 256
GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory
GIT_OPTIONAL_LOCKS=0 git remote
echo "exit=$?"
git ls-files | while read -r f; do printf '%s  %s\n' "$(git hash-object "$f")" "$f"; done
GIT_OPTIONAL_LOCKS=0 git diff --cached --check; echo "exit=$?"
GIT_OPTIONAL_LOCKS=0 git symbolic-ref HEAD
GIT_OPTIONAL_LOCKS=0 git rev-parse --verify --quiet HEAD; echo "exit=$?"
ls -la .git/index.lock; echo "exit=$?"
```

Expected: Table M exactly; `1967945574 1250`; `a602793886892299b6e55557f9d3d160885d5efe2fcc7d941287f0469a0c209f`; the same four untracked directories; from `git remote`, no output and `exit=0` (any configured remote or command failure is a mismatch: stop without configuring or removing anything); the 18 frozen blobs (Table M column 2); from the staged whitespace check, no output and `exit=0`; `refs/heads/main`; `exit=1` (still unborn, expected); lock absent (expected).

Table M — frozen expected manifest (format: `git ls-files --stage` output, one entry per line: mode, space, blob SHA-1, space, stage, TAB, path, LF; 18 lines in Git index order; UTF-8; no extra trailing newline). Its `cksum` is `1967945574 1250` and its SHA-256 is `a602793886892299b6e55557f9d3d160885d5efe2fcc7d941287f0469a0c209f`.

```
100644 2ffb60995ae8736d99203aa739e0e1a7c765b782 0	.gitignore
100644 60126522e88cda3fc463d9af480e6820cf909aff 0	AGENTS.md
100644 ef18619872ada1c72da483967d937cf91def5a82 0	CLAUDE.md
100644 c3d4d8f21f47aa12274f372594b411246461b7cc 0	CONSTITUTION.md
100644 4f3e40c22215e9fb50079985f0f8a39e286fd960 0	DECISIONS.md
100644 2f6a956e2dc4ec982350f8605bad1529a3e9802f 0	PLAYBOOK.md
100644 517571d4702586081273ca2fcdf6a5251820bcf0 0	PROJECT_STATUS.md
100644 9c00aeea55439b2a8648b62b5f15b1d489bcb222 0	README.md
100644 3804b56f566d94ca9cd622a2b4639e706ab5f878 0	SECURITY.md
100644 2af28f452859ac5f2c156e4296b40e59564d58e1 0	TASKS.md
100644 2ffb60995ae8736d99203aa739e0e1a7c765b782 0	project-template/.gitignore
100644 cf1ff9c2d7d32e3e5268e2e00ed6628e62d36ef5 0	project-template/AGENTS.md
100644 e5f99e3042165343ec84e82207c16b2a5d0a5f86 0	project-template/CLAUDE.md
100644 39ec4406806b3c8f47acefd85a911e957eee625e 0	project-template/DECISIONS.md
100644 66aeddcc4bdc445bbdffe8378456be7a2029c34f 0	project-template/PROJECT_STATUS.md
100644 6484d13db767663d32dfe751b55bad9905e304e3 0	project-template/README.md
100644 1a85a37d355662bda6f5a09afc5738b55e8be0a3 0	project-template/SECURITY.md
100644 2a577e34cbef8f4df452c5d485affe15c667a57a 0	project-template/TASKS.md
```

### Step 6 — Execution receipt (return to the home workflow; nothing else)

1. The eight-fact declaration. 2. David's approval quoted verbatim with date. 3. Step 1 outputs verbatim, including the `git remote` output and exit code. 4. Step 3 outputs verbatim: the eleven blobs, the native modes with the label Official verification when the `stat` check ran and every mode was 644, or Not verified when the check could not be performed (then the gate is pending, not passed), and any permission repair with its exact paths. 5. The exact `git add` command run. 6. Step 5 outputs verbatim, including the `git remote` output and exit code. 7. Evidence label for the whole execution: Official verification, documentation-only inspection and read-only Git commands in the intended native workspace, self-verified; no independent review performed. 8. Git state, all that apply: Staged, 18 entries on unborn `main`; no commit; four untracked directories; "no configured remote" only if the `GIT_OPTIONAL_LOCKS=0 git remote` checks in Steps 1 and 5 both printed nothing and exited 0. 9. The sentence: "No commit, remote creation, deletion, or reconfiguration, fetch, pull, push, deployment, cleanup, secret action, spending, dependency installation, or memory update was performed or is authorized by this task." 10. Any deviation, limitation, or observed side effect, attributed and dated. 11. The statement that this receipt documents the execution only and records no acceptance of P000-0019, which is documented by its own separately approved appended acceptance record.

## Part D — After this handoff (not part of it)

Independent verification by a worker that did not execute T007 compares the repository with the frozen target above, not with the receipt: all 18 paths, modes and stages, blob identities, the full manifest identity (`1967945574 1250`, `a602793886892299b6e55557f9d3d160885d5efe2fcc7d941287f0469a0c209f`), working-file equality, preservation of the seven untouched entries, no configured remote per a passed `GIT_OPTIONAL_LOCKS=0 git remote` check, native permissions verified natively — or labelled Not verified, in which case that acceptance condition stays pending until David's explicit, separately recorded disposition accepts substitute evidence or alters the requirement — and consistency with the approved text and the finding dispositions in `TASKS.md`. Any substantive change after review is a changed candidate requiring renewed review. Any acceptance of P000-0019 is documented by a separately approved appended acceptance record in `DECISIONS.md`; no existing heading, status line, or earlier text is rewritten. The baseline commit (T005) is a separate later gate with its own approval; no commit prompt is part of this packet.

## Part C — The eleven candidate files (exact contents)

### README.md

Expected blob: `9c00aeea55439b2a8648b62b5f15b1d489bcb222` — replace the entire file with exactly the following (final newline included):

````text
# Project 000 — Capisco Labs Blueprint

Motto: Build systems that build better systems.

Project 000 is the parent operating blueprint for Capisco Labs. It defines how projects are discovered, challenged, documented, built, reviewed, and improved by a coordinated human + AI team.

This workspace is the canonical working source for the Capisco Labs operating method. Current phase, acceptance status, open risks, and the next action live in `PROJECT_STATUS.md`; approved decisions live in `DECISIONS.md`; the active task and its gates live in `TASKS.md`; Git state is derived from the logical read-only commands in `AGENTS.md` at the start of each session rather than recorded here. Chats can be fast and flexible, Word and PDF can be useful for review, and future knowledge systems can organize learning across projects, but this workspace is where the working rules live.

## What This Repo Is For

- Preserve the full vision while keeping the first operating kernel small.
- Standardize the minimum files every serious Capisco Labs project should have.
- Make the AI team model explicit enough that each agent knows its role.
- Give new projects a reusable starting structure without forcing every project to look identical.
- Capture decisions, risks, status, and security rules in reviewable Markdown.

## How To Use This Repo

1. Read `CONSTITUTION.md` first to understand the stable foundation.
2. Use `PLAYBOOK.md` to run the Capisco Labs project workflow.
3. Use `project-template/` when starting a child project.
4. Keep project-specific truth inside each project repo.
5. Return important lessons from real projects back into Project 000 through decisions and playbook updates.

## Support Directories

- `project-template/`: Standard starting files for child projects.
- `reviews/claude/`, `reviews/chatgpt/`, and `reviews/codex/`: Approved review artifacts worth preserving by reviewer surface.
- `exports/word/` and `exports/pdf/`: Non-canonical review or presentation exports.
- `archive/word-overviews/`: Historical overview artifacts that no longer carry current operating truth.

Support directories are used only when an approved artifact belongs there. Empty directories do not need placeholder files merely to survive a future Git baseline.

Project 000 should stay small enough to use daily and strong enough to guide many future projects.
````

### PROJECT_STATUS.md

Expected blob: `517571d4702586081273ca2fcdf6a5251820bcf0` — replace the entire file with exactly the following (final newline included):

````text
# Project Status

## Current Phase

Pre-activation as of this text's preparation (2026-09-05, corrected 2026-09-06). Operating kernel v0.4.2 was accepted by David on 2026-08-05 (P000-0015, P000-0016, and P000-0017, prepared for late recording in `DECISIONS.md` with their recovered acceptance evidence). The documentation that applies P000-0016 and P000-0017 is carried by the P000-0019 candidate texts, of which this file is one; whether that candidate has been applied, restaged, independently verified, or committed after its preparation is established by the T007 and T005 receipts and by the logical Git commands in `AGENTS.md`, not by this text. Activation completes when the baseline commit is separately approved, executed, and independently verified, and its occurrence is likewise established by receipts and `git log`, not here.

## Current Focus

As of preparation (2026-09-05, corrected 2026-09-06): the P000-0019 reconciliation packet — independent Codex review of the corrected candidate, David's decision on its acceptance and application, execution under separate approvals, independent verification of the resulting staged state against the frozen manifest, and then David's separate baseline-commit decision (T005).

## Last Decision

Latest accepted decision chronologically: P000-0018 (2026-08-31), whose unresolved-provenance statements were accurate as of that date and are updated by the recovered T004 evidence recorded under P000-0019. P000-0015, P000-0016, and P000-0017 were accepted earlier, on 2026-08-05, and are prepared for late recording in this candidate. P000-0019 remains proposed at preparation on 2026-09-05; any acceptance is documented by its own appended acceptance record.

## Next Action

As of preparation (2026-09-05, corrected 2026-09-06): independent Codex review of the corrected P000-0019 packet; then David's distinct decisions on substantive acceptance, application, any narrowly scoped native permission repair, and restaging, naming the frozen candidate identities and the worker; then execution by that worker, independent verification against the frozen manifest, and David's separate baseline-commit decision.

## Approval And Acceptance Status

- Git initialization: separately approved, executed on 2026-07-24, and independently verified (P000-0014).
- Original staging (T004): proposed by Codex and approved by David on 2026-07-25, executed by the temporarily assigned Claude Code lane, receipt returned 2026-07-26, independently accepted by Codex on 2026-07-26, and substantively accepted as P000-0015 on 2026-08-05; the recovered chain is recorded under P000-0019 and in `TASKS.md`.
- T006 reconciliation: the four candidate texts were applied by Claude Cowork on 2026-09-01; native modes were repaired to 0644 under David's separate approval on 2026-09-01 (self-verified by Codex); restaging was separately approved and completed on 2026-09-01 (self-verified by Codex; fingerprint `1418597980 1250`); Claude Cowork independently verified the staged contents on 2026-09-03 with the limitations recorded in `TASKS.md`.
- P000-0019 packet (T007): candidate prepared 2026-09-05 and corrected 2026-09-06; as of that correction it was not accepted, not applied, not restaged, and not independently verified. Any later acceptance, application, restaging, or verification is established by its own appended acceptance record or receipt, not by this line.
- Baseline commit (T005): not approved as of preparation (2026-09-05, corrected 2026-09-06); its remaining conditions and the individual dispositions of its findings are recorded in `TASKS.md`.
- Formal child-project adoption: pending activation.

## Open Risks

- The P000-0016 and P000-0017 documentation application is carried by the P000-0019 candidate; if the candidate is not applied, live reusable role wording keeps binding the primary worker to a named model and the safe-command lists keep lacking the transport qualification.
- Tool-managed refs under `refs/codex/` have been observed in `.git`; their inspection and disposition are open questions for a separately approved task, and nothing about them is automatic.
- `_to_delete/` remains untracked and unignored; its disposition is a separate question.
- Files written through the Claude Cowork desktop bridge on 2026-09-01 landed with native mode 0600 and needed a separately approved repair; Claude Cowork cannot observe native modes through the bridge, although its byte-level content verification through the bridge is demonstrated. This is an observed behaviour of that write path, not a rule about every write. A required native mode remains an acceptance condition: it is met only by a native check, and when that check cannot be performed the condition is labelled Not verified and the gate stays pending until David's explicit, separately recorded disposition.
- The kernel and its separate approval gates are untested against real work; a first child-project adoption remains a proposal until David approves a task.
- `project-template/` has not been used by any child project; adoption must map equivalent files in the child `README.md` instead of creating duplicate truth.
- Cross-tool skill packaging remains deferred until a real repeated workflow justifies a skill and each target tool's discovery convention is verified.

Git state is derived at the start of each session from the logical read-only commands in `AGENTS.md`; it is not recorded here.
````

### TASKS.md

Expected blob: `2af28f452859ac5f2c156e4296b40e59564d58e1` — replace the entire file with exactly the following (final newline included):

````text
# Tasks

Track only current, active, and near-term Project 000 work here. `DECISIONS.md` records approved decisions and `PROJECT_STATUS.md` records phase and risks; this file must not become a second source of truth. Closed records below keep only the evidence references needed to understand the current gates.

## Active Task

### T007 - Apply the P000-0019 reconciliation packet

- Status: Pending Review as of preparation (2026-09-05, corrected 2026-09-06). Candidate prepared on 2026-09-05 after Codex's changes-requested review of the 2026-09-04 draft and corrected on 2026-09-06 after Codex's review of that candidate; at that correction it awaited independent Codex review and David's decisions. This file is one of the candidate texts: its presence in the working tree, in the index, or in a commit after its preparation is established only by the T007 receipts and the logical Git commands in `AGENTS.md`, never by this text.
- Proposal architect: Codex
- Correction drafter and self-verifier: Claude Cowork
- Independent reviewer of the candidate: Codex
- Approval authority: David
- Selection provenance for the drafting, all eight facts: human approver David; worker role correction drafter and self-verifier; work surface Claude Cowork; actual model identifier reported by the surface `claude-fable-5-1`; capability class high-reasoning, no independent reviewer inside the drafting; reasoning or context level not exposed by the surface; tool and environment capability cloud sandbox with bridged read-only access to the canonical folder, native modes not observable; cost and spending authority ordinary plan use only, no additional spend.
- Approval provenance: David approved the drafting (2026-09-04) and its corrections (2026-09-05 and 2026-09-06) as read-only, draft-only work. None of those approvals covers acceptance of P000-0019, application, permission changes, restaging, verification, or commit; any later acceptance of P000-0019 is documented by a separately approved appended acceptance record in `DECISIONS.md`, and no existing heading, status line, or earlier text is rewritten.
- Scope boundary: replace exactly `README.md`, `PROJECT_STATUS.md`, `TASKS.md`, `DECISIONS.md`, `AGENTS.md`, `PLAYBOOK.md`, `SECURITY.md`, `CLAUDE.md`, `project-template/AGENTS.md`, `project-template/SECURITY.md`, and `project-template/TASKS.md` with the frozen candidate contents; the other seven tracked files stay byte-identical.
- Proposed execution lane, an unapproved role deviation and not a new default: Claude Code in VS Code as a temporary native lane, because native macOS permission evidence cannot be observed through the Claude Cowork bridge and the 2026-09-01 bridge write needed a separately approved native permission repair; Claude Cowork's byte-level content verification through the bridge is demonstrated and is not the limitation. David may instead keep Claude Cowork as the writer with a separately approved native mode check by another lane.
- Gates, each separate and none granted as of preparation (2026-09-05, corrected 2026-09-06): David's substantive acceptance of P000-0019, documented by its own appended acceptance record; David's approval of the application naming the frozen candidate identities and the worker; the write; any narrowly scoped native permission repair it needs, with exact paths; restaging of exactly the eleven paths; independent verification against the frozen 18-entry manifest; the baseline commit (T005).
- Out of scope: the other seven tracked files; `.git` beyond the approved restaging; commit; remote creation or reconfiguration; fetch; pull; push; deployment; secret actions; spending; dependency installation; memory updates; cleanup; `_to_delete/`; `refs/codex/`.
- Acceptance criteria for the future execution: all 18 exact paths staged at stage 0 with Git mode 100644; every blob identity equal to the frozen manifest; full manifest identity, fingerprint and SHA-256, equal to the frozen values; every working file equal to its staged blob; the seven untouched entries unchanged; no configured remote, established only by a passed `GIT_OPTIONAL_LOCKS=0 git remote` check; native mode 0644 on the eleven written files, verified natively — if that check cannot be performed, the condition is labelled Not verified and this gate stays pending until David's explicit, separately recorded disposition accepts substitute evidence or alters the requirement, and a limitation report alone is not a pass; consistency with the reviewed text and the finding dispositions below.
- Exact next gate, as of preparation (2026-09-05, corrected 2026-09-06): independent Codex review of the corrected candidate, then David's distinct decisions on acceptance, application, any scoped permission repair, and restaging.

## Next Gate

### T005 - Baseline commit

- Status: Blocked as of preparation (2026-09-05, corrected 2026-09-06)
- Independent verifier: a worker that did not execute T007
- Approval authority: David
- Remaining conditions, each separate, none granted:
  - T007 is approved, applied, and restaged, with its execution receipt returned.
  - Independent verification, by a worker that did not execute T007, compares the result with the frozen, reviewed, David-approved target rather than with the writer's receipt alone: all 18 exact paths, all modes and stages, all expected blob identities, the full manifest identity, working-file equality, preservation of the seven untouched files, no configured remote per a passed `GIT_OPTIONAL_LOCKS=0 git remote` check, required native permissions verified natively — or labelled Not verified, in which case this condition stays pending until David's explicit, separately recorded disposition — and consistency with the approved text. Any substantive change after review is a changed candidate that needs renewed review, and a prior verification of different staged contents cannot satisfy this condition.
  - David separately approves the exact baseline commit, naming the verified fingerprint.
- Finding 1, approval placeholders and historical binding accuracy: historical binding is resolved by the recovered evidence (P000-0015 through P000-0017 bound to David's 2026-08-05 acceptance; the T004 chain bound to its 2026-07-25 approval, 2026-07-26 receipt, and 2026-07-26 Codex acceptance); the corrected candidate is intended to carry no insertion tokens, unresolved dates, or alternative-writer placeholders, which Codex's independent review must confirm.
- Finding 2, separation of write, restaging, spending, and later permissions: resolved for the September record by the recovered receipts (write 2026-09-01; native repair approved 2026-09-01T03:49:13.882Z; restaging approved separately 2026-09-01T03:51:15.692Z); addressed for the future by the spending gate in `SECURITY.md` and by the T007 gate list, subject to independent review; pending until an execution keeps the write, any permission change, the restaging, the verification, and the commit as distinct approved actions.
- Finding 3, review coverage of the final execution handoff: the 2026-09-04 handoff was reviewed by Codex and returned with changes requested; the corrected handoff in the P000-0019 packet awaited Codex's independent review as of preparation (2026-09-05, corrected 2026-09-06); pending until the frozen handoff that David approves is the one Codex reviewed.
- Out of scope: remote creation or reconfiguration, fetch, pull, push, deployment, cleanup, secret actions, spending, dependency installation, memory updates, any file change.
- Notes: Remote creation and push are later independent gates and are not required for activation.

## Near-Term Queue

- None approved. Proposals under discussion, including a first child-project adoption trial and the disposition of `refs/codex/` and `_to_delete/`, stay outside this file until David approves a task.

## Closed

- T006 - Reconcile reported state with the observed staged repository (P000-0018): Codex reviewed the candidate texts; David approved their application; Claude Cowork applied `README.md`, `PROJECT_STATUS.md`, `TASKS.md`, and `DECISIONS.md` on 2026-09-01 (write receipt 5337 bytes, SHA-256 `2355dac8dc4424a14fc1ac71b91caea8a1b001c501c9ae9d8b49f48f90bd0cbc`); Codex checked the written contents; David approved a separate native permission repair at 2026-09-01T03:49:13.882Z, and Codex reported all four native modes restored to 0644 with unchanged contents at 2026-09-01T03:50:39.614Z (self-verified); David separately approved restaging at 2026-09-01T03:51:15.692Z, and Codex completed and self-verified it at 2026-09-01T03:52:44.047Z (fingerprint `1418597980 1250`); on 2026-09-03 Claude Cowork independently verified all 18 staged paths, mode 100644, exact blobs, working-file equality, and the fingerprint (receipt 12052 bytes, SHA-256 `ddd8d419715aab664f23736e13647a2aef1ba511ac53b4d46e50c7d659718827`), could not observe native macOS permissions through the bridge, refreshed `.git/index` stat-cache metadata at 2026-09-03T20:17:00Z through a worktree-diff inspection (a Git-metadata write; logical staged contents unchanged), and created and deleted a diagnostic scratch repository outside the connected project, which was outside the approved narrow inspection. Neither side effect was retrospectively authorized.
- T004 - Staging of the 18-file baseline candidate: Codex proposed one explicit-path staging command at 2026-07-25T11:55:08.547Z; David approved it at 2026-07-25T12:01:05.565Z ("i approve bro go ahead", scoped by that proposal); the handoff at 2026-07-25T12:02:10.372Z confirmed staging exactly the 18 named files with no commit; Claude Code in VS Code executed it, and the receipt (11444 bytes, SHA-256 `7bd6690d849bfb7672abedfd90d68982eb0d88528d99e9e0d370398a3dbb3703`) was returned by David at 2026-07-26T11:41:53.956Z; Codex independently accepted it at 2026-07-26T11:43:41.232Z ("T004 passes independent Codex audit, bro.") and ended the temporary Claude Code assignment; David substantively accepted P000-0015 on 2026-08-05. Message identifiers are recorded under P000-0019. The recovered chain closes the records gap and authorizes nothing about today's candidate.
- T003 - Git initialization (P000-0014), T002 - Activation Step 4 coherence audit (P000-0013), and T001 - root operational files: Approved Complete; records preserved in `DECISIONS.md`.

## Standing State

- Activation Steps 1 through 4 are complete. Within Step 5, Git initialization is complete and independently verified (P000-0014), the original staging was accepted (P000-0015), the currently staged candidate was independently verified on 2026-09-03, and the baseline commit is pending.
- Status values: Todo, In Progress, Pending Review, Ready for David Approval, Changes Requested, Blocked, Approved Complete.
- Evidence labels and Git-state vocabulary are defined in `PLAYBOOK.md` and are not redefined here.
````

### DECISIONS.md

Expected blob: `4f3e40c22215e9fb50079985f0f8a39e286fd960` — replace the entire file with exactly the following (final newline included):

````text
# Decisions

This is the append-only decision log for Project 000.

Do not rewrite historical decisions. If a decision changes, append a new entry that supersedes the earlier one.

## Entry Format

Starting with P000-0007, use one section per decision:

```markdown
## YYYY-MM-DD - P000-0000

- Date: YYYY-MM-DD.
- Decision: [WHAT WAS APPROVED].
- Reason: [WHY].
- Impact: [WHAT CHANGES].
- Owner: David.
- Status: Active.
- Review trigger: [WHEN TO REVISIT].
- Supersedes: None.
```

Entries P000-0001 through P000-0006 retain their original accepted formats. Do not normalize them retroactively.

## Legacy Entry - P000-0001

| Date | ID | Decision | Context | Owner | Status | Review Trigger |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-07-08 | P000-0001 | Start Project 000 as a minimal Markdown operating kernel. | The full Capisco Labs vision is preserved, but the first workspace should stay small, useful, and non-code. | David | Active | After the first real child project test. |

## 2026-07-09 — P000-0002

- Date: 2026-07-09.
- Decision: Adopted Human-Approved Agentic Execution as a Project 000 operating rule.
- Reason: David controls authorization and final approval, but AI builders such as Claude Code / Claude Cowork may perform hands-on implementation and approved commands inside repos.
- Impact: The operating model now distinguishes command execution from command authorization, treats deployment-branch pushes as release actions for auto-deploy projects, and requires explicit approval for destructive, state-changing, or release-triggering commands.

## 2026-07-09 — P000-0003

- Date: 2026-07-09.
- Decision: Adopt Human-Approved Surgical Task Loop.
- Reason: Real Solquante workflow showed that bounded probes, provenance checks, verification ladders, and human approval reduce risk while preserving speed.
- Impact: Future project tasks should be scoped, verified, cleaned up, and approved before commit/push.

## 2026-07-10 — P000-0004

- Date: 2026-07-10.
- Decision: Adopt Least-Privilege Agent Permissions.
- Reason: Wallet Lab workflow showed that broad tool permissions should not be granted for narrow blockers.
- Impact: Future agents must stay within task scope and request only the minimum permission needed.

## 2026-07-10 — P000-0005

- Date: 2026-07-10.
- Decision: Adopt Adaptive Builder Selection, Builder-Reviewer Rotation, and an Experimental Build Lane.
- Reason: Codex and Claude Code / Claude Cowork are both eligible hands-on builders, and task-level role selection preserves flexibility while independent review exposes different blind spots.
- Impact: Meaningful tasks should identify a primary builder, an independent reviewer, acceptance criteria, and review evidence. Experimental variants must stay isolated, and commit, push, and deployment remain separate approval gates.

## 2026-07-12 — P000-0006

- Date: 2026-07-12.
- Decision: Clarify secret-value handling, exact-target cleanup, and verification side effects.
- Reason: The coherence audit found conflicts between prohibited secret exposure and approval-gated secret-adjacent actions, between required cleanup and destructive-command gates, and between nominal verification commands and their possible state-changing effects.
- Impact: Secret values remain human-managed; agents may perform approved secret-adjacent actions only while values stay hidden or preconfigured. Cleanup requires exact-target approval, verification is classified by actual side effects, and sanitized `.env.example` files may be tracked.

## 2026-07-13 - P000-0007

- Date: 2026-07-13.
- Decision: Adopt the Capisco Team Loop and the standardized child-project usability contract.
- Reason: Real Wallet Lab and Solquante workflows showed that selected builders, independent reviewers, bounded correction rounds, exact evidence returns, and human-facing explanations work best as one coordinated relay rather than isolated model outputs.
- Impact: Meaningful tasks now use role-based handoffs, explicit evidence labels, command-derived Git vocabulary, a convergence stop rule, and one approved writer per working tree. New projects use the standard template by default; existing projects map equivalent files before adding anything. Root activation files, skills, and Git initialization remain deferred.
- Owner: David.
- Status: Active.
- Review trigger: After the first child-project adoption and again after three meaningful task loops.
- Supersedes: None.

## 2026-07-17 - P000-0008

- Date: 2026-07-17.
- Decision: Adopt Operating Kernel Coherence Correction Pass v0.4 and define Project 000 activation as a separate, approval-gated transition from draft kernel to active versioned repository.
- Reason: Independent challenge review confirmed an undefined activation gate, duplicated least-privilege rules, overlapping task-loop descriptions, and template language that could overstate verification or Git state.
- Impact: The Capisco Team Loop is the canonical task loop; `SECURITY.md` owns least-privilege and Git-lock policy; templates distinguish official, substitute, and not-verified evidence, documentation-only checks, and self-verified handoffs honestly; and activation now requires an accepted correction pass, portable folder name, approved root operational files, a final inspection-only audit, and separately approved Git initialization plus baseline commit. Child adoption validates the system after activation, while remote creation and push remain separate gates.
- Owner: David.
- Status: Active.
- Review trigger: After the final pre-activation audit and again after the first child-project adoption.
- Supersedes: None.

## 2026-07-18 - P000-0009

- Date: 2026-07-18.
- Decision: Adopt a default team-role assignment, mandatory independent-review triggers for meaningful work, declared role exceptions, durable approval provenance, document precedence, and default-steward file ownership.
- Reason: Real Solquante handoffs and independent challenge review showed that capable agents can confuse default roles with permanent restrictions, lose chat approvals between sessions, or infer authority from file ownership unless the operating contract states those boundaries explicitly.
- Impact: David remains Director and final approver; Codex defaults to architecture, orchestration, and final technical audit; Claude Code / Claude Cowork defaults to hands-on building and correction; and Claude / Fable defaults to independent challenge review. Adaptive selection remains available, but exceptions are approved and recorded before work. Meaningful high-risk work requires separate review, builders cannot independently verify their own work, approvals and outcomes are preserved before closure, and canonical documents now have an explicit precedence order.
- Owner: David.
- Status: Active.
- Review trigger: After the first child-project adoption, or earlier if role assignment, approval recording, or document precedence causes practical friction.
- Supersedes: None.

## 2026-07-19 - P000-0010

- Date: 2026-07-19.
- Decision: Accept Project 000 v0.4.1 after independent Fable 5 review and Codex reconciliation, close the operating-kernel coherence pass, and reaffirm that Project 000 standardizes universal operating functions rather than identical project files.
- Reason: Fable 5 approved all fifteen review checkpoints, Codex verified the three low observations as non-blocking, and David confirmed that each child project must adapt the shared foundation to its own components, risks, tools, agents, and working style.
- Impact: v0.4.1 is accepted complete. The template defines a minimum functional contract, while each child project may tailor `AGENTS.md`, `CLAUDE.md`, task tracking, skills, commands, and project-specific content or map established equivalents without creating duplicate truth. The stricter template review-trigger wording and the generic builder self-verification wording remain observation points for the first child-project trial, not reasons for another correction round. The manual folder rename is the next separate gate; no activation, root-file creation, Git action, remote action, or push is authorized by this decision.
- Owner: David.
- Status: Active.
- Review trigger: After the first child-project adoption and again after three materially different project adoptions.
- Supersedes: None.

## 2026-07-19 - P000-0011

- Date: 2026-07-19.
- Decision: The portable folder rename and post-rename inspection are complete; activation step 2 is satisfied.
- Reason: Claude / Cowork and Codex independently verified the corrected path, all 14 files, empty support directories, and absence of Git.
- Impact: The root-operational-files gate is next and remains separately approval-gated. No root files, Git initialization, baseline commit, remote creation, or push are authorized.
- Owner: David.
- Status: Active.
- Review trigger: After the root operational files are separately approved and created, before the final pre-Git inspection-only coherence audit.
- Supersedes: None.

## 2026-07-23 - P000-0012

- Date: 2026-07-23.
- Decision: Adopt the reconciled Capisco family workflow — David directs and gives final approval; Codex is task architect, technical challenger, evidence auditor, debate reconciler, and next-gate designer; Cowork/Fable 5 (Cowork the workspace, Fable 5 the model) is one worker and the primary hands-on partner and second brain; Claude Code in VS Code is an optional, separately approved capability and acceleration lane — together with the extended nine-step AI Debate Protocol, the complete-prompt rule, and the canonical separate approval gates, as the operating model for Project 000 and the child-project template.
- Reason: The canonical role wording merged Claude Code and Claude Cowork into one worker, treated Cowork and Fable 5 as separate workers, and made the merged worker the default hands-on builder while confining Fable to challenge review. Codex's audit found the 2026-07-21 creation packet blocked from advancing on those grounds plus transport artifacts, fragile task-state transitions, and stale execution assumptions, and David directed a read-only role reconciliation on 2026-07-22.
- Impact: The home workflow David → Codex ↔ Cowork/Fable 5 → David becomes canonical across the blueprint and the child-project template, so no known role contradiction remains in the template at activation. Approving and recording this decision supersedes the 2026-07-21 chat-level Step 3 content approval and reopens the root operational file content gate, so the four root files must be re-approved under the reconciled roles before creation. Accepting this decision's wording does not itself execute or authorize any file change: applying it requires a separate, bounded documentation-write approval covering exactly `PLAYBOOK.md`, `DECISIONS.md`, `PROJECT_STATUS.md`, `project-template/AGENTS.md`, `project-template/CLAUDE.md`, and `project-template/TASKS.md`. The phase remains pre-activation. No root-file creation, Git initialization or reconfiguration, staging, commit, remote creation or reconfiguration, push, deployment, or secret action is authorized by this decision.
- Owner: David.
- Status: Active.
- Review trigger: After the corrected role wording runs through the next meaningful task loop, and again at the first child-project adoption.
- Supersedes: The default-role interpretation of P000-0009 that assigned hands-on building to a merged Claude Code / Claude Cowork worker and confined Claude / Fable to challenge review, and the merged single-worker reading of that name wherever earlier entries use it, including P000-0002 and P000-0005; also the unnumbered 2026-07-21 chat-level approval of the prior Step 3 root-file contents. Earlier entries remain unedited, historically accurate records of what was decided at the time.

## 2026-07-24 - P000-0013

- Date: 2026-07-24.
- Decision: Accept Activation Step 4 as complete; the final inspection-only coherence audit passed after the portable folder rename, creation of the four approved root operational files, and the approved post-creation reconciliation.
- Reason: Claude Code completed the separately authorized root-file creation and two-file correction, and Codex independently verified the corrected path, exact 18-file inventory, approved root-file contents, 0644 modes, unchanged out-of-scope checksums, file-free support directories, and absence of Git.
- Impact: Activation Step 4 is satisfied. Project 000 remains pre-activation and unversioned because Activation Step 5 still requires separately approved, executed, and verified Git initialization and baseline commit. Git initialization is the next separate gate. This decision does not authorize Git initialization or reconfiguration, staging, commit, remote creation or reconfiguration, push, deployment, secret actions, or any additional file change.
- Owner: David.
- Status: Active.
- Review trigger: After Git initialization is separately approved, executed, and verified, before any staging decision.
- Supersedes: None.

## 2026-07-25 - P000-0014

- Date: 2026-07-25.
- Decision: Accept T003 Git initialization as complete and independently verified; Project 000 is now a local, non-bare Git repository on unborn `main`, using `sha1` objects and `files` references, with all 18 working-tree files untracked and no commit or remote.
- Reason: Claude Code executed the separately approved deterministic initialization command on 2026-07-24, and Codex independently verified the corrected repository path, branch, formats, unchanged 18-file working tree, empty index and ref state, absence of commits and remotes, disabled sample hooks, and absence of Git locks.
- Impact: The Git-initialization portion of Activation Step 5 is satisfied, and the current-state wording in `README.md`, `PROJECT_STATUS.md`, and `TASKS.md` is reconciled accordingly. Project 000 remains pre-activation until the baseline commit is separately approved, executed, and verified. Staging the 18-file baseline candidate is the next separate gate. This decision does not authorize staging, commit, remote creation or reconfiguration, fetch, pull, push, deployment, secrets, cleanup, or any additional file or Git-metadata change.
- Owner: David.
- Status: Active.
- Review trigger: After staging is separately approved, executed, and verified, before any baseline-commit decision.
- Supersedes: None.

## 2026-08-31 - P000-0018

- Date: 2026-08-31.
- Decision: Approve one bounded, read-only Cowork reconciliation review of the staged-versus-reported repository state, and the drafting, in chat only, of candidate replacement texts for `README.md`, `PROJECT_STATUS.md`, and `TASKS.md` plus this proposed append-only entry, with independent Codex review and bounded, read-only correction passes before any application decision.
- Reason: Read-only checks on 2026-08-31 confirmed that the 18-file baseline candidate is staged on unborn `main` while the canonical documents still reported nothing staged. The canonical records contain no approval, execution receipt, or independent acceptance for the original staging event: historical staging authorization is not verified, a records gap rather than proof that no approval was given. Reporting must be reconciled without inventing historical approval. David approved Codex's proposal for this assignment in chat on 2026-08-31 ("i approve bro go ahead") and separately authorized a read-only correction pass the same day after Codex's changes-requested review of the first draft.
- Impact: Claude Cowork performed the read-only inspection and returned self-verified candidate texts for independent Codex review. This decision authorizes only that inspection and the chat-level drafting, including its bounded read-only correction passes. It does not adopt or apply the candidate texts; it does not approve, ratify, accept, or otherwise resolve the pre-existing staged snapshot; and it does not authorize file edits, staging, restaging, or unstaging, commit, remote creation or reconfiguration, fetch, pull, push, deployment, secret actions, dependency installation, memory updates, or cleanup. Applying the candidate texts requires David's separate, bounded documentation-write approval covering exactly the four files, and any later restaging requires its own separate approval. The staging-provenance gap and the open review findings from earlier reconciliation rounds remain unresolved and continue to block the baseline-commit gate.
- Owner: David.
- Status: Active.
- Review trigger: When David decides whether to apply the candidate texts, and again when the staging-provenance gap receives its separately approved treatment, before any restaging or baseline-commit decision.
- Supersedes: None.

## 2026-08-05 - P000-0015

- Date: 2026-08-05.
- Acceptance record: accepted by David as a substantive decision on 2026-08-05T13:21:57.854Z, task `019fc93c-1051-7fe0-b310-40bfa8027730`, message `msg_019fd216-805e-7242-81ab-48a2e88db04a`, message SHA-256 `92ce23530bb29bf60a74ea5e3b8fac5dcc17e10200c6fd4e8c0d7d9070173e14` (exact text quoted in P000-0019); substantive fields below are verbatim from the authenticated Round 8A source (SHA-256 `eee7f55e0dd42fb09835a6e10fd29960c44cd793cf26aaedee82717b75373e2a`), independently accepted by Codex at 2026-08-05T13:12:34.734Z (message `msg_03a7d277554dc06a016a7336b96d588191822572609cf1b156`); prepared for late recording in this draft on 2026-09-05 (see P000-0019 for the historical context of any current-state wording).
- Decision: Accept T004 explicit-path staging as complete and independently verified. The exact 18-file baseline candidate is staged on unborn `main` with no commit and no remote.
- Reason: The separately approved explicit-path staging was executed by the temporarily assigned Claude Code lane and independently verified. The index holds exactly 18 stage-0 entries at mode 100644; every working file hashes to its staged blob without `-w`; the working-tree contents are unchanged from the accepted baseline; the object database holds exactly 17 objects, all blobs; `HEAD` is symbolically unborn `main`; and no commit, tree, tag, ref, remote, active hook, or Git lock exists. A later bridged inspection changed only volatile raw `.git/index` stat-cache metadata and did not alter the logical staged state, the staged blob identities, or the working-tree contents; the raw index checksum is therefore treated as an observation and not as a staged-content identity.
- Impact: The staging portion of Activation Step 5 is satisfied and the current-state wording in `README.md`, `PROJECT_STATUS.md`, and `TASKS.md` is reconciled accordingly. Claude Code's temporary T004 role ends with its evidence receipt and creates no permanent routing precedent; Claude Cowork remains the primary hands-on partner and second brain in the David → Codex ↔ Claude Cowork home workflow. Project 000 remains pre-activation until the baseline commit is separately approved, executed, and verified. This decision by itself authorizes no file editing, restaging, commit, remote creation or reconfiguration, fetch, pull, push, deployment, cleanup, lock removal, index restoration, secret action, or any additional Git-metadata change.
- Owner: David.
- Status: Active.
- Review trigger: After the baseline commit is separately approved, executed, and verified, or earlier if any staged blob, index entry, or working-file hash is found to diverge from this accepted state.
- Supersedes: None.

## 2026-08-05 - P000-0016

- Date: 2026-08-05.
- Acceptance record: accepted by David as a substantive decision on 2026-08-05T13:21:57.854Z, task `019fc93c-1051-7fe0-b310-40bfa8027730`, message `msg_019fd216-805e-7242-81ab-48a2e88db04a`, message SHA-256 `92ce23530bb29bf60a74ea5e3b8fac5dcc17e10200c6fd4e8c0d7d9070173e14` (exact text quoted in P000-0019); substantive fields below are verbatim from the authenticated Round 8A source (SHA-256 `eee7f55e0dd42fb09835a6e10fd29960c44cd793cf26aaedee82717b75373e2a`), independently accepted by Codex at 2026-08-05T13:12:34.734Z (message `msg_03a7d277554dc06a016a7336b96d588191822572609cf1b156`); prepared for late recording in this draft on 2026-09-05 (see P000-0019 for the historical context of any current-state wording).
- Decision: Adopt transport-aware Git inspection and logical-index verification as a Project 000 operating rule, and apply the correction to `AGENTS.md`, `PLAYBOOK.md`, and `SECURITY.md` and to the corresponding `project-template/AGENTS.md` and `project-template/SECURITY.md` child-project layer.
- Reason: Inspection through a bridged FUSE mount of the canonical macOS workspace demonstrated that commands which are logically observational, notably `git status` and `git diff`, can refresh `.git/index` stat-cache metadata on bridged, mounted, networked, virtualized, synchronized, or translated filesystems, writing bytes into Git metadata during a nominally read-only check. `GIT_OPTIONAL_LOCKS=0` reduces optional locking and refresh behaviour and remains required for Git inspection, but it is not a universal byte-for-byte no-write guarantee across every Git version and transport. The prior wording labelled these commands safe read-only inspection without qualification in five files, and `SECURITY.md` additionally prescribed them as the read-only alternative to removing `.git/index.lock`, which is the condition under which they are least reliable. That wording also contradicted the existing rule that verification is classified by its actual side effects.
- Impact: A logical staged-content audit uses stable semantic evidence: `GIT_OPTIONAL_LOCKS=0 git ls-files --stage`, a checksum of that exact output, `GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard`, `git hash-object` without `-w` for explicit working files, `git cat-file` for object inspection, and `rev-parse`, `symbolic-ref`, `show-ref`, and remote inspection where relevant. Raw `.git/index` checksums and timestamps are observations, not durable cross-surface staged-content identities, and are never restored or normalized. File modes presented through a bridge or translated mount may be normalized and are not native filesystem evidence. When byte-for-byte Git-metadata immutability or native mode evidence matters, verification runs through an appropriate native local lane or the limitation is reported honestly. `git status` and `git diff` are not reclassified as state-changing everywhere; they remain ordinary inspection on a native local filesystem. The correction reaches the Command Authority Ladder, the Task Verification Ladder step that named the affected command, the safe-command lists, and the Git-lock guidance, so no canonical list continues to recommend a command the classification now qualifies. `PLAYBOOK.md` owns the general transport-aware command classification, `SECURITY.md` owns lock handling and the no-cleanup consequence, `AGENTS.md` gives concise Project 000 guidance pointing to those owners, and the templates carry the minimum reusable child-project form. A transport limitation does not expand authorization: an inspection-side metadata refresh authorizes no lock removal, index restoration, staging, restaging, cleanup, or other mutation. Least privilege, honest evidence labels, and every separate approval gate remain unchanged. This decision by itself authorizes no execution; applying it requires a separate bounded documentation-write approval, and the baseline commit remains a separate later gate.
- Owner: David.
- Status: Active.
- Review trigger: After the first child-project adoption, and again after Project 000 or a child project is inspected through another materially different bridged, mounted, networked, virtualized, synchronized, or translated Git surface.
- Supersedes: None. The corrected wording entered the canonical documents through drafting rather than through any numbered decision, so no prior entry decided that `git status` and `git diff` are unconditionally read-only. This entry extends and applies the side-effect classification principle already adopted in P000-0006 rather than reversing it, and a narrower historical supersession statement would therefore misdescribe the record.

## 2026-08-05 - P000-0017

- Date: 2026-08-05.
- Acceptance record: accepted by David as a substantive decision on 2026-08-05T13:21:57.854Z, task `019fc93c-1051-7fe0-b310-40bfa8027730`, message `msg_019fd216-805e-7242-81ab-48a2e88db04a`, message SHA-256 `92ce23530bb29bf60a74ea5e3b8fac5dcc17e10200c6fd4e8c0d7d9070173e14` (exact text quoted in P000-0019); substantive fields below are verbatim from the authenticated Round 8A source (SHA-256 `eee7f55e0dd42fb09835a6e10fd29960c44cd793cf26aaedee82717b75373e2a`), independently accepted by Codex at 2026-08-05T13:12:34.734Z (message `msg_03a7d277554dc06a016a7336b96d588191822572609cf1b156`); prepared for late recording in this draft on 2026-09-05 (see P000-0019 for the historical context of any current-state wording).
- Decision: Adopt Adaptive Model, Reasoning, Context, and Cost Routing as a Project 000 operating rule. The human approver, worker role, work surface, actual model identifier, model capability class, reasoning or context level, tool and environment capability, and cost and spending authority are eight independent facts, and no one of them determines another. Establish `Claude Cowork` as the stable primary-worker and work-surface name with no model permanently paired to it, the minimum-sufficient-model default, named escalation and de-escalation triggers, required selection provenance for meaningful tasks, the spending gate at both the Project 000 and child-project security layers, and reusable child-project fields in `project-template/TASKS.md`.
- Reason: The operating kernel distinguished worker role, work surface, and active model but provided no mechanism for choosing the minimum sufficient model and reasoning level per task phase, no spending gate anywhere, and no separation between the stable name of the primary worker and the volatile identifier of the model running on its surface. A consolidated proposal task demonstrated all three gaps concretely: across its earlier proposal and correction rounds the Claude Cowork surface reported `claude-opus-5` and matched the expected identifier those prompts named; David then changed the same session surface to `claude-fable-5` before Round 4 of the consolidated correction; the Round 4 prompt named no expected identifier; the Round 5 prompt likewise named no expected identifier, so no mismatch occurred in either round; `claude-fable-5` was reported in Rounds 4, 5, 6, 7, and 8; the Round 6 and Round 7 prompts each explicitly expected `claude-fable-5`, and each matched; the Round 8 prompt named no expected identifier, so no mismatch occurred in that round either; the worker role and work surface remained stable throughout while the actual model identifier changed, which is direct evidence that the identifier is a task-specific fact the surface reports rather than a property of the worker; the live reusable role wording in `AGENTS.md`, `PLAYBOOK.md`, `CLAUDE.md`, and `project-template/AGENTS.md` bound the primary hands-on worker to one named model, so any assumed identifier was not merely propagated but required; and a review of all eighteen working files found that spending, purchase, subscription, budget, and billing appeared nowhere in `SECURITY.md` or `project-template/SECURITY.md`, so a plan upgrade or paid activation fell through every existing approval gate and every rung of the permission ladder. The same task also ran high-reasoning capability across phases that were verbatim transcription and one deterministic command.
- Impact: `Claude Cowork` is the stable name of the primary hands-on worker and its work surface; the actual model identifier running there is a separate task-specific fact that the surface reports and each Task Brief records, and no model is permanently paired with a worker in reusable rules. Model names appearing in dated decision history remain accurate records of what was decided or reported at that time and are not requirements. Capability is described by model-agnostic classes - deterministic, routine, standard, and high-reasoning - with independence recorded as a separate attribute rather than as a higher tier, and reasoning or context level recorded as a separate dial where a surface exposes one. Current models are mapped to classes at task time from current authoritative information. No vendor model or price is permanently assigned to a capability class; provider-specific worker surfaces such as Claude Cowork, Claude Code, and Codex may remain named by the approved workflow, while the actual model identifier remains task-specific. Selection optimizes expected total task cost - model usage, context size, turns, retries and correction rounds, human review time, latency, tool costs, rework risk, and the consequence of an undetected error - rather than token price alone, so neither a cheap model that needs repeated correction nor a high-reasoning model used for deterministic work is treated as economical. Escalation requires a named trigger and availability is never one; de-escalation to the lowest sufficient class or to a deterministic tool is expected once the difficult reasoning is settled, and a single task may deliberately use different classes for architecture, challenge, execution, verification, and evidence formatting with each role and handoff declared. Strengthening a downstream phase's inputs, such as pre-declaring an expected result before execution, may lower that phase's required capability class, so safety controls and cost controls can coincide. Context economy is attempted before escalation but may never reduce source-of-truth, role-declaration, verification, or independent-review standards. Cross-family independent review may reduce correlated blind spots on high-risk work and is justified by expected evidence gain rather than by availability; it is not required for routine low-risk work, and a second instance of the same model on the same surface without a genuinely independent role is not independent review. Meaningful Task Briefs record selection provenance for all eight facts without creating a second canonical owner for any of them, and `project-template/TASKS.md` gains reusable fields so child projects can record it without inventing a convention, including one compact field that names all eight facts explicitly for routine low-risk work. Where current model capability, availability, or price materially affects a decision, it is verified against current authoritative vendor sources under a separately approved research task and is otherwise reported as unknown. David retains sole spending authority, exercised through two distinct rules: purchase, subscription, plan upgrade or change, paid activation, and billing-setting changes are human-only commercial and account actions that agents may recommend but only David authorizes and personally performs; metered model usage, paid tool calls, overage, and other incremental consumption are delegable bounded spend that an approved executor may trigger only inside David's exact explicitly approved task budget or cost boundary, stopping before that boundary is exceeded, with any new or larger boundary requiring new approval. Selecting a model already available inside an approved plan is not itself a purchase, subscription, activation, upgrade, or plan change. It may still incur metered usage, overage, tool, or other material incremental cost. Any such cost remains spending and must fit an explicitly approved task budget or cost boundary. Unknown incremental cost is reported as unknown and never treated as zero. `PLAYBOOK.md` owns the canonical routing policy, `AGENTS.md` carries concise guidance pointing to it, `SECURITY.md` owns the Project 000 spending gate, `project-template/SECURITY.md` owns the corresponding child-project spending gate as the declared owner of approval-gated risk in that layer, and `project-template/AGENTS.md` carries only a concise prohibition and a pointer. Model capability confers no authority: a stronger or more expensive model receives no additional permission for file changes, secrets, spending, Git actions, deployment, cleanup, or live execution, and every existing approval gate applies unchanged. Acceptance advances the operating kernel from v0.4.1 to v0.4.2; P000-0010's historical acceptance of v0.4.1 remains accurate and is not superseded. This decision by itself authorizes no file edit, model switch, subscription, purchase, plan change, paid activation, spend, staging, restaging, commit, remote creation or reconfiguration, push, deployment, secret action, or cleanup.
- Owner: David.
- Status: Active.
- Review trigger: After three materially different task loops that used different capability classes, and after the first child-project adoption. Review earlier if routing causes avoidable spend, repeated correction loops, quality below the required verification standard, role or surface confusion, or if a work surface stops exposing the actual model identifier the provenance fields depend on.
- Supersedes: Only the ongoing model-specific bindings carried by P000-0012, and nothing else. Those bindings are its parenthetical `(Cowork the workspace, Fable 5 the model)` read as a continuing definition of which model the primary hands-on worker runs, together with every other place in that entry's Decision and Impact where the compound name `Cowork/Fable 5` operates as a live requirement rather than as a dated report, including the ongoing live-workflow phrase `David → Codex ↔ Cowork/Fable 5 → David`. All of those ongoing bindings are replaced by the rule that `Claude Cowork` is the stable worker and work-surface name while the actual model identifier is a separate task-specific fact recorded per task, so the canonical live workflow reads `David → Codex ↔ Claude Cowork → David`. Every other element of P000-0012 remains active and unchanged, including David's direction and final approval, Codex's architect, technical challenger, evidence auditor, debate reconciler, and next-gate designer role, the finding that Cowork is one worker rather than two and is the primary hands-on partner and second brain, the optional separately approved Claude Code lane, the extended nine-step AI Debate Protocol, the complete-prompt rule, the canonical separate approval gates, and P000-0012's own supersessions. P000-0009 remains a historical, Active decision except for its default-role interpretation, which P000-0012 already superseded; this entry neither revives nor alters that earlier supersession and makes no further change to P000-0009. P000-0010's acceptance of v0.4.1 is a dated historical record that remains accurate and is not superseded by this entry. P000-0015 and P000-0016 remain separate active decisions and are not merged into this one. Earlier entries remain unedited, historically accurate records of what was decided at the time.

## 2026-09-05 - P000-0019 (Proposed)

- Date: 2026-09-05, the preparation date of this proposed entry; it is not an acceptance date.
- Decision: Proposed for David's acceptance, and not accepted as of preparation on 2026-09-05: adopt the P000-0019 reconciliation packet, namely the late recording of P000-0015, P000-0016, and P000-0017 above under their original IDs with their recovered acceptance evidence; the recording of the recovered T004 staging chain and of the September 2026 T006 receipts; the documentation that applies the accepted P000-0016 and P000-0017 substance to `AGENTS.md`, `PLAYBOOK.md`, `SECURITY.md`, `CLAUDE.md`, `project-template/AGENTS.md`, `project-template/SECURITY.md`, and `project-template/TASKS.md`; the removal of observed Git state and of the "report No Git" instruction from `README.md`, `AGENTS.md`, and `CLAUDE.md`; the replacement of `PROJECT_STATUS.md` and `TASKS.md`; the individual disposition of the three T005 findings; and the convention that a decision accepted off-repository is recorded late under its original ID and date with an acceptance-record line and no change to its accepted wording, while contextual corrections are appended rather than inserted into earlier text.
- Reason: (1) Late recording. This log ran from P000-0014 to P000-0018 while David had accepted P000-0015, P000-0016, and P000-0017 as substantive decisions on 2026-08-05T13:21:57.854Z (task `019fc93c-1051-7fe0-b310-40bfa8027730`, message `msg_019fd216-805e-7242-81ab-48a2e88db04a`, exact text "I select Lane A, operating kernel v0.4.2, and separately accept P000-0015, P000-0016, and P000-0017 as substantive decisions. This decision authorizes no repository write, staging, restaging, spending, execution, commit, push, or deployment.", 242 bytes with final LF, SHA-256 `92ce23530bb29bf60a74ea5e3b8fac5dcc17e10200c6fd4e8c0d7d9070173e14`). Their substantive fields are verbatim from the authenticated Round 8A source, `/Users/davidmasino/.codex/attachments/ced77a8c-3aff-4706-be85-0f7310ebef90/pasted-text.txt`, 264201 bytes, SHA-256 `eee7f55e0dd42fb09835a6e10fd29960c44cd793cf26aaedee82717b75373e2a`, which Codex semantically accepted at 2026-08-05T13:12:34.734Z (message `msg_03a7d277554dc06a016a7336b96d588191822572609cf1b156`, "ACCEPTED — zero blocking findings"); that acceptance covered the Round 8A proposal, not any repository execution. The Round 8A candidate package was blocked on 2026-08-05 because its inputs were not transported to the executing session, so the accepted substance never reached the canonical files; current-state sentences inside the three bodies, such as P000-0015's statement that `README.md`, `PROJECT_STATUS.md`, and `TASKS.md` are reconciled, describe that package's intended effect as of 2026-08-05 and are historical, not observations about today. (2) Recovered T004 chain, from the original Codex task `019f7a97-5fd2-7d33-9f30-5b9f80ae8365` and not inferred from present-day Git metadata: Codex proposed one explicit-path staging command covering the exact 18 baseline files, with no file edits, commit, remote, push, or cleanup, executor the separately approved temporary Claude Code lane in VS Code, at 2026-07-25T11:55:08.547Z (message `msg_0c741c4b1255e96a016a64a3eb65388198affdc12499f76288`); David approved at 2026-07-25T12:01:05.565Z (message `msg_019f9926-821d-75b0-9f2b-f1362818f2c1`, exact visible wording "i approve bro go ahead", scoped by the preceding exact proposal); the authorized handoff at 2026-07-25T12:02:10.372Z (message `msg_0c741c4b1255e96a016a64a58b01308198baa7a45a65874717`) expressly confirmed staging exactly the 18 named files only, with no commit; the execution receipt (`/Users/davidmasino/.codex/attachments/5d4f99e2-9064-49ba-bee5-d5ab95daca17/pasted-text.txt`, 11444 bytes, SHA-256 `7bd6690d849bfb7672abedfd90d68982eb0d88528d99e9e0d370398a3dbb3703`) reported Claude Code in VS Code as executor and staging success with exit 0 and the exact baseline paths and blobs, and was returned by David at 2026-07-26T11:41:53.956Z (message `msg_019f9e3b-4ba4-7b20-9e88-f97ffd86cf3f`, a receipt-return time, not an execution time); Codex independently accepted at 2026-07-26T11:43:41.232Z (message `msg_0c741c4b1255e96a016a65f2e8ac988198814a8ca3f39b5c70`, opening "T004 passes independent Codex audit, bro."), reporting live verification of all 18 staged additions, approved blob identities and modes, unchanged working files, clean staged whitespace checks, 17 deduplicated blobs, unborn `main`, and no commit or remote, and explicitly ending the temporary Claude Code assignment. The original T004 manifest had the same paths, modes, and stages as the current manifest and fourteen identical blobs; its four historical state-document blobs were `DECISIONS.md` `5b618dfab1d66a985ba696ba5925f67b20e8b881`, `PROJECT_STATUS.md` `09dd54917f4b8c8b60dc0bdde8ecca1b74a57bf1`, `README.md` `d2961ed48676028016a8c0f120d41c15be71c6be`, and `TASKS.md` `dd85d927e42b23d6d40bb39ef6db280f716bae58`. P000-0018's statements that historical staging authorization was not verified were accurate as of 2026-08-31 on the canonical records then available; they are not rewritten, and this recovered chain is what updates them. The chain authorizes nothing about today's different candidate, a new write, restaging, or commit. (3) September T006 history. Claude Cowork applied the four T006 texts, `README.md`, `PROJECT_STATUS.md`, `TASKS.md`, and `DECISIONS.md`, on 2026-09-01 (write receipt `/Users/davidmasino/.codex/attachments/78f6b5dd-5431-420d-8a49-4d0339cafd5e/pasted-text.txt`, 5337 bytes, SHA-256 `2355dac8dc4424a14fc1ac71b91caea8a1b001c501c9ae9d8b49f48f90bd0cbc`); Codex checked the written contents; the native file permissions required a separate repair, which David approved at 2026-09-01T03:49:13.882Z (message `msg_01a05b15-da1a-75e3-99fa-683cfc4a1854`) and which Codex reported complete, all four native modes restored to 0644 with unchanged contents, at 2026-09-01T03:50:39.614Z (message `msg_018804237adadc53016a964b8d313487d2a73828d07a6eddcb`, self-verified); David separately approved restaging at 2026-09-01T03:51:15.692Z (message `msg_01a05b17-b5eb-7f32-a443-365b21b1f1b7`), and Codex completed and self-verified it at 2026-09-01T03:52:44.047Z (message `msg_018804237adadc53016a964c09073887d2b648c84cec109d51`, resulting fingerprint `1418597980 1250`); on 2026-09-03 Claude Cowork returned independent verification of those staged contents (`/Users/davidmasino/.codex/attachments/14de9b79-d373-433e-b91a-bc011292f82b/pasted-text.txt`, 12052 bytes, SHA-256 `ddd8d419715aab664f23736e13647a2aef1ba511ac53b4d46e50c7d659718827`), verifying all 18 staged paths, mode 100644, exact blobs, working-file equality, and the fingerprint, while being unable to observe native macOS 0644 permissions through the bridge; its worktree-diff inspection refreshed `.git/index` stat-cache metadata at 2026-09-03T20:17:00Z, a Git-metadata write that left the logical staged contents unchanged, and it created and deleted a diagnostic scratch repository outside the connected project, which was outside the approved narrow inspection; neither side effect is retrospectively authorized. (4) The 2026-09-04 Claude Cowork read-only audit found the missing entries, the stale current-state documents, the "report No Git" contradiction, the unqualified safe-command wording that P000-0016 corrects, the model binding that P000-0017 replaces, and three commit-blocking findings named without description. Its first packet was returned by Codex with changes requested for insertion placeholders, unfinished dates, a provisional manifest, and an edit inside the log's original preamble; this corrected candidate removes all four and keeps the entire pre-existing text of this file as a byte-identical prefix. A subsequent Codex review of that candidate requested three bounded corrections — append-only treatment of any later acceptance, native permission evidence treated as an acceptance condition rather than a reportable limitation, and a read-only remote check in the future handoff — which were applied on 2026-09-06 without reopening the accepted decision wording or the operating rules.
- Impact: If accepted, and only then: the eleven candidate files carry the texts frozen in the P000-0019 packet and the other seven tracked files remain byte-identical; the canonical live workflow reads `David → Codex ↔ Claude Cowork → David`, with `Claude Cowork` the stable worker and work-surface name and the actual model identifier a task-specific fact recorded per task; `PLAYBOOK.md` owns the transport-aware Git inspection classification and the routing policy, `SECURITY.md` owns lock handling, the no-cleanup consequence, and the spending gate, `AGENTS.md` and `CLAUDE.md` carry concise pointers, and the templates carry the minimum reusable forms including the eight provenance fields and the compact provenance field, with the David-approved compact-lane rule unchanged; raw `.git/index` checksums and timestamps are observations, never restored or normalized, and an observed change in them is reported as a metadata write together with what did and did not change; the three T005 findings carry the dispositions recorded in `TASKS.md`: historical binding resolved by the recovered evidence, placeholder absence and the separation of write, restaging, spending, and later permissions addressed subject to independent review, and review coverage of the final execution handoff pending until the frozen handoff David approves is the one Codex reviewed; and operating kernel v0.4.2, accepted on 2026-08-05, has its documentation application established only through the T007 receipts and the logical Git commands, never through this text. This entry claims no application, restaging, independent verification, acceptance, or commit. It authorizes nothing by itself: applying the candidate requires David's separate approval of the frozen packet naming the exact candidate identities, the action, and the worker; any native permission change, the restaging, the independent verification against the frozen manifest, and the baseline commit are separate gates, none implied by another; and no remote creation or reconfiguration, fetch, pull, push, deployment, spending, secret action, dependency installation, memory update, or cleanup is authorized.
- Owner: David.
- Status: Proposed at preparation on 2026-09-05. Any later acceptance must be documented by a separately approved appended acceptance record identifying P000-0019, the actual acceptance date and message, and the exact approved packet. Do not rewrite this heading, status line, or earlier text. Application, restaging, independent verification, and any later commit require their own actual evidence; none is claimed by this preparation record.
- Review trigger: At David's acceptance decision, documented by its own appended acceptance record; after independent verification of the applied candidate against the frozen manifest; and again after the baseline commit.
- Supersedes: None as a decision. If accepted, it updates, without rewriting them, the unresolved-provenance statements of P000-0018 and of the 2026-08-31 reconciliation texts as descriptions of current knowledge; every earlier entry remains an unedited, historically accurate record.
````

### AGENTS.md

Expected blob: `60126522e88cda3fc463d9af480e6820cf909aff` — replace the entire file with exactly the following (final newline included):

````text
# Agents

## Project Identity

- Project name: Project 000 — Capisco Labs Blueprint.
- Project purpose: The parent operating blueprint that defines how Capisco Labs discovers, challenges, documents, builds, reviews, and improves projects with a coordinated human + AI team.
- Source of truth: this repo. Chats, Word, PDF, and memory systems are work surfaces, not canonical truth.
- Final approval: David.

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

Claude Cowork is the stable name of the primary hands-on worker and its work surface; the actual model identifier running there is a task-specific fact the surface reports and the Task Brief records, and no model is permanently paired with the worker. Claude Code is a different surface and is never the same worker as Claude Cowork. No worker may present its own output as independently reviewed.

## Home Workflow

The default home workflow is: David → Codex ↔ Claude Cowork → David.

- David sets direction, manually carries prompts and results between work surfaces, and separately approves every meaningful action and role deviation.
- Codex converts David's direction into one complete bounded prompt, preserves context and source-of-truth rules, supplies technical opinions, challenges assumptions, audits returned evidence, reconciles disagreements into explicit options, and designs the next approval gate. Codex does not silently become the builder; before meaningful direct execution, Codex must ask David using David's exact rule, "Bro, may I do this directly because…?" Writing to a working tree always counts as meaningful.
- Claude Cowork is the primary hands-on partner and second brain. It performs as much of each approved task as its capabilities safely and efficiently allow, including planning, research, authorized file work, verification, challenge notes, technical opinions, and bounded corrections. It may challenge Codex and be rechallenged through bounded convergence rounds.
- No Claude surface may be launched headlessly. Hidden sub-agents must not replace the declared workers. Temporary capability migration to another surface is allowed for a bounded approved task; the work then returns to this home loop.

## Optional Claude Code Lane

- Claude Code in VS Code may be introduced when preflight or attempted work shows that Claude Cowork cannot safely or efficiently perform an approved terminal, repository-implementation, local-test, automation, or Git task.
- It is not mandatory, is not a permanent replacement for Claude Cowork, and creates no new permanent hierarchy.
- It receives its own complete bounded prompt and acts only after David's separate approval.
- It returns its evidence to the home workflow and carries no implied commit, push, deployment, secret, or cleanup authority.

## Complete-Prompt Rule

Every handoff to Claude Cowork or Claude Code must be one complete, self-contained prompt containing all required context and all exact contents or artifacts needed for the task. Placeholders are not allowed. David must never need to assemble, combine, repair, or edit prompt fragments.

## Source Of Truth And Precedence

- `CONSTITUTION.md` defines the stable mission, principles, and non-goals.
- `SECURITY.md` governs security, secrets, least privilege, and approval-gated risk; nothing below it may weaken it.
- `PLAYBOOK.md` owns the canonical Capisco Labs workflow.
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

For strategically meaningful, risky, or disputed work, run the AI Debate Protocol defined in `PLAYBOOK.md`: state the proposal and evidence baseline, assign task-specific strengthening and challenging roles, permit bounded challenge and rechallenge, verify factual claims against source evidence, let Codex reconcile explicit options, let David select and approve, let one approved writer execute, and verify the result separately. The protocol is extensible: future agents and models may join with declared task-specific roles and no standing authority. Debate by itself authorizes no file change, secret, spending, live action, Git action, or release action.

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
````

### PLAYBOOK.md

Expected blob: `2f6a956e2dc4ec982350f8605bad1529a3e9802f` — replace the entire file with exactly the following (final newline included):

````text
# Playbook

## Operating Pattern

Capisco Labs uses flexible creation and structured capture.

Ideas can begin in conversation, Word, sketches, review notes, or debate. Once an idea is serious enough to preserve, its working truth moves into a repo.

The standard path is:

1. Full vision
2. MVP kernel
3. Real project test
4. Knowledge return

The full vision is not discarded. It is preserved while the first buildable version stays small enough to execute.

## Capisco Labs AI Team Model

- David: Founder / Director / final approval. David manually carries prompts and results between work surfaces and separately approves every meaningful action and role deviation.
- ChatGPT: Discovery partner, strategic architect, big-picture reviewer, first Word/overview artifact creator.
- Codex: Daily HQ, task architect, repo-aware context governor, technical challenger, evidence auditor, debate reconciler, and next-gate designer. Codex becomes a hands-on builder only through a David-approved, task-specific exception requested directly with its reason.
- Claude Cowork: Primary hands-on partner and second brain, and the stable name of that one worker and its work surface. The actual model identifier running there is a task-specific fact the surface reports and each Task Brief records; no model is permanently paired with the worker. This worker handles planning, research, authorized file work, verification, challenge notes, technical opinions, and bounded corrections, and never labels its own work independently reviewed.
- Claude Code (VS Code): Optional capability and acceleration lane, separate from Claude Cowork, used only through the separately approved lane defined in this playbook.
- GitHub / versioned repo: Durable source of truth after approved Git activation.
- Word / PDF: Review and export artifacts, not canonical source of truth.
- Obsidian: Future cross-project knowledge garden, not day-one operational truth.

## Adaptive Builder Selection

The default home workflow is: David → Codex ↔ Claude Cowork → David. David sets direction; Codex converts it into one complete bounded prompt and later challenges and audits the returned evidence; Claude Cowork performs the approved work; Codex reconciles disagreements into explicit options; David approves the next action.

Capisco Labs still selects roles task by task instead of granting permanent builder status, and David may route a specific task differently when fit, context, risk, or tooling justifies it.

- Claude Cowork is the default primary hands-on partner and second brain. It performs as much of each approved task as its capabilities safely and efficiently allow, including planning, research, authorized file work, verification, challenge notes, technical opinions, and bounded corrections.
- Codex is the task architect, technical challenger, evidence auditor, debate reconciler, and next-gate designer. Codex does not silently become the builder; before meaningful direct execution, Codex must ask David using David's exact rule, "Bro, may I do this directly because…?" Writing to a working tree always counts as meaningful hands-on work.
- Claude Code is an optional capability and acceleration lane, defined in the Optional Claude Code Lane below. It is never the default builder and is never the same worker as Cowork.
- Codex and Claude Cowork both provide technical opinions and may challenge and rechallenge each other through bounded convergence rounds.
- Any eligible worker may serve as independent reviewer of work it did not produce. No worker may label its own work independently reviewed.
- Role selection applies only to the approved task and does not expand command authority, scope, or future permissions.
- Routine low-risk work may use one agent when David decides an independent review would add little value.
- Temporary capability migration to another surface is allowed for a bounded, approved task; the work returns to the Codex–Claude Cowork home loop afterward.
- No Claude surface may be launched headlessly, and hidden sub-agents must not replace the declared workers.

### Default Role Assignment

The following is the default assignment inside the Capisco Team Loop, not a second workflow or permanent ownership rule:

| Function | Default Assignment |
| --- | --- |
| Direction and final approval | David |
| Prompt architecture, context governance, technical challenge, evidence audit, debate reconciliation, and next-gate design | Codex |
| Hands-on implementation, research, authorized file work, verification, and bounded correction | Claude Cowork |
| Independent challenge and second-opinion review | A worker that did not produce the work under review, selected per task |
| Capability-gap or acceleration work separately assigned after Claude Cowork preflight | Claude Code |

The Task Brief must record the selected roles, any additional declared debate roles, and any exception before work begins. David approves the exception. If Codex or any other worker builds meaningful work, a separately selected reviewer must inspect it; no worker may describe its own work as independently verified.

Independent review is required for meaningful work involving architecture, data contracts, schemas, paid sources, live collection, production or secret-adjacent systems, pattern discovery that affects product claims, and release-significant commit packages. Tiny mechanical work may use the approved single-agent lane.

### Optional Claude Code Lane

Claude Code in VS Code is an optional capability and acceleration lane, separate from Claude Cowork.

- It may be introduced when preflight or attempted work shows that Claude Cowork cannot safely or efficiently perform an approved terminal, repository-implementation, local-test, automation, or Git task.
- It is not mandatory for every task, is not a permanent replacement for Claude Cowork, and does not create a new permanent workflow hierarchy.
- It receives its own complete bounded prompt and acts only after David's separate approval.
- It returns its evidence to the Codex–Claude Cowork home workflow.
- It carries no implied commit, push, deployment, secret, or cleanup authority.

### Complete-Prompt Rule

Every handoff to Claude Cowork or Claude Code must be one complete, self-contained prompt containing all required context and all exact contents or artifacts needed for the task. Placeholders are not allowed. David must never need to assemble, combine, repair, or edit prompt fragments to make a handoff work.

## Adaptive Model, Reasoning, Context, And Cost Routing

The human approver, worker role, work surface, actual model identifier, model capability class, reasoning or context level, tool and environment capability, and cost and spending authority are eight independent facts, and no one of them determines another. This section owns the canonical routing policy (P000-0017); `AGENTS.md` carries concise guidance pointing here, `SECURITY.md` owns the spending gate, and `project-template/TASKS.md` carries the reusable provenance fields.

- Stable worker names: `Claude Cowork` is the stable name of the primary hands-on worker and its work surface, with no model permanently paired to it. Provider-specific surfaces such as Claude Cowork, Claude Code, and Codex may be named by the approved workflow; the actual model identifier running on a surface is a separate task-specific fact that the surface reports and each Task Brief records. Model names inside dated decision history are accurate records of what was decided or reported at the time, not requirements.
- Capability classes: describe capability by model-agnostic classes — deterministic, routine, standard, and high-reasoning — with independence recorded as a separate attribute rather than as a higher tier, and reasoning or context level recorded as a separate dial where a surface exposes one. Current models are mapped to classes at task time from current authoritative information; no vendor model or price is permanently assigned to a class.
- Minimum-sufficient default: select the lowest class that meets the task's verification standard, optimizing expected total task cost — model usage, context size, turns, retries and correction rounds, human review time, latency, tool costs, rework risk, and the consequence of an undetected error — rather than token price alone. Neither a cheap model that needs repeated correction nor a high-reasoning model used for deterministic work is economical.
- Escalation and de-escalation: escalation requires a named trigger, such as a failed or non-converging correction round, an architecture or security judgment, ambiguous evidence, or a required independent challenge; availability is never a trigger. De-escalation to the lowest sufficient class or to a deterministic tool is expected once the difficult reasoning is settled. One task may deliberately use different classes for architecture, challenge, execution, verification, and evidence formatting, with each role and handoff declared. Strengthening a downstream phase's inputs, such as pre-declaring an expected result before execution, may lower that phase's required class, so safety controls and cost controls can coincide.
- Context economy: attempt it before escalation, but never reduce source-of-truth, role-declaration, verification, or independent-review standards to save context.
- Independent review: cross-family review may reduce correlated blind spots on high-risk work and is justified by expected evidence gain rather than by availability; it is not required for routine low-risk work. A second instance of the same model on the same surface without a genuinely independent role is not independent review.
- Provenance: meaningful Task Briefs record selection provenance for all eight facts without creating a second canonical owner for any of them; routine low-risk work may record them in the one compact field defined in `project-template/TASKS.md`.
- Current capability, availability, or price: where these materially affect a decision, verify them against current authoritative vendor sources under a separately approved research task; otherwise report them as unknown.
- Spending: David retains sole spending authority. Purchase, subscription, plan upgrade or change, paid activation, and billing-setting changes are human-only commercial and account actions that agents may recommend but only David authorizes and personally performs. Metered model usage, paid tool calls, overage, and other incremental consumption are delegable bounded spend that an approved executor may trigger only inside David's exact explicitly approved task budget or cost boundary, stopping before it is exceeded; any new or larger boundary needs new approval. Selecting a model already available inside an approved plan is not itself a purchase, subscription, activation, upgrade, or plan change, but it may still incur metered usage, overage, tool, or other incremental cost, which remains spending and must fit the approved boundary. Unknown incremental cost is reported as unknown and never treated as zero.
- No authority from capability: a stronger or more expensive model receives no additional permission for file changes, secrets, spending, Git actions, deployment, cleanup, or live execution; every approval gate applies unchanged.

## Capisco Team Loop

Project 000 coordinates roles instead of giving permanent ownership to one model. A meaningful task moves through this loop:

1. David sets the direction and approves the task brief.
2. The selected builder performs a preflight check of the workspace, baseline, and existing changes before editing.
3. The builder completes the smallest approved change and returns evidence.
4. The selected reviewer independently checks the changed files, verification, scope, and current project state.
5. Builder and reviewer may repeat bounded correction rounds until the work converges.
6. David gives final task approval.
7. Commit, push, deployment, and other release actions pass through their own approval gates.
8. The final state is verified and durable lessons return to Project 000.

Many minds may contribute, but only one approved builder may edit a working tree at a time. Review and discussion may overlap; writes to the same working tree must not. Competing builds require isolated working contexts.

### Builder-Reviewer Rotation

The Capisco Team Loop above is canonical. Builder-reviewer rotation changes only which approved agent holds each role for a task; it does not create a second workflow. The reviewer does not edit by default, findings do not expand scope without David's approval, and commit, push, and deployment remain separate gates.

### Role-Based Handoffs

- **Task Brief:** States the verified baseline, objective, scope boundary, acceptance criteria, authorized verification, forbidden actions, selected roles, and exact return evidence.
- **Builder Evidence Receipt:** Reports changed files, exact checks and results, verification limitations, temporary artifacts, cleanup state, and current Git state. It may remain concise and technical when an independent reviewer is assigned.
- **Verified Capisco Handoff:** The reviewer leads with the verified outcome, separates completed work from pending approval, names risks and scope boundaries, gives the exact next action, and adds one short everyday metaphor that explains what the result means.
- **Git / Release Closure:** After the separately approved action, reports the commit, remote or deployment result, final status, and any remaining gate. It does not reopen completed scope.

When no independent reviewer is assigned, the builder must provide both the evidence receipt and a **Self-Verified Capisco Handoff** that explicitly states no independent review occurred.

### Correction And Convergence

- Number each review round and distinguish findings closed, new findings, and findings still open.
- A review finding does not authorize a correction until David approves it or it is already inside the approved acceptance criteria.
- Keep scope unchanged unless David explicitly approves expansion.
- If the same finding survives two consecutive correction rounds, or the loop stops producing new evidence, pause and ask David to re-brief the task, change roles, or accept the stated limitation.

### Evidence Labels

| Label | Meaning |
| --- | --- |
| Official verification | The named project toolchain or required command ran successfully in the intended environment. |
| Substitute verification | An alternate harness, stub, static check, or bounded probe passed; the method and limitation are stated, and it is not presented as official verification. |
| Not verified | The check was not run or was blocked; the reason and remaining risk are stated. |

Verification claims must name the command or evidence that supports them. UI activity counters and agent summaries are not repository evidence.

Documentation-only work earns **Official verification** when the named document inspection and consistency checks complete in the intended workspace. If those checks are replaced, blocked, or not run, use **Substitute verification** or **Not verified** and state the limitation.

### Git State Vocabulary

- **No Git:** The workspace is not inside a Git repository. Do not infer any branch, commit, push, or release state.
- **Clean:** The working tree and index match the current commit.
- **Unstaged:** The working tree differs from the index.
- **Staged:** The index contains changes selected for a proposed commit.
- **Committed:** The changes exist in local Git history.
- **Pushed:** The commit exists on the named remote branch.
- **Released:** The deployment or publication result has been verified. A push to an auto-deploy branch remains release-triggering, but a completed release must still be verified.

Report every state that applies; Git states are not a single-choice sequence. Use command-derived facts and name the relevant branch or remote when needed. Do not use `staged`, `committed`, `pushed`, or `released` as informal synonyms.

## Experimental Build Lane

Use an experimental build lane when a task has meaningful UI/UX uncertainty, competing implementation approaches, or strategic value that justifies comparison.

- Give each builder the same brief, scope boundary, and acceptance criteria.
- Keep variants in separately approved, isolated working contexts. Agents must not edit the same working tree concurrently.
- Experiments are local-only by default. A push, preview deployment, or production deployment requires its own explicit approval.
- Do not include backend, database, production-data, or secret-adjacent actions unless they are explicitly approved. Secret values must never enter an experiment.
- Compare variants using reviewable evidence such as changed files, tests, screenshots, interaction checks, known limitations, and implementation complexity.
- David selects the preferred direction before integration or release.

## Human-Approved Agentic Execution

Capisco Labs uses human-approved agentic execution. The rule is approval, not physical execution.

Permission to edit is not permission to push.

Approval applies only to the specific action being approved. It does not automatically approve future chained actions, commits, pushes, deployments, or destructive cleanup.

The selected primary builder — Claude Cowork by default, Codex through a David-approved exception, or Claude Code inside its separately approved capability lane — may perform hands-on implementation and run commands in approval-gated mode, but state-changing, destructive, or release-triggering actions require explicit David approval with consequences explained first.

Codex acts as architect, technical challenger, auditor, reconciler, and next-gate designer, and takes a hands-on builder role only after asking David directly and explaining why. Claude Cowork acts as the primary hands-on partner. Claude Code acts only inside its separately approved lane. Agents may propose commands and may execute approved commands. David controls authorization and final approval, but David does not need to physically type every command. David manually carries prompts and results between work surfaces; no Claude surface may be launched headlessly, and hidden sub-agents must not replace the declared workers.

David's explicit approval in a chat or other work surface authorizes only the exact stated action. Before a task is marked `Approved Complete`, record the approval date, approved action and scope, and verified outcome in `TASKS.md`, `DECISIONS.md`, or the project's canonical closure record. Recording an approval does not broaden it.

David may run independent manual terminal checks whenever useful, especially before commit, push, deploy, or release actions.

For projects connected to automatic deployment, pushing to the configured deployment branch, such as `main`, is treated as a release action.

### Separate Approval Gates

Discussion, research, or a proposed plan does not authorize execution.

David separately approves each of the following:

- The Task Brief or execution plan becoming execution authority.
- File creation and editing.
- Implementation.
- Live execution.
- Secret-adjacent actions.
- Spending: any new or larger task budget or cost boundary, and every purchase, subscription, plan upgrade or change, paid activation, or billing-setting change, which David performs himself (`SECURITY.md` owns the spending gate).
- Dependency installation.
- Cleanup.
- Git initialization or reconfiguration.
- Staging.
- Commit.
- Remote creation or reconfiguration.
- Push.
- Deployment.
- Project-specific closure actions.

Approval of one gate does not authorize another. One explicit approval may name several gates for one bounded task, but no gate is ever implied by another. These gates apply together with the Command Authority Ladder below and do not weaken it.

### Command Authority Ladder

| Level | Command Type | Examples | Authority Rule |
| --- | --- | --- | --- |
| 1 | Inspection commands | `pwd`, `ls`, `rg`, `git ls-files`, `GIT_OPTIONAL_LOCKS=0 git ls-files --stage`, `GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard --directory`, `git hash-object` without `-w`, `git cat-file`, `rev-parse`, `symbolic-ref`, `show-ref`, and, on a native local filesystem, `GIT_OPTIONAL_LOCKS=0 git status --short --branch` and `GIT_OPTIONAL_LOCKS=0 git diff --check` | Usually safe during an approved task because they read current state, classified by actual side effect: on a bridged, mounted, networked, virtualized, synchronized, or translated filesystem, `git status` and worktree `git diff` may refresh `.git/index` stat-cache metadata, a Git-metadata write even though the logical staged state is unchanged (see Transport-Aware Git Inspection). If the approved task is inspection-only, do not proceed beyond inspection. |
| 2 | Verification commands | tests, linters, type checks, build checks, render checks | Allowed when relevant and side-effect-free. If a command creates or updates files, caches, lockfiles, snapshots, generated output, or durable environment state, treat it as Level 3 and obtain approval first. |
| 3 | State-changing local/project commands | edits, formatters, installs, commits, branch changes, state-changing verification | Require explicit David approval before execution, scoped to the specific action and affected project state. |
| 4 | High-risk / release / destructive commands | `git push`, force push, deployment-branch pushes, deploy commands, `rm`, `rm -rf`, `git reset --hard`, `git clean -fd`, production database migrations/deletes, production data changes, `.env` structural changes, secret-adjacent actions | Require explicit David awareness and approval, with the consequence explained before execution. Secret values must remain hidden and human-managed. |

### Transport-Aware Git Inspection

Commands that are logically observational, notably `git status` and worktree `git diff`, can refresh `.git/index` stat-cache metadata on bridged, mounted, networked, virtualized, synchronized, or translated filesystems, writing bytes into Git metadata during a nominally read-only check. `GIT_OPTIONAL_LOCKS=0` reduces optional locking and refresh behaviour and remains required for Git inspection, but it is not a universal byte-for-byte no-write guarantee across every Git version and transport. Verification is classified by its actual side effects (P000-0006, P000-0016).

- A logical staged-content audit uses stable semantic evidence: `GIT_OPTIONAL_LOCKS=0 git ls-files --stage`, a checksum of that exact output, `GIT_OPTIONAL_LOCKS=0 git ls-files --others --exclude-standard` (with `--directory` to list untracked directories collapsed), `git hash-object` without `-w` for explicit working files, `git cat-file` for object inspection, and `rev-parse`, `symbolic-ref`, `show-ref`, and remote inspection where relevant.
- Raw `.git/index` checksums and timestamps are observations, not durable cross-surface staged-content identities. They are never restored or normalized. An observed change in them is reported as a Git-metadata write, stating what did and did not change logically; it is not described as "no Git state changed".
- File modes presented through a bridge or translated mount may be normalized and are not native filesystem evidence. Native filesystem permissions are distinct from Git modes such as 100644; when byte-for-byte Git-metadata immutability or native mode evidence matters, verification runs through an appropriate native local lane or the limitation is reported honestly, and a required native mode remains an acceptance condition whenever the approved task requires it.
- `git status` and worktree `git diff` are not reclassified as state-changing everywhere; they remain ordinary inspection on a native local filesystem.
- Tool-managed writes into `.git`, such as editor or agent checkpoint refs and objects, are side effects to attribute and report; a task that changes only such refs is not thereby read-only. Their inspection or disposition is a separate question for a separately approved task, never an automatic cleanup requirement.
- A transport limitation does not expand authorization: an inspection-side metadata refresh authorizes no lock removal, index restoration, staging, restaging, cleanup, or other mutation. `SECURITY.md` owns lock handling and that no-cleanup consequence.

## Least-Privilege Agent Permissions

`SECURITY.md` owns the canonical least-privilege, secret-handling, Git-lock, and permission-authority rules. Apply those rules together with the Command Authority Ladder above: use the lowest permission that can complete the approved action, and never treat a blocker as automatic scope expansion.

## Human-Approved Surgical Task Loop

Prefer surgical tools over bulldozers.

For sensitive tasks, build the smallest bounded tool or probe that proves one thing and stops. New artifacts must match existing project evidence and provenance conventions unless David explicitly approves a new convention.

If live access is needed, bound it tightly: one file, one endpoint, one wallet, one block, one fixture, or one narrow target. No DB changes, label changes, broad scans, or production writes are allowed unless explicitly approved.

Inspect before cleanup. For destructive cleanup, verify the target and explain why. Temporary scripts or tools must be removed after successful use unless approved for permanent inclusion. Removal requires exact-target approval granted with the task or in a separate approval. Without that approval, leave the target in place and report the remaining cleanup; David may remove it manually.

No commit or push until final changed files are reviewed and approved.

### Task Verification Ladder

1. Self-check / selftest.
2. Bounded execution.
3. Targeted tests.
4. Full relevant test suite.
5. Diff hygiene check: `GIT_OPTIONAL_LOCKS=0 git diff --cached --check` for staged content; worktree `git diff --check` only on a native local filesystem (see Transport-Aware Git Inspection).
6. Git state check by logical inspection: `git ls-files --stage`, `git ls-files --others --exclude-standard --directory`, `rev-parse`, and `symbolic-ref`, with `git status` as ordinary inspection on a native local filesystem.
7. Cleanup temporary tools using exact-target approval.
8. Final human review.
9. Commit, push, and deployment only after their separate approvals.

## Who Makes Each File

This table describes the standard Capisco Labs file set. A file may remain absent from a specific workspace when its creation is explicitly deferred.

`Primary Owner` means the default steward or drafter. It does not grant exclusive editing rights, permanent builder status, or standing command authority; the approved task roles govern each piece of work.

| File | Primary Owner | Purpose |
| --- | --- | --- |
| `README.md` | Codex with David approval | Explain project identity and usage. |
| `CONSTITUTION.md` | David + ChatGPT + Codex | Preserve stable principles and boundaries. |
| `PLAYBOOK.md` | Codex with David approval | Define workflow and operating rules. |
| `PROJECT_STATUS.md` | Codex when project state changes; David approves major changes | Keep current phase, focus, next action, and risks visible. |
| `TASKS.md` | Selected builder and reviewer with David approval | Track current work, role assignments, evidence, and approval gates. |
| `DECISIONS.md` | Codex after approval | Append-only decision record. |
| `AGENTS.md` | Codex with David approval | Canonical shared behavior contract for AI agents. |
| `CLAUDE.md` | Codex / Claude Code | Thin Claude Code adapter that imports `AGENTS.md`. |
| `SECURITY.md` | Codex with David approval | Security rules and secret-handling boundaries. |

## Project Lifecycle

### 1. Discovery

ChatGPT and David explore the full idea. The output can be a Word overview, rough outline, product thesis, or strategic brief.

### 2. Challenge

Claude Cowork challenges the idea by default inside the home workflow, reviewing for weak assumptions, missing risks, unclear user value, and overbuilt scope. David may declare another task-specific challenger instead. The declared role determines the function; the work surface and the actual model identifier it reports must still be declared.

### 3. Codex Workspace

Codex turns the approved direction into a repo-aware operating plan, starter files, tasks, decision gates, and reviewable structure.

### 4. Selected Builder Build

Claude Cowork performs the approved implementation and verification inside the project repo as the default primary builder. Codex builds only through a David-approved exception, and Claude Code executes only inside its separately approved capability lane. The selected builder returns exact evidence to the home workflow.

### 5. Independent Review

The selected reviewer inspects the implementation and evidence without editing by default. David decides which findings become approved follow-up work.

### 6. GitHub Workflow

The repo becomes the durable source of truth. Important work should be visible in commits, diffs, status files, decisions, and review notes.

## AI Debate Protocol

Use debate when the next move has strategic weight, user-risk, security-risk, or scope-risk, or when workers disagree. The protocol is extensible: future agents and models may join a debate with declared task-specific roles — temporary researcher, domain specialist, strengthener, challenger, builder, or reviewer — and joining a debate grants no standing authority.

1. State the proposal and its evidence baseline.
2. Assign a task-specific strengthening role.
3. Assign a task-specific challenging role.
4. Permit bounded challenge and rechallenge rounds under the correction-and-convergence stop rule.
5. Verify factual claims against source evidence.
6. Codex reconciles disagreements into explicit options.
7. David selects and approves the next action.
8. One approved writer executes the approved action.
9. The result is verified separately from the writer that produced it.

Codex and Claude Cowork both provide technical opinions and challenge notes. Only one approved builder may write to a working tree at a time. A finding does not authorize a correction. Debate does not authorize file changes, secrets, spending, live actions, Git actions, or release actions. Record approved outcomes in `DECISIONS.md`.

Debate is for decisions, not endless motion. Once David approves a path, the team moves to execution.

## Work In Progress Limit

Capisco Labs should hold at most:

- 1 active build.
- 1 active discovery idea.

Anything else goes into backlog, archive, or parking lot until capacity opens.

## Decision Gate Questions

Before a project moves forward, answer:

- What problem are we solving?
- Who is this for?
- What evidence says this is worth doing?
- What is the smallest useful operating version?
- What must not be built yet?
- What are the security or trust risks?
- What file becomes the source of truth?
- What approval is needed before the next phase?

## Knowledge Return Loop

Every real project should return useful lessons to Project 000.

Return only durable lessons:

- Better file patterns.
- Better review gates.
- Better AI role boundaries.
- Better security rules.
- Better workflow rules.
- Better model-to-task fit and tool limitations.
- Better handoff or verification language.
- Causes of repeated correction rounds.
- Mistakes that should not repeat.

Do not copy project-specific product content into Project 000 unless it changes the general operating model.

## Standard Structure vs Project-Specific Content

Project 000 defines the standard structure. Child projects own their specific product truth.

Standard files keep the team aligned. Project-specific files capture the actual market, users, architecture, tests, risks, and decisions of the child project.

New projects should use the Project 000 template names by default. Existing projects must be inspected before adoption: map established files to the standard functions, declare the canonical mapping in `README.md`, and add only missing functions. Do not create duplicate sources of truth or rename established files without approval.

`AGENTS.md` is the canonical cross-agent contract. Tool-specific files such as `CLAUDE.md` should stay thin and point back to it. A repeated, stable workflow may later become a skill only after real use proves it reusable and the discovery convention for each target tool has been verified. Do not assume one skill directory serves every tool, and do not create a top-level `SKILLS.md`.

This `PLAYBOOK.md` owns the canonical Capisco Labs workflow. Child templates should restate only the concise rules agents need while working.

## Document Precedence

- `CONSTITUTION.md` defines the stable mission, principles, and non-goals.
- `SECURITY.md` governs security, secrets, least privilege, spending, and approval-gated risk. Lower-level files and task approvals may tighten these rules but must not weaken them.
- `PLAYBOOK.md` governs the shared Capisco Labs workflow.
- A child project's `README.md` governs its identity and canonical-file mapping, while its `AGENTS.md` applies shared behavior to that project.
- Tool-specific adapters such as `CLAUDE.md` may add tool guidance but must not override `AGENTS.md`.
- `TASKS.md` and a Task Brief narrow the current assignment; they do not override higher-level boundaries.

`DECISIONS.md` records approved changes. When a decision changes an operating rule, update the canonical owner in the same approved task. If files conflict or precedence is unclear, stop and ask David before acting.

## Project 000 Activation

Project 000 activation is the separately approved transition from a draft operating kernel to an active, versioned operating repository. Activation is complete only when:

1. The operating-kernel coherence correction is accepted.
2. The workspace has a portable folder name without accidental path-hostile suffixes, such as a trailing colon.
3. Root `AGENTS.md`, `CLAUDE.md`, `TASKS.md`, and `.gitignore` are separately approved and created.
4. A final inspection-only coherence audit passes after the folder rename and root-file decisions.
5. Git initialization and the baseline commit are separately approved, executed, and verified.

The first child-project adoption is the validation trial after activation. Creating a remote or pushing remains a separate approval gate and is not implied by activation.

## Source Of Truth Rule

Chats are work surfaces. The repo is the source of truth.

Word and PDF files can help review and export thinking, but they should not become the canonical source for active projects.
````

### SECURITY.md

Expected blob: `3804b56f566d94ca9cd622a2b4639e706ab5f878` — replace the entire file with exactly the following (final newline included):

````text
# Security

Security is a standing rule for every Capisco Labs project. This file is the canonical Project 000 policy for secret handling, approval-gated security actions, least-privilege permissions, the spending gate, and Git-lock and index guidance.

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
````

### CLAUDE.md

Expected blob: `ef18619872ada1c72da483967d937cf91def5a82` — replace the entire file with exactly the following (final newline included):

````text
@AGENTS.md

# Claude Code Notes

- Claude Code in VS Code is an optional capability and acceleration lane for Project 000. It is a different surface from Claude Cowork; the two are never one worker.
- Act only inside a separately approved Claude Code task that arrives as its own complete, self-contained prompt from the home workflow.
- Return exact evidence to the Codex–Claude Cowork home workflow instead of opening a parallel workflow.
- No implied authority for Git initialization or reconfiguration, staging, commit, remote creation or reconfiguration, push, deployment, secrets, dependency installation, or cleanup; each requires its own explicit approval.
- Derive Git state from the logical read-only commands in `AGENTS.md`, never from memory or chat. Staging, commit, remote creation or reconfiguration, push, and deployment stay separately approved.
- Declare the actual model identifier this surface reports for each task; a role or surface name never implies a model, and model capability confers no authority (`PLAYBOOK.md` owns the routing policy). Purchases, subscriptions, plan changes, paid activations, and billing changes are human-only, and metered or paid usage stays inside David's approved task cost boundary (`SECURITY.md` owns the spending gate).
- Use plan mode before large edits, keep changes small and reviewable, and explain destructive, state-changing, or release-triggering commands before asking to run them.
- Request only the minimum permission needed for the exact approved task; a blocker or an available capability does not expand scope.
- When acting as reviewer, inspect without editing, and never label your own work independently reviewed.
- `SECURITY.md` owns secret handling, approval-gated commands, least privilege, the spending gate, and `.git/index.lock` and index guidance; follow it.
````

### project-template/AGENTS.md

Expected blob: `cf1ff9c2d7d32e3e5268e2e00ed6628e62d36ef5` — replace the entire file with exactly the following (final newline included):

````text
# Agents

## Project Identity

- Project name: `[PROJECT NAME]`
- Project purpose: `[ONE OR TWO SENTENCES]`
- Source of truth: this repo.
- Final approval: David.

## Universal Capisco Labs Rules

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

## Adaptive Builder Selection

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

### Default Role Assignment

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
6. The final human-facing handoff separates completed work from pending approval, gives the exact next action, and includes a short Capisco explanation: one familiar everyday metaphor explaining what the result means, why it matters, and what happens next.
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
````

### project-template/SECURITY.md

Expected blob: `1a85a37d355662bda6f5a09afc5738b55e8be0a3` — replace the entire file with exactly the following (final newline included):

````text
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
````

### project-template/TASKS.md

Expected blob: `2a577e34cbef8f4df452c5d485affe15c667a57a` — replace the entire file with exactly the following (final newline included):

````text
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
````

