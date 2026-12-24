# Consultation

Comportements communs (approbations, résultats, reprises) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`search_library`](#outil-search_library) · [`get_library`](#outil-get_library) · [`get_library_entry`](#outil-get_library_entry) · [`get_watchlist`](#outil-get_watchlist) · [`get_up_next`](#outil-get_up_next) · [`get_calendar`](#outil-get_calendar) · [`get_stats`](#outil-get_stats) · [`get_analytics`](#outil-get_analytics)

## Outil `search_library`

L’outil propose deux formes strictes et exclusives. La forme titre accepte uniquement `query`, requis, chaîne non vide hors espaces et de 512 caractères au maximum. Le texte fourni est conservé dans les arguments; la comparaison normalise casse, accents latins et espaces de bord. L’outil parcourt la bibliothèque personnelle avec `GET /v1/library` et le scope `library:read`, en suivant les curseurs avec une limite de 200 entrées par page. Si plus de 200 œuvres correspondent, le résultat contient les 200 premières et `truncated: true`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

La forme identifiant exige ensemble `id_type`, `id` et `type`, sans `query` ni champ supplémentaire. `id_type` vaut `tmdb`, `imdb` ou `tvdb`; `id` est une chaîne conforme au format Refract (TMDB et TheTVDB numériques, IMDb `tt` suivi de chiffres); `type` vaut `movie` ou `show`. TMDB et IMDb sont acceptés pour les films et séries/animes; TheTVDB est accepté pour les séries/animes seulement. Cette forme appelle `GET /v1/search/{id_type}/{id}?type=…`, renvoie au plus un objet du type demandé avec `ids.refract`, et ignore les types futurs inconnus. Un objet connu du mauvais type est une erreur `INVALID_RESPONSE`. Utilisez ensuite `ids.refract` avec `set_watchlist` ou `set_status`. Elle ne modifie pas votre bibliothèque et n’ajoute pas automatiquement le titre à celle-ci. [Recherche par identifiant Refract](https://getrefract.app/developers/search.html)

La recherche par identifiant peut toutefois ajouter une œuvre absente au catalogue partagé de Refract, comme le précise l’API. L’outil annonce donc `readOnlyHint: false`. Le profil MCP `read-only`, actif par défaut, autorise la recherche par titre et refuse la forme identifiant avec `MCP_ACCESS_DENIED`. Les profils `read-write` et `full` autorisent les deux formes. Les profils MCP ne remplacent pas les scopes Refract.

Appelez `search_library` depuis votre client MCP avec les arguments `{"query":"Severance"}`. Le message JSON-RPC suivant illustre l’appel après `initialize` pour un client dont la version du protocole prévoit cet échange. En HTTP, laissez le client ajouter les en-têtes et les métadonnées requis par sa version du protocole.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "search_library",
    "arguments": { "query": "Severance" }
  }
}
```

Le résultat contient `structuredContent.data` et une copie JSON dans le contenu texte MCP. Chaque correspondance fournit les champs disponibles parmi `ids.refract`, `ids.tmdb`, `ids.imdb`, `ids.tvdb`, `type`, `is_anime`, `title`, `original_title`, `year` et `status`. `type` vaut `movie` ou `show`. Un anime est signalé par `is_anime: true`.

Si aucun titre ne correspond, `data` est vide et `message` indique d’appeler la forme externe avec `id_type`, `id` et `type`. Si vous connaissez déjà l’identifiant Refract, transmettez-le à `set_watchlist` ou `set_status`.

Les erreurs d’appel sont signalées par `isError`. Un jeton Refract invalide peut produire `INVALID_TOKEN` (`401`) et un scope manquant `INSUFFICIENT_SCOPE` (`403`). En cas de `429 RATE_LIMITED`, le serveur réessaie une fois par page si `Retry-After` indique au plus 60 secondes. Les erreurs de lecture renvoient un `code` et, quand disponibles, `request_id` et `retry_after_seconds`. `NETWORK_ERROR`, `REQUEST_CANCELLED` et `INVALID_RESPONSE` signalent respectivement un problème de connexion à Refract, une annulation et une page ou une pagination invalide. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

Exemple d’appel par identifiant de série :

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": { "name": "search_library", "arguments": { "id_type": "tvdb", "id": "456", "type": "show" } }
}
```

