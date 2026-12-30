import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findGitRoot,
  expandHome,
  canonicalizePath,
  getWorkspaceRoots,
  resolveToolPath,
  isInsideWorkspace,
} from '../src/workspace.mjs';

function tempDir(prefix = 'cpc-') {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

test('findGitRoot walks up to .git and returns null outside a repo', () => {
  const repo = tempDir();
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'a', 'b'), { recursive: true });
  assert.equal(findGitRoot(path.join(repo, 'a', 'b')), repo);
  const plain = tempDir();
  assert.equal(findGitRoot(plain), null);
});

test('expandHome expands only leading ~ and ~/', () => {
  assert.equal(expandHome('~/x', { HOME: '/h' }), '/h/x');
  assert.equal(expandHome('~', { HOME: '/h' }), '/h');
  assert.equal(expandHome('~other/x', { HOME: '/h' }), '~other/x');
  assert.equal(expandHome('/abs', { HOME: '/h' }), '/abs');
});

test('canonicalizePath normalizes existing and non-existing paths', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'a'));
  fs.mkdirSync(path.join(dir, 'b'));
  assert.equal(canonicalizePath(path.join(dir, 'a', '..', 'b')), path.join(dir, 'b'));
  assert.equal(canonicalizePath(path.join(dir, 'new', 'file.txt')), path.join(dir, 'new', 'file.txt'));
});

test('symlink pointing outside the workspace is resolved outside', () => {
  const repo = tempDir();
  const outside = tempDir();
  fs.symlinkSync(outside, path.join(repo, 'escape'));
  const resolved = resolveToolPath('Write', { file_path: path.join(repo, 'escape', 'evil.txt') }, repo);
  assert.equal(resolved, path.join(outside, 'evil.txt'));
  assert.equal(isInsideWorkspace(resolved, [repo]), false);
  const relative = resolveToolPath('Edit', { file_path: 'escape/evil.txt' }, repo);
  assert.equal(relative, path.join(outside, 'evil.txt'));
});

test('isInsideWorkspace respects path boundaries', () => {
  assert.equal(isInsideWorkspace('/tmp/foo/x', ['/tmp/foo']), true);
  assert.equal(isInsideWorkspace('/tmp/foo', ['/tmp/foo']), true);
  assert.equal(isInsideWorkspace('/tmp/foo-bar', ['/tmp/foo']), false);
  assert.equal(isInsideWorkspace('/tmp/foo-bar/x', ['/tmp/foo']), false);
});

test('resolveToolPath handles tool kinds and invalid inputs', () => {
  const repo = tempDir();
  assert.equal(resolveToolPath('Write', {}, repo), null);
  assert.equal(resolveToolPath('Write', { file_path: 123 }, repo), null);
  assert.equal(resolveToolPath('Bash', { command: 'ls' }, repo), null);
  assert.equal(resolveToolPath('NotebookEdit', { notebook_path: 'n.ipynb' }, repo), path.join(repo, 'n.ipynb'));
  assert.equal(resolveToolPath('MultiEdit', { file_path: 'f.js' }, repo), path.join(repo, 'f.js'));
});

test('getWorkspaceRoots includes cwd, git root and configured roots uniquely', () => {
  const home = tempDir();
  fs.mkdirSync(path.join(home, 'work'));
  const repo = tempDir();
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  const roots = getWorkspaceRoots({
    cwd: path.join(repo, 'sub'),
    configuredRoots: ['~/work', 'sub', path.join(repo, 'sub')],
    env: { HOME: home },
  });
  assert.ok(roots.includes(path.join(home, 'work')));
  assert.ok(roots.includes(path.join(repo, 'sub')));
  assert.ok(roots.includes(repo));
  assert.equal(new Set(roots).size, roots.length);
  assert.equal(roots.filter((r) => r === path.join(repo, 'sub')).length, 1);
});
