# Listes

Comportements communs (approbations, résultats, reprises) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`get_lists`](#outil-get_lists) · [`get_list_items`](#outil-get_list_items) · [`create_list`](#outil-create_list) · [`update_list`](#outil-update_list) · [`modify_list_items`](#outil-modify_list_items) · [`reorder_list`](#outil-reorder_list) · [`delete_list`](#outil-delete_list)

## Outil `get_lists`

Consultez une page des métadonnées des listes du membre, y compris les listes intelligentes, avec `GET /v1/lists` et le scope `lists:read`. L’outil est en lecture seule. [Journal des modifications Refract](https://getrefract.app/developers/changelog#2026-10-29)

| Paramètre | Description |
| --- | --- |
| `limit` | Facultatif, entier de 1 à 10000, 50 par défaut. Le client plafonne la taille demandée à 200. |
| `cursor` | Facultatif, absent par défaut. Curseur opaque de 1 à 512 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. |

Chaque appel renvoie une seule page `{ data, next_cursor, has_more }` dans `structuredContent` et en JSON dans `content[0].text`. Chaque liste contient `id`, `name`, `description`, `visibility`, `is_smart`, `item_count`, `url`, `created_at` et `updated_at`. `description` et `url` peuvent valoir `null`. Si `has_more` vaut `true`, transmettez `next_cursor` tel quel à l’appel suivant avec la même limite, même si `data` est vide. En dernière page, `has_more` vaut `false` et `next_cursor` vaut `null`.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": { "name": "get_lists", "arguments": { "limit": 2 } }
}
```

Les arguments inconnus ou invalides produisent une erreur de validation MCP. Les erreurs Refract incluent `400 INVALID_CURSOR`, `401 INVALID_TOKEN` et `403 INSUFFICIENT_SCOPE`. L’outil renvoie `isError`, le `code` et, selon la réponse, `request_id` et `retry_after_seconds`. Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue une fois la même requête si le délai indiqué est un entier de 0 à 60 secondes. Une réponse de succès hors contrat donne `INVALID_RESPONSE`.

## Outil `get_list_items`

Consultez les films, séries et animes d’une liste personnalisée du membre avec `GET /v1/lists/{id}/items` et le scope `lists:read`. L’appel est en lecture seule et s’exécute sans confirmation. [Journal des modifications Refract](https://getrefract.app/developers/changelog#2026-10-29)

| Paramètre | Description |
| --- | --- |
| `id` | Requis, sans valeur par défaut. Utilisez le champ `id` de la liste renvoyée par [`get_lists`](#outil-get_lists). Il contient de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. |
| `limit` | Facultatif, entier de 1 à 10000, 50 par défaut. Le serveur plafonne la taille demandée à 200. |
| `cursor` | Facultatif, absent par défaut. Curseur opaque de 1 à 512 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. |

Chaque appel renvoie une seule page `{ data, next_cursor, has_more }` dans `structuredContent` et en JSON dans `content[0].text`. Les œuvres de `data` suivent l’ordre de la liste. Chaque entrée contient `type` (`movie` ou `show`), `is_anime`, les identifiants de l’œuvre (`ids.refract`, `ids.tmdb`, `ids.imdb` et `ids.tvdb`), `title`, `original_title`, `year`, `position`, `note` et `added_at` (date d’ajout UTC au format RFC 3339). Les identifiants externes, les titres, l’année et la note peuvent valoir `null`. L’outil ignore les types de média hors périmètre, dont les jeux, ainsi que les champs inconnus.

Si `has_more` vaut `true`, transmettez `next_cursor` tel quel dans `cursor`, avec le même `id` et la même limite, même si `data` est vide. En dernière page, `has_more` vaut `false` et `next_cursor` vaut `null`.

Remplacez `list_weekend` par l’identifiant de votre liste pour appeler l’outil via MCP.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": { "name": "get_list_items", "arguments": { "id": "list_weekend" } }
}
```

Les arguments inconnus ou invalides produisent une erreur de validation MCP. Refract renvoie notamment `400 INVALID_CURSOR` pour un curseur invalide, `401 INVALID_TOKEN` pour un jeton invalide, `403 INSUFFICIENT_SCOPE` si le scope manque, `404 NOT_FOUND` si la liste est introuvable pour le membre et `422 SMART_LIST_UNSUPPORTED` pour le contenu d’une liste intelligente.

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue une fois la même requête si le délai indiqué est un entier de 0 à 60 secondes. Les erreurs Refract signalent `isError` et fournissent un `code` ainsi que `request_id` et `retry_after_seconds` selon les données disponibles. Une réponse de succès hors contrat donne `INVALID_RESPONSE`.

## Outil `create_list`

Créez une liste personnalisée vide avec `POST /v1/lists` et le scope `lists:write`. Le nom doit être unique parmi vos listes. Les listes privées sont créées directement. Une visibilité `public` ou `followers` exige un accord explicite avant la création.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `name` | Requis, sans défaut, de 1 à 200 caractères Unicode. |
| `description` | Facultatif, absent par défaut, de 0 à 2000 caractères Unicode ou `null`. |
| `visibility` | Valeur facultative parmi `private`, `followers` et `public`. Refract utilise `private` par défaut. |
| `idempotency_key` | Facultatif, UUID. Une clé est générée si absent et conservée pour reprendre une opération identique au résultat incertain. |

Cet appel demande la création d’une liste visible par les abonnés. Le client MCP présente son nom, sa description si fournie et l’audience, puis recueille l’accord de l’utilisateur.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "create_list",
    "arguments": {
      "name": "Sélection du week-end",
      "description": "Films et séries à voir",
      "visibility": "followers"
    }
  }
}
```

Le succès `201 List` devient `{ data }` dans `structuredContent`, avec une copie JSON dans `content[0].text`. La liste contient `id`, `name`, `description`, `visibility`, `is_smart`, `item_count`, `url`, `created_at` et `updated_at`. `description` et `url` peuvent valoir `null`. Utilisez cet `id` comme identifiant de liste, distinct d’`ids.refract` d’une œuvre.

L’accord est lié aux paramètres de création et utilisable une seule fois. Le client gère l’approbation par formulaire sur MCP `2026-07-28` en stdio et HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE` pour une liste partagée. Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`.

Les arguments inconnus ou invalides produisent une erreur de validation MCP. Le nom ou la description d’une liste partagée contenant le jeton Refract configuré ou la clé d’idempotence fournie est refusé avec `INVALID_LIST_METADATA`. Les erreurs Refract signalent `isError` avec leur `code` et, si disponibles, `request_id` et `retry_after_seconds`. Un nom déjà utilisé produit `409 CONFLICT` avec le détail `duplicate_list_name`. Une première tentative encore en cours peut produire `409 IDEMPOTENCY_KEY_IN_USE`, et la réutilisation d’une clé avec des paramètres différents peut produire `422 IDEMPOTENCY_KEY_MISMATCH`. Un succès hors contrat produit `INVALID_RESPONSE`.

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue une fois la même requête avec le même corps et la même clé si le délai est un entier de 0 à 60 secondes. Refract conserve les clés 24 h. Pour une reprise manuelle, fournissez et conservez `idempotency_key` dès le premier appel, puis réutilisez cette clé uniquement avec les mêmes paramètres. Un nouvel appel sans clé utilise une nouvelle clé après un succès ou un refus certain. Les erreurs après envoi susceptibles de masquer une écriture comportent `uncertain: true` avec le code Refract et le `request_id` disponibles. Dans le même processus, un appel identique sans clé reprend la clé générée pendant 24 h ; un appel identique concurrent est refusé avec `OPERATION_IN_PROGRESS`. Un succès ou un premier refus certain libère la place. Le registre conserve au plus 256 opérations actives ou incertaines : `IDEMPOTENCY_CAPACITY_REACHED` bloque les nouvelles opérations sans clé. Après 24 h, `IDEMPOTENCY_WINDOW_EXPIRED` bloque la reprise automatique ; vérifiez la liste réellement créée avant toute nouvelle écriture. Le registre est perdu au redémarrage : pour pouvoir reprendre après redémarrage, fournissez et conservez votre propre UUID dès le premier appel, et réutilisez-le seulement pour le même corps dans la fenêtre Refract. Après expiration ou si la capacité est atteinte, vérifiez l’état réel avant d’utiliser un UUID personnel pour une nouvelle écriture. Une création partagée exige une nouvelle approbation à chaque appel. Si le transport perd la réponse après sa remise par le serveur, celui-ci ne peut pas savoir que le client ne l’a pas reçue : utilisez une clé personnelle pour couvrir aussi ce cas. La création réelle, les visibilités, les conflits et le rejeu restent à vérifier avec un compte authentifié.

## Outil `update_list`

Modifiez le nom, la description ou la visibilité d’une liste avec `PATCH /v1/lists/{id}` et le scope `lists:write`. Passer la visibilité à `public` ou `followers`, ou effacer la description avec `null`, exige un accord explicite. Les autres modifications s’exécutent directement. Les champs omis restent inchangés. Un appel avec seulement `id` envoie un objet JSON vide. Le `PATCH` s’effectue sans clé d’idempotence.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `id` | Requis. Identifiant `id` de la liste renvoyé par `get_lists`, de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. |
| `name` | Facultatif, sans défaut. De 1 à 200 caractères Unicode. Le nom doit être unique parmi vos listes. |
| `description` | Facultative, sans défaut. Chaîne de 0 à 2000 caractères Unicode, ou `null` pour effacer la description. |
| `visibility` | Facultative, sans défaut. Choisissez `private` pour vous seul, `followers` pour vos abonnés ou `public` pour tout le monde. |

Cet appel demande d’effacer la description et de rendre la liste visible aux abonnés.

```json
{
  "jsonrpc": "2.0",
  "id": 26,
  "method": "tools/call",
  "params": {
    "name": "update_list",
    "arguments": { "id": "list_weekend", "description": null, "visibility": "followers" }
  }
}
```

Le résultat `{ data: List }` figure dans `structuredContent` et dans le contenu texte JSON. La liste mise à jour contient `id`, `name`, `description`, `visibility`, `is_smart`, `item_count`, `url`, `created_at` et `updated_at`.

Le formulaire présente le nom actuel de la liste (ou signale qu’il n’est pas vérifié), les champs modifiés et indique que le partage rend le contenu existant visible à l’audience choisie. L’approbation est liée à la liste et aux paramètres exacts, et s’utilise une seule fois. Le client gère l’échange sur MCP `2026-07-28` en stdio et HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE` quand l’action exige un accord. Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`. Les valeurs destinées au formulaire qui contiennent le jeton Refract configuré sont refusées avec `INVALID_LIST_METADATA`.

Les arguments inconnus ou invalides donnent une erreur de validation MCP. Les erreurs Refract donnent `isError` avec `code` et, si disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT` avec `detail: duplicate_list_name`, et `422 WRITE_REFUSED`. Un statut de succès autre que `200`, une liste invalide ou un identifiant différent de la cible donne `INVALID_RESPONSE`. Sur `429 RATE_LIMITED`, le serveur respecte `Retry-After` et rejoue une fois la même requête si le délai est un entier de 0 à 60 secondes.

