import { resolveToolPath } from './workspace.mjs';

function wildcardMatch(value, pattern) {
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) return value.startsWith(pattern.slice(0, -1));
  return value === pattern;
}

export function isEligibleTool(toolName, autoAllowTools) {
  const list = Array.isArray(autoAllowTools) ? autoAllowTools : [autoAllowTools];
  return list.some((pattern) => typeof pattern === 'string' && wildcardMatch(toolName, pattern));
}

function toolSpecMatches(spec, toolName) {
  if (typeof spec !== 'string') return false;
  return spec
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean)
    .some((part) => wildcardMatch(toolName, part));
}

export function analyzeBashCommand(command) {
  const text = typeof command === 'string' ? command : '';
  const segments = text
    .split(/\s*(?:&&|\|\||;|\||\r?\n)\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const hasShellMeta = /[;&|`$<>]/.test(text) || /[\r\n]/.test(text);
  return { segments, hasShellMeta };
}

export function getRuleField(toolName, toolInput, { cwd = process.cwd() } = {}) {
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {};
  if (toolName === 'Bash') {
    return typeof input.command === 'string' ? input.command : '';
  }
  if (toolName === 'Write' || toolName === 'Edit' || toolName === 'MultiEdit' || toolName === 'NotebookEdit') {
    return resolveToolPath(toolName, input, cwd) ?? '';
  }
  if (toolName === 'WebFetch') {
    return typeof input.url === 'string' ? input.url : '';
  }
  if (toolName === 'WebSearch') {
    return typeof input.query === 'string' ? input.query : '';
  }
  try {
    return JSON.stringify(input);
  } catch {
    return '';
  }
}

export function evaluateRules(ruleList, { toolName, toolInput, cwd = process.cwd(), kind = 'deny' } = {}) {
  if (!Array.isArray(ruleList)) return { matched: false, ruleId: null, reason: null };
  for (const rule of ruleList) {
    if (!rule || !toolSpecMatches(rule.tool, toolName)) continue;
    const regex = new RegExp(rule.match);
    let matched = false;
    if (toolName === 'Bash') {
      const command = toolInput && typeof toolInput.command === 'string' ? toolInput.command : '';
      if (!command) continue;
      if (kind === 'allow') {
        const analysis = analyzeBashCommand(command);
        if (analysis.hasShellMeta) continue;
        matched = regex.test(command.trim());
      } else {
        const analysis = analyzeBashCommand(command);
        matched = regex.test(command) || analysis.segments.some((segment) => regex.test(segment));
      }
    } else {
      const field = getRuleField(toolName, toolInput, { cwd });
      matched = regex.test(field);
    }
    if (matched) return { matched: true, ruleId: rule.id, reason: rule.reason };
  }
  return { matched: false, ruleId: null, reason: null };
}
