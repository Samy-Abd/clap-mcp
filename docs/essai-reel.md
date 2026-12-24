# Essai sur un vrai compte

Ce guide sert à vérifier les outils MCP sur votre compte Refract réel.

Il y a deux parties :

1. **Lecture seule** : une commande, `npm run check:live`. Elle n'écrit rien.
2. **Écritures** : une liste d'étapes à faire à la main, sur une œuvre de test et une liste privée de test.

## Partie 1 : lecture seule

### Ce que fait la commande

`npm run check:live` lance le serveur en mode lecture seule et appelle chaque outil de lecture avec de petites limites. Elle affiche une ligne par outil :

- `OK` : l'outil a répondu. Le nombre d'éléments et la durée sont affichés.
- `IGNORÉ` : rien à lire, avec la raison (par exemple, bibliothèque vide).
- `ÉCHEC` : le code d'erreur Refract et le `request_id` sont affichés. Si le code est `INSUFFICIENT_SCOPE`, le scope à ajouter est indiqué.

La commande ne montre ni titre, ni note, ni date, ni identifiant, ni jeton. Elle ne fait que des requêtes GET.

Le code de sortie est `0` si rien n'échoue, et `1` s'il y a au moins un échec.

### Étape 1 : créer une clé de courte durée

1. Dans Refract, allez dans **Intégrations → Accès et applications connectées**.
2. Créez une clé `rfk_…`.
3. Cochez seulement ces scopes de lecture :
   - `library:read`
   - `history:read`
   - `ratings:read`
   - `lists:read`
4. Choisissez une durée courte, par exemple 1 jour.

### Étape 2 : mettre la clé dans la session

Collez la clé quand le script vous la demande. Elle n'est ni écrite dans un fichier, ni tapée sur la ligne de commande. Elle n'entre donc pas dans l'historique.

**Windows PowerShell 5.1** :

```powershell
$secure = Read-Host "Clé Refract" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:REFRACT_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
Remove-Variable secure, bstr
```

**Git Bash (bash)** :

```bash
read -rs -p "Clé Refract : " REFRACT_TOKEN && export REFRACT_TOKEN && echo
```

### Étape 3 : lancer la vérification

```bash
npm run check:live
```

### Étape 4 : lire le résultat

- Si tout est `OK`, les outils de lecture fonctionnent avec votre compte.
- Si une ligne est `IGNORÉ`, il n'y a rien à lire pour cet outil. Ce n'est pas une erreur.
- Si une ligne est `ÉCHEC`, notez le code et le `request_id`. Pour `INSUFFICIENT_SCOPE`, ajoutez le scope indiqué à la clé, puis relancez.

### Étape 5 : supprimer la clé

Faites les deux actions :

1. Dans la session, effacez la variable :
   - PowerShell : `Remove-Item Env:REFRACT_TOKEN`
   - bash : `unset REFRACT_TOKEN`
2. Dans Refract, supprimez la clé dans **Intégrations → Accès et applications connectées**.

Ne collez jamais la clé dans une conversation, un ticket ou un fichier.

### Limites de la vérification

- `get_analytics` lit tout l'historique. Les autres outils ne lisent que quelques éléments.
- Les écritures ne sont pas testées par cette commande.
- Les scopes indiqués pour un échec sont ceux de la description de chaque outil. Refract n'indique pas le scope manquant dans sa réponse.

## Partie 2 : essai des écritures (à faire à la main)

Ces étapes modifient votre compte. Faites-les dans un client MCP, avec un serveur lancé en `MCP_TOOL_PROFILE=read-write`. Les outils de suppression demandent `MCP_TOOL_PROFILE=full`.

Avant de commencer, choisissez :

- une **œuvre de test** : un film peu connu que vous n'avez pas encore vu ;
- une **liste privée de test** : créée pour l'essai, et supprimée à la fin.

Lisez bien le titre affiché dans chaque demande d'accord. Pour chaque étape, vérifiez l'effet dans Refract, puis annulez-le.

| # | Outil | Effet attendu | Comment annuler |
|---|---|---|---|
| 1 | `set_watchlist` (action `add`) | L'œuvre apparaît dans la liste à voir. `get_watchlist` la montre. | `set_watchlist` (action `remove`) |
| 2 | `set_rating` | La note apparaît dans `get_ratings`. | `remove_rating` |
| 3 | `log_watch` | Un visionnage est enregistré. `get_history` le montre. | `remove_watch` avec l'identifiant du visionnage |
| 4 | `set_status` (`completed`) | Le statut passe à terminé. Pour un film, un premier visionnage peut aussi être enregistré. | `remove_watch` sur ce visionnage, puis `set_status` avec l'ancien statut |
| 5 | `create_list` | Une liste privée est créée. `get_lists` la montre. | `delete_list` à la fin de l'essai |
| 6 | `modify_list_items` (action `add`) puis `reorder_list` | L'œuvre est dans la liste, et l'ordre change. | `modify_list_items` (action `remove`) |
| 7 | `delete_list` | La liste de test disparaît. | Aucun retour arrière : recréez la liste si besoin. |

### Étape à éviter sauf cas précis : `remove_from_library`

**Attention** : `remove_from_library` efface **définitivement** de la bibliothèque le statut, les visionnages, la note et la critique de l'œuvre. Ce n'est pas réversible.

Si vous voulez tester cet outil :

1. Ajoutez une œuvre de test à la bibliothèque, sans rien d'autre.
2. Vérifiez qu'elle est bien dans la bibliothèque.
3. Retirez-la avec `remove_from_library`, et confirmez quand l'outil le demande.

Ne testez jamais cet outil sur une œuvre que vous suivez ou notez.

### Nettoyage après l'essai

- Supprimez la liste privée de test.
- Retirez l'œuvre de test de la liste à voir, et supprimez sa note et ses visionnages de test.
- Relancez `npm run check:live` pour vérifier que les lectures sont toujours correctes.
