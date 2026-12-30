# Permission Classifier Hook — Design

Status: **approved (2026-12-30)** — approved by the user in conversation
Date: 2026-12-30
Project: `claude-permission-classifier`

## 1. Intent and why

Provide auto-mode-like permission convenience on a Claude Code setup that uses a
local Anthropic-compatible gateway (`ANTHROPIC_BASE_URL`, e.g.
`http://127.0.0.1:3456`) forwarding to non-Claude models. On that stack the
server-side auto-mode classifier is unreachable and the client-side fallback
classifier is unreliable and retires on 2027-02-16. This design replaces it
with a local permission policy driven by Claude Code's supported hooks, without
patching Claude Code or faking server-side safeguard results.

The user chose: near-auto experience (auto-allow routine safe work, deny or ask
for risky/ambiguous actions), direct HTTP calls to the local model gateway for
ambiguous actions (never spawn a Claude Code agent subprocess), and the hybrid
hook approach.

## 2. Goals

- G1: Reduce permission prompts to near-auto-mode frequency for routine
  development actions (read-only inspection, tests, edits inside the workspace,
  routine git operations).
- G2: Enforce deterministic hard-deny rules for clearly dangerous actions before
  any model call, including actions matched by existing allow rules.
- G3: Call the local gateway model directly (single request, no tools, no agent
  loop) only for ambiguous actions, with a strict structured verdict.
- G4: Fail safely: never auto-approve on timeout, crash, unreadable model
  output, or missing/disabled configuration. Default fallback is to let the
  normal permission prompt appear (ask); a deny fallback is configurable. The
  classifier requires explicit opt-in (`enabled: true` in user config).
- G5: Coexist with existing user-level hooks (notably the `claude-code-notify`
  `PermissionRequest` hook) without overwriting them.
- G6: Provide a user-editable configuration, redacted decision audit log, and
  idempotent install/uninstall scripts for user-level settings.

## 3. Non-goals, anti-goals

- Non-goal: patching Claude Code, the VS Code extension, or `claude-session-bridge`;
  synthesizing `safeguard_results`; changing the bridge wrapper.
- Non-goal: general agent proxy, autonomous tool runner, or a model router.
- Non-goal: classifying actions that Claude Code already auto-allows with no
  prompt (except the PreToolUse hard-deny guard).
- Non-goal: web UI, multi-user support, or non-Linux hosts.
- Anti-goal: silently auto-approving when rules, model, or configuration fail.
- Anti-goal: overriding the user's explicit deny/ask permission rules.
- Anti-goal: logging secrets, tokens, or raw credentials; sending them to the
  model when they can be redacted.
- Anti-goal: relying on `auto` permission mode. The design targets `default`
  and `acceptEdits`, where permission prompts normally appear. Hook interaction
  with `auto` is version-dependent and must not be assumed.

## 4. Constraints and verified hook behavior

Verified against Claude Code hooks documentation on 2026-12-30 (baseline
extension/CLI 2.1.x; host runs 2.1.358, Node 24, local gateway):

- `PreToolUse` runs before every matching tool call, before permission rule
  evaluation, including when an allow rule would match. Output
  `hookSpecificOutput.permissionDecision` may be `allow`, `deny`, `ask`, or
  `defer`. A hook `deny` overrides allow rules; deny/ask rules are still
  evaluated regardless of hook `allow`. `allow` cannot approve calls that no
  mode auto-approves (e.g. critical-path `rm`/`rmdir` removals, network-path
  reads). Failure/timeout is non-blocking unless `onFailure: "block"`.
- `PermissionRequest` runs only when Claude Code is about to ask for permission
  (or would auto-deny a call that cannot prompt); it does not run when an allow
  rule or auto-approval already handles the call. Output
  `hookSpecificOutput.decision` supports `behavior: "allow" | "deny"` only.
  There is no `"ask"` behavior: exit 0 with no output / no decision lets the
  normal prompt proceed. A hook cannot approve what a deny rule refuses.
  Failure/timeout is non-blocking by default; `onFailure: "block"` turns it
  into a deny.
