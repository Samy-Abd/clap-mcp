# Changements

[English version](../../CHANGELOG.md)

## Non publié

### Ruptures

- Le profil par défaut passe de `full` à `read-only`. Pour écrire, réglez `MCP_TOOL_PROFILE=read-write` ou `full`. `export_data` est masqué par défaut.
- `log_watch` demande une confirmation par formulaire. Un client HTTP 2025 sans état reçoit `CONFIRMATION_UNAVAILABLE`. `MCP_CONFIRM_LOG_WATCH=false` rétablit l’écriture directe.
- `export_data` est paginé : `limit` (500 par défaut), `cursor`, `has_more`, `next_cursor`. Un client doit assembler les pages.
- `MCP_MAX_RESULT_BYTES` passe de 4 Mio à 1 Mio.
- Les requêtes vers Refract sont limitées à 110 par minute (`MCP_REFRACT_REQUESTS_PER_MINUTE`).
- Le serveur répond en anglais par défaut. `MCP_LANGUAGE=fr` rétablit le français.

### Ajouts

- Cloudflare Workers : `src/worker.js`, `wrangler.jsonc` et approbations conservées dans un Durable Object.
- Boutons de déploiement pour Cloudflare et Google Cloud Run.
- Commande `clap-mcp` : stdio, `http`, `token`, `--help`, `--version`.
- `export_data` : bornes `from` et `to` pour l’historique.
- OAuth vers Refract avec jeton renouvelé et état chiffré.
- Accès HTTP : expiration de `MCP_HTTP_TOKEN`, fichier de clients avec révocation à chaud, OAuth entrant, profil et audit par client.
- `/health` sans authentification, arrêt propre (`MCP_SHUTDOWN_GRACE_MS`).
- Titres et noms de listes dans les formulaires de confirmation.
- Messages d’erreur selon le code.
- `Dockerfile`, ESLint, couverture de tests, audit des dépendances et construction de l’image en CI, Dependabot.
- `npm run check:live` : essai en lecture seule sur un vrai compte, sans afficher de données personnelles.
- Messages clairs pour un port occupé, un `REFRACT_TOKEN` mal copié et un stockage d’approbations inutilisable (`APPROVAL_STORAGE_UNAVAILABLE`).
- Documentation en anglais, avec une version française dans `docs/fr/`. Nouveaux guides : démarrage, architecture et contribution.