La résolution renvoie `{ data: [...] }`; une absence de correspondance donne `data: []` et un message explicatif. Les erreurs Refract conservent leur code et, si fourni, `request_id`. `400 INVALID_REQUEST` signale un identifiant ou type refusé, `401 INVALID_TOKEN` un jeton invalide, `403 INSUFFICIENT_SCOPE` le scope `library:read` manquant et `429 RATE_LIMITED` le quota. Une réponse de succès hors contrat donne `INVALID_RESPONSE`.

## Outil `get_library`

Cet outil consulte la bibliothèque personnelle avec `GET /v1/library` et le scope `library:read`. Il est en lecture seule et ne demande aucune confirmation. Les animes sont des films ou des séries signalés par `is_anime`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Tous les paramètres sont facultatifs.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `type` | `movie` ou `show`. Par défaut, les deux types. |
| `status` | `in_progress`, `up_to_date`, `completed`, `planned`, `on_hold` ou `dropped`. Par défaut, tous les statuts. |
| `anime` | Booléen. `true` conserve les animes et `false` les exclut. Par défaut, aucun filtre. |
| `revisiting` | Booléen. `true` conserve les œuvres avec un revisionnage en cours. Par défaut, aucun filtre. `false` est transmis à Refract et son effet exact reste à vérifier avec un compte authentifié. |
| `limit` | Facultatif, entier de 1 à 200 ; 50 par défaut. Incompatible avec `sort_by`. |
| `cursor` | Curseur opaque facultatif renvoyé par `next_cursor` sur une page précédente. Active une seule page. |
| `sort_by` | `title`, `year`, `added_at` ou `updated_at`. Par défaut, l’ordre de Refract est conservé. |
| `sort_order` | `asc` ou `desc`. Requiert `sort_by`. Si ce dernier est fourni seul, le sens vaut `asc`. |

Les booléens sont transmis à Refract sous forme de chaînes `true` ou `false`. Sans `sort_by`, l’outil renvoie une seule page sous la forme `{ data, next_cursor, has_more }`, de 50 entrées au plus par défaut, même quand `data` est vide. Avec `sort_by`, il suit toutes les pages avec les mêmes filtres et demande jusqu’à 200 entrées par page. Passez `next_cursor` à l’appel suivant pour continuer avec les mêmes filtres. Le tri local est indisponible en pagination explicite, car il ne pourrait pas ordonner globalement les pages. En lecture complète, le tri demandé est appliqué à l’ensemble et conserve l’ordre initial en cas d’égalité. Les titres localisés sont comparés selon les règles françaises sans distinction de casse ni d’accents. Les années sont triées numériquement et les dates UTC tiennent compte de leurs fractions de seconde. Les valeurs nulles figurent en dernier dans les deux sens.

Après l’initialisation MCP, cet exemple filtre les séries non animées et demande une page.

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "get_library",
    "arguments": { "type": "show", "anime": false, "limit": 50 }
  }
}
```

Le résultat fournit `structuredContent` et une copie JSON dans le contenu texte MCP. Une lecture complète renvoie `{ data }`. Une page renvoie `{ data, next_cursor, has_more }`. Chaque entrée reprend les champs de la bibliothèque Refract, dont `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `status`, `rewatch_count`, `added_at`, `updated_at`, `progress` et `revisit`. Le tableau est vide lorsqu’aucune entrée ne correspond. Cette pagination explicite permet de répartir la lecture entre plusieurs appels MCP soumis aux budgets par invocation.

