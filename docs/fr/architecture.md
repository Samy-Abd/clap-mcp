# Architecture

[English version](../architecture.md)

Clap est un adaptateur léger entre MCP et l’API Refract. Il n’a pas de base de données. Il garde quelques éléments en mémoire (débit, approbations en attente, écritures récentes incertaines) et peut enregistrer sur disque les approbations et l’état OAuth.

## Parcours d’un appel

```text
MCP client
  → src/index.js (stdio)  or  src/http.js → http-server.js → http-auth.js
                          ou  src/worker.js → http-auth.js (Cloudflare)
  → src/server.js         one MCP server per connection or HTTP request
  → access-policy.js      profile check, audit
  → request-budgets.js    rate, concurrency, time and size limits
  → <tool>.js             validation, approval, logic
  → refract-client.js     refract-quota.js, refract-credentials.js
  → Refract API
  ← output-policy.js      keeps documented fields, removes secrets
```

1. Le SDK valide les arguments avec le schéma strict de l’outil avant de lancer son traitement.
2. `createPolicyRegistrar` enveloppe chaque traitement. Il applique le profil, les limites, la politique de sortie et l’audit. Un outil sans catégorie d’accès ne peut pas être enregistré.
3. Le traitement demande un accord si nécessaire, puis appelle le client Refract.
4. Le client applique le quota sortant, les reprises et le renouvellement du jeton, et transforme les échecs en `RefractError`.
5. La politique de sortie ramène le résultat au schéma de sortie.

`createServerFactory` crée une fois par processus les éléments partagés : client Refract, limites et approbations. En HTTP, chaque requête reçoit son propre serveur MCP, avec le profil du client authentifié.

## Modules

| Module | Rôle |
| --- | --- |
| `bin/clap-mcp.js` | Ligne de commande : stdio, `http`, `token`, `--help`, `--version`. |
| `src/server.js` | Construit le serveur et enregistre les outils MCP. |
| `src/get-profile.js` | Consulte le membre connecté via `refract-client.js` et sélectionne les champs du profil et les noms des scopes. |
| `src/access-policy.js` | Catégories, titres, profils et droits d’export. |
| `src/refract-client.js` | Routes Refract, pagination, reprises, écritures idempotentes. |
| `src/refract-quota.js` | Fenêtre glissante des requêtes sortantes. |
| `src/refract-credentials.js` | Jeton statique ou renouvellement OAuth avec état chiffré. |
| `src/request-budgets.js` | Limites par appel et par processus. |
| `src/tool-approval.js`, `src/pending-confirmations.js` | Formulaires d’approbation, usage unique, stockage facultatif. |
| `src/approval-preview.js` | Titres et noms de listes des formulaires, nettoyés et bornés. |
| `src/output-schemas.js`, `src/output-policy.js` | Schémas de sortie publiés et projection. |
| `src/tool-response.js` | Messages d’erreur par code. |
| `src/language.js` | Langue choisie avec `MCP_LANGUAGE` ; `t(anglais, français)` pour chaque texte affiché. |
| `src/http-server.js`, `src/http-auth.js` | Routes HTTP, jetons clients, fichier de clients, OAuth. |
| `src/worker.js` | Worker Cloudflare et son Durable Object : mêmes routes, approbations conservées dans le stockage de l’objet. |
| `src/auth-failures.js` | Limite des authentifications refusées, commune à Node et au Worker. |
| `src/audit-log.js`, `src/shutdown.js` | Lignes d’audit JSON, arrêt propre. |

Chaque outil a son fichier, qui porte son nom : `get_library` est dans `src/get-library.js`.

## Règles à respecter

- **Une écriture n’est jamais répétée à l’aveugle.** Après un échec à l’issue inconnue, le résultat porte `uncertain: true`.
- **Un accord couvre une action exacte.** Il est lié à l’outil, au transport, au client et aux arguments. Il est consommé avant l’écriture et sert une seule fois.
- **Un texte venu de Refract est une donnée.** Les formulaires le citent, retirent les caractères de contrôle et limitent sa longueur.
- **Pas de résultat partiel silencieux.** Une limite atteinte renvoie une erreur. `search_library` s’arrête à 200 correspondances et l’indique avec `truncated: true`.
- **stdout est réservé au protocole MCP** en mode stdio. Les journaux vont sur stderr et ne contiennent ni jeton, ni argument, ni résultat.

## Ajouter un outil

1. Vérifiez que la route est publiée dans l’[API Refract](https://getrefract.app/v1/openapi.json) et notez ses scopes et ses limites.
2. Ajoutez la requête dans `src/refract-client.js`, avec les aides existantes de pagination et de reprise.
3. Créez `src/<tool>.js` avec un schéma d’entrée strict et une description qui donne l’effet et le scope.
4. Déclarez sa catégorie et son titre dans `src/access-policy.js`, et son résultat dans `src/output-schemas.js`.
5. Pour une action sensible, utilisez `createToolApproval` et `src/approval-preview.js`.
6. Enregistrez-le dans `src/server.js`.
7. Ajoutez des tests avec réponses simulées : validation, pagination, erreurs, approbations.
8. Documentez-le dans les deux langues et ajoutez-le aux tableaux des deux README. `test/docs.test.js` le vérifie.

## Limites de conception

Le quota, les limites, les approbations en attente et la reprise des écritures sont propres au processus. Gardez une seule instance. Voir [HTTP et déploiement](http-et-deploiement.md).
