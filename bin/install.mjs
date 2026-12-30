#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_CONFIG, resolveConfigPath } from '../src/config.mjs';
import { DEFAULT_RULES } from '../src/default-rules.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

export const PRETOOLUSE_MATCHER = 'Bash|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|mcp__.*';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function defaultSettingsPath(env) {
  if (env.CLAUDE_SETTINGS_PATH) return env.CLAUDE_SETTINGS_PATH;
  const home = env.HOME || os.homedir();
  return path.join(home, '.claude', 'settings.json');
}

export function hookCommand(repoRoot = DEFAULT_REPO_ROOT) {
  return `node ${path.join(repoRoot, 'src', 'hook.mjs')}`;
}

function resolveTarget(settingsPath, fsImpl) {
  let lstat;
  try {
    lstat = fsImpl.lstatSync(settingsPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { targetPath: settingsPath, isSymlink: false };
    }
    throw err;
  }
  if (lstat.isSymbolicLink()) {
    let targetPath;
    try {
      targetPath = fsImpl.realpathSync(settingsPath);
    } catch {
      throw new Error(`broken settings symlink: ${settingsPath}`);
    }
    return { targetPath, isSymlink: true };
  }
  return { targetPath: fsImpl.realpathSync(settingsPath), isSymlink: false };
}

function readSettings(targetPath, fsImpl) {
  if (!fsImpl.existsSync(targetPath)) return {};
  const raw = fsImpl.readFileSync(targetPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`invalid settings JSON: ${targetPath}`);
  }
  if (!isPlainObject(parsed)) throw new Error(`settings must be a JSON object: ${targetPath}`);
  if (parsed.hooks !== undefined) {
    if (!isPlainObject(parsed.hooks)) throw new Error('settings.hooks must be an object');
    for (const [event, list] of Object.entries(parsed.hooks)) {
      if (!Array.isArray(list)) throw new Error(`settings.hooks.${event} must be an array`);
    }
  }
  return parsed;
}

function writeAtomic(targetPath, content, fsImpl) {
  const dir = path.dirname(targetPath);
  fsImpl.mkdirSync(dir, { recursive: true });
  let mode = 0o600;
  if (fsImpl.existsSync(targetPath)) {
    try {
      mode = fsImpl.statSync(targetPath).mode & 0o777;
    } catch { /* ignore */ }
    try {
      fsImpl.copyFileSync(targetPath, `${targetPath}.bak`);
    } catch { /* ignore */ }
  }
  const tmp = path.join(dir, `.${path.basename(targetPath)}.tmp-${process.pid}-${Date.now()}`);
  fsImpl.writeFileSync(tmp, content, { mode });
  fsImpl.renameSync(tmp, targetPath);
}

function writeStarterConfig(env, fsImpl) {
  const configPath = resolveConfigPath(env);
  if (fsImpl.existsSync(configPath)) return false;
  fsImpl.mkdirSync(path.dirname(configPath), { recursive: true });
  const starter = {
    ...structuredClone(DEFAULT_CONFIG),
    enabled: false,
    rules: structuredClone(DEFAULT_RULES),
  };
  fsImpl.writeFileSync(configPath, `${JSON.stringify(starter, null, 2)}\n`, { mode: 0o600 });
  return true;
}

export function installHooks({
  settingsPath = defaultSettingsPath(process.env),
  repoRoot = DEFAULT_REPO_ROOT,
  env = process.env,
  fsImpl = fs,
} = {}) {
  const { targetPath, isSymlink } = resolveTarget(settingsPath, fsImpl);
  const settings = readSettings(targetPath, fsImpl);
  const command = hookCommand(repoRoot);
  const specs = [
    {
      event: 'PreToolUse',
      group: {
        matcher: PRETOOLUSE_MATCHER,
        hooks: [{ type: 'command', command, timeout: 10, onFailure: 'block' }],
      },
    },
    {
      event: 'PermissionRequest',
      group: {
        hooks: [{ type: 'command', command, timeout: 15, statusMessage: 'Classifying permission...' }],
      },
    },
  ];

  let changed = false;
  for (const spec of specs) {
    const existing = settings.hooks?.[spec.event] ?? [];
    const already = existing.some((group) => Array.isArray(group?.hooks) &&
      group.hooks.some((hook) => hook && hook.type === 'command' && hook.command === command));
    if (already) continue;
    if (!settings.hooks) settings.hooks = {};
    if (!Array.isArray(settings.hooks[spec.event])) settings.hooks[spec.event] = [];
    settings.hooks[spec.event].push(spec.group);
    changed = true;
  }

  if (changed) {
    writeAtomic(targetPath, `${JSON.stringify(settings, null, 2)}\n`, fsImpl);
  }

  const stateFile = path.join(path.dirname(settingsPath), '.claude-permission-classifier-hooks.json');
  fsImpl.mkdirSync(path.dirname(stateFile), { recursive: true });
  fsImpl.writeFileSync(stateFile, `${JSON.stringify({
    version: 1,
    command,
    settingsPath,
    targetPath,
  }, null, 2)}\n`, { mode: 0o600 });

  const configCreated = writeStarterConfig(env, fsImpl);
  const warnings = [
    'auto permission mode gets only the hard-deny guard; classifier auto-approval requires default or acceptEdits mode',
  ];
  if (isSymlink) {
    warnings.push(`settings path is a symlink; modified target ${targetPath}`);
  }

  return {
    changed,
    settingsPath,
    targetPath,
    configCreated,
    warnings,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const result = installHooks();
    console.log(JSON.stringify(result, null, 2));
    for (const warning of result.warnings) console.error(`warning: ${warning}`);
  } catch (err) {
    console.error(err?.message ?? String(err));
    process.exit(1);
  }
}
