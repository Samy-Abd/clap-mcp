# Architecture

[Version française](fr/architecture.md)

Clap is a thin adapter between MCP and the Refract API. It has no database. It keeps a few things in memory (rate windows, pending approvals, recent uncertain writes) and can store approvals and OAuth state on disk.

## Path of a call

```text
MCP client
  → src/index.js (stdio)  or  src/http.js → http-server.js → http-auth.js
                          or  src/worker.js → http-auth.js (Cloudflare)
  → src/server.js         one MCP server per connection or HTTP request
  → access-policy.js      profile check, audit
  → request-budgets.js    rate, concurrency, time and size limits
  → <tool>.js             validation, approval, logic
  → refract-client.js     refract-quota.js, refract-credentials.js
  → Refract API
  ← output-policy.js      keeps documented fields, removes secrets
```

1. The SDK validates arguments against the tool's strict schema before the handler runs.
2. `createPolicyRegistrar` wraps every handler. It applies the profile, the budgets, the output policy and the audit log. A tool cannot be registered without an access category.
3. The handler asks for approval when needed, then calls the Refract client.
4. The client applies the outgoing quota, retries and token renewal, and turns failures into `RefractError`.
5. The output policy projects the result onto the output schema.

`createServerFactory` creates the shared parts once per process: the Refract client, budgets and approval stores. Over HTTP, each request gets its own MCP server with the profile of the authenticated client.

## Modules

| Module | Role |
| --- | --- |
| `bin/clap-mcp.js` | Command line: stdio, `http`, `token`, `--help`, `--version`. |
| `src/server.js` | Builds the server and registers the MCP tools. |
| `src/get-profile.js` | Reads the signed-in member via `refract-client.js` and projects profile fields and scope names. |
| `src/access-policy.js` | Categories, titles, profiles and export permissions. |
| `src/refract-client.js` | Refract routes, pagination, retries, idempotent writes. |
| `src/refract-quota.js` | Sliding window for outgoing requests. |
| `src/refract-credentials.js` | Static token or OAuth renewal with encrypted state. |
| `src/request-budgets.js` | Limits per call and per process. |
| `src/tool-approval.js`, `src/pending-confirmations.js` | Approval forms, single use, optional storage. |
| `src/approval-preview.js` | Titles and list names shown in forms, cleaned and bounded. |
| `src/output-schemas.js`, `src/output-policy.js` | Published output schemas and projection. |
| `src/tool-response.js` | Error messages by code. |
| `src/language.js` | Language chosen with `MCP_LANGUAGE`; `t(english, french)` for every text shown to people. |
| `src/http-server.js`, `src/http-auth.js` | HTTP routes, client tokens, clients file, OAuth. |
| `src/worker.js` | Cloudflare Worker and its Durable Object: same routes, approvals kept in the object's storage. |
| `src/auth-failures.js` | Limit on refused authentications, shared by Node and the Worker. |
| `src/audit-log.js`, `src/shutdown.js` | JSON audit lines, graceful shutdown. |

Each tool has its own file, named after it: `get_library` lives in `src/get-library.js`.

## Rules that must hold

- **Writes are never repeated blindly.** After a failure with an unknown outcome, the result carries `uncertain: true`.
- **An approval covers one exact action.** It is tied to the tool, transport, client and arguments. It is used before the write and only once.
- **Text from Refract is data.** Forms quote it, strip control characters and limit its length.
- **No silent partial results.** Reaching a limit returns an error. `search_library` stops at 200 matches and says so with `truncated: true`.
- **stdout belongs to the MCP protocol** in stdio mode. Logs go to stderr and never contain tokens, arguments or results.

## Add a tool

1. Check that the route is published in the [Refract API](https://getrefract.app/v1/openapi.json) and note its scopes and limits.
2. Add the request to `src/refract-client.js`, reusing its pagination and retry helpers.
3. Create `src/<tool>.js` with a strict input schema and a description that states the effect and the scope.
4. Declare its category and title in `src/access-policy.js`, and its result in `src/output-schemas.js`.
5. For a sensitive action, use `createToolApproval` and `src/approval-preview.js`.
6. Register it in `src/server.js`.
7. Add tests with simulated responses: validation, pagination, errors, approvals.
8. Document it in both languages and add it to both README tables. `test/docs.test.js` checks this.

## Limits of the design

Quota, budgets, pending approvals and write recovery are per process. Run a single instance. See [HTTP and deployment](http-and-deployment.md).
