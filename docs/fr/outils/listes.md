# Listes

[English version](../../tools/lists.md)

Règles communes à tous les outils (résultats, approbations, pagination, reprises, erreurs) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`get_lists`](#outil-get_lists) · [`get_list_items`](#outil-get_list_items) · [`create_list`](#outil-create_list) · [`update_list`](#outil-update_list) · [`modify_list_items`](#outil-modify_list_items) · [`reorder_list`](#outil-reorder_list) · [`delete_list`](#outil-delete_list)

## Outil `get_lists`

Consultez vos listes et leurs informations, listes intelligentes comprises.

**Demandes possibles :** « Quelles listes ai-je ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `lists:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `limit` | non | entier de 1 à 10000, ramené à 200 | 50 |
| `cursor` | non | `next_cursor`, 1 à 512 caractères | première page |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_lists","arguments":{"limit":2}}}
```

**Résultat.** Une page. Chaque liste a `id`, `name`, `description`, `visibility`, `is_smart`, `item_count`, `url`, `created_at` et `updated_at`. `description` et `url` peuvent valoir `null`.

```json
{"data":[{"id":"list_weekend","name":"Weekend","description":null,"visibility":"private","is_smart":false,"item_count":2,"url":null,"created_at":"2026-10-01T10:00:00Z","updated_at":"2026-10-02T10:00:00Z"}],"next_cursor":null,"has_more":false}
```

**Propre à cet outil.** Gardez le même `limit` d’une page à l’autre. Un curseur invalide donne `INVALID_CURSOR`. Voir le [journal des modifications Refract](https://getrefract.app/developers/changelog#2026-10-29).

## Outil `get_list_items`

Consultez les films, séries et animes d’une liste, dans l’ordre de la liste.

**Demandes possibles :** « Que contient ma liste Weekend ? »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-only` | `lists:read` | jamais |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `id` de liste donné par `get_lists` | aucun |
| `limit` | non | entier de 1 à 10000, ramené à 200 | 50 |
| `cursor` | non | `next_cursor`, 1 à 512 caractères | première page |

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_list_items","arguments":{"id":"list_weekend"}}}
```

**Résultat.** Une page. Chaque entrée a `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `position`, `note` et `added_at`. Les identifiants externes, les titres, l’année et la note peuvent valoir `null`.

```json
{"data":[{"type":"movie","is_anime":false,"ids":{"refract":"m_a","tmdb":100,"imdb":null,"tvdb":null},"title":"Example Movie","original_title":null,"year":2024,"position":1,"note":null,"added_at":"2026-10-01T10:00:00Z"}],"next_cursor":null,"has_more":false}
```

**Propre à cet outil.** Les jeux sont écartés. Une liste qui n’est pas à vous ou n’existe pas donne `NOT_FOUND`. Une liste intelligente donne `SMART_LIST_UNSUPPORTED`.

## Outil `create_list`

Créez une liste vide.

**Demandes possibles :** « Crée une liste privée appelée Weekend. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` | `lists:write` | quand `visibility` vaut `public` ou `followers` |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `name` | oui | 1 à 200 caractères Unicode, unique parmi vos listes | aucun |
| `description` | non | 0 à 2000 caractères Unicode, ou `null` | aucune |
| `visibility` | non | `private`, `followers`, `public` | `private` (fixé par Refract) |
| `idempotency_key` | non | UUID | générée |

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_list","arguments":{"name":"Weekend","description":"Movies and series to watch","visibility":"followers"}}}
```

**Résultat.** `data` est la nouvelle liste. Son `id` est un identifiant de liste, pas d’œuvre.

```json
{"data":{"id":"list_weekend","name":"Weekend","description":"Movies and series to watch","visibility":"followers","is_smart":false,"item_count":0,"url":null,"created_at":"2026-10-01T10:00:00Z","updated_at":"2026-10-01T10:00:00Z"}}
```

**Propre à cet outil.**

- Le formulaire présente le nom, la description et le public.
- Un nom ou une description partagés qui contiennent le jeton Refract ou votre clé d’idempotence sont refusés avec `INVALID_LIST_METADATA`.
- Un nom déjà utilisé donne `CONFLICT` avec le `detail` `duplicate_list_name`.
- Les reprises suivent les [écritures idempotentes](./commun.md#écritures-idempotentes).

## Outil `update_list`

Modifiez le nom, la description ou la visibilité d’une liste.

**Demandes possibles :** « Renomme cette liste. » · « Rends ma liste Weekend visible à mes abonnés. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` ; `full` pour effacer la description | `lists:write` | pour un partage (`public`, `followers`) ou l’effacement de la description |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `id` de liste donné par `get_lists` | aucun |
| `name` | non | 1 à 200 caractères Unicode, unique | inchangé |
| `description` | non | 0 à 2000 caractères ; `null` l’efface | inchangée |
| `visibility` | non | `private`, `followers`, `public` | inchangée |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"update_list","arguments":{"id":"list_weekend","description":null,"visibility":"followers"}}}
```

**Résultat.** `data` est la liste mise à jour.

```json
{"data":{"id":"list_weekend","name":"Weekend","description":null,"visibility":"followers","is_smart":false,"item_count":2,"url":null,"created_at":"2026-10-01T10:00:00Z","updated_at":"2026-10-03T10:00:00Z"}}
```

**Propre à cet outil.**

- Les champs omis restent inchangés. Un appel avec seulement `id` envoie une modification vide.
- Le formulaire présente le nom actuel et les champs modifiés. Un partage rend le contenu existant visible à ce public.
- Avec `read-write`, `description: null` renvoie `MCP_ACCESS_DENIED`.
- Erreurs courantes : `NOT_FOUND`, `CONFLICT` (`duplicate_list_name`), `WRITE_REFUSED`, `INVALID_LIST_METADATA` (une valeur contient le jeton Refract).

## Outil `modify_list_items`

Ajoutez une œuvre à une liste, ou retirez-la.

**Demandes possibles :** « Ajoute ce film à ma liste Weekend. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` pour ajouter, `full` pour retirer | `lists:write` (facultatif pour le titre du formulaire : `library:read`) | toujours pour retirer ; pour ajouter quand la liste n’est pas vérifiée privée |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `id` de liste | aucun |
| `item_id` | oui | `ids.refract` de l’œuvre | aucun |
| `action` | oui | `add`, `remove` | aucun |

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"modify_list_items","arguments":{"id":"list_weekend","item_id":"m_a","action":"add"}}}
```

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"modify_list_items","arguments":{"id":"list_weekend","item_id":"m_a","action":"remove"}}}
```