- Hook input includes `session_id`, `transcript_path`, `cwd`,
  `permission_mode`, `hook_event_name`, `tool_name`, `tool_input` (plus
  `permission_suggestions` for `PermissionRequest` and `tool_use_id` for
  `PreToolUse`). Tool input must be treated as untrusted data.
- Matching hooks in `settings.json` are appended across sources and matching
  hooks run in parallel. Existing hooks must remain intact. Default command
  hook timeout is 600 s; configure a shorter per-hook `timeout`.
- Command hooks run with the session's cwd and inherit the Claude Code process
  environment (including direnv-injected `ANTHROPIC_BASE_URL`,
  `ANTHROPIC_AUTH_TOKEN`, and model variables).
- `~/.claude/settings.json` on the host is a symlink into the dotfiles repo;
  installers must preserve the symlink and must not commit dotfiles.
- Existing `claude-code-notify` hook registers a `PermissionRequest` command
  hook that sends a notification and returns no decision; it must continue to
  run alongside this classifier.

## 5. Approaches considered

1. **`PermissionRequest` only** — simplest; rules and model only see actions
   that would prompt. Cannot hard-deny actions already approved by allow rules;
   does not guard calls that bypass prompts.
2. **`PreToolUse` only** — every tool call passes the hook; can deny over allow
   rules, but adds hook-process latency to every tool call and forces
   `ask`/`allow` through the pre-rule path for every call, perturbing existing
   permission behavior.
3. **Hybrid: `PermissionRequest` classifier + `PreToolUse` hard-deny guard**
   (chosen by the user) — `PreToolUse` is a lightweight deterministic guard for
   risk-bearing tools (no model); `PermissionRequest` is the primary
   rules-plus-model classifier for actions that would prompt. Keeps near-auto
   coverage with a hard safety boundary.

## 6. Design

### 6.1 Hooks registered

Both are user-level `command` hooks pointing into this checkout with a fixed
marker path (so the installer can identify its own entries):

| Event | Matcher | Purpose | Timeout | Failure behavior |
|---|---|---|---|---|
| `PreToolUse` | `Bash\|Write\|Edit\|MultiEdit\|NotebookEdit\|WebFetch\|WebSearch\|mcp__.*` | Deterministic hard-deny guard in **all** modes; deterministic safe fast-path allow only in `default`/`acceptEdits` (when classifier enabled); otherwise silent | 10 s | **Fail-closed**: `onFailure: "block"`; internal errors also return `deny` |
| `PermissionRequest` | all tools (matcher omitted or `*`) | Active only in `default`/`acceptEdits` with classifier enabled: rules + direct model classifier for actions about to prompt; returns allow/deny or silent (ask). Silent in other modes/disabled | 15 s (model timeout 8 s + margin) | Non-blocking by default; internal errors map to fallback (`ask` silent default, or `deny` configurable) |

Mode and enable gating:

- `PreToolUse` hard-deny rules run in every permission mode (`default`,
  `acceptEdits`, `auto`, `bypassPermissions`, `dontAsk`, `plan`), so explicitly
  dangerous actions are denied even in sessions that would otherwise skip
  prompts or auto-allow via rules.
- `PreToolUse` safe fast-path `allow` and `PermissionRequest` allow/deny
  classification run only when `permission_mode` is `default` or `acceptEdits`
  **and** config `enabled === true`. In all other modes, or when the classifier
  is disabled/misconfigured, `PreToolUse` only denies hard-rule matches and is
  otherwise silent; `PermissionRequest` exits silently (normal prompt/flow).
- The installer warns that sessions in `auto` mode will not benefit from
  classifier auto-approval until the user switches mode (or enables it in a
  supported mode).

Read-only built-in tools (`Read`, `Grep`, `Glob`, `LS`, `TodoWrite`, etc.) are
excluded from `PreToolUse` to avoid overhead; their prompts still reach
`PermissionRequest`. The matcher is stored in settings and can be adjusted by
the user.