Les tests stdio et HTTP utilisent Refract simulée. La modification réelle, l’unicité des noms et les effets de visibilité restent à vérifier avec un compte authentifié disposant de `lists:write`.

## Outil `modify_list_items`

Ajoutez un film, une série ou un anime à une liste personnalisée, ou retirez son entrée et sa position. Le scope requis est `lists:write`. Les routes sont `PUT /v1/lists/{id}/items/{item_id}` et `DELETE /v1/lists/{id}/items/{item_id}`, sans corps. Le retrait s’applique à l’entrée de la liste.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `id` | Requis. Identifiant de liste renvoyé par `get_lists`. |
| `item_id` | Requis. `ids.refract` de l’œuvre, distinct de l’identifiant de liste. |
| `action` | Requis : `add` ou `remove`. |

Les deux identifiants comportent de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. Les arguments supplémentaires sont refusés. Après initialisation MCP, envoyez par exemple cet appel en stdio ou Streamable HTTP.

```json
{"jsonrpc":"2.0","id":24,"method":"tools/call","params":{"name":"modify_list_items","arguments":{"id":"list_weekend","item_id":"m_a","action":"add"}}}
```

Le serveur consulte jusqu’à cinq pages de 200 listes avant l’ajout. Le scope `lists:write` inclut `lists:read`. L’ajout à une liste dont la visibilité `private` a pu être vérifiée s’exécute directement. Une liste visible par les abonnés ou le public, ou dont la visibilité reste inconnue au terme de la lecture, exige une approbation par le client MCP. Une erreur de l’API lors de la lecture est renvoyée avant l’écriture. Refract n’expose aucun prérequis conditionnel de visibilité sur le `PUT`. La visibilité peut donc changer entre la vérification et l’écriture. Le résultat `{ data: ListItem }` figure dans `structuredContent` et dans le texte JSON. `ListItem` contient `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `position`, `note` et `added_at`. Les succès `201` et `200` sont acceptés. [Scopes Refract](https://getrefract.app/developers/authentication#scopes) · [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Pour retirer l’entrée, envoyez cet appel. Le serveur demande au client MCP de présenter l’aperçu et de recueillir l’accord de l’utilisateur.

```json
{"jsonrpc":"2.0","id":25,"method":"tools/call","params":{"name":"modify_list_items","arguments":{"id":"list_weekend","item_id":"m_a","action":"remove"}}}
```

L’aperçu identifie la liste et l’œuvre et indique l’effet de l’écriture. L’accord porte sur l’action et cette paire précise. Le client gère l’échange d’approbation par formulaire sur MCP `2026-07-28` en stdio et HTTP, ou par élicitation en stdio 2025 avec un client compatible. Les champs `confirm` et `confirmation_id` déclenchent une erreur de validation. Les actions exigeant un accord sont refusées sur HTTP 2025 sans état.

Le retrait accepte `204` sans corps, y compris si l’entrée est déjà absente, et renvoie `{ data: { id, item_id, in_list: false } }`. Chaque approbation est à usage unique, consommée avant l’écriture, valable 10 minutes et limitée à 256 demandes en attente par outil. Après une erreur ou une expiration, relancez l’appel pour demander une nouvelle approbation.

Une approbation refusée, invalide, expirée ou rejouée produit `INVALID_CONFIRMATION` sans écriture. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE` pour une action qui exige un formulaire. Les erreurs Refract sont restituées avec `isError`, `code` et, si disponibles, `request_id` et `retry_after_seconds`. Les erreurs courantes incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT` (le détail sûr `ITEM_ALREADY_IN_LIST` est conservé), `422 SMART_LIST_UNSUPPORTED` pour les listes intelligentes et `429 RATE_LIMITED`. Les réponses de succès hors contrat produisent `INVALID_RESPONSE`. Sur `429`, le serveur respecte `Retry-After` et rejoue une seule fois la même requête pour un délai entier de 0 à 60 secondes. Pour un ajout direct, il vérifie à nouveau que la liste est privée avant de rejouer le `PUT`. Si cette visibilité ne se confirme plus, le `429` initial est renvoyé et un nouvel appel peut demander l’approbation nécessaire.

Les tests stdio et HTTP vérifient les ajouts, les retraits confirmés et les erreurs avec Refract simulée. L’ajout, le retrait et les effets sur une liste réelle restent à vérifier avec un compte authentifié disposant de `lists:write`.

Le formulaire présente le titre de l’œuvre et le nom de la liste. Quand une de ces lectures échoue pour cause d’absence ou de scope manquant, il le signale.

## Outil `reorder_list`

`reorder_list` réordonne les films, séries et animes d’une liste personnalisée via `PUT /v1/lists/{id}/order`, scope `lists:write`. Appelez d’abord `get_list_items` (`lists:read`) en suivant toutes ses pages, puis transmettez l’ensemble complet des titres dans l’ordre souhaité.

| Paramètre | Requis | Valeur |
| --- | --- | --- |
| `id` | Oui | Identifiant `id` de liste obtenu par `get_lists`. |
| `ids` | Oui | De 1 à 20 000 `ids.refract` des œuvres, uniques et dans le nouvel ordre. |

Aucune valeur par défaut. Les identifiants ont 1 à 64 caractères ASCII alphanumériques, `_` ou `-`. Les paramètres supplémentaires sont refusés. Les identifiants de séances ou de revisionnages ne conviennent pas.

Cet appel place `s_z` avant `m_a`.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"reorder_list","arguments":{"id":"list_weekend","ids":["s_z","m_a"]}}}
```

