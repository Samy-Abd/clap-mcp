# Configuration

[English version](../configuration.md)

Toutes les variables se règlent dans l’environnement du processus. Le serveur ne charge pas de fichier `.env`. Une valeur invalide arrête le serveur au démarrage, avec un message sur stderr (voir le [dépannage](depannage.md#pannes-de-démarrage)).

## Configurations types

Remplacez les valeurs en majuscules et les chemins. Le format JSON est celui de la plupart des clients MCP ; vérifiez le fichier attendu par le vôtre. Sous Windows, écrivez les chemins en `C:/...`.

### Stdio en lecture seule

```json
{
  "mcpServers": {
    "clap": {
      "command": "node",
      "args": ["/absolute/path/to/clap-mcp/bin/clap-mcp.js"],
      "env": {
        "REFRACT_TOKEN": "replace-with-your-refract-token",
        "MCP_TOOL_PROFILE": "read-only"
      }
    }
  }
}
```

### Stdio avec écritures

`read-write` masque les outils de suppression. Utilisez `full` pour supprimer ou retirer. `MCP_APPROVAL_STATE_DIR` est facultatif : il garde les approbations en attente après un redémarrage.

```json
{
  "mcpServers": {
    "clap": {
      "command": "node",
      "args": ["/absolute/path/to/clap-mcp/bin/clap-mcp.js"],
      "env": {
        "REFRACT_TOKEN": "replace-with-your-refract-token",
        "MCP_TOOL_PROFILE": "read-write",
        "MCP_APPROVAL_STATE_DIR": "/absolute/path/to/private/approvals"
      }
    }
  }
}
```

### HTTP, un client

Les commandes sont en bash. En PowerShell, écrivez `$env:NOM = "valeur"` au lieu de `export NOM="valeur"`. Remettez la valeur de `MCP_HTTP_TOKEN` à votre client ; il l’envoie dans `Authorization: Bearer`.

```sh
export REFRACT_TOKEN="replace-with-your-refract-token"
export MCP_HTTP_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")"
export MCP_TOOL_PROFILE=read-only
node bin/clap-mcp.js http
```

### HTTP, plusieurs clients

Lancez `token` une fois par client. Copiez chaque `token_sha256` dans le fichier de clients et remettez chaque jeton à son client. Les empreintes de zéros et de uns ci-dessous sont fictives.

```json
{
  "clients": [
    {
      "name": "laptop",
      "token_sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "profile": "read-only"
    },
    {
      "name": "automation",
      "token_sha256": "1111111111111111111111111111111111111111111111111111111111111111",
      "profile": "read-write",
      "export_datasets": ["library", "watchlist"],
      "expires_at": "2027-06-30T23:59:59Z"
    }
  ]
}
```

```sh
node bin/clap-mcp.js token
export REFRACT_TOKEN="replace-with-your-refract-token"
export MCP_HTTP_CLIENTS_FILE="/absolute/path/to/private/clients.json"
node bin/clap-mcp.js http
```

Règles des champs : [fichier de clients](securite-des-acces.md#fichier-de-clients).

## Accès à Refract

Choisissez un seul mode : `REFRACT_TOKEN`, ou les variables `REFRACT_OAUTH_*`. Les deux ensemble arrêtent le serveur. Une valeur vide ou faite d’espaces compte comme absente.

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `REFRACT_TOKEN` | aucun | Clé personnelle ou jeton OAuth Refract, en caractères ASCII visibles seulement. |
| `REFRACT_OAUTH_CLIENT_ID` | aucun | Requis en OAuth. ASCII visible, 8192 caractères au plus. |
| `REFRACT_OAUTH_REFRESH_TOKEN` | aucun | Requis en OAuth. Jeton de rafraîchissement initial, mêmes limites. |
| `REFRACT_OAUTH_CLIENT_SECRET` | aucun | Facultatif, mêmes limites. |
| `REFRACT_OAUTH_STATE_DIR` | aucun | Requis en OAuth. Chemin absolu d’un dossier privé et persistant. |

Détails : [OAuth vers Refract](securite-des-acces.md#oauth-vers-refract).

## Outils

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `MCP_TOOL_PROFILE` | `read-only` | `read-only`, `read-write` ou `full`. Voir les [profils](securite-des-acces.md#profils). |
| `MCP_EXPERIMENTAL_GAMES` | désactivé | Définir à `true` côté serveur pour activer les [consultations expérimentales de jeux](outils/jeux.md) dans tous les profils. |
| `MCP_EXPERIMENTAL_GAME_WRITES` | désactivé | Définir à `true` avec les lectures expérimentales activées. Profil d’écriture et accord explicite requis. |
| `MCP_EXPORT_DATASETS` | jeux de données vidéo avec `full`, aucun sinon | Liste séparée par des virgules : `library`, `watchlist`, `history`, `ratings`, `lists`, `list_items`. Les jeux expérimentaux doivent être autorisés séparément. Vide : export désactivé. |
| `MCP_CONFIRM_LOG_WATCH` | `true` | `true` ou `false`. `false` supprime l’accord de `log_watch` seulement. |
| `MCP_AUDIT_LOG` | `true` | `true` ou `false`. Voir le [journal d’audit](securite-des-acces.md#journal-daudit). |
| `MCP_APPROVAL_STATE_DIR` | aucun (mémoire) | Chemin absolu. Voir [Conservation des approbations](outils/commun.md#conservation-des-approbations). |

## Langue

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `MCP_LANGUAGE` | `en` | `en` ou `fr`. Langue des descriptions d’outils, formulaires, messages et aide en ligne de commande, pour tout le processus et tous ses clients. |

## Limites d’exécution

Valeurs entières de 1 au maximum. Elles valent en stdio et en HTTP. Débit et concurrence sont comptés par processus. Temps, requêtes et octets sont comptés par appel, pages et reprises comprises.

| Variable | Défaut | Maximum | Limite | Code |
| --- | ---: | ---: | --- | --- |
| `MCP_MAX_CALLS_PER_MINUTE` | 300 | 1 000 000 | Appels par minute. | `MCP_RATE_LIMITED` |
| `MCP_MAX_TOOL_CALLS_PER_MINUTE` | 120 | 1 000 000 | Appels par minute à un même outil. | `MCP_RATE_LIMITED` |
| `MCP_MAX_CONCURRENT_CALLS` | 8 | 1024 | Appels simultanés. | `MCP_CONCURRENCY_LIMIT` |
| `MCP_TOOL_TIMEOUT_MS` | 75 000 | 3 600 000 | Durée d’un appel, en millisecondes. | `MCP_TIME_BUDGET_EXCEEDED` |
| `MCP_MAX_UPSTREAM_REQUESTS` | 128 | 100 000 | Requêtes Refract par appel. | `MCP_REQUEST_BUDGET_EXCEEDED` |
| `MCP_MAX_UPSTREAM_BYTES` | 16 777 216 (16 MiB) | 1 073 741 824 | Octets lus depuis Refract par appel. | `MCP_UPSTREAM_BYTES_EXCEEDED` |
| `MCP_MAX_RESPONSE_BYTES` | 4 194 304 (4 MiB) | 1 073 741 824 | Octets d’une réponse Refract. | `MCP_RESPONSE_TOO_LARGE` |
| `MCP_MAX_RESULT_BYTES` | 1 048 576 (1 MiB) | 1 073 741 824 | Octets du résultat MCP sérialisé. | `MCP_RESULT_TOO_LARGE` |
| `MCP_REFRACT_REQUESTS_PER_MINUTE` | 110 | 1 000 000 | Requêtes envoyées à Refract par minute glissante. | `MCP_UPSTREAM_QUOTA` |

Au-delà de `MCP_REFRACT_REQUESTS_PER_MINUTE`, les requêtes attendent leur tour. Si l’attente dépasse le temps restant de l’appel, l’erreur est `MCP_UPSTREAM_QUOTA` avec `retry_after_seconds`. Refract accepte 120 requêtes par minute et par clé. Ce compteur est propre au processus : des instances multiples ou d’autres applications avec la même clé s’additionnent.

Une limite atteinte renvoie une erreur, jamais un résultat partiel.

## HTTP

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `PORT` | `8080` | Entier de 0 à 65535. |
| `MCP_HTTP_HOST` | `127.0.0.1` | Adresse IPv4, IPv6 ou `localhost`. L’image Docker fixe `0.0.0.0`. |
| `MCP_HTTP_TOKEN` | aucun | Jeton Bearer d’au moins 32 caractères (lettres, chiffres, `._~+/-`, `=` en fin), distinct des secrets Refract. |
| `MCP_HTTP_TOKEN_EXPIRES_AT` | jamais | Date RFC 3339 avec secondes et fuseau. Exige `MCP_HTTP_TOKEN`. |
| `MCP_HTTP_CLIENTS_FILE` | aucun | Chemin absolu d’un fichier JSON de clients. |
| `MCP_OAUTH_ISSUER` | aucun | URL `https` de l’émetteur (`http` accepté pour localhost). |
| `MCP_OAUTH_RESOURCE` | aucun | URL publique exacte du point d’entrée, terminée par `/mcp`. |
| `MCP_OAUTH_ALLOWED_SUBJECTS` | aucun | Valeurs `sub` autorisées, séparées par des virgules. |

HTTP exige au moins une méthode : `MCP_HTTP_TOKEN`, `MCP_HTTP_CLIENTS_FILE` ou les trois variables `MCP_OAUTH_*`. Voir [Sécurité des accès](securite-des-acces.md).

## Arrêt

| Variable | Défaut | Valeurs |
| --- | --- | --- |
| `MCP_SHUTDOWN_GRACE_MS` | `8000` | Entier de 0 à 9000. Temps laissé aux appels en cours après `SIGTERM` ou `SIGINT`. |
