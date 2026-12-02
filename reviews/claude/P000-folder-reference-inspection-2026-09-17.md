# Project 000 — Folder-reference blocker inspection (read-only report for Codex review)

Date: 2026-09-17 (Europe/Rome). No execution was authorized by the inspection prompt and none was performed.

## 1. Declaration

- Work surface: Claude Cowork (cloud session linked to David's Mac; the canonical folder was read through the desktop bridge mount). Role: independent inspector/reviewer, read-only. Ordinary plan use, no additional spend.
- Model identifier: this surface is configured as `claude-fable-5-1`; the runtime states the serving model can differ from the configured identifier, so this is the declared configured ID, not a runtime-verified one.
- Side effects: no file in the canonical or obsolete folder was created, edited, moved or deleted; no `.git` write was made by my commands; no task, app, or Git setting was touched. Disclosures: (a) to read Codex source I made a shallow sparse clone of github.com/openai/codex inside this cloud session's scratch area, not on David's Mac and not in the repo; (b) one temporary file was written and removed in the bridge VM's `/tmp` (outside the connected folders) for a README object comparison.

## 2. Workspace baseline (logical read-only commands from `AGENTS.md`, run in the canonical folder)

- `GIT_OPTIONAL_LOCKS=0 git rev-parse --is-inside-work-tree` → `true`; `git symbolic-ref HEAD` → `refs/heads/main`; `.git/refs/heads/` is empty (unborn `main`, no commit).
- `GIT_OPTIONAL_LOCKS=0 git ls-files --stage | cksum` → `3970795870 1250` (matches the stated fingerprint; 18 entries, all `100644`, stage 0).
- Untracked, collapsed: `_to_delete/`, `archive/`, `exports/`, `reviews/`. The four archive files are untracked, as stated.
- Unstaged edits confirmed without `git status`/worktree `git diff` (bridged mount): `README.md` worktree `31b372b7…` ≠ staged `9c00aeea…`; `DECISIONS.md` worktree `73d0a02c…` ≠ staged `c712eae7…`. Object compare (`git cat-file`): the staged `DECISIONS.md` blob is a byte-identical prefix of the working file and P000-0020 is a pure 4708-byte append; `README.md` differs from its staged blob by exactly one added bullet (the archive pointer).
- No `.git/index.lock`; `.git/index` mtime unchanged (2026-09-13 17:39:27Z). Observation: the `.git` directory's own mtime moved from 17:50Z to 17:54:01Z during this session while `index` did not change; my commands take no locks, so I attribute it to something else on the Mac issuing `git status`-like checks (editor or app), but attribution is not proven. Reported, not explained away.
- Native file modes are not observable through the bridge (everything presents as 0600): native-mode evidence is Not verified. Content checks below are Official verification for content identity, self-performed, no independent review.

## 3. Preserved artifacts and P000-0020 record — pass

Recomputed in the workspace with `stat`, `sha256sum`, and `cmp`:

| File in `archive/t007-source-artifacts/` | Bytes | SHA-256 (prefix) | = P000-0020 table | byte-identical to original in `…Blueprint:/Claude outputs/` |
| --- | ---: | --- | --- | --- |
| `HANDOFF-T007.md` | 166370 | `5fd932ed…1faba` | yes | yes |
| `P000-0019-packet-v2.zip` | 232844 | `dd029089…3e134` | yes | yes |
| `P000-0019-packet-v3.zip` | 244645 | `25d32d6d…302a7f` | yes | yes |
| `T007-approval-to-quote.md` | 2589 | `25f91b24…7836e2` | yes | yes |

Cross-checks: the handoff hash equals the one David named in the approval quoted in the P000-0019 acceptance record, and the approval-artifact hash equals the one cited there. All four originals remain in place; nothing was deleted. `README.md` points to the archive; `DECISIONS.md` ends with P000-0020 and no earlier heading changed.

## 4. Findings on the four task-folder references

Context: the four items are Codex threads as returned by the app-server `thread/list` API. `notLoaded` is the protocol's `ThreadStatus::NotLoaded` (thread not currently loaded in memory) — normal for idle history, not an error. The listed `cwd` is defined in the protocol as "Working directory captured for the thread", i.e., the creation-time path.

A. No supported method exists to change an existing thread's recorded working directory while keeping its identity — not in the app UI, not in the CLI, not in the documented API.

- App docs (Projects and chats): "New chats start in the primary folder." / "To change the default working directory, point to a folder and select Make primary." Nothing for existing chats; no move-chat-to-project action is documented.
- App-server docs: `thread/metadata/update` patches `isPinned`/`gitInfo` only; no documented method changes a thread's `cwd`. The docs also state the app-server command and WebSocket transport are experimental and not supported for production workloads.
- Open feature requests in openai/codex confirm the gap and ask for exactly this: #15347 (Mar 2026, open; #18174 closed as its duplicate), #26836, #28530 (Jun 2026), #28749 (Jun 2026), #25498, #11022. The only workarounds named there are unsupported edits of local state, which the safety boundary forbids.
- Source of record (main @ `3d3ae49`, 2026-09-17): the `SessionMeta` line that carries `cwd` is written only when a rollout is created; a resume opens the file for append with `meta: None`; the state-DB updater `apply_turn_context` sets `cwd` only when it is empty. Later turns run elsewhere never rewrite the captured cwd, so nothing in the product changes it.

B. Documented partial method — continue the same thread in the canonical directory (identity and transcript preserved; recorded cwd NOT changed):

    codex resume <thread-id> --cd /Users/davidmasino/code/Project-000-Capisco-Blueprint

- CLI reference: `codex resume` — "Continue a previous interactive session by ID or resume the most recent chat."; `--cd, -C` — "Set the working directory for the agent before it starts processing your request." Lookup by UUID is global (`thread/read`), not cwd-scoped, so it works even though the thread was created under the colon path. The same override exists as the documented `cwd` parameter of `thread/resume`.
- Effect: same thread ID and conversation; subsequent turns run rooted in the canonical folder (sandbox roots follow it). The listing keeps showing the colon path, and the reference itself is not repaired. Whether the desktop sidebar groups by that captured cwd or by the newer project assignment cannot be verified from here.
- Boundary: opening alone is a load (docs: resuming "doesn't update thread.updatedAt (or the rollout file's modified time) by itself"); any new turn appends to that thread's rollout and can act on the canonical repo under the chosen approval/sandbox, so it is live execution needing its own approval. It is not required for folder retirement.

C. Documented alternative that preserves the transcript but not the identity:

    codex fork <thread-id> --cd /Users/davidmasino/code/Project-000-Capisco-Blueprint

- CLI reference: "Fork a previous interactive session into a new chat, preserving the original transcript." Produces a new thread ID under the canonical cwd with `forkedFromId` pointing to the source. Message identifiers cited in `DECISIONS.md` stay in the original threads. This duplicates rather than repairs.

D. Present in source but undocumented and experimental — excluded by the boundary: `thread/metadata/update.projectId` ("provide an existing project ID to assign it"), `project/update.roots`, and `project/import.threads`. All are marked `#[experimental]` behind the `experimentalApi` opt-in and are absent from the official reference. They would change a thread's project assignment, not its captured cwd. Not proposable.

## 5. Consequence for retiring the obsolete folder

Deleting `…Blueprint:` does not touch the transcripts (rollouts live under `~/.codex/sessions/`), and CLI `codex resume <id> --cd <canonical>` keeps working, but the desktop app is reported (issues #11022, #12679, #21882; not verified by me) to show the working directory as missing for threads whose captured cwd no longer exists, making them hard to open in the app. Two of the four threads carry evidence cited in P000-0019: `019fc93c…` (David's 2026-08-05 acceptance) and `019f7a97…` (the T004 chain). The four references therefore cannot be repaired; they can be accepted as historical, superseded by forks, or their evidence preserved before retirement.

## 6. Exact proposed action (for David's separate approval; nothing executed)

Recommended: record the answer instead of routing around it.

1. Separately approved append to `DECISIONS.md` (a P000-0020 follow-up line or a P000-0021 entry): no supported control exists to change an existing Codex thread's recorded working directory; the four references are accepted as historical; `codex resume <id> --cd /Users/davidmasino/code/Project-000-Capisco-Blueprint` is the documented way to continue any of them; state-file, database, and UI-automation routes stay excluded. This satisfies P000-0020's "when the old task-folder references can be resolved through supported controls" trigger with a negative answer.
2. Before any retirement of the colon folder (its own gate), David decides whether to preserve the cited evidence from threads `019fc93c…` and `019f7a97…` in `archive/` (a proposal only; the two artifacts already archived do not cover those messages).
3. Optional, per thread and only if one must be worked in again: the `codex resume … --cd …` command above, accepting that the listing keeps the old path.

Not proposed: forks (duplicates), experimental `projectId` reassignment, rollout or SQLite edits, AppleScript or other UI automation, permission changes, or launching agents.

## 7. Observations outside the assigned scope (awareness only, no action proposed)

- `.git/FETCH_HEAD` exists, 0 bytes, mtime 2026-09-15T20:46:27Z. No configured remote is expected and nothing in `DECISIONS.md`/`TASKS.md` records a fetch on that date; a fetch-like or tool action writes that file. Attribution unknown; worth a separately approved look.
- `.git/refs/codex/` is present (already recorded as an open question).
- The staged `DECISIONS.md` blob `c712eae7…` already contains the P000-0019 acceptance record, and the index mtime is 2026-09-13, which implies that record was appended and restaged on 2026-09-13 (fingerprint moved from `1967945574 1250` to `3970795870 1250`). `PROJECT_STATUS.md` and `TASKS.md` still describe the 2026-09-06 state, and no canonical entry records that 2026-09-13 append/restaging; it may exist in chat receipts. Flagged for record completeness.

## Sources

- Codex CLI reference (`codex resume`, `codex fork`, `--cd`): https://developers.openai.com/codex/cli/reference (serves https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- Codex app-server reference (`thread/resume` overrides, `thread/list` cwd filter, `thread/metadata/update`, experimental opt-in): https://developers.openai.com/codex/app-server (serves https://learn.chatgpt.com/docs/app-server)
- Projects and chats (primary folder, "Make primary"): https://learn.chatgpt.com/codex/projects
- Protocol source (`ThreadResumeParams.cwd`, `Thread.cwd`, `ThreadListParams.cwd`, `ThreadMetadataUpdateParams.projectId`, `project/*`): https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/v2/thread.rs and the sibling `thread_data.rs`, `project.rs`
- Persistence source (`SessionMeta` on create only; `apply_turn_context` fills cwd only when empty): `codex-rs/rollout/src/recorder.rs`, `codex-rs/state/src/extract.rs` in https://github.com/openai/codex
- PR "Respect resume cwd overrides for idle cached threads": https://github.com/openai/codex/pull/24528
- Feature requests: https://github.com/openai/codex/issues/15347 · https://github.com/openai/codex/issues/18174 · https://github.com/openai/codex/issues/26836 · https://github.com/openai/codex/issues/28530 · https://github.com/openai/codex/issues/28749 · https://github.com/openai/codex/issues/25498 · https://github.com/openai/codex/issues/11022 · https://github.com/openai/codex/issues/12679 · https://github.com/openai/codex/issues/4791