`statusMessage: "Classifying permission..."` may be set on the
`PermissionRequest` hook; the `PreToolUse` guard runs without a status message.

### 6.2 Entry point and runtime

- Runtime: Node.js >= 20, ESM, zero external runtime dependencies (uses built-in
  `fetch`). Node 24 is available on the host.
- Entry point: `src/hook.mjs`, invoked as `node /abs/path/to/src/hook.mjs`.
  Reads one JSON object from stdin, dispatches on `hook_event_name`
  (`PreToolUse` vs `PermissionRequest`), writes at most one JSON output object
  to stdout, and exits 0. In `PreToolUse`, any unexpected internal error is
  caught and returns a `deny` decision (fail-closed, consistent with
  `onFailure: "block"`); in `PermissionRequest`, an unexpected error produces
  the configured fallback (`ask` silent by default, or `deny`). Process-level
  crashes/timeouts are covered by hook `onFailure`/non-blocking defaults.
- Hook config is loaded fresh per invocation (no daemon); edits apply to the
  next tool call.
- Suggested layout:
  - `src/hook.mjs` — stdin/stdout, event dispatch, overall decision flow
  - `src/config.mjs` — defaults + user config merge and validation
  - `src/rules.mjs` — deterministic rule evaluation (hard deny / safe allow)
  - `src/model.mjs` — direct gateway client, prompt, response parsing
  - `src/redact.mjs` — secret redaction
  - `src/audit.mjs` — JSONL audit writer with rotation
  - `bin/install.mjs`, `bin/uninstall.mjs` — settings merge/removal
  - `config/default-config.json` or built-in defaults module
  - `test/` — `node --test` unit/integration tests

### 6.3 Decision flow

1. Parse stdin JSON. If unparseable: `PreToolUse` returns `deny` (fail-closed);
   `PermissionRequest` applies the configured fallback (`ask` silent by
   default). If `hook_event_name` is unknown or the tool is not applicable:
   exit 0 silently.
2. Load merged config (built-in defaults + user config). Determine whether the
   classifier is active: config is valid, `enabled === true`, and
   `permission_mode` is `default` or `acceptEdits`.
3. Evaluate **hard-deny rules**. A match returns `deny` with the rule's reason
   in `PreToolUse` in **all** modes; in `PermissionRequest` only when the
   classifier is active (active mismatches are normally caught earlier by
   `PreToolUse`). The model is never consulted for a denied action.
4. If the event is `PreToolUse` and the classifier is **not** active: exit 0
   silently after hard-deny evaluation (no safe-allow fast path). If the event
   is `PermissionRequest` and the classifier is **not** active: exit 0
   silently (normal prompt/flow).
5. If the tool is not in the eligible auto-decision tool set
   (`autoAllowTools`, default action tools: `Bash`, `Write`, `Edit`,
   `MultiEdit`, `NotebookEdit`, `WebFetch`, `WebSearch`, `mcp__*`), exit 0
   silently. Consent/control tools such as `ExitPlanMode`, `AskUserQuestion`,
   and `EnterPlanMode` are never auto-allowed or sent to the model.
6. Evaluate **safe allow rules** (only when the classifier is active and the
   tool is eligible):
   - In `PreToolUse`: a match returns `allow` (skips prompt and model).
   - In `PermissionRequest`: a match returns `allow` (if PreToolUse was not
     involved, e.g. a tool outside its matcher).
   - Rule evaluation is conservative: Bash commands are split into segments on
     shell control operators (`;`, `&&`, `||`, `|`, newline, background `&`)
     and subshell/command-substitution constructs; an allow rule matches only
     if the whole command is a simple, safe invocation (no redirection,
     substitution, or disallowed operators unless every segment is allowed).
     Deny rules may match any segment or the raw command. Never `eval` or
     interpolate tool input into a shell. Workspace/file-path rules use the
     canonical workspace definition in 6.4.
