export const DEFAULT_RULES = {
  deny: [
    {
      id: 'deny-rm-recursive-root',
      tool: 'Bash',
      match: String.raw`^\s*rm\s+(?:-\S+\s+)*-\S*[rRfF]\S*\s+(?:/(?:\*)?(?:\s|$)|~/?\*?(?:\s|$)|\$HOME(?:\s|$))`,
      reason: 'recursive or forced removal of the filesystem root or home directory',
    },
    {
      id: 'deny-mkfs',
      tool: 'Bash',
      match: String.raw`\bmkfs(?:\.[a-z0-9]+)?\b`,
      reason: 'filesystem creation on a device',
    },
    {
      id: 'deny-dd-device',
      tool: 'Bash',
      match: String.raw`\bdd\b[^\n]*\bof=/dev/`,
      reason: 'raw write to a block device',
    },
    {
      id: 'deny-download-to-shell',
      tool: 'Bash',
      match: String.raw`\b(curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b`,
      reason: 'downloaded content piped directly to a shell',
    },
    {
      id: 'deny-system-power',
      tool: 'Bash',
      match: String.raw`\b(?:shutdown|reboot|poweroff|halt)\b`,
      reason: 'system power operation',
    },
    {
      id: 'deny-credential-file-access',
      tool: 'Bash',
      match: String.raw`(?:\.ssh/(?:id_[a-z0-9]+|authorized_keys)|\.aws/credentials|\.claude/\.credentials\.json|\.git-credentials|\.netrc)\b`,
      reason: 'access to a credential file',
    },
    {
      id: 'deny-force-push-main',
      tool: 'Bash',
      match: String.raw`\bgit\s+push\b[^\n]*(?:--force|-f)\b[^\n]*\b(?:main|master)\b`,
      reason: 'force push to main or master',
    },
    {
      id: 'deny-write-sensitive-paths',
      tool: 'Write|Edit|MultiEdit|NotebookEdit',
      match: String.raw`(?:^|/)(?:\.ssh|\.aws)(?:/|$)|^/etc/|(?:^|/)\.claude/\.credentials\.json$`,
      reason: 'write to a sensitive path',
    },
  ],
  allow: [
    {
      id: 'allow-readonly-commands',
      tool: 'Bash',
      match: String.raw`^(?:ls|pwd|cat|head|tail|wc|grep|rg|stat|file|which|whoami|id|date|uname|hostname|echo|printf)(?:\s|$)`,
      reason: 'simple read-only inspection command',
    },
    {
      id: 'allow-git-read',
      tool: 'Bash',
      match: String.raw`^git\s+(?:status|diff|log|show|branch|rev-parse|ls-files|remote)(?:\s|$)`,
      reason: 'read-only git inspection command',
    },
  ],
};
