import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createAccessPolicy } from '../src/access-policy.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const token = 'refract-policy-test-token';
const httpToken = 'mcp-policy-test-token-synthetic-secret-0123456789';
const execFileAsync = promisify(execFile);
const reads = ['get_profile', 'search_library', 'get_library', 'get_library_entry', 'get_history', 'get_ratings',
  'get_up_next', 'get_watchlist', 'get_stats', 'get_analytics', 'get_calendar', 'get_lists', 'get_list_items', 'get_changes'];
const writes = {
  log_watch: { type: 'movie', id: 'm_a' },
  set_rating: { target: 'movie', id: 'm_a', value: 7, visibility: 'private' },
  set_status: { id: 'm_a', status: 'completed' },
  set_watchlist: { id: 'm_a', action: 'add' },
  create_list: { name: 'Liste' }, update_list: { id: 'list_a', name: 'Liste' },
  reorder_list: { id: 'list_a', ids: ['m_a'] },
  modify_list_items: { id: 'list_a', item_id: 'm_a', action: 'add' },
};
const removals = {
  remove_from_library: { id: 'm_a' }, remove_watch: { type: 'movie_play', play_id: 'play_a' },
  remove_rating: { target: 'movie', id: 'm_a' }, delete_list: { id: 'list_a' },
};
const datasets = ['library', 'watchlist', 'history', 'ratings', 'lists', 'list_items'];
const modern = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
  capabilities: { elicitation: { form: {} } }, inputRequired: { autoFulfill: false },
};

function environment(config = {}) {
  const env = { ...process.env };
  for (const key of ['MCP_TOOL_PROFILE', 'MCP_EXPORT_DATASETS', 'MCP_HTTP_HOST']) delete env[key];
  return { ...env, REFRACT_TOKEN: token, MCP_HTTP_TOKEN: httpToken, PORT: '0', ...config };
}

async function connect(t, transport, config = {}) {
  const env = environment({ MCP_TOOL_PROFILE: 'full', ...config });
  const args = ['--import', './test/fixtures/access-policy-fetch.js'];
  const client = new Client({ name: 'access-policy-tests', version: '1' }, modern);
  t.after(() => client.close());
  if (transport === 'stdio') {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [...args, 'src/index.js'], cwd: root, env, stderr: 'ignore',
    }));
    return { client };
  }
  const child = spawn(process.execPath, [...args, 'src/http.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
  const closed = once(child, 'close');
  t.after(async () => { child.kill(); await closed; });
  let diagnostics = '';
  const listening = new Promise(resolve => {
    child.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostics += chunk;
      const match = /listening on http:\/\/(127\.0\.0\.1|0\.0\.0\.0):(\d+)\/mcp/.exec(diagnostics);
      if (match) resolve({ host: match[1], endpoint: new URL(`http://127.0.0.1:${match[2]}/mcp`) });
    });
  });
  const started = await Promise.race([listening, closed.then(() => { throw new Error(diagnostics); })]);
  await client.connect(new StreamableHTTPClientTransport(started.endpoint, {
    requestInit: { headers: { authorization: `Bearer ${httpToken}` } },
  }));
  return { client, ...started };
}

async function callCount(client) {
  const result = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!result.isError, result.content[0]?.text);
  return result.structuredContent.data.movies.watched;
}

async function assertHidden(client, name, args) {
  await assert.rejects(client.callTool({ name, arguments: args }), /disabled/i);
}

async function assertDenied(client, name, args) {
  const result = await client.callTool({ name, arguments: args }, { allowInputRequired: true });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, 'MCP_ACCESS_DENIED');
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
}

