# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/); this project adheres to
[Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

### Added
- Config loader and defaults: schema-validated JSON config
  (`~/.config/claude-permission-classifier/config.json`, `CPC_CONFIG` override)
  with defaults for gateway, model, API format, timeout, fallback, policy,
  workspace roots, auto-allow tools, rules, and audit; classifier stays disabled
  unless `enabled` is `true`, and missing or invalid config falls back to safe
  defaults.
- Workspace path canonicalization and valid roots: resolve paths through the
  nearest existing ancestor with `realpath`, collect roots from `cwd`, the
  nearest `.git` root, and configured `workspaceRoots`, resolve file-tool paths,
  and check workspace containment.
- Deterministic permission rules: built-in deny/allow rules (dangerous shell
  operations, sensitive path writes, read-only commands and git queries),
  hard-deny Bash guard that analyses shell segments, wrappers, and subcommands,
  user deny/allow rules appended with matching ids replacing built-in rules
  across lists, per-tool match fields, and consent/control tools excluded from
  auto-decisions.
- Secret redaction helpers: redact tokens/API keys, bearer tokens, JSON and
  environment credential assignments, URL credentials, netrc passwords, and
  private keys; detect credential paths; recursively redact values and
  truncate input summaries.
- Direct gateway model classifier client: single HTTP request to the configured
  gateway (`gatewayUrl` or `ANTHROPIC_BASE_URL`) in `anthropic-messages`
  (`/v1/messages`) or `openai-chat` (`/v1/chat/completions`) format, model
  fallback chain, runtime `ANTHROPIC_AUTH_TOKEN` auth, request timeout,
  structured verdict parsing (JSON, fenced, or embedded), and error/timeout
  handling that never auto-approves.
- Redacted, size-rotated JSONL audit log: per-decision records at
  `~/.local/state/claude-permission-classifier/audit.jsonl` with `0600` mode,
  5 MiB active file plus 3 kept rotated files, and audit failures ignored.
- Hook entry point: `PreToolUse` hard-deny guard plus safe fast-path allow with
  no model call and fail-closed internal error handling; `PermissionRequest`
  deterministic rules followed by the model classifier; permission-mode gating
  for `default`/`acceptEdits`; fail-safe fallback (`ask` by default, `deny`
  configurable); credential-path tool input sanitization.
- Idempotent `bin/install.mjs` and `bin/uninstall.mjs`: append/remove only this
  project's hook entries, preserve symlinked `settings.json` by writing the real
  target, back up to `.bak`, record state in
  `.claude-permission-classifier-hooks.json`, write an atomic-mode-preserving
  settings update, and create a starter config with `enabled: false` only when
  none exists.
- Documentation: README, problem background, approved design spec and
  implementation plan, and manual verification checklist covering a live VS Code
  extension session (via `claude-session-bridge`) and a live gateway; manual
  verification passed 2026-12-30.
- Open-source repository files: MIT license, contributing guide, code of
  conduct, security policy, GitHub issue/PR templates, Dependabot for GitHub
  Actions, and GitHub Actions CI running the test suite on Node 20 and 24.
- Test suite using `node --test` covering config, workspace canonicalization,
  rules, redaction, audit rotation, the model client against a fake gateway,
  hook dispatch and spawned hook processes, and install/uninstall including
  symlinked settings.
