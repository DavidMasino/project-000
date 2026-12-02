# `srt` OS Sandbox (Anthropic sandbox-runtime)

Verified against `srt 0.0.83` (`~/.local/bin/srt`) on macOS, 2026-12-02: config loads with zero warnings (`srt -d`). Copy `srt-settings.example.json` to `~/.srt-settings.json` (human, once) or pass it with `--settings`.

**Run a builder command inside the sandbox (from the repo root):**
```bash
srt --settings srt/srt-settings.example.json node --test tests/*.test.mjs
srt --settings srt/srt-settings.example.json -c 'node bin/project000.mjs check .'
```

**What the example enforces (macOS):**
- Network: `allowedDomains: []` → all outbound network blocked by default.
- Reads denied: `**/.env`, `**/.env.*` (workspace) + `/Users/**/.env`, `/Users/**/.env.*` (sibling projects), `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`.
- Writes allowed: workspace (`.`), `/tmp` (`/private/tmp`), plus `srt` built-ins: child stdio, `/tmp/claude` (`$TMPDIR` inside the sandbox), `~/.npm/_logs`, `~/.claude/debug`.
- Writes denied: `.env`, `**/.env`, `**/.env.*`, `.git/hooks` (globs apply on macOS; on Linux `denyWrite` globs are skipped — literal paths only).
- `srt` always write-blocks shell rc files, `.gitconfig`, `.vscode/`, `.git/hooks/`, `.git/config` (mandatory denies).
- Not verified: live `.env` read-denial (testing it would mean touching secrets). Add domains only with David's explicit GO.
