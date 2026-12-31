# Synchronisation et export

[English version](../../tools/sync-and-export.md)

Règles communes à tous les outils (résultats, pagination, reprises, erreurs) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`get_changes`](#outil-get_changes) · [`export_data`](#outil-export_data)

## Outil `get_changes`

Tenez à jour une copie locale de votre bibliothèque, de vos visionnages et de vos notes.

**Demandes possibles :** « Qu’est-ce qui a changé depuis ma dernière synchronisation ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `library:read` ; ajoutez `history:read` pour les visionnages et revisionnages, `ratings:read` pour les notes | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `cursor` | non | 1 à 200 caractères (`A-Z a-z 0-9 _ -`) : `cursor` du premier appel, puis `next_cursor` | aucun : renvoie le curseur courant |
| `limit` | non, exige `cursor` | entier de 1 à 10000, ramené à 500 | 100 |

Appelez d’abord l’outil sans argument et gardez le curseur avant de charger votre copie complète.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_changes","arguments":{}}}
```

```json
{"cursor":"head_cursor"}
```

Appelez-le ensuite avec ce curseur.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_changes","arguments":{"cursor":"head_cursor"}}}
```

**Résultat.** Une page dans l’ordre chronologique : `{ data, next_cursor, has_more }`. Types : `library_item`, `episode_watch`, `movie_play`, `show_rewatch`, `rating`.

```json
{"data":[{"type":"library_item","action":"delete","changed_at":"2026-10-28T10:00:00Z","ids":{"refract":"m_a"},"item":null}],"next_cursor":"next_cursor_1","has_more":false}
```

**Propre à cet outil.**

- Appliquez chaque changement de sorte que l’appliquer deux fois soit sans effet. `upsert` : remplacez votre entrée locale par `item`. `delete` : retirez l’entrée désignée par les identifiants (`item` vaut `null`).
- Conservez toujours `next_cursor`, même si `data` est vide. Continuez tant que `has_more` vaut `true` ; sinon utilisez-le la prochaine fois.
- `410` donne `SYNC_RESET_REQUIRED` avec `full_sync_required: true` : demandez un nouveau curseur sans argument et rechargez tout.
- Les jeux, les listes et les types de changement inconnus sont exclus.
- Un curseur modifié donne `INVALID_CURSOR`. Le flux peut être indisponible (`UNAVAILABLE`). Voir le [guide de synchronisation Refract](https://getrefract.app/developers/sync.html).

## Outil `export_data`

Exportez une collection en JSON ou en CSV, page par page. Le serveur n’écrit aucun fichier : votre client reçoit le contenu et l’assemble.

**Demandes possibles :** « Exporte ma bibliothèque en CSV. » · « Donne-moi mon historique 2026 en JSON. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` avec `MCP_EXPORT_DATASETS` ; `full` autorise tous les jeux | selon `dataset`, voir ci-dessous | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `dataset` | non | `library`, `watchlist`, `history`, `ratings`, `lists`, `list_items` | `library` |
| `format` | non | `json`, `csv` | `json` |
| `list_id` | pour `list_items` et `list_games`, refusé sinon | `id` de liste | aucun |
| `limit` | non | lignes par page, entier de 1 à 2000 | 500 |
| `cursor` | non | `next_cursor` de la page précédente, 2048 caractères au plus | première page |
| `from`, `to` | non, `history` seulement | jours `YYYY-MM-DD` inclus, `from` pas après `to` | sans borne |

| Jeu | Scope Refract | Colonnes CSV |
| --- | --- | --- |
| `library` | `library:read` | type, is_anime, ids, title, original_title, year, status, rewatch_count, added_at, updated_at, progress, revisit |
| `watchlist` | `library:read` | mêmes colonnes que `library` |
| `history` | `history:read` | type, id, movie, kind, show, episode, episode_tmdb_id, watched_at, rewatch_count, is_special, runtime_minutes |
| `ratings` | `ratings:read` | target, value, work, episode, completed_on, rated_at, updated_at |
| `lists` | `lists:read` | id, name, description, visibility, is_smart, item_count, url, created_at, updated_at |
| `list_items` | `lists:read` | type, is_anime, ids, title, original_title, year, position, note, added_at |

Les exports expérimentaux `game_library` (`library:read`), `game_playthroughs` et `game_sessions` (`history:read`), `game_ratings` (`ratings:read`) et `list_games` (`lists:read`) exigent `MCP_EXPERIMENTAL_GAMES=true` et une autorisation explicite du jeu de données. Le profil `full` seul ne les active pas.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"export_data","arguments":{"dataset":"lists","format":"csv"}}}
```

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"export_data","arguments":{"dataset":"list_items","list_id":"list_weekend"}}}
```

**Résultat.** `content` est une chaîne contenant un tableau JSON ou un CSV. Le contenu texte contient la même chaîne. Tant que `has_more` vaut `true`, un second bloc texte contient `{"has_more":true,"next_cursor":"..."}`.

```json
{"data":{"dataset":"lists","format":"csv","count":1,"content":"id,name,description,visibility,is_smart,item_count,url,created_at,updated_at\r\nlist_weekend,Weekend,,private,false,2,,2026-10-01T10:00:00Z,2026-10-02T10:00:00Z"},"next_cursor":null,"has_more":false}
```

**Propre à cet outil.**

- Sans `MCP_EXPORT_DATASETS`, l’outil est masqué avec `read-only` et `read-write`. Un jeu non listé donne `MCP_ACCESS_DENIED`.
- Le CSV utilise CRLF, sans saut de ligne final. Les objets imbriqués sont écrits en JSON. Les cellules avec virgule, guillemet ou saut de ligne sont entre guillemets, guillemets doublés. Une apostrophe précède les textes qu’un tableur pourrait lire comme une formule. Une valeur vide ou `null` donne une cellule vide. Vérifiez le résultat dans votre tableur.
- L’historique contient les lignes `movie_play` puis `episode_watch`, chacune dans l’ordre Refract. `from` et `to` utilisent le jour local de `watched_at` ; les entrées sans date sont alors écartées. La liste à voir contient les entrées `planned`.
- Une page peut avoir moins de `limit` lignes, voire aucune, alors que `has_more` vaut `true`. Elle s’arrête à `limit`, à environ 900 Kio de résultat (ou 90 % de `MCP_MAX_RESULT_BYTES` si c’est moins), ou après 20 pages Refract.
- Rappelez l’outil avec `cursor` et les mêmes `dataset`, `format`, `list_id`, `from` et `to`. Un curseur modifié ou d’autres arguments donnent `INVALID_CURSOR`.
- Pour assembler du JSON, concaténez les tableaux. Pour du CSV, gardez l’en-tête de la première page, retirez la première ligne des suivantes et joignez par CRLF. Une page sans ligne ne contient que l’en-tête.
- Les données peuvent changer entre deux pages : le fichier assemblé n’est pas un instantané. Si une page échoue, les pages déjà reçues forment un export incomplet.
- Erreurs courantes : `INSUFFICIENT_SCOPE`, `NOT_FOUND`, `SMART_LIST_UNSUPPORTED`, `INVALID_RESPONSE`. Avec un `MCP_MAX_RESULT_BYTES` bas, une page peut donner `MCP_RESULT_TOO_LARGE` : réduisez `limit`.
