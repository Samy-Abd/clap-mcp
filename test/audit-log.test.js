import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { auditEnabled, createAuditLogger } from '../src/audit-log.js';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('audit emits bounded structured events without args, payloads or tokens', () => {
  const lines = [];
  const audit = createAuditLogger({ tokens: ['refract-secret', 'http-secret'], write: line => lines.push(line) });
  audit({ tool: 'set_rating', decision: 'allow', outcome: 'failed', durationMs: performance.now(), error: { code: 'INVALID_CONFIRMATION', request_id: 'req_123' } });
  audit({ tool: 'set_watchlist', operation: 'remove', decision: 'deny', outcome: 'denied', durationMs: 2, error: { code: 'MCP_ACCESS_DENIED' } });
  audit({ tool: 'unknown_refract-secret_tool', knownTool: false, decision: 'allow', outcome: 'success', durationMs: 1 });
  const first = JSON.parse(lines[0]);
  assert.equal(first.tool, 'set_rating');
  assert.match(first.timestamp, /^\d{4}-\d\d-\d\dT.*Z$/);
  assert.equal(first.error_code, 'INVALID_CONFIRMATION');
  assert.equal(first.request_id, 'req_123');
  assert.equal(Number.isFinite(first.duration_ms), true);
  assert.deepEqual(JSON.parse(lines[1]).operation, 'remove');
  assert.equal(JSON.parse(lines[2]).tool, 'unknown_tool');
  assert.equal(lines.join('').includes('refract-secret'), false);
  assert.equal(lines.join('').includes('http-secret'), false);
  assert.equal(lines.join('').includes('arguments'), false);
});

test('audit is enabled by default, can be disabled, and logging failures are swallowed', () => {
  assert.equal(auditEnabled({}), true);
  assert.equal(auditEnabled({ MCP_AUDIT_LOG: 'false' }), false);
  assert.throws(() => auditEnabled({ MCP_AUDIT_LOG: 'no' }), /MCP_AUDIT_LOG/);
  const disabled = createAuditLogger({ enabled: auditEnabled({ MCP_AUDIT_LOG: 'false' }), write: () => { throw new Error('must not write'); } });
  assert.doesNotThrow(() => disabled({ tool: 'get_library', decision: 'allow', outcome: 'success', durationMs: 1 }));
  const broken = createAuditLogger({ write: () => { throw new Error('disk full'); } });
  assert.doesNotThrow(() => broken({ tool: 'get_library', decision: 'allow', outcome: 'success', durationMs: 1 }));
});

test('stdio audit observes tool calls and unknown protocol errors without echoing arguments', { timeout: 10000 }, async t => {
  let diagnostics = '';
  const client = new Client({ name: 'audit-stdio-test', version: '1.0.0' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', './test/fixtures/refract-fetch.js', 'src/index.js'],
    cwd: root,
    env: { ...process.env, REFRACT_TOKEN: 'refract-fake-test-token', REFRACT_TEST_SCENARIO: 'search-and-library' },
    stderr: 'pipe',
  });
  transport.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
  await client.connect(transport);
  const secretArg = 'stdio-private-title';
  await client.callTool({ name: 'search_library', arguments: { query: secretArg } });
  await assert.rejects(client.callTool({ name: 'not_a_tool', arguments: { secret: secretArg } }));
  await new Promise(resolve => setTimeout(resolve, 30));
  const lines = diagnostics.split(/\r?\n/).filter(line => line.includes('"event":"mcp_tool_call"'));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map(line => JSON.parse(line).tool), ['search_library', 'unknown_tool']);
  assert.equal(diagnostics.includes(secretArg), false);
  assert.equal(diagnostics.includes('refract-fake-test-token'), false);
});


test('audit records safe targets and bounded invalid response fields without secrets', () => {
  const lines = [];
  const audit = createAuditLogger({ tokens: ['private-token'], write: line => lines.push(line) });
  audit({ tool: 'get_library_entry', decision: 'allow', outcome: 'failed', durationMs: 1, error: { code: 'INVALID_RESPONSE' }, targetId: 'm_123', invalidField: 'status' });
  assert.equal(JSON.parse(lines[0]).target_id, 'm_123');
  assert.equal(JSON.parse(lines[0]).invalid_field, 'status');
  audit({ tool: 'get_library_entry', decision: 'allow', outcome: 'failed', durationMs: 1, error: { code: 'INVALID_RESPONSE' }, targetId: 'private-token', invalidField: 'status' });
  assert.equal(lines.length, 1);
});


test('MCP audit records a target and generic shared-client validation failure', { timeout: 10000 }, async t => {
  let diagnostics = '';
  const client = new Client({ name: 'audit-client-test', version: '1' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', './test/fixtures/output-policy-fetch.js', 'src/index.js'], cwd: root,
    env: { ...process.env, REFRACT_TOKEN: 'refract-fake-test-token', REFRACT_OUTPUT_SCENARIO: 'bad-id' }, stderr: 'pipe' });
  transport.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
  await client.connect(transport);
  const result = await client.callTool({ name: 'get_library_entry', arguments: { id: 'work_1' } });
  assert.equal(result.structuredContent.code, 'INVALID_RESPONSE');
  await new Promise(resolve => setTimeout(resolve, 30));
  const event = diagnostics.split(/\r?\n/).filter(line => line.includes('mcp_tool_call')).map(JSON.parse).at(-1);
  assert.equal(event.target_id, 'work_1');
  assert.equal(event.invalid_field, 'shape');
  assert.ok(!JSON.stringify(result).includes('invalid_field'));
});


test('MCP audit identifies invalid JSON without exposing its contents', { timeout: 10000 }, async t => {
  let diagnostics = '';
  const client = new Client({ name: 'audit-json-test', version: '1' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', './test/fixtures/output-policy-fetch.js', 'src/index.js'], cwd: root,
    env: { ...process.env, REFRACT_TOKEN: 'refract-fake-test-token', REFRACT_OUTPUT_SCENARIO: 'invalid-json' }, stderr: 'pipe' });
  transport.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
  await client.connect(transport);
  const result = await client.callTool({ name: 'get_library_entry', arguments: { id: 'work_1' } });
  assert.equal(result.structuredContent.code, 'INVALID_RESPONSE');
  await new Promise(resolve => setTimeout(resolve, 30));
  const event = diagnostics.split(/\r?\n/).filter(line => line.includes('mcp_tool_call')).map(JSON.parse).at(-1);
  assert.equal(event.invalid_field, 'json');
  assert.equal(event.target_id, 'work_1');
  assert.ok(!diagnostics.includes('{invalid'));
});