**Résultat.** `add` renvoie l’entrée de liste. `remove` renvoie une confirmation, même si l’entrée était déjà absente.

```json
{"data":{"type":"movie","is_anime":false,"ids":{"refract":"m_a","tmdb":100,"imdb":null,"tvdb":null},"title":"Example Movie","original_title":null,"year":2024,"position":1,"note":null,"added_at":"2026-10-01T10:00:00Z"}}
```

```json
{"data":{"id":"list_weekend","item_id":"m_a","in_list":false}}
```

**Propre à cet outil.**

- Avant un ajout, le serveur cherche la liste dans les 5 premières pages de 200 listes. Une liste vérifiée privée est écrite directement. Une liste partagée, ou de visibilité inconnue, demande un accord. Une erreur de lecture arrête l’appel avant l’écriture.
- L’ajout place l’œuvre à la fin, ou garde sa position si elle y est déjà. La visibilité peut changer entre la vérification et l’écriture.
- Un ajout direct n’est rejoué après `429` que si la liste est toujours privée.
- Le retrait porte sur l’entrée de la liste seulement, pas sur votre bibliothèque.
- Erreurs courantes : `NOT_FOUND`, `CONFLICT` (`ITEM_ALREADY_IN_LIST`, une autre édition de l’œuvre y figure), `SMART_LIST_UNSUPPORTED`.

## Outil `reorder_list`

Fixez l’ordre complet d’une liste.

**Demandes possibles :** « Classe ma liste Weekend avec les séries d’abord. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` | `lists:write` | quand la liste n’est pas vérifiée privée, ou après un conflit d’ensemble périmé |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `id` de liste | aucun |
| `ids` | oui | 1 à 20000 `ids.refract` uniques : l’ensemble complet donné par `get_list_items`, dans le nouvel ordre | aucun |

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"reorder_list","arguments":{"id":"list_weekend","ids":["s_a","m_a"]}}}
```

**Résultat.** L’identifiant de liste et l’ordre envoyé.

```json
{"data":{"id":"list_weekend","ids":["s_a","m_a"]}}
```

**Propre à cet outil.**

- Lisez d’abord toutes les pages de `get_list_items`. Les identifiants de séances et de revisionnages ne conviennent pas. Les entrées que `get_list_items` ne montre pas (jeux) gardent leur ordre relatif après les œuvres.
- Le formulaire présente le nom de la liste, le nombre d’œuvres et les cinq premiers titres du nouvel ordre, cherchés dans 5 pages au plus de la liste.
- Après `CONFLICT` avec le `detail` `stale_item_set`, relisez la liste et reconstruisez l’ordre. Le serveur vérifie ensuite l’ensemble complet avant et après un nouvel accord, même pour une liste privée. Une différence donne `STALE_ITEM_SET` et rien n’est écrit. Une liste de plus de 128 pages donne `LIST_PAGE_LIMIT`. Une grande liste peut aussi dépasser les budgets d’appel.
- Ces vérifications ne sont pas atomiques avec l’écriture : Refract peut signaler un nouveau conflit.
- Les conflits sont mémorisés pour 256 listes au plus ; au-delà, toutes les listes passent par les vérifications renforcées jusqu’au redémarrage. Voir [la conservation des approbations](./commun.md#conservation-des-approbations).
- Après `429`, les gardes sont vérifiées de nouveau avant la seule reprise ; une liste devenue partagée n’est pas écrite.
- Autres erreurs : `SMART_LIST_UNSUPPORTED`, `WRITE_REFUSED`, `NOT_FOUND`.

## Outil `delete_list`

Supprimez une liste et toutes ses entrées.

**Demandes possibles :** « Supprime ma liste Weekend. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `full` | `lists:write` | toujours |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `id` de liste donné par `get_lists` | aucun |

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"delete_list","arguments":{"id":"list_weekend"}}}
```

**Résultat.** Le même résultat est renvoyé si la liste était déjà absente.

```json
{"data":{"id":"list_weekend","deleted":true}}
```

**Propre à cet outil.**

- Le formulaire présente le nom et le nombre d’entrées si la liste est trouvée dans les 5 premières pages de listes. Sinon il signale un nom non vérifié, même après une erreur de lecture Refract (seule une annulation arrête l’appel). Ce nombre peut changer avant la suppression.
- Les œuvres restent dans votre bibliothèque.
- Après une erreur, relancez et donnez un nouvel accord.