for (const transport of ['stdio', 'http']) {
  test(`${transport}: explicit full preserves all tools, annotations and six exports`, { timeout: 30000 }, async t => {
    const { client, host } = await connect(t, transport);
    if (host) assert.equal(host, '127.0.0.1'); // PORT alone must never expose the listener.
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), [...reads, ...Object.keys(writes), ...Object.keys(removals), 'export_data'].sort());
    assert.deepEqual(tools.find(t => t.name === 'get_library').annotations,
      { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
    assert.equal(tools.find(t => t.name === 'modify_list_items').annotations.destructiveHint, true);
    assert.ok(client.getServerCapabilities().tools);
    for (const dataset of datasets) {
      const result = await client.callTool({ name: 'export_data', arguments: {
        dataset, ...(dataset === 'list_items' ? { list_id: 'list_a' } : {}),
      } });
      assert.ok(!result.isError, result.content[0]?.text);
      assert.equal(result.structuredContent.data.dataset, dataset);
      assert.equal(result.structuredContent.data.format, 'json');
    }
    const implicit = await client.callTool({ name: 'export_data', arguments: {} });
    assert.equal(implicit.structuredContent.data.dataset, 'library');
  });

  test(`${transport}: read-only hides all writes and exports, direct calls never reach Refract`, { timeout: 30000 }, async t => {
    const { client } = await connect(t, transport, { MCP_TOOL_PROFILE: 'read-only' });
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), [...reads].sort());
    for (const [name, args] of Object.entries({ ...writes, ...removals, export_data: {} })) await assertHidden(client, name, args);
    await assertDenied(client, 'search_library', { id_type: 'tmdb', id: '123', type: 'movie' });
    assert.equal(await callCount(client), 0);
    const personal = await client.callTool({ name: 'search_library', arguments: { query: 'example' } });
    assert.ok(!personal.isError);
    const library = await client.callTool({ name: 'get_library', arguments: {} });
    assert.deepEqual(library.structuredContent.data, []);
    assert.equal(await callCount(client), 2);
  });

  test(`${transport}: read-write blocks removals before any API call or form, retains additions and approvals`, { timeout: 30000 }, async t => {
    const { client } = await connect(t, transport, { MCP_TOOL_PROFILE: 'read-write' });
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), [...reads, ...Object.keys(writes)].sort());
    for (const [name, args] of Object.entries({ ...removals, export_data: {} })) await assertHidden(client, name, args);
    await assertDenied(client, 'set_watchlist', { id: 'm_a', action: 'remove' });
    await assertDenied(client, 'modify_list_items', { id: 'list_a', item_id: 'm_a', action: 'remove' });
    for (const args of [{ description: null }, { description: null, visibility: 'public', name: 'Nouvelle' }]) {
      await assertDenied(client, 'update_list', { id: 'list_a', ...args });
    }
    // Schema validation still runs first, preserving strict tool contracts.
    const invalid = await client.callTool({ name: 'set_watchlist', arguments: { id: 'm_a', action: 'remove', confirm: true } });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /invalid arguments|validation error/i);
    assert.equal(invalid.structuredContent?.code, undefined);
    assert.equal(await callCount(client), 0);

    const call = { name: 'create_list', arguments: { name: 'Partagée', visibility: 'public' } };
    const preview = await client.callTool(call, { allowInputRequired: true });
    assert.equal(preview.resultType, 'input_required');
    assert.equal(await callCount(client), 0);
    const approved = { ...call, requestState: preview.requestState,
      inputResponses: { confirm_list_creation_sharing: { action: 'accept', content: { confirm: true } } } };
    const created = await client.callTool(approved);
    assert.ok(!created.isError, created.content[0]?.text);
    assert.equal(created.structuredContent.data.visibility, 'public');
    const replay = await client.callTool(approved);
    assert.equal(replay.structuredContent.code, 'INVALID_CONFIRMATION');
    assert.equal(await callCount(client), 1);
    for (const [name, args] of [
      ['set_watchlist', { id: 'm_a', action: 'add' }],
      ['modify_list_items', { id: 'list_a', item_id: 'm_a', action: 'add' }],
      ['update_list', { id: 'list_a', description: '' }],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, result.content[0]?.text);
    }
    assert.equal(await callCount(client), 5); // add-to-list first reads the owned list.
  });

  for (const profile of ['full', 'read-only', 'read-write']) {
    test(`${transport}: ${profile} exports use only explicit allowed datasets including the implicit default`, { timeout: 30000 }, async t => {
      const { client } = await connect(t, transport, { MCP_TOOL_PROFILE: profile, MCP_EXPORT_DATASETS: ' watchlist, lists, list_items ' });
      assert.ok((await client.listTools()).tools.some(t => t.name === 'export_data'));
      for (const args of [{}, { dataset: 'library' }, { dataset: 'history' }, { dataset: 'ratings' }]) await assertDenied(client, 'export_data', args);
      assert.equal(await callCount(client), 0);
      for (const dataset of ['watchlist', 'lists', 'list_items']) {
        const result = await client.callTool({ name: 'export_data', arguments: { dataset, ...(dataset === 'list_items' ? { list_id: 'list_a' } : {}) } });
        assert.ok(!result.isError, result.content[0]?.text);
        assert.equal(result.structuredContent.data.dataset, dataset);
      }
      assert.equal(await callCount(client), 3);
    });
  }

  test(`${transport}: explicitly empty export permissions hide export_data even in full`, { timeout: 30000 }, async t => {
    const { client } = await connect(t, transport, { MCP_EXPORT_DATASETS: '' });
    assert.ok(!(await client.listTools()).tools.some(t => t.name === 'export_data'));
    await assertHidden(client, 'export_data', {});
    assert.equal(await callCount(client), 0);
  });
}

