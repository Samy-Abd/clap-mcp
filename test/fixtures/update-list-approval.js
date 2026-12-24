import assert from 'node:assert/strict';

export const modernApprovalOptions = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
  capabilities: { elicitation: { form: {} } }, inputRequired: { autoFulfill: false },
};

export async function exerciseUpdateListApproval(client, token) {
  const key = 'confirm_list_update';
  const args = { id: 'list_weekend', name: 'Partagée', description: '', visibility: 'public' };
  const acceptance = { action: 'accept', content: { confirm: true } };
  const preview = async (arguments_ = args) => {
    const response = await client.callTool({ name: 'update_list', arguments: arguments_ }, { allowInputRequired: true });
    assert.equal(response.resultType, 'input_required');
    const { method, params } = response.inputRequests[key];
    assert.equal(method, 'elicitation/create');
    assert.equal(params.mode, 'form');
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    assert.equal(params.requestedSchema.properties.confirm.default, undefined);
    assert.ok(!JSON.stringify(response).includes(token));
    return { state: response.requestState, message: params.message };
  };
  const resume = (state, arguments_ = args, response = acceptance) => client.callTool({
    name: 'update_list', arguments: arguments_, requestState: state, inputResponses: { [key]: response },
  });
  const invalid = async promise => {
    const result = await promise;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, 'INVALID_CONFIRMATION');
  };
  await invalid(resume(undefined));
  for (const response of [{ action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { confirm: false } }, { action: 'accept', content: {} }]) {
    const { state } = await preview();
    await invalid(resume(state, args, response));
    await invalid(resume(state));
  }
  const { state, message } = await preview();
  assert.ok(message.startsWith('Liste : "Week-end" (2 entrée(s)), ID list_weekend.'), message);
  assert.match(message, /Partagée/);
  assert.match(message, /Nouvelle description `""`/);
  assert.match(message, /visible par tous/);
  assert.match(message, /contenu existant/);
  for (const changed of [
    { ...args, id: 'list_other' }, { ...args, name: 'Autre' },
    { id: args.id, description: '', visibility: 'public' },
    { ...args, description: null }, { id: args.id, name: args.name, visibility: 'public' },
    { ...args, visibility: 'followers' }, { ...args, visibility: 'private' }, { id: args.id },
  ]) await invalid(resume(state, changed));
  for (const field of ['id', 'name', 'description']) {
    const result = await client.callTool({ name: 'update_list', arguments: { ...args, [field]: token } });
    assert.equal(result.structuredContent.code, 'INVALID_LIST_METADATA');
    assert.ok(!JSON.stringify(result).includes(token));
  }
  const longName = '`<>&\u202e' + 'x'.repeat(195);
  const longDescription = '`<>&\u2028\u2066\n' + 'z'.repeat(1993);
  const escaped = await preview({ ...args, name: longName, description: longDescription });
  const quoted = [...escaped.message.matchAll(/`([^`]*)`/g)].map(match => JSON.parse(match[1]));
  assert.deepEqual(quoted, [longName, longDescription]);
  assert.ok(!/[<>&\p{Cf}\p{Zl}\p{Zp}]/u.test(escaped.message));
  assert.ok(!(await client.callTool({ name: 'get_stats', arguments: {} })).isError);
  const responses = await Promise.all([resume(state), resume(state)]);
  const success = responses.find(response => !response.isError);
  assert.ok(success);
  assert.equal(success.structuredContent.data.description, '');
  assert.equal(success.structuredContent.data.visibility, 'public');
  await invalid(Promise.resolve(responses.find(response => response.isError)));
  await invalid(resume(state));
  for (const [arguments_, pattern] of [
    [{ id: args.id, description: null }, /Description effacée \(null\).*Visibilité inchangée/s],
    [{ id: args.id, visibility: 'followers' }, /Nom inchangé.*Description inchangée.*visible par vos abonnés/s],
  ]) {
    const approved = await preview(arguments_);
    assert.match(approved.message, pattern);
    const result = await resume(approved.state, arguments_);
    assert.ok(!result.isError, result.content[0]?.text);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    await invalid(resume(approved.state, arguments_));
  }
  const direct = await client.callTool({ name: 'update_list', arguments: { id: args.id, visibility: 'private' } });
  assert.equal(direct.structuredContent.data.visibility, 'private');
  assert.ok(!(await client.callTool({ name: 'get_stats', arguments: {} })).isError);
}
