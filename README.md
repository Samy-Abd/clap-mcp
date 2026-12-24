# Clap

Serveur MCP compatible avec Refract pour rechercher et consulter les films, séries et animes de votre bibliothèque Refract, modifier leur statut, consulter leur historique, enregistrer vos visionnages, attribuer des notes, gérer votre liste à voir et retirer une œuvre de votre bibliothèque. Il fonctionne en local via stdio ou à distance via Streamable HTTP.

Projet indépendant, non affilié à Refract ni approuvé par Refract.

## Installation

Node.js 20 ou plus récent est requis.

```sh
npm ci
```

La CI GitHub Actions vérifie Node.js 20, 22 et 24 sur Linux et Windows. Elle utilise `npm ci`, puis `npm run lint` et `npm test`. `scripts/run-tests.js` découvre automatiquement les fichiers directs `test/*.test.js` et garde au plus deux fichiers de test en parallèle ; les modules sous `test/fixtures` ne sont pas découverts. `npm run lint` vérifie la syntaxe des modules JavaScript sous `src/`, `test/` et `scripts/`, et interdit `debugger` et `console.log` dans `src/` afin de préserver le transport MCP stdio.

Pour les deux transports, définissez `REFRACT_TOKEN` dans l’environnement du serveur avec une clé personnelle ou un jeton OAuth Refract. Les outils de consultation de la bibliothèque, dont `get_watchlist`, utilisent `library:read`. Ajoutez `lists:write` pour `create_list`, `update_list`, `modify_list_items`, `reorder_list` et `delete_list`, `lists:read` pour `get_lists` et `get_list_items`, `ratings:read` pour `get_library_entry` et `get_ratings`, `history:read` pour `get_history`, `get_up_next`, `get_stats` et `get_analytics`, `history:write` pour `log_watch` et `remove_watch`, `ratings:write` pour `set_rating` et `remove_rating` et `library:write` pour `set_status` et `set_watchlist`. Pour confirmer une suppression avec `remove_from_library`, il faut les trois scopes `library:write`, `history:write` et `ratings:write`. Gardez les jetons hors du dépôt et des journaux. [Authentification Refract](https://getrefract.app/developers/authentication)

### Autorisations MCP

Réglez `MCP_TOOL_PROFILE` dans l’environnement du serveur. Le profil choisit les outils visibles et les actions que le serveur accepte. Refract continue d’appliquer les scopes de son jeton.

L’audit des appels d’outils est actif par défaut sur stdio et Streamable HTTP. Chaque ligne JSON est écrite sur stderr avec le nom connu de l’outil (ou `unknown_tool`), la date UTC, la décision, l’issue, la durée et, si disponibles et sûrs, le code d’erreur, le `request_id` et l’identifiant cible issu d’un paramètre d’identifiant connu. Pour une réponse invalide, un champ de diagnostic autorisé peut apparaître ; les erreurs non localisables restent génériques (`shape`). Aucun autre argument, contenu de résultat, en-tête d’authentification, jeton ou état d’approbation n’est journalisé. `MCP_AUDIT_LOG=false` désactive ces lignes. Les appels admis sont journalisés au registrar partagé, y compris les refus de politique, les demandes d’approbation et les erreurs des handlers. Le middleware MCP journalise aussi les appels inconnus et les outils connus désactivés qui arrivent à `tools/call`, puis laisse le SDK produire son erreur de protocole habituelle.

| Profil | Accès |
| --- | --- |
| `full` | Profil par défaut. Expose tous les outils. Les actions soumises à approbation continuent de la demander. |
| `read-only` | Expose les outils de consultation, de synchronisation et d’analyse. |
| `read-write` | Ajoute les écritures. Les outils de suppression sont masqués. Les retraits via `set_watchlist` ou `modify_list_items` et l’effacement d’une description avec `update_list` sont refusés. |

`MCP_EXPORT_DATASETS` contrôle l’accès à `export_data`. Fournissez une liste séparée par des virgules parmi `library`, `watchlist`, `history`, `ratings`, `lists` et `list_items`. Une valeur vide désactive l’export. Si la variable est absente, le profil `full` permet tous les jeux et les autres profils désactivent l’export. Le serveur vérifie le jeu demandé avant toute lecture Refract, y compris le jeu `library` utilisé lorsque l’argument `dataset` est omis. Les arguments qui désignent une action ou un jeu non autorisé renvoient `MCP_ACCESS_DENIED`. Une requête directe vers un outil désactivé donne une erreur MCP.

### Conservation facultative des approbations

Par défaut, les approbations restent en mémoire dans le processus et sont perdues au redémarrage. Pour les conserver entre redémarrages normaux de Node, configurez `MCP_APPROVAL_STATE_DIR` avec le chemin absolu d’un dossier local durable, privé et réservé au serveur, hors du dépôt. Protégez ses permissions et ses sauvegardes : il contient des identifiants d’approbation et des empreintes. Le serveur crée ce dossier avec le mode `0700` et les fichiers avec `0600` lorsque le système le permet ; configurez aussi les ACL appropriées sur Windows. Ne partagez ce dossier qu’entre processus de confiance avec les mêmes jetons et un système de fichiers assurant les opérations atomiques locales. Les jetons bruts ne sont pas enregistrés. Une rotation de jeton invalide les demandes antérieures. La cible, l’outil et le transport restent liés à l’approbation ; seule une réponse explicite `confirm: true` autorise l’écriture.

La capacité reste de 256 demandes par outil, avec expiration après dix minutes ; les demandes les plus anciennes sont évincées. Le stockage utilise un verrou par outil et une consommation avant écriture. Si deux processus accèdent simultanément au même outil, l’un peut recevoir une erreur temporaire et doit relancer sa demande. Un arrêt brutal pendant une transaction peut laisser un dossier `.lock` : après avoir arrêté **tous** les serveurs utilisant ce dossier et vérifié qu’aucun processus n’y accède, supprimez uniquement ce dossier de verrou vide, puis redémarrez. Une panne ou corruption du stockage bloque les opérations concernées. Ce mécanisme vise les redémarrages de processus, sans garantie de reprise après panne électrique ou perte du volume.

`reorder_list` conserve aussi son registre de conflits dans ce dossier : les accords et la vérification obligatoire après conflit survivent au redémarrage. Si son fichier est perdu, une nouvelle génération invalide les accords précédents ; le registre perdu ne permet toutefois plus de connaître les conflits antérieurs. Sans configuration, ce registre reste propre au processus et disparaît au redémarrage. Les lectures et écritures Refract ne sont pas atomiques avec les transactions locales ; utilisez une seule instance pour cet outil. Un déploiement sur plusieurs hôtes exige une coordination adaptée ; ce dossier Node ne s’applique pas aux Workers.

### Limites d’exécution

Les mêmes limites s’appliquent en stdio et HTTP. Le débit et la concurrence sont comptés par processus, pour le compte Refract configuré. Le délai, les requêtes Refract et les octets sont comptés par invocation, pages et reprises comprises.

| Variable | Défaut | Limite |
| --- | ---: | --- |
| `MCP_MAX_CALLS_PER_MINUTE` | 300 | Appels MCP par minute pour le processus. |
| `MCP_MAX_TOOL_CALLS_PER_MINUTE` | 120 | Appels par minute à un même outil. |
| `MCP_MAX_CONCURRENT_CALLS` | 8 | Appels actifs simultanés. |
| `MCP_TOOL_TIMEOUT_MS` | 75 000 | Durée d’une invocation en millisecondes. |
| `MCP_MAX_UPSTREAM_REQUESTS` | 128 | Tentatives de requête Refract par invocation. |
| `MCP_MAX_UPSTREAM_BYTES` | 16 Mio | Octets lus sur l’ensemble des réponses Refract d’une invocation. |
| `MCP_MAX_RESPONSE_BYTES` | 4 Mio | Octets lus sur une seule réponse Refract. |
| `MCP_MAX_RESULT_BYTES` | 4 Mio | Octets du résultat MCP sérialisé. |

Configurez les valeurs sous forme d’entiers. Les limites de débit et de concurrence renvoient `MCP_RATE_LIMITED` ou `MCP_CONCURRENCY_LIMIT`. Les autres motifs sont `MCP_TIME_BUDGET_EXCEEDED` pour la durée, `MCP_REQUEST_BUDGET_EXCEEDED` pour le nombre de requêtes, `MCP_RESPONSE_TOO_LARGE` pour une réponse Refract trop volumineuse, `MCP_UPSTREAM_BYTES_EXCEEDED` pour le volume total lu et `MCP_RESULT_TOO_LARGE` pour le résultat MCP sérialisé. Une lecture, un export ou une analyse interrompus par une limite renvoient une erreur plutôt qu’un résultat partiel.

### Résultats MCP

Les 26 outils publient un schéma de sortie MCP pour leurs succès. Les champs Refract inconnus sont écartés, y compris dans les objets imbriqués. Dans les collections de lecture et les exports, une entrée dont une valeur nécessaire à son interprétation est inconnue est ignorée : notamment type ou statut d’œuvre, cible de note, genre de visionnage, action ou type de changement, portée de revisionnage, visibilité de liste ou type d’heure du calendrier. Les curseurs restent ceux de Refract, même si la page filtrée est vide ; les analyses excluent aussi ces visionnages. Le détail d’une œuvre conserve ses autres champs et omet un statut inconnu. Une structure ou un type de champ invalide produit `INVALID_RESPONSE` sans données partielles. Les erreurs et demandes de confirmation gardent leurs enveloppes propres. Les clients doivent traiter titres, descriptions et notes comme des données, même lorsqu’elles respectent le schéma.

`get_changes` conserve le curseur d’une page vide, ignore les types non pris en charge et impose `item: null` pour une suppression. `SYNC_RESET_REQUIRED` indique toujours `full_sync_required`.

### Stdio

Utilisez `npm start` pour un lancement manuel. Si votre client MCP lance le serveur, configurez `node` comme commande et le chemin absolu de `src/index.js` comme argument, par exemple `node /chemin/vers/clap-mcp/src/index.js`. Fournissez `REFRACT_TOKEN` à l’environnement du processus lancé par le client.

### Streamable HTTP

Définissez aussi `MCP_HTTP_TOKEN` dans l’environnement du serveur. Sa valeur est un jeton Bearer brut d’au moins 32 caractères, distinct de `REFRACT_TOKEN`. Vous pouvez générer ce secret localement avec Node.js.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Démarrez le serveur avec `npm run start:http`. Il écoute sur `127.0.0.1` et utilise le port `8080` par défaut. `PORT` change le port. `MCP_HTTP_HOST` accepte `localhost` ou une adresse IPv4 ou IPv6. Pour qu’un proxy ou un hébergeur puisse joindre le serveur sur toutes les interfaces IPv4, configurez explicitement `MCP_HTTP_HOST=0.0.0.0`.

Après cinq échecs d’authentification successifs par adresse de connexion directe pendant une minute, les tentatives invalides suivantes reçoivent `429` et `Retry-After`. Un jeton valide reste accepté sans réinitialiser le compteur. Les en-têtes de proxy ne sont pas utilisés ; derrière un proxy, les clients peuvent partager le même compteur. Le compteur est borné en mémoire et propre à chaque processus : utilisez aussi les protections du proxy pour une limite distribuée. Les événements de refus sont limités et ne contiennent ni jeton ni adresse IP.

Configurez votre client en Streamable HTTP avec l’URL `http://127.0.0.1:8080/mcp` en local ou l’URL HTTPS de votre hébergement suivie de `/mcp`. Le client envoie `Authorization: Bearer <MCP_HTTP_TOKEN>` à chaque requête. Un détenteur de ce jeton utilise le compte Refract de l’instance selon le profil MCP et les scopes configurés. Réservez ce jeton à vos clients de confiance et faites terminer TLS par le proxy ou la plateforme d’hébergement pour un accès distant.

Le transport HTTP fonctionne sans session MCP et émet `Cache-Control: no-store`. Il renvoie `404` pour un chemin autre que `/mcp`, `403` si l’en-tête `Origin` est présent et `401` si l’authentification Bearer manque ou échoue. Les actions qui exigent un accord utilisent un client de confiance compatible avec les formulaires MCP `2026-07-28`. Sans stockage facultatif, acheminez la demande et sa reprise vers le même processus. Voir [Conservation facultative des approbations](#conservation-facultative-des-approbations).

## Déploiement HTTP

### Railway

1. Créez un service à partir du dépôt et définissez **Start Command** sur `npm run start:http`. [Commandes de démarrage Railway](https://docs.railway.com/builds/build-and-start-commands)
2. Dans **Variables**, ajoutez et scellez `REFRACT_TOKEN` et `MCP_HTTP_TOKEN`, puis définissez `MCP_HTTP_HOST=0.0.0.0`. Le serveur utilise le `PORT` injecté par Railway. [Variables Railway](https://docs.railway.com/variables) · [Port Railway](https://docs.railway.com/networking/troubleshooting/application-failed-to-respond)
3. Sélectionnez **Generate Domain** dans **Settings → Networking → Public Networking**, puis utilisez `https://<domaine-railway>/mcp` dans le client. Si vous configurez une sonde, utilisez le type TCP sur le port du service. Une sonde HTTP ordinaire échoue car `/mcp` exige l’authentification et le protocole MCP. [Domaine Railway](https://docs.railway.com/networking/domains/working-with-domains) · [Sondes Railway](https://docs.railway.com/deployments/healthchecks)

### Google Cloud Run

Créez deux secrets dans Secret Manager et accordez au compte de service d’exécution le rôle `roles/secretmanager.secretAccessor` sur chacun. L’exemple lit la version `1` du secret `refract-token` et du secret `mcp-http-token`. Adaptez ces noms, les versions et la région à votre projet. [Secrets Cloud Run](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

Exécutez cette commande depuis la racine du dépôt. Le buildpack démarre `src/http.js` et Cloud Run injecte `PORT`. [Point d’entrée du buildpack Node.js](https://docs.cloud.google.com/run/docs/troubleshooting#errors-when-deploying-your-nodejs-source-code-to-cloud-run) · [Contrat d’exécution Cloud Run](https://docs.cloud.google.com/run/docs/container-contract) · [Référence de `gcloud run deploy`](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy)

```sh
gcloud run deploy clap-mcp --source . --region europe-west1 --set-build-env-vars "GOOGLE_ENTRYPOINT=node src/http.js" --update-env-vars "MCP_HTTP_HOST=0.0.0.0" --update-secrets "REFRACT_TOKEN=refract-token:1,MCP_HTTP_TOKEN=mcp-http-token:1"
```

Ajoutez `/mcp` à l’URL HTTPS affichée après le déploiement. Si le service conserve le contrôle IAM, le client doit avoir le droit d’invoquer le service et envoyer deux en-têtes. Placez le jeton d’identité Google dans `X-Serverless-Authorization: Bearer <ID_TOKEN>` et le jeton MCP dans `Authorization: Bearer <MCP_HTTP_TOKEN>`. [Authentification Cloud Run](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)

Si vous souhaitez que le point d’accès public repose uniquement sur le jeton MCP, ajoutez `--no-invoker-iam-check` au déploiement. Cette option désactive le contrôle IAM d’invocation pour le service. Avec une entrée publique, toute requête peut alors atteindre le serveur HTTP, qui contrôle `MCP_HTTP_TOKEN` sur `/mcp`. [Contrôle d’accès Cloud Run](https://docs.cloud.google.com/run/docs/authenticating/public)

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

Le formulaire présente les champs modifiés et indique que le partage rend le contenu existant visible à l’audience choisie. L’approbation est liée à la liste et aux paramètres exacts, et s’utilise une seule fois. Le client gère l’échange sur MCP `2026-07-28` en stdio et HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE` quand l’action exige un accord. Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`. Les valeurs destinées au formulaire qui contiennent le jeton Refract configuré sont refusées avec `INVALID_LIST_METADATA`.

Les arguments inconnus ou invalides donnent une erreur de validation MCP. Les erreurs Refract donnent `isError` avec `code` et, si disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT` avec `detail: duplicate_list_name`, et `422 WRITE_REFUSED`. Un statut de succès autre que `200`, une liste invalide ou un identifiant différent de la cible donne `INVALID_RESPONSE`. Sur `429 RATE_LIMITED`, le serveur respecte `Retry-After` et rejoue une fois la même requête si le délai est un entier de 0 à 60 secondes.

Les tests stdio et HTTP utilisent Refract simulée. La modification réelle, l’unicité des noms et les effets de visibilité restent à vérifier avec un compte authentifié disposant de `lists:write`.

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

## Outil `delete_list`

Supprime une liste et toutes ses entrées via `DELETE /v1/lists/{id}`, avec le scope `lists:write`. Le serveur demande au client MCP de présenter l’aperçu et de recueillir l’accord explicite de l’utilisateur avant la suppression.

| Paramètre | Requis | Valeur et défaut |
| --- | --- | --- |
| `id` | Oui | Identifiant de liste renvoyé par `get_lists`, 1 à 64 caractères parmi lettres ASCII, chiffres, `_` et `-`. |

Cet appel demande l’approbation de la suppression.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"delete_list","arguments":{"id":"list_weekend"}}}
```

L’aperçu identifie la liste et indique que toutes ses entrées seront supprimées. Il ajoute le nom et le nombre d’entrées lorsque ces informations sont disponibles dans les cinq premières pages de `GET /v1/lists`. Le nombre affiché peut évoluer avant la suppression. Le client gère l’approbation par formulaire sur MCP `2026-07-28` en stdio et HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Les anciens champs `confirm` et `confirmation_id` sont refusés.

Le succès `204` sans corps, y compris si la liste est déjà absente, renvoie `{ data: { id, deleted: true } }` dans `structuredContent` et une copie JSON dans le contenu texte MCP.

L’approbation est liée à cette liste et consommée avant l’écriture. Elle expire après dix minutes. L’outil conserve au plus 256 demandes et évince la plus ancienne lorsque ce plafond est atteint. Sans stockage facultatif, les reprises HTTP doivent atteindre le même processus. Après erreur, expiration ou éviction, relancez l’appel pour demander une nouvelle approbation.

Une approbation refusée, expirée, réutilisée ou liée à une autre liste donne `INVALID_CONFIRMATION`. Les erreurs Refract, notamment `INVALID_TOKEN`, `INSUFFICIENT_SCOPE`, `NOT_FOUND` ou `WRITE_REFUSED`, conservent leur code et le `request_id` disponible. Sur `429`, l’outil rejoue la même requête une seule fois si `Retry-After` indique un entier de 0 à 60 secondes. Un succès autre que `204` produit `INVALID_RESPONSE`.

Les tests stdio et HTTP utilisent Refract simulée. La suppression réelle, ses effets sur toutes les entrées et le cas déjà absent restent à vérifier avec un compte authentifié disposant de `lists:write` et un accord explicite.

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

## Outil `search_library`

L’outil propose deux formes strictes et exclusives. La forme titre accepte uniquement `query`, requis, chaîne non vide hors espaces et de 512 caractères au maximum. Le texte fourni est conservé dans les arguments; la comparaison normalise casse, accents latins et espaces de bord. L’outil parcourt la bibliothèque personnelle avec `GET /v1/library` et le scope `library:read`, en suivant les curseurs avec une limite de 200 entrées par page. Si plus de 200 œuvres correspondent, le résultat contient les 200 premières et `truncated: true`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

La forme identifiant exige ensemble `id_type`, `id` et `type`, sans `query` ni champ supplémentaire. `id_type` vaut `tmdb`, `imdb` ou `tvdb`; `id` est une chaîne conforme au format Refract (TMDB et TheTVDB numériques, IMDb `tt` suivi de chiffres); `type` vaut `movie` ou `show`. TMDB et IMDb sont acceptés pour les films et séries/animes; TheTVDB est accepté pour les séries/animes seulement. Cette forme appelle `GET /v1/search/{id_type}/{id}?type=…`, renvoie au plus un objet du type demandé avec `ids.refract`, et ignore les types futurs inconnus. Un objet connu du mauvais type est une erreur `INVALID_RESPONSE`. Utilisez ensuite `ids.refract` avec `set_watchlist` ou `set_status`. Elle ne modifie pas votre bibliothèque et n’ajoute pas automatiquement le titre à celle-ci. [Recherche par identifiant Refract](https://getrefract.app/developers/search.html)

La recherche par identifiant peut toutefois ajouter une œuvre absente au catalogue partagé de Refract, comme le précise l’API. L’outil annonce donc `readOnlyHint: false`. Le profil MCP `read-only` conserve l’accès à l’outil et à la recherche personnelle par titre; il autorise aussi ce lookup catalogue, car la politique classe l’outil dans les lectures personnelles. Les profils d’accès MCP ne remplacent pas les scopes Refract.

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

## Outil `log_watch`

Enregistrez une séance de film ou marquez un épisode de série ou d’anime comme vu. Les deux opérations requièrent le scope `history:write`. Cette écriture additive s’exécute sans confirmation. [Écritures Refract](https://getrefract.app/developers/writing)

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

Pour un film, la reprise des résultats incertains utilise les mêmes règles et limites que [`create_list`](#outil-create_list), y compris le registre en mémoire, les UUID fournis par le client et la vérification de l’état réel après expiration ou saturation. Sur `429 RATE_LIMITED`, le serveur suit `Retry-After` et rejoue une seule fois la requête si le délai indiqué en secondes ne dépasse pas 60 secondes. Il conserve le corps et, pour un film, la même clé. Le client reçoit l’erreur Refract si le délai est absent, dépasse 60 secondes ou si la reprise échoue. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

Une erreur réseau est relayée sans reprise automatique. Pour pouvoir rejouer manuellement une tentative de film au résultat incertain, fournissez un UUID unique au premier appel, puis réutilisez-le dans les 24 heures avec exactement les mêmes paramètres. En dehors de cette fenêtre, une reprise peut ajouter une séance si elle échappe à la déduplication de 30 minutes. Refract renvoie `409 IDEMPOTENCY_KEY_IN_USE` si la première tentative est encore en cours et `422 IDEMPOTENCY_KEY_MISMATCH` si vous réutilisez la clé avec une requête différente. [Écritures Refract](https://getrefract.app/developers/writing)

Les paramètres invalides déclenchent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec un `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Les cas courants incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND` pour une œuvre ou un épisode introuvable et `NETWORK_ERROR` lorsque le serveur ne peut joindre Refract. `REQUEST_CANCELLED` signale une annulation et `INVALID_RESPONSE` signale une réponse de succès hors contrat. [Erreurs Refract](https://getrefract.app/developers/errors)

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

Le client affiche l’identifiant de l’œuvre et les effets du retrait, puis recueille l’accord de l’utilisateur dans son interface. Le retrait enlève l’entrée `planned` de la bibliothèque. Refract vérifie son état au moment du retrait et refuse si son statut est différent de `planned` ou si une note, une critique ou un visionnage est associé à l’œuvre. Le serveur lie l’approbation à cette cible et la consomme une seule fois.

Le retrait nécessite un client de confiance compatible avec l’élicitation par formulaire. En MCP `2026-07-28`, le client gère l’échange `input_required` sur stdio ou HTTP. En stdio avec un client MCP 2025 compatible, le SDK envoie une demande `elicitation/create`. Le transport HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`. Un client dépourvu de la capacité de formulaire ne peut pas confirmer. Le champ `confirm` dans les arguments de l’outil provoque une erreur de validation.

Une approbation refusée, invalide, expirée ou rejouée renvoie `INVALID_CONFIRMATION`. Relancez `remove` pour ouvrir une nouvelle demande. La demande expire au bout de dix minutes ou si le serveur redémarre.

Refract répond `204` sans corps. Le serveur renvoie `{ "data": { "id": "m_watchlist", "action": "remove", "on_watchlist": false } }`, en contenu structuré et en texte JSON. Le retrait est idempotent, avec le même résultat pour une entrée déjà absente.

Les paramètres inconnus ou invalides provoquent une erreur de validation MCP. Les erreurs Refract sont signalées par `isError` avec leur `code` et, lorsqu’ils sont disponibles, `request_id` et `retry_after_seconds`. Pour l’ajout, `409 IN_LIBRARY` indique une entrée avec un autre statut. Pour le retrait, `409 IN_LIBRARY` indique un autre statut ou une note, une critique ou un visionnage associé. Les autres erreurs courantes sont `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND` et `429 RATE_LIMITED`. Sur `429`, le serveur attend le délai indiqué par `Retry-After` et rejoue la même requête une seule fois si le délai est un entier d’au plus 60 secondes. Pour un délai supérieur ou invalide, il renvoie l’erreur. Une réponse de succès incohérente produit `INVALID_RESPONSE` et un problème de connexion `NETWORK_ERROR`.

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

## Outil `get_changes`

Synchronisez une copie locale de votre bibliothèque, de vos visionnages et de vos notes pour les films, séries et animes. L’outil nécessite `library:read` pour les deux routes. Refract inclut les visionnages et revisionnages avec `history:read` et les notes avec `ratings:read`. Les jeux, les listes et les types de changement inconnus sont exclus. Cette lecture ne nécessite aucune confirmation. [Guide de synchronisation Refract](https://getrefract.app/developers/sync.html)

| Paramètre | Valeurs et défaut |
| --- | --- |
| `cursor` | Facultatif, sans valeur par défaut. Curseur opaque de 1 à 200 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. Utilisez la valeur de `cursor` au démarrage ou celle de `next_cursor` après une page. |
| `limit` | Facultatif avec `cursor`. Entier de 1 à 10 000, 100 par défaut. L’outil plafonne la taille demandée à 500 avant l’appel à Refract. |

Après l’initialisation MCP en stdio ou Streamable HTTP, appelez l’outil avec des arguments vides. `GET /v1/changes/head` renvoie `{ cursor }`. Récupérez ce curseur avant de charger une copie complète des ressources à suivre.

```json
{
  "jsonrpc": "2.0",
  "id": 20,
  "method": "tools/call",
  "params": { "name": "get_changes", "arguments": {} }
}
```

Une fois la copie chargée, remplacez `head` dans cet exemple par le curseur obtenu. Chaque appel à `GET /v1/changes` renvoie une page sous la forme `{ data, next_cursor, has_more }`. Les deux résultats sont disponibles dans `structuredContent` et en JSON dans `content[0].text`.

```json
{
  "jsonrpc": "2.0",
  "id": 21,
  "method": "tools/call",
  "params": { "name": "get_changes", "arguments": { "cursor": "head" } }
}
```

`data` conserve l’ordre chronologique de Refract et les types `library_item`, `episode_watch`, `movie_play`, `show_rewatch` et `rating`. Appliquez chaque changement de façon idempotente. Avec `action: "upsert"`, remplacez l’entrée locale par `item`. Avec `action: "delete"`, retirez l’entrée désignée par les identifiants du changement. Après avoir appliqué la page, conservez toujours `next_cursor`, même si `data` est vide. Enchaînez avec ce curseur si `has_more` vaut `true`. Sinon, utilisez-le à la prochaine lecture.

Sur `410 SYNC_RESET_REQUIRED`, l’outil renvoie `isError` avec `code: "SYNC_RESET_REQUIRED"` et `full_sync_required: true`. Reprenez la synchronisation complète en demandant un nouveau curseur initial, puis en rechargeant les ressources suivies. Un curseur modifié peut donner `400 INVALID_CURSOR`. Les autres erreurs courantes incluent `401 INVALID_TOKEN`, `403 INSUFFICIENT_SCOPE` et `503 UNAVAILABLE`. Les erreurs Refract incluent `request_id` et `retry_after_seconds` lorsqu’ils sont disponibles. Une réponse de succès hors contrat peut donner `INVALID_RESPONSE`. Sur `429 RATE_LIMITED`, le serveur rejoue la même requête une seule fois après le délai indiqué par `Retry-After` s’il s’agit d’un entier de 0 à 60 secondes. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

## Outil `export_data`

Exportez toutes les pages accessibles d’une collection Refract de films, séries et animes. Le client MCP reçoit le contenu à enregistrer.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `dataset` | `library` (défaut), `watchlist`, `history`, `ratings`, `lists`, `list_items` |
| `format` | `json` (défaut), `csv` |
| `list_id` | Identifiant de liste de 1 à 64 caractères parmi `A-Z`, `a-z`, `0-9`, `_` et `-`. Requis uniquement pour `list_items`. |

| Collection | Routes GET publiées | Scope |
| --- | --- | --- |
| `library` | `/v1/library` | `library:read` |
| `watchlist` | `/v1/watchlist` | `library:read` |
| `history` | `/v1/history/movies`, puis `/v1/history/episodes` | `history:read` |
| `ratings` | `/v1/ratings` | `ratings:read` |
| `lists` | `/v1/lists` | `lists:read` |
| `list_items` | `/v1/lists/{list_id}/items` | `lists:read` |

Cet appel exporte les métadonnées des listes en CSV.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"export_data","arguments":{"dataset":"lists","format":"csv"}}}
```

Envoyez `arguments: {}` pour la bibliothèque en JSON. Pour le contenu d’une liste, utilisez `arguments: {"dataset":"list_items","list_id":"list_weekend"}`.

Le résultat `structuredContent.data` contient `dataset`, `format`, `count` et `content`. Le CSV ou le tableau JSON figure sous forme de chaîne dans `content` et dans `content[0].text` du résultat MCP. Une collection JSON vide donne `[]`. Le CSV conserve ses en-têtes même lorsque la collection est vide, sépare ses lignes par CRLF et sérialise les objets imbriqués en JSON. Les cellules contenant des virgules, des guillemets ou des sauts de ligne sont entourées de guillemets, avec doublement des guillemets internes. Une apostrophe précède les chaînes susceptibles d’être interprétées comme des formules. Les valeurs absentes ou `null` donnent une cellule vide.

L’historique identifie les séances de film avec `movie_play` et les visionnages d’épisodes avec `episode_watch`. Les séances précèdent les épisodes et chaque collection conserve l’ordre Refract. La watchlist contient les entrées `planned`. L’outil parcourt toutes les pages, à raison de 200 éléments au plus par requête, et suit le curseur même quand une page est vide. Il construit l’export entier en mémoire avant de le renvoyer.

Une erreur arrête l’export et renvoie le code Refract et le `request_id` disponible. Les cas courants incluent `INSUFFICIENT_SCOPE`, `NOT_FOUND` et `SMART_LIST_UNSUPPORTED`. Une réponse hors contrat ou un curseur répété produit `INVALID_RESPONSE`. Sur `429`, l’outil rejoue la même requête une fois si `Retry-After` indique un entier de 0 à 60 secondes. Les lectures avec les scopes requis restent à vérifier avec un compte authentifié.

Les exports JSON et CSV utilisent les champs vidéo documentés, dans l’ordre et avec le nombre d’entrées indiqués. Les cellules CSV commençant par une formule, éventuellement précédée d’espaces ou de caractères de contrôle, et celles commençant par des tabulations ou retours à la ligne sont précédées d’une apostrophe. Ce comportement est vérifié sur des exemples simulés. Il reste à vérifier dans chaque tableur.

## Vérification

```sh
npm test
```

Les tests automatisés utilisent des réponses Refract simulées. Ils exercent les points d’entrée MCP stdio et Streamable HTTP, l’authentification HTTP, la validation, la pagination et les écritures confirmées. Le déploiement sur Railway ou Cloud Run et les appels avec un compte Refract authentifié restent à vérifier en conditions réelles.

`get_calendar` est couvert par quatre tests stdio et par un appel dans le test d’intégration Streamable HTTP. La lecture réelle et les valeurs par défaut restent à vérifier avec un compte authentifié disposant de `library:read`.

`set_watchlist` est couvert par quatre tests stdio dédiés et par un scénario du test d’intégration Streamable HTTP. Ces vérifications utilisent des réponses Refract simulées. L’ajout, le retrait confirmé, son idempotence et les refus `IN_LIBRARY` restent à vérifier avec un compte authentifié disposant de `library:write`.

`remove_from_library` est couvert par cinq tests stdio et un test Streamable HTTP dédiés. La suppression et ses effets irréversibles restent à vérifier avec un compte Refract authentifié disposant des trois scopes d’écriture, après accord explicite sur l’aperçu de l’œuvre choisie.

`get_changes` est couvert par six tests stdio et trois tests Streamable HTTP avec des réponses Refract simulées. La lecture du flux réel, les données accessibles selon les scopes et la reprise avec un curseur réel restent à vérifier avec un compte authentifié.

Le profil `read-only` autorise `search_library` avec `query`, mais refuse le mode `id_type` : la résolution externe peut créer une entrée dans le catalogue Refract. Les profils `full` et `read-write` autorisent les deux modes ; le scope reste `library:read`.

## Découverte MCP et reprise des lectures

Les 26 outils exposent un titre et un schéma de sortie JSON Schema avec des références locales. Les annotations `destructiveHint` signalent notamment les modifications susceptibles de remplacer des données ; elles ne remplacent pas les confirmations décrites pour chaque outil. Les instructions MCP rappellent les identifiants, les approbations et la pagination.

Sur `503`, une lecture GET ordinaire est rejouée une seule fois après `Retry-After` (secondes ou date HTTP), dans la limite de 60 secondes et des budgets de temps et de requêtes. Sans en-tête, le délai est de 200 ms ; un en-tête invalide ou un délai incompatible empêche la reprise. La résolution d’identifiant externe peut créer une entrée de catalogue et n’est donc pas rejouée sur `503`, pas plus que les écritures. En l’absence de reprise, le code et le `request_id` reçus sont conservés. Le traitement de `429` reste distinct. [Erreurs Refract](https://getrefract.app/developers/errors)

## Licence

Le code est distribué sous [licence MIT](LICENSE). Cette licence ne couvre ni la marque, ni l’API, ni les données de Refract. L’usage de l’API reste soumis aux [conditions de l’API Refract](https://getrefract.app/developers/terms).