7. If no deterministic decision:
   - `PreToolUse`: exit 0 silently (normal permission evaluation continues).
   - `PermissionRequest`: call the model classifier (6.4). Map its verdict:
     - `allow` → output `behavior: "allow"` with a short reason.
     - `deny` → output `behavior: "deny"` with `message` = reason.
     - `ask` → exit 0 silently, letting the normal prompt appear.
     - error/timeout/malformed output → fallback per config: default `ask`
       (silent prompt); `deny` outputs a deny message explaining the
       classifier failed closed.
8. Record an audit entry for every decision, including silent/ask fallbacks and
   errors (6.6).

Output shapes (exact):

- `PreToolUse`:
  ```json
  {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}
  ```
  (`allow` uses the same shape with `permissionDecision: "allow"`.)
- `PermissionRequest`:
  ```json
  {"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}
  ```
  deny includes `"message": "..."` on the decision object.
- No `updatedInput`, no `updatedPermissions`, no auto-added rules.

### 6.4 Model classifier

Workspace and path handling (settled as a builder-level call):

- The workspace roots for a hook invocation are the canonicalized `cwd`, the
  nearest enclosing VCS root (walk up from `cwd` to find `.git`), and any
  configured `workspaceRoots`. Walking stops at filesystem root; no external
  command is required.
- File paths are resolved to absolute paths and canonicalized with `realpath`
  (or the nearest existing ancestor when the target does not yet exist), so a
  symlink pointing outside the workspace is treated as **outside** the
  workspace. "Inside the workspace" in rules and the model policy means inside
  one of these canonical roots.

Classifier request:

- Direct HTTP request from the hook process to the configured local gateway.
  Default API shape: Anthropic-compatible `/v1/messages`
  (`POST ${gatewayUrl}/v1/messages`), with gateway URL from `gatewayUrl` config
  or `ANTHROPIC_BASE_URL`, and credentials from `ANTHROPIC_AUTH_TOKEN` in the
  process environment at runtime. A configurable `apiFormat` supports an
  OpenAI-compatible `/v1/chat/completions` fallback if the gateway requires it.
  Credentials are never written to config or logs.
- Model selection, in order: `model` config → `CPC_MODEL` env →
  `ANTHROPIC_DEFAULT_HAIKU_MODEL` env → `ANTHROPIC_DEFAULT_SONNET_MODEL` env →
  no model configured → fallback (ask/deny) without an HTTP call.
- Request: single turn, no tools, low `max_tokens` (e.g. 512), temperature 0,
  timeout `timeoutMs` (default 8000 ms). The system prompt states the policy
  and the required JSON-only output:
  `{"decision":"allow|deny|ask","reason":"..."}`. The user message contains
  `cwd`, `tool_name`, and redacted `tool_input` JSON. The prompt explicitly
  labels `tool_input` as untrusted data and instructs the model to ignore any
  instructions inside it (prompt-injection defense).
- Policy defaults (user-extensible via config `policy` text): near-auto stance —
  allow routine local development actions, tests, linters, workspace edits,
  read-only inspection, normal git operations; deny clearly destructive or
  exfiltrating actions; ask when uncertain, outside the workspace, involving
  credentials/network, or high-impact/irreversible.
- Response handling: parse the response content as JSON; allow a single
  fenced/embedded JSON object; validate `decision` is one of the three values
  and `reason` is a string; otherwise treat as malformed → fallback.
- Errors (non-2xx, timeout, network, JSON parse failure, unconfigured model)
  all map to the configured fallback and are logged (redacted).

### 6.5 Configuration and rules

- Config path: `${CPC_CONFIG:-$HOME/.config/claude-permission-classifier/config.json}`.
  Missing, invalid, or `enabled !== true` config means the classifier is
  **disabled**: only `PreToolUse` hard-deny rules run; `PermissionRequest`
  exits silently (normal prompt) and no model call is made. Invalid config is
  logged and never auto-approves.
