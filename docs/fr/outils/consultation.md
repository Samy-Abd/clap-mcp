# Consultation

[English version](../../tools/browse.md)

Règles communes à tous les outils (résultats, pagination, reprises, erreurs) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`search_library`](#outil-search_library) · [`get_library`](#outil-get_library) · [`get_library_entry`](#outil-get_library_entry) · [`get_watchlist`](#outil-get_watchlist) · [`get_up_next`](#outil-get_up_next) · [`get_calendar`](#outil-get_calendar) · [`get_stats`](#outil-get_stats) · [`get_analytics`](#outil-get_analytics)

## Outil `get_profile`

Identifiez le membre Refract associé à cette connexion. Cet outil en lecture seule ne prend aucun argument et requiert `profile:read`.

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_profile","arguments":{}}}
```

**Résultat.** `data` contient l’identifiant du membre, le nom d’utilisateur, le nom affiché, l’avatar, la bio, le pays, la langue, le fuseau horaire, l’URL du profil et la date de création du compte. Refract peut renvoyer null pour les champs publics du profil. Lorsque l’API inclut `credential.scopes`, Clap renvoie les noms des scopes, y compris les scopes de lecture implicites. Les anciennes réponses peuvent omettre ce bloc. Un scope manquant renvoie `INSUFFICIENT_SCOPE`. [Authentification Refract](https://getrefract.app/developers/authentication)

## Outil `search_library`

Retrouvez une œuvre dans votre bibliothèque, ou convertissez un identifiant externe en identifiant Refract.

**Demandes possibles :** « Ai-je Severance dans ma bibliothèque ? » · « Trouve le film d’identifiant IMDb tt0133093. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` par titre, `read-write` par identifiant externe | `library:read` | jamais |

Utilisez l’une des deux formes, sans les mélanger.

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `query` | forme titre | texte de 1 à 512 caractères, pas seulement des espaces | aucun |
| `id_type` | forme identifiant | `tmdb`, `imdb`, `tvdb` | aucun |
| `id` | forme identifiant | TMDB et TheTVDB : chiffres. IMDb : `tt` suivi de chiffres. 36 caractères au plus. | aucun |
| `type` | forme identifiant | `movie`, `show` (`tvdb` n’accepte que `show`) | aucun |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_library","arguments":{"query":"Severance"}}}
```

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_library","arguments":{"id_type":"tvdb","id":"456","type":"show"}}}
```

**Résultat.** `data` contient les correspondances avec `ids`, `type`, `is_anime`, `title`, `original_title`, `year` et `status`, quand ils sont disponibles. Un anime a `is_anime: true`.

```json
{"data":[{"ids":{"refract":"s_a","tmdb":95396},"type":"show","is_anime":false,"title":"Severance","year":2022,"status":"in_progress"}]}
```

**Propre à cet outil.**

- La recherche par titre lit toute la bibliothèque, 200 entrées par page. Elle compare `title` et `original_title` sans tenir compte de la casse, des accents latins ni des espaces de bord.
- Au plus 200 correspondances sont renvoyées. Au-delà, `truncated` vaut `true` et `message` demande un titre plus précis.
- Sans correspondance, `data` est vide et `message` propose la forme identifiant.
- La forme identifiant appelle la [recherche Refract](https://getrefract.app/developers/search.html) et renvoie au plus une œuvre. Elle peut ajouter une œuvre absente au catalogue partagé de Refract, d’où `readOnlyHint: false`. Elle ne modifie jamais votre bibliothèque. Elle n’est pas rejouée sur `503`.
- Avec le profil `read-only`, la forme identifiant renvoie `MCP_ACCESS_DENIED`.
- Un résultat du mauvais type donne `INVALID_RESPONSE`. Utilisez l’`ids.refract` renvoyé avec `set_watchlist` ou `set_status`.

## Outil `get_library`

Consultez, filtrez et triez votre bibliothèque.

**Demandes possibles :** « Montre mes séries en pause. » · « Liste mes films du plus récemment ajouté au plus ancien. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `library:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `type` | non | `movie`, `show` | les deux |
| `status` | non | `in_progress`, `up_to_date`, `completed`, `planned`, `on_hold`, `dropped` | tous |
| `anime` | non | `true` garde les animes seuls, `false` les exclut | aucun filtre |
| `revisiting` | non | `true` garde les œuvres en revisionnage. L’effet de `false` dépend de Refract et n’est pas vérifié. | aucun filtre |
| `limit` | non | entier de 1 à 200 | 50 |
| `cursor` | non | `next_cursor` de la page précédente | première page |
| `sort_by` | non | `title`, `year`, `added_at`, `updated_at` | ordre Refract |
| `sort_order` | non | `asc`, `desc` (exige `sort_by`) | `asc` |

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_library","arguments":{"type":"show","anime":false,"limit":50}}}
```

**Résultat.** Sans `sort_by` : une page, `{ data, next_cursor, has_more }`. Avec `sort_by` : toutes les pages, `{ data }`. Les entrées portent `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `status`, `rewatch_count`, `added_at`, `updated_at`, `progress` et `revisit`.

```json
{"data":[{"type":"show","is_anime":false,"ids":{"refract":"s_a"},"title":"Example Show","status":"in_progress","progress":{"watched_episodes":2,"last_watched":{"season":1,"number":2}}}],"next_cursor":null,"has_more":false}
```

**Propre à cet outil.**

- `sort_by` ne se combine pas avec `limit` ni `cursor`.
- Le tri porte sur tout le résultat et garde l’ordre initial en cas d’égalité. Les titres sont comparés selon les règles françaises, sans casse ni accents. Les années sont numériques, les dates tiennent compte des fractions de seconde et les valeurs vides viennent en dernier dans les deux sens.
- Une lecture triée d’une grande bibliothèque peut donner `MCP_RESULT_TOO_LARGE`. Utilisez `limit` et `cursor` sans `sort_by`.
- Une erreur pendant une lecture complète ne renvoie aucun résultat partiel.

## Outil `get_library_entry`

Consultez une œuvre : statut, progression et votre note.

**Demandes possibles :** « Où en suis-je dans cette série, et quelle note lui ai-je mise ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `library:read`, `ratings:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `ids.refract` de l’œuvre | aucun |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_library_entry","arguments":{"id":"s_a"}}}
```

**Résultat.** `data` est l’entrée de bibliothèque avec en plus `rating` : un entier de 1 à 10, ou `null` sans note.

```json
{"data":{"type":"show","ids":{"refract":"s_a"},"is_anime":true,"title":"Example Anime","status":"in_progress","progress":{"watched_episodes":2,"last_watched":{"season":1,"number":2}},"rating":null}}
```

**Propre à cet outil.**

- Le serveur lit l’entrée, puis parcourt vos notes du même type jusqu’à trouver cette œuvre.
- Une œuvre absente de votre bibliothèque donne `NOT_FOUND`.
- Si la lecture des notes échoue, tout l’appel échoue.
- Un statut inconnu est omis ; les autres champs sont gardés.

## Outil `get_watchlist`

Listez les œuvres que vous prévoyez de voir (statut `planned`).

**Demandes possibles :** « Qu’y a-t-il dans ma liste à voir ? » · « Quels animes ai-je prévu de regarder ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `library:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `type` | non | `movie`, `show` | les deux |
| `anime` | non | `true` garde les animes seuls, `false` les exclut | les deux |
| `limit` | non | entier de 1 à 200 ; active le mode une page | 50 avec `cursor` seul |
| `cursor` | non | `next_cursor` ; active le mode une page | première page |

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_watchlist","arguments":{"type":"show","anime":false,"limit":50}}}
```

**Résultat.** Les entrées sont des entrées de bibliothèque avec `status: "planned"`, dans l’ordre Refract. Une lecture complète renvoie `{ data }`, une page renvoie aussi `next_cursor` et `has_more`.

```json
{"data":[{"type":"movie","is_anime":false,"ids":{"refract":"m_a"},"title":"Example Movie","status":"planned"}]}
```

**Propre à cet outil.** Un curseur invalide donne `INVALID_CURSOR`. Voir [la pagination](./commun.md#pagination).

## Outil `get_up_next`

Consultez le prochain épisode de chaque série et anime suivis.

**Demandes possibles :** « Quel est mon prochain épisode ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `history:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `limit` | non | entier de 1 à 50 ; active le mode une page | 20 avec `cursor` seul |
| `cursor` | non | `next_cursor` ; active le mode une page | première page |

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_up_next","arguments":{"limit":20}}}
```

**Résultat.** Chaque entrée a `show`, `status`, `last_watched_at`, `next_episode`, `aired_episodes`, `remaining_episodes` et `revisit`.

```json
{"data":[{"show":{"type":"show","ids":{"refract":"s_a"},"title":"Example Show"},"status":"in_progress","next_episode":{"season":1,"number":3,"aired":true},"remaining_episodes":4}],"next_cursor":null,"has_more":false}
```

**Propre à cet outil.**

- Refract classe les entrées du visionnage le plus récent au plus ancien et inclut les séries en cours, à jour ou en revisionnage.
- `next_episode` peut avoir `aired: false` s’il est seulement annoncé. Il vaut `null` quand il ne reste rien et que rien n’est annoncé.
- `aired_episodes` exclut les spéciaux et se limite au périmètre du revisionnage quand il y en a un. `remaining_episodes` compte les épisodes diffusés restants, les épisodes sautés comptant comme terminés. `revisit` n’est renseigné que si le prochain épisode fait partie d’un revisionnage.
- Un visionnage enregistré pendant la lecture peut faire remonter une série et changer l’ordre entre les pages. Repartez de la première page.

## Outil `get_calendar`

Consultez les épisodes diffusés sur une période.

**Demandes possibles :** « Quels épisodes sortent la semaine prochaine ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `library:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `start` | non | date `YYYY-MM-DD` | aujourd’hui dans votre fuseau (fixé par Refract) |
| `days` | non | entier de 1 à 31 | 7 (fixé par Refract) |

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_calendar","arguments":{"start":"2026-11-02","days":7}}}
```

**Résultat.** `{ start, end, timezone, data }`, en une seule page. Les deux bornes sont incluses. `air_time` vaut `null`, un instant précis (`kind: "instant"`, `at`) ou une heure locale (`kind: "local_clock"`, `time`).

```json
{"start":"2026-11-02","end":"2026-11-08","timezone":"Europe/Paris","data":[{"show":{"type":"show","is_anime":false,"ids":{"refract":"s_a","tmdb":1000,"imdb":null,"tvdb":null},"title":"Example Show","original_title":null,"year":2025},"episode":{"season":1,"number":3},"episode_tmdb_id":null,"name":"Example Episode","air_date":"2026-11-03","air_time":{"kind":"local_clock","time":"21:00"},"is_season_premiere":false,"is_season_finale":false,"is_mid_season_finale":false,"watched":false}]}
```

**Propre à cet outil.** Seuls les épisodes de séries et d’animes sont renvoyés, dans l’ordre Refract. Une période vide renvoie `data: []`.

## Outil `get_stats`

Consultez vos statistiques générales.

**Demandes possibles :** « Combien de temps ai-je passé à regarder ? » · « Quelle est ma série de jours en cours ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `history:read` | jamais |

Aucun paramètre. Envoyez `arguments: {}`.

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"get_stats","arguments":{}}}
```

**Résultat.** Refract calcule ces chiffres.

| Champ dans `data` | Signification |
| --- | --- |
| `watch_time` | Minutes visionnées, revisionnages compris : `total_minutes`, `shows_minutes`, `anime_minutes`, `movies_minutes` |
| `shows`, `anime` | `titles` et `episodes_watched`, pour les séries hors anime et pour les animes |
| `movies.watched` | Films vus au moins une fois |
| `streak` | `current_days` (0 après une interruption), `longest_days`, `active_today`, dans votre fuseau |
| `computed_at` | Dernier calcul du temps de visionnage en UTC, ou `null` |
| `refreshing` | `true` tant qu’un changement récent est en cours de comptage. Relancez après environ une minute. |

```json
{"data":{"watch_time":{"total_minutes":5400,"shows_minutes":3000,"anime_minutes":1200,"movies_minutes":1200},"shows":{"titles":4,"episodes_watched":60},"anime":{"titles":2,"episodes_watched":48},"movies":{"watched":10},"streak":{"current_days":3,"longest_days":12,"active_today":true},"computed_at":"2026-11-02T10:00:00Z","refreshing":false}}
```

**Propre à cet outil.** Les chiffres des jeux et les champs inconnus sont écartés. Pas de pagination.

## Outil `get_analytics`

Comptez vos visionnages par jour, mois ou année.

**Demandes possibles :** « Combien de films ai-je vus chaque mois cette année ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `history:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `from` | non | premier jour inclus, `YYYY-MM-DD` | sans borne de début |
| `to` | non | dernier jour inclus, `YYYY-MM-DD`, pas avant `from` | sans borne de fin |
| `group_by` | non | `day`, `month`, `year` | `month` |
| `media_type` | non | `movie`, `show`, `anime` | tous |

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_analytics","arguments":{"from":"2026-10-25","to":"2026-10-26","group_by":"day"}}}
```

**Résultat.** `totals`, `undated` et chaque période contiennent `movie_first_watches`, `movie_rewatches` et `episode_first_watches`. `period` vaut `YYYY-MM-DD`, `YYYY-MM` ou `YYYY`.

```json
{"data":{"group_by":"day","totals":{"movie_first_watches":1,"movie_rewatches":0,"episode_first_watches":2},"periods":[{"period":"2026-10-25","movie_first_watches":1,"movie_rewatches":0,"episode_first_watches":2}],"undated":{"movie_first_watches":0,"movie_rewatches":0,"episode_first_watches":0}}}
```

**Propre à cet outil.**

- Le serveur compte localement à partir de l’historique des films et des épisodes. Il n’estime pas le temps de visionnage. `media_type: "movie"` ne lit pas les épisodes et `"show"` ne lit pas les films.
- `anime` couvre les films et séries animés. `movie` et `show` excluent les animes.
- Les jours sont le jour local de `watched_at`, sans conversion en UTC.
- Sans borne, les visionnages sans date comptent dans `undated` et `totals`. Avec une borne, ils sont ignorés.
- Les revisionnages d’épisodes ne sont pas comptés : Refract ne donne qu’un compteur, sans dates.
- Une erreur de lecture fait échouer tout l’appel.
