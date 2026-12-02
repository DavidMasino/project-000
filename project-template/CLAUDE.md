@AGENTS.md

# Claude Code Notes

- Claude Code in VS Code is an optional capability and acceleration lane for this project, separate from Claude Cowork; the two are never one worker.
- Act only inside a separately approved Claude Code task that arrives as its own complete, self-contained prompt from the home workflow, and return exact evidence to that workflow.
- Do not assume permanent builder status; a role assignment applies only to the approved task.
- No implied authority for Git initialization or reconfiguration, staging, commit, remote creation or reconfiguration, push, deployment, secrets, dependency installation, or cleanup; each requires its own explicit approval.
- When acting as reviewer, inspect without editing unless David separately approves a role change or follow-up task.
- Use plan mode before large edits; keep changes small and reviewable.
- Ask before destructive, state-changing, or release-triggering commands and explain the consequence first.
- Request only the minimum permission needed for the exact approved task; a blocker or an available capability does not expand scope.
- `SECURITY.md` owns secret handling, approval-gated commands, least privilege, and `.git/index.lock` guidance; follow it.
