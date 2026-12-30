import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processHook, runHook } from '../src/hook.mjs';
import {
  makeTempEnv,
  writeConfig,
  preToolUse,
  permissionRequest,
  withFakeGateway,
  verdictContent,
  runHookProcess,
} from './helpers.mjs';

function baseConfig(temp, overrides = {}) {
  return {
    enabled: true,
    gatewayUrl: 'http://gw.test',
    model: 'm',
    apiFormat: 'anthropic-messages',
    timeoutMs: 1000,
    fallback: 'ask',
    audit: { enabled: true, path: temp.auditPath, maxBytes: 5242880, keepFiles: 3 },
    ...overrides,
  };
}

function modelStub(verdict) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, status: 200, json: async () => verdictContent(verdict) };
  };
  return { calls, fetchImpl };
}

const failFetch = async () => { throw new Error('fetch should not be called'); };

test('disabled config still hard-denies dangerous commands in every mode', async () => {
  for (const mode of ['default', 'auto', 'bypassPermissions']) {
    const temp = makeTempEnv();
    writeConfig(temp, baseConfig(temp, { enabled: false }));
    const res = await processHook(preToolUse({
      permission_mode: mode,
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf /' },
    }), { env: temp.env, fetchImpl: failFetch });
    assert.equal(res.output.hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(res.output.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(res.audit.decision, 'deny');
    assert.equal(res.audit.source, 'rule-deny');
    assert.equal(res.audit.rule_id, 'deny-rm-recursive-root');
  }
});

test('disabled or invalid config stays silent for safe calls and PermissionRequest', async () => {
  for (const invalid of [false, true]) {
    const temp = makeTempEnv();
    if (invalid) fs.writeFileSync(temp.configPath, '{bad', 'utf8');
    else writeConfig(temp, baseConfig(temp, { enabled: false }));
    const pre = await processHook(preToolUse({ tool_input: { command: 'ls' } }), { env: temp.env, fetchImpl: failFetch });
    assert.equal(pre.output, null);
    const req = await processHook(permissionRequest({ tool_input: { command: 'ls' } }), { env: temp.env, fetchImpl: failFetch });
    assert.equal(req.output, null);
  }
});

test('active default allows deterministic safe PreToolUse calls; auto mode does not', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  const allowed = await processHook(preToolUse({ tool_input: { command: 'git status' } }), { env: temp.env, fetchImpl: failFetch });
  assert.equal(allowed.output.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(allowed.output.hookSpecificOutput.permissionDecision, 'allow');
  assert.equal(typeof allowed.output.hookSpecificOutput.permissionDecisionReason, 'string');
  assert.equal(allowed.audit.decision, 'allow');
  assert.equal(allowed.audit.source, 'rule-allow');
  assert.equal(allowed.audit.rule_id, 'allow-git-read');

  const auto = await processHook(preToolUse({ permission_mode: 'auto', tool_input: { command: 'git status' } }), { env: temp.env, fetchImpl: failFetch });
  assert.equal(auto.output, null);
  assert.equal(auto.audit.source, 'inactive');
});

test('chained dangerous command is denied and ambiguous PreToolUse never calls the model', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  const denied = await processHook(preToolUse({ tool_input: { command: 'echo ok; rm -rf /' } }), { env: temp.env, fetchImpl: failFetch });
  assert.equal(denied.output.hookSpecificOutput.permissionDecision, 'deny');
  let called = false;
  const ambiguous = await processHook(preToolUse({ tool_input: { command: 'npm test' } }), {
    env: temp.env,
    fetchImpl: async () => { called = true; throw new Error('no'); },
  });
  assert.equal(ambiguous.output, null);
  assert.equal(ambiguous.audit.source, 'guard');
  assert.equal(called, false);
});

test('missing or unknown permission_mode is inactive except hard-deny guard', async () => {
  for (const mode of [undefined, '', 'unknown']) {
    const temp = makeTempEnv();
    writeConfig(temp, baseConfig(temp));
    const req = await processHook(permissionRequest({ permission_mode: mode, tool_input: { command: 'ls' } }), { env: temp.env, fetchImpl: failFetch });
    assert.equal(req.output, null);
    const preAllow = await processHook(preToolUse({ permission_mode: mode, tool_input: { command: 'git status' } }), { env: temp.env, fetchImpl: failFetch });
    assert.equal(preAllow.output, null);
    const preDeny = await processHook(preToolUse({ permission_mode: mode, tool_input: { command: 'rm -rf /' } }), { env: temp.env, fetchImpl: failFetch });
    assert.equal(preDeny.output.hookSpecificOutput.permissionDecision, 'deny');
  }
});

test('ineligible consent tools are never auto-approved or sent to the model', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  let called = false;
  const res = await processHook(permissionRequest({
    tool_name: 'ExitPlanMode',
    tool_input: { plan: 'do something' },
  }), { env: temp.env, fetchImpl: async () => { called = true; throw new Error('no'); } });
  assert.equal(res.output, null);
  assert.equal(called, false);
  assert.equal(res.audit.source, 'inactive');
});