Le serveur transmet les identifiants dans l’ordre fourni. Après le succès Refract `204` sans corps, le texte JSON et `structuredContent` contiennent `{"data":{"id":"list_weekend","ids":["s_z","m_a"]}}`.

La réorganisation est immédiate. Les titres non exposés par `/items` gardent leur ordre relatif après les autres. Une liste vérifiée privée est réorganisée directement ; si elle est publique, visible des abonnés ou de visibilité indéterminée, un formulaire MCP présente la liste, le nombre de titres et l’audience possible. L’accord porte sur l’identifiant et l’ordre exact, et ne peut servir qu’une fois. Un client HTTP legacy sans état ne peut pas confirmer et reçoit `CONFIRMATION_UNAVAILABLE`.

Après `409 CONFLICT` avec le détail `stale_item_set`, relisez `get_list_items` et reconstruisez l’ordre. Le serveur vérifie toutes les pages avant de demander une nouvelle confirmation, même pour une liste privée, puis les relit après l’accord. Si l’ensemble diffère, `STALE_ITEM_SET` est retourné sans écriture. Les curseurs répétés, réponses invalides et plus de 128 pages interrompent la vérification. Les budgets de requêtes, de temps et de taille s’appliquent : une grande liste peut dépasser ces limites, auquel cas aucune écriture de reprise ne part. Ces lectures ne sont pas atomiques avec le PUT ; une modification concurrente reste possible et Refract peut renvoyer un nouveau conflit.

