# Project 000 — Antigravity Plugin

1-click local plugin bundle that gives the **Antigravity Architect seat (only)** read-only, offline, zero-LLM-spend Project 000 context through the local `project000 mcp` stdio server. Codex and Claude Code stay isolated without MCP.

## What's Inside

| File | Purpose |
| :--- | :--- |
| `plugin.json` | Plugin manifest (name, version, logo, 3 suggested prompts). |
| `mcp_config.json` | Registers the `project000` MCP server (`project000 mcp`) — no machine-specific paths. |
| `skills/project000-architect/SKILL.md` | Teaches the Architect when to call the 5 `project000_*` tools. |
| `assets/logo.svg` | Plugin logo (copy of the repo `assets/logo.svg`). |

## Install (Local)

1. Put the CLI on your `PATH` from your Project 000 clone (Node.js >= 22):

   ```bash
   npm link            # run inside your project-000 clone; exposes the `project000` command
   project000 mcp --help
   ```

2. Symlink this folder into Antigravity's plugin directory:

   ```bash
   mkdir -p ~/.gemini/config/plugins
   ln -s "$PWD/antigravity-plugin" ~/.gemini/config/plugins/project-000
   ```

3. Restart Antigravity. The `project000` MCP server and the `project000-architect` skill load automatically.

## Optional: Pin One Repo

By default every tool targets the server's working directory (or an explicit `target` argument). To lock the server to a single repository root, edit your **local** `mcp_config.json` copy:

```json
{ "mcpServers": { "project000": { "command": "project000", "args": ["mcp", "--root", "/path/to/your/repo"] } } }
```

Any other `target` is then refused.

## Safety

- Strictly read-only and offline: zero file writes, zero Git mutations, zero network, zero LLM calls.
- `.env`, credential files (`.docker/config.json`, `.kube/config`, keys), symlinks, hard links, and FIFOs are refused before any open.
- `project000_doctor` only checks whether tools exist on `PATH`; it never executes `gh`, `codex`, or `claude`.
