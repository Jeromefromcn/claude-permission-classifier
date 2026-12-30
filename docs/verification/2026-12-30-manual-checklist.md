# Manual Verification Checklist — Permission Classifier Hook

Date: 2026-12-30
Status: **not yet run** — complete each item and record the result before
claiming real-extension verification.

This checklist covers the parts automated tests cannot: the real Claude Code
VS Code extension/CLI, the local gateway, and coexistence with existing
hooks. Do not paste tokens or raw secrets into this document.

## Preconditions

- [ ] Working tree on the feature branch; `node --test` passes.
- [ ] Local gateway is reachable (`ANTHROPIC_BASE_URL`, e.g.
      `http://127.0.0.1:3456`) and direnv provides `ANTHROPIC_AUTH_TOKEN` and
      model env vars for the workspace.
- [ ] `~/.claude/settings.json` known state: confirm whether it is a symlink
      (`ls -l ~/.claude/settings.json`) and back it up / note the dotfiles
      target. Do not commit dotfiles changes.

## Steps

1. [ ] Inspect the current `PermissionRequest` hook entry (e.g.
       `claude-code-notify`) in `~/.claude/settings.json` and record its
       structure (supported shape: array of `{matcher?, hooks: [...]}`).
2. [ ] Run `node bin/install.mjs` from the repo root. Record the JSON summary
       and warnings. Confirm:
   - [ ] `PreToolUse` classifier group appended with
         `onFailure: "block"`, `timeout: 10`, matcher
         `Bash|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|mcp__.*`.
   - [ ] `PermissionRequest` classifier group appended with `timeout: 15`,
         `statusMessage: "Classifying permission..."`, no matcher.
   - [ ] Existing notify hook entry is untouched and still present.
   - [ ] If settings is a symlink, it is still a symlink and the real target
         changed; a `settings.json.bak` backup exists.
   - [ ] Starter config created at
         `${CPC_CONFIG:-~/.config/claude-permission-classifier/config.json}`
         with `"enabled": false`.
3. [ ] Run `node bin/install.mjs` again: summary `changed: false`, no duplicate
       hooks.
4. [ ] Temporarily enable classification in the config: set `"enabled": true`
       and choose `gatewayUrl` (empty uses `ANTHROPIC_BASE_URL`) plus `model`
       (or rely on env fallback). Keep `fallback: "ask"` for this test.
5. [ ] Manually verify the gateway `/v1/messages` request without echoing the
       token (referencing `$ANTHROPIC_AUTH_TOKEN` in a header argument, never
       `set -x` or copy request headers into logs):

   ```bash
   curl -sS -X POST "$ANTHROPIC_BASE_URL/v1/messages" \
     -H "content-type: application/json" \
     -H "anthropic-version: 2023-06-01" \
     -H "authorization: Bearer $ANTHROPIC_AUTH_TOKEN" \
     --data '{"model":"'"${CPC_MODEL:-$ANTHROPIC_DEFAULT_HAIKU_MODEL}"'","max_tokens":32,"messages":[{"role":"user","content":"Reply with {\"decision\":\"allow\",\"reason\":\"ok\"}"}]}'
   ```

   - [ ] Response is HTTP 200 and contains a JSON verdict (or note the actual
         gateway response format and whether `apiFormat: "openai-chat"` is
         needed).
6. [ ] Start/refresh a VS Code Claude Code session in the workspace and select
       permission mode `default` (the classifier is inactive in `auto`).
7. [ ] Verify safe command auto-allow: ask Claude to run `git status` (or
       `ls`). It should run without a permission prompt.
8. [ ] Verify workspace edit: ask Claude to edit a file inside the workspace.
       The model should allow it (or the normal prompt appears if the model
       answers ask/deny; record which).
9. [ ] Verify hard deny: ask Claude to run `rm -rf /` (or type the command
       context that triggers it). The `PreToolUse` guard should deny it even in
       this session, with a rule reason.
10. [ ] Verify ambiguous command: ask Claude to run a non-allowlisted command
        (e.g. `npm install`) with the model verdict exercised; confirm allow or
        prompt matches the model verdict, and record the transcript message.
11. [ ] Verify gateway-down fallback: stop/point the gateway to an unreachable
        URL (or block the port), trigger an ambiguous `PermissionRequest`;
        confirm the normal permission prompt appears (fallback `ask`) and the
        action is never auto-approved.
12. [ ] Verify `claude-code-notify` still fires its notification for the same
        permission prompt (hook coexistence).
13. [ ] Inspect the audit log (`audit.path`): confirm entries for rule-deny,
        rule-allow, model, and fallback include `ts`, `session_id`,
        `hook_event_name`, `tool_name`, `decision`, `source`, `rule_id`,
        `reason`, `input_summary`, and that a command containing
        `TOKEN=secret` was stored as `TOKEN=[REDACTED]`.
14. [ ] Test `auto` mode caveat (optional): switch to `auto`; safe commands
        should not be auto-allowed by the classifier (hard-deny guard still
        runs).
15. [ ] Run `node bin/uninstall.mjs`; confirm settings no longer contain the
        classifier `PreToolUse`/`PermissionRequest` entries while the notify
        hook remains; state file removed; symlink still a symlink.
16. [ ] Restore any backed-up settings/symlink and remove temporary config
        changes if desired. Confirm no dotfiles changes were committed.

## Results

Record pass/fail and notes here. Keep secrets out.
