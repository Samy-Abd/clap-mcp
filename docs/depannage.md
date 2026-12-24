# Dépannage

Chaque erreur d’outil donne `code` et `message`. Gardez le `request_id` quand il est présent. Si `uncertain` vaut `true`, **vérifiez l’état dans Refract avant de relancer une écriture**.

## Refract

| Code | Que faire |
| --- | --- |
| `INVALID_TOKEN` | Vérifiez le jeton ou reconnectez le compte. |
| `INSUFFICIENT_SCOPE` | Ajoutez le scope requis, voir [les scopes](./securite-des-acces.md#scopes-refract). |
| `NOT_FOUND` | Vérifiez l’identifiant avec un outil de consultation. |
| `CONFLICT` | Consultez la ressource. Voir les détails ci-dessous. |
| `INVALID_CURSOR` | Reprenez les mêmes arguments, ou recommencez sans curseur. |
| `INVALID_REQUEST` | Vérifiez les paramètres. |
| `WRITE_REFUSED` | L’état actuel interdit la modification. |
| `FAVORITES_CAP` | Retirez un favori avant d’en ajouter. |
| `SMART_LIST_UNSUPPORTED` | Choisissez une liste ordinaire. |
| `IN_LIBRARY` | L’œuvre a un autre statut ou un historique. Utilisez `set_status` si c’est voulu. |
| `IDEMPOTENCY_KEY_IN_USE` | La demande est encore en cours. Vérifiez l’état avant de recommencer. |
| `IDEMPOTENCY_KEY_MISMATCH` | Utilisez une nouvelle clé pour une nouvelle demande. |
| `IDEMPOTENCY_KEY_MISSING` | Fournissez une clé. |
| `SYNC_RESET_REQUIRED` | Refaites une synchronisation complète avec un nouveau curseur. |
| `RATE_LIMITED` | Attendez au moins `retry_after_seconds`. |
| `UNAVAILABLE`, `SERVER_ERROR`, `HTTP_ERROR` | Réessayez plus tard. |

Détails (`detail`) de `CONFLICT` : `duplicate_list_name` (nom déjà pris), `ITEM_ALREADY_IN_LIST`, `stale_item_set` (relisez la liste), `remove_rewatches_first` (supprimez d’abord les revisionnages), `unlisted_rewatches` (revisionnages importés sans date, à gérer dans Refract).

## Connexion et réponses

| Code | Que faire |
| --- | --- |
| `NETWORK_ERROR` | Vérifiez la connexion. Aucune reprise automatique. |
| `REQUEST_CANCELLED` | Relancez si nécessaire. |
| `INVALID_RESPONSE` | Réponse inexploitable. Après une écriture, vérifiez l’état. |
| `REFRACT_ERROR` | Erreur non classée. Réessayez, puis transmettez le code à l’administrateur. |

## Écritures et approbations

| Code | Que faire |
| --- | --- |
| `CONFIRMATION_UNAVAILABLE` | Le client ne peut pas confirmer. Utilisez MCP `2026-07-28`, ou un client compatible en stdio. Pour `log_watch` seulement : `MCP_CONFIRM_LOG_WATCH=false`. |
| `INVALID_CONFIRMATION` | Accord refusé, expiré, déjà utilisé ou différent. Relancez l’appel. |
| `STALE_ITEM_SET` | La liste a changé. Relisez-la avec `get_list_items`. |
| `STALE_LIBRARY_ENTRY` | L’œuvre a changé depuis l’aperçu. Relancez. |
| `LIST_PAGE_LIMIT` | Liste trop grande pour la vérification. Modifiez-la dans Refract. |
| `INVALID_LIST_METADATA` | Le nom ou la description contient une valeur sensible. |
| `MCP_PRECONDITION_CHANGED` | L’état a changé pendant l’attente. Consultez puis recommencez. |
| `WRITE_OUTCOME_UNCERTAIN` | Vérifiez l’état avant toute reprise. |
| `OPERATION_IN_PROGRESS` | Attendez la fin de l’opération identique, puis vérifiez. |
| `IDEMPOTENCY_WINDOW_EXPIRED` | Plus de reprise automatique. Vérifiez l’état. |
| `IDEMPOTENCY_CAPACITY_REACHED` | Trop d’écritures incertaines. Vérifiez-les ou redémarrez le serveur. |

## Limites et accès

Les variables sont décrites dans la [configuration](./configuration.md#limites-dexécution).

| Code | Que faire |
| --- | --- |
| `MCP_ACCESS_DENIED` | Action interdite par le [profil](./securite-des-acces.md#profils). |
| `MCP_RATE_LIMITED` | Attendez avant de rappeler. |
| `MCP_CONCURRENCY_LIMIT` | Attendez la fin des appels en cours. |
| `MCP_UPSTREAM_QUOTA` | Attendez `retry_after_seconds`. |
| `MCP_TIME_BUDGET_EXCEEDED`, `MCP_REQUEST_BUDGET_EXCEEDED`, `MCP_UPSTREAM_BYTES_EXCEEDED` | Utilisez `limit` et `cursor`, des filtres ou une période plus courte. |
| `MCP_RESPONSE_TOO_LARGE` | Demandez des pages plus petites. |
| `MCP_RESULT_TOO_LARGE` | Paginez. Pour `get_library`, retirez `sort_by`. |
| `MCP_SHUTTING_DOWN` | Le serveur s’arrête. Reconnectez-vous après le redémarrage. |

## Authentification Refract en OAuth

| Code | Que faire |
| --- | --- |
| `REFRACT_REAUTH_REQUIRED` | Suivez la [réautorisation](./securite-des-acces.md#réautorisation). |
| `REFRACT_TOKEN_UNAVAILABLE` | Le renouvellement a échoué. Réessayez plus tard. |
| `REFRACT_CREDENTIALS_STATE` | Vérifiez le dossier d’état : droits, verrou abandonné, jeton initial modifié. |

## Problèmes courants

- **Un outil n’apparaît pas.** Le profil par défaut est `read-only`. Réglez `MCP_TOOL_PROFILE` (et `MCP_EXPORT_DATASETS` pour l’export), puis redémarrez.
- **Le serveur ne démarre pas.** Le message sur stderr nomme la variable en cause.
- **HTTP `401`, `403`, `429`, `503`.** Voir [l’accès des clients](./securite-des-acces.md#accès-des-clients-http). `403` vient aussi d’un en-tête `Origin`.
- **La confirmation échoue en hébergement.** Gardez une seule instance.
