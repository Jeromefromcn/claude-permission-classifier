#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hookCommand } from './install.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function defaultSettingsPath(env) {
  if (env.CLAUDE_SETTINGS_PATH) return env.CLAUDE_SETTINGS_PATH;
  const home = env.HOME || os.homedir();
  return path.join(home, '.claude', 'settings.json');
}

function resolveTarget(settingsPath, fsImpl) {
  let lstat;
  try {
    lstat = fsImpl.lstatSync(settingsPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  if (lstat.isSymbolicLink()) {
    try {
      return fsImpl.realpathSync(settingsPath);
    } catch {
      throw new Error(`broken settings symlink: ${settingsPath}`);
    }
  }
  return fsImpl.realpathSync(settingsPath);
}

function readSettings(targetPath, fsImpl) {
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

function readStateCommand(stateFile, fsImpl, repoRoot) {
  try {
    const state = JSON.parse(fsImpl.readFileSync(stateFile, 'utf8'));
    if (state && typeof state.command === 'string' && state.command.length > 0) return state.command;
  } catch { /* ignore */ }
  return hookCommand(repoRoot);
}

export function uninstallHooks({
  settingsPath = defaultSettingsPath(process.env),
  repoRoot = DEFAULT_REPO_ROOT,
  env = process.env,
  fsImpl = fs,
} = {}) {
  const targetPath = resolveTarget(settingsPath, fsImpl);
  if (!targetPath || !fsImpl.existsSync(targetPath)) {
    return { changed: false, settingsPath, targetPath: targetPath ?? settingsPath };
  }
  const settings = readSettings(targetPath, fsImpl);
  const stateFile = path.join(path.dirname(settingsPath), '.claude-permission-classifier-hooks.json');
  const command = readStateCommand(stateFile, fsImpl, repoRoot);

  let changed = false;
  if (isPlainObject(settings.hooks)) {
    for (const event of ['PreToolUse', 'PermissionRequest']) {
      const list = settings.hooks[event];
      if (!Array.isArray(list)) continue;
      let eventChanged = false;
      const keptGroups = [];
      for (const group of list) {
        if (!group || !Array.isArray(group.hooks)) {
          keptGroups.push(group);
          continue;
        }
        const filtered = group.hooks.filter((hook) => !(
          hook && hook.type === 'command' && hook.command === command
        ));
        if (filtered.length === group.hooks.length) {
          keptGroups.push(group);
        } else {
          eventChanged = true;
          if (filtered.length > 0) keptGroups.push({ ...group, hooks: filtered });
        }
      }
      if (eventChanged) {
        changed = true;
        if (keptGroups.length === 0) delete settings.hooks[event];
        else settings.hooks[event] = keptGroups;
      }
    }
    if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  }

  if (changed) {
    writeAtomic(targetPath, `${JSON.stringify(settings, null, 2)}\n`, fsImpl);
  }
  try {
    if (fsImpl.existsSync(stateFile)) fsImpl.unlinkSync(stateFile);
  } catch { /* ignore */ }

  return { changed, settingsPath, targetPath };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const result = uninstallHooks();
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(err?.message ?? String(err));
    process.exit(1);
  }
}
