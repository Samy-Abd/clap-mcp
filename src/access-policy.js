import { performance } from 'node:perf_hooks';
import { auditMetadata } from './audit-metadata.js';
import { t } from './language.js';
import { gameExportSchemas } from './game-schemas.js';

// This deployment policy restricts the single configured Refract principal.
// It neither grants Refract scopes nor replaces the tools' approval forms.
const gameReads = {
  get_game_library: 'read', get_game_library_entry: 'read', search_games: 'read',
  get_game_playthroughs: 'read',
  get_game_sessions: 'read',
  get_game_ratings: 'read',
  get_list_games: 'read',
  get_game_calendar: 'read',
  get_game_stats: 'read',
  get_game_changes: 'read',
};
const gameWrites = {
  resolve_game: 'write',
  set_game_status: 'write',
  set_game_play: 'write',
  log_game_session: 'write',
  set_game_rating: 'write',
  remove_game_rating: 'remove',
  modify_list_games: 'write',
  remove_game_from_library: 'remove',
};
const toolKinds = Object.freeze({
  ...gameReads, ...gameWrites,
  search_library: 'read', get_library: 'read', get_library_entry: 'read',
  get_history: 'read', get_ratings: 'read', get_up_next: 'read', get_watchlist: 'read',
  get_stats: 'read', get_analytics: 'read', get_calendar: 'read', get_lists: 'read',
  get_list_items: 'read', get_changes: 'read',
  log_watch: 'write', set_rating: 'write', set_status: 'write', set_watchlist: 'write',
  create_list: 'write', update_list: 'write', reorder_list: 'write', modify_list_items: 'write',
  remove_from_library: 'remove', remove_watch: 'remove', remove_rating: 'remove', delete_list: 'remove',
  export_data: 'export',
});
const titles = Object.freeze({
  get_game_playthroughs: t("Experimental · Browse playthroughs", "Expérimental · Consulter les parties"),
  get_game_sessions: t("Experimental · Browse play sessions", "Expérimental · Consulter les séances de jeu"),
  get_game_ratings: t("Experimental · View game ratings", "Expérimental · Consulter les notes de jeux"),
  get_list_games: t("Experimental · View games in a list", "Expérimental · Consulter les jeux d’une liste"),
  get_game_calendar: t("Experimental · View game releases", "Expérimental · Consulter les sorties de jeux"),
  get_game_stats: t("Experimental · View game totals", "Expérimental · Consulter les statistiques de jeux"),
  get_game_changes: t("Experimental · Sync games", "Expérimental · Synchroniser les jeux"),
  resolve_game: t("Experimental · Resolve a game ID", "Expérimental · Résoudre un identifiant de jeu"),
  set_game_status: t("Experimental · Change game status", "Expérimental · Changer le statut d’un jeu"),
  set_game_play: t("Experimental · Change playthrough details", "Expérimental · Modifier une partie"),
  log_game_session: t("Experimental · Log a dated play session", "Expérimental · Enregistrer une séance datée"),
  set_game_rating: t("Experimental · Rate a game", "Expérimental · Noter un jeu"),
  remove_game_rating: t("Experimental · Remove a game rating", "Expérimental · Retirer une note de jeu"),
  modify_list_games: t("Experimental · Change games in a list", "Expérimental · Modifier les jeux d’une liste"),
  remove_game_from_library: t("Experimental · Remove a game from the library", "Expérimental · Retirer un jeu de la bibliothèque"),
  get_game_library: t('Experimental · Browse the games library', 'Expérimental · Consulter la bibliothèque de jeux'),
  get_game_library_entry: t('Experimental · View a game', 'Expérimental · Consulter un jeu'),
  search_games: t('Experimental · Search games', 'Expérimental · Rechercher des jeux'),
  search_library: t('Search the library', 'Rechercher dans la bibliothèque'),
  get_library: t('View the library', 'Consulter la bibliothèque'),
  get_library_entry: t('View a title', 'Consulter une œuvre'),
  get_history: t('View watch history', 'Consulter les visionnages'),
  get_ratings: t('View ratings', 'Consulter les notes'),
  get_up_next: t('View upcoming episodes', 'Voir les prochains épisodes'),
  get_watchlist: t('View the watchlist', 'Consulter la liste à voir'),
  log_watch: t('Log a watch', 'Enregistrer un visionnage'),
  set_rating: t('Set a rating', 'Définir une note'),
  set_status: t('Change the status', 'Modifier le statut'),
  set_watchlist: t('Change the watchlist', 'Modifier la liste à voir'),
  remove_from_library: t('Remove from the library', 'Retirer de la bibliothèque'),
  remove_watch: t('Remove a watch', 'Supprimer un visionnage'),
  remove_rating: t('Remove a rating', 'Supprimer une note'),
  get_stats: t('View statistics', 'Consulter les statistiques'),
  get_analytics: t('Analyze watches', 'Analyser les visionnages'),
  get_calendar: t('View the calendar', 'Consulter le calendrier'),
  get_lists: t('View lists', 'Consulter les listes'),
  create_list: t('Create a list', 'Créer une liste'),
  update_list: t('Edit a list', 'Modifier une liste'),
  reorder_list: t('Reorder a list', 'Réordonner une liste'),
  delete_list: t('Delete a list', 'Supprimer une liste'),
  get_list_items: t('View list items', 'Consulter les éléments d’une liste'),
  modify_list_items: t('Change list items', 'Modifier les éléments d’une liste'),
  get_changes: t('Synchronize changes', 'Synchroniser les changements'),
  export_data: t('Export data', 'Exporter les données'),
});
export const profiles = Object.freeze(['full', 'read-only', 'read-write']);
const standardDatasets = ['library', 'watchlist', 'history', 'ratings', 'lists', 'list_items'];
export const datasets = Object.freeze([...standardDatasets, ...Object.keys(gameExportSchemas)]);

