import { createDeleteListRegistration } from './delete-list.js';
import { createReorderListRegistration } from './reorder-list.js';
import { createRemoveRatingRegistration } from './remove-rating.js';
import { createRemoveWatchRegistration } from './remove-watch.js';
import { registerExportData } from './export-data.js';
import { createUpdateListRegistration } from './update-list.js';
import { McpServer } from '@modelcontextprotocol/server';
import { createModifyListItemsRegistration } from './modify-list-items.js';
import { createCreateListRegistration } from './create-list.js';
import { registerGetAnalytics } from './get-analytics.js';
import { registerGetCalendar } from './get-calendar.js';
import { registerGetChanges } from './get-changes.js';
import { registerGetHistory } from './get-history.js';
import { registerGameTools } from './game-tools.js';
import { createGameWriteRegistration } from './game-writes.js';
import { registerGetLibrary } from './get-library.js';
import { registerGetLibraryEntry } from './get-library-entry.js';
import { registerGetListItems } from './get-list-items.js';
import { registerGetLists } from './get-lists.js';
import { registerGetRatings } from './get-ratings.js';
import { registerGetStats } from './get-stats.js';
import { registerGetUpNext } from './get-up-next.js';
import { registerGetWatchlist } from './get-watchlist.js';
import { createLogWatchRegistration } from './log-watch.js';
import { createRefractClient } from './refract-client.js';
import { staticCredentials } from './refract-credentials.js';
import { createRemoveFromLibraryRegistration } from './remove-from-library.js';
import { registerSearchLibrary } from './search-library.js';
import { createSetRatingRegistration } from './set-rating.js';
import { createSetStatusRegistration } from './set-status.js';
import { createSetWatchlistRegistration } from './set-watchlist.js';
import { assertLanguage, t } from './language.js';
import { createAccessPolicy, createPolicyRegistrar } from './access-policy.js';
import { createCallTracker } from './shutdown.js';
import { createRequestBudgets } from './request-budgets.js';
import { createOutputPolicy } from './output-policy.js';
import { auditEnabled, createAuditLogger } from './audit-log.js';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';

const instructions = t(
  'Use ids.refract for a title, and the own IDs of lists or plays for those resources. Respect requests for explicit approval. To page, keep the same filters and follow next_cursor, even when a page is empty.',
  'Utilisez ids.refract pour une œuvre, et les identifiants propres aux listes ou aux séances pour ces ressources. Respectez les demandes d’approbation explicite. Pour paginer, conservez les filtres et suivez next_cursor, même si une page est vide.',
);

