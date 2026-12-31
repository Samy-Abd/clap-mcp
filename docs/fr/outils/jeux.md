# Outils expérimentaux pour les jeux

[English version](../../tools/games.md)

Définissez `MCP_EXPERIMENTAL_GAMES=true` côté serveur Clap et redémarrez-le pour activer les lectures de jeux dans tous les profils. Sur Cloudflare Workers, configurez le déploiement puis redéployez. La préversion peut changer ou devenir indisponible. L’exception couvre les routes documentées utilisées ici et les champs ou options de requête liés aux jeux sur les routes partagées. [Guide des jeux Refract](https://getrefract.app/developers/games) · [Statut de publication](https://getrefract.app/developers/changelog#unreleased)

Les écritures et la résolution de catalogue exigent aussi `MCP_EXPERIMENTAL_GAME_WRITES=true`, un profil autorisant l’écriture et une approbation explicite dans un client MCP de confiance qui présente les formulaires à l’utilisateur. Chaque action exige un nouvel accord. Si l’état observé change, l’écriture s’arrête et un nouvel aperçu est nécessaire. Consultez l’effet précis dans le formulaire. Les erreurs courantes sont `INSUFFICIENT_SCOPE`, `INVALID_CONFIRMATION`, `MCP_PRECONDITION_CHANGED` et `RATE_LIMITED`. [Approbations](commun.md#approbations)

## Outil `get_game_library`

Consultez une page de jeux et leurs parties actuelles.

| Paramètre | Valeurs | Par défaut |
| --- | --- | --- |
| `status` | `planned`, `in_progress`, `completed`, `on_hold` ou `dropped` | tous les statuts |
| `limit` | 1 à 200 | 50 |
| `cursor` | Curseur opaque de la page précédente | première page |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_game_library","arguments":{"status":"planned","limit":25}}}
```

**Résultat.** `data` contient les entrées de la bibliothèque. Suivez `next_cursor` tant que `has_more` vaut vrai, en gardant les mêmes filtres et la même taille de page. Un curseur invalide ou incompatible peut renvoyer `INVALID_CURSOR`.

## Outil `get_game_library_entry`

Consultez un jeu de la bibliothèque du membre. Le paramètre requis `id` est son `ids.refract`, obtenu dans la bibliothèque ou la recherche. Il comporte 1 à 64 lettres ASCII, chiffres, tirets ou tirets bas.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_game_library_entry","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35"}}}
```

**Résultat.** `data` contient les identifiants, le titre, le statut, la possession, les dates, la partie actuelle et la reprise si disponibles. Le champ `rating` apparaît lorsque Refract le renvoie pour un jeton doté de `ratings:read`. La partie actuelle peut être nulle. Un jeu absent de la bibliothèque peut renvoyer `NOT_FOUND`.

## Outil `search_games`

Recherchez des jeux dans la bibliothèque du membre. Le paramètre requis `query` comporte 1 à 512 caractères, dont au moins un caractère hors espace blanc. La recherche compare une partie du titre ou du titre original, sans tenir compte de la casse, des accents latins et des espaces autour du texte. La résolution d’identifiants externes peut ajouter des entrées au catalogue Refract. Elle passe par l’outil resolve_game qui exige une approbation. [Contrat de recherche](https://getrefract.app/v1/openapi.json)

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_games","arguments":{"query":"Witcher"}}}
```

**Résultat.** `data` contient les identifiants, titres, années et statuts disponibles des jeux correspondants. Un résultat vide inclut un message. Au-delà de 200 correspondances, `truncated` vaut vrai. Les erreurs Refract et les budgets de requêtes peuvent interrompre le parcours. [Erreurs et limites communes](commun.md)

## Outil `get_game_playthroughs`

`history:read`. Paramètres facultatifs `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les parties avec le jeu, le numéro, le temps, la progression, les plateformes et les dates. Suivez `next_cursor` tant que `has_more` vaut vrai.

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_game_playthroughs","arguments":{"limit":25}}}
```

## Outil `get_game_sessions`

`history:read`. Paramètres facultatifs `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les séances datées de la plus ancienne à la plus récente, avec identifiant, jeu, minutes et source. Le temps non daté ne figure dans aucune séance. Suivez `next_cursor` tant que `has_more` vaut vrai.

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_game_sessions","arguments":{"limit":25}}}
```

## Outil `get_game_ratings`

`ratings:read`. Paramètres facultatifs `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les notes de 1 à 10 et les dates associées. Suivez `next_cursor` tant que `has_more` vaut vrai.

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_game_ratings","arguments":{"limit":25}}}
```

## Outil `get_list_games`

`lists:read`. Paramètre requis `list_id`. Paramètres facultatifs `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les jeux, leurs positions, leurs notes de liste et leurs dates. Une liste intelligente renvoie `SMART_LIST_UNSUPPORTED`. Suivez `next_cursor` tant que `has_more` vaut vrai.

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_list_games","arguments":{"list_id":"list_weekend"}}}
```

## Outil `get_game_calendar`

`library:read`. Paramètres facultatifs `start` (`YYYY-MM-DD`, aujourd’hui dans le fuseau du membre par défaut) et `days` (1–31, défaut 7). La réponse contient `start`, `end`, `timezone` et `data` avec les jeux et leurs jours de sortie sans horaire.

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"get_game_calendar","arguments":{"days":7}}}
```

## Outil `get_game_stats`

`history:read`. Aucun argument. `data` contient `play_minutes`, `played` et `finished`. Le temps de jeu total inclut le temps non daté et toutes les parties.

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_game_stats","arguments":{}}}
```

## Outil `get_game_changes`

`library:read`. Ajoutez `history:read` pour les changements de parties et de séances, et `ratings:read` pour les changements de notes. Sans argument, capturez le `cursor` de départ avant un instantané complet. Avec `cursor`, le paramètre facultatif `limit` va de 1 à 500 (défaut 100). Chaque page renvoie `data` pour les jeux, `has_more` et `next_cursor`. Gardez le curseur même si la page est vide. En cas de `410 SYNC_RESET_REQUIRED`, reprenez un instantané complet. Certains changements de possession ou de replay nécessitent une nouvelle lecture.

```json
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"get_game_changes","arguments":{}}}
```

## Outil `resolve_game`

`library:read`. Paramètres requis `id_type` (`steam`, `igdb` ou `rmdb`) et `id` (chiffres pour Steam et IGDB, UUID pour RMDB). `data` contient zéro ou un jeu. La résolution peut ajouter un jeu au catalogue Refract. Elle exige donc l’activation des écritures, un profil d’écriture et une approbation. Refract peut renvoyer `UNAVAILABLE` avec `Retry-After`.

```json
{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"resolve_game","arguments":{"id_type":"steam","id":"292030"}}}
```

## Outil `set_game_status`

`library:read`, `library:write`. Paramètres requis `id` (`ids.refract`) et `status` (`planned`, `in_progress`, `completed`, `on_hold` ou `dropped`). `data` contient l’entrée résultante. L’aperçu indique le statut actuel ou l’absence du jeu et affiche le statut demandé.

```json
{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"set_game_status","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","status":"planned"}}}
```

## Outil `set_game_play`

`library:read`, `history:write`. Une partie explicite autre que la partie actuelle exige aussi `history:read`. Paramètre requis `id` (`ids.refract`) et au moins un champ à modifier. Champs facultatifs `playtime_minutes` (total, 0–2147483647), `progress_percent` (0–100 ou null), `target` (`hastily`, `normally`, `completely`), `ownership` (`owned`, `subscription`, `borrowed`, `watched` ou null), `edition_id` (UUID RMDB ou null), `platform_ids` (jusqu’à 12 UUID RMDB), `started_on` et `finished_on` (date ou null), `run_number` (1–999, partie actuelle par défaut) et `first_entry` (`total` par défaut, ou `session`, exige les minutes). Les champs omis gardent leur valeur. Les plateformes remplacent la sélection. Une hausse du temps ou de la progression peut créer une séance. La possession `owned` ajoute une copie, et 100 % de progression ou une date de fin peut terminer un replay. Renvoie `data.play` et `data.replay_finished`.

```json
{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"set_game_play","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","playtime_minutes":2800,"progress_percent":70}}}
```

## Outil `log_game_session`

`library:read`, `history:write`. Une partie explicite autre que la partie actuelle exige aussi `history:read`. Paramètres requis `game_id` (`ids.refract`), `minutes` (1–1440), `idempotency_key` (un UUID par séance souhaitée) et exactement l’un de `played_on` (date) ou `played_at` (RFC 3339 avec `Z` ou décalage). Paramètres facultatifs `platform_id` (UUID RMDB) et `run_number` (1–999, partie actuelle par défaut). `data` contient `result` (`logged` ou `merged`), `session` et `play`. Refract peut refuser une date future ou une journée pleine. Les minutes s’ajoutent au total existant. Gardez la même clé et les mêmes arguments pour une reprise sous 24 heures. Après ce délai, vérifiez l’historique avant de renvoyer la séance, car une clé nouvelle ou expirée peut ajouter les minutes deux fois.

```json
{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"log_game_session","arguments":{"game_id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","minutes":95,"played_on":"2024-03-17","idempotency_key":"c1f0a1de-3b0e-4d0c-9a53-5f0f3c1d7e21"}}}
```

## Outil `set_game_rating`

`ratings:read`, `ratings:write`. Paramètres requis `id` (`ids.refract`), `value` (1–10) et `visibility` explicite (`private`, `followers` ou `public`). L’aperçu indique la note précédente et la visibilité demandée. `data` contient la note enregistrée.

```json
{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"set_game_rating","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","value":8,"visibility":"private"}}}
```

## Outil `remove_game_rating`

`ratings:read`, `ratings:write` et profil Clap `full`. Paramètre requis `id` (`ids.refract`). La critique éventuelle est conservée. Après un `204` de Refract, `data` contient `id` et `removed: true`.

```json
{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"remove_game_rating","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35"}}}
```

## Outil `modify_list_games`

`lists:read`, `lists:write`. Paramètres requis `list_id`, `id` du jeu (`ids.refract`) et `action` (`add` ou `remove`). Le retrait exige le profil `full`. L’approbation identifie la liste et le jeu. Un nouveau jeu est ajouté en fin de liste. Un jeu présent garde sa position. Un ajout renvoie l’entrée de liste dans `data`. Un retrait renvoie `list_id`, `id` et `in_list: false` dans `data`.

```json
{"jsonrpc":"2.0","id":17,"method":"tools/call","params":{"name":"modify_list_games","arguments":{"list_id":"list_weekend","id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","action":"add"}}}
```

## Outil `remove_game_from_library`

`library:read`, `library:write`, `history:write`, `ratings:write` et profil Clap `full`. Paramètre requis `id` (`ids.refract`). L’opération efface définitivement le statut, les parties, les séances, la note et la critique. Après un `204` de Refract, `data` contient `id` et `in_library: false`.

```json
{"jsonrpc":"2.0","id":18,"method":"tools/call","params":{"name":"remove_game_from_library","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35"}}}
```

## Référence d’implémentation

[Les outils de jeux](../../../src/game-tools.js) enregistrent les lectures via la politique d’accès et la fabrique de serveurs. [Le client Refract](../../../src/refract-client.js) réutilise les lectures authentifiées, les erreurs et la pagination. [Les schémas de sortie](../../../src/output-schemas.js) projettent les champs des jeux indépendamment des films et des séries. [Les tests MCP](../../../test/game-tools.test.js) vérifient la découverte, les lectures et les erreurs. [Les écritures et leurs approbations](../../../src/game-writes.js) réutilisent les formulaires à usage unique et vérifient l’état relu. [Les schémas de jeux](../../../src/game-schemas.js) servent aux résultats, aux validations des écritures et aux exports.
