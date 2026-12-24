# Synchronisation et export

Comportements communs (approbations, résultats, reprises) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`get_changes`](#outil-get_changes) · [`export_data`](#outil-export_data)

## Outil `get_changes`

Synchronisez une copie locale de votre bibliothèque, de vos visionnages et de vos notes pour les films, séries et animes. L’outil nécessite `library:read` pour les deux routes. Refract inclut les visionnages et revisionnages avec `history:read` et les notes avec `ratings:read`. Les jeux, les listes et les types de changement inconnus sont exclus. Cette lecture ne nécessite aucune confirmation. [Guide de synchronisation Refract](https://getrefract.app/developers/sync.html)

| Paramètre | Valeurs et défaut |
| --- | --- |
| `cursor` | Facultatif, sans valeur par défaut. Curseur opaque de 1 à 200 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. Utilisez la valeur de `cursor` au démarrage ou celle de `next_cursor` après une page. |
| `limit` | Facultatif avec `cursor`. Entier de 1 à 10 000, 100 par défaut. L’outil plafonne la taille demandée à 500 avant l’appel à Refract. |

Après l’initialisation MCP en stdio ou Streamable HTTP, appelez l’outil avec des arguments vides. `GET /v1/changes/head` renvoie `{ cursor }`. Récupérez ce curseur avant de charger une copie complète des ressources à suivre.

```json
{
  "jsonrpc": "2.0",
  "id": 20,
  "method": "tools/call",
  "params": { "name": "get_changes", "arguments": {} }
}
```

Une fois la copie chargée, remplacez `head` dans cet exemple par le curseur obtenu. Chaque appel à `GET /v1/changes` renvoie une page sous la forme `{ data, next_cursor, has_more }`. Les deux résultats sont disponibles dans `structuredContent` et en JSON dans `content[0].text`.

```json
{
  "jsonrpc": "2.0",
  "id": 21,
  "method": "tools/call",
  "params": { "name": "get_changes", "arguments": { "cursor": "head" } }
}
```

`data` conserve l’ordre chronologique de Refract et les types `library_item`, `episode_watch`, `movie_play`, `show_rewatch` et `rating`. Appliquez chaque changement de façon idempotente. Avec `action: "upsert"`, remplacez l’entrée locale par `item`. Avec `action: "delete"`, retirez l’entrée désignée par les identifiants du changement. Après avoir appliqué la page, conservez toujours `next_cursor`, même si `data` est vide. Enchaînez avec ce curseur si `has_more` vaut `true`. Sinon, utilisez-le à la prochaine lecture.

Sur `410 SYNC_RESET_REQUIRED`, l’outil renvoie `isError` avec `code: "SYNC_RESET_REQUIRED"` et `full_sync_required: true`. Reprenez la synchronisation complète en demandant un nouveau curseur initial, puis en rechargeant les ressources suivies. Un curseur modifié peut donner `400 INVALID_CURSOR`. Les autres erreurs courantes incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE` et `503 UNAVAILABLE`. Les erreurs Refract incluent `request_id` et `retry_after_seconds` lorsqu’ils sont disponibles. Une réponse de succès hors contrat peut donner `INVALID_RESPONSE`. Sur `429 RATE_LIMITED`, le serveur rejoue la même requête une seule fois après le délai indiqué par `Retry-After` s’il s’agit d’un entier de 0 à 60 secondes. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

La lecture du flux réel, les données accessibles selon les scopes et la reprise avec un curseur réel restent à vérifier avec un compte authentifié.

## Outil `export_data`

Exportez une collection Refract de films, séries et animes, par pages. Le serveur n’écrit aucun fichier : le client MCP reçoit le contenu et l’assemble.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `dataset` | `library` (défaut), `watchlist`, `history`, `ratings`, `lists`, `list_items` |
| `format` | `json` (défaut), `csv` |
| `list_id` | Identifiant de liste de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. Requis pour `list_items`, refusé sinon. |
| `limit` | Lignes maximales par page, entier de 1 à 2000. 500 par défaut. |
| `cursor` | `next_cursor` de la page précédente, 2048 caractères au plus. |
| `from`, `to` | `history` seulement. Jours `YYYY-MM-DD` inclus, `from` antérieur ou égal à `to`. |

| Collection | Routes GET | Scope | Colonnes CSV |
| --- | --- | --- | --- |
| `library` | `/v1/library` | `library:read` | type, is_anime, ids, title, original_title, year, status, rewatch_count, added_at, updated_at, progress, revisit |
| `watchlist` | `/v1/watchlist` | `library:read` | mêmes colonnes que `library` |
| `history` | `/v1/history/movies`, puis `/v1/history/episodes` | `history:read` | type, id, movie, kind, show, episode, episode_tmdb_id, watched_at, rewatch_count, is_special, runtime_minutes |
| `ratings` | `/v1/ratings` | `ratings:read` | target, value, work, episode, completed_on, rated_at, updated_at |
| `lists` | `/v1/lists` | `lists:read` | id, name, description, visibility, is_smart, item_count, url, created_at, updated_at |
| `list_items` | `/v1/lists/{list_id}/items` | `lists:read` | type, is_anime, ids, title, original_title, year, position, note, added_at |

L’outil dépend de `MCP_EXPORT_DATASETS`. Avec le profil par défaut (`read-only`), il est masqué tant que cette variable ne liste aucun jeu.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"export_data","arguments":{"dataset":"lists","format":"csv"}}}
```

Envoyez `arguments: {}` pour la bibliothèque en JSON. Pour le contenu d’une liste : `arguments: {"dataset":"list_items","list_id":"list_weekend"}`.

### Résultat

`structuredContent` vaut `{ data: { dataset, format, count, content }, next_cursor, has_more }`. `content` est une chaîne : un tableau JSON ou un CSV. `content[0].text` contient la même chaîne. Quand `has_more` vaut `true`, un second bloc texte contient `{"has_more":true,"next_cursor":"..."}`.

Le CSV sépare les lignes par CRLF, sans saut de ligne final, et sérialise les objets imbriqués en JSON. Les cellules avec virgule, guillemet ou saut de ligne sont entre guillemets, avec guillemets internes doublés. Une apostrophe précède les chaînes qui pourraient être lues comme des formules, y compris après des espaces ou des caractères de contrôle. Une valeur absente ou `null` donne une cellule vide. Ce comportement reste à vérifier dans chaque tableur.

L’historique marque les séances de film `movie_play` et les visionnages d’épisodes `episode_watch`. Les films précèdent les épisodes et chaque collection garde l’ordre Refract. `from` et `to` comparent le jour local de `watched_at` ; les entrées sans date sont alors écartées. La watchlist contient les entrées `planned`.

### Pagination et assemblage

Une page peut contenir moins de `limit` lignes, voire aucune, tout en ayant `has_more: true`. Elle s’arrête à la limite demandée, à environ 900 Kio de résultat (ou 90 % de `MCP_MAX_RESULT_BYTES` si c’est moins) ou après 20 pages Refract lues. Tant que `has_more` vaut `true`, rappelez l’outil avec `cursor` et les mêmes `dataset`, `format`, `list_id`, `from` et `to`. Un curseur modifié ou utilisé avec d’autres arguments donne `INVALID_CURSOR`.

Pour assembler les pages :

- JSON : lisez chaque `content` comme un tableau et concaténez les tableaux.
- CSV : chaque page répète l’en-tête. Gardez celui de la première page, retirez la première ligne des suivantes, puis joignez les lignes par CRLF. Une page sans ligne ne contient que l’en-tête.

Les données peuvent changer entre deux pages. L’assemblage n’est pas une copie instantanée.

Une erreur fait échouer la page demandée, avec le code et le `request_id` disponibles. Les pages déjà reçues restent chez le client : l’export est alors incomplet. Les cas courants sont `INSUFFICIENT_SCOPE`, `NOT_FOUND`, `SMART_LIST_UNSUPPORTED` et `INVALID_RESPONSE`. Si `MCP_MAX_RESULT_BYTES` est réglé sous environ 900 Kio, une page peut donner `MCP_RESULT_TOO_LARGE` : réduisez `limit`. Les lectures réelles restent à vérifier avec un compte authentifié.
