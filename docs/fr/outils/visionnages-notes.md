# Visionnages et notes

[English version](../../tools/watches-and-ratings.md)

Règles communes à tous les outils (résultats, approbations, pagination, reprises, erreurs) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`get_history`](#outil-get_history) · [`log_watch`](#outil-log_watch) · [`remove_watch`](#outil-remove_watch) · [`get_ratings`](#outil-get_ratings) · [`set_rating`](#outil-set_rating) · [`remove_rating`](#outil-remove_rating)

## Outil `get_history`

Consultez vos séances de films et vos épisodes vus.

**Demandes possibles :** « Qu’ai-je regardé le week-end dernier ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `history:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `from` | non | premier jour inclus, `YYYY-MM-DD` | sans borne de début |
| `to` | non | dernier jour inclus, `YYYY-MM-DD`, pas avant `from` | sans borne de fin |
| `limit` | non | entier de 1 à 200 ; active le mode une page | 50 avec `cursor` seul |
| `cursor` | non | `next_cursor` renvoyé par cet outil ; active le mode une page | première page |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_history","arguments":{"from":"2026-10-25","to":"2026-10-26","limit":50}}}
```

**Résultat.** Chaque entrée a un `type`.

- `movie_play` : une séance de film, premier visionnage ou revisionnage. `id` désigne la séance, `movie.ids.refract` le film.
- `episode_watch` : le premier visionnage d’un épisode (`show.ids.refract`, `episode.season`, `episode.number`), avec `rewatch_count`.

```json
{"data":[{"type":"movie_play","id":"play_a","movie":{"type":"movie","ids":{"refract":"m_a"},"title":"Example Movie"},"kind":"first_watch","watched_at":{"local":"2026-10-25T18:30:00+02:00","tz":"Europe/Paris"}}],"next_cursor":"e_","has_more":true}
```

**Propre à cet outil.**

- Lecture complète : les entrées sont filtrées et triées localement selon le jour local de `watched_at`, du plus récent au plus ancien. À jour égal, les séances de films précèdent les épisodes. Les entrées sans date viennent en dernier quand aucune borne n’est donnée.
- Mode une page : les séances de films dans l’ordre Refract, puis les épisodes dans l’ordre Refract, sans tri chronologique global. Une page filtrée peut être vide alors que `has_more` vaut `true`.
- Les dates des revisionnages d’épisodes ne sont pas disponibles : la route Refract n’est pas [publiée](https://getrefract.app/developers/changelog#unreleased).
- Une date invalide ou un intervalle inversé est une erreur de validation. Une date de visionnage illisible donne `INVALID_RESPONSE`. Voir [les dates Refract](https://getrefract.app/developers/conventions#dates).

## Outil `log_watch`

Enregistrez une séance de film, ou marquez un épisode comme vu.

**Demandes possibles :** « J’ai vu ce film hier soir. » · « Marque l’épisode 3 de la saison 1 comme vu. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` | `history:write` (facultatif pour le titre du formulaire : `library:read`) | toujours par défaut, jamais avec `MCP_CONFIRM_LOG_WATCH=false` |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `type` | oui | `movie` (films d’animation compris) ou `episode` | aucun |
| `id` | oui | `ids.refract` du film, ou de la série pour un épisode | aucun |
| `watched_at` | non | RFC 3339 avec secondes et fuseau (`Z` ou `±HH:MM`), 40 caractères au plus | maintenant, fixé par Refract |
| `season` | épisodes seulement, alors requis | saison TMDB de 0 à 10000 (0 = spéciaux) | aucun |
| `number` | épisodes seulement, alors requis | numéro TMDB de 1 à 100000 | aucun |
| `idempotency_key` | non, films seulement | UUID | générée |

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"log_watch","arguments":{"type":"movie","id":"m_a","watched_at":"2026-10-25T18:30:00+02:00"}}}
```

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"log_watch","arguments":{"type":"episode","id":"s_a","season":0,"number":2}}}
```

**Résultat.** Un film renvoie `result` et `play`. `result` vaut `watched` (première fois), `rewatched`, ou `duplicate` quand une séance existe déjà à moins de 30 minutes ; `play` est alors la séance existante ou `null`. Un épisode renvoie le visionnage d’épisode.

```json
{"data":{"result":"watched","play":{"id":"play_a","movie":{"type":"movie","ids":{"refract":"m_a"}}}}}
```

**Propre à cet outil.**

- Marquer un épisode peut ajouter sa série à la bibliothèque et met à jour la progression, le journal et les statistiques. Un épisode déjà vu garde sa date. Le revisionnage d’un épisode n’est pas pris en charge : la route Refract n’est pas [publiée](https://getrefract.app/developers/changelog#unreleased).
- Refract refuse une date de plus d’un jour dans le futur.
- Les séances de films suivent les [écritures idempotentes](./commun.md#écritures-idempotentes). Au-delà de 24 h, une reprise peut ajouter une deuxième séance, sauf dans la fenêtre de doublon de 30 minutes.
- Une œuvre ou un épisode inconnu donne `NOT_FOUND`.

## Outil `remove_watch`

Supprimez une séance de film, ou remettez un épisode à non vu.

**Demandes possibles :** « Supprime la séance enregistrée par erreur. » · « Marque cet épisode comme non vu. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `full` | `history:write` (facultatif pour le titre d’un épisode dans le formulaire : `library:read`) | toujours |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `type` | oui | `movie_play` ou `episode_watch` | aucun |
| `play_id` | `movie_play` seulement, alors requis | identifiant de séance donné par `get_history` | aucun |
| `show_id` | `episode_watch` seulement, alors requis | `ids.refract` de la série | aucun |
| `season` | `episode_watch` seulement, alors requis | 0 à 10000 | aucun |
| `number` | `episode_watch` seulement, alors requis | 1 à 100000 | aucun |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"remove_watch","arguments":{"type":"movie_play","play_id":"play_a"}}}
```

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"remove_watch","arguments":{"type":"episode_watch","show_id":"s_a","season":0,"number":2}}}
```

**Résultat.** La cible avec `removed: true`, même si le visionnage était déjà absent.

```json
{"data":{"type":"movie_play","play_id":"play_a","removed":true}}
```

**Propre à cet outil.**

- Supprimer le premier visionnage d’un film le remet dans la liste à voir. Tant que des revisionnages restent, Refract renvoie `CONFLICT` avec le `detail` `remove_rewatches_first`, ou `unlisted_rewatches` pour des imports sans date à supprimer dans Refract.
- Pour une séance, le formulaire la cherche dans les 10 premières pages de l’historique des films et affiche sa date. Si elle n’est pas trouvée, il le signale : vérifiez l’identifiant avant d’accepter.
- Après une erreur, relancez et donnez un nouvel accord.

## Outil `get_ratings`

Consultez vos notes de films, séries, animes et épisodes.

**Demandes possibles :** « Quels films ai-je notés ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `ratings:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `target` | non | `movie`, `show`, `episode` | toutes |
| `limit` | non | entier de 1 à 200 ; active le mode une page | 50 avec `cursor` seul |
| `cursor` | non | `next_cursor` ; active le mode une page | première page |

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_ratings","arguments":{"target":"movie","limit":50}}}
```

**Résultat.** Les entrées ont `target`, `value` (1 à 10), `work`, `episode`, `completed_on`, `rated_at` et `updated_at`. `work` et `episode` peuvent valoir `null`. L’ordre Refract est conservé.

```json
{"data":[{"target":"movie","value":8,"work":{"type":"movie","ids":{"refract":"m_a"},"title":"Example Movie"},"episode":null}],"next_cursor":null,"has_more":false}
```

**Propre à cet outil.** Gardez le même `target` d’une page à l’autre. Une note hors de 1 à 10 donne `INVALID_RESPONSE`.

## Outil `set_rating`

Attribuez ou modifiez une note, avec un public explicite. Aucun visionnage préalable n’est nécessaire.

**Demandes possibles :** « Note ce film 8 sur 10, en privé. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` | `ratings:write` (facultatif pour le titre du formulaire : `library:read`) | quand `visibility` vaut `public` ou `followers` |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `target` | oui | `movie`, `show`, `episode`. Pour un anime, celui qui correspond à son format. | aucun |
| `id` | oui | `ids.refract` du film ou de la série (la série pour un épisode) | aucun |
| `value` | oui | entier de 1 à 10 | aucun |
| `visibility` | oui | `private`, `followers`, `public` | aucun, pour qu’aucune note ne devienne publique par accident |
| `season` | épisodes seulement, alors requis | 0 à 10000 | aucun |
| `number` | épisodes seulement, alors requis | 1 à 100000 | aucun |

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"set_rating","arguments":{"target":"episode","id":"s_a","season":0,"number":2,"value":8,"visibility":"private"}}}
```

**Résultat.** `data` est la note, qu’elle soit créée, modifiée ou déjà identique.

```json
{"data":{"target":"episode","value":8,"work":null,"episode":{"show_tmdb_id":1000,"season":0,"number":2,"episode_tmdb_id":null},"completed_on":null}}
```

**Propre à cet outil.**

- L’appel remplace la valeur et la visibilité existantes. Aucune clé d’idempotence : répéter l’appel est sans risque. Voir [les écritures Refract](https://getrefract.app/developers/writing).
- Le formulaire présente la cible, la valeur et le public.
- Une modification concurrente donne `CONFLICT`, un changement refusé `WRITE_REFUSED`, une cible inconnue `NOT_FOUND`. Une réponse qui ne correspond pas à la demande donne `INVALID_RESPONSE`.

## Outil `remove_rating`

Supprimez une note. Les critiques de films et de séries sont conservées.

**Demandes possibles :** « Retire ma note de cette série. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `full` | `ratings:write` (facultatif pour le titre du formulaire : `library:read`) | toujours |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `target` | oui | `movie`, `show`, `episode` | aucun |
| `id` | oui | `ids.refract` du film ou de la série (la série pour un épisode) | aucun |
| `season` | épisodes seulement, alors requis | 0 à 10000 | aucun |
| `number` | épisodes seulement, alors requis | 1 à 100000 | aucun |

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"remove_rating","arguments":{"target":"episode","id":"s_a","season":0,"number":2}}}
```

**Résultat.** La cible avec `removed: true`, même s’il n’y avait pas de note.

```json
{"data":{"target":"episode","id":"s_a","season":0,"number":2,"removed":true}}
```

**Propre à cet outil.** Après une erreur, relancez et donnez un nouvel accord.
