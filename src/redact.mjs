const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const JSON_SECRET_RE = /("([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|_KEY)[A-Za-z0-9_]*)"\s*:\s*)("[^"]*"|'[^']*'|[^\s,}\n]+)/gi;
const ENV_SECRET_RE = /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|_KEY)[A-Za-z0-9_]*)\s*=\s*((?:"(?!\$\()[^"]*"|'(?!\$\()[^']*'|(?!\$\(|`)[^\s"'`]+))/gi;
const URL_CRED_RE = /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^@\s]+)(@)/gi;
const NETRC_RE = /\b(password)\s+(\S+)/gi;
const API_KEY_RE = /\b(?:sk-ant-[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]{16,})\b/g;

const CREDENTIAL_PATH_PATTERNS = [
  /(^|\/)(?:\.ssh|\.aws)(?:\/|$)/,
  /(^|\/)\.claude\/\.credentials\.json$/,
  /(^|\/)\.git-credentials$/,
  /(^|\/)\.netrc$/,
];

export function isCredentialPath(filePath) {
  if (typeof filePath !== 'string') return false;
  return CREDENTIAL_PATH_PATTERNS.some((pattern) => pattern.test(filePath));
}

export function redactText(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(PRIVATE_KEY_RE, '[REDACTED PRIVATE KEY]')
    .replace(BEARER_RE, '$1[REDACTED]')
    .replace(JSON_SECRET_RE, '$1"[REDACTED]"')
    .replace(ENV_SECRET_RE, '$1=[REDACTED]')
    .replace(URL_CRED_RE, '$1[REDACTED]$3')
    .replace(NETRC_RE, '$1 [REDACTED]')
    .replace(API_KEY_RE, '[REDACTED]');
}

export function redactValue(value) {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = redactValue(val);
    }
    return out;
  }
  return value;
}

function truncateUtf8(text, maxBytes) {
  let used = 0;
  let result = '';
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (used + charBytes > maxBytes) break;
    used += charBytes;
    result += char;
  }
  return result;
}

export function summarizeInput(toolInput, { maxBytes = 4096 } = {}) {
  const json = JSON.stringify(redactValue(toolInput ?? {}));
  if (Buffer.byteLength(json, 'utf8') <= maxBytes) return json;
  return `${truncateUtf8(json, maxBytes)}...[truncated]`;
}
