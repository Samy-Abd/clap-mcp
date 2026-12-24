import { createHash } from 'node:crypto';
import { createReorderConflictStore } from './pending-confirmations.js';
import * as z from 'zod/v4';
import { describeList, displayText, needsPreview, unverifiedReason } from './approval-preview.js';
import { findOwnedList } from './find-owned-list.js';
import { t } from './language.js';
import { listItemPageSchema } from './get-list-items.js';
import { PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe(t('List ID returned by get_lists.', 'Identifiant de liste renvoyé par get_lists.')),
  ids: z.array(z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)).min(1).max(20000)
    .refine(ids => new Set(ids).size === ids.length, t('IDs must be unique.', 'Les identifiants doivent être uniques.'))
    .describe(t(
      'All the ids.refract of the movies, shows, and anime from get_list_items, each one once, in the new order.',
      'Tous les ids.refract des films, séries et animes de get_list_items, une fois chacun, dans le nouvel ordre.',
    )),
});

const MAX_CONFLICTS = 256;
const MAX_PAGES = 128;
const PREVIEW_ITEMS = 5;
const PREVIEW_PAGES = 5;

function collectTitles(titles, items, first) {
  for (const item of items) {
    if (first.has(item.ids.refract)) titles.set(item.ids.refract, displayText(item.title) ?? displayText(item.original_title));
  }
}

// Aperçu borné : au plus PREVIEW_PAGES pages, arrêt dès que les premiers titres sont trouvés.
async function readFirstTitles(client, id, ids, signal) {
  const first = new Set(ids.slice(0, PREVIEW_ITEMS));
  const titles = new Map();
  try {
    let cursor;
    for (let pageNumber = 0; pageNumber < PREVIEW_PAGES && titles.size < first.size; pageNumber++) {
      const parsed = listItemPageSchema.safeParse(await client.listItems(id, { cursor, limit: PAGE_LIMIT, signal }));
      if (!parsed.success) break;
      collectTitles(titles, parsed.data.data, first);
      const next = parsed.data.next_cursor;
      if (next === null || next === cursor) break;
      cursor = next;
    }
  } catch (error) {
    unverifiedReason(error, signal, 'lists:read', t('list not found', 'liste introuvable'));
  }
  return titles;
}

function describeOrder(ids, titles) {
  return ids.slice(0, PREVIEW_ITEMS).map((itemId, index) => titles.get(itemId)
    ? `${index + 1}. ${JSON.stringify(titles.get(itemId))} (ID ${itemId})`
    : t(`${index + 1}. title not verified (ID ${itemId})`, `${index + 1}. titre non vérifié (ID ${itemId})`)).join(t('; ', ' ; '));
}

async function checkItems(client, id, ids, signal) {
  const wanted = new Set(ids);
  const first = new Set(ids.slice(0, PREVIEW_ITEMS));
  const titles = new Map();
  const observed = new Set();
  const cursors = new Set();
  let cursor;
  for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber++) {
    const parsed = listItemPageSchema.safeParse(await client.listItems(id, { cursor, limit: PAGE_LIMIT, signal }));
    if (!parsed.success) throw new RefractError('Invalid list page.', { code: 'INVALID_RESPONSE' });
    for (const item of parsed.data.data) {
      if (observed.has(item.ids.refract) || observed.size >= 20000) {
        throw new RefractError('Invalid set of titles.', { code: 'INVALID_RESPONSE' });
      }
      observed.add(item.ids.refract);
    }
    collectTitles(titles, parsed.data.data, first);
    const next = parsed.data.next_cursor;
    if (next === null) {
      if (observed.size !== wanted.size || [...observed].some(item => !wanted.has(item))) {
        throw new RefractError('The titles changed; read the list again and rebuild the order.', { code: 'STALE_ITEM_SET' });
      }
      return titles;
    }
    if (cursors.has(next)) throw new RefractError('Repeated list cursor.', { code: 'INVALID_RESPONSE' });
    cursors.add(next);
    cursor = next;
  }
  throw new RefractError('Too many pages to check the list.', { code: 'LIST_PAGE_LIMIT' });
}

