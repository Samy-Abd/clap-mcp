# Visionnages et notes

Comportements communs (approbations, résultats, reprises) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`get_history`](#outil-get_history) · [`log_watch`](#outil-log_watch) · [`remove_watch`](#outil-remove_watch) · [`get_ratings`](#outil-get_ratings) · [`set_rating`](#outil-set_rating) · [`remove_rating`](#outil-remove_rating)

## Outil `get_history`

Consultez les séances de films et les épisodes de séries ou d’animes visionnés. L’outil appelle `GET /v1/history/movies` et `GET /v1/history/episodes` avec le scope `history:read`. Il est en lecture seule et s’exécute sans confirmation. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Tous les paramètres sont facultatifs. Fournissez des dates civiles au format `YYYY-MM-DD`. Lorsque les deux bornes sont fournies, `from` doit être antérieur ou égal à `to`.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `from` | Premier jour inclus. Par défaut, aucune borne de début. |
| `to` | Dernier jour inclus. Par défaut, aucune borne de fin. |
| `limit` | Active la pagination ; entier de 1 à 200, 50 par défaut si seul `cursor` est fourni. |
| `cursor` | Active la pagination ; curseur opaque `next_cursor` renvoyé par cet outil. |

Sans `limit` ni `cursor`, l’outil suit les curseurs des deux routes jusqu’à la dernière page, avec une limite de 200 entrées par page. Le filtre et le tri s’appliquent localement au jour vécu figurant dans `watched_at.local`, sans conversion en UTC. Les jours sont triés du plus récent au plus ancien. À jour égal, les séances de films précèdent les visionnages d’épisodes et chaque groupe conserve son ordre de lecture Refract. Les entrées dont `watched_at` vaut `null` apparaissent en dernier lorsque les deux bornes sont omises. [Conventions de dates Refract](https://getrefract.app/developers/conventions#dates)

En mode paginé, chaque appel renvoie `{ data, next_cursor, has_more }` pour une seule page Refract : les séances de films dans leur ordre Refract, puis les épisodes dans leur ordre Refract, sans tri chronologique global. Le curseur gère la transition entre les deux routes ; recopiez-le avec les mêmes dates et la même limite. Une page filtrée peut être vide tout en ayant `has_more: true` : continuez jusqu’à `next_cursor: null`. Les changements dans les données pendant le parcours peuvent en modifier les résultats.

Après l’initialisation MCP, cet exemple lit les visionnages des 25 et 26 octobre 2026.

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "get_history",
    "arguments": { "from": "2026-10-25", "to": "2026-10-26", "limit": 50 }
  }
}
```

Le résultat fournit `structuredContent.data` et une copie JSON dans le contenu texte MCP. Le tableau est vide lorsqu’aucune entrée ne correspond. Les entrées conservent les champs documentés de leur séance ou épisode et reçoivent un champ `type`.

- `movie_play` décrit une séance de film, premier visionnage ou revisionnage. Son champ `id` identifie la séance et `movie.ids.refract` identifie le film.
- `episode_watch` décrit le premier visionnage d’un épisode identifié par `show.ids.refract`, `episode.season` et `episode.number` en numérotation TMDB. `rewatch_count` fournit le nombre de revisionnages. Les dates de ces revisionnages sont hors du périmètre de l’outil tant que `GET /v1/history/rewatches` figure dans la section « Unreleased ». [Changelog Refract](https://getrefract.app/developers/changelog#unreleased)

Une date invalide ou un intervalle inversé provoque une erreur de validation MCP. Les erreurs de lecture sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `NETWORK_ERROR` et `INVALID_RESPONSE` pour une page, une pagination ou une date de visionnage invalide. Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et réessaie une fois par page si le délai indiqué en secondes est de 60 secondes au plus. Une erreur de lecture fait échouer tout l’appel. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

## Outil `log_watch`

Enregistrez une séance de film ou marquez un épisode de série ou d’anime comme vu. Les deux opérations requièrent le scope `history:write`. [Écritures Refract](https://getrefract.app/developers/writing)

Une confirmation par formulaire MCP est demandée par défaut. Le formulaire présente le titre lu dans la bibliothèque (`library:read`), la date et les effets. Si l’œuvre est absente de la bibliothèque ou si ce scope manque, le formulaire signale que le titre n’est pas vérifié. L’accord porte sur les paramètres exacts, sert une seule fois et expire après dix minutes. `MCP_CONFIRM_LOG_WATCH=false` supprime cette demande. HTTP 2025 sans état ne peut pas confirmer et reçoit `CONFIRMATION_UNAVAILABLE`. Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`. Voir [Approbations](./commun.md#approbations).

| Paramètre | Valeurs et défaut |
| --- | --- |
| `type` | Requis, sans valeur par défaut. Utilisez `movie` pour un film, y compris un film d’animation, ou `episode` pour un épisode. |
| `id` | Requis, sans valeur par défaut. Utilisez le champ `ids.refract` du film ou de la série qui contient l’épisode. Cet identifiant d’œuvre est distinct de l’identifiant d’une séance. Il comporte de 1 à 64 lettres ASCII, chiffres, tirets ou tirets bas. |
| `watched_at` | Facultatif. Date et heure RFC 3339 avec secondes et fuseau (`Z` ou `±HH:MM`), sur 40 caractères au maximum. Par défaut, Refract utilise l’heure actuelle. Refract refuse un visionnage daté de plus d’un jour dans le futur. |
| `season` | Requis pour un épisode, sans valeur par défaut et réservé aux épisodes. Entier TMDB de 0 à 10 000. La saison 0 désigne les épisodes spéciaux. |
| `number` | Requis pour un épisode, sans valeur par défaut et réservé aux épisodes. Numéro TMDB dans la saison, entier de 1 à 100 000. |
| `idempotency_key` | Facultatif et réservé aux films. UUID au format hexadécimal 8-4-4-4-12, en majuscules ou minuscules. Le serveur génère une clé unique par défaut. |

Après l’initialisation MCP, cet exemple enregistre une séance de film à l’heure indiquée. Remplacez les identifiants fictifs des exemples par les identifiants Refract des œuvres visées.

```json
{
  "jsonrpc": "2.0",
  "id": 6,
  "method": "tools/call",
  "params": {
    "name": "log_watch",
    "arguments": { "type": "movie", "id": "m_a", "watched_at": "2026-10-25T18:30:00+02:00" }
  }
}
```

Cet exemple marque l’épisode spécial 2 comme vu à l’heure actuelle.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "log_watch",
    "arguments": { "type": "episode", "id": "s_a", "season": 0, "number": 2 }
  }
}
```

Le résultat fournit `structuredContent.data` et une copie de l’enveloppe `{ data }` au format JSON dans le contenu texte MCP.

- Pour un film, `POST /v1/history/movies` renvoie un `MoviePlayResult` avec `result` et `play`. `result` vaut `watched` au premier visionnage ou `rewatched` pour un revisionnage. Dans les deux cas, `play` décrit la séance ajoutée et contient son identifiant `play.id`. Si une séance existe déjà à moins de 30 minutes de l’heure demandée, Refract renvoie `duplicate` et `play` contient la séance existante ou vaut `null`. [Écritures Refract](https://getrefract.app/developers/writing) · [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)
- Pour un épisode, `PUT /v1/history/episodes/{id}/{season}/{number}` renvoie un `EpisodeWatch` avec la série, les coordonnées de l’épisode et la date du premier visionnage. Refract ajoute la série à la bibliothèque si nécessaire et met à jour la progression, le journal et les statistiques selon les règles de l’application. Un épisode déjà vu conserve sa date. Le revisionnage d’épisode est reporté tant que `POST /v1/history/rewatches` figure dans la section « Unreleased ». [Écritures Refract](https://getrefract.app/developers/writing) · [Changelog Refract](https://getrefract.app/developers/changelog#unreleased)

Pour un film, la reprise des résultats incertains utilise les mêmes règles et limites que [`create_list`](./listes.md#outil-create_list), y compris le registre en mémoire, les UUID fournis par le client et la vérification de l’état réel après expiration ou saturation. Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue une seule fois la requête si le délai indiqué en secondes ne dépasse pas 60 secondes. Il conserve le corps et, pour un film, la même clé. Le client reçoit l’erreur Refract si le délai est absent, dépasse 60 secondes ou si la reprise échoue. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

Une erreur réseau est relayée sans reprise automatique. Une nouvelle tentative demande une nouvelle confirmation. Pour pouvoir rejouer manuellement une tentative de film au résultat incertain, fournissez un UUID unique au premier appel, puis réutilisez-le dans les 24 heures avec exactement les mêmes paramètres. En dehors de cette fenêtre, une reprise peut ajouter une séance si elle échappe à la déduplication de 30 minutes. Refract renvoie `409 IDEMPOTENCY_KEY_IN_USE` si la première tentative est encore en cours et `422 IDEMPOTENCY_KEY_MISMATCH` si vous réutilisez la clé avec une requête différente. [Écritures Refract](https://getrefract.app/developers/writing)

Les paramètres invalides déclenchent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND` pour une œuvre ou un épisode introuvable et `NETWORK_ERROR` lorsque le serveur ne peut joindre Refract. `REQUEST_CANCELLED` signale une annulation et `INVALID_RESPONSE` signale une réponse de succès hors contrat. [Erreurs Refract](https://getrefract.app/developers/errors)

## Outil `remove_watch`

Supprimez une séance de film ou marquez un épisode de série ou d’anime non vu, avec le scope `history:write`. Le serveur demande au client MCP de présenter la cible et les effets, puis de recueillir l’accord explicite de l’utilisateur avant la suppression.

| Paramètre | Usage |
| --- | --- |
| `type` | Choix requis entre `movie_play` et `episode_watch`. |
| `play_id` | Identifiant de séance renvoyé par `get_history`, requis uniquement pour `movie_play`. |
| `show_id` | Identifiant de série `show.ids.refract`, requis uniquement pour `episode_watch`. |
| `season` | Entier TMDB de 0 à 10000, requis uniquement pour `episode_watch`. |
| `number` | Entier TMDB de 1 à 100000, requis uniquement pour `episode_watch`. |

Les identifiants de séance et de série contiennent 1 à 64 lettres ASCII, chiffres, tirets ou underscores. Ne mélangez pas les paramètres des deux types. Les paramètres inconnus sont refusés.

Cet appel demande l’aperçu d’une séance.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"remove_watch","arguments":{"type":"movie_play","play_id":"play_absent"}}}
```

Pour remettre un épisode non vu, indiquez ses coordonnées TMDB dans l’appel.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"remove_watch","arguments":{"type":"episode_watch","show_id":"s_a","season":0,"number":2}}}
```