Les erreurs sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Un jeton invalide peut produire `INVALID_TOKEN` et un scope manquant `INSUFFICIENT_SCOPE`. Sur `429 RATE_LIMITED`, le serveur attend `Retry-After` et réessaie une fois par page si le délai indiqué ne dépasse pas 60 secondes. Les erreurs `NETWORK_ERROR`, `REQUEST_CANCELLED` et `INVALID_RESPONSE` signalent une connexion impossible, une annulation ou une page invalide. Une erreur pendant la pagination ne renvoie pas de résultat partiel.

Le résultat d’un appel est limité par `MCP_MAX_RESULT_BYTES` (1 Mio par défaut). Une lecture complète ou triée d’une grande bibliothèque peut donner `MCP_RESULT_TOO_LARGE`. Utilisez alors `limit` et `cursor`, sans `sort_by`.

## Outil `get_library_entry`

Consultez le statut, la progression et la note personnelle d’un film, d’une série ou d’un anime de votre bibliothèque. L’outil est en lecture seule et s’exécute sans confirmation.

Le seul paramètre, `id`, est obligatoire et sans valeur par défaut. Utilisez le champ `ids.refract` de l’œuvre renvoyé par `search_library` ou `get_library`. Il doit compter de 1 à 64 caractères parmi les lettres ASCII, les chiffres, le tiret `-` et le tiret bas `_`.

