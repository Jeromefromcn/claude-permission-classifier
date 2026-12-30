# CLAUDE.md

Guidance for Claude Code working in this repository.

## Project

`claude-permission-classifier` is a local permission policy for Claude Code
built with supported hooks (`PreToolUse` + `PermissionRequest`). It provides
auto-mode-like convenience on a stack using a local Anthropic-compatible LLM
gateway with non-Claude models, where Claude Code's server-side auto-mode
classifier is unreachable and the client-side fallback retires on 2027-02-16.

Status: design stage. Background in
[`docs/problem-background.md`](docs/problem-background.md); proposed design in
[`docs/superpowers/specs/2026-12-30-permission-classifier-hook-design.md`](docs/superpowers/specs/2026-12-30-permission-classifier-hook-design.md)
(DRAFT — pending approval; do not implement before approval).

## Design decisions (approved in discussion)

- Hybrid hooks:
  - `PreToolUse`: lightweight deterministic hard-deny guard + safe fast-path
    allow; no model call; silent otherwise.
  - `PermissionRequest`: deterministic rules first, then a direct HTTP model
    call for ambiguous actions; output allow/deny or silence (= normal prompt).
- Model classification calls the local gateway API directly (single request,
  no tools, no agent/CLI subprocess). Never spawn `claude -p` or an Agent SDK
  agent for classification.
- Near-auto stance: auto-allow routine safe development actions; deny clearly
  dangerous; ask when uncertain. Never auto-approve on timeout, crash, invalid
  config, or malformed model output (default fallback: ask/silent; deny
  configurable).
- Treat `tool_input` as untrusted data: no shell interpolation, no `eval`;
  redact secrets before logging/model payloads.
- Coexist with existing hooks, especially `claude-code-notify`'s
  `PermissionRequest` hook; installers append/remove only their own entries.
- `~/.claude/settings.json` on the target host is a symlink into a dotfiles
  repo: installer must preserve the symlink and never commit dotfiles.
- Works in `default`/`acceptEdits` permission modes; `auto` mode hook behavior
  is version-dependent and not relied on.

## Planned layout

- `src/hook.mjs` — stdin/stdout entry point, event dispatch
- `src/config.mjs`, `src/rules.mjs`, `src/model.mjs`, `src/redact.mjs`,
  `src/audit.mjs`
- `bin/install.mjs`, `bin/uninstall.mjs`
- `test/` — `node --test` unit and integration tests
- `docs/` — formal docs; `docs/superpowers/` — specs and plans

Runtime: Node.js >= 20, ESM, zero external runtime dependencies. Tests use the
built-in runner (`node --test`).

## Hard constraints

- Do not patch Claude Code, the VS Code extension, or `claude-session-bridge`;
  do not synthesize server-side `safeguard_results`.
- Only use supported Claude Code hook extension points and documented output
  schemas (`hookSpecificOutput` for `PreToolUse`/`PermissionRequest`).
- Never commit secrets, tokens, or real hook payloads containing credentials.
- No web UI, multi-user support, or non-Linux host scope.
- Keep `auto` mode out of scope; document limitations.
- Credentials are read from the process environment at runtime
  (`ANTHROPIC_AUTH_TOKEN`); never store them in config or logs.

## Workflow

- Brainstorm/design before implementing; design doc must be approved before
  writing a plan or production code.
- TDD: failing test first, minimal implementation, full suite green.
- All committed text in English. Do not commit to `main` without instruction.
