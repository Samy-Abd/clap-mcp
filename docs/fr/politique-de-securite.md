# Politique de sécurité

[English version](../../SECURITY.md)

## Modèle de menace

- **Un seul compte.** Une instance agit avec un seul compte Refract. Il n’y a pas de séparation des données entre ses clients.
- **Le client MCP est de confiance.** Celui qui détient un jeton MCP peut appeler les outils de son profil et répondre lui-même aux demandes d’approbation. L’approbation évite les erreurs d’un client honnête. Elle n’arrête pas un client malveillant.
- **Le contenu Refract est une donnée.** Titres, descriptions et notes peuvent contenir un texte qui ressemble à une consigne. Le client et le modèle ne doivent pas l’exécuter. Le serveur borne et cite ce texte dans les formulaires, mais ne peut pas empêcher un modèle de le suivre.
- **Secrets.** Les jetons viennent de l’environnement. Le serveur les écarte des journaux et des réponses. Ce filtrage ne protège pas contre un accès à la machine, à l’environnement du processus ou à ses dossiers d’état.
- **Hors périmètre.** Machine hôte compromise, proxy ou TLS mal configuré, client MCP compromis.

## Réglages conseillés

- Gardez le profil `read-only` tant que vous n’écrivez pas.
- Donnez au jeton Refract les seuls scopes nécessaires.
- Laissez `MCP_CONFIRM_LOG_WATCH` et `MCP_AUDIT_LOG` actifs.
- Limitez `MCP_EXPORT_DATASETS`.
- En HTTP : un jeton par client avec `MCP_HTTP_CLIENTS_FILE` ou OAuth, des dates d’expiration, HTTPS obligatoire.
- Ne versionnez aucun secret. Protégez les dossiers d’état et le fichier de clients.
- Révoquez tout de suite un jeton exposé.

Détails : [sécurité des accès](securite-des-acces.md).

## Signaler une faille

N’ouvrez pas de ticket public avec les détails. Utilisez le signalement privé de GitHub : onglet **Security** du dépôt, puis **Report a vulnerability**. Le propriétaire du dépôt doit l’activer (**Settings → Code security → Private vulnerability reporting**). Si le bouton est absent, ouvrez un ticket qui demande un canal privé, sans détail technique.

N’envoyez jamais de jeton réel.
