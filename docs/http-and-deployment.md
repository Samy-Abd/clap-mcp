# HTTP and deployment

[Version française](fr/http-et-deploiement.md)

The Docker image is built in CI. The Cloudflare deployment has been tried on a real account, with Meta Muse as the client. Running the Docker image, and deploying to Railway or Cloud Run, have not been tried. Tests run the Worker in Cloudflare's local runtime.

## Run locally

```sh
node bin/clap-mcp.js http
```

`npm run start:http` does the same. You need Refract access and a [client authentication method](access-security.md#http-client-access). The endpoint is `http://127.0.0.1:8080/mcp`. For remote access, use HTTPS, terminated by a proxy or by the platform.

## Behavior

- Streamable HTTP without MCP sessions, with `Cache-Control: no-store`.
- `404` for another path, `403` if an `Origin` header is present, `401` without valid authentication.
- At most 256 connections. Headers must arrive within 15 seconds and the request within 30 seconds.
- Actions that need approval require a client that supports MCP `2026-07-28` forms. Without `MCP_APPROVAL_STATE_DIR`, the request and its continuation must reach the same process.

## Health check

`GET` or `HEAD` on `/health`, without authentication, returns `200 {"status":"ok"}`. Another method returns `405`. During shutdown, a request on an already open connection receives `503`. The check says that the process answers. It checks neither Refract nor the token.

## Check with curl

Run these in bash, with `MCP_HTTP_TOKEN` set as for the server. Expected: `200` with `{"status":"ok"}`, then `401`, then `200`. In PowerShell, call `curl.exe`, use `NUL` instead of `/dev/null` and `$env:MCP_HTTP_TOKEN`; put the JSON body in a file and pass `-d "@body.json"`.

```sh
curl -i http://127.0.0.1:8080/health
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:8080/mcp
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/mcp \
  -H "Authorization: Bearer $MCP_HTTP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

The last command only prints the status. An antivirus or proxy that rewrites responses can make curl report an encoding error on `/mcp`; the status is still usable.

## Checklist before going online

- [ ] HTTPS only, terminated by a proxy or the platform.
- [ ] One token per client (`MCP_HTTP_CLIENTS_FILE`) or OAuth, with expiry dates.
- [ ] Smallest [profile and Refract scopes](access-security.md#recommended-scopes-by-profile).
- [ ] `MCP_EXPORT_DATASETS` limited to what you need.
- [ ] Secrets in the platform secret store, never in the repository or the image.
- [ ] A single instance.
- [ ] State directories on a persistent volume if used.
- [ ] `/health` answers `200`, and `/mcp` without a token answers `401`.
- [ ] Audit log enabled and collected; rate protection on the proxy.

## Shutdown

On `SIGTERM` or `SIGINT`, the server refuses new calls, waits for running calls during `MCP_SHUTDOWN_GRACE_MS` (8000 ms by default, 9000 at most), then closes. A second signal exits at once. With OAuth to Refract, shutdown also waits for a token renewal in progress, even beyond this delay (30 s at most for the request). If the platform kills the process first, you may need to authorize the application again. A write cut by shutdown may have been applied: check in Refract.

## Docker

The image is not published anywhere. Build it from the cloned repository:

```sh
docker build -t clap-mcp .
```

Run examples: [docker-run.sh](../examples/docker-run.sh).

- The image runs `node src/http.js` with `MCP_HTTP_HOST=0.0.0.0`, as user `node`.
- It contains `src/` and the production dependencies, not `bin/`. Generate client tokens from the repository.
- For stdio: `docker run -i ... clap-mcp node src/index.js`, with `--no-healthcheck`.
- The image `HEALTHCHECK` queries `/health` on the port set by `PORT`, 8080 by default.
- `MCP_APPROVAL_STATE_DIR` and `REFRACT_OAUTH_STATE_DIR` need a volume that the `node` user can write to. With OAuth, the state directory must be `0700`: use a subdirectory that the server creates itself.
- Mount the directory that holds the clients file, not the file alone, so that a replacement is visible.

## Railway

1. Create a service from the repository. Railway uses the `Dockerfile`, which provides the start command. [Railway start commands](https://docs.railway.com/builds/build-and-start-commands)
2. In **Variables**, add and seal `REFRACT_TOKEN` and `MCP_HTTP_TOKEN`. Set `MCP_TOOL_PROFILE` if you want to write. The server uses the injected `PORT`. [Railway variables](https://docs.railway.com/variables) · [Railway port](https://docs.railway.com/networking/troubleshooting/application-failed-to-respond)
3. In the service settings, set `/health` as the health check path. [Railway health checks](https://docs.railway.com/deployments/healthchecks)
4. Select **Generate Domain** in **Settings → Networking → Public Networking**, then use `https://<railway-domain>/mcp`. [Railway domain](https://docs.railway.com/networking/domains/working-with-domains)

Keep a single instance. For persistent state, add a volume and check that the `node` user can write to it.

## Google Cloud Run

[![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/Samy-Abd/clap-mcp.git)

The button needs a public repository. It reads `app.json`, asks for `REFRACT_TOKEN`, generates `MCP_HTTP_TOKEN` and deploys at most one instance, with public access protected by that token. Read the generated value in the variables of the service. Both tokens are stored there as plain variables: anyone who can view the service can read them. To keep them in Secret Manager, use the steps below. [Cloud Run button](https://github.com/GoogleCloudPlatform/cloud-run-button)

Create two secrets in Secret Manager and give the service account the `roles/secretmanager.secretAccessor` role on each. [Cloud Run secrets](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

From the repository root, adapt the region, names and versions:

```sh
gcloud run deploy clap-mcp --source . --region europe-west1 \
  --max-instances 1 \
  --update-secrets "REFRACT_TOKEN=refract-token:1,MCP_HTTP_TOKEN=mcp-http-token:1" \
  --startup-probe httpGet.path=/health,httpGet.port=8080 \
  --liveness-probe httpGet.path=/health,httpGet.port=8080
```

`--source .` builds with the `Dockerfile`. [`gcloud run deploy` reference](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy) · [Cloud Run health checks](https://docs.cloud.google.com/run/docs/configuring/healthchecks) · [Runtime contract](https://docs.cloud.google.com/run/docs/container-contract)

**Why `--max-instances 1`.** Pending approvals, the Refract quota, call limits and write retries live in the memory of each process. With several instances, a confirmation can reach another instance and fail, and the combined quota can exceed the Refract limit.

**No durable storage.** An instance can be stopped at any time. Pending approvals are then lost: run the call again. Do not use OAuth to Refract without a durable volume: the renewed token would be lost and you would have to authorize again. Network storage for the state directories has not been verified.

**Expiration.** An approval expires after ten minutes. `MCP_HTTP_TOKEN_EXPIRES_AT` can limit the life of the client token: plan its replacement before that date.

Add `/mcp` to the displayed HTTPS URL. If the service keeps IAM control, the client sends the Google identity token in `X-Serverless-Authorization: Bearer <ID_TOKEN>` and the MCP token in `Authorization`. [Cloud Run authentication](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)

`--no-invoker-iam-check` disables IAM control: every request then reaches the server, protected only by its own authentication on `/mcp`. [Cloud Run access control](https://docs.cloud.google.com/run/docs/authenticating/public)

## Cloudflare Workers

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Samy-Abd/clap-mcp)

The button needs a public repository. Cloudflare copies it to your GitHub or GitLab account, asks for `REFRACT_TOKEN` and `MCP_HTTP_TOKEN`, creates the Durable Object and deploys. [Deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

Without the button, use Node.js 22.19 or later:

```sh
npm ci
npx wrangler login
npx wrangler secret put REFRACT_TOKEN
npx wrangler secret put MCP_HTTP_TOKEN
npm run deploy
```

Add `/mcp` to the displayed URL. A refused configuration answers `503` on every route, `/health` included, and the reason is in the Worker logs.

### From your own repository

1. Connect the GitHub repository to the Worker. Leave the build command empty and keep `npx wrangler deploy`. Turn off preview builds and Cloudflare Access.
2. Generate `MCP_HTTP_TOKEN` and keep it in a password manager. Your MCP client needs the same value.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

3. After the deployment, add `REFRACT_TOKEN` and `MCP_HTTP_TOKEN` under **Settings → Variables and Secrets**, with the **Secret** type. Variables from the build form are not passed to the server.
4. Under **Domains**, enable `workers.dev` if it is disabled.
5. Open `/health`, which should answer `{"status":"ok"}`. On a new address, HTTPS can fail for a few minutes.

### Changing the Refract account

Replace `REFRACT_TOKEN` with a key from the other account, then deploy. The URL and `MCP_HTTP_TOKEN` stay the same. A server uses one Refract account at a time.

### Behavior and limits

**State.** One Durable Object handles every call. Its storage keeps pending approvals and the conflict guards of `reorder_list`, so they survive restarts. Rate windows, the Refract quota and the recovery of uncertain writes stay in memory and start again when the object restarts.

**Client access.** `MCP_HTTP_TOKEN` and OAuth with `MCP_OAUTH_*` work. `MCP_HTTP_CLIENTS_FILE` and OAuth to Refract (`REFRACT_OAUTH_*`) need a durable disk and are refused. `MCP_APPROVAL_STATE_DIR`, `PORT`, `MCP_HTTP_HOST` and `MCP_SHUTDOWN_GRACE_MS` have no effect.

**Variables.** Edit `vars` in `wrangler.jsonc`: a deployment replaces values set in the dashboard. The profile is `read-only`.

**Free plan.** `MCP_MAX_UPSTREAM_REQUESTS` is set to `50`, the limit of outgoing requests per call. A large export or analysis can return `MCP_REQUEST_BUDGET_EXCEEDED`; raise the value on a paid plan. The free plan also limits CPU time, which has not been measured with a real account. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

**Local trial.** Copy `.dev.vars.example` to `.dev.vars`, which Git ignores, fill in both tokens and run `npm run dev:worker`.

## Connect Meta Muse

The server must be reachable over public HTTPS. Start with the `read-only` profile.

1. In a new Muse conversation, send this message with your own URL:

```text
Create a custom connector named Clap. It's a remote MCP server: transport Streamable HTTP, URL https://<your-worker-url>/mcp. It authenticates with a bearer token sent as "Authorization: Bearer <token>". Ask me for the token through your secure prompt. Once connected, list the available tools and don't take any action yet.
```

2. Enter `MCP_HTTP_TOKEN` only in Muse's secure prompt, without the word `Bearer`. Never paste it into the conversation.
3. Check a read: "Use the Clap connector to show 5 titles from my library. Read only, don't change anything."

With `read-write` or `full`, the server does not ask for approval for some writes, such as a private rating or an addition to the watchlist. See [approvals](tools/common.md#approvals) and [profiles](access-security.md#profiles).
