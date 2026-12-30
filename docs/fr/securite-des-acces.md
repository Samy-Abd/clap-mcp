# Sécurité des accès

[English version](../access-security.md)

Une instance agit pour **un seul compte Refract**. Tout client autorisé utilise ce compte. Voir aussi le [modèle de menace](politique-de-securite.md).

## Profils

| Profil | Accès |
| --- | --- |
| `read-only` | Défaut. Consultation, synchronisation et analyses. La recherche par identifiant externe est refusée. |
| `read-write` | Ajoute les écritures. Les outils de suppression sont masqués. Les retraits par `set_watchlist` ou `modify_list_items` et l’effacement d’une description par `update_list` sont refusés. |
| `full` | Tous les outils. Les actions soumises à approbation la demandent toujours. |

`export_data` suit `MCP_EXPORT_DATASETS`. Sans cette variable, seul `full` l’expose.

Un outil hors profil est masqué et son appel direct échoue. Une action refusée dans un outil visible renvoie `MCP_ACCESS_DENIED`. Les profils ne donnent aucun scope : Refract applique ceux de son jeton. Actions soumises à accord : [approbations](outils/commun.md#approbations).

## Scopes recommandés par profil

Un scope `:write` inclut le `:read` correspondant. Retirez les scopes des domaines que vous n’utilisez pas.

| Profil | Scopes Refract |
| --- | --- |
| `read-only` | `library:read`, `history:read`, `ratings:read`, `lists:read` |
| `read-write` | `library:write`, `history:write`, `ratings:write`, `lists:write` |
| `full` | `library:write`, `history:write`, `ratings:write`, `lists:write` |

| Jeu exporté | Scope |
| --- | --- |
| `library`, `watchlist` | `library:read` |
| `history` | `history:read` |
| `ratings` | `ratings:read` |
| `lists`, `list_items` | `lists:read` |

## Scopes Refract

| Scope | Outils |
| --- | --- |
| `library:read` | `search_library`, `get_library`, `get_library_entry`, `get_watchlist`, `get_calendar`, `get_changes`, titres des formulaires |
| `library:write` | `set_status`, `set_watchlist`, `remove_from_library` |
| `history:read` | `get_history`, `get_up_next`, `get_stats`, `get_analytics` |
| `history:write` | `log_watch`, `remove_watch`, `remove_from_library` |
| `ratings:read` | `get_library_entry`, `get_ratings` |
| `ratings:write` | `set_rating`, `remove_rating`, `remove_from_library` |
| `lists:read` | `get_lists`, `get_list_items` |
| `lists:write` | `create_list`, `update_list`, `modify_list_items`, `reorder_list`, `delete_list` |

[Authentification Refract](https://getrefract.app/developers/authentication)

## Accès des clients HTTP

Trois méthodes, qui peuvent se combiner. Le client envoie `Authorization: Bearer <token>` à chaque requête.

### Jeton unique

`MCP_HTTP_TOKEN` suit `MCP_TOOL_PROFILE` et `MCP_EXPORT_DATASETS`. Générez-le ainsi :

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

`MCP_HTTP_TOKEN_EXPIRES_AT` fixe son expiration. Après cette date, il reçoit `401`. Changer le jeton demande un redémarrage.

### Fichier de clients

Chaque client a son jeton, son profil et son nom dans l’audit. Le fichier ne contient que des empreintes SHA-256.

```sh
node bin/clap-mcp.js token
```

La commande affiche le jeton une seule fois et son `token_sha256`. Remettez le jeton au client, inscrivez l’empreinte dans le fichier. Modèle : [clients.example.json](../../examples/clients.example.json).

| Champ | Règle |
| --- | --- |
| `name` | Requis, unique, 1 à 64 caractères parmi lettres ASCII, chiffres, `.`, `_`, `-`. `default` est réservé. |
| `token_sha256` | Requis, unique, 64 caractères hexadécimaux en minuscules. Ce ne peut pas être l’empreinte de `MCP_HTTP_TOKEN` ni d’un secret Refract. |
| `profile` | Requis : `read-only`, `read-write` ou `full`. |
| `export_datasets` | Facultatif, liste de jeux. Absent : un client `full` suit `MCP_EXPORT_DATASETS` (tous si la variable est absente), les autres n’exportent rien. `[]` désactive l’export. |
| `expires_at` | Facultatif, date RFC 3339 avec secondes et fuseau. |

Limites : 100 clients, 64 Kio. Aucun autre champ n’est accepté. `MCP_TOOL_PROFILE` ne s’applique pas à ces clients.

Le fichier est relu à chaque requête. Retirer une entrée ou avancer son `expires_at` révoque l’accès dès la requête suivante, sans redémarrage. Un appel déjà en cours se termine. Si le fichier devient absent ou invalide, **tous** ses clients sont refusés et `mcp_http_clients_file_invalid` est écrit sur stderr. Au démarrage, un fichier invalide empêche le serveur de démarrer. Remplacez le fichier en une fois (écriture à côté, puis renommage).

### OAuth entrant

Le serveur valide des JWT émis par votre fournisseur. Il n’émet aucun jeton. Réglez les trois variables `MCP_OAUTH_ISSUER`, `MCP_OAUTH_RESOURCE` et `MCP_OAUTH_ALLOWED_SUBJECTS`.

- Découverte : `/.well-known/oauth-authorization-server`, puis `/.well-known/openid-configuration` de l’émetteur. Le champ `issuer` doit être identique à la variable.
- Jeton : signature asymétrique, `iss`, `aud` égal à `MCP_OAUTH_RESOURCE`, `exp` et `sub` requis, 8192 caractères au plus, 5 secondes de tolérance d’horloge.
- `sub` doit figurer dans la liste autorisée.
- Scopes, dans `scope` ou `scp` : `clap:read` (`read-only`), `clap:write` (`read-write`), `clap:full` (`full`). Le plus large l’emporte.
- Seul le scope `clap:full` donne accès à l’export, dans la limite de `MCP_EXPORT_DATASETS`.

Le serveur publie ses métadonnées de ressource protégée sous `/.well-known/oauth-protected-resource` (et `/.well-known/oauth-protected-resource/mcp`), sans authentification.

| Réponse | Cause |
| --- | --- |
| `401` | Jeton absent, invalide ou expiré. |
| `403` | `sub` non autorisé, ou aucun scope `clap:*`. |
| `503` | Émetteur ou clés injoignables. |

### Refus répétés

Après cinq refus par adresse de connexion directe en une minute, les tentatives invalides suivantes reçoivent `429` avec `Retry-After`. Un jeton valide reste accepté. Les en-têtes de proxy sont ignorés : derrière un proxy, les clients peuvent partager le même compteur. Ce compteur est borné et propre au processus ; ajoutez les protections du proxy. Les événements `mcp_http_auth_failure` ne contiennent ni jeton ni adresse.

## OAuth vers Refract

Ce mode remplace `REFRACT_TOKEN`. Le serveur ne réalise pas l’autorisation initiale : obtenez vous-même le jeton de rafraîchissement, puis réglez :

```text
REFRACT_OAUTH_CLIENT_ID=<client-id>
REFRACT_OAUTH_REFRESH_TOKEN=<initial-refresh-token>
REFRACT_OAUTH_CLIENT_SECRET=<optional>
REFRACT_OAUTH_STATE_DIR=<absolute-persistent-path>
```

Le point de terminaison OAuth de Refract prend en charge `client_secret_post`. Lorsqu’un secret client est configuré, Clap envoie `client_id` et `client_secret` dans le corps de la requête au format `application/x-www-form-urlencoded`.

Le jeton de rafraîchissement peut changer à chaque renouvellement. Le serveur enregistre le nouveau dans `refract-oauth.json`, chiffré en AES-256-GCM avec une clé dérivée du jeton **initial** et de l’identifiant client. Gardez donc la même valeur de `REFRACT_OAUTH_REFRESH_TOKEN` après le premier démarrage.

Le dossier d’état doit :

- persister entre les redémarrages. Sans cela, le serveur repart du jeton initial, déjà consommé, et il faut réautoriser ;
- être réservé à son propriétaire (`0700`, contrôlé hors Windows) et accessible en écriture ;
- être partagé seulement entre processus de confiance avec la même configuration. Un verrou `refract-oauth.lock` évite les renouvellements simultanés. S’il reste après un arrêt brutal, arrêtez tous les serveurs puis supprimez ce dossier.

### Réautorisation

Quand Refract répond `invalid_grant`, les appels donnent `REFRACT_REAUTH_REQUIRED` :

1. Autorisez de nouveau l’application et obtenez un nouveau jeton de rafraîchissement.
2. Arrêtez le serveur.
3. Remplacez `REFRACT_OAUTH_REFRESH_TOKEN`.
4. Supprimez `refract-oauth.json` : il est chiffré avec l’ancienne valeur.
5. Redémarrez.

## Journal d’audit

Actif par défaut sur stdio et HTTP, sur stderr, une ligne JSON par appel : nom de l’outil (ou `unknown_tool`), date UTC, décision, issue, durée. S’ils sont disponibles et sûrs : opération (`add` ou `remove`), code d’erreur, `request_id`, identifiant cible et, en HTTP, `client` (`default` pour le jeton unique, le `name` du fichier, ou `oauth:` suivi de 12 caractères d’empreinte). Une réponse invalide peut ajouter `invalid_field`, sinon `shape`. Aucun autre argument, résultat, en-tête, jeton ou état d’approbation n’est journalisé. Les appels refusés, inconnus ou désactivés sont aussi journalisés. `MCP_AUDIT_LOG=false` coupe ces lignes.