// `token` is a static bearer token or the object returned by loadRefractCredentials.
// The options adapt the server to a platform without a disk or stderr. `approvalState`
// is a synchronous key-value store (get, put) that replaces MCP_APPROVAL_STATE_DIR.
export function createServerFactory(token, env = process.env, { approvalState, fetchImpl, writeAudit } = {}) {
  assertLanguage(env);
  const credentials = typeof token === 'string' ? staticCredentials(token) : token;
  const secrets = () => [...credentials.secrets(), env.MCP_HTTP_TOKEN];
  const experimentalGames = env.MCP_EXPERIMENTAL_GAMES;
  const experimentalGameWrites = env.MCP_EXPERIMENTAL_GAME_WRITES;
  const policy = createAccessPolicy(env);
  const budgets = createRequestBudgets(env);
  const outputs = createOutputPolicy(secrets);
  const logAudit = auditEnabled(env);
  const audit = createAuditLogger({ enabled: logAudit, tokens: secrets, write: writeAudit });
  const calls = createCallTracker();
  let draining = false;
  const client = createRefractClient({ credentials, budgets, fetchImpl });
  const approvalStorage = approvalState || env.MCP_APPROVAL_STATE_DIR ? { state: approvalState, dir: env.MCP_APPROVAL_STATE_DIR, secret: createHash('sha256').update(JSON.stringify([credentials.stableSecret, env.MCP_HTTP_TOKEN ?? null, 'https://getrefract.app/v1'])).digest() } : undefined;
  const registerGameWrites = createGameWriteRegistration(client, approvalStorage);
  const registerLogWatch = createLogWatchRegistration(client, approvalStorage, env);
  const registerReorderList = createReorderListRegistration(client, approvalStorage);
  const registerCreateList = createCreateListRegistration(client, approvalStorage);
  const registerUpdateList = createUpdateListRegistration(client, approvalStorage);
  const registerDeleteList = createDeleteListRegistration(client, approvalStorage);
  const registerRemoveRating = createRemoveRatingRegistration(client, approvalStorage);
  const registerRemoveWatch = createRemoveWatchRegistration(client, approvalStorage);
  const registerModifyListItems = createModifyListItemsRegistration(client, approvalStorage);
  const registerRemoveFromLibrary = createRemoveFromLibraryRegistration(client, approvalStorage);
  const registerSetRating = createSetRatingRegistration(client, approvalStorage);
  const registerSetWatchlist = createSetWatchlistRegistration(client, approvalStorage);
  const registerSetStatus = createSetStatusRegistration(client, approvalStorage);

  // Sur HTTP, chaque requête porte l’identité du client : profil, outils visibles et audit en dépendent.
  function clientAccess(principal) {
    if (!principal) return { policy, audit };
    const log = createAuditLogger({ enabled: logAudit, tokens: () => [...secrets(), principal.token], write: writeAudit });
    return {
      policy: createAccessPolicy({
        MCP_TOOL_PROFILE: principal.profile,
        MCP_EXPORT_DATASETS: principal.exportDatasets,
        MCP_EXPERIMENTAL_GAMES: experimentalGames,
        MCP_EXPERIMENTAL_GAME_WRITES: experimentalGameWrites,
      }),
      audit: event => log({ ...event, client: principal.label }),
    };
  }

  function createServer(context) {
    const { policy, audit } = clientAccess(context?.authInfo?.extra?.principal);
    const mcpServer = new McpServer({ name: 'clap-mcp', version: '0.1.0' }, { instructions });
    mcpServer.server.use('tools/call', async (request, context, next) => {
      const name = request.params?.name;
      const unknown = !policy.isKnown(name);
      const hidden = !unknown && !policy.isVisible(name);
      if (draining) {
        const output = { code: 'MCP_SHUTTING_DOWN', message: t('The MCP server is stopping and accepts no new calls.', 'Le serveur MCP s’arrête et n’accepte plus de nouvel appel.') };
        audit({ tool: name, knownTool: !unknown, decision: 'deny', outcome: 'denied', durationMs: 0, error: output });
        return { isError: true, structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      }
      if (!unknown && !hidden) {
        const done = calls.start();
        try {
          return await next(request, context);
        } finally {
          done();
        }
      }
      const started = performance.now();
      try {
        const result = await next(request, context);
        audit({ tool: name, knownTool: !unknown, decision: 'deny', outcome: 'denied', durationMs: performance.now() - started, error: result?.structuredContent ?? result?.error });
        return result;
      } catch (error) {
        audit({ tool: name, knownTool: !unknown, decision: 'deny', outcome: 'denied', durationMs: performance.now() - started, error });
        throw error;
      }
    });
    const server = createPolicyRegistrar(mcpServer, policy, budgets, outputs, audit);
    registerSearchLibrary(server, client);
    registerGetLibrary(server, client);
    registerGetLibraryEntry(server, client);
    registerGameTools(server, client);
    registerGameWrites(server, context);
    registerGetHistory(server, client);
    registerGetRatings(server, client);
    registerGetUpNext(server, client);
    registerGetWatchlist(server, client);
    registerLogWatch(server, context);
    registerSetRating(server, context);
    registerSetStatus(server, context);
    registerSetWatchlist(server, context);
    registerRemoveFromLibrary(server, context);
    registerRemoveWatch(server, context);
    registerRemoveRating(server, context);
    registerGetStats(server, client);
    registerGetAnalytics(server, client);
    registerGetCalendar(server, client);
    registerGetLists(server, client);
    registerCreateList(server, context);
    registerUpdateList(server, context);
    registerReorderList(server, context);
    registerDeleteList(server, context);
    registerGetListItems(server, client);
    registerModifyListItems(server, context);
    registerGetChanges(server, client);
    registerExportData(server, client, budgets.maxResultBytes);
    return mcpServer;
  }

  createServer.profileNotice = t(`Active MCP profile: ${policy.profile} (variable MCP_TOOL_PROFILE: read-only, read-write or full).`, `Profil MCP actif : ${policy.profile} (variable MCP_TOOL_PROFILE : read-only, read-write ou full).`);
  // Arrêt stdio : refuse les nouveaux appels et attend ceux en cours.
  createServer.drain = async graceMs => {
    draining = true;
    const finished = await calls.idle(graceMs);
    await credentials.close?.();
    return finished;
  };
  return createServer;
}
