import assert from 'node:assert/strict';

export const statusApprovalOptions = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
  capabilities: { elicitation: { form: {} } },
  inputRequired: { autoFulfill: false },
};

export async function exerciseStatusApproval(client, token) {
  const key = 'confirm_status_completion';
  const acceptance = { action: 'accept', content: { confirm: true } };
  const complete = { id: 'm_a', status: 'completed' };
  const call = (args, retry, options) => client.callTool({ name: 'set_status', arguments: args, ...retry }, options);
  function read(result, code) {
    assert.equal(Boolean(result.isError), code !== undefined, result.content[0]?.text);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.ok(!JSON.stringify(result).includes(token));
    if (code) assert.equal(result.structuredContent.code, code);
    return result.structuredContent;
  }
  let message;
  async function preview(args = complete) {
    const result = await call(args, undefined, { allowInputRequired: true });
    assert.equal(result.resultType, 'input_required');
    assert.match(result.requestState, /^[a-f0-9-]{36}$/);
    assert.deepEqual(Object.keys(result.inputRequests), [key]);
    const { method, params } = result.inputRequests[key];
    assert.equal(method, 'elicitation/create');
    assert.equal(params.mode, 'form');
    assert.ok(params.message.includes(`ID ${args.id}`));
    message = params.message;
    assert.match(params.message, /statut completed.*premier visionnage.*Confirmez-vous/);
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    assert.equal(params.requestedSchema.properties.confirm.type, 'boolean');
    assert.equal(params.requestedSchema.properties.confirm.default, undefined);
    assert.ok(!JSON.stringify(result).includes(token));
    return result.requestState;
  }
  const resume = (state, response = acceptance, args = complete) => call(args, {
    requestState: state, inputResponses: { [key]: response },
  });
  const invalid = async result => read(await result, 'INVALID_CONFIRMATION');
  await invalid(resume(undefined));
  await invalid(resume('00000000-0000-4000-8000-000000000000'));
  for (const response of [
    { action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: {} },
    { action: 'accept', content: { confirm: false } }, { action: 'accept', content: { confirm: 'true' } },
    { action: 'accept', content: { confirm: true, extra: true } },
  ]) {
    const state = await preview();
    await invalid(resume(state, response));
    await invalid(resume(state));
  }
  const state = await preview();
  await invalid(resume(state, acceptance, { ...complete, id: 's_a' }));
  for (const status of ['planned', 'in_progress', 'on_hold', 'dropped', 'up_to_date']) {
    await invalid(resume(state, acceptance, { ...complete, status }));
  }
  const results = await Promise.all([resume(state), resume(state)]);
  assert.equal(results.filter(result => !result.isError).length, 1);
  for (const result of results) read(result, result.isError ? 'INVALID_CONFIRMATION' : undefined);
  await invalid(resume(state));
  const unknown = { ...complete, id: 'unknown' };
  read(await resume(await preview(unknown), acceptance, unknown));
  read(await call({ ...complete, id: 's_a' })); // A verified show needs no approval.
  for (const status of ['planned', 'in_progress', 'on_hold', 'dropped', 'up_to_date']) {
    assert.equal(read(await call({ id: 's_a', status })).data.status, status);
  }
  // Sans library:read, le formulaire reste proposé et signale le titre non vérifié.
  await preview({ ...complete, id: 'denied' });
  assert.match(message, /Titre non vérifié \(le jeton n’a pas le scope library:read\)/);
  for (const [id, code] of [
    ['invalid_token', 'INVALID_TOKEN'],
    ['server', 'SERVER_ERROR'], ['other404', 'OTHER_NOT_FOUND'],
    ['invalid', 'INVALID_RESPONSE'], ['wrong_id', 'INVALID_RESPONSE'], ['secret_response', 'INVALID_RESPONSE'],
    // Last: its Retry-After pauses every later request of the process.
    ['rate', 'RATE_LIMITED'],
  ]) {
    const result = read(await call({ ...complete, id }), code);
    if (id === 'rate') assert.equal(result.retry_after_seconds, 120);
    if (['invalid_token', 'server', 'other404'].includes(id)) assert.equal(result.request_id, `status/${id}`);
  }
  read(await call({ ...complete, id: token }), 'INVALID_REQUEST');
}
