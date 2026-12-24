# Bibliothèque

[English version](../../tools/library.md)

Règles communes à tous les outils (résultats, approbations, reprises, erreurs) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`set_status`](#outil-set_status) · [`set_watchlist`](#outil-set_watchlist) · [`remove_from_library`](#outil-remove_from_library)

## Outil `set_status`

Ajoutez une œuvre à votre bibliothèque ou changez son statut.

**Demandes possibles :** « Mets cette série en pause. » · « Marque ce film comme terminé. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` | `library:write` | quand `completed` vise un film ou une œuvre de type inconnu |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `ids.refract` de l’œuvre | aucun |
| `status` | oui | `in_progress`, `up_to_date` (séries seulement), `completed`, `planned`, `on_hold`, `dropped` | aucun |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"set_status","arguments":{"id":"m_a","status":"planned"}}}
```

**Résultat.** `data` est l’entrée de bibliothèque mise à jour.

```json
{"data":{"type":"movie","ids":{"refract":"m_a"},"status":"planned"}}
```

**Propre à cet outil.**

- `planned` place l’œuvre dans la liste à voir. `completed` sur un film peut enregistrer son premier visionnage.
- Refract peut ensuite faire passer une série entre `in_progress`, `up_to_date` et `completed` au fil des sorties. Voir [les écritures Refract](https://getrefract.app/developers/writing).
- Avant `completed`, le serveur lit l’entrée de bibliothèque. Une série trouvée est modifiée directement. Un film, ou une œuvre absente, demande un accord. Le formulaire signale un titre non vérifié.
- Réappliquer le statut courant est sans effet.
- `up_to_date` sur un film est refusé (`WRITE_REFUSED`). Une modification concurrente donne `CONFLICT`. Une œuvre inconnue donne `NOT_FOUND`.

## Outil `set_watchlist`

Ajoutez une œuvre à la liste à voir, ou retirez une entrée `planned`.

**Demandes possibles :** « Ajoute Severance à ma liste à voir. » · « Retire ce film de ma liste à voir. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `read-write` pour ajouter, `full` pour retirer | `library:write` | jamais pour ajouter, toujours pour retirer |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `ids.refract` de l’œuvre | aucun |
| `action` | oui | `add`, `remove` | aucun |

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"set_watchlist","arguments":{"id":"m_a","action":"add"}}}
```

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"set_watchlist","arguments":{"id":"m_a","action":"remove"}}}
```

**Résultat.** `add` renvoie l’entrée de bibliothèque au statut `planned`, qu’elle soit créée ou déjà présente. `remove` renvoie une confirmation.

```json
{"data":{"type":"movie","ids":{"refract":"m_a"},"status":"planned"}}
```

```json
{"data":{"id":"m_a","action":"remove","on_watchlist":false}}
```

**Propre à cet outil.**

- Le retrait supprime l’entrée `planned` de la bibliothèque. Refract refuse si le statut est différent, ou si l’œuvre a une note, une critique ou un visionnage (`IN_LIBRARY`). Ajouter une œuvre qui a un autre statut donne aussi `IN_LIBRARY` : utilisez `set_status` si c’est voulu.
- Retirer une œuvre déjà absente réussit avec le même résultat.

## Outil `remove_from_library`

Retirez une œuvre et tout ce qui a été enregistré à son sujet. C’est irréversible.

**Demandes possibles :** « Supprime cette série et son historique de ma bibliothèque. »

| Profil minimal | Scopes Refract | Approbation |
| --- | --- | --- |
| `full` | `library:write`, `history:write`, `ratings:write` | toujours |

| Paramètre | Requis | Valeurs | Défaut |
| --- | --- | --- | --- |
| `id` | oui | `ids.refract` de l’œuvre | aucun |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"remove_from_library","arguments":{"id":"m_a"}}}
```

**Résultat.** Le même résultat est renvoyé si l’œuvre était déjà absente.

```json
{"data":{"id":"m_a","in_library":false}}
```

**Propre à cet outil.**

- Il efface le statut, tous les visionnages (épisodes et séances), la note et la critique. Voir [les suppressions dans Refract](https://getrefract.app/developers/writing#removing).
- Le formulaire affiche le titre, l’identifiant et ces effets. Si l’œuvre n’est pas dans la bibliothèque, il signale un titre non vérifié. Un scope manquant ou toute autre erreur de lecture arrête l’appel.
- Le serveur relit l’entrée après votre accord et avant une reprise. Si elle a changé, vous recevez `STALE_LIBRARY_ENTRY` : relancez pour obtenir un nouvel aperçu. Un changement de la seule note ou critique peut passer inaperçu, car la route de lecture ne les renvoie pas. Les lectures et la suppression sont des appels distincts à Refract.
- Après une erreur, relancez et donnez un nouvel accord.