test('consent tools stay excluded even when autoAllowTools is wildcard', async () => {
  for (const toolName of ['ExitPlanMode', 'AskUserQuestion', 'EnterPlanMode']) {
    const temp = makeTempEnv();
    writeConfig(temp, baseConfig(temp, { autoAllowTools: ['*'] }));
    let called = false;
    const res = await processHook(permissionRequest({
      tool_name: toolName,
      tool_input: { anything: true },
    }), { env: temp.env, fetchImpl: async () => { called = true; throw new Error('no'); } });
    assert.equal(res.output, null, toolName);
    assert.equal(called, false, toolName);
  }
});

test('credential-path write content is redacted in audit even when denied', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  const res = await processHook(preToolUse({
    tool_name: 'Write',
    tool_input: {
      file_path: path.join(temp.home, '.aws', 'credentials'),
      content: 'TOP_SECRET_CONTENT_123',
    },
    cwd: temp.home,
  }), { env: temp.env, fetchImpl: failFetch });
  assert.equal(res.output.hookSpecificOutput.permissionDecision, 'deny');
  const lines = fs.readFileSync(temp.auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].input_summary.includes('TOP_SECRET_CONTENT_123'), false);
  assert.ok(lines[0].input_summary.includes('[REDACTED]'));
});

test('PermissionRequest maps model allow/deny/ask verdicts to exact output shapes', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  const allow = await processHook(permissionRequest(), {
    env: temp.env,
    fetchImpl: modelStub({ decision: 'allow', reason: 'safe install' }).fetchImpl,
  });
  assert.deepEqual(allow.output, {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
  });
  assert.equal(allow.audit.decision, 'allow');
  assert.equal(allow.audit.source, 'model');

  const deny = await processHook(permissionRequest(), {
    env: temp.env,
    fetchImpl: modelStub({ decision: 'deny', reason: 'unsafe install' }).fetchImpl,
  });
  assert.deepEqual(deny.output, {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'unsafe install' } },
  });
  assert.equal(deny.audit.decision, 'deny');

  const ask = await processHook(permissionRequest(), {
    env: temp.env,
    fetchImpl: modelStub({ decision: 'ask', reason: 'need user' }).fetchImpl,
  });
  assert.equal(ask.output, null);
  assert.equal(ask.audit.decision, 'ask');
  assert.equal(ask.audit.source, 'model');
});

test('model failure follows configured fallback and never allows', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp, { fallback: 'ask' }));
  const ask = await processHook(permissionRequest(), {
    env: temp.env,
    fetchImpl: async () => { throw new Error('boom'); },
  });
  assert.equal(ask.output, null);
  assert.equal(ask.audit.decision, 'fallback');
  assert.equal(ask.audit.source, 'fallback');

  const temp2 = makeTempEnv();
  writeConfig(temp2, baseConfig(temp2, { fallback: 'deny' }));
  const deny = await processHook(permissionRequest(), {
    env: temp2.env,
    fetchImpl: async () => { throw new Error('boom'); },
  });
  assert.equal(deny.output.hookSpecificOutput.decision.behavior, 'deny');
  assert.ok(deny.output.hookSpecificOutput.decision.message.startsWith('Permission classifier unavailable:'));
  assert.equal(deny.audit.decision, 'fallback');
});

test('malformed tool_input does not throw or auto-approve', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  const stub = modelStub({ decision: 'ask', reason: 'odd input' });
  const cases = [
    preToolUse({ tool_input: {} }),
    preToolUse({ tool_input: { command: 123 } }),
    preToolUse({ tool_input: null }),
    preToolUse({ tool_name: 'Write', tool_input: { file_path: 42 } }),
    permissionRequest({ tool_input: null }),
    permissionRequest({ tool_input: {} }),
  ];
  for (const payload of cases) {
    const res = await processHook(payload, { env: temp.env, fetchImpl: stub.fetchImpl });
    assert.equal(res.output, null);
  }
  const pre = await processHook(preToolUse({ tool_input: { command: 123 } }), { env: temp.env, fetchImpl: failFetch });
  assert.equal(pre.output, null);
  const req = await processHook(permissionRequest({ tool_input: null }), { env: temp.env, fetchImpl: stub.fetchImpl });
  assert.equal(req.output, null);
});

test('audit log records decisions and redacts secrets', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp));
  await processHook(preToolUse({ tool_input: { command: 'rm -rf / && echo TOKEN=secret' } }), { env: temp.env, fetchImpl: failFetch });
  await processHook(preToolUse({ tool_input: { command: 'git status' } }), { env: temp.env, fetchImpl: failFetch });
  await processHook(permissionRequest(), {
    env: temp.env,
    fetchImpl: modelStub({ decision: 'allow', reason: 'ok' }).fetchImpl,
  });
  const lines = fs.readFileSync(temp.auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  for (const rec of lines) {
    assert.deepEqual(Object.keys(rec).sort(), [
      'decision', 'hook_event_name', 'input_summary', 'reason', 'rule_id',
      'session_id', 'source', 'tool_name', 'ts',
    ]);
  }
  assert.equal(lines[0].decision, 'deny');
  assert.equal(lines[0].source, 'rule-deny');
  assert.equal(lines[0].input_summary.includes('secret'), false);
  assert.ok(lines[0].input_summary.includes('[REDACTED]'));
  assert.equal(lines[1].decision, 'allow');
  assert.equal(lines[1].source, 'rule-allow');
  assert.equal(lines[2].source, 'model');
});