Après l’initialisation MCP, cet exemple lit l’entrée d’une série animée dans les données simulées des tests. Remplacez `s_a` par l’identifiant d’une œuvre de votre bibliothèque.

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_library_entry",
    "arguments": { "id": "s_a" }
  }
}
```

Le résultat fournit `structuredContent.data` et une copie JSON dans le contenu texte MCP. L’objet reprend le `LibraryItem` de Refract, dont `status`, `progress` pour les séries et `revisit` pour le revisionnage. Il ajoute `rating`, un entier de 1 à 10 ou `null` si vous n’avez pas noté l’œuvre.

L’outil lit l’entrée via `GET /v1/library/{id}` avec le scope `library:read`. Pour obtenir la note, il appelle `GET /v1/ratings` avec le scope `ratings:read` et le filtre `target` correspondant au type de l’œuvre (`movie` ou `show`). Il suit les curseurs à raison de 200 notes au maximum par page jusqu’à trouver une correspondance dans `work.ids.refract` ou épuiser les pages. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Les erreurs Refract sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Une œuvre absente de la bibliothèque produit `404 NOT_FOUND`, un scope manquant peut produire `403 INSUFFICIENT_SCOPE` et un jeton invalide `401 INVALID_TOKEN`. Sur `429 RATE_LIMITED`, le serveur attend et réessaie une fois par requête si `Retry-After` indique un délai de 60 secondes au plus. `INVALID_RESPONSE` signale notamment un type ou un identifiant incohérent dans l’entrée, une pagination invalide ou une note correspondante hors du format attendu. Une erreur pendant la lecture des notes fait échouer l’appel MCP et aucun résultat partiel n’est renvoyé.

## Outil `get_watchlist`

Consultez les films, séries et animes au statut `planned` dans votre liste à voir. L’outil appelle `GET /v1/watchlist` avec le scope `library:read`. Il est en lecture seule et ne demande aucune confirmation. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Aucun paramètre n’est requis. Les filtres et la pagination sont facultatifs.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `type` | `movie` ou `show`. Par défaut, les deux types. |
| `anime` | Booléen. `true` conserve seulement les animes et `false` les exclut. Par défaut, les deux. |
| `limit` | Active une page ; entier de 1 à 200, 50 par défaut avec `cursor` seul. |
| `cursor` | Active une page ; curseur `next_cursor` de la page précédente. |

Après l’initialisation MCP, cet exemple lit les séries en excluant les animes via stdio ou Streamable HTTP.

```json
{
  "jsonrpc": "2.0",
  "id": 11,
  "method": "tools/call",
  "params": {
    "name": "get_watchlist",
    "arguments": { "type": "show", "anime": false, "limit": 50 }
  }
}
```

Le résultat fournit `structuredContent.data` et une copie de l’enveloppe dans le contenu texte JSON ; en lecture complète, elle vaut `{ data }`. Chaque entrée expose les champs documentés de `LibraryItem`, notamment `ids`, `type`, `is_anime`, `title`, `status`, `progress`, `revisit`, `added_at` et `updated_at`. L’ordre fourni par l’API est conservé. Sans correspondance, le résultat est `{"data":[]}`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Sans pagination explicite, le serveur demande jusqu’à 200 entrées par page et suit automatiquement les curseurs avec les mêmes filtres. Avec `limit` ou `cursor`, il renvoie `{ data, next_cursor, has_more }` ; recopiez le curseur avec les mêmes filtres, même pour une page vide. Un filtre inconnu ou mal typé entraîne une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec leur `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Un jeton invalide peut produire `401 INVALID_TOKEN`, un scope manquant `403 INSUFFICIENT_SCOPE`, et un curseur invalide `400 INVALID_CURSOR`. Une page ou une pagination incohérente produit `INVALID_RESPONSE`. Un problème de connexion produit `NETWORK_ERROR`. Une erreur sur une page ne renvoie aucun résultat partiel. [Erreurs Refract](https://getrefract.app/developers/errors)

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue une seule fois la même page si le délai indiqué est un entier d’au plus 60 secondes. Sinon, il renvoie l’erreur. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

## Outil `get_up_next`

Consultez les prochains épisodes de vos séries et animes, du visionnage le plus récent au plus ancien selon l’ordre fourni par Refract. L’outil appelle `GET /v1/up-next` avec le scope `history:read`. Cet appel en lecture seule s’exécute sans confirmation et sans modifier vos données. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Les paramètres facultatifs `limit` (1 à 50) et `cursor` activent une page `{ data, next_cursor, has_more }` ; si seul `cursor` est fourni, la limite vaut 20. Sans eux, la lecture complète reste active. Recopiez le curseur pour continuer, y compris si une page est vide. Après l’initialisation MCP, utilisez le même appel via stdio ou Streamable HTTP.

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "tools/call",
  "params": {
    "name": "get_up_next",
    "arguments": { "limit": 20 }
  }
}
```

Le résultat contient les entrées dans `structuredContent.data` et une copie de l’enveloppe dans le contenu texte JSON ; en lecture complète, elle vaut `{ data }`. Chaque entrée inclut la série dans `show`, son statut dans la bibliothèque dans `status`, la date du dernier visionnage dans `last_watched_at` et le prochain épisode dans `next_episode`. Refract inclut les séries `in_progress`, `up_to_date` ou en cours de revisionnage. Le champ `show.is_anime` identifie les animes. Un prochain épisode annoncé peut avoir `aired: false`. Si aucun épisode ne reste à regarder et qu’aucun nouveau n’est annoncé, `next_episode` vaut `null`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Le compteur `aired_episodes` exclut les épisodes spéciaux et se limite au périmètre du revisionnage lorsqu’il y en a un. `remaining_episodes` compte les épisodes diffusés qu’il reste à voir, les épisodes sautés étant comptés comme terminés. `revisit` décrit le revisionnage en cours lorsque le prochain épisode en fait partie et vaut `null` sinon. Si Refract ne renvoie aucune série ou anime à suivre, le résultat est `{"data":[]}`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

En lecture complète, le serveur demande 50 entrées par page et suit automatiquement `next_cursor` jusqu’à la dernière page. Un visionnage enregistré pendant la lecture peut faire remonter une série en tête et modifier l’ordre entre les pages. Relancez l’appel pour repartir de la première page. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Un paramètre inconnu déclenche une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE` et `400 INVALID_CURSOR`. Une page incohérente produit `INVALID_RESPONSE` et une erreur réseau produit `NETWORK_ERROR`. Un échec pendant la pagination invalide le résultat entier. [Erreurs Refract](https://getrefract.app/developers/errors)

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue la même requête une seule fois pour la page concernée si l’en-tête indique un délai entier d’au plus 60 secondes. Si le délai est absent, invalide ou supérieur à 60 secondes, ou si la reprise échoue, l’erreur est renvoyée. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

## Outil `get_calendar`

Consultez les épisodes de séries et d’animes via `GET /v1/calendar`, avec le scope `library:read`. Cette lecture ne nécessite aucune confirmation.

Tous les paramètres sont facultatifs. `start` est une date civile valide au format `YYYY-MM-DD`. Refract utilise par défaut le jour courant dans le fuseau du membre. `days` est un entier de 1 à 31 et vaut 7 par défaut. Les deux bornes de la fenêtre sont incluses.

Après l’initialisation MCP, cet exemple JSON-RPC demande le calendrier du 2 au 8 novembre 2026 via stdio ou Streamable HTTP. Passez un objet vide dans `arguments` pour utiliser les valeurs par défaut.

```json
{
  "jsonrpc": "2.0",
  "id": 14,
  "method": "tools/call",
  "params": {
    "name": "get_calendar",
    "arguments": { "start": "2026-11-02", "days": 7 }
  }
}
```

Le résultat structuré est `{ start, end, timezone, data }`, également fourni en texte JSON. Chaque entrée décrit la série (`show`, identifiants, titres et année), l’épisode (saison, numéro et identifiant TMDB éventuel), son nom, sa date et son heure éventuelle de diffusion, les indicateurs de début ou fin de saison et son état de visionnage. `data` contient uniquement les épisodes de séries et d’animes dans l’ordre fourni par Refract. Un calendrier vide renvoie `data: []` avec les bornes et le fuseau. La réponse tient sur une seule page.

Les arguments invalides produisent une erreur de validation MCP. `401 INVALID_TOKEN` signale un jeton Refract invalide et `403 INSUFFICIENT_SCOPE` un scope manquant. Les erreurs Refract sont signalées par `isError` avec leur `code` et, si disponibles, `request_id` et `retry_after_seconds`. Une réponse invalide produit `INVALID_RESPONSE`. Sur `429 RATE_LIMITED`, le serveur respecte `Retry-After` et rejoue la requête une seule fois si le délai est un entier d’au plus 60 secondes. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

La lecture réelle et les valeurs par défaut restent à vérifier avec un compte authentifié disposant de `library:read`.

## Outil `get_stats`

Consultez les statistiques générales de votre profil. L’outil appelle `GET /v1/stats` avec le scope `history:read`. Cette lecture est sans pagination et ne demande aucune confirmation. L’outil n’accepte aucun paramètre requis ou facultatif. Envoyez `arguments: {}` dans l’appel MCP. [Changelog Refract](https://getrefract.app/developers/changelog#2026-10-30) · [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Après l’initialisation MCP, utilisez le même appel sur stdio ou Streamable HTTP.

```json
{
  "jsonrpc": "2.0",
  "id": 12,
  "method": "tools/call",
  "params": {
    "name": "get_stats",
    "arguments": {}
  }
}
```

Le résultat fournit les agrégats calculés par Refract dans `structuredContent.data` et une copie de l’enveloppe `{ data }` dans le contenu texte JSON.

| Champ dans `data` | Signification |
| --- | --- |
| `watch_time` | Temps de visionnage en minutes, revisionnages compris et hors temps de jeu, au total (`total_minutes`) et par catégorie (`shows_minutes`, `anime_minutes`, `movies_minutes`). |
| `shows`, `anime` | Nombre de titres (`titles`) et d’épisodes vus (`episodes_watched`), respectivement pour les séries hors anime et les animes. |
| `movies.watched` | Nombre de films vus au moins une fois. |
| `streak` | Série de jours d’activité fournie par Refract dans le fuseau du membre. `current_days` donne la durée en cours (0 après une interruption), `longest_days` la meilleure durée et `active_today` indique si une activité a été comptée aujourd’hui. |
| `computed_at` | Date et heure du dernier calcul du temps de visionnage en UTC (RFC 3339), ou `null`. |
| `refreshing` | `true` si Refract comptabilise encore un changement récent. Relancez l’appel après environ une minute pour lire les chiffres actualisés. |

L’outil écarte le bloc `games` et les champs inconnus de la réponse Refract. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Un argument inconnu déclenche une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec leur `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE` et `429 RATE_LIMITED`. Une réponse qui ne respecte pas le schéma des champs retournés produit `INVALID_RESPONSE`. Un problème de connexion produit `NETWORK_ERROR`. [Erreurs Refract](https://getrefract.app/developers/errors)

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue la requête une seule fois si l’en-tête indique un délai entier d’au plus 60 secondes. Si le délai est absent, invalide ou supérieur à 60 secondes, ou si la reprise échoue, l’erreur est renvoyée. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

## Outil `get_analytics`

Calculez des analyses de consommation à partir des séances de films et des épisodes visionnés. L’outil lit uniquement `GET /v1/history/movies` et `GET /v1/history/episodes` avec le scope `history:read`. Il est en lecture seule, sans écriture ni confirmation. Les données sont regroupées localement, sans extrapoler un temps de visionnage. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Tous les paramètres sont facultatifs.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `from` | Premier jour civil inclus au format `YYYY-MM-DD`. Par défaut, aucune borne de début. |
| `to` | Dernier jour civil inclus au format `YYYY-MM-DD`. Par défaut, aucune borne de fin. `from` doit être antérieur ou égal à `to`. |
| `group_by` | `day`, `month` ou `year`. Par défaut, `month`. |
| `media_type` | `movie`, `show` ou `anime`. Par défaut, toutes les catégories. Un anime est identifié par `is_anime` et peut être un film ou une série. `movie` et `show` excluent les œuvres marquées anime. |

Après l’initialisation MCP, cet appel produit les analyses des 25 et 26 octobre 2026. Le même JSON-RPC fonctionne via stdio et Streamable HTTP.

```json
{
  "jsonrpc": "2.0",
  "id": 13,
  "method": "tools/call",
  "params": {
    "name": "get_analytics",
    "arguments": {
      "from": "2026-10-25",
      "to": "2026-10-26",
      "group_by": "day"
    }
  }
}
```

Le résultat est disponible dans `structuredContent.data` et dans le contenu texte JSON sous la forme `{ data: { group_by, totals, periods, undated } }`. `totals`, `undated` et chaque période contiennent `movie_first_watches`, `movie_rewatches` et `episode_first_watches`. Les périodes non vides sont triées chronologiquement selon le jour local de `watched_at`. Le champ `period` vaut `YYYY-MM-DD` avec `day`, `YYYY-MM` avec `month` et `YYYY` avec `year`. `undated` compte les séances dont la date est inconnue lorsque l’appel n’a aucune borne et ces entrées sont incluses dans `totals`. Une entrée sans date est ignorée lorsqu’une borne est fournie. Les revisionnages d’épisodes sont exclus des agrégats, y compris des totaux, car leur compteur Refract ne fournit pas de dates. Les réponses vides renvoient des valeurs à zéro et `periods: []`.

Le serveur demande jusqu’à 200 entrées par page et suit les curseurs. Des arguments invalides déclenchent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec leur `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Un scope manquant peut produire `403 INSUFFICIENT_SCOPE`. Une pagination incohérente ou un champ de réponse utilisé par l’outil et hors contrat produit `INVALID_RESPONSE`. Une erreur de lecture invalide le résultat entier. Sur `429 RATE_LIMITED`, le serveur respecte `Retry-After` et rejoue une fois la même page si le délai est un entier d’au plus 60 secondes. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)
