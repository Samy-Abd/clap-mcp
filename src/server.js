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
import { registerGetLibrary } from './get-library.js';
import { registerGetLibraryEntry } from './get-library-entry.js';
import { registerGetListItems } from './get-list-items.js';
import { registerGetLists } from './get-lists.js';
import { registerGetRatings } from './get-ratings.js';
import { registerGetStats } from './get-stats.js';
import { registerGetUpNext } from './get-up-next.js';
import { registerGetWatchlist } from './get-watchlist.js';
import { registerLogWatch } from './log-watch.js';
import { createRefractClient } from './refract-client.js';
import { createRemoveFromLibraryRegistration } from './remove-from-library.js';
import { registerSearchLibrary } from './search-library.js';
import { createSetRatingRegistration } from './set-rating.js';
import { createSetStatusRegistration } from './set-status.js';
import { createSetWatchlistRegistration } from './set-watchlist.js';
import { createAccessPolicy, createPolicyRegistrar } from './access-policy.js';
import { createRequestBudgets } from './request-budgets.js';
import { createOutputPolicy } from './output-policy.js';
import { auditEnabled, createAuditLogger } from './audit-log.js';
import { performance } from 'node:perf_hooks';

export function createServerFactory(token, env = process.env) {
  const policy = createAccessPolicy(env);
  const budgets = createRequestBudgets(env);
  const outputs = createOutputPolicy([token, env.MCP_HTTP_TOKEN]);
  const audit = createAuditLogger({ enabled: auditEnabled(env), tokens: [token, env.MCP_HTTP_TOKEN] });
  const client = createRefractClient({ token, budgets });
  const registerReorderList = createReorderListRegistration(client);
  const registerCreateList = createCreateListRegistration(client);
  const registerUpdateList = createUpdateListRegistration(client);
  const registerDeleteList = createDeleteListRegistration(client);
  const registerRemoveRating = createRemoveRatingRegistration(client);
  const registerRemoveWatch = createRemoveWatchRegistration(client);
  const registerModifyListItems = createModifyListItemsRegistration(client);
  const registerRemoveFromLibrary = createRemoveFromLibraryRegistration(client);
  const registerSetRating = createSetRatingRegistration(client);
  const registerSetWatchlist = createSetWatchlistRegistration(client);
  const registerSetStatus = createSetStatusRegistration(client);

  return function createServer(context) {
    const mcpServer = new McpServer({ name: 'refract-mcp', version: '0.1.0' });
    mcpServer.server.use('tools/call', async (request, context, next) => {
      const name = request.params?.name;
      const unknown = !policy.isKnown(name);
      const hidden = !unknown && !policy.isVisible(name);
      if (!unknown && !hidden) return next(request, context);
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
    registerGetHistory(server, client);
    registerGetRatings(server, client);
    registerGetUpNext(server, client);
    registerGetWatchlist(server, client);
    registerLogWatch(server, client);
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
    registerExportData(server, client);
    return mcpServer;
  };
}
