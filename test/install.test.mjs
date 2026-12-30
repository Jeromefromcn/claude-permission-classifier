import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installHooks, PRETOOLUSE_MATCHER } from '../bin/install.mjs';
import { uninstallHooks } from '../bin/uninstall.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INSTALL_BIN = path.resolve(__dirname, '..', 'bin', 'install.mjs');

function tempDir() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cpc-install-')));
}

test('install preserves existing hooks and adds classifier hooks with starter config', () => {
  const dir = tempDir();
  const settingsPath = path.join(dir, 'settings.json');
  const notifyHook = { matcher: '', hooks: [{ type: 'command', command: '/notify.sh' }] };
  const otherPre = { matcher: 'Bash', hooks: [{ type: 'command', command: '/other.sh' }] };
  fs.writeFileSync(settingsPath, JSON.stringify({
    theme: 'dark',
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: '/stop.sh' }] }],
      PermissionRequest: [notifyHook],
      PreToolUse: [otherPre],
    },
  }, null, 2));
  const configPath = path.join(dir, 'config', 'config.json');
  const env = { HOME: path.join(dir, 'home'), CPC_CONFIG: configPath };

  const res = installHooks({ settingsPath, env });
  assert.equal(res.changed, true);
  assert.equal(res.configCreated, true);
  assert.equal(res.targetPath, fs.realpathSync(settingsPath));
  assert.ok(res.warnings.some((w) => /auto/i.test(w) && /default|acceptEdits/i.test(w)));

  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(settings.theme, 'dark');
  assert.deepEqual(settings.hooks.PermissionRequest[0], notifyHook);
  assert.equal(settings.hooks.PermissionRequest.length, 2);
  const reqGroup = settings.hooks.PermissionRequest[1];
  assert.equal(reqGroup.matcher, undefined);
  assert.equal(reqGroup.hooks.length, 1);
  const reqHook = reqGroup.hooks[0];
  assert.equal(reqHook.type, 'command');
  assert.ok(reqHook.command.startsWith('node ') && reqHook.command.endsWith('/src/hook.mjs'));
  assert.equal(reqHook.timeout, 15);
  assert.equal(reqHook.statusMessage, 'Classifying permission...');

  assert.deepEqual(settings.hooks.PreToolUse[0], otherPre);
  assert.equal(settings.hooks.PreToolUse.length, 2);
  const preGroup = settings.hooks.PreToolUse[1];
  assert.equal(preGroup.matcher, PRETOOLUSE_MATCHER);
  assert.equal(preGroup.hooks[0].timeout, 10);
  assert.equal(preGroup.hooks[0].onFailure, 'block');
  assert.equal(preGroup.hooks[0].command, reqHook.command);

  assert.ok(fs.existsSync(`${settingsPath}.bak`));
  const starter = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(starter.enabled, false);
  assert.ok(starter.rules.deny.length > 0);
});

test('install does not overwrite existing config', () => {
  const dir = tempDir();
  const settingsPath = path.join(dir, 'settings.json');
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, '{"enabled":true,"timeoutMs":123}', 'utf8');
  const res = installHooks({ settingsPath, env: { HOME: dir, CPC_CONFIG: configPath } });
  assert.equal(res.configCreated, false);
  assert.equal(fs.readFileSync(configPath, 'utf8'), '{"enabled":true,"timeoutMs":123}');
  assert.equal(res.changed, true);
});

test('install is idempotent and writes state file', () => {
  const dir = tempDir();
  const settingsPath = path.join(dir, 'settings.json');
  const env = { HOME: dir, CPC_CONFIG: path.join(dir, 'config.json') };
  const first = installHooks({ settingsPath, env });
  assert.equal(first.changed, true);
  const before = fs.readFileSync(settingsPath, 'utf8');
  const second = installHooks({ settingsPath, env });
  assert.equal(second.changed, false);
  assert.equal(fs.readFileSync(settingsPath, 'utf8'), before);
  const settings = JSON.parse(before);
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.equal(settings.hooks.PermissionRequest.length, 1);
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.claude-permission-classifier-hooks.json'), 'utf8'));
  assert.equal(state.version, 1);
  assert.ok(state.command.endsWith('/src/hook.mjs'));
});

