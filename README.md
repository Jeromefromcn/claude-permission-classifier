# claude-permission-classifier

A design-stage project: a **Claude Code permission classification hook** that provides auto-mode-like approval for environments where Claude Code's built-in auto mode safety review cannot run (for example, sessions backed by non-Claude models behind an Anthropic-compatible LLM gateway).

> **Status:** Background and problem statement only. No implementation yet.

## Why this exists

Claude Code's `auto` permission mode relies on a server-side classifier to decide whether an action (e.g. a shell command) can run without asking the user. That review is bundled into the session's model request and requires:

- a Claude model that supports it, and
- a gateway that forwards the required beta header and body field unchanged and returns the review result.

When Claude Code talks to a local gateway such as [claude-code-router](https://github.com/musistudio/claude-code-router) (CCR) and the gateway forwards to non-Claude models, the review never happens. Claude Code then asks for approval on actions auto mode would normally check, and its client-side fallback classifier is being retired (February 16, 2027). This effectively makes auto mode unusable on that stack.

The full analysis — protocol details, timeline, why the existing stack fails, requirements, considered approaches, and open questions — is in [`docs/problem-background.md`](docs/problem-background.md).

## Planned direction (tentative, not implemented)

Use Claude Code's supported hook extension points (`PermissionRequest`, possibly `PreToolUse`) to implement a local permission policy:

1. Deterministic hard-deny rules for clearly dangerous actions.
2. Deterministic allow rules for common read-only/safe actions.
3. A model-based classifier (calling a local LLM gateway) for ambiguous actions.
4. Ask the user (or deny, depending on configuration) when classification fails.

The project is intended to be independent of any session daemon/UI bridge and to work with user-level Claude Code settings. Caveats, alternatives (including gateway-side approaches), and non-goals are documented in the background document.

## References

- [Claude Code: Gateway compatibility guide](https://code.claude.com/docs/en/llm-gateway-protocol)
- [Claude Code: Auto mode classifier request charges](https://code.claude.com/docs/en/auto-mode-classifier-billing)
- [Claude Code: Permission modes](https://code.claude.com/docs/en/permission-modes)
- [Claude Code: Hooks reference](https://code.claude.com/docs/en/hooks)
- [Claude Code: Environment variables](https://code.claude.com/docs/en/env-vars)
- [claude-code-router](https://github.com/musistudio/claude-code-router)
