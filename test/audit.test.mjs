import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAuditRecord, writeAudit } from '../src/audit.mjs';

function tempDir() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cpc-audit-')));
}
function auditConfig(file, overrides = {}) {
  return {
    audit: { enabled: true, path: file, maxBytes: 5242880, keepFiles: 3, ...overrides },
  };
}
function record(reason) {
  return buildAuditRecord({
    ts: '2026-12-30T00:00:00.000Z',
    sessionId: 's1',
    hookEventName: 'PreToolUse',
    toolName: 'Bash',
    decision: 'allow',
    source: 'rule-allow',
    ruleId: 'r',
    reason,
    toolInput: { command: 'ls' },
  });
}

test('buildAuditRecord produces exact keys and redacts input summary', () => {
  const rec = buildAuditRecord({
    ts: 't',
    sessionId: 's',
    hookEventName: 'PermissionRequest',
    toolName: 'Bash',
    decision: 'deny',
    source: 'rule-deny',
    ruleId: 'rule1',
    reason: 'bad',
    toolInput: { command: 'TOKEN=secret' },
  });
  assert.deepEqual(Object.keys(rec).sort(), [
    'decision', 'hook_event_name', 'input_summary', 'reason', 'rule_id',
    'session_id', 'source', 'tool_name', 'ts',
  ]);
  assert.equal(rec.input_summary.includes('secret'), false);
  assert.ok(rec.input_summary.includes('[REDACTED]'));
  assert.equal(rec.rule_id, 'rule1');
});

test('disabled audit writes nothing', () => {
  const dir = tempDir();
  const file = path.join(dir, 'audit.jsonl');
  writeAudit(record('x'), { audit: { enabled: false, path: file, maxBytes: 1000, keepFiles: 1 } });
  assert.equal(fs.existsSync(file), false);
});

test('enabled audit creates parent directory and appends JSON lines', () => {
  const dir = tempDir();
  const file = path.join(dir, 'nested', 'audit.jsonl');
  writeAudit(record('one'), auditConfig(file));
  writeAudit(record('two'), auditConfig(file));
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).reason, 'one');
  assert.equal(JSON.parse(lines[1]).reason, 'two');
  assert.ok(fs.statSync(file).size > 0);
});

test('rotation keeps newest active and bounded rotated files', () => {
  const dir = tempDir();
  const file = path.join(dir, 'audit.jsonl');
  const cfg = auditConfig(file, { maxBytes: 120, keepFiles: 2 });
  writeAudit(record('r1'), cfg);
  writeAudit(record('r2'), cfg);
  writeAudit(record('r3'), cfg);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8').trim()).reason, 'r3');
  assert.equal(JSON.parse(fs.readFileSync(`${file}.1`, 'utf8').trim()).reason, 'r2');
  assert.equal(JSON.parse(fs.readFileSync(`${file}.2`, 'utf8').trim()).reason, 'r1');
  assert.equal(fs.existsSync(`${file}.3`), false);
});

test('write failure is swallowed', () => {
  const dir = tempDir();
  const cfg = auditConfig(dir, { maxBytes: 1000, keepFiles: 1 });
  assert.doesNotThrow(() => writeAudit(record('x'), cfg));
});
