# HTTP et déploiement

[English version](../http-and-deployment.md)

L’image Docker se construit en CI. Le déploiement Cloudflare a été essayé sur un vrai compte, avec Meta Muse comme client. L’exécution de l’image Docker et les déploiements Railway et Cloud Run n’ont pas été essayés. Les tests exécutent le Worker dans l’environnement local de Cloudflare.

## Lancer en local

```sh
node bin/clap-mcp.js http
```

`npm run start:http` fait la même chose. Il faut l’accès à Refract et une [méthode d’authentification des clients](securite-des-acces.md#accès-des-clients-http). Le point d’entrée est `http://127.0.0.1:8080/mcp`. Pour un accès distant, utilisez HTTPS, terminé par un proxy ou la plateforme.

## Comportement

- Streamable HTTP sans session MCP, avec `Cache-Control: no-store`.
- `404` pour un autre chemin, `403` si un en-tête `Origin` est présent, `401` sans authentification valide.
- 256 connexions au plus. Les en-têtes doivent arriver en 15 secondes et la requête en 30 secondes.
- Les actions avec accord exigent un client compatible avec les formulaires MCP `2026-07-28`. Sans `MCP_APPROVAL_STATE_DIR`, la demande et sa reprise doivent atteindre le même processus.

## Sonde de santé

`GET` ou `HEAD` sur `/health`, sans authentification, répond `200 {"status":"ok"}`. Une autre méthode répond `405`. Pendant l’arrêt, une requête sur une connexion déjà ouverte reçoit `503`. La sonde dit que le processus répond. Elle ne vérifie ni Refract ni le jeton.

## Vérifier avec curl

Lancez ces commandes en bash, avec `MCP_HTTP_TOKEN` réglé comme pour le serveur. Attendu : `200` avec `{"status":"ok"}`, puis `401`, puis `200`. En PowerShell, appelez `curl.exe`, remplacez `/dev/null` par `NUL`, utilisez `$env:MCP_HTTP_TOKEN` et mettez le corps JSON dans un fichier passé par `-d "@body.json"`.

```sh
curl -i http://127.0.0.1:8080/health
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:8080/mcp
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/mcp \
  -H "Authorization: Bearer $MCP_HTTP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

La dernière commande affiche seulement le statut. Un antivirus ou un proxy qui réécrit les réponses peut faire signaler à curl une erreur d’encodage sur `/mcp` ; le statut reste exploitable.

## Liste de contrôle avant mise en ligne

- [ ] HTTPS seul, terminé par un proxy ou la plateforme.
- [ ] Un jeton par client (`MCP_HTTP_CLIENTS_FILE`) ou OAuth, avec des dates d’expiration.
- [ ] [Profil et scopes Refract](securite-des-acces.md#scopes-recommandés-par-profil) au plus juste.
- [ ] `MCP_EXPORT_DATASETS` limité au nécessaire.
- [ ] Secrets dans le coffre de la plateforme, jamais dans le dépôt ni l’image.
- [ ] Une seule instance.
- [ ] Dossiers d’état sur un volume persistant s’ils sont utilisés.
- [ ] `/health` répond `200`, et `/mcp` sans jeton répond `401`.
- [ ] Journal d’audit actif et collecté ; protection de débit sur le proxy.

## Arrêt

Sur `SIGTERM` ou `SIGINT`, le serveur refuse les nouveaux appels, attend les appels en cours pendant `MCP_SHUTDOWN_GRACE_MS` (8000 ms par défaut, 9000 au plus), puis ferme. Un second signal quitte immédiatement. Avec l’authentification OAuth de Refract, l’arrêt attend aussi la fin d’un renouvellement en cours, même au-delà de ce délai (30 s au plus pour la requête). Si la plateforme coupe avant, une nouvelle autorisation peut être nécessaire. Une écriture coupée à l’arrêt peut avoir été appliquée : vérifiez dans Refract.

## Docker

L’image n’est publiée nulle part. Construisez-la depuis le dépôt cloné :

```sh
docker build -t clap-mcp .
```

Exemples de lancement : [docker-run.sh](../../examples/docker-run.sh).

- L’image lance `node src/http.js` avec `MCP_HTTP_HOST=0.0.0.0`, en utilisateur `node`.
- Elle contient `src/` et les dépendances de production, pas `bin/`. Générez les jetons clients depuis le dépôt.
- Pour stdio : `docker run -i ... clap-mcp node src/index.js`, avec `--no-healthcheck`.
- Le `HEALTHCHECK` de l’image interroge `/health` sur le port défini par `PORT`, 8080 par défaut.
- `MCP_APPROVAL_STATE_DIR` et `REFRACT_OAUTH_STATE_DIR` demandent un volume où l’utilisateur `node` peut écrire. En OAuth, le dossier d’état doit être en `0700` : utilisez un sous-dossier que le serveur crée lui-même.
- Montez le dossier qui contient le fichier de clients, pas le fichier seul, pour qu’un remplacement soit visible.

## Railway

1. Créez un service à partir du dépôt. Railway utilise le `Dockerfile`, qui fournit la commande de démarrage. [Commandes de démarrage Railway](https://docs.railway.com/builds/build-and-start-commands)
2. Dans **Variables**, ajoutez et scellez `REFRACT_TOKEN` et `MCP_HTTP_TOKEN`. Réglez `MCP_TOOL_PROFILE` si vous voulez écrire. Le serveur utilise le `PORT` injecté. [Variables Railway](https://docs.railway.com/variables) · [Port Railway](https://docs.railway.com/networking/troubleshooting/application-failed-to-respond)
3. Dans les réglages du service, donnez `/health` comme chemin de sonde. [Sondes Railway](https://docs.railway.com/deployments/healthchecks)
4. Sélectionnez **Generate Domain** dans **Settings → Networking → Public Networking**, puis utilisez `https://<railway-domain>/mcp`. [Domaine Railway](https://docs.railway.com/networking/domains/working-with-domains)

Gardez une seule instance. Pour un état persistant, ajoutez un volume et vérifiez que l’utilisateur `node` peut y écrire.

## Google Cloud Run

[![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/Samy-Abd/clap-mcp.git)

Le bouton exige un dépôt public. Il lit `app.json`, demande `REFRACT_TOKEN`, génère `MCP_HTTP_TOKEN` et déploie une instance au plus, avec un accès public protégé par ce jeton. Retrouvez la valeur générée dans les variables du service. Les deux jetons y sont de simples variables : toute personne qui peut consulter le service peut les lire. Pour les garder dans Secret Manager, suivez les étapes ci-dessous. [Bouton Cloud Run](https://github.com/GoogleCloudPlatform/cloud-run-button)

Créez deux secrets dans Secret Manager et donnez au compte de service le rôle `roles/secretmanager.secretAccessor` sur chacun. [Secrets Cloud Run](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

Depuis la racine du dépôt, adaptez la région, les noms et les versions :

```sh
gcloud run deploy clap-mcp --source . --region europe-west1 \
  --max-instances 1 \
  --update-secrets "REFRACT_TOKEN=refract-token:1,MCP_HTTP_TOKEN=mcp-http-token:1" \
  --startup-probe httpGet.path=/health,httpGet.port=8080 \
  --liveness-probe httpGet.path=/health,httpGet.port=8080
```

`--source .` construit avec le `Dockerfile`. [Référence de `gcloud run deploy`](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy) · [Sondes Cloud Run](https://docs.cloud.google.com/run/docs/configuring/healthchecks) · [Contrat d’exécution](https://docs.cloud.google.com/run/docs/container-contract)

**Pourquoi `--max-instances 1`.** Les approbations en attente, le quota Refract, les limites d’appels et les reprises d’écriture sont en mémoire, par processus. Avec plusieurs instances, une confirmation peut arriver sur une autre instance et échouer, et le quota cumulé peut dépasser la limite de Refract.

**Stockage non durable.** Une instance peut être arrêtée à tout moment. Les approbations en attente sont alors perdues : relancez l’appel. N’utilisez pas l’OAuth vers Refract sans volume durable : le jeton renouvelé serait perdu et il faudrait réautoriser. L’usage d’un stockage réseau pour les dossiers d’état n’a pas été vérifié.

**Expiration.** Une approbation expire après dix minutes. `MCP_HTTP_TOKEN_EXPIRES_AT` peut limiter la durée du jeton client : prévoyez son remplacement avant l’échéance.

Ajoutez `/mcp` à l’URL HTTPS affichée. Si le service garde le contrôle IAM, le client envoie le jeton d’identité Google dans `X-Serverless-Authorization: Bearer <ID_TOKEN>` et le jeton MCP dans `Authorization`. [Authentification Cloud Run](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)

`--no-invoker-iam-check` désactive le contrôle IAM : toute requête atteint alors le serveur, protégé par sa seule authentification sur `/mcp`. [Contrôle d’accès Cloud Run](https://docs.cloud.google.com/run/docs/authenticating/public)

## Cloudflare Workers

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Samy-Abd/clap-mcp)

Le bouton exige un dépôt public. Cloudflare le copie sur votre compte GitHub ou GitLab, demande `REFRACT_TOKEN` et `MCP_HTTP_TOKEN`, crée le Durable Object et déploie. [Boutons de déploiement](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

Sans le bouton, utilisez Node.js 22.19 ou plus récent :

```sh
npm ci
npx wrangler login
npx wrangler secret put REFRACT_TOKEN
npx wrangler secret put MCP_HTTP_TOKEN
npm run deploy
```

Ajoutez `/mcp` à l’URL affichée. Une configuration refusée répond `503` sur toutes les routes, `/health` compris, et la raison figure dans les journaux du Worker.

### Depuis votre propre dépôt

1. Reliez le dépôt GitHub au Worker. Laissez la commande de build vide et gardez `npx wrangler deploy`. Désactivez les previews et Cloudflare Access.
2. Générez `MCP_HTTP_TOKEN` et gardez-le dans un gestionnaire de mots de passe. Votre client MCP a besoin de la même valeur.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

3. Après le déploiement, ajoutez `REFRACT_TOKEN` et `MCP_HTTP_TOKEN` dans **Settings → Variables and Secrets**, avec le type **Secret**. Les variables du formulaire de build ne sont pas transmises au serveur.
4. Dans **Domains**, activez `workers.dev` s’il est désactivé.
5. Ouvrez `/health`, qui doit répondre `{"status":"ok"}`. Sur une nouvelle adresse, le HTTPS peut échouer pendant quelques minutes.

### Changer de compte Refract

Remplacez `REFRACT_TOKEN` par une clé de l’autre compte, puis déployez. L’URL et `MCP_HTTP_TOKEN` ne changent pas. Un serveur utilise un seul compte Refract à la fois.

### Comportement et limites

**État.** Un seul Durable Object traite tous les appels. Son stockage conserve les approbations en attente et les gardes de conflit de `reorder_list`, qui survivent donc aux redémarrages. Les fenêtres de débit, le quota Refract et la reprise des écritures incertaines restent en mémoire et repartent de zéro quand l’objet redémarre.

**Accès des clients.** `MCP_HTTP_TOKEN` et l’OAuth avec `MCP_OAUTH_*` fonctionnent. `MCP_HTTP_CLIENTS_FILE` et l’OAuth vers Refract (`REFRACT_OAUTH_*`) demandent un disque durable et sont refusés. `MCP_APPROVAL_STATE_DIR`, `PORT`, `MCP_HTTP_HOST` et `MCP_SHUTDOWN_GRACE_MS` n’ont pas d’effet.

**Variables.** Modifiez `vars` dans `wrangler.jsonc` : un déploiement remplace les valeurs réglées dans le tableau de bord. Le profil est `read-only`.

**Offre gratuite.** `MCP_MAX_UPSTREAM_REQUESTS` vaut `50`, la limite de requêtes sortantes par appel. Un gros export ou une grosse analyse peut renvoyer `MCP_REQUEST_BUDGET_EXCEEDED` ; augmentez la valeur avec une offre payante. L’offre gratuite limite aussi le temps processeur, qui n’a pas été mesuré avec un vrai compte. [Limites de Workers](https://developers.cloudflare.com/workers/platform/limits/)

**Essai local.** Copiez `.dev.vars.example` vers `.dev.vars`, ignoré par Git, remplissez les deux jetons et lancez `npm run dev:worker`.

## Connecter Meta Muse

Le serveur doit être accessible en HTTPS public. Commencez avec le profil `read-only`.

1. Dans une nouvelle conversation Muse, envoyez ce message avec votre propre URL :

```text
Create a custom connector named Clap. It's a remote MCP server: transport Streamable HTTP, URL https://<your-worker-url>/mcp. It authenticates with a bearer token sent as "Authorization: Bearer <token>". Ask me for the token through your secure prompt. Once connected, list the available tools and don't take any action yet.
```

2. Saisissez `MCP_HTTP_TOKEN` uniquement dans la fenêtre sécurisée de Muse, sans le mot `Bearer`. Ne le collez jamais dans la conversation.
3. Vérifiez une lecture : « Avec Clap, montre-moi 5 titres de ma bibliothèque, sans rien modifier. »

Avec `read-write` ou `full`, le serveur ne demande pas d’accord pour certaines écritures, comme une note privée ou un ajout à la liste à voir. Voir les [approbations](outils/commun.md#approbations) et les [profils](securite-des-acces.md#profils).
