# Essai sur un vrai compte

[English version](../live-check.md)

Ce guide sert à vérifier les outils sur votre compte Refract. Il y a deux parties :

1. **Lecture seule** : une commande, `npm run check:live`. Elle n’écrit rien.
2. **Écritures** : des étapes à la main, sur des œuvres de test et une liste privée de test.

## Partie 1 : lecture seule

### Ce que fait la commande

Elle lance le serveur en stdio en mode `read-only` (export `library` et `lists` autorisé) et appelle chaque outil de lecture avec de petites limites. Elle affiche une ligne par appel, en anglais (`SKIPPED`, `FAILED`) ou, avec `MCP_LANGUAGE=fr`, en français :

- `OK` : l’outil a répondu. Le nombre d’éléments et la durée sont affichés.
- `IGNORÉ` : rien à lire, avec la raison (par exemple, bibliothèque vide).
- `ÉCHEC` : le code d’erreur et le `request_id`. Pour `INSUFFICIENT_SCOPE`, le scope à ajouter est indiqué.

La dernière ligne est `Total : … OK, … IGNORÉ, … ÉCHEC (… s).`. La commande ne montre ni titre, ni note, ni date, ni identifiant, ni jeton. Elle ne fait que lire. Le code de sortie est `0` si rien n’échoue, `1` sinon. Il lui faut `REFRACT_TOKEN` ; les variables OAuth ne doivent pas être définies.

### Étape 1 : créer une clé de courte durée

1. Dans Refract, allez dans **Intégrations → Accès et applications connectées**.
2. Créez une clé `rfk_…`.
3. Cochez seulement `library:read`, `history:read`, `ratings:read` et `lists:read`.
4. Choisissez une durée courte, par exemple 1 jour.

### Étape 2 : mettre la clé dans la session

Collez la clé quand l’invite la demande. Elle n’est ni écrite dans un fichier, ni tapée sur la ligne de commande. Elle n’entre donc pas dans l’historique.

**Windows PowerShell 5.1** :

```powershell
$secure = Read-Host "REFRACT_TOKEN" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:REFRACT_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
Remove-Variable secure, bstr
```

**bash (Git Bash, Linux, macOS)** :

```bash
read -rs -p "REFRACT_TOKEN: " REFRACT_TOKEN && export REFRACT_TOKEN && echo
```

### Étape 3 : lancer la vérification

Dans la même session, à la racine du dépôt, après `npm ci` :

```sh
npm run check:live
```

### Étape 4 : lire le résultat

- Tout est `OK` : les outils de lecture fonctionnent avec votre compte.
- `IGNORÉ` : il n’y a rien à lire pour cet outil. Ce n’est pas une erreur.
- `ÉCHEC` : notez le code et le `request_id`. Pour `INSUFFICIENT_SCOPE`, ajoutez le scope à la clé, puis relancez.

### Limites de la vérification

- `get_analytics` lit tout l’historique, puis compte les 30 derniers jours. D’autres outils lisent aussi plusieurs pages (par exemple `search_library`).
- Les écritures et suppressions ne sont pas testées.
- Le scope indiqué vient de la description de l’outil. Refract n’indique pas le scope manquant.

## Partie 2 : essai des écritures (à la main)

Ces étapes modifient votre compte. Il faut un client MCP qui gère les formulaires d’accord.

