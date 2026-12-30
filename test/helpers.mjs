import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HOOK_PATH = path.resolve(__dirname, '..', 'src', 'hook.mjs');

export function makeTempEnv() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cpc-hook-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  const configPath = path.join(root, 'config.json');
  const auditPath = path.join(root, 'audit.jsonl');
  return {
    root,
    home,
    configPath,
    auditPath,
    env: { HOME: home, CPC_CONFIG: configPath },
  };
}

export function writeConfig(temp, config) {
  fs.writeFileSync(temp.configPath, JSON.stringify(config), 'utf8');
  return temp.configPath;
}

export function preToolUse(overrides = {}) {
  return {
    session_id: 'sess-1',
    transcript_path: '/tmp/transcript.jsonl',
    cwd: process.cwd(),
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
    tool_use_id: 'toolu_1',
    ...overrides,
  };
}

export function permissionRequest(overrides = {}) {
  return {
    session_id: 'sess-1',
    transcript_path: '/tmp/transcript.jsonl',
    cwd: process.cwd(),
    permission_mode: 'default',
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'npm install' },
    permission_suggestions: [],
    ...overrides,
  };
}

export async function withFakeGateway(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
      const request = { method: req.method, url: req.url, headers: req.headers, body };
      requests.push(request);
      let result;
      try {
        result = handler(request);
      } catch (err) {
        result = { status: 500, body: { error: String(err) } };
      }
      const status = result?.status ?? 200;
      const payload = result?.body ?? {};
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function verdictContent(verdict) {
  return { content: [{ type: 'text', text: JSON.stringify(verdict) }] };
}

export function runHookProcess(stdinText, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK_PATH], {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ stdout, stderr, code }));
    child.stdin.end(stdinText);
  });
}
