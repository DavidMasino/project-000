# `srt` OS Sandbox (Anthropic sandbox-runtime)

Verified against `srt 0.0.83` (`~/.local/bin/srt`) on macOS, 2026-12-02. Copy `srt-settings.example.json` to `~/.srt-settings.json` (human, once) or pass it with `--settings`.

**Run a builder command inside the sandbox (from the repo root):**
```bash
srt --settings srt/srt-settings.example.json node --test tests/*.test.mjs
srt --settings srt/srt-settings.example.json -c 'node bin/project000.mjs check .'
```

**What the example enforces:**
- Network: `allowedDomains: []` → all outbound network blocked by default.
- Reads: denies `**/.env`, `**/.env.*`, `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`.
- Writes: only the workspace (`.`) and `/tmp`; `.env` and `.git/hooks` stay write-denied.
- Add domains to `network.allowedDomains` only with David's explicit GO.
