import { listPageSchema } from './get-lists.js';
import { PAGE_LIMIT } from './refract-client.js';

const MAX_LIST_PAGES = 5;

export async function findOwnedList(client, id, signal) {
  const seen = new Set();
  let cursor;
  for (let index = 0; index < MAX_LIST_PAGES; index++) {
    const page = listPageSchema.safeParse(await client.lists({ cursor, limit: PAGE_LIMIT, signal }));
    if (!page.success) return;
    const { data, next_cursor: nextCursor } = page.data;
    if (seen.has(nextCursor)) return;
    const matches = data.filter((list) => list.id === id);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1 || nextCursor === null) return;
    seen.add(nextCursor);
    cursor = nextCursor;
  }
}
