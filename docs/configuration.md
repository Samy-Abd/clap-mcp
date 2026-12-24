# Configuration

Toutes les variables se règlent dans l’environnement du processus. Le serveur ne charge pas de fichier `.env`. Une valeur invalide empêche le démarrage.

## Accès à Refract

Choisissez un seul mode : `REFRACT_TOKEN`, ou les variables `REFRACT_OAUTH_*`. Les deux ensemble empêchent le démarrage.

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `REFRACT_TOKEN` | aucun | Clé personnelle ou jeton OAuth Refract, en caractères ASCII visibles. |
| `REFRACT_OAUTH_CLIENT_ID` | aucun | Requis en OAuth. ASCII visible, 8192 caractères au plus. |
| `REFRACT_OAUTH_REFRESH_TOKEN` | aucun | Requis en OAuth. Jeton de rafraîchissement initial, mêmes limites. |
| `REFRACT_OAUTH_CLIENT_SECRET` | aucun | Facultatif, mêmes limites. |
| `REFRACT_OAUTH_STATE_DIR` | aucun | Requis en OAuth. Chemin absolu d’un dossier privé et persistant. |

Détails : [OAuth vers Refract](./securite-des-acces.md#oauth-vers-refract).

## Outils

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `MCP_TOOL_PROFILE` | `read-only` | `read-only`, `read-write` ou `full`. |
| `MCP_EXPORT_DATASETS` | tous avec `full`, aucun sinon | Liste séparée par des virgules : `library`, `watchlist`, `history`, `ratings`, `lists`, `list_items`. Vide : export désactivé. |
| `MCP_CONFIRM_LOG_WATCH` | `true` | `true` ou `false`. |
| `MCP_AUDIT_LOG` | `true` | `true` ou `false`. |
| `MCP_APPROVAL_STATE_DIR` | aucun (mémoire) | Chemin absolu. Voir [Conservation des approbations](./outils/commun.md#conservation-des-approbations). |

## Limites d’exécution

Valeurs entières à partir de 1. Elles valent en stdio et en HTTP. Débit et concurrence sont comptés par processus. Temps, requêtes et octets sont comptés par appel, pages et reprises comprises.

| Variable | Défaut | Maximum | Limite | Code |
| --- | ---: | ---: | --- | --- |
| `MCP_MAX_CALLS_PER_MINUTE` | 300 | 1 000 000 | Appels par minute. | `MCP_RATE_LIMITED` |
| `MCP_MAX_TOOL_CALLS_PER_MINUTE` | 120 | 1 000 000 | Appels par minute à un même outil. | `MCP_RATE_LIMITED` |
| `MCP_MAX_CONCURRENT_CALLS` | 8 | 1024 | Appels simultanés. | `MCP_CONCURRENCY_LIMIT` |
| `MCP_TOOL_TIMEOUT_MS` | 75 000 | 3 600 000 | Durée d’un appel, en millisecondes. | `MCP_TIME_BUDGET_EXCEEDED` |
| `MCP_MAX_UPSTREAM_REQUESTS` | 128 | 100 000 | Requêtes Refract par appel. | `MCP_REQUEST_BUDGET_EXCEEDED` |
| `MCP_MAX_UPSTREAM_BYTES` | 16 777 216 (16 Mio) | 1 073 741 824 | Octets lus depuis Refract par appel. | `MCP_UPSTREAM_BYTES_EXCEEDED` |
| `MCP_MAX_RESPONSE_BYTES` | 4 194 304 (4 Mio) | 1 073 741 824 | Octets d’une réponse Refract. | `MCP_RESPONSE_TOO_LARGE` |
| `MCP_MAX_RESULT_BYTES` | 1 048 576 (1 Mio) | 1 073 741 824 | Octets du résultat MCP sérialisé. | `MCP_RESULT_TOO_LARGE` |
| `MCP_REFRACT_REQUESTS_PER_MINUTE` | 110 | 1 000 000 | Requêtes envoyées à Refract par minute glissante. | `MCP_UPSTREAM_QUOTA` |

Au-delà de `MCP_REFRACT_REQUESTS_PER_MINUTE`, les requêtes attendent leur tour. Si l’attente dépasse le temps restant de l’appel, l’erreur est `MCP_UPSTREAM_QUOTA` avec `retry_after_seconds`. Refract accepte 120 requêtes par minute et par clé. Ce compteur est propre au processus : des instances multiples ou d’autres applications avec la même clé s’additionnent.

Une limite atteinte renvoie une erreur, jamais un résultat partiel.

## HTTP

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `PORT` | `8080` | Entier de 0 à 65535. |
| `MCP_HTTP_HOST` | `127.0.0.1` | Adresse IPv4, IPv6 ou `localhost`. L’image Docker fixe `0.0.0.0`. |
| `MCP_HTTP_TOKEN` | aucun | Jeton Bearer d’au moins 32 caractères, distinct des secrets Refract. |
| `MCP_HTTP_TOKEN_EXPIRES_AT` | jamais | Date RFC 3339 avec secondes et fuseau. Exige `MCP_HTTP_TOKEN`. |
| `MCP_HTTP_CLIENTS_FILE` | aucun | Chemin absolu d’un fichier JSON de clients. |
| `MCP_OAUTH_ISSUER` | aucun | URL `https` de l’émetteur (`http` accepté pour localhost). |
| `MCP_OAUTH_RESOURCE` | aucun | URL publique exacte du point d’entrée, terminée par `/mcp`. |
| `MCP_OAUTH_ALLOWED_SUBJECTS` | aucun | Valeurs `sub` autorisées, séparées par des virgules. |

HTTP exige au moins une méthode : `MCP_HTTP_TOKEN`, `MCP_HTTP_CLIENTS_FILE` ou les trois variables `MCP_OAUTH_*`. Voir [Sécurité des accès](./securite-des-acces.md).

## Arrêt

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `MCP_SHUTDOWN_GRACE_MS` | `8000` | Entier de 0 à 9000. Temps laissé aux appels en cours après `SIGTERM` ou `SIGINT`. |
