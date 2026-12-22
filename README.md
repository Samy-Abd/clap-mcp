# Refract MCP

Serveur MCP pour rechercher et consulter les films, séries et animes de votre bibliothèque Refract. Il fonctionne en local via stdio ou à distance via Streamable HTTP.

## Installation

Node.js 20 ou plus récent est requis.

```sh
npm ci
```

Pour les deux transports, définissez `REFRACT_TOKEN` dans l’environnement du serveur avec une clé personnelle ou un jeton OAuth Refract disposant du scope `library:read`. Ajoutez le scope `ratings:read` pour utiliser `get_library_entry`. Gardez les jetons hors du dépôt et des journaux. [Authentification Refract](https://getrefract.app/developers/authentication)

### Stdio

Utilisez `npm start` pour un lancement manuel. Si votre client MCP lance le serveur, configurez `node` comme commande et le chemin absolu de `src/index.js` comme argument, par exemple `node /chemin/vers/RefractMCP/src/index.js`. Fournissez `REFRACT_TOKEN` à l’environnement du processus lancé par le client.

### Streamable HTTP

Définissez aussi `MCP_HTTP_TOKEN` dans l’environnement du serveur. Sa valeur est un jeton Bearer brut, distinct de `REFRACT_TOKEN`. Vous pouvez générer ce secret localement avec Node.js.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Démarrez le serveur avec `npm run start:http`. Quand `PORT` est absent, il écoute sur `127.0.0.1:8080`. Quand `PORT` est défini, il écoute sur `0.0.0.0` au port indiqué par la variable.

Configurez votre client en Streamable HTTP avec l’URL `http://127.0.0.1:8080/mcp` en local ou l’URL HTTPS de votre hébergement suivie de `/mcp`. Le client envoie `Authorization: Bearer <MCP_HTTP_TOKEN>` à chaque requête. Toute personne qui détient ce jeton peut consulter la bibliothèque du compte associé à `REFRACT_TOKEN`.

Le serveur HTTP est sans état et émet `Cache-Control: no-store`. Il renvoie `404` pour un chemin autre que `/mcp`, `403` si l’en-tête `Origin` est présent et `401` si l’authentification Bearer manque ou échoue.

## Déploiement HTTP

### Railway

1. Créez un service à partir du dépôt et définissez **Start Command** sur `npm run start:http`. [Commandes de démarrage Railway](https://docs.railway.com/builds/build-and-start-commands)
2. Dans **Variables**, ajoutez et scellez `REFRACT_TOKEN` et `MCP_HTTP_TOKEN`. Le serveur utilise le `PORT` injecté par Railway. [Variables Railway](https://docs.railway.com/variables) · [Port Railway](https://docs.railway.com/networking/troubleshooting/application-failed-to-respond)
3. Sélectionnez **Generate Domain** dans **Settings → Networking → Public Networking**, puis utilisez `https://<domaine-railway>/mcp` dans le client. Si vous configurez une sonde, utilisez le type TCP sur le port du service. Une sonde HTTP ordinaire échoue car `/mcp` exige l’authentification et le protocole MCP. [Domaine Railway](https://docs.railway.com/networking/domains/working-with-domains) · [Sondes Railway](https://docs.railway.com/deployments/healthchecks)

### Google Cloud Run

Créez deux secrets dans Secret Manager et accordez au compte de service d’exécution le rôle `roles/secretmanager.secretAccessor` sur chacun. L’exemple lit la version `1` du secret `refract-token` et du secret `mcp-http-token`. Adaptez ces noms, les versions et la région à votre projet. [Secrets Cloud Run](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

Exécutez cette commande depuis la racine du dépôt. Le buildpack démarre `src/http.js` et Cloud Run injecte `PORT`. [Point d’entrée du buildpack Node.js](https://docs.cloud.google.com/run/docs/troubleshooting#errors-when-deploying-your-nodejs-source-code-to-cloud-run) · [Contrat d’exécution Cloud Run](https://docs.cloud.google.com/run/docs/container-contract)

```sh
gcloud run deploy refract-mcp --source . --region europe-west1 --set-build-env-vars "GOOGLE_ENTRYPOINT=node src/http.js" --update-secrets "REFRACT_TOKEN=refract-token:1,MCP_HTTP_TOKEN=mcp-http-token:1"
```

Ajoutez `/mcp` à l’URL HTTPS affichée après le déploiement. Si le service conserve le contrôle IAM, le client doit avoir le droit d’invoquer le service et envoyer deux en-têtes. Placez le jeton d’identité Google dans `X-Serverless-Authorization: Bearer <ID_TOKEN>` et le jeton MCP dans `Authorization: Bearer <MCP_HTTP_TOKEN>`. [Authentification Cloud Run](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)

Si vous souhaitez que le point d’accès public repose uniquement sur le jeton MCP, ajoutez `--no-invoker-iam-check` au déploiement. Cette option désactive le contrôle IAM d’invocation pour le service. Avec une entrée publique, toute requête peut alors atteindre le serveur HTTP, qui contrôle `MCP_HTTP_TOKEN` sur `/mcp`. [Contrôle d’accès Cloud Run](https://docs.cloud.google.com/run/docs/authenticating/public)

## Outil `search_library`

Le seul paramètre est `query`, qui est requis et sans valeur par défaut. Fournissez tout ou partie du titre sous forme de chaîne non vide après retrait des espaces aux extrémités. L’outil compare cette sous-chaîne aux titres localisé et original en ignorant la casse et les accents latins. Il parcourt la bibliothèque personnelle avec `GET /v1/library` et le scope `library:read`, en suivant les curseurs avec une limite de 200 entrées par page. La recherche est en lecture seule et s’exécute sans confirmation. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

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

Si aucun titre ne correspond, `data` est vide et `message` invite à fournir un identifiant Refract ou externe. Pour les films, Refract accepte un identifiant TMDB ou IMDb. Pour les séries, il accepte aussi TheTVDB. La résolution d’un identifiant externe passe séparément par `GET /v1/search/{id_type}/{id}`. [Recherche par identifiant Refract](https://getrefract.app/developers/search)

Les erreurs d’appel sont signalées par `isError`. Un jeton Refract invalide peut produire `INVALID_TOKEN` (`401`) et un scope manquant `INSUFFICIENT_SCOPE` (`403`). En cas de `429 RATE_LIMITED`, le serveur réessaie une fois par page si `Retry-After` indique au plus 60 secondes. Les erreurs de lecture renvoient un `code` et, quand disponibles, `request_id` et `retry_after_seconds`. `NETWORK_ERROR`, `REQUEST_CANCELLED` et `INVALID_RESPONSE` signalent respectivement un problème de connexion à Refract, une annulation et une page ou une pagination invalide. [Limites de l’API Refract](https://getrefract.app/developers/rate-limits)

## Outil `get_library`

Cet outil consulte la bibliothèque personnelle avec `GET /v1/library` et le scope `library:read`. Il est en lecture seule et ne demande aucune confirmation. Les animes sont des films ou des séries signalés par `is_anime`. [Contrat OpenAPI Refract](https://getrefract.app/v1/openapi.json)

Tous les paramètres sont facultatifs.

| Paramètre | Valeurs et défaut |
| --- | --- |
| `type` | `movie` ou `show`. Par défaut, les deux types. |
| `status` | `in_progress`, `up_to_date`, `completed`, `planned`, `on_hold` ou `dropped`. Par défaut, tous les statuts. |
| `anime` | Booléen. `true` conserve les animes et `false` les exclut. Par défaut, aucun filtre. |
| `revisiting` | Booléen. `true` conserve les œuvres avec un revisionnage en cours. Par défaut, aucun filtre. `false` est transmis à Refract et son effet exact reste à vérifier avec un compte authentifié. |
| `sort_by` | `title`, `year`, `added_at` ou `updated_at`. Par défaut, l’ordre de Refract est conservé. |
| `sort_order` | `asc` ou `desc`. Requiert `sort_by`. Si ce dernier est fourni seul, le sens vaut `asc`. |

Les booléens sont transmis à Refract sous forme de chaînes `true` ou `false`. L’outil suit tous les curseurs avec les mêmes filtres et demande jusqu’à 200 entrées par page. Il accumule toutes les pages en mémoire avant de répondre. Le tri demandé est appliqué localement à l’ensemble des résultats et conserve l’ordre initial en cas d’égalité. Les titres localisés sont comparés selon les règles françaises sans distinction de casse ni d’accents. Les années sont triées numériquement et les dates UTC tiennent compte de leurs fractions de seconde. Les valeurs nulles figurent en dernier dans les deux sens.

Après l’initialisation MCP, cet exemple filtre les séries non animées et les trie par titre.

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "get_library",
    "arguments": { "type": "show", "anime": false, "sort_by": "title", "sort_order": "asc" }
  }
}
```

Le résultat fournit `structuredContent.data` et une copie JSON dans le contenu texte MCP. Chaque entrée reprend les champs de la bibliothèque Refract, dont `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `status`, `rewatch_count`, `added_at`, `updated_at`, `progress` et `revisit`. Le tableau est vide lorsqu’aucune entrée ne correspond.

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

## Vérification

```sh
npm test
```

Les 14 tests passent sous Windows avec Node.js 26.15.0 et des réponses Refract simulées. Ils couvrent les points d’entrée MCP stdio et HTTP, l’authentification HTTP, la validation, la pagination, le tri, la lecture de la note et les erreurs Refract. Le déploiement sur Railway ou Cloud Run et les appels avec un compte Refract authentifié restent à vérifier en conditions réelles.
