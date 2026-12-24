# Contribuer

[English version](../../CONTRIBUTING.md)

## Préparer le projet

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
npm run lint
npm test
```

Il faut Node.js 20 ou plus récent. Un compte Refract n’est pas nécessaire : les tests remplacent le réseau par des réponses simulées et de faux jetons.

| Commande | Usage |
| --- | --- |
| `npm run lint` | Vérification de la syntaxe, puis ESLint. |
| `npm test` | Tous les fichiers `test/*.test.js`, deux à la fois. |
| `node --test test/export-data.test.js` | Un seul fichier de test. |
| `npm run test:coverage` | Tests avec rapport de couverture. |
| `npm run check:live` | Essai en lecture seule sur un vrai compte. Lisez d’abord [le guide](essai-reel.md). |

## Règles

- Ne commitez jamais un jeton, un titre réel venu d’un compte ou un dossier d’état.
- N’appelez jamais la vraie API Refract dans un test.
- Ne changez un test que si le comportement voulu change. Testez les nouveaux comportements et leurs échecs.
- Dans un test, attendez une condition avec une durée limite. Ne comptez pas sur un court délai fixe.
- Mettez à jour ensemble les pages anglaises et françaises. L’anglais est la version principale.
- Écrivez chaque texte affiché sous la forme `t('English', 'Français')`, avec `src/language.js`. `test/language.test.js` le vérifie.
- Ajoutez une ligne aux [changements](changements.md) pour tout ce qu’un utilisateur peut remarquer.

L’[architecture](architecture.md) explique le code et la façon d’ajouter un outil.

## Pull requests

Travaillez sur une branche et ouvrez une pull request vers `main`. La CI lance lint et tests avec Node.js 20, 22 et 24, sous Linux et Windows. Elle audite aussi les dépendances, mesure la couverture et construit l’image Docker. Attendez que tous les contrôles passent avant de fusionner.

Signalez les failles en privé, comme l’explique la [politique de sécurité](politique-de-securite.md).
