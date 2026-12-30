import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findGitRoot(startDir) {
  let dir = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function expandHome(p, env = process.env) {
  if (typeof p !== 'string') return p;
  const home = env.HOME || os.homedir();
  if (p === '~') return home;
  if (p.startsWith('~/')) return path.join(home, p.slice(2));
  return p;
}

export function canonicalizePath(p) {
  const abs = path.resolve(p);
  let current = abs;
  const tail = [];
  while (true) {
    try {
      const real = fs.realpathSync(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return abs;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

export function getWorkspaceRoots({ cwd, configuredRoots = [], env = process.env } = {}) {
  const roots = new Set();
  const cwdAbs = path.resolve(cwd || process.cwd());
  roots.add(canonicalizePath(cwdAbs));
  const gitRoot = findGitRoot(cwdAbs);
  if (gitRoot) roots.add(canonicalizePath(gitRoot));
  for (const raw of configuredRoots) {
    if (typeof raw !== 'string' || raw.length === 0) continue;
    const expanded = expandHome(raw, env);
    const abs = path.isAbsolute(expanded) ? expanded : path.resolve(cwdAbs, expanded);
    roots.add(canonicalizePath(abs));
  }
  return [...roots];
}

const FILE_PATH_FIELDS = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

export function resolveToolPath(toolName, toolInput, cwd = process.cwd()) {
  const field = FILE_PATH_FIELDS[toolName];
  if (!field || !toolInput || typeof toolInput[field] !== 'string' || toolInput[field].length === 0) {
    return null;
  }
  const raw = toolInput[field];
  const abs = path.isAbsolute(raw) ? raw : path.resolve(cwd, raw);
  return canonicalizePath(abs);
}

export function isInsideWorkspace(targetPath, roots) {
  const target = path.resolve(targetPath);
  for (const rootRaw of roots) {
    if (typeof rootRaw !== 'string') continue;
    const root = path.resolve(rootRaw);
    if (target === root) return true;
    const prefix = root === path.sep ? root : root + path.sep;
    if (target.startsWith(prefix)) return true;
  }
  return false;
}
