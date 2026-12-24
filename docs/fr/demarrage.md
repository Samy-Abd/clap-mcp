# Démarrage

[English version](../getting-started.md)

Ce guide va du clone du dépôt à une première réponse, en lecture seule.

## 1. Installer

Il faut [Node.js](https://nodejs.org) 20 ou plus récent et Git.

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
node bin/clap-mcp.js --version
```

La dernière commande affiche la version. Si elle échoue, vérifiez `node --version`.

## 2. Créer une clé Refract

Dans Refract, ouvrez **Intégrations → Accès et applications connectées** et créez une clé personnelle (`rfk_…`). Ne cochez que ces scopes pour l’instant :

- `library:read`
- `history:read`
- `ratings:read`
- `lists:read`

Donnez une date d’expiration à la clé. Ne la mettez ni dans une conversation, ni dans un ticket, ni dans un fichier versionné. [Authentification Refract](https://getrefract.app/developers/authentication)

## 3. Relier votre client MCP

Ajoutez ce serveur à la configuration de votre client. Utilisez le chemin absolu de votre clone. Sous Windows, écrivez-le avec des barres obliques, par exemple `C:/Users/vous/clap-mcp/bin/clap-mcp.js`.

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

Le nom et le format du fichier dépendent du client. Trois choses comptent : la commande, son argument et les variables d’environnement. Redémarrez le client après la modification.

## 4. Faire un premier appel

Demandez à votre client :

- « Montre cinq œuvres de ma bibliothèque Refract. »
- « Quels sont mes prochains épisodes ? »

Le client doit appeler `get_library` ou `get_up_next`. Si aucun outil n’apparaît ou si un appel échoue, ouvrez le [dépannage](depannage.md).

Vous pouvez aussi tester tous les outils de lecture dans un terminal avec l’[essai réel](essai-reel.md). Il n’affiche aucune donnée personnelle.

## 5. Autoriser les écritures

Faites-le seulement quand vous en avez besoin.

1. Ajoutez à la clé Refract les [scopes d’écriture](securite-des-acces.md#scopes-refract) utiles.
2. Réglez `MCP_TOOL_PROFILE` sur `read-write`, ou sur `full` pour les suppressions, les retraits et l’export.
3. Redémarrez le client.

Certaines écritures ouvrent un formulaire d’approbation. Lisez le titre affiché avant d’accepter. Si votre client ne gère pas les formulaires, ces appels sont refusés. Pour `log_watch` seulement, `MCP_CONFIRM_LOG_WATCH=false` désactive le formulaire.

Commencez par une action facile à annuler, comme ajouter un film à la liste à voir.

## Pour la suite

- [Comportements communs et recettes](outils/commun.md)
- [Toutes les variables d’environnement](configuration.md)
- [Héberger Clap en HTTP](http-et-deploiement.md)