test('symlinked settings stay symlinked through install and uninstall', () => {
  const root = tempDir();
  const dotfiles = path.join(root, 'dotfiles');
  const claudeDir = path.join(root, 'claude');
  fs.mkdirSync(dotfiles);
  fs.mkdirSync(claudeDir);
  const target = path.join(dotfiles, 'settings.json');
  const link = path.join(claudeDir, 'settings.json');
  const notifyHook = { matcher: '', hooks: [{ type: 'command', command: '/notify.sh' }] };
  fs.writeFileSync(target, JSON.stringify({ hooks: { PermissionRequest: [notifyHook] } }));
  fs.symlinkSync(target, link);
  const env = { HOME: root, CPC_CONFIG: path.join(root, 'config.json') };

  const res = installHooks({ settingsPath: link, env });
  assert.equal(res.changed, true);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  assert.ok(res.warnings.some((w) => /symlink/i.test(w)));
  const settings = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.equal(settings.hooks.PermissionRequest.length, 2);
  assert.equal(settings.hooks.PreToolUse.length, 1);
  const stateFile = path.join(claudeDir, '.claude-permission-classifier-hooks.json');
  assert.ok(fs.existsSync(stateFile));

  const un = uninstallHooks({ settingsPath: link, env });
  assert.equal(un.changed, true);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  const after = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.deepEqual(after.hooks.PermissionRequest, [notifyHook]);
  assert.equal(after.hooks.PreToolUse, undefined);
  assert.equal(fs.existsSync(stateFile), false);
});

test('invalid JSON and broken symlink throw without overwriting', () => {
  const dir = tempDir();
  const settingsPath = path.join(dir, 'settings.json');
  fs.writeFileSync(settingsPath, '{bad', 'utf8');
  assert.throws(() => installHooks({ settingsPath, env: { HOME: dir, CPC_CONFIG: path.join(dir, 'c.json') } }));
  assert.equal(fs.readFileSync(settingsPath, 'utf8'), '{bad');

  const brokenDir = tempDir();
  const broken = path.join(brokenDir, 'settings.json');
  fs.symlinkSync(path.join(brokenDir, 'missing.json'), broken);
  assert.throws(() => installHooks({ settingsPath: broken, env: { HOME: brokenDir, CPC_CONFIG: path.join(brokenDir, 'c.json') } }));
});

test('uninstall is a no-op when missing or unrelated hooks exist', () => {
  const dir = tempDir();
  const missing = path.join(dir, 'missing.json');
  const resMissing = uninstallHooks({ settingsPath: missing, env: { HOME: dir } });
  assert.equal(resMissing.changed, false);

  const settingsPath = path.join(dir, 'settings.json');
  const content = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: '/stop.sh' }] }] } });
  fs.writeFileSync(settingsPath, content);
  const res = uninstallHooks({ settingsPath, env: { HOME: dir } });
  assert.equal(res.changed, false);
  assert.equal(fs.readFileSync(settingsPath, 'utf8'), content);
});

test('install CLI exits 0 and updates settings', () => {
  const dir = tempDir();
  const settingsPath = path.join(dir, 'settings.json');
  const configPath = path.join(dir, 'config.json');
  const env = {
    ...process.env,
    HOME: dir,
    CLAUDE_SETTINGS_PATH: settingsPath,
    CPC_CONFIG: configPath,
    XDG_CONFIG_HOME: path.join(dir, 'xdg'),
  };
  const result = spawnSync(process.execPath, [INSTALL_BIN], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.equal(settings.hooks.PermissionRequest.length, 1);
  assert.ok(fs.existsSync(configPath));
});