export function createReorderListRegistration(client, approvalStorage) {
  const store = createReorderConflictStore(approvalStorage);
  let conflictStorageFailed = false;
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_list_reorder',
    invalidMessage: t(
      'This reordering requires a valid explicit approval for this list and this order. Call the tool again.',
      'Cette réorganisation exige une approbation explicite valide pour cette liste et cet ordre. Relancez l’appel.',
    ),
    unavailableMessage: t(
      'This reordering requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.',
      'Cette réorganisation exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
    ),
  });
  const readState = id => store.transact(state => {
    const key = store.identify(id);
    const entry = Object.hasOwn(state.conflicts, key) ? state.conflicts[key] : undefined;
    return { epoch: state.epoch, generation: state.generation, listGeneration: entry?.generation ?? 0, needsCheck: state.saturated || entry?.stale === true };
  });
  const unchanged = (id, previous) => {
    const current = readState(id);
    return current.epoch === previous.epoch && current.generation === previous.generation && current.listGeneration === previous.listGeneration;
  };
  return (server, context) => server.registerTool('reorder_list', {
    description: t(
      'Reorders a custom list (lists:write). Provide all the titles from get_list_items after full pagination. A list that is shared or of unknown visibility requires an MCP form. Titles that are not exposed keep their relative order after the others.',
      'Réordonne une liste personnalisée (lists:write). Fournir tous les titres de get_list_items après pagination complète. Une liste partagée ou de visibilité indéterminée exige un formulaire MCP. Les titres non exposés gardent leur ordre relatif après les autres.',
    ),
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ id, ids }, { mcpReq }) => {
    const { signal } = mcpReq;
    try {
      if (conflictStorageFailed) throw new RefractError('Conflict storage unavailable.', { code: 'APPROVAL_STORAGE_UNAVAILABLE' });
      const state = readState(id);
      const { needsCheck } = state;
      const list = await findOwnedList(client, id, signal);
      const visibility = list?.visibility;
      const privateList = visibility === 'private';
      const preview = needsPreview(mcpReq, context);
      const checked = needsCheck && preview ? await checkItems(client, id, ids, signal) : undefined;
      if (!privateList || needsCheck) {
        const audience = visibility === 'private' ? t('private', 'privée')
          : visibility === 'public' ? t('public', 'publique')
            : visibility === 'followers' ? t('visible to followers', 'visible des abonnés')
              : t('of unknown visibility', 'de visibilité indéterminée');
        let prompt;
        if (preview) {
          const titles = checked ?? await readFirstTitles(client, id, ids, signal);
          prompt = {
            message: [
              describeList(id, list),
              t(
                `Reordering this list, ${audience} at the time of the check: ${ids.length} title(s) in the provided order.`,
                `Réorganisation de cette liste, ${audience} lors de la vérification : ${ids.length} titres dans l’ordre fourni.`,
              ),
              t(
                `First titles in the new order: ${describeOrder(ids, titles)}.`,
                `Premiers titres dans le nouvel ordre : ${describeOrder(ids, titles)}.`,
              ),
              t(
                'Depending on its visibility at the time of writing, this order may be visible to the public or to followers.',
                'Selon sa visibilité à l’écriture, cet ordre peut être visible du public ou des abonnés.',
              ),
              t(
                'Titles that are not exposed keep their relative order after the others.',
                'Les titres non exposés conservent leur ordre relatif après les autres.',
              ),
              t('Do you confirm?', 'Confirmez-vous ?'),
            ].join(' '),
            description: t('I confirm this order and its effects for this list.', 'Je confirme cet ordre et ses effets pour cette liste.'),
          };
        }
        const result = approval.require(mcpReq, context, createHash('sha256').update(JSON.stringify([id, ids, state.epoch, state.generation, state.listGeneration])).digest('hex'), prompt);
        if (result) return result;
        if (needsCheck) await checkItems(client, id, ids, signal);
      } else if (isApprovalContinuation(mcpReq)) return approval.invalid();
      if (!unchanged(id, state)) return approval.invalid();
      await client.reorderList(id, ids, { signal, beforeRetry: async () => {
        if (!unchanged(id, state)) return false;
        if (privateList && (await findOwnedList(client, id, signal))?.visibility !== 'private') return false;
        if (needsCheck) await checkItems(client, id, ids, signal);
        return unchanged(id, state);
      } });
      if (state.listGeneration !== 0) try { store.transact(current => {
        const key = store.identify(id);
        const entry = Object.hasOwn(current.conflicts, key) ? current.conflicts[key] : undefined;
        if (entry && current.epoch === state.epoch && current.generation === state.generation && entry.generation === state.listGeneration) {
          entry.generation++;
          entry.stale = false;
        }
      }); } catch { /* The PUT succeeded; retain the conservative conflict guard if storage fails. */ }
      const output = { data: { id, ids } };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    } catch (error) {
      if (error.status === 409 && error.code === 'CONFLICT' && error.detail === 'stale_item_set') {
        try {
          store.transact(state => {
            const key = store.identify(id);
            const entry = Object.hasOwn(state.conflicts, key) ? state.conflicts[key] : undefined;
            if (Object.keys(state.conflicts).length < MAX_CONFLICTS || entry) {
              Object.defineProperty(state.conflicts, key, { value: { generation: (entry?.generation ?? 0) + 1, stale: true }, writable: true, enumerable: true, configurable: true });
            } else {
              state.saturated = true;
              state.generation++;
            }
          });
        } catch (storageError) {
          conflictStorageFailed = true;
          return refractErrorResponse(storageError);
        }
      }
      return refractErrorResponse(error);
    }
  });
}