Accords : `log_watch` (par défaut), `set_status` vers `completed` pour un film, et toute suppression ou tout retrait vous demandent un accord. Les suppressions et retraits exigent aussi le profil `full` : `remove_watch`, `remove_rating`, `remove_from_library`, `delete_list`, et `remove` dans `set_watchlist` et `modify_list_items`. Utilisez `full` pour tout l’essai. Voir [approbations](outils/commun.md#approbations).

### Démarrer le serveur

Créez une seconde clé de courte durée avec `library:write`, `history:write`, `ratings:write` et `lists:write`, et placez-la comme à l’étape 2. Démarrez ensuite un serveur HTTP local :

**Windows PowerShell 5.1** :

```powershell
$env:MCP_TOOL_PROFILE = "full"
$env:MCP_HTTP_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
$env:MCP_HTTP_TOKEN | Set-Clipboard
node bin/clap-mcp.js http
```

**bash** :

```bash
export MCP_TOOL_PROFILE=full
export MCP_HTTP_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")"
echo "$MCP_HTTP_TOKEN"
node bin/clap-mcp.js http
```

Connectez votre client à `http://127.0.0.1:8080/mcp` avec ce jeton en `Authorization: Bearer`. Le client doit gérer MCP `2026-07-28` sur HTTP. Sinon, utilisez [stdio](configuration.md#stdio-avec-écritures) avec `MCP_TOOL_PROFILE` à `full`.

### Étapes

Choisissez deux **œuvres de test** (A et B) : des films peu connus, ni vus ni enregistrés. La **liste privée de test** est créée à l’étape 5. Pour obtenir l’`ids.refract` d’une œuvre absente de votre bibliothèque, utilisez `search_library` avec un identifiant externe (cela peut l’ajouter au catalogue Refract). Lisez le titre affiché dans chaque demande d’accord. Vérifiez chaque effet dans Refract, puis annulez-le.

| # | Outil | Accord | Effet attendu | Annulation |
| --- | --- | --- | --- | --- |
| 1 | `set_watchlist` (`add`) | non | L’œuvre A est dans la liste à voir (`get_watchlist`). | `set_watchlist` (`remove`), accord, `full`. Faites-le avant l’étape 2. |
| 2 | `set_rating` (`private`) | non | La note est dans `get_ratings`. | `remove_rating`, accord, `full`. |
| 3 | `log_watch` | oui | Un visionnage est enregistré (`get_history`). | `remove_watch` avec l’identifiant de séance, accord, `full`. |
| 4 | `set_status` (`completed`) | oui, pour un film | Le statut passe à terminé. Pour un film, un premier visionnage peut être enregistré. | `remove_watch` sur ce visionnage (accord, `full`), puis vérifiez la liste à voir. |
| 5 | `create_list` (`private`) | non | La liste est dans `get_lists`. | Étape 7. |
| 6 | `modify_list_items` (`add`) ×2, `reorder_list` | non, liste privée | Les œuvres A et B sont dans la liste et leur ordre change. | `modify_list_items` (`remove`), accord, `full`. |
| 7 | `delete_list` | oui, `full` | La liste de test disparaît. | Aucun retour arrière : recréez la liste si besoin. |

### À éviter sauf besoin : `remove_from_library`

**Attention** : `remove_from_library` efface **définitivement** le statut, les visionnages, la note et la critique d’une œuvre. Ce n’est pas réversible. Il exige `full` et un accord.

Pour le tester :

1. Ajoutez une œuvre de test à la bibliothèque, sans rien d’autre.
2. Vérifiez qu’elle y est.
3. Retirez-la avec `remove_from_library` et acceptez.

Ne testez jamais cet outil sur une œuvre que vous suivez ou notez.

## Nettoyage

1. Supprimez la liste de test et vérifiez que les œuvres de test n’ont plus d’entrée dans la liste à voir, de note ni de visionnage.
2. Relancez `npm run check:live` pour vérifier les lectures.
3. Arrêtez le serveur (`Ctrl+C`), puis effacez les variables :

```powershell
Remove-Item Env:REFRACT_TOKEN, Env:MCP_HTTP_TOKEN, Env:MCP_TOOL_PROFILE -ErrorAction SilentlyContinue
```

```bash
unset REFRACT_TOKEN MCP_HTTP_TOKEN MCP_TOOL_PROFILE
```

4. Dans Refract, supprimez les clés dans **Intégrations → Accès et applications connectées**.

Ne collez jamais une clé dans une conversation, un ticket ou un fichier.
