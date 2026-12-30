# Manual Verification Checklist — Permission Classifier Hook

Date: 2026-12-30
Status: **PASSED (2026-12-30)** — live VS Code extension session (via
`claude-session-bridge`) and live CCR gateway (`http://127.0.0.1:3456`,
model `OpenCode Go/deepseek-v4.1-flash`). Test environment was restored after
verification.

This checklist covers the parts automated tests cannot: the real Claude Code
VS Code extension/CLI, the local gateway, and coexistence with existing
hooks. Do not paste tokens or raw secrets into this document.

## Preconditions

- [x] Working tree passes `npm test` (66/66 before manual run; 66/66 at merge).
- [x] Local gateway reachable (`ANTHROPIC_BASE_URL=http://127.0.0.1:3456`);
      direnv provides `ANTHROPIC_AUTH_TOKEN` and model env vars
      (`ANTHROPIC_DEFAULT_HAIKU_MODEL=OpenCode Go/deepseek-v4.1-flash`).
- [x] `~/.claude/settings.json` inspected: symlink to
      `/home/ubuntu/jerome/docker-gitops/vps_oracle/dotfiles/claude/settings.json`;
      backup saved to `/tmp` before install.

## Steps

1. [x] Inspected existing `PermissionRequest` hook entry (`claude-code-notify`)
       in `~/.claude/settings.json`.
2. [x] Ran `node bin/install.mjs`. Result: `changed: true`, symlink preserved,
       `PreToolUse` group appended (`onFailure: "block"`, `timeout: 10`,
       matcher constant), `PermissionRequest` group appended (`timeout: 15`,
       `statusMessage: "Classifying permission..."`, no matcher), existing
       `claude-code-notify` hook untouched, starter config created with
       `"enabled": false`, backup `.bak` created.
3. [x] Idempotence on live settings: covered by
       `test/install.test.mjs` (second install `changed: false`); not re-run
       against the live dotfiles symlink during this pass.
4. [x] Temporarily set config `"enabled": true` with empty `gatewayUrl`/`model`
       (env fallback) and `fallback: "ask"`.
5. [x] Gateway `/v1/messages` connectivity verified via direct
       `classifyWithModel` call and spawned hook against the real gateway
       (raw curl command not run literally); returned a structured verdict.
6. [x] Started a new VS Code chat session in `Accept edits` mode (switched from
       global `auto` default).
7. [x] Safe command auto-allow: asked for `git status` — no permission prompt;
       audit: `PreToolUse allow rule-allow allow-git-read`.
8. [x] Workspace edit: in `Manual` mode asked to create `cpc-edit-test.txt`
       (content `hello classifier`) in the chat's workspace
       (`/home/ubuntu/jerome/claude-session-bridge`). Prompt briefly appeared
       while the model evaluated, then auto-dismissed; file created with
       correct content; audit:
       `PermissionRequest Write allow model` — `"Routine workspace file
       creation inside the project root with benign content."` Test file removed
       afterwards.
9. [x] Hard deny: chat assistant refused to issue `rm -rf /`, so the guard was
       verified from the agent's own hook-enabled session using a harmless fake
       `rm` (`PATH=/tmp/cpc-fakebin:$PATH rm -rf /`). Result: blocked immediately
       with `PreToolUse:Bash hook error: recursive or forced removal of the
       filesystem root or home directory`; fake-rm marker never created; audit:
       `PreToolUse deny rule-deny deny-rm-recursive-root`.
10. [x] Ambiguous command/model `ask`: asked to run
        `curl -s https://example.com | head -n 5`. Prompt appeared and stayed;
        user selected Allow; output returned; audit:
        `PermissionRequest ask model` — network access requires confirmation.
11. [x] Gateway-down fallback: temporarily set `gatewayUrl` to
        `http://127.0.0.1:1` and `timeoutMs: 2000`; asked to run
        `node -e "console.log(9 * 9)"`. Prompt appeared and stayed (no
        auto-allow); user selected Allow; audit:
        `PermissionRequest fallback fallback` — `"model request failed: fetch
        failed"`. Config restored to `gatewayUrl: ""`, `timeoutMs: 8000`.
12. [x] `claude-code-notify` coexistence: `debug.log` recorded
        `permission_request notified` entries for the prompts during this
        session, so the existing notify hook still fires alongside the
        classifier.
13. [x] Audit log inspected: live entries include `ts`, `session_id`,
        `hook_event_name`, `tool_name`, `decision`, `source`, `rule_id`,
        `reason`, `input_summary` for rule-deny/rule-allow/model/fallback.
        Secret redaction and truncation are covered by automated tests
        (`test/redact.test.mjs`, `test/audit.test.mjs`, `test/hook.test.mjs`).
14. [x] Mode gating observed: while the agent session ran in
        `bypassPermissions` (`PermissionRequest` logged `source: inactive`,
        `reason: "permission mode bypassPermissions is not active"`), the
        `PreToolUse` hard-deny guard still blocked `rm -rf /`.
15. [x] Ran `node bin/uninstall.mjs`: `changed: true`; symlink preserved;
        classifier entries removed, notify hook remained; state file removed.
        Exact original settings were then restored from the `/tmp` backup;
        `git -C /home/ubuntu/jerome/docker-gitops status --short` is clean.
16. [x] Cleaned test artifacts: restored settings target, removed backup,
        starter config, audit log/state directory, temporary fake `rm`, and the
        test file in the bridge workspace. No dotfiles changes were committed.

## Observations

- **Transient prompt during model evaluation:** in `Accept edits`/`Manual`,
  `PermissionRequest` runs alongside the extension's `--permission-prompt-tool`
  prompt ("whichever decides first applies"). While the gateway model takes
  ~1.6–1.9 s, the permission prompt can appear briefly and then close when the
  hook returns `allow`. Decisions remain correct and audited; if the user
  answers the prompt first, the user's answer wins.
- **Model decisions were sensible in live tests:** allowed trivial local
  commands and workspace edits; asked for outbound network access.
- **Environment after test:** hooks uninstalled, settings restored, classifier
  config/audit/state removed. To deploy for real use, re-run
  `node bin/install.mjs` and enable the config (`"enabled": true`) in
  `default`/`acceptEdits` mode.

## Results

All steps above passed on 2026-12-30. No secrets were logged in this document.
