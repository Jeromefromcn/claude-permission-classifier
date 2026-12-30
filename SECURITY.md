# Security Policy

## Supported Versions

Only the latest released version is supported with security fixes. The project is
currently pre-release (`0.1.x`).

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Report privately via one of:

- [GitHub Security Advisories](https://github.com/Jeromefromcn/claude-permission-classifier/security/advisories/new) (preferred)
- Email the maintainer at jeromefromcn@gmail.com

Include what you found, where it occurs, steps to reproduce, and the potential
impact. We aim to acknowledge reports within 5 business days.

## Scope

This project is a local Claude Code permission policy implemented with supported
hooks (`PreToolUse` + `PermissionRequest`). Relevant reports include (but aren't
limited to):

- fail-open or auto-approve bypasses; the classifier must never auto-approve on
  timeout, error, invalid config, or malformed model output;
- deterministic hard-deny guard or allow-rule bypasses, including Bash command
  analysis, regex rule matching, and workspace path canonicalization;
- prompt injection of untrusted `tool_input` into the model classifier;
- credential or secret leakage into config, audit logs, model payloads, or
  installer output;
- audit log handling, including redaction, truncation, rotation, and `0600`
  permissions;
- install/uninstall settings-merge safety and symlink preservation;
- unintended activation in unsupported permission modes.

The project has no third-party runtime dependencies.
