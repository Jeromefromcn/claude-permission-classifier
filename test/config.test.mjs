import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, loadConfig, isClassifierActive, resolveConfigPath } from '../src/config.mjs';
import { DEFAULT_RULES } from '../src/default-rules.mjs';

function reader(contentOrError) {
  return () => { if (contentOrError instanceof Error) throw contentOrError; return contentOrError; };
}
const EXPECTED_DEFAULTS = { ...DEFAULT_CONFIG, rules: structuredClone(DEFAULT_RULES) };
test('missing config returns disabled defaults', () => {
  const err = Object.assign(new Error('missing'), { code: 'ENOENT' });
  const { config, error } = loadConfig({ env: { HOME: '/h' }, readFileSync: reader(err) });
  assert.equal(error, null);
  assert.deepEqual(config, EXPECTED_DEFAULTS);
});
test('valid config merges defaults and rules overrides', () => {
  const json = JSON.stringify({ enabled: true, timeoutMs: 3000, audit: { enabled: false },
    rules: { deny: [{ id: 'x', tool: 'Bash', match: '^bad$', reason: 'user' }], allow: [] } });
  const { config, error } = loadConfig({ env: { HOME: '/h' }, readFileSync: reader(json) });
  assert.equal(error, null);
  assert.equal(config.enabled, true);
  assert.equal(config.timeoutMs, 3000);
  assert.equal(config.audit.enabled, false);
  assert.equal(config.audit.path, DEFAULT_CONFIG.audit.path);
  assert.ok(config.rules.deny.some(r => r.id === 'x' && r.reason === 'user'));
});
test('invalid JSON and invalid schema return error with defaults', () => {
  for (const bad of ['{nope', JSON.stringify({ enabled: 'yes' }), JSON.stringify({ fallback: 'maybe' }),
    JSON.stringify({ rules: { deny: [{ id: 'a', tool: 'Bash', match: '[', reason: 'r' }] } })]) {
    const { config, error } = loadConfig({ env: { HOME: '/h' }, readFileSync: reader(bad) });
    assert.equal(typeof error, 'string');
    assert.deepEqual(config, EXPECTED_DEFAULTS);
  }
});
test('active only when valid, enabled and mode is default or acceptEdits', () => {
  const ok = { config: { ...DEFAULT_CONFIG, enabled: true }, error: null };
  assert.equal(isClassifierActive(ok, 'default'), true);
  assert.equal(isClassifierActive(ok, 'acceptEdits'), true);
  for (const m of ['auto', 'bypassPermissions', 'dontAsk', 'plan', '', undefined]) assert.equal(isClassifierActive(ok, m), false);
  assert.equal(isClassifierActive({ ...ok, config: { ...DEFAULT_CONFIG, enabled: false } }, 'default'), false);
  assert.equal(isClassifierActive({ config: { ...DEFAULT_CONFIG, enabled: true }, error: 'bad' }, 'default'), false);
});
test('resolveConfigPath prefers CPC_CONFIG', () => {
  assert.equal(resolveConfigPath({ CPC_CONFIG: '/tmp/x.json', HOME: '/h' }), '/tmp/x.json');
  assert.equal(resolveConfigPath({ HOME: '/h' }), '/h/.config/claude-permission-classifier/config.json');
});
