import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig, isClassifierActive } from './config.mjs';
import { getWorkspaceRoots, resolveToolPath } from './workspace.mjs';
import { isEligibleTool, evaluateRules, NEVER_AUTO_DECIDE } from './rules.mjs';
import { classifyWithModel } from './model.mjs';
import { buildAuditRecord, writeAudit } from './audit.mjs';
import { isCredentialPath } from './redact.mjs';

export function buildPreToolUseOutput(decision, reason) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: reason,
    },
  };
}

export function buildPermissionRequestAllow() {
  return {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow' },
    },
  };
}

export function buildPermissionRequestDeny(message) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'deny', message },
    },
  };
}

function modelToolInput(toolName, toolInput, cwd) {
  const resolved = resolveToolPath(toolName, toolInput, cwd);
  if (!resolved) return toolInput;
  const field = toolName === 'NotebookEdit' ? 'notebook_path' : 'file_path';
  return {
    ...(toolInput && typeof toolInput === 'object' ? toolInput : {}),
    [field]: resolved,
  };
}

function sanitizeSensitiveToolInput(toolName, toolInput, cwd) {
  const resolved = resolveToolPath(toolName, toolInput, cwd);
  if (!resolved || !isCredentialPath(resolved)) return toolInput;
  if (!toolInput || typeof toolInput !== 'object') return toolInput;
  const copy = Array.isArray(toolInput) ? [...toolInput] : { ...toolInput };
  for (const field of ['content', 'new_string', 'old_string', 'new_source']) {
    if (typeof copy[field] === 'string') copy[field] = '[REDACTED]';
  }
  if (Array.isArray(copy.edits)) {
    copy.edits = copy.edits.map((edit) => (
      edit && typeof edit === 'object'
        ? { ...edit, old_string: '[REDACTED]', new_string: '[REDACTED]' }
        : edit
    ));
  }
  return copy;
}

export async function processHook(input, {
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => new Date().toISOString(),
} = {}) {
  const event = input && typeof input === 'object' ? input.hook_event_name : null;
  if (event !== 'PreToolUse' && event !== 'PermissionRequest') {
    return { output: null, audit: null };
  }

  const toolName = typeof input.tool_name === 'string' ? input.tool_name : '';
  const toolInput = input.tool_input ?? {};
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
  const auditToolInput = sanitizeSensitiveToolInput(toolName, toolInput, cwd);
  const loaded = loadConfig({ env });
  const config = loaded.config;
  const active = isClassifierActive(loaded, input.permission_mode);
  const workspaceRoots = getWorkspaceRoots({ cwd, configuredRoots: config.workspaceRoots, env });

  const makeRecord = (decision, source, reason, ruleId = null) => buildAuditRecord({
    ts: now(),
    sessionId: input.session_id ?? null,
    hookEventName: event,
    toolName,
    decision,
    source,
    ruleId,
    reason,
    toolInput: auditToolInput,
  });
  const finish = (output, record) => {
    if (record) writeAudit(record, config, { env });
    return { output, audit: record };
  };
  const inactiveReason = () => {
    if (loaded.error) return `invalid config: ${loaded.error}`;
    if (!config.enabled) return 'classifier disabled';
    return `permission mode ${input.permission_mode ?? 'unknown'} is not active`;
  };

  if (event === 'PermissionRequest' && !active) {
    return finish(null, makeRecord('ask', 'inactive', inactiveReason()));
  }

  const deny = evaluateRules(config.rules.deny, { toolName, toolInput, cwd, kind: 'deny' });
  if (deny.matched) {
    const output = event === 'PreToolUse'
      ? buildPreToolUseOutput('deny', deny.reason)
      : buildPermissionRequestDeny(deny.reason);
    return finish(output, makeRecord('deny', 'rule-deny', deny.reason, deny.ruleId));
  }

  if (NEVER_AUTO_DECIDE.has(toolName)) {
    return finish(null, makeRecord('ask', 'inactive', 'consent/control tool is never auto-decided'));
  }

  if (event === 'PreToolUse' && !active) {
    return finish(null, makeRecord('ask', 'inactive', inactiveReason()));
  }

  if (!isEligibleTool(toolName, config.autoAllowTools)) {
    return finish(null, makeRecord('ask', 'inactive', 'tool not eligible'));
  }

  const allow = evaluateRules(config.rules.allow, { toolName, toolInput, cwd, kind: 'allow' });
  if (allow.matched) {
    const output = event === 'PreToolUse'
      ? buildPreToolUseOutput('allow', allow.reason)
      : buildPermissionRequestAllow();
    return finish(output, makeRecord('allow', 'rule-allow', allow.reason, allow.ruleId));
  }

  if (event === 'PreToolUse') {
    return finish(null, makeRecord('ask', 'guard', 'no deterministic decision'));
  }

  const verdict = await classifyWithModel({
    toolName,
    toolInput: modelToolInput(toolName, auditToolInput, cwd),
    cwd,
    workspaceRoots,
    config,
    env,
    fetchImpl,
  });

  if (verdict.decision === 'allow') {
    return finish(buildPermissionRequestAllow(), makeRecord('allow', 'model', verdict.reason));
  }
  if (verdict.decision === 'deny') {
    return finish(buildPermissionRequestDeny(verdict.reason), makeRecord('deny', 'model', verdict.reason));
  }
  if (verdict.decision === 'ask') {
    return finish(null, makeRecord('ask', 'model', verdict.reason));
  }
  const reason = verdict.reason || 'model error';
  if (config.fallback === 'deny') {
    return finish(
      buildPermissionRequestDeny(`Permission classifier unavailable: ${reason}`),
      makeRecord('fallback', 'fallback', reason),
    );
  }
  return finish(null, makeRecord('fallback', 'fallback', reason));
}

export async function runHook(stdinText, deps = {}) {
  let parsed;
  try {
    parsed = JSON.parse(stdinText);
  } catch {
    return {
      stdout: `${JSON.stringify(buildPreToolUseOutput('deny', 'invalid hook input'))}\n`,
      exitCode: 0,
    };
  }
  try {
    const { output } = await processHook(parsed, deps);
    return {
      stdout: output ? `${JSON.stringify(output)}\n` : '',
      exitCode: 0,
    };
  } catch {
    const event = parsed && typeof parsed === 'object' ? parsed.hook_event_name : null;
    if (event === 'PermissionRequest') {
      let fallback = 'ask';
      try {
        const loaded = loadConfig({ env: deps.env ?? process.env });
        fallback = loaded.config.fallback;
      } catch { /* ignore */ }
      if (fallback === 'deny') {
        return {
          stdout: `${JSON.stringify(buildPermissionRequestDeny('Permission classifier internal error'))}\n`,
          exitCode: 0,
        };
      }
      return { stdout: '', exitCode: 0 };
    }
    return {
      stdout: `${JSON.stringify(buildPreToolUseOutput('deny', 'permission classifier internal error'))}\n`,
      exitCode: 0,
    };
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const stdinText = fs.readFileSync(0, 'utf8');
  runHook(stdinText).then(({ stdout, exitCode }) => {
    if (stdout) process.stdout.write(stdout);
    process.exit(exitCode);
  });
}