test('model prompt uses workspace roots and canonical path through symlink escape', async () => {
  const temp = makeTempEnv();
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cpc-repo-')));
  fs.mkdirSync(path.join(repo, '.git'));
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cpc-out-')));
  fs.symlinkSync(outside, path.join(repo, 'escape'));
  writeConfig(temp, baseConfig(temp));
  const stub = modelStub({ decision: 'ask', reason: 'outside' });
  await processHook(permissionRequest({
    cwd: repo,
    tool_name: 'Write',
    tool_input: { file_path: path.join(repo, 'escape', 'evil.txt') },
  }), { env: temp.env, fetchImpl: stub.fetchImpl });
  const content = stub.calls[0].body.messages[0].content;
  const parsed = JSON.parse(content.slice(content.indexOf('{')));
  assert.deepEqual(parsed.workspace_roots, [repo]);
  assert.equal(parsed.tool_input.file_path, path.join(outside, 'evil.txt'));
});

test('runHook reports invalid stdin as PreToolUse deny and exits 0', async () => {
  const temp = makeTempEnv();
  const res = await runHook('{', { env: temp.env, fetchImpl: failFetch });
  assert.equal(res.exitCode, 0);
  const parsed = JSON.parse(res.stdout);
  assert.deepEqual(parsed, {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'invalid hook input',
    },
  });
});

test('spawned hook handles PreToolUse stdin payloads', async () => {
  const temp = makeTempEnv();
  writeConfig(temp, baseConfig(temp, { enabled: false }));
  const dangerous = await runHookProcess(JSON.stringify(preToolUse({ tool_input: { command: 'rm -rf /' } })), temp.env);
  assert.equal(dangerous.code, 0);
  assert.equal(JSON.parse(dangerous.stdout).hookSpecificOutput.permissionDecision, 'deny');

  const temp2 = makeTempEnv();
  writeConfig(temp2, baseConfig(temp2));
  const safe = await runHookProcess(JSON.stringify(preToolUse({ tool_input: { command: 'git status' } })), temp2.env);
  assert.equal(safe.code, 0);
  assert.equal(JSON.parse(safe.stdout).hookSpecificOutput.permissionDecision, 'allow');
});

test('spawned hook PermissionRequest works with fake gateway verdicts and errors', async () => {
  const scenarios = [
    { verdict: { decision: 'allow', reason: 'ok' }, expectBehavior: 'allow' },
    { verdict: { decision: 'deny', reason: 'no' }, expectBehavior: 'deny' },
    { verdict: { decision: 'ask', reason: 'unsure' }, expectBehavior: null },
  ];
  for (const scenario of scenarios) {
    const gateway = await withFakeGateway(() => ({ status: 200, body: verdictContent(scenario.verdict) }));
    try {
      const temp = makeTempEnv();
      writeConfig(temp, baseConfig(temp, { gatewayUrl: gateway.url }));
      const res = await runHookProcess(JSON.stringify(permissionRequest()), temp.env);
      assert.equal(res.code, 0);
      if (scenario.expectBehavior === null) {
        assert.equal(res.stdout, '');
      } else {
        const parsed = JSON.parse(res.stdout);
        assert.equal(parsed.hookSpecificOutput.decision.behavior, scenario.expectBehavior);
      }
      assert.equal(gateway.requests[0].url, '/v1/messages');
    } finally {
      await gateway.close();
    }
  }
  const gateway500 = await withFakeGateway(() => ({ status: 500, body: {} }));
  try {
    const temp = makeTempEnv();
    writeConfig(temp, baseConfig(temp, { gatewayUrl: gateway500.url }));
    const res = await runHookProcess(JSON.stringify(permissionRequest()), temp.env);
    assert.equal(res.code, 0);
    assert.equal(res.stdout, '');
  } finally {
    await gateway500.close();
  }
});

test('spawned hook supports OpenAI-compatible gateway format', async () => {
  const gateway = await withFakeGateway(() => ({
    status: 200,
    body: { choices: [{ message: { content: '{"decision":"allow","reason":"ok"}' } }] },
  }));
  try {
    const temp = makeTempEnv();
    writeConfig(temp, baseConfig(temp, { gatewayUrl: gateway.url, apiFormat: 'openai-chat' }));
    const res = await runHookProcess(JSON.stringify(permissionRequest()), temp.env);
    assert.equal(res.code, 0);
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.decision.behavior, 'allow');
    assert.equal(gateway.requests[0].url, '/v1/chat/completions');
  } finally {
    await gateway.close();
  }
});
