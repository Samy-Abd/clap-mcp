import { registerExportData } from './export-data.js';
import { registerUpdateList } from './update-list.js';
import { McpServer } from '@modelcontextprotocol/server';
import { createModifyListItemsRegistration } from './modify-list-items.js';
import { registerCreateList } from './create-list.js';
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
import { registerSetRating } from './set-rating.js';
import { registerSetStatus } from './set-status.js';
import { registerSetWatchlist } from './set-watchlist.js';

export function createServerFactory(token) {
  const client = createRefractClient({ token });
  const registerModifyListItems = createModifyListItemsRegistration(client);
  const registerRemoveFromLibrary = createRemoveFromLibraryRegistration(client);

  return function createServer() {
    const server = new McpServer({ name: 'refract-mcp', version: '0.1.0' });
    registerSearchLibrary(server, client);
    registerGetLibrary(server, client);
    registerGetLibraryEntry(server, client);
    registerGetHistory(server, client);
    registerGetRatings(server, client);
    registerGetUpNext(server, client);
    registerGetWatchlist(server, client);
    registerLogWatch(server, client);
    registerSetRating(server, client);
    registerSetStatus(server, client);
    registerSetWatchlist(server, client);
    registerRemoveFromLibrary(server);
    registerGetStats(server, client);
    registerGetAnalytics(server, client);
    registerGetCalendar(server, client);
    registerGetLists(server, client);
    registerCreateList(server, client);
    registerUpdateList(server, client);
    registerGetListItems(server, client);
    registerModifyListItems(server);
    registerGetChanges(server, client);
    registerExportData(server, client);
    return server;
  };
}
