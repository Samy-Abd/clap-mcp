# Clap

Serveur MCP (Model Context Protocol) pour les films, séries et animes de votre compte Refract : consulter, noter, enregistrer des visionnages, gérer des listes, synchroniser et exporter. Il fonctionne en local (stdio) ou à distance (Streamable HTTP).

Projet indépendant, non affilié à Refract ni approuvé par Refract.

Les tests utilisent des réponses simulées. Rien n’a été vérifié avec un vrai compte Refract, un vrai fournisseur OAuth ou une image Docker construite et lancée en local.

## Installation

Node.js 20 ou plus récent est requis. Le paquet n’est pas publié sur npm : clonez le dépôt.

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
node bin/clap-mcp.js --help
```

| Commande | Rôle |
| --- | --- |
| `node bin/clap-mcp.js` | Serveur stdio (`npm start`). |
| `node bin/clap-mcp.js http` | Serveur HTTP (`npm run start:http`). |
| `node bin/clap-mcp.js token` | Génère un jeton client HTTP et son empreinte. |
| `node bin/clap-mcp.js --help` | Aide. `--version` affiche la version. |

## Démarrage rapide en stdio

Ajoutez le serveur à la configuration de votre client MCP. Beaucoup de clients utilisent la forme `mcpServers` ; vérifiez celle du vôtre.

```json
{
  "mcpServers": {
    "clap": {
      "command": "node",
      "args": ["/chemin/absolu/vers/clap-mcp/bin/clap-mcp.js"],
      "env": {
        "REFRACT_TOKEN": "remplacez-par-votre-jeton-refract",
        "MCP_TOOL_PROFILE": "read-only"
      }
    }
  }
}
```

Le même exemple : [examples/mcp-stdio.json](examples/mcp-stdio.json). Ne versionnez pas un fichier qui contient votre jeton.

## Configuration minimale

- Stdio : `REFRACT_TOKEN` (ou les variables [`REFRACT_OAUTH_*`](docs/securite-des-acces.md#oauth-vers-refract)).
- HTTP : la même chose, plus une authentification des clients, par exemple `MCP_HTTP_TOKEN` (32 caractères au moins).

Donnez au jeton Refract les seuls [scopes](docs/securite-des-acces.md#scopes-refract) utiles. Toutes les variables : [configuration](docs/configuration.md).

## Choisir un profil

`MCP_TOOL_PROFILE` vaut **`read-only` par défaut**. Pour écrire, choisissez `read-write` ou `full`.

| Profil | Accès |
| --- | --- |
| `read-only` | Consultation, synchronisation, analyses. |
| `read-write` | Ajoute les écritures, sans suppression ni retrait. |
| `full` | Tous les outils, export compris. |

L’export se règle avec `MCP_EXPORT_DATASETS`. `log_watch` demande une confirmation par défaut (`MCP_CONFIRM_LOG_WATCH=false` la supprime). Les confirmations affichent les titres et exigent un client qui gère les formulaires MCP.

## Outils

| Outil | Usage |
| --- | --- |
| [`search_library`](docs/outils/consultation.md#outil-search_library) | Chercher par titre ou identifiant externe. |
| [`get_library`](docs/outils/consultation.md#outil-get_library) | Lire la bibliothèque. |
| [`get_library_entry`](docs/outils/consultation.md#outil-get_library_entry) | Lire une œuvre et sa note. |
| [`get_watchlist`](docs/outils/consultation.md#outil-get_watchlist) | Lire la liste à voir. |
| [`get_up_next`](docs/outils/consultation.md#outil-get_up_next) | Prochains épisodes. |
| [`get_calendar`](docs/outils/consultation.md#outil-get_calendar) | Calendrier des épisodes. |
| [`get_stats`](docs/outils/consultation.md#outil-get_stats) | Statistiques du profil. |
| [`get_analytics`](docs/outils/consultation.md#outil-get_analytics) | Analyses des visionnages. |
| [`get_history`](docs/outils/visionnages-notes.md#outil-get_history) | Historique des visionnages. |
| [`log_watch`](docs/outils/visionnages-notes.md#outil-log_watch) | Enregistrer un visionnage. |
| [`remove_watch`](docs/outils/visionnages-notes.md#outil-remove_watch) | Supprimer un visionnage. |
| [`get_ratings`](docs/outils/visionnages-notes.md#outil-get_ratings) | Lire les notes. |
| [`set_rating`](docs/outils/visionnages-notes.md#outil-set_rating) | Attribuer une note. |
| [`remove_rating`](docs/outils/visionnages-notes.md#outil-remove_rating) | Supprimer une note. |
| [`set_status`](docs/outils/bibliotheque.md#outil-set_status) | Changer un statut. |
| [`set_watchlist`](docs/outils/bibliotheque.md#outil-set_watchlist) | Modifier la liste à voir. |
| [`remove_from_library`](docs/outils/bibliotheque.md#outil-remove_from_library) | Retirer une œuvre et ses données. |
| [`get_lists`](docs/outils/listes.md#outil-get_lists) | Lire les listes. |
| [`get_list_items`](docs/outils/listes.md#outil-get_list_items) | Lire le contenu d’une liste. |
| [`create_list`](docs/outils/listes.md#outil-create_list) | Créer une liste. |
| [`update_list`](docs/outils/listes.md#outil-update_list) | Modifier une liste. |
| [`modify_list_items`](docs/outils/listes.md#outil-modify_list_items) | Ajouter ou retirer une œuvre. |
| [`reorder_list`](docs/outils/listes.md#outil-reorder_list) | Réordonner une liste. |
| [`delete_list`](docs/outils/listes.md#outil-delete_list) | Supprimer une liste. |
| [`get_changes`](docs/outils/synchronisation-export.md#outil-get_changes) | Synchroniser les changements. |
| [`export_data`](docs/outils/synchronisation-export.md#outil-export_data) | Exporter en JSON ou CSV. |

## Documentation

- [Comportements communs](docs/outils/commun.md) : approbations, résultats, reprises.
- [Configuration](docs/configuration.md)
- [HTTP et déploiement](docs/http-et-deploiement.md) : Docker, Railway, Cloud Run, `/health`.
- [Sécurité des accès](docs/securite-des-acces.md)
- [Dépannage](docs/depannage.md)
- [Politique de sécurité](SECURITY.md) · [Changements](CHANGELOG.md)
- Exemples : [stdio](examples/mcp-stdio.json), [fichier de clients](examples/clients.example.json), [Docker](examples/docker-run.sh)

## Développement

```sh
npm ci
npm run lint
npm test
npm run test:coverage
```

`npm run check:live` vérifie les outils de lecture sur un vrai compte Refract, sans rien écrire. Suivez d’abord [le guide d’essai](docs/essai-reel.md).

`npm run lint` vérifie la syntaxe (`scripts/lint.js`), puis lance ESLint. `npm test` exécute les fichiers `test/*.test.js`, deux au plus en parallèle. La CI GitHub Actions lance lint et tests avec Node.js 20, 22 et 24 sur Linux et Windows, un audit des dépendances, la couverture sur Node 24 et la construction de l’image Docker sans publication.

## Licence

Le code est distribué sous [licence MIT](LICENSE). Cette licence ne couvre ni la marque, ni l’API, ni les données de Refract. L’usage de l’API reste soumis aux [conditions de l’API Refract](https://getrefract.app/developers/terms). Contrat de l’API : [OpenAPI Refract](https://getrefract.app/v1/openapi.json).
