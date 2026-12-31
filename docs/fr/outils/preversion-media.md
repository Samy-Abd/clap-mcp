# Outils expérimentaux pour les médias

[English version](../../tools/media-preview.md)

Définissez `MCP_EXPERIMENTAL_MEDIA=true` dans la configuration du serveur et redémarrez pour activer les lectures expérimentales. Les écritures et la résolution de catalogue exigent également `MCP_EXPERIMENTAL_MEDIA_WRITES=true`, un profil autorisant l’écriture et une approbation à usage unique dans un client MCP de confiance. Les retraits exigent `full`. Clap bloque une écriture si l’état observé a changé depuis l’aperçu. Ces routes Refract en préversion peuvent changer ou devenir indisponibles. [Approbations](commun.md#approbations) · [Statut de publication](https://getrefract.app/developers/changelog#unreleased)

## Outil `get_favorites`

`library:read`. Paramètres facultatifs `type` (`movie` ou `show`, les deux par défaut), `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les œuvres et leur date `favorited_at`. Suivez `next_cursor` tant que `has_more` vaut vrai, en gardant les filtres. Relisez toute la liste pour synchroniser les favoris, qui sont absents du flux de changements.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_favorites","arguments":{"type":"show","limit":25}}}
```

## Outil `add_favorite`

`library:read` pour l’aperçu et `library:write` pour l’écriture. Paramètre requis `id`, l’identifiant `ids.refract` du film ou de la série. `data` contient le favori enregistré. Un nouveau favori est ajouté en fin de liste sur le profil, même si l’œuvre est absente de la bibliothèque ou n’a pas été vue. Refract peut renvoyer `FAVORITES_CAP` quand la catégorie est pleine.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"add_favorite","arguments":{"id":"s_example"}}}
```

## Outil `remove_favorite`

`library:read`, `library:write` et profil `full`. Paramètre requis `id`, l’identifiant `ids.refract` du film ou de la série. Cette opération retire le favori du profil. Un `204` renvoie dans `data` les champs `id` et `favorited: false`.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"remove_favorite","arguments":{"id":"s_example"}}}
```

## Outil `get_resume_positions`

`history:read`. Paramètres facultatifs `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les positions de films ou d’épisodes, la progression, l’état, la source et la date de mise à jour. Suivez `next_cursor` tant que `has_more` vaut vrai. Relisez toutes les positions pour les synchroniser, car elles sont absentes du flux de changements.

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_resume_positions","arguments":{"limit":25}}}
```

## Outil `set_resume_position`

`history:read`, `history:write`. Paramètres requis `type` (`movie` ou `episode`) et `id` (`ids.refract` du film ou de la série). Pour un épisode, indiquez `season` (0–10 000) et `number` (1–100 000) en numérotation TMDB. Pour un film, omettez-les. Paramètres requis `position_seconds` (0–604 800), `duration_seconds` (strictement positive, au plus 604 800) et `state` (`playing`, `paused` ou `stopped`). Les secondes peuvent être décimales. À partir de 90 %, Refract efface la position et Clap exige `full`. `data` contient la position, ou la cible et `cleared: true` après un `204`. Cette opération n’enregistre aucun visionnage.

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"set_resume_position","arguments":{"type":"episode","id":"s_example","season":2,"number":4,"position_seconds":900.5,"duration_seconds":2100,"state":"paused"}}}
```

## Outil `clear_resume_position`

`history:read`, `history:write` et profil `full`. Paramètres requis `type` et `id`, avec `season` et `number` en numérotation TMDB pour un épisode et omis pour un film. Efface la position quelle que soit sa source, y compris un serveur média. `data` contient la cible et `cleared: true` après un `204`.

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"clear_resume_position","arguments":{"type":"movie","id":"m_example"}}}
```

## Outil `get_rewatches`

`history:read`. Paramètres facultatifs `limit` (1–200, défaut 50) et `cursor` (première page par défaut). `data` contient les revisionnages d’épisodes, de saisons et de séries, avec leur propre `id`. Suivez `next_cursor` tant que `has_more` vaut vrai. `get_changes` inclut déjà les changements `show_rewatch`. Un historique importé non daté peut compter dans les totaux sans entrée datée.

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_rewatches","arguments":{"limit":25}}}
```

## Outil `log_episode_rewatch`

`history:write`. Ajoutez `library:read` pour afficher le titre et le contexte du revisionnage. Paramètres requis `show_id` (`ids.refract`), `season` (0–10 000) et `number` (1–100 000) en numérotation TMDB, et `idempotency_key` (un UUID par revisionnage voulu). `watched_at` est facultatif, au format RFC 3339 avec décalage ou `Z`, à l’heure de l’envoi par défaut. Gardez la même clé et les mêmes arguments pour rejouer le même revisionnage. `data` contient `result` (`rewatched` ou `duplicate`), `rewatch` ou null, et `revisit_ticked`. L’opération peut cocher l’épisode dans la reprise en cours. Refract refuse un épisode encore non vu avec `CONFLICT` et `detail: not_watched`, et déduplique les visionnages à moins de 30 minutes d’écart.

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"log_episode_rewatch","arguments":{"show_id":"s_example","season":2,"number":4,"idempotency_key":"c1f0a1de-3b0e-4d0c-9a53-5f0f3c1d7e21"}}}
```

## Outil `remove_episode_rewatch`

`history:read`, `history:write` et profil `full`. Paramètre requis `id`, l’identifiant du revisionnage obtenu via `get_rewatches`. Le formulaire identifie l’épisode et le jour du visionnage. Un revisionnage de saison ou de série entière renvoie `CONFLICT` avec `detail: remove_in_app`. Après un `204`, `data` contient `id` et `removed: true`.

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"remove_episode_rewatch","arguments":{"id":"rewatch_example"}}}
```

## Outil `resolve_episode`

`library:read`, profil MCP autorisant l’écriture et approbation explicite, car la résolution peut ajouter une œuvre au catalogue. Paramètres requis `id_type` (`tmdb`, `tvdb` ou `imdb`) et `id` (chiffres pour TMDB et TheTVDB ou `tt` suivi de chiffres pour IMDb, au plus 36 caractères). Pour un identifiant d’épisode, omettez les coordonnées. Pour un identifiant de série, fournissez `season` (0–10 000) et `number` (1–100 000) avec `numbering` facultatif (`tmdb` par défaut, `tvdb` ou `absolute`). En numérotation absolue, seul `number` est obligatoire. `data` contient zéro ou un épisode avec `ids.refract` de la série et les coordonnées TMDB pour les écritures Clap. Refract peut renvoyer `UNAVAILABLE` avec `Retry-After`.

```json
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"resolve_episode","arguments":{"id_type":"tvdb","id":"371572","season":1,"number":3,"numbering":"tvdb"}}}
```

## Référence d’implémentation

[Gestionnaires et approbations](../../../src/media-preview.js) · [Client et pagination](../../../src/refract-client.js) · [Schémas de réponse](../../../src/output-schemas.js) · [Tests MCP](../../../test/media-preview.test.js)
