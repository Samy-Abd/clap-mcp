import { t } from './language.js';

const fallbackName = 'unknown_tool';
const errorCodePattern = /^[A-Z][A-Z0-9_]{0,63}$/;
const requestIdPattern = /^[A-Za-z0-9._:/-]{1,128}$/;

export function auditEnabled(env = process.env) {
  const value = env.MCP_AUDIT_LOG;
  if (value !== undefined && value !== 'true' && value !== 'false') {
    throw new Error(t('MCP_AUDIT_LOG must be true or false.', 'MCP_AUDIT_LOG doit valoir true ou false.'));
  }
  return value !== 'false';
}

function safeCode(value, tokens) {
  if (typeof value !== 'string' || !errorCodePattern.test(value)) return undefined;
  return tokens.some(token => token && value.includes(token)) ? undefined : value;
}

function safeRequestId(value, tokens) {
  if (typeof value !== 'string' || !requestIdPattern.test(value)) return undefined;
  return tokens.some(token => token && value.includes(token)) ? undefined : value;
}

export function createAuditLogger({ enabled = true, tokens = [], write = line => process.stderr.write(line) } = {}) {
  // `tokens` may be a function so that renewed credentials stay covered.
  const fixed = typeof tokens === 'function' ? undefined : [...tokens];
  return function audit({ tool, knownTool = true, operation, decision, outcome, durationMs, error, targetId, invalidField, client }) {
    if (!enabled) return;
    try {
      const secrets = (fixed ?? tokens()).filter(value => typeof value === 'string' && value.length > 0);
      const safeTool = knownTool && typeof tool === 'string' ? tool : fallbackName;
      const event = {
        event: 'mcp_tool_call',
        timestamp: new Date().toISOString(),
        tool: safeTool,
        decision,
        outcome,
        duration_ms: Math.max(0, Math.round(durationMs)),
      };
      if (typeof client === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(client)) event.client = client;
      if (['add', 'remove'].includes(operation)) event.operation = operation;
      const code = safeCode(error?.code, secrets);
      const requestId = safeRequestId(error?.request_id ?? error?.requestId, secrets);
      if (code) event.error_code = code;
      if (typeof targetId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(targetId)) event.target_id = targetId;
      if (code === 'INVALID_RESPONSE') event.invalid_field = typeof invalidField === 'string' && /^[a-z_]{1,40}$/.test(invalidField) ? invalidField : 'shape';
      if (requestId) event.request_id = requestId;
      const line = `${JSON.stringify(event)}\n`;
      if (secrets.some(token => line.includes(token))) return;
      write(line);
    } catch { /* Logging must never affect a tool call. */ }
  };
}
