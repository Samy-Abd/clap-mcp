# Bibliothèque

Comportements communs (approbations, résultats, reprises) : [commun](./commun.md). Codes d’erreur : [dépannage](../depannage.md).

[`set_status`](#outil-set_status) · [`set_watchlist`](#outil-set_watchlist) · [`remove_from_library`](#outil-remove_from_library)

## Outil `set_status`

Ajoutez un film, une série ou un anime à votre bibliothèque ou modifiez son statut avec le scope `library:write`. Le statut `planned` place l’œuvre dans la liste à voir. Passer un film à `completed` peut enregistrer son premier visionnage. Refract peut ensuite faire évoluer automatiquement le statut d’une série entre `in_progress`, `up_to_date` et `completed` à mesure que des épisodes sortent. [Écritures Refract](https://getrefract.app/developers/writing)

| Paramètre | Valeurs et défaut |
| --- | --- |
| `id` | Requis, sans valeur par défaut. Utilisez `ids.refract` de l’œuvre. Il comporte de 1 à 64 lettres ASCII, chiffres, tirets ou tirets bas. |
| `status` | Requis, sans valeur par défaut. Valeurs possibles `in_progress`, `up_to_date`, `completed`, `planned`, `on_hold` et `dropped`. Le statut `up_to_date` est réservé aux séries. |

Après l’initialisation MCP, cet exemple place un film dans la liste à voir via stdio ou Streamable HTTP. Remplacez `m_a` par son identifiant Refract.

```json
{
  "jsonrpc": "2.0",
  "id": 9,
  "method": "tools/call",
  "params": {
    "name": "set_status",
    "arguments": { "id": "m_a", "status": "planned" }
  }
}
```

Pour `completed`, le serveur lit d’abord l’entrée de bibliothèque. Le statut d’une série identifiée est mis à jour directement. Pour un film, ou lorsque l’œuvre est absente de la bibliothèque et que son type reste inconnu, le client présente l’effet possible sur le premier visionnage et recueille un accord explicite. Le client gère cet échange sur MCP `2026-07-28` en stdio ou HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE` quand un accord est requis. Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`.

L’outil envoie `PUT /v1/library/{id}` avec le nouveau statut, sans clé d’idempotence. Réappliquer le statut courant est sans effet. Refract renvoie `201` à l’ajout et `200` à la modification ou si l’œuvre a déjà le statut demandé. Le résultat MCP contient l’entrée `LibraryItem` dans `structuredContent.data` et une copie de l’enveloppe `{ data }` dans le contenu texte JSON. L’entrée contient notamment les identifiants, le titre, le type, le statut, la progression et les informations de revisionnage. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Les paramètres invalides déclenchent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND` pour une œuvre introuvable, `409 CONFLICT` pour une modification concurrente et `422 WRITE_REFUSED`, par exemple pour `up_to_date` sur un film. Une réponse de succès incohérente produit `INVALID_RESPONSE`. [Erreurs Refract](https://getrefract.app/developers/errors)

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue la même requête une seule fois si l’en-tête indique un délai entier d’au plus 60 secondes. Si le délai est absent, invalide ou supérieur à 60 secondes, ou si la reprise échoue, l’erreur est renvoyée. Une erreur réseau produit `NETWORK_ERROR` et aucune reprise automatique. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

Le formulaire présente le titre lu dans la bibliothèque. Si l’œuvre est absente ou si le scope `library:read` manque, il signale que le titre n’est pas vérifié et l’accord reste exigé.

## Outil `set_watchlist`

Ajoutez un film, une série ou un anime à la liste à voir, ou retirez-en une entrée `planned`, avec le scope `library:write`. L’outil utilise `PUT /v1/watchlist/{id}` pour l’ajout et `DELETE /v1/watchlist/{id}` pour le retrait confirmé. Ces requêtes transmettent l’identifiant uniquement dans le chemin, sans corps.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `id` | Identifiant `ids.refract` requis, de 1 à 64 caractères parmi les lettres ASCII, les chiffres, les tirets `-` et les traits de soulignement `_`. Aucune valeur par défaut. |
| `action` | Action `add` ou `remove` requise. Aucune valeur par défaut. |

Après l’initialisation MCP, cet exemple ajoute l’œuvre utilisée dans les tests simulés. Remplacez `m_watchlist` par son identifiant Refract réel.

```json
{
  "jsonrpc": "2.0",
  "id": 15,
  "method": "tools/call",
  "params": {
    "name": "set_watchlist",
    "arguments": { "id": "m_watchlist", "action": "add" }
  }
}
```

Un ajout répond avec le `LibraryItem` JSON de Refract, au statut `planned`, après un succès `201` (création) ou `200` (entrée déjà présente). Le résultat MCP est `{ "data": LibraryItem }`, dans `structuredContent` et en copie JSON dans le contenu texte.

Pour retirer une œuvre, envoyez `remove`. Le serveur prépare l’aperçu et demande une approbation au client MCP avant d’appeler Refract.

```json
{
  "jsonrpc": "2.0",
  "id": 16,
  "method": "tools/call",
  "params": {
    "name": "set_watchlist",
    "arguments": { "id": "m_watchlist", "action": "remove" }
  }
}
```

Le client affiche le titre (ou la mention qu’il n’est pas vérifié), l’identifiant de l’œuvre et les effets du retrait, puis recueille l’accord de l’utilisateur dans son interface. Le retrait enlève l’entrée `planned` de la bibliothèque. Refract vérifie son état au moment du retrait et refuse si son statut est différent de `planned` ou si une note, une critique ou un visionnage est associé à l’œuvre. Le serveur lie l’approbation à cette cible et la consomme une seule fois.

Le retrait nécessite un client de confiance compatible avec l’élicitation par formulaire. En MCP `2026-07-28`, le client gère l’échange `input_required` sur stdio ou HTTP. En stdio avec un client MCP 2025 compatible, le SDK envoie une demande `elicitation/create`. Le transport HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Un client dépourvu de la capacité de formulaire ne peut pas confirmer. Le champ `confirm` dans les arguments de l’outil provoque une erreur de validation.

Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`. Relancez `remove` pour ouvrir une nouvelle demande. La demande expire au bout de dix minutes. Sans `MCP_APPROVAL_STATE_DIR`, elle est aussi perdue au redémarrage.

Refract répond `204` sans corps. Le serveur renvoie `{ "data": { "id": "m_watchlist", "action": "remove", "on_watchlist": false } }`, en contenu structuré et en texte JSON. Le retrait est idempotent, avec le même résultat pour une entrée déjà absente.

Les paramètres inconnus ou invalides provoquent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec leur `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Pour l’ajout, `409 IN_LIBRARY` indique une entrée avec un autre statut. Pour le retrait, `409 IN_LIBRARY` indique un autre statut ou une note, une critique ou un visionnage associé. Les autres erreurs courantes sont `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND` et `429 RATE_LIMITED`. Sur `429`, le serveur attend le délai indiqué par `Retry-After` et rejoue la même requête une seule fois si le délai est un entier d’au plus 60 secondes. Pour un délai supérieur ou invalide, il renvoie l’erreur. Une réponse de succès incohérente produit `INVALID_RESPONSE` et un problème de connexion `NETWORK_ERROR`.

L’ajout, le retrait confirmé, son idempotence et les refus `IN_LIBRARY` restent à vérifier avec un compte authentifié disposant de `library:write`.

## Outil `remove_from_library`

Retirez un film, une série ou un anime de votre bibliothèque Refract. Ce retrait efface de façon irréversible son statut, ses visionnages (y compris les épisodes vus et les séances), sa note et sa critique. Une fois le retrait confirmé, l’outil appelle `DELETE /v1/library/{id}` sans corps avec les trois scopes `library:write`, `history:write` et `ratings:write`. [Suppressions dans l’API Refract](https://getrefract.app/developers/writing#removing)

| Paramètre | Valeurs et défaut |
| --- | --- |
| `id` | Requis. `ids.refract` de l’œuvre, de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. |

Appelez l’outil pour demander l’approbation du retrait. Remplacez `m_remove` par le `ids.refract` de l’œuvre.

```json
{
  "jsonrpc": "2.0",
  "id": 18,
  "method": "tools/call",
  "params": {
    "name": "remove_from_library",
    "arguments": { "id": "m_remove" }
  }
}
```

Le serveur lit l’entrée de bibliothèque et affiche son titre s’il est disponible, ainsi que l’identifiant et les effets irréversibles. Le client recueille l’accord explicite en MCP `2026-07-28` sur stdio ou HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Les anciens champs `confirm` et `confirmation_id` sont refusés.

Le serveur vérifie de nouveau l’état observé avant le `DELETE`, puis avant une reprise après `429`. Si cet état a changé, `STALE_LIBRARY_ENTRY` impose de demander un nouvel aperçu. Une note modifiée seule ou une critique peut échapper à cette comparaison, car la route de lecture ne fournit pas ces champs. Les lectures et l’écriture sont des appels séparés à Refract. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Le `DELETE` Refract est idempotent. Il répond `204` sans corps, y compris si l’œuvre est déjà absente. L’outil renvoie alors `{ "data": { "id": "m_remove", "in_library": false } }` dans `structuredContent` et dans le texte JSON. Chaque approbation MCP est utilisable une seule fois et est consommée avant l’écriture.

L’aperçu expire après 10 minutes. Au-delà de 256 confirmations en attente, le plus ancien aperçu est évincé. Sans stockage facultatif, il reste en mémoire dans le processus qui l’a créé et disparaît au redémarrage. Demandez un nouvel aperçu et un nouvel accord explicite après une expiration ou une éviction, ainsi que pour réessayer après une erreur de suppression.

Les arguments inconnus ou invalides déclenchent une erreur de validation MCP. Une confirmation absente, invalide, expirée ou déjà utilisée donne `isError` et `code: "INVALID_CONFIRMATION"`. Les erreurs Refract donnent aussi `isError`, avec leur `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`, `422 WRITE_REFUSED` et `429 RATE_LIMITED`. Une réponse de succès hors contrat produit `INVALID_RESPONSE` et un problème de connexion produit `NETWORK_ERROR`. [Erreurs Refract](https://getrefract.app/developers/errors)

Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue le même `DELETE` une seule fois si l’en-tête indique un délai entier de 0 à 60 secondes. Si le délai est absent, invalide ou supérieur à 60 secondes, ou si la reprise échoue, l’erreur est renvoyée. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

La suppression et ses effets restent à vérifier avec un compte authentifié disposant des trois scopes d’écriture.