test('sans MCP_TOOL_PROFILE, la politique est en lecture seule et sans export', () => {
  const policy = createAccessPolicy({});
  assert.equal(policy.profile, 'read-only');
  assert.equal(policy.isVisible('get_library'), true);
  for (const name of ['log_watch', 'remove_rating', 'export_data']) assert.equal(policy.isVisible(name), false);
});

test('HTTP accepts an explicit wildcard bind for hosted deployments', { timeout: 30000 }, async t => {
  const { host } = await connect(t, 'http', { MCP_HTTP_HOST: '0.0.0.0' });
  assert.equal(host, '0.0.0.0');
});

for (const entry of ['src/index.js', 'src/http.js']) {
  for (const [key, value] of [['MCP_TOOL_PROFILE', token], ['MCP_TOOL_PROFILE', ''],
    ['MCP_EXPORT_DATASETS', token], ['MCP_EXPORT_DATASETS', 'library,'], ['MCP_EXPORT_DATASETS', 'games']]) {
    test(`${entry}: invalid ${key} fails before startup with a safe error (${value === token ? 'secret' : value})`, async () => {
      await assert.rejects(execFileAsync(process.execPath, [entry], {
        cwd: root, env: environment({ [key]: value }), timeout: 30000,
      }), error => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, new RegExp(key));
        assert.ok(!error.stderr.includes(token));
        assert.ok(!error.stderr.includes(httpToken));
        assert.equal(error.stdout, '');
        return true;
      });
    });
  }
}

test('HTTP rejects an invalid bind value without printing it', async () => {
  await assert.rejects(execFileAsync(process.execPath, ['src/http.js'], {
    cwd: root, env: environment({ MCP_HTTP_HOST: token }), timeout: 30000,
  }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /MCP_HTTP_HOST/);
    assert.ok(!error.stderr.includes(token));
    return true;
  });
});

test('access policy snapshots configuration independently and grants each export separately', () => {
  const env = { MCP_TOOL_PROFILE: 'read-only', MCP_EXPORT_DATASETS: '' };
  const restricted = createAccessPolicy(env);
  env.MCP_TOOL_PROFILE = 'full';
  env.MCP_EXPORT_DATASETS = 'library';
  const full = createAccessPolicy(env);
  assert.equal(restricted.isVisible('create_list'), false);
  assert.equal(restricted.isVisible('export_data'), false);
  assert.equal(full.isVisible('create_list'), true);
  assert.equal(full.isAllowed('export_data', {}), true);
  for (const dataset of datasets) {
    const policy = createAccessPolicy({ MCP_TOOL_PROFILE: 'read-only', MCP_EXPORT_DATASETS: dataset });
    for (const candidate of datasets) assert.equal(policy.isAllowed('export_data', { dataset: candidate }), candidate === dataset);
    assert.equal(policy.isAllowed('export_data', {}), dataset === 'library');
  }
});


test('external search is available in full and read-write profiles only', () => {
  for (const profile of ['full', 'read-write', 'read-only']) {
    const policy = createAccessPolicy({ MCP_TOOL_PROFILE: profile });
    assert.equal(policy.isAllowed('search_library', { id_type: 'tmdb', id: '123', type: 'movie' }), profile !== 'read-only');
    assert.equal(policy.isAllowed('search_library', { query: 'example' }), true);
  }
});