Les conflits sont conservés en mémoire par fabrique de serveur, au maximum pour 256 listes ; en cas de saturation, toutes les listes passent par les vérifications renforcées jusqu’au redémarrage. Un redémarrage efface cet historique : relisez toujours les titres après un conflit. Sur `429`, le serveur respecte `Retry-After` (0 à 60 secondes), puis vérifie à nouveau les gardes applicables avant une seule reprise ; une liste devenue partagée empêche la reprise directe. Les listes intelligentes renvoient `422 SMART_LIST_UNSUPPORTED`. Les autres erreurs courantes incluent `WRITE_REFUSED`, `NOT_FOUND` et `INSUFFICIENT_SCOPE`. Les erreurs Refract conservent leur code et le `request_id` disponible.

Les tests MCP stdio et HTTP utilisent des réponses simulées, notamment 20 000 titres réellement transmis, les doublons, `204`, `429`, les conflits et les succès hors contrat. L’ordre réel, les modifications concurrentes, les titres non exposés et les listes intelligentes restent à vérifier avec un compte authentifié autorisé.

Le formulaire présente le nom de la liste et les cinq premiers titres du nouvel ordre. Les titres sont cherchés dans cinq pages au plus de la liste (`lists:read`). Un titre non trouvé est signalé comme non vérifié.

