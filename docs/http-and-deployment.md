# HTTP and deployment

[Version française](fr/http-et-deploiement.md)

The Docker image is built in CI. Running it, and deploying to Railway or Cloud Run, have not been tried.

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
