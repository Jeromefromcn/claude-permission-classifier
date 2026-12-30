import { resolveToolPath } from './workspace.mjs';

export const NEVER_AUTO_DECIDE = new Set(['ExitPlanMode', 'AskUserQuestion', 'EnterPlanMode']);

const WRAPPER_WORDS = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'nohup', 'time', 'builtin', 'eval', 'xargs']);
const SUDO_ARG_OPTS = new Set(['-u', '-g', '-h', '-p', '-C', '-T', '-r', '-t', '-U', '-D']);
const ENV_ARG_OPTS = new Set(['-u', '-S', '-C', '-T']);
const XARGS_ARG_OPTS = new Set(['-I', '-n', '-P', '-d', '-E', '-s', '-L', '-a']);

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
    .split(/\s*(?:&&|\|\||;|\||&|\r?\n)\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const hasShellMeta = /[;&|`$<>]/.test(text) || /[\r\n]/.test(text);
  return { segments, hasShellMeta };
}

function readBalanced(text, openIdx, open = '(', close = ')') {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close) {
      depth--;
      if (depth === 0) return { content: text.slice(openIdx + 1, i), end: i };
    }
  }
  return null;
}

function extractSubcommands(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i + 1] === '(') {
      const found = readBalanced(text, i + 1);
      if (found) {
        out.push(found.content);
        i = found.end;
      }
    } else if (text[i] === '(' && text[i - 1] !== '$') {
      const found = readBalanced(text, i);
      if (found) {
        out.push(found.content);
        i = found.end;
      }
    } else if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) {
        out.push(text.slice(i + 1, end));
        i = end;
      }
    }
  }
  return out;
}

function stripShellWrappers(input) {
  let tokens = input.trim().split(/\s+/).filter(Boolean);
  let changed = true;
  let guard = 0;
  while (changed && tokens.length && guard++ < 50) {
    changed = false;
    while (tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) {
      tokens.shift();
      changed = true;
    }
    if (tokens.length && WRAPPER_WORDS.has(tokens[0])) {
      const wrapper = tokens.shift();
      changed = true;
      const argOpts = wrapper === 'sudo' || wrapper === 'doas'
        ? SUDO_ARG_OPTS
        : wrapper === 'env'
          ? ENV_ARG_OPTS
          : wrapper === 'xargs'
            ? XARGS_ARG_OPTS
            : null;
      while (tokens.length && tokens[0].startsWith('-') && tokens[0] !== '-') {
        const opt = tokens.shift();
        if (argOpts && argOpts.has(opt) && tokens.length) tokens.shift();
      }
    }
    if (tokens.length && /^(?:bash|sh|zsh|dash|ksh)$/.test(tokens[0])) {
      let i = 1;
      while (i < tokens.length && tokens[i].startsWith('-') && !/^-[a-zA-Z]*c[a-zA-Z]*$/.test(tokens[i])) i++;
      if (i < tokens.length && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(tokens[i]) && i + 1 < tokens.length) {
        tokens = tokens.slice(i + 1);
        changed = true;
      }
    }
  }
  return tokens.join(' ');
}

function collectDenyCandidates(command) {
  const out = new Set();
  const queue = [command];
  let guard = 0;
  while (queue.length && guard++ < 200) {
    const text = queue.shift();
    if (typeof text !== 'string' || !text.trim()) continue;
    if (out.has(text)) continue;
    out.add(text);
    const analysis = analyzeBashCommand(text);
    for (const piece of [text, ...analysis.segments]) {
      if (!out.has(piece)) out.add(piece);
      const dequoted = piece.replace(/["']/g, '');
      if (dequoted !== piece && !out.has(dequoted)) {
        out.add(dequoted);
        queue.push(dequoted);
      }
      const stripped = stripShellWrappers(piece);
      if (stripped && !out.has(stripped)) {
        out.add(stripped);
        queue.push(stripped);
      }
      const strippedDeq = stripShellWrappers(dequoted);
      if (strippedDeq && !out.has(strippedDeq)) {
        out.add(strippedDeq);
        queue.push(strippedDeq);
      }
      for (const sub of extractSubcommands(piece)) {
        if (!out.has(sub)) queue.push(sub);
      }
    }
  }
  return [...out];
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
        matched = collectDenyCandidates(command).some((candidate) => regex.test(candidate));
      }
    } else {
      const field = getRuleField(toolName, toolInput, { cwd });
      matched = regex.test(field);
    }
    if (matched) return { matched: true, ruleId: rule.id, reason: rule.reason };
  }
  return { matched: false, ruleId: null, reason: null };
}