## Outil `delete_list`

Supprime une liste et toutes ses entrées via `DELETE /v1/lists/{id}`, avec le scope `lists:write`. Le serveur demande au client MCP de présenter l’aperçu et de recueillir l’accord explicite de l’utilisateur avant la suppression.

| Paramètre | Requis | Valeur et défaut |
| --- | --- | --- |
| `id` | Oui | Identifiant de liste renvoyé par `get_lists`, 1 à 64 caractères parmi lettres ASCII, chiffres, `_` et `-`. |

Cet appel demande l’approbation de la suppression.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"delete_list","arguments":{"id":"list_weekend"}}}
```

L’aperçu indique que toutes les entrées seront supprimées. Il présente le nom et le nombre d’entrées lorsqu’ils sont trouvés dans les cinq premières pages de `GET /v1/lists`. Sinon il signale que le nom n’est pas vérifié. Le nombre affiché peut évoluer avant la suppression. Le client gère l’approbation par formulaire sur MCP `2026-07-28` en stdio et HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Les anciens champs `confirm` et `confirmation_id` sont refusés.

Le succès `204` sans corps, y compris si la liste est déjà absente, renvoie `{ data: { id, deleted: true } }` dans `structuredContent` et une copie JSON dans le contenu texte MCP.

L’approbation est liée à cette liste et consommée avant l’écriture. Elle expire après dix minutes. L’outil conserve au plus 256 demandes et évince la plus ancienne lorsque ce plafond est atteint. Sans stockage facultatif, les reprises HTTP doivent atteindre le même processus. Après erreur, expiration ou éviction, relancez l’appel pour demander une nouvelle approbation.

Une approbation refusée, expirée, réutilisée ou liée à une autre liste donne `INVALID_CONFIRMATION`. Les erreurs Refract, notamment `INVALID_TOKEN`, `INSUFFICIENT_SCOPE`, `NOT_FOUND` ou `WRITE_REFUSED`, conservent leur code et le `request_id` disponible. Sur `429`, l’outil rejoue la même requête une seule fois si `Retry-After` indique un entier de 0 à 60 secondes. Un succès autre que `204` produit `INVALID_RESPONSE`.

Les tests stdio et HTTP utilisent Refract simulée. La suppression réelle, ses effets sur toutes les entrées et le cas déjà absent restent à vérifier avec un compte authentifié disposant de `lists:write` et un accord explicite.
