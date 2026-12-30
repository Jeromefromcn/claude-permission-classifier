---
name: Bug report
about: Something isn't working as expected
title: ""
labels: bug
---

## What happened

A clear description of the incorrect behavior.

## Expected behavior

What you expected to happen instead.

## Steps to reproduce

1. ...
2. ...

## Environment

- Node.js version:
- Claude Code CLI / VS Code extension version:
- Permission mode (e.g. `default` / `acceptEdits` / `auto`):
- OS:
- Commit / version:

## Logs

If possible, include the relevant secret-redacted lines from the audit log
(default `~/.local/state/claude-permission-classifier/audit.jsonl`), or the hook
error output.

Never paste tokens, secrets, environment credentials, or raw hook payloads
containing credentials. Credentials come from the environment at runtime and
are never written to config or logs; keep it that way in this issue.
