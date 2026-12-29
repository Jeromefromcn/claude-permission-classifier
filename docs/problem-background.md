# Problem background

Status: background / problem statement (2026-12-30). No implementation yet.

## 1. Context

A typical cost-saving Claude Code setup:

```mermaid
flowchart LR
    A[Claude Code CLI / VS Code extension] -->|Anthropic Messages API| B[Local LLM gateway<br/>e.g. claude-code-router, 127.0.0.1:3456]
    B -->|Anthropic to OpenAI translation| C[Non-Claude models<br/>e.g. DeepSeek / GLM via OpenCode Go]
    A -.->|optional| D[claude-session-bridge<br/>daemon-owned session + mobile web UI]
```

- Claude Code is pointed at a local gateway via `ANTHROPIC_BASE_URL`; the gateway forwards requests to non-Claude, OpenAI-compatible models.
- Optionally, `claude-session-bridge` sits between the VS Code extension and a local daemon so sessions survive disconnects. It transports the stream-json protocol and is **not** in the model HTTP path.
- Session environment (gateway URL, client token, model names) comes from per-directory `direnv` configuration and/or a wrapper script.

## 2. Observed symptom

In this setup, selecting permission mode **auto** produces a notice like:

> Auto mode can't check actions in this session. Its safety check runs on the server, and your requests go through 127.0.0.1:3456, which doesn't pass it through. Actions that need the check now ask for your approval.

The `/status` view shows **Auto mode server** as `Disabled` / not reaching the session. Every action that auto mode would normally check now requires manual approval (or is denied in non-interactive runs).

## 3. How Claude Code auto mode checks work (as documented)

### 3.1 Server-side classifier review

- In auto mode, Claude Code asks the server to review actions that need a check.
- The request carries the beta header value `anthropic-beta: dangerous-tool-use-2026-09-03` paired with a `safeguards` body field.
- The response carries the verdict in `safeguard_results` (in the final `message_delta` event for streaming responses, or at the top level for non-streaming responses).
- The gateway must forward the header and body field unchanged, return responses/streaming events unchanged, keep `safeguard_results`, and not rewrite `tool_use` IDs.
- This review is part of the session's model request and **requires the request to be handled by a Claude model that supports it** (Anthropic API or a compatible upstream format). There is no client setting to choose the server-side reviewer model.
- Anthropic explicitly does not support auto mode checks on non-Claude models.

### 3.2 Client-side fallback classifier

- When server-side review does not reach a session, Claude Code can send its own separate classifier requests.
- Default classifier model: Claude Sonnet 5.
- `CLAUDE_CODE_AUTO_MODE_MODEL` (Claude Code v2.1.302+) can set a different full model ID for those classifier requests.
- `ANTHROPIC_DEFAULT_SONNET_MODEL` also influences fallback classifier model selection when set.
- These fallback requests count as token usage.
- Failure modes:
  - If the provider cannot serve the chosen model, checks fail and Claude Code denies each checked action.
  - Cut-short or unreadable responses produce denials with no verdict.
  - From v2.1.319, `ANTHROPIC_BASE_URL` sessions with feature-flag fetching disabled by an environment variable already have no fallback.
  - `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` (any non-empty value, even `0` or `false`) disables feature-flag fetching; it must be unset to re-enable.
- Behind a gateway, the API can stop accepting fallback classifier requests; in interactive sessions this turns into manual approval prompts, and in `-p`/background/SDK runs into denials.

### 3.3 Timeline

- **Before 2027-02-16 18:00 UTC:** fallback classifier requests may still be sent, depending on account/platform/API acceptance.
- **From 2027-02-16 18:00 UTC (Claude Code v2.1.345+):**
  - Claude Code no longer sends its own classifier requests on any provider.
  - `CLAUDE_CODE_AUTO_MODE_SERVER=0` is ignored outside cloud sessions.
  - On the Anthropic API (directly or via `ANTHROPIC_BASE_URL`), server checks stay on even if `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`.
  - Sessions without server-side checks — non-Claude models, gateways that do not forward the required fields, regions without rollout — will require manual approval or be denied for actions auto mode would check. Read-only actions and most file edits in the working directory still run without asking (apart from protected paths).

## 4. Why the gateway + non-Claude stack fails

Multiple independent blockers stack:

1. **Non-Claude upstream models** cannot produce Anthropic's server-side safety review.
2. **Protocol translation gateway:** an Anthropic-to-OpenAI gateway (like CCR) does not and cannot forward `safeguards` / `anthropic-beta` unchanged to a non-Claude upstream, cannot return `safeguard_results`, and may rewrite `tool_use` IDs or schemas.
3. **Fallback path disabled/blocked:**
   - Wrapper/environment defaults such as `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` disable feature-flag fetching, which (v2.1.319+) removes the fallback path for `ANTHROPIC_BASE_URL` sessions.
   - The API may not accept fallback classifier requests behind a gateway.
   - Even when sent, fallback classifier requests would traverse the same gateway to a non-Claude model, which is not guaranteed to return a parseable verdict.
4. **No supported workaround inside auto mode:** the server-side reviewer model is not configurable, and non-Claude models are unsupported for these checks.

The optional session bridge is not the cause: it only transports stream-json between the extension and daemon; model requests still go from the Claude Code worker to the gateway. Its wrapper script can contribute indirectly through environment defaults (blocker 3).

## 5. Goal

Provide equivalent "auto" convenience on this stack **without patching Claude Code** and **without faking Anthropic server-side review**:

- Use Claude Code's supported hook mechanism (`PermissionRequest`, optionally `PreToolUse`) to make permission decisions programmatically.
- Run in a normal permission mode (e.g. `default` or `acceptEdits`) where prompts would normally appear, so the hook acts as the classifier.
- Use deterministic rules first and a local/gateway-backed non-Claude model only for ambiguous calls.
- Stay independent of any session daemon/bridge; work with user-level settings.

### 5.1 Functional requirements (draft)

1. **Hook integration**
   - Register a `PermissionRequest` hook (and/or `PreToolUse`) in user-level Claude Code settings.
   - Return `allow`, `deny`, or no decision (normal prompt) using the documented hook output JSON.
   - Coexist with other `PermissionRequest` hooks (multiple handlers run in parallel; existing notification hooks must not be overwritten).
   - Configure `onFailure` behavior deliberately: fail closed (deny/block) or fall back to asking the user.
2. **Decision pipeline**
   - Hard-deny rules for clearly dangerous actions (e.g. destructive filesystem/network/system commands, writes outside expected scope, credential exfiltration patterns).
   - Allow rules for common read-only/safe operations to avoid model latency/cost.
   - Model classifier call for ambiguous tool calls, with a prompt that includes the action payload and policy, returning a structured verdict.
   - Conservative fallback when the model is unavailable, slow, or returns an unparseable answer.
3. **Security and safety**
   - Never auto-approve on timeout, crash, or malformed classifier output unless explicitly configured.
   - Treat `tool_input` as untrusted data: no shell interpolation/eval of tool input in the hook itself.
   - Redact secrets from logs and classifier payloads where possible; provide an audit log of decisions and reasons.
   - Document that the classifier is a local policy, not Anthropic's safety classifier, and its limitations (prompt injection, false allows).
4. **Configuration**
   - User-editable allow/deny rules and model settings (model ID, gateway URL, timeout).
   - Credentials read from existing environment/config at runtime; never committed to the repository.
   - Optional install/uninstall script similar in spirit to other Claude Code companion tools.
5. **Compatibility**
   - Works when Claude Code runs via a wrapper or a session daemon (same user settings/env).
   - Works with both `default` and `acceptEdits` modes; document that `auto`, `bypassPermissions`, and `dontAsk` do not invoke `PermissionRequest` prompts as expected.
   - Track Claude Code hook schema changes and test against current versions.

### 5.2 Non-goals

- Patching the Claude Code binary, CLI bundle, or VS Code extension.
- Spoofing Anthropic server-side safety results (synthesizing `safeguard_results` in a gateway).
- Replacing Claude Code's permission modes or bypassing its rule system.
- A general-purpose agent proxy or router.
- Changing `claude-session-bridge` behavior; any integration remains optional and documented.

## 6. Approaches considered

| Approach | Summary | Assessment |
|---|---|---|
| **A. `PermissionRequest` hook + own classifier (recommended)** | Run in default/acceptEdits; hook decides allow/deny/ask using local rules + a model call through the local gateway. | Supported extension point, independent of Claude Code internals and of the 2027 deadline. Implementation lives in user settings; can be shipped as a small standalone repo/tool. |
| B. Gateway synthesizes `safeguard_results` | Gateway intercepts `safeguards` + beta header, classifies locally, returns a fabricated safeguard response. | Rejected as primary approach: undocumented/beta schema, brittle across Claude Code versions, must preserve tool-use IDs exactly, effectively spoofing server review; still requires real Claude for server-side path. |
| C. Patch Claude Code binary/extension | Modify or fork the client to use a custom classifier. | Rejected: closed-source compiled bundle, overwritten on updates, violates stated constraints; unsupported. |
| D. Route only classifier model to a real Claude model | Set `CLAUDE_CODE_AUTO_MODE_MODEL` and have the gateway route that model to Anthropic/Claude. | Partial short-term workaround: needs Anthropic credentials and gateway routing support; fallback ends 2027-02-16; doesn't provide server-side review for non-Claude sessions. |
| E. Just use `acceptEdits` / `bypassPermissions` | Use existing modes without classifier. | Lowest effort but no fine-grained action policy: `acceptEdits` still prompts for shell; `bypassPermissions` approves everything. The hook project aims for the middle ground. |

## 7. Open questions

- Runtime/language for the hook (Node.js is already required by Claude Code environments; shell/Python alternatives).
- Rule format and default rule set (permission-rule syntax vs custom patterns).
- Which gateway/API to call for classification (Anthropic-compatible `/v1/messages` vs OpenAI-compatible endpoint), model choice, prompt design, latency budget.
- Whether to use `PermissionRequest` only, `PreToolUse` only, or both; how `onFailure` should behave by default.
- Caching/deduplication of classifier decisions and optional "allow for session" behavior.
- Audit log location, rotation, redaction.
- Installer design: how to merge hook entries into an existing `settings.json` without clobbering other hooks.
- How to test safely (unit tests with fixture hook payloads; integration with a fake gateway).

## 8. References

- Claude Code gateway compatibility guide (feature pass-through, beta header/body pairs): https://code.claude.com/docs/en/llm-gateway-protocol
- Auto mode classifier request charges and the February 16, 2027 timeline: https://code.claude.com/docs/en/auto-mode-classifier-billing
- Permission modes and server-side classifier review: https://code.claude.com/docs/en/permission-modes
- Hooks reference (`PermissionRequest`, `PreToolUse`): https://code.claude.com/docs/en/hooks
- Environment variables (`CLAUDE_CODE_AUTO_MODE_MODEL`, `CLAUDE_CODE_AUTO_MODE_SERVER`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`): https://code.claude.com/docs/en/env-vars
- claude-code-router: https://github.com/musistudio/claude-code-router
- Related companion tool pattern: https://github.com/Jeromefromcn/claude-code-notify
