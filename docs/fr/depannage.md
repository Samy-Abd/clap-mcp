# Dépannage

[English version](../troubleshooting.md)

Les messages sont cités en français, tels que le serveur les affiche avec `MCP_LANGUAGE=fr`. Sans ce réglage, ils sont en anglais : voyez la page anglaise. Fiez-vous au champ `code`, identique dans les deux langues.

Chaque erreur d’outil donne `code` et `message`. Gardez le `request_id` quand il est présent. Si `uncertain` vaut `true`, **vérifiez l’état dans Refract avant de relancer une écriture**.

## Pannes de démarrage

Le serveur écrit un message sur stderr et s’arrête. Regardez les journaux du client MCP.

| Message | Cause | Solution |
| --- | --- | --- |
| REFRACT_TOKEN doit être défini dans l’environnement (…) | Aucun accès à Refract n’est configuré. | Réglez `REFRACT_TOKEN` ou les variables OAuth, dans l’environnement du serveur. |
| REFRACT_TOKEN contient un espace, un retour à la ligne ou un caractère non ASCII. (…) | La clé a été copiée avec des caractères en trop. | Copiez de nouveau la clé, sans guillemets. |
| Configuration ambiguë : REFRACT_TOKEN et … sont définis. (…) | Les deux modes d’authentification sont définis. | Gardez un seul mode. |
| REFRACT_OAUTH_CLIENT_ID est requis (…)<br>REFRACT_OAUTH_REFRESH_TOKEN est requis (…)<br>REFRACT_OAUTH_CLIENT_SECRET doit contenir des caractères ASCII visibles. | Une valeur OAuth manque ou est invalide. | Corrigez la variable nommée. |
| REFRACT_OAUTH_STATE_DIR est requis et doit être un chemin absolu. | Dossier d’état absent ou chemin relatif. | Donnez un chemin absolu. |
| REFRACT_OAUTH_STATE_DIR (…) doit être un dossier accessible à son seul propriétaire (0700). | Le dossier ne peut pas être créé, ou d’autres y ont accès. | Mettez-le en `0700`, ou visez un sous-dossier que le serveur crée. |
| État OAuth illisible (…) | L’état enregistré ne correspond pas au jeton initial ou à l’identifiant client. | Restaurez ces valeurs, ou supprimez le fichier après une nouvelle autorisation. |
| MCP_TOOL_PROFILE doit valoir full, read-only ou read-write. | Profil inconnu. | Utilisez une des trois valeurs. |
| MCP_EXPORT_DATASETS accepte uniquement library, watchlist, history, ratings, lists et list_items. | Jeu de données inconnu. | Corrigez la liste. |
| MCP_CONFIRM_LOG_WATCH doit valoir true ou false.<br>MCP_AUDIT_LOG doit valoir true ou false. | Booléen invalide. | Écrivez `true` ou `false`, en minuscules. |
| MCP_… doit être un entier entre 1 et …. | Une limite est hors bornes ou non entière. | Voir les [limites d’exécution](configuration.md#limites-dexécution). |
| MCP_SHUTDOWN_GRACE_MS doit être un entier de 0 à 9000. | Délai d’arrêt hors bornes. | Utilisez 0 à 9000. |
| MCP_APPROVAL_STATE_DIR doit être un chemin absolu privé.<br>MCP_APPROVAL_STATE_DIR (…) ne peut pas être créé. | Chemin relatif, ou emplacement où le serveur ne peut pas écrire. | Donnez un chemin absolu dans un emplacement modifiable. |
| MCP_LANGUAGE must be en or fr. | Langue inconnue. Ce message est toujours en anglais. | Utilisez `en` ou `fr`. |
| PORT doit être un entier de 0 à 65535. | Port invalide. | Corrigez `PORT`. |
| MCP_HTTP_HOST doit être une adresse IP ou localhost. | Un nom d’hôte a été donné. | Utilisez une adresse IP ou `localhost`. |
| Configurez MCP_HTTP_TOKEN, MCP_HTTP_CLIENTS_FILE ou MCP_OAUTH_ISSUER pour authentifier les clients. | HTTP n’a aucune authentification des clients. | Configurez une [méthode](securite-des-acces.md#accès-des-clients-http). |
| MCP_HTTP_TOKEN doit être un jeton Bearer valide d’au moins 32 caractères. | Jeton trop court ou avec des caractères interdits. | Générez-en un nouveau. |
| MCP_HTTP_TOKEN doit être distinct de REFRACT_TOKEN et des secrets Refract OAuth. | Un secret Refract a été réutilisé. | Générez un jeton distinct. |
| MCP_HTTP_TOKEN_EXPIRES_AT doit être une date RFC 3339 avec fuseau.<br>MCP_HTTP_TOKEN_EXPIRES_AT exige MCP_HTTP_TOKEN. | Date invalide, ou date sans jeton. | Écrivez une date comme `2027-06-30T23:59:59Z`, avec `MCP_HTTP_TOKEN` défini. |
| MCP_HTTP_CLIENTS_FILE doit être un chemin absolu.<br>MCP_HTTP_CLIENTS_FILE est absent, illisible ou invalide. | Le fichier de clients est inutilisable. | Vérifiez le chemin, le JSON et les [règles des champs](securite-des-acces.md#fichier-de-clients). |
| OAuth exige MCP_OAUTH_ISSUER, MCP_OAUTH_RESOURCE et MCP_OAUTH_ALLOWED_SUBJECTS.<br>MCP_OAUTH_ALLOWED_SUBJECTS doit contenir au moins un identifiant sub. | Configuration OAuth incomplète. | Réglez les trois variables. |
| MCP_OAUTH_… doit être une URL https (…)<br>MCP_OAUTH_RESOURCE doit être l’URL publique exacte du point d’entrée, terminée par /mcp. | URL invalide. | Utilisez `https` sans paramètres ni fragment ; la ressource finit par `/mcp`. |
| … est déjà utilisé. (…)<br>Le système interdit d’écouter sur …. (…)<br>… n’est pas une adresse de cette machine. (…)<br>Erreur du serveur HTTP MCP (…). | Le serveur ne peut pas écouter à cette adresse et sur ce port. | Suivez le message : arrêtez l’autre programme, ou changez `PORT` ou `MCP_HTTP_HOST`. |
| Argument inconnu : … | Argument de ligne de commande inconnu. | Lancez `node bin/clap-mcp.js --help`. |

`Profil MCP actif : …` et `Clap MCP HTTP listening on …` ne sont pas des erreurs.

## Problèmes courants

| Symptôme | Cause | Solution |
| --- | --- | --- |
| Un outil n’apparaît pas. | Le profil par défaut est `read-only`. | Réglez `MCP_TOOL_PROFILE`, puis redémarrez. |
| `export_data` n’apparaît pas. | Aucun jeu n’est autorisé. | Réglez `MCP_EXPORT_DATASETS`. |
| Erreur de validation sans `code`. | Les arguments ne respectent pas le schéma de l’outil. | Corrigez les arguments. |
| Le client affiche une ligne JSON sur stderr. | C’est le journal d’audit. | Rien à corriger. Voir le [journal d’audit](securite-des-acces.md#journal-daudit). |

## Statuts HTTP

| Statut | Cause | Solution |
| --- | --- | --- |
| `401` | Jeton absent, invalide ou expiré, ou deux en-têtes `Authorization`. | Envoyez `Authorization: Bearer <token>` ; vérifiez l’expiration. |
| `403` | En-tête `Origin` présent ; ou, en OAuth, `sub` non autorisé ou aucun scope `clap:*`. | Utilisez un client hors navigateur ; corrigez la liste ou les scopes. |
| `404` | Mauvais chemin. | Utilisez `/mcp` ou `/health`. |
| `405` | `/health` ou métadonnées appelées autrement que par `GET` ou `HEAD`. | Utilisez `GET`. |
| `429` | Trop de refus depuis une adresse. | Attendez `Retry-After` ; corrigez le jeton. |
| `500` | Échec inattendu du serveur. | Réessayez, puis signalez-le. |
| `503` | Serveur en cours d’arrêt, ou émetteur OAuth ou clés injoignables. | Attendez ; vérifiez l’émetteur. |

Ce `429` diffère de `RATE_LIMITED` et `MCP_RATE_LIMITED`, qui sont des erreurs d’outil.

## Confirmations

Fonctionnement : [approbations](outils/commun.md#approbations).

| Symptôme | Cause | Solution |
| --- | --- | --- |
| `CONFIRMATION_UNAVAILABLE` | Client HTTP en version de protocole 2025. | Utilisez MCP `2026-07-28`, ou stdio. Pour `log_watch` seulement : `MCP_CONFIRM_LOG_WATCH=false`. |
| Aucun formulaire et l’écriture échoue. | Le client ne gère pas les formulaires MCP. | Utilisez un client qui les gère. |
| `INVALID_CONFIRMATION` | Accord refusé, expiré (10 min), déjà utilisé ou pour d’autres arguments. | Relancez l’appel. |
| Échec seulement en hébergement. | La reprise a atteint un autre processus, ou le serveur a redémarré. | Gardez une instance ; réglez `MCP_APPROVAL_STATE_DIR`. |
| `APPROVAL_STORAGE_UNAVAILABLE` | Verrou resté dans `MCP_APPROVAL_STATE_DIR`, fichier abîmé ou dossier sans droit d’écriture. | Voir [conservation des approbations](outils/commun.md#conservation-des-approbations). |

## Refract

| Code | Que faire |
| --- | --- |
| `INVALID_TOKEN` | Vérifiez le jeton ou reconnectez le compte. |
| `INSUFFICIENT_SCOPE` | Ajoutez le scope requis, voir [les scopes](securite-des-acces.md#scopes-refract). |
| `NOT_FOUND` | Vérifiez l’identifiant avec un outil de consultation. |
| `CONFLICT` | Consultez la ressource. Voir les détails ci-dessous. |
| `INVALID_CURSOR` | Reprenez les mêmes arguments, ou recommencez sans curseur. |
| `INVALID_REQUEST` | Vérifiez les paramètres. |
| `WRITE_REFUSED` | L’état actuel interdit la modification. |
| `FAVORITES_CAP` | Retirez un favori avant d’en ajouter. |
| `SMART_LIST_UNSUPPORTED` | Choisissez une liste ordinaire. |
| `IN_LIBRARY` | L’œuvre a un autre statut ou un historique. Utilisez `set_status` si c’est voulu. |
| `IDEMPOTENCY_KEY_IN_USE` | La demande est encore en cours. Vérifiez l’état avant de recommencer. |
| `IDEMPOTENCY_KEY_MISMATCH` | Utilisez une nouvelle clé pour une nouvelle demande. |
| `IDEMPOTENCY_KEY_MISSING` | Fournissez `idempotency_key`. |
| `SYNC_RESET_REQUIRED` | Refaites une synchronisation complète avec un nouveau curseur. |
| `RATE_LIMITED` | Attendez au moins `retry_after_seconds`. |
| `UNAVAILABLE`, `SERVER_ERROR`, `HTTP_ERROR` | Réessayez plus tard. |

Détails (`detail`) de `CONFLICT` : `duplicate_list_name` (nom déjà pris), `ITEM_ALREADY_IN_LIST`, `stale_item_set` (relisez la liste), `remove_rewatches_first` (supprimez d’abord les revisionnages), `unlisted_rewatches` (revisionnages importés sans date, à gérer dans Refract). Les autres codes Refract sont transmis tels quels.

## Connexion et réponses

| Code | Que faire |
| --- | --- |
| `NETWORK_ERROR` | Vérifiez la connexion. Aucune reprise automatique. |
| `REQUEST_CANCELLED` | Relancez si nécessaire. |
| `INVALID_RESPONSE` | Réponse inexploitable. Après une écriture, vérifiez l’état. |
| `REFRACT_ERROR` | Erreur non classée. Réessayez, puis transmettez le code à l’administrateur. |

Reprises faites par le serveur : [reprises automatiques](outils/commun.md#reprises-automatiques).

## Écritures et approbations

| Code | Que faire |
| --- | --- |
| `CONFIRMATION_UNAVAILABLE`, `INVALID_CONFIRMATION` | Voir les [confirmations](#confirmations). |
| `STALE_ITEM_SET` | La liste a changé. Relisez-la avec `get_list_items`. |
| `STALE_LIBRARY_ENTRY` | L’œuvre a changé depuis l’aperçu. Relancez. |
| `LIST_PAGE_LIMIT` | Liste trop grande pour la vérification. Modifiez-la dans Refract. |
| `INVALID_LIST_METADATA` | Le nom ou la description contient une valeur sensible. Retirez-la. |
| `MCP_PRECONDITION_CHANGED` | L’état a changé pendant l’attente. Consultez puis recommencez. |
| `WRITE_OUTCOME_UNCERTAIN` | Vérifiez l’état avant toute reprise. |
| `OPERATION_IN_PROGRESS` | Attendez la fin de l’opération identique, puis vérifiez. |
| `IDEMPOTENCY_WINDOW_EXPIRED` | Plus de reprise automatique. Vérifiez l’état. |
| `IDEMPOTENCY_CAPACITY_REACHED` | Trop d’écritures incertaines. Vérifiez-les ou redémarrez le serveur. |

## Limites et accès

Les variables sont décrites dans la [configuration](configuration.md#limites-dexécution).

| Code | Que faire |
| --- | --- |
| `MCP_ACCESS_DENIED` | Action interdite par le [profil](securite-des-acces.md#profils). |
| `MCP_RATE_LIMITED` | Attendez avant de rappeler. |
| `MCP_CONCURRENCY_LIMIT` | Attendez la fin des appels en cours. |
| `MCP_UPSTREAM_QUOTA` | Attendez `retry_after_seconds`. |
| `MCP_TIME_BUDGET_EXCEEDED`, `MCP_REQUEST_BUDGET_EXCEEDED`, `MCP_UPSTREAM_BYTES_EXCEEDED` | Utilisez `limit` et `cursor`, des filtres ou une période plus courte. |
| `MCP_RESPONSE_TOO_LARGE` | Demandez des pages plus petites. |
| `MCP_RESULT_TOO_LARGE` | Paginez. Pour `get_library`, retirez `sort_by`. |
| `MCP_SHUTTING_DOWN` | Le serveur s’arrête. Reconnectez-vous après le redémarrage. |

## Authentification Refract en OAuth

| Code | Que faire |
| --- | --- |
| `REFRACT_REAUTH_REQUIRED` | Suivez la [réautorisation](securite-des-acces.md#réautorisation). |
| `REFRACT_TOKEN_UNAVAILABLE` | Le renouvellement a échoué. Réessayez plus tard. |
| `REFRACT_CREDENTIALS_STATE` | Vérifiez le dossier d’état : droits, verrou abandonné, jeton initial modifié. |

## Demander de l’aide sans divulguer de secret

1. Relevez les versions :

```sh
node --version
node bin/clap-mcp.js --version
git rev-parse --short HEAD
```

2. Notez le système, le transport (stdio ou HTTP), le profil et le client MCP.
3. Copiez le `code`, le `message` et le `request_id` de l’erreur, ou le message de démarrage, et la ligne d’audit correspondante.
4. Avant de publier, retirez jetons, clés, en-têtes `Authorization`, fichier de clients, contenu des dossiers d’état, titres et notes personnels, chemins locaux. Ne collez jamais tel quel votre environnement ou la configuration du client.
5. Si un secret a fuité, révoquez-le tout de suite. Pour une faille, suivez la [politique de sécurité](politique-de-securite.md) au lieu d’un ticket public.
