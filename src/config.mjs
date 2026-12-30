import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_RULES } from './default-rules.mjs';

export const DEFAULT_CONFIG = {
  enabled: false,
  gatewayUrl: '',
  model: '',
  apiFormat: 'anthropic-messages',
  timeoutMs: 8000,
  fallback: 'ask',
  policy: '',
  workspaceRoots: [],
  autoAllowTools: ['Bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'mcp__*'],
  rules: { deny: [], allow: [] },
  audit: {
    enabled: true,
    path: '~/.local/state/claude-permission-classifier/audit.jsonl',
    maxBytes: 5242880,
    keepFiles: 3,
  },
};

export const ACTIVE_MODES = new Set(['default', 'acceptEdits']);

export function resolveConfigPath(env = process.env) {
  if (env.CPC_CONFIG) return env.CPC_CONFIG;
  const home = env.HOME || os.homedir();
  return path.join(home, '.config', 'claude-permission-classifier', 'config.json');
}

function defaultConfigWithRules() {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    rules: structuredClone(DEFAULT_RULES),
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateRule(rule, where) {
  if (!isPlainObject(rule)) return `${where} must be an object`;
  for (const key of ['id', 'tool', 'match', 'reason']) {
    if (typeof rule[key] !== 'string' || rule[key].length === 0) {
      return `${where}.${key} must be a non-empty string`;
    }
  }
  try {
    new RegExp(rule.match);
  } catch {
    return `${where}.match must be a valid regular expression`;
  }
  return null;
}

function validateRules(rules) {
  if (!isPlainObject(rules)) return 'rules must be an object';
  for (const kind of ['deny', 'allow']) {
    if (rules[kind] === undefined) continue;
    if (!Array.isArray(rules[kind])) return `rules.${kind} must be an array`;
    for (let i = 0; i < rules[kind].length; i++) {
      const err = validateRule(rules[kind][i], `rules.${kind}[${i}]`);
      if (err) return err;
    }
  }
  return null;
}

function validateConfig(raw) {
  if (!isPlainObject(raw)) return 'config must be a JSON object';
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') return 'enabled must be a boolean';
  for (const key of ['gatewayUrl', 'model', 'policy']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') return `${key} must be a string`;
  }
  if (raw.apiFormat !== undefined && !['anthropic-messages', 'openai-chat'].includes(raw.apiFormat)) {
    return 'apiFormat must be anthropic-messages or openai-chat';
  }
  if (raw.timeoutMs !== undefined && (!Number.isInteger(raw.timeoutMs) || raw.timeoutMs <= 0)) {
    return 'timeoutMs must be a positive integer';
  }
  if (raw.fallback !== undefined && !['ask', 'deny'].includes(raw.fallback)) {
    return 'fallback must be ask or deny';
  }
  for (const key of ['workspaceRoots', 'autoAllowTools']) {
    if (raw[key] !== undefined && (!Array.isArray(raw[key]) || !raw[key].every((v) => typeof v === 'string'))) {
      return `${key} must be an array of strings`;
    }
  }
  if (raw.rules !== undefined) {
    const err = validateRules(raw.rules);
    if (err) return err;
  }
  if (raw.audit !== undefined) {
    if (!isPlainObject(raw.audit)) return 'audit must be an object';
    if (raw.audit.enabled !== undefined && typeof raw.audit.enabled !== 'boolean') {
      return 'audit.enabled must be a boolean';
    }
    if (raw.audit.path !== undefined && typeof raw.audit.path !== 'string') {
      return 'audit.path must be a string';
    }
    if (raw.audit.maxBytes !== undefined && (!Number.isInteger(raw.audit.maxBytes) || raw.audit.maxBytes <= 0)) {
      return 'audit.maxBytes must be a positive integer';
    }
    if (raw.audit.keepFiles !== undefined && (!Number.isInteger(raw.audit.keepFiles) || raw.audit.keepFiles < 0)) {
      return 'audit.keepFiles must be a non-negative integer';
    }
  }
  return null;
}

function mergeRules(builtIn, userRules = {}) {
  const deny = structuredClone(builtIn.deny ?? []);
  const allow = structuredClone(builtIn.allow ?? []);
  const builtInIds = new Set([...deny, ...allow].map((r) => r.id));
  const add = (target, list = []) => {
    for (const rule of list) {
      if (builtInIds.has(rule.id)) {
        const remove = (arr) => {
          const idx = arr.findIndex((r) => r.id === rule.id);
          if (idx >= 0) arr.splice(idx, 1);
        };
        remove(deny);
        remove(allow);
        builtInIds.delete(rule.id);
      }
      target.push(structuredClone(rule));
    }
  };
  add(deny, userRules.deny);
  add(allow, userRules.allow);
  return { deny, allow };
}

export function loadConfig({ env = process.env, readFileSync = fs.readFileSync } = {}) {
  const configPath = resolveConfigPath(env);
  let rawText;
  try {
    rawText = readFileSync(configPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { config: defaultConfigWithRules(), error: null };
    }
    return { config: defaultConfigWithRules(), error: `failed to read config: ${err?.message ?? err}` };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return { config: defaultConfigWithRules(), error: `invalid JSON: ${err.message}` };
  }

  const schemaError = validateConfig(parsed);
  if (schemaError) {
    return { config: defaultConfigWithRules(), error: `invalid config: ${schemaError}` };
  }

  const defaults = defaultConfigWithRules();
  const config = {
    ...defaults,
    ...parsed,
    audit: { ...defaults.audit, ...(parsed.audit ?? {}) },
    rules: mergeRules(DEFAULT_RULES, parsed.rules),
  };
  return { config, error: null };
}

export function isClassifierActive(loaded, permissionMode) {
  return (
    loaded?.error === null &&
    loaded?.config?.enabled === true &&
    ACTIVE_MODES.has(permissionMode)
  );
}
