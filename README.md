# claude-permission-classifier

[![CI](https://github.com/Jeromefromcn/claude-permission-classifier/actions/workflows/ci.yml/badge.svg)](https://github.com/Jeromefromcn/claude-permission-classifier/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A local permission policy for Claude Code built with supported hooks
(`PreToolUse` + `PermissionRequest`). It provides auto-mode-like approval on a
stack using a local Anthropic-compatible LLM gateway with non-Claude models,
where Claude Code's server-side auto-mode classifier is unreachable and the
client-side fallback classifier retires on 2027-02-16.

Status: **implemented** (2026-12-30). See the approved design at
[`docs/superpowers/specs/2026-12-30-permission-classifier-hook-design.md`](docs/superpowers/specs/2026-12-30-permission-classifier-hook-design.md)
and background at [`docs/problem-background.md`](docs/problem-background.md).

## Why this exists

Claude Code's `auto` permission mode relies on a server-side classifier to
decide whether an action can run without asking. That review requires a Claude
model and a gateway that forwards `safeguards` / beta headers and returns
`safeguard_results`. A local protocol-translation gateway forwarding to
non-Claude models cannot provide it, and the client-side fallback classifier is
being retired. This project replaces the check with a local policy driven by
Claude Code's documented hook extension points — without patching Claude Code
or faking server-side results.

## How it works

- **`PreToolUse` hard-deny guard**: deterministic rules run in every permission
  mode on risk-bearing tools (`Bash|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|mcp__.*`).
  It denies clearly dangerous actions (even when an allow rule would match),
  fast-path-allows simple read-only commands only in `default`/`acceptEdits`
  when the classifier is enabled, and is fail-closed (`onFailure: "block"`;
  internal errors return deny). It never calls the model.
- **`PermissionRequest` classifier**: runs only when Claude Code is about to
  prompt. Deterministic deny/allow rules run first; ambiguous actions call the
  configured local gateway model directly (single HTTP request, no tools, no
  agent subprocess). It returns `allow`/`deny` or stays silent, which lets the
  normal permission prompt appear (`ask`). Model timeout/error/unparseable
  output follows `fallback` (`ask` by default, or `deny`).
- Consent/control tools (`ExitPlanMode`, `AskUserQuestion`, `EnterPlanMode`)
  are never auto-allowed or sent to the model.

## Requirements

- Node.js >= 20 (ESM, zero runtime dependencies).
- Claude Code with `PreToolUse` and `PermissionRequest` hook support.
- A local Anthropic-compatible gateway (default `/v1/messages`, or configure
  `apiFormat: "openai-chat"` for `/v1/chat/completions`).

## Install and uninstall

```bash
node bin/install.mjs
node bin/uninstall.mjs
```

The installer merges the two hook entries into
`${CLAUDE_SETTINGS_PATH:-~/.claude/settings.json}` without replacing or
reordering existing hooks (for example the `claude-code-notify`
`PermissionRequest` hook). If `settings.json` is a symlink, the installer
resolves it and writes the real target so the symlink stays a symlink; it
prints a warning and does not touch dotfiles repositories. It backs up the
target to `settings.json.bak`, records its entries in
`<settings-dir>/.claude-permission-classifier-hooks.json` for clean uninstall,
and writes a starter config (with `enabled: false`) only when no config exists.
Re-running install is idempotent.

## Configuration

Config path: `${CPC_CONFIG:-~/.config/claude-permission-classifier/config.json}`.
Missing, invalid, or `enabled !== true` config leaves the classifier disabled:
only the `PreToolUse` hard-deny guard runs; `PermissionRequest` stays silent
and no model is called.

Key fields (full schema/defaults in the design doc):

- `enabled`: must be `true` to opt in to auto-allow/model classification.
- `gatewayUrl`: gateway base URL; empty falls back to `ANTHROPIC_BASE_URL`.
- `model`: model ID; fallback order is `model` → `CPC_MODEL` →
  `ANTHROPIC_DEFAULT_HAIKU_MODEL` → `ANTHROPIC_DEFAULT_SONNET_MODEL`.
- `apiFormat`: `"anthropic-messages"` (default) or `"openai-chat"`.
- `timeoutMs`: model request timeout (default 8000).
- `fallback`: `"ask"` (default; silent → normal prompt) or `"deny"`.
- `policy`: extra natural-language guidance appended to the model prompt.
- `workspaceRoots`: extra canonical workspace roots beyond `cwd` and the
  nearest `.git` root.
- `autoAllowTools`: eligible tools for deterministic allow/model decisions.
- `rules.deny` / `rules.allow`: user rules appended to built-in rules; a user
  rule `id` matching a built-in id replaces it across lists. Rule `match` is a
  JS regex tested against the tool field (`command` for Bash, canonical path
  for file tools, URL/query for web tools, JSON otherwise).
- `audit`: `{ enabled, path, maxBytes, keepFiles }`.

Credentials come only from the environment at runtime (`ANTHROPIC_AUTH_TOKEN`);
they are never written to config, audit logs, or model prompts.

## Permission modes

Auto-approval requires `default` or `acceptEdits` permission mode.
`PreToolUse` hard-deny rules run in every mode (including `auto`,
`bypassPermissions`, `dontAsk`, `plan`), but in other modes the safe fast path
and `PermissionRequest` classification stay inactive. Sessions in `auto` mode
therefore get only the hard-deny guard; switch mode to use the classifier.

## Environment variables

| Variable | Purpose |
|---|---|
| `ANTHROPIC_BASE_URL` | Gateway base URL when `gatewayUrl` is empty |
| `ANTHROPIC_AUTH_TOKEN` | Gateway auth token (runtime only) |
| `CPC_MODEL` | Model ID fallback |
| `CPC_CONFIG` | Config file path override |
| `CLAUDE_SETTINGS_PATH` | Settings file path override for install/uninstall |

## Audit log

Every decision is appended as redacted JSONL to
`audit.path` (default `~/.local/state/claude-permission-classifier/audit.jsonl`,
mode `0600`, size-rotated: 5 MiB active + 3 kept files). Secrets (tokens,
password/API-key assignments, bearer tokens, private keys) are redacted before
logging and before model payloads; long inputs are truncated. Audit write
failures never affect a permission decision.

## Testing

```bash
node --test
```

Unit and integration tests cover config, workspace canonicalization, rules,
redaction, audit rotation, the model client (fake gateway server), hook
dispatch and spawned hook processes, and install/uninstall including symlinked
settings. Manual verification steps are in
[`docs/verification/2026-12-30-manual-checklist.md`](docs/verification/2026-12-30-manual-checklist.md).

## Security and limitations

- This is a local policy, not Anthropic's safety classifier. False allows and
  prompt-injection risks exist; the model prompt labels `tool_input` as
  untrusted data, but no classifier is infallible.
- Deterministic hard-deny rules are best-effort pattern matching; shell
  commands are analysed conservatively and never executed by the hook.
- The hook never auto-approves on timeout, crash, invalid config, malformed
  model output, or missing model/gateway configuration.
- The classifier does not modify `tool_input`, add permission rules, patch
  Claude Code, or synthesize server-side `safeguard_results`.
- `auto` permission mode hook interaction is version-dependent and not relied
  on.
- Report vulnerabilities per [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, tests, and ground rules, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community expectations.

## References

- [Claude Code: Gateway compatibility guide](https://code.claude.com/docs/en/llm-gateway-protocol)
- [Claude Code: Auto mode classifier request charges](https://code.claude.com/docs/en/auto-mode-classifier-billing)
- [Claude Code: Permission modes](https://code.claude.com/docs/en/permission-modes)
- [Claude Code: Hooks reference](https://code.claude.com/docs/en/hooks)
- [Claude Code: Environment variables](https://code.claude.com/docs/en/env-vars)
- [claude-code-router](https://github.com/musistudio/claude-code-router)

## License

[MIT](LICENSE)
