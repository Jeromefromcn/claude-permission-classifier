# Contributing

Thanks for helping improve claude-permission-classifier.

## Development

- Runtime requires Node.js >= 20 (ESM) and has zero runtime dependencies.
- Run the test suite: `node --test` (or `npm test`).

## Ground rules

- Use only supported Claude Code hook extension points and documented output
  schemas (`hookSpecificOutput` for `PreToolUse` and `PermissionRequest`).
- Never patch Claude Code, the VS Code extension, or `claude-session-bridge`, and
  never synthesize server-side `safeguard_results`.
- Classification calls the configured gateway API directly as a single HTTP
  request; never spawn `claude -p` or an Agent SDK agent.
- Treat `tool_input` as untrusted data: no shell interpolation and no `eval`.
- Never auto-approve on timeout, crash, invalid config, or malformed model
  output; the default fallback is ask/silent.
- Credentials come only from the process environment (`ANTHROPIC_AUTH_TOKEN`).
  Never commit, log, or place them in config or payloads.
- The installer must preserve a symlinked `~/.claude/settings.json` and must never
  commit dotfiles.
- All committed text (code, docs, commit messages, PRs) must be in English.

## Pull requests

- One logical change per PR.
- Add or update tests for behavior changes; keep the suite green.
- Update `CHANGELOG.md`.
- Update docs/status honestly when behavior or limitations change.
- Keep the fail-safe behavior intact.
