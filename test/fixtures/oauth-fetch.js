// Simulated token endpoint and Refract API for the OAuth mode.
const scenario = process.env.OAUTH_TEST_SCENARIO;
let issued = 0;

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.pathname === '/api/auth/oauth2/token') {
    issued++;
    return Response.json({ access_token: `oauth-access-${issued}-synthetic`, refresh_token: `oauth-refresh-${issued}-synthetic`, expires_in: 3600 });
  }
  const bearer = new Headers(options.headers).get('authorization').slice('Bearer '.length);
  if (scenario === 'expired-once' && bearer === 'oauth-access-1-synthetic') {
    return Response.json({ code: 'INVALID_TOKEN' }, { status: 401 });
  }
  // Reflect every secret the server holds: none may reach the client or the log.
  const secrets = [bearer, `oauth-refresh-${issued}-synthetic`, process.env.REFRACT_OAUTH_REFRESH_TOKEN, process.env.REFRACT_OAUTH_CLIENT_SECRET];
  if (scenario === 'reflect') {
    return Response.json({ code: 'SERVER_ERROR', request_id: secrets[Number(url.searchParams.get('days'))] }, { status: 500 });
  }
  // Lists reflect the secret selected by `limit`; limit 5 is the control.
  const limit = Number(url.searchParams.get('limit'));
  const timestamp = '2026-10-27T20:41:55Z';
  return Response.json({ data: [{
    id: 'list_a', name: secrets[limit - 1] ?? 'Liste', description: null, visibility: 'private',
    is_smart: false, item_count: 0, url: null, created_at: timestamp, updated_at: timestamp,
  }], next_cursor: null, has_more: false });
};