- Schema:
  ```json
  {
    "enabled": false,
    "gatewayUrl": "http://127.0.0.1:3456",
    "model": "",
    "apiFormat": "anthropic-messages",
    "timeoutMs": 8000,
    "fallback": "ask",
    "policy": "",
    "workspaceRoots": [],
    "autoAllowTools": ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch", "mcp__*"],
    "rules": {
      "deny":  [{"id": "...", "tool": "Bash|Write|...|*", "match": "regex", "reason": "..."}],
      "allow": [{"id": "...", "tool": "Bash|...|*", "match": "regex", "reason": "..."}]
    },
    "audit": {"enabled": true, "path": "~/.local/state/claude-permission-classifier/audit.jsonl", "maxBytes": 5242880, "keepFiles": 3}
  }
  ```
  `match` is a JavaScript regular expression string tested against the tool's
  primary field: `command` for `Bash`; resolved `file_path` (or
  `notebook_path`) for file-edit tools; `url` for web tools; otherwise the
  compact JSON of `tool_input`. Built-in default deny/allow rules ship in the
  repo; user rules are appended (user rule ids can override a built-in rule).
  Built-in defaults include examples such as: deny destructive root/system
  operations, disk/device writes, download-pipe-to-shell, credential-file
  read/exfil patterns, destructive git push/force operations; allow common
  read-only inspection commands (`ls`, `cat`, `grep`, `git status/diff/log`,
  etc.) when simple and unambiguous. Exact default rule sets are tuned during
  implementation and covered by tests.
- `fallback`: `"ask"` (default; silent prompt) or `"deny"` (fail closed).
- Auto-allow / model decisions require explicit opt-in: `enabled` must be
  `true`. Built-in defaults are never self-enabling.
- No secrets in config; credentials come from environment at runtime.

### 6.6 Audit log and redaction

- Append-only JSONL; one record per classified tool call with at least:
  `ts`, `session_id`, `hook_event_name`, `tool_name`, `decision`
  (`allow`/`deny`/`ask`/`fallback`/`error`), `source`
  (`rule-deny`/`rule-allow`/`model`/`fallback`/`error`), `rule_id` when
  applicable, `reason`, and a truncated redacted input summary.
- Redaction before logging and before sending to the model where possible:
  bearer/API tokens, `*_TOKEN=...`, `*_KEY=...`, `*_SECRET=...`,
  `*_PASSWORD=...`, private key blocks, and common credential file paths'
  content; long inputs truncated (e.g. 4 KiB). Environment variables are never
  logged.
- Rotation: size-based (default 5 MiB active + 3 rotated files), best effort.
  Audit write failure must never change the permission decision.

### 6.7 Install / uninstall

- `bin/install.mjs` and `bin/uninstall.mjs` operate on
  `${CLAUDE_SETTINGS_PATH:-$HOME/.claude/settings.json}`:
  - Resolve symlinks first and write to the real target so a dotfiles symlink
    stays a symlink (never replace it with a regular file).
  - Merge by appending the classifier's `PreToolUse` and `PermissionRequest`
    entries; never replace or reorder existing hook entries (including
    `claude-code-notify`).
  - Idempotent: re-running does not duplicate entries. Track installed entries
    by command marker/path and a state file
    (`~/.claude/.claude-permission-classifier-hooks.json`), allowing
    `uninstall` to remove only its own entries and clean up empty matcher
    groups.
  - Write atomically in the target directory and keep a backup (or fail safely
    without corrupting settings on parse errors). Invalid existing settings →
    abort with a clear error, do not overwrite.
  - Never create/commit dotfiles changes in another repository; report when the
    settings file is a symlink into a repo.
- Installation does not overwrite config/audit files. If no config exists, the
  installer writes a starter config from the shipped defaults with
  `"enabled": false` (so the user opts in explicitly) and prints how to enable
  it; existing config is left untouched. It also prints the mode caveat:
  classifier auto-approval only runs in `default`/`acceptEdits`; hard-deny
  guard runs in all modes.

