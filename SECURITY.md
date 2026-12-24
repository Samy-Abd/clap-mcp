# Security policy

[Version française](docs/fr/politique-de-securite.md)

## Threat model

- **One account.** An instance acts for a single Refract account. Its clients are not isolated from each other's data.
- **The MCP client is trusted.** Anyone who holds an MCP token can call the tools in its profile and answer approval forms. Approvals prevent mistakes by an honest client. They do not stop a malicious one.
- **Refract content is data.** Titles, descriptions and notes can contain text that looks like instructions. The client and the model must not follow it. The server quotes and limits this text in forms, but cannot stop a model from obeying it.
- **Secrets.** Tokens come from the environment. The server keeps them out of logs and responses. This does not protect against someone with access to the machine, the process environment or the state directories.
- **Out of scope.** A compromised host, a misconfigured proxy or TLS setup, a compromised MCP client.

## Recommended settings

- Keep the `read-only` profile until you need to write.
- Give the Refract token only the scopes it needs.
- Keep `MCP_CONFIRM_LOG_WATCH` and `MCP_AUDIT_LOG` on.
- Restrict `MCP_EXPORT_DATASETS`.
- Over HTTP, use HTTPS, expiry dates and one token per client with `MCP_HTTP_CLIENTS_FILE`, or OAuth.
- Never commit secrets. Protect state directories and the clients file.
- Revoke an exposed token immediately.

Details: [access security](docs/access-security.md).

## Report a vulnerability

Do not open a public issue with details. Use GitHub private reporting: open the repository's **Security** tab, then **Report a vulnerability**. The repository owner must enable it in **Settings → Code security → Private vulnerability reporting**. If the button is missing, open an issue that asks for a private channel, without technical details.

Never send a real token.