Le client affiche l’aperçu et gère le formulaire d’approbation en MCP `2026-07-28` sur stdio ou HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Les anciens champs `confirm` et `confirmation_id` sont refusés. L’approbation est liée à la cible exacte, expire après dix minutes et se consomme avant l’écriture. Sans stockage facultatif, les reprises HTTP doivent atteindre le même processus. Au-delà de 256 demandes en attente, la plus ancienne est évincée. Une approbation refusée, expirée, déjà consommée ou destinée à une autre cible produit `INVALID_CONFIRMATION`.

Après confirmation, `DELETE /v1/history/movies/{play_id}` supprime la séance. La suppression du premier visionnage ramène le film dans la liste à voir. Tant que des revisionnages subsistent, Refract renvoie `409 CONFLICT` avec le détail `remove_rewatches_first` ou `unlisted_rewatches` pour les imports non datés. `DELETE /v1/history/episodes/{show_id}/{season}/{number}` marque l’épisode non vu. La route des revisionnages d’épisodes figure encore dans la section « Unreleased ». [Changelog Refract](https://getrefract.app/developers/changelog#unreleased)

Un succès `204` sans corps devient `{ data: { ...cible, removed: true } }`, y compris si le visionnage était déjà absent. Le résultat figure dans `structuredContent` et dans le texte JSON. Les erreurs Refract conservent leur code et le `request_id` disponible. Sur `429`, l’outil rejoue la requête une seule fois si `Retry-After` indique un entier de 0 à 60 secondes. Après une erreur, demandez un nouvel aperçu et un nouvel accord avant de relancer. Les effets réels restent à vérifier avec un compte authentifié.

Le formulaire présente le titre. Pour une séance de film, le serveur la cherche dans les 10 premières pages de l’historique des films (`history:read`) et affiche sa date. Si le titre ou la séance ne peut pas être lu (absence ou scope manquant), le formulaire le signale. Vérifiez alors l’identifiant avant d’accepter.

## Outil `get_ratings`

Consultez les notes personnelles des films, séries, animes et épisodes avec `GET /v1/ratings` et le scope `ratings:read`. L’outil est en lecture seule et s’exécute sans confirmation. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Le paramètre facultatif `target` filtre la cible des notes avec `movie`, `show` ou `episode`. En son absence, l’outil lit toutes les cibles prises en charge (films, séries, animes et épisodes). Le filtre est conservé sur toutes les pages.

Les paramètres facultatifs `limit` (1 à 200) ou `cursor` activent une page `{ data, next_cursor, has_more }` ; si seul `cursor` est fourni, la limite vaut 50. Réutilisez le curseur et le même filtre `target` pour continuer ; une page vide peut conserver un curseur. Sans ces paramètres, la lecture complète reste active.

Après l’initialisation MCP, cet exemple lit uniquement les notes d’épisodes.

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "tools/call",
  "params": {
    "name": "get_ratings",
    "arguments": { "target": "episode", "limit": 50 }
  }
}
```

Le résultat fournit `structuredContent.data` et une copie JSON dans le contenu texte MCP. Chaque entrée expose les champs documentés `target`, `value`, `work`, `episode`, `completed_on`, `rated_at` et `updated_at`. `value` est un entier de 1 à 10. Les champs `work` et `episode` peuvent être `null` selon la cible et les données renvoyées par Refract. En lecture complète, les pages sont demandées avec une limite interne de 200 notes, suivies avec leurs curseurs dans les limites du budget, sans modifier l’ordre Refract. `data` vaut `[]` lorsqu’aucune note ne correspond.

Les erreurs sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Un jeton invalide peut produire `INVALID_TOKEN` et un scope manquant `INSUFFICIENT_SCOPE`. Sur `429 RATE_LIMITED`, le serveur respecte `Retry-After` et réessaie une fois par page si le délai indiqué ne dépasse pas 60 secondes. Une pagination hors contrat ou une valeur de note qui n’est pas un entier de 1 à 10 produit `INVALID_RESPONSE` et aucun résultat partiel n’est renvoyé.

## Outil `set_rating`

Attribuez ou modifiez la note d’un film, d’une série, d’un anime ou d’un épisode avec le scope `ratings:write`. Aucun visionnage préalable n’est requis. L’appel fixe la note et sa visibilité, en remplaçant la valeur précédente si elle existe. Une note privée s’enregistre directement. Publier la note ou la rendre visible aux abonnés exige un accord explicite. Les routes `PUT` sont idempotentes et l’appel s’effectue sans clé d’idempotence. [Écritures Refract](https://getrefract.app/developers/writing)

| Paramètre | Valeurs et défaut |
| --- | --- |
| `target` | Requis, sans valeur par défaut. Choisissez `movie` pour un film, `show` pour une série ou `episode` pour un épisode. Pour un anime, choisissez la cible qui correspond à son format. |
| `id` | Requis, sans valeur par défaut. Utilisez `ids.refract` du film ou de la série. Pour un épisode, fournissez l’identifiant de la série. L’identifiant comporte de 1 à 64 lettres ASCII, chiffres, tirets ou tirets bas. |
| `value` | Requis, sans valeur par défaut. Entier de 1 à 10. |
| `visibility` | Requis, sans valeur par défaut. Choisissez `private`, `followers` ou `public`. Un appel qui omet ce champ est refusé pour éviter la création implicite d’une note publique. |
| `season` | Requis et réservé aux épisodes, sans valeur par défaut. Numéro de saison TMDB, entier de 0 à 10 000. La saison 0 désigne les épisodes spéciaux. |
| `number` | Requis et réservé aux épisodes, sans valeur par défaut. Numéro TMDB dans la saison, entier de 1 à 100 000. |

Après l’initialisation MCP, cet exemple attribue une note privée de 8 sur 10 à l’épisode spécial 2. Il s’utilise en stdio et en Streamable HTTP. Remplacez `s_a` par l’identifiant Refract de votre série.

```json
{
  "jsonrpc": "2.0",
  "id": 8,
  "method": "tools/call",
  "params": {
    "name": "set_rating",
    "arguments": { "target": "episode", "id": "s_a", "season": 0, "number": 2, "value": 8, "visibility": "private" }
  }
}
```

L’outil appelle `PUT /v1/ratings/movies/{id}`, `PUT /v1/ratings/shows/{id}` ou `PUT /v1/ratings/episodes/{id}/{season}/{number}` selon la cible. Refract renvoie une note `Rating` avec le statut `201` à la création ou `200` à la mise à jour ou si la note est déjà dans l’état demandé. Le résultat MCP contient cette note dans `structuredContent.data` et une copie de l’enveloppe `{ data }` dans le contenu texte JSON. La note contient `target`, `value`, `work`, `episode`, `completed_on`, `rated_at` et `updated_at`. Selon la cible et les données de Refract, `work`, `episode` et `completed_on` peuvent valoir `null`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Pour `public` et `followers`, le client présente la cible, la valeur et l’audience dans un formulaire MCP. L’accord porte sur ces paramètres exacts et ne s’utilise qu’une fois. Il est pris en charge en MCP `2026-07-28` sur stdio ou HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE` pour une note partagée. Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`.

Les paramètres invalides déclenchent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN` pour un jeton invalide, `403 INSUFFICIENT_SCOPE` pour un scope manquant, `404 NOT_FOUND` pour une cible introuvable, `409 CONFLICT` pour une modification concurrente et `422 WRITE_REFUSED` pour un changement refusé par Refract. Une réponse de succès hors contrat peut produire `INVALID_RESPONSE`. [Erreurs Refract](https://getrefract.app/developers/errors)

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue la même requête une seule fois si l’en-tête indique un délai entier d’au plus 60 secondes. Un délai absent, invalide ou supérieur à 60 secondes entraîne le renvoi de l’erreur Refract. Une erreur réseau produit `NETWORK_ERROR` et aucune reprise automatique. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

Pour une note partagée, le formulaire présente aussi le titre lu dans la bibliothèque (`library:read`), ou signale qu’il n’est pas vérifié.

## Outil `remove_rating`

Supprimez une note de film, de série, d’anime ou d’épisode avec le scope `ratings:write`. L’outil appelle `DELETE /v1/ratings/movies/{id}`, `DELETE /v1/ratings/shows/{id}` ou `DELETE /v1/ratings/episodes/{id}/{season}/{number}`.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `target` | Choix requis entre `movie`, `show` et `episode`. |
| `id` | Identifiant `ids.refract` obligatoire, de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. Pour un épisode, indiquez celui de sa série. |
| `season` | Entier TMDB de 0 à 10000, requis uniquement pour `episode`. |
| `number` | Entier TMDB de 1 à 100000, requis uniquement pour `episode`. |

Le serveur demande au client MCP de présenter la cible dans un formulaire et de recueillir l’accord explicite de l’utilisateur. Pour un film ou une série, la critique est conservée. L’approbation est liée à la cible exacte et utilisable une seule fois pendant dix minutes. Le serveur conserve au plus 256 demandes en attente.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"remove_rating","arguments":{"target":"episode","id":"show","season":0,"number":2}}}
```

Le client gère l’approbation sur MCP `2026-07-28` en stdio ou HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Les anciens champs `confirm` et `confirmation_id` sont refusés.

Un succès `204` renvoie `{ data: { ...cible, removed: true } }` dans `structuredContent` et en texte JSON, y compris si la note était absente. Une approbation refusée, invalide, expirée ou déjà utilisée renvoie `INVALID_CONFIRMATION`. Les erreurs Refract, dont `INSUFFICIENT_SCOPE`, conservent leur code et le `request_id` disponible. Sur `429`, l’outil rejoue la requête une seule fois si `Retry-After` indique un entier de 0 à 60 secondes. Après une erreur, relancez l’appel pour demander une nouvelle approbation. Une réponse de succès hors contrat produit `INVALID_RESPONSE`. Les effets réels restent à vérifier avec un compte authentifié.

Le formulaire présente le titre lu dans la bibliothèque (`library:read`). Si l’œuvre est absente ou si ce scope manque, il signale que le titre n’est pas vérifié.
