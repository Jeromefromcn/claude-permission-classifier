## What & why

Describe the change and the problem it solves. One logical change per PR.

## Checklist

- [ ] `npm test` passes
- [ ] `CHANGELOG.md` updated
- [ ] Docs updated honestly (including limitations and out-of-scope items)
- [ ] No secrets, tokens, or raw hook payloads committed
- [ ] No patching Claude Code, the VS Code extension, or `claude-session-bridge`; no synthesized server-side `safeguard_results`
- [ ] Classification changes keep the fail-safe behavior: never auto-approve on timeout, crash, invalid config, or malformed model output, and `tool_input` is treated as untrusted
- [ ] Committed text in English
