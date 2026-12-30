import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summarizeInput } from './redact.mjs';

export function buildAuditRecord({
  ts,
  sessionId,
  hookEventName,
  toolName,
  decision,
  source,
  ruleId = null,
  reason = '',
  toolInput,
}) {
  return {
    ts,
    session_id: sessionId,
    hook_event_name: hookEventName,
    tool_name: toolName,
    decision,
    source,
    rule_id: ruleId,
    reason,
    input_summary: summarizeInput(toolInput),
  };
}

function expandAuditPath(p, env) {
  if (typeof p !== 'string') return p;
  const home = env.HOME || os.homedir();
  if (p === '~') return home;
  if (p.startsWith('~/')) return path.join(home, p.slice(2));
  return p;
}

export function writeAudit(record, config, { env = process.env, fsImpl = fs } = {}) {
  try {
    const audit = config?.audit;
    if (!audit || audit.enabled === false) return;
    const file = expandAuditPath(audit.path, env);
    if (typeof file !== 'string' || file.length === 0) return;
    const dir = path.dirname(file);
    fsImpl.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const line = `${JSON.stringify(record)}\n`;
    const lineBytes = Buffer.byteLength(line, 'utf8');
    let size = 0;
    try {
      size = fsImpl.statSync(file).size;
    } catch {
      size = 0;
    }
    const maxBytes = Number.isInteger(audit.maxBytes) && audit.maxBytes > 0 ? audit.maxBytes : 5242880;
    const keepFiles = Number.isInteger(audit.keepFiles) && audit.keepFiles >= 0 ? audit.keepFiles : 3;
    if (size + lineBytes > maxBytes) {
      if (keepFiles > 0) {
        try {
          if (fsImpl.existsSync(`${file}.${keepFiles}`)) fsImpl.unlinkSync(`${file}.${keepFiles}`);
        } catch { /* ignore */ }
        for (let i = keepFiles - 1; i >= 1; i--) {
          try {
            if (fsImpl.existsSync(`${file}.${i}`)) fsImpl.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
          } catch { /* ignore */ }
        }
        try {
          if (fsImpl.existsSync(file)) fsImpl.renameSync(file, `${file}.1`);
        } catch { /* ignore */ }
      } else {
        try {
          if (fsImpl.existsSync(file)) fsImpl.unlinkSync(file);
        } catch { /* ignore */ }
      }
    }
    fsImpl.appendFileSync(file, line, { mode: 0o600 });
  } catch {
    // Audit failures must never affect the permission decision.
  }
}
