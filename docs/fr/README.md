# Clap

[![CI](https://github.com/Samy-Abd/clap-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Samy-Abd/clap-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](../../LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![MCP server](https://img.shields.io/badge/MCP-server-blue)](https://modelcontextprotocol.io/)

<a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Samy-Abd/clap-mcp"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" height="40"></a>
<a href="https://deploy.cloud.run/?git_repo=https://github.com/Samy-Abd/clap-mcp.git"><img src="https://deploy.cloud.run/button.svg" alt="Run on Google Cloud" height="40"></a>

[English version](../../README.md)

Clap est un serveur MCP (Model Context Protocol) pour les films, séries et animes de votre compte Refract. Il permet à un client MCP de consulter votre bibliothèque, d’enregistrer vos visionnages, de noter des œuvres, de gérer des listes, de synchroniser les changements et d’exporter vos données. Il fonctionne en local (stdio) ou à distance (Streamable HTTP).

Clap est un projet indépendant, non affilié à Refract ni approuvé par Refract.

**État.** Les tests utilisent des réponses Refract simulées. La lecture a été essayée avec un vrai compte Refract, sur Cloudflare Workers avec Meta Muse. Les écritures et un vrai fournisseur OAuth n’ont pas été vérifiés. Vous pouvez lancer l’[essai en lecture seule](essai-reel.md) sur votre compte.

La documentation principale est en anglais. Ces pages en sont l’équivalent français.

## Ce que vous pouvez demander

- « Qu’est-ce que je regarde ensuite ? »
- « Enregistre le film que j’ai vu hier soir et mets-lui 8, en privé. »
- « Crée une liste privée Week-end et ajoute ces trois films. »
- « Combien de temps ai-je regardé chaque mois cette année ? »
- « Exporte mes notes en CSV. »

## Démarrage rapide

Il faut Node.js 20 ou plus récent et une clé personnelle Refract. Le paquet n’est pas publié sur npm : clonez le dépôt.

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
```

Ajoutez ensuite le serveur à votre client MCP. Beaucoup de clients utilisent ce format `mcpServers` ; vérifiez la documentation du vôtre.

```json
{
  "mcpServers": {
    "clap": {
      "command": "node",
      "args": ["/absolute/path/to/clap-mcp/bin/clap-mcp.js"],
      "env": {
        "REFRACT_TOKEN": "replace-with-your-refract-token",
        "MCP_TOOL_PROFILE": "read-only"
      }
    }
  }
}
```

Redémarrez le client et demandez-lui d’afficher votre bibliothèque. Le [guide de démarrage](demarrage.md) explique comment créer la clé, choisir les scopes et vérifier que tout marche. Ne versionnez jamais un fichier qui contient votre jeton.

## Déployer

Les boutons en haut de cette page exigent que ce dépôt soit public. Ils démarrent en `read-only` et demandent vos jetons. Railway n’a pas besoin de bouton : créez un service à partir du dépôt. Lisez [HTTP et déploiement](http-et-deploiement.md) avant la mise en ligne.

## Choisir ce que Clap peut faire

`MCP_TOOL_PROFILE` vaut **`read-only`** par défaut.

| Profil | Accès |
| --- | --- |
| `read-only` | Consultation, analyses et synchronisation. |
| `read-write` | Ajoute les écritures, sans suppression ni retrait. |
| `full` | Tous les outils, suppressions et export compris. |

Les actions sensibles demandent votre accord dans un formulaire qui affiche l’œuvre ou la liste visée. Il faut un client MCP qui gère les formulaires. Voir [les approbations](outils/commun.md#approbations).

Le serveur répond en anglais par défaut. Réglez [`MCP_LANGUAGE=fr`](configuration.md#langue) pour avoir en français les descriptions d’outils, les formulaires, les messages d’erreur et l’aide en ligne de commande. Les codes et les noms de champs ne changent jamais.

## Outils

| Outil | Usage |
| --- | --- |
| [`search_library`](outils/consultation.md#outil-search_library) | Chercher par titre ou identifiant externe. |
| [`get_game_library`](outils/jeux.md#outil-get_game_library) | Consulter la bibliothèque de jeux (expérimental, sur activation). |
| [`get_game_library_entry`](outils/jeux.md#outil-get_game_library_entry) | Consulter un jeu de la bibliothèque (expérimental, sur activation). |
| [`search_games`](outils/jeux.md#outil-search_games) | Rechercher un jeu de la bibliothèque par titre (expérimental, sur activation). |
| [`get_game_playthroughs`](outils/jeux.md#outil-get_game_playthroughs) | Consulter les parties (expérimental). |
| [`get_game_sessions`](outils/jeux.md#outil-get_game_sessions) | Consulter les séances de jeu (expérimental). |
| [`get_game_ratings`](outils/jeux.md#outil-get_game_ratings) | Consulter les notes de jeux (expérimental). |
| [`get_list_games`](outils/jeux.md#outil-get_list_games) | Consulter les jeux d’une liste (expérimental). |
| [`get_game_calendar`](outils/jeux.md#outil-get_game_calendar) | Consulter les sorties prévues (expérimental). |
| [`get_game_stats`](outils/jeux.md#outil-get_game_stats) | Consulter les statistiques de jeux (expérimental). |
| [`get_game_changes`](outils/jeux.md#outil-get_game_changes) | Synchroniser les jeux (expérimental). |
| [`resolve_game`](outils/jeux.md#outil-resolve_game) | Résoudre un identifiant de catalogue avec approbation (expérimental). |
| [`set_game_status`](outils/jeux.md#outil-set_game_status) | Ajouter un jeu ou modifier son statut (expérimental). |
| [`set_game_play`](outils/jeux.md#outil-set_game_play) | Modifier une partie (expérimental). |
| [`log_game_session`](outils/jeux.md#outil-log_game_session) | Enregistrer une séance datée (expérimental). |
| [`set_game_rating`](outils/jeux.md#outil-set_game_rating) | Définir une note et sa visibilité (expérimental). |
| [`remove_game_rating`](outils/jeux.md#outil-remove_game_rating) | Retirer une note de jeu (expérimental). |
| [`modify_list_games`](outils/jeux.md#outil-modify_list_games) | Ajouter ou retirer un jeu d’une liste (expérimental). |
| [`remove_game_from_library`](outils/jeux.md#outil-remove_game_from_library) | Retirer un jeu et ses données (expérimental). |
| [`get_library`](outils/consultation.md#outil-get_library) | Lire la bibliothèque. |
| [`get_library_entry`](outils/consultation.md#outil-get_library_entry) | Lire une œuvre et sa note. |
| [`get_watchlist`](outils/consultation.md#outil-get_watchlist) | Lire la liste à voir. |
| [`get_up_next`](outils/consultation.md#outil-get_up_next) | Voir les prochains épisodes à regarder. |
| [`get_calendar`](outils/consultation.md#outil-get_calendar) | Voir les épisodes à venir. |
| [`get_stats`](outils/consultation.md#outil-get_stats) | Lire les statistiques du profil. |
| [`get_analytics`](outils/consultation.md#outil-get_analytics) | Analyser les visionnages dans le temps. |
| [`get_history`](outils/visionnages-notes.md#outil-get_history) | Lire l’historique des visionnages. |
| [`log_watch`](outils/visionnages-notes.md#outil-log_watch) | Enregistrer un film ou marquer un épisode vu. |
| [`remove_watch`](outils/visionnages-notes.md#outil-remove_watch) | Supprimer un visionnage. |
| [`get_ratings`](outils/visionnages-notes.md#outil-get_ratings) | Lire les notes. |
| [`set_rating`](outils/visionnages-notes.md#outil-set_rating) | Noter une œuvre ou un épisode. |
| [`remove_rating`](outils/visionnages-notes.md#outil-remove_rating) | Supprimer une note. |
| [`set_status`](outils/bibliotheque.md#outil-set_status) | Changer le statut d’une œuvre. |
| [`set_watchlist`](outils/bibliotheque.md#outil-set_watchlist) | Ajouter à la liste à voir ou en retirer. |
| [`remove_from_library`](outils/bibliotheque.md#outil-remove_from_library) | Retirer une œuvre et ses données. |
| [`get_lists`](outils/listes.md#outil-get_lists) | Lire vos listes. |
| [`get_list_items`](outils/listes.md#outil-get_list_items) | Lire le contenu d’une liste. |
| [`create_list`](outils/listes.md#outil-create_list) | Créer une liste. |
| [`update_list`](outils/listes.md#outil-update_list) | Modifier une liste. |
| [`modify_list_items`](outils/listes.md#outil-modify_list_items) | Ajouter ou retirer une œuvre. |
| [`reorder_list`](outils/listes.md#outil-reorder_list) | Réordonner une liste. |
| [`delete_list`](outils/listes.md#outil-delete_list) | Supprimer une liste. |
| [`get_changes`](outils/synchronisation-export.md#outil-get_changes) | Synchroniser les changements. |
| [`export_data`](outils/synchronisation-export.md#outil-export_data) | Exporter en JSON ou CSV. |

## Documentation

| Objectif | Page |
| --- | --- |
| Installer Clap et faire un premier appel | [Démarrage](demarrage.md) |
| Comprendre les approbations, la pagination et les erreurs | [Comportements communs](outils/commun.md) |
| Trouver une variable d’environnement | [Configuration](configuration.md) |
| Héberger le serveur | [HTTP et déploiement](http-et-deploiement.md) |
| Gérer les profils, les scopes et l’accès des clients | [Sécurité des accès](securite-des-acces.md) |
| Résoudre un problème | [Dépannage](depannage.md) |
| Essayer sur un vrai compte | [Essai réel](essai-reel.md) |
| Comprendre le code | [Architecture](architecture.md) |
| Contribuer | [Contribuer](contribuer.md) |

Voir aussi la [politique de sécurité](politique-de-securite.md), les [changements](changements.md) et les exemples : [client stdio](../../examples/mcp-stdio.json), [fichier de clients HTTP](../../examples/clients.example.json), [Docker](../../examples/docker-run.sh).

## Licence

Le code est distribué sous [licence MIT](../../LICENSE). Cette licence ne couvre ni la marque, ni l’API, ni les données de Refract. L’usage de l’API est soumis aux [conditions de l’API Refract](https://getrefract.app/developers/terms).
