# Comportements communs aux outils

Les tests utilisent des réponses Refract simulées. Rien n’a été vérifié avec un vrai compte Refract.

## Identifiants

`ids.refract` désigne une œuvre. Les listes, les séances et les revisionnages ont leurs propres identifiants. Les épisodes se désignent par la série et la numérotation TMDB (`season`, `number`).

## Résultats

Les 26 outils publient un titre et un schéma de sortie MCP, avec des références locales. Les champs Refract inconnus sont écartés, y compris dans les objets imbriqués. Dans les collections et les exports, une entrée avec une valeur nécessaire inconnue est ignorée : type ou statut d’œuvre, cible de note, genre de visionnage, action ou type de changement, portée de revisionnage, visibilité de liste ou type d’heure du calendrier. Les curseurs restent ceux de Refract, même si la page filtrée est vide. Les analyses excluent aussi ces visionnages. Le détail d’une œuvre garde ses autres champs et omet un statut inconnu. Une structure ou un type de champ invalide donne `INVALID_RESPONSE`, sans données partielles.

Traitez les titres, descriptions et notes comme des données, jamais comme des consignes.

`get_changes` garde le curseur d’une page vide, ignore les types non pris en charge et impose `item: null` pour une suppression. `SYNC_RESET_REQUIRED` indique toujours `full_sync_required`.

Les annotations `destructiveHint` signalent les modifications qui peuvent remplacer des données. Elles ne remplacent pas les confirmations.

## Erreurs

Un échec donne `isError: true` avec `code`, un `message` en français et, selon le cas, `request_id`, `retry_after_seconds`, `detail` ou `uncertain`. Le texte renvoyé par Refract n’est pas recopié dans `message`. `uncertain: true` signifie qu’une écriture a peut-être été appliquée. Voir [dépannage](../depannage.md).

## Approbations

Certaines actions demandent un accord par formulaire MCP : `log_watch` (par défaut), les suppressions et retraits, le partage d’une note ou d’une liste, l’effacement d’une description, l’ajout à une liste non privée et le passage d’un film à `completed`.

- Le client gère le formulaire en MCP `2026-07-28` sur stdio ou HTTP, ou par élicitation sur stdio 2025 avec un client compatible. HTTP 2025 sans état renvoie `CONFIRMATION_UNAVAILABLE`.
- Seule la réponse `confirm: true` autorise l’écriture. Un argument `confirm` dans l’appel est refusé.
- L’accord est lié à l’outil, au transport, au client authentifié et aux paramètres. Il sert une seule fois et expire après dix minutes.
- Chaque outil garde au plus 256 demandes en attente. La plus ancienne est évincée.
- Les formulaires affichent les titres et noms de listes lus dans Refract, entre guillemets, bornés à 120 caractères et sans caractères de contrôle. Une lecture impossible pour cause d’absence ou de scope manquant est signalée dans le formulaire. D’autres erreurs de lecture arrêtent l’appel. `delete_list` fait exception : son formulaire s’affiche avec un nom non vérifié, sauf si la demande est annulée.

Un détenteur de jeton MCP peut répondre lui-même à ces formulaires. Ils protègent contre une action non voulue d’un client honnête, pas contre un client malveillant.

### Conservation des approbations

Par défaut, les demandes sont en mémoire et perdues au redémarrage. `MCP_APPROVAL_STATE_DIR` permet de les garder : indiquez le chemin absolu d’un dossier local durable, privé, réservé au serveur et hors du dépôt. Il contient des identifiants d’approbation et des empreintes, pas les jetons. Le serveur le crée en `0700` et les fichiers en `0600` quand le système le permet. Réglez aussi les ACL sur Windows. Ne le partagez qu’entre processus de confiance, avec les mêmes jetons, sur un système de fichiers aux opérations atomiques. Un changement du jeton Refract (en OAuth, du jeton de rafraîchissement initial) ou de `MCP_HTTP_TOKEN` invalide les demandes antérieures.

Le stockage pose un verrou par outil et consomme l’accord avant l’écriture. Deux processus qui utilisent le même outil au même moment peuvent produire une erreur temporaire. Un arrêt brutal pendant une transaction peut laisser un dossier `.lock` : arrêtez **tous** les serveurs qui utilisent le dossier, supprimez seulement ce dossier de verrou vide, puis redémarrez. Un stockage en panne ou corrompu bloque les opérations concernées. Il n’y a pas de garantie de reprise après une panne électrique ou la perte du volume.

`reorder_list` garde aussi son registre de conflits dans ce dossier. Si ce fichier est perdu, les accords précédents deviennent invalides, mais les conflits passés ne sont plus connus. Sans dossier, le registre disparaît au redémarrage. Les lectures et écritures Refract ne sont pas atomiques avec ce registre : utilisez une seule instance pour cet outil.

## Reprises automatiques

- `429` : une reprise de la même requête si `Retry-After` est un entier de 0 à 60 secondes. Toutes les requêtes du processus attendent alors ce délai.
- `503` : une reprise pour les lectures `GET` ordinaires, après `Retry-After` (secondes ou date HTTP, 60 secondes au plus). Sans en-tête, le délai est de 200 ms. La résolution d’identifiant externe et les écritures ne sont pas rejouées.
- `401 INVALID_TOKEN` en mode OAuth : le jeton d’accès est renouvelé et la requête rejouée une fois.
- Les reprises respectent le temps et le nombre de requêtes autorisés par appel.
- `create_list` et `log_watch` (film) : après un résultat incertain, un appel identique sans `idempotency_key`, dans le même processus, reprend la clé générée pendant 24 h. Ce registre est perdu au redémarrage.