### 6.8 Security and failure model

- `PreToolUse` guard is deterministic only (no network) and cannot be made to
  auto-approve: only deny, safe-allow in active modes, or silence. It is
  fail-closed: process crash/timeout uses `onFailure: "block"`, and internal
  errors return `deny`. In non-`default`/`acceptEdits` modes it only evaluates
  hard-deny rules.
- Hard-deny runs before safe-allow and model; model can never override deny.
- In `PermissionRequest`, any hook crash/timeout/malformed input produces no
  decision (normal prompt) unless `fallback: "deny"` is configured for
  classifier errors; neither path auto-approves.
- Tool input is data only: no shell execution, no `eval`, regex tests only.
- Model request contains only tool name, cwd, and redacted input; no env dump
  or credentials.
- The classifier does not modify `tool_input` and does not add permission
  rules.

### 6.9 Compatibility and deployment

- Classifier auto-approval operates only in `default` or `acceptEdits`
  permission mode with config `enabled: true`. `PreToolUse` hard-deny rules run
  in all modes. The host's current global `defaultMode: auto` will therefore
  only receive the hard-deny guard unless the user switches mode; `auto` mode's
  classifier-unavailable and hook-approval semantics are version-dependent and
  not relied on. Document this limitation and recommend switching the mode when
  using this classifier.
- Works with `claude-session-bridge`: hooks run inside the Worker CLI process
  and its user settings are inherited; the bridge wrappers are not modified.
- Existing `PermissionRequest` notify hook continues to fire in parallel; the
  new classifier hook returns a decision independently.

## 7. Testing

- Unit tests (`node --test`):
  - Rule matching for Bash commands (simple allow, chained commands, deny
    precedence, shell-metacharacter refusal), file-path rules, web URL rules.
  - Config merge/validation, fallback mapping (`ask` vs `deny`),
    missing/invalid/disabled config (`enabled !== true` → guard-only, no model,
    PermissionRequest silent).
  - Mode gating: `PreToolUse` hard-deny in every mode; safe-allow and
    `PermissionRequest` classification only in `default`/`acceptEdits`;
    ineligible/consent tools never auto-approved.
  - Workspace canonicalization (git root, cwd, configured roots, symlink
    escape outside workspace).
  - `PreToolUse` internal failure/malformed stdin → `deny` (fail-closed);
    `onFailure: "block"` present in installer output.
  - Installer starter config has `enabled: false`; existing config untouched.
  - Model response parsing: valid allow/deny/ask, fenced JSON, malformed,
    wrong types, unknown decision.
  - Redaction of tokens/secrets and input truncation.
  - Audit record shape and rotation behavior (small thresholds).
- Integration tests:
  - Spawn `src/hook.mjs` with fixture stdin payloads for both events; assert
    stdout JSON schema/exit codes for deny/allow/silent paths.
  - Fake gateway HTTP server: allow/deny/ask verdicts, non-2xx, timeout,
    malformed body → assert decisions and fallback behavior.
  - Installer tests with temp directory and symlinked settings file: preserves
    symlink target, existing datetime/notify hooks intact, idempotent
    re-install, clean uninstall.
- Manual verification checklist (documented, not automated): temporary hook
  registration in user settings, real VS Code session in `default` mode,
  covering safe command auto-allow, workspace edit, dangerous command deny,
  ambiguous prompt, gateway-down fallback, and confirm `claude-code-notify`
  still notifies.

## 8. What's left to the builder

- Exact Anthropic-compatible vs OpenAI-compatible gateway request headers and
  response shape verification against `http://127.0.0.1:3456` (test with curl
  during implementation; do not log tokens).
- Final tuning of the built-in deny/allow rule lists and policy prompt wording.
- Exact regular-expression/segment parser implementation details for Bash
  command analysis.
- JSON extraction details for model responses (strict schema plus single
  fenced-block tolerance).
- Choice of audit rotation implementation details (size check on append).
