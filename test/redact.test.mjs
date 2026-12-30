import test from 'node:test';
import assert from 'node:assert/strict';
import { redactText, redactValue, summarizeInput } from '../src/redact.mjs';

test('redactText redacts env-style secret assignments', () => {
  const a = redactText('TOKEN=abc123');
  assert.ok(a.includes('TOKEN=[REDACTED]'));
  assert.ok(!a.includes('abc123'));
  assert.equal(redactText('DB_PASSWORD="p@ss"'), 'DB_PASSWORD=[REDACTED]');
  assert.equal(redactText('api_key=xyz'), 'api_key=[REDACTED]');
});

test('redactText redacts bearer tokens, private keys, and API key shapes', () => {
  assert.equal(redactText('Authorization: Bearer abc.def'), 'Authorization: Bearer [REDACTED]');
  const pem = '-----BEGIN PRIVATE KEY-----\nsecretdata\n-----END PRIVATE KEY-----';
  assert.equal(redactText(pem), '[REDACTED PRIVATE KEY]');
  assert.equal(redactText('key sk-ant-abc123'), 'key [REDACTED]');
  assert.equal(redactText('ls -la'), 'ls -la');
});

test('redactText covers key names, JSON, credential file, and URL credential shapes', () => {
  assert.ok(redactText('SIGNING_KEY=abc123').includes('SIGNING_KEY=[REDACTED]'));
  const json = '{"aws_secret_access_key": "abc123"}';
  const redactedJson = redactText(json);
  assert.equal(redactedJson.includes('abc123'), false);
  assert.ok(redactedJson.includes('[REDACTED]'));
  assert.equal(redactText('aws_secret_access_key = abc123').includes('abc123'), false);
  const url = redactText('https://user:ghp_secret@host');
  assert.equal(url.includes('ghp_secret'), false);
  assert.ok(url.includes('[REDACTED]'));
  const netrc = redactText('machine api.example login user password netrcsecret');
  assert.equal(netrc.includes('netrcsecret'), false);
  assert.ok(netrc.includes('[REDACTED]'));
});

test('redactText does not hide command substitutions', () => {
  assert.equal(redactText('TOKEN=$(rm${IFS}-rf${IFS}/)'), 'TOKEN=$(rm${IFS}-rf${IFS}/)');
});

test('redactValue deep clones and redacts strings without mutating input', () => {
  const input = { command: 'curl -H "Authorization: Bearer x"', nested: ['a', { KEY: 's' }] };
  const output = redactValue(input);
  assert.equal(output.command, 'curl -H "Authorization: Bearer [REDACTED]"');
  assert.equal(output.nested[0], 'a');
  assert.equal(output.nested[1].KEY, 's');
  assert.notEqual(output, input);
  assert.notEqual(output.nested, input.nested);
  assert.equal(input.command, 'curl -H "Authorization: Bearer x"');
  assert.equal(redactValue(42), 42);
  assert.equal(redactValue(null), null);
});

test('summarizeInput truncates by UTF-8 bytes with suffix', () => {
  const long = summarizeInput({ command: 'a'.repeat(5000) }, { maxBytes: 100 });
  assert.ok(long.length <= 100 + '...[truncated]'.length);
  assert.ok(long.endsWith('...[truncated]'));
  const short = summarizeInput({ command: 'ls' }, { maxBytes: 100 });
  assert.equal(short.endsWith('...[truncated]'), false);
  assert.equal(short, '{"command":"ls"}');
  const multi = summarizeInput({ command: 'é'.repeat(60) }, { maxBytes: 20 });
  assert.ok(Buffer.byteLength(multi, 'utf8') <= 20 + Buffer.byteLength('...[truncated]'));
});