function denied() {
  const output = { code: 'MCP_ACCESS_DENIED', message: t('The MCP configuration forbids this operation.', 'Cette opération est interdite par la configuration MCP.') };
  return { isError: true, structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createAccessPolicy(env = process.env) {
  const profile = env.MCP_TOOL_PROFILE ?? 'read-only';
  const experimentalGames = env.MCP_EXPERIMENTAL_GAMES === 'true';
  const experimentalGameWrites = experimentalGames && env.MCP_EXPERIMENTAL_GAME_WRITES === 'true';
  if (!profiles.includes(profile)) {
    throw new Error(t('MCP_TOOL_PROFILE must be full, read-only or read-write.', 'MCP_TOOL_PROFILE doit valoir full, read-only ou read-write.'));
  }
  const configured = env.MCP_EXPORT_DATASETS;
  let allowedDatasets = profile === 'full' ? standardDatasets : [];
  if (configured !== undefined) {
    if (typeof configured !== 'string') throw new Error(t('MCP_EXPORT_DATASETS must hold valid datasets separated by commas.', 'MCP_EXPORT_DATASETS doit contenir des jeux de données valides séparés par des virgules.'));
    allowedDatasets = configured.trim() === '' ? [] : configured.split(',').map(value => value.trim());
    if (allowedDatasets.some(value => !datasets.includes(value))) {
      throw new Error(t('MCP_EXPORT_DATASETS contains an unknown dataset.', 'MCP_EXPORT_DATASETS contient un jeu de données inconnu.'));
    }
  }
  // Keep the parsed configuration private and stable across HTTP requests.
  const exports = new Set(allowedDatasets.filter(dataset => experimentalGames || !Object.hasOwn(gameExportSchemas, dataset)));
  function isVisible(name) {
    if (Object.hasOwn(gameReads, name) && !experimentalGames) return false;
    if (Object.hasOwn(gameWrites, name) && !experimentalGameWrites) return false;
    const kind = toolKinds[name];
    if (kind === 'export') return exports.size > 0;
    if (kind === 'read') return true;
    if (kind === 'write') return profile !== 'read-only';
    if (kind === 'remove') return profile === 'full';
    return false;
  }
  return Object.freeze({
    profile,
    isKnown(name) { return Object.hasOwn(toolKinds, name); },
    isVisible,
    isAllowed(name, args) {
      if (!isVisible(name)) return false;
      if (profile === 'read-only' && name === 'search_library' && args.id_type !== undefined) return false;
      if (name === 'export_data') return exports.has(args.dataset ?? 'library');
      if (profile === 'read-write') {
        if ((name === 'set_watchlist' || name === 'modify_list_items' || name === 'modify_list_games') && args.action === 'remove') return false;
        if (name === 'update_list' && args.description === null) return false;
      }
      return true;
    },
  });
}

// Registrars use this facade instead of the server directly. The SDK validates
// the original input schema before invoking the gated callback. Disabling uses
// the public SDK API: discovery omits the tool and direct calls are rejected.
export function createPolicyRegistrar(server, policy, budgets, outputs, audit = () => {}) {
  return Object.freeze({
    registerTool(name, config, handler) {
      if (!Object.hasOwn(toolKinds, name)) throw new Error('MCP tool without an explicit access policy.');
      const schema = outputs.schema(name);
      const registration = server.registerTool(name, { ...config, title: titles[name], ...(schema ? { outputSchema: schema } : {}) }, async (args, context) => {
        const started = performance.now();
        if (!policy.isAllowed(name, args)) {
          const result = denied();
          audit({ tool: name, operation: safeOperation(name, args), decision: 'deny', outcome: 'denied', durationMs: performance.now() - started, error: result.structuredContent, targetId: safeTarget(name, args) });
          return result;
        }
        try {
          const result = await budgets.run(name, context, async boundedContext => {
            const value = await handler(args, boundedContext);
            return outputs.project(name, value);
          });
          const approval = result?.resultType === 'input_required' || result?.inputRequests !== undefined;
          audit({ tool: name, operation: safeOperation(name, args), decision: 'allow', outcome: approval ? 'approval_required' : result?.isError ? 'failed' : 'success', durationMs: performance.now() - started, error: result?.structuredContent, targetId: safeTarget(name, args), invalidField: auditMetadata.get(result) });
          return result;
        } catch (error) {
          audit({ tool: name, operation: safeOperation(name, args), decision: 'allow', outcome: 'failed', durationMs: performance.now() - started, error, targetId: safeTarget(name, args), invalidField: error.auditField });
          throw error;
        }
      });
      if (!policy.isVisible(name)) registration.disable();
      return registration;
    },
  });
}

function safeOperation(name, args) {
  return ['set_watchlist', 'modify_list_items', 'modify_list_games'].includes(name) && ['add', 'remove'].includes(args?.action)
    ? args.action
    : undefined;
}

const idTools = new Set(['get_library_entry', 'get_list_items', 'log_watch', 'set_rating', 'set_status', 'set_watchlist', 'remove_from_library', 'remove_rating', 'update_list', 'reorder_list', 'delete_list', 'modify_list_items']);
function safeTarget(name, args) {
  const value = idTools.has(name) || (name === 'search_library' && args?.id_type !== undefined) ? args?.id : name === 'export_data' ? args?.list_id : name === 'remove_watch' ? (args?.show_id ?? args?.play_id) : undefined;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;
}
