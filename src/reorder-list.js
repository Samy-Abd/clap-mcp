import { createHash } from 'node:crypto';
import { createReorderConflictStore } from './pending-confirmations.js';
import * as z from 'zod/v4';
import { findOwnedList } from './find-owned-list.js';
import { listItemPageSchema } from './get-list-items.js';
import { PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de liste renvoyé par get_lists.'),
  ids: z.array(z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)).min(1).max(20000)
    .refine(ids => new Set(ids).size === ids.length, 'Les identifiants doivent être uniques.')
    .describe('Tous les ids.refract des films, séries et animes de get_list_items, une fois chacun, dans le nouvel ordre.'),
});

const MAX_CONFLICTS = 256;
const MAX_PAGES = 128;

async function checkItems(client, id, ids, signal) {
  const wanted = new Set(ids);
  const observed = new Set();
  const cursors = new Set();
  let cursor;
  for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber++) {
    const parsed = listItemPageSchema.safeParse(await client.listItems(id, { cursor, limit: PAGE_LIMIT, signal }));
    if (!parsed.success) throw new RefractError('Page de liste invalide.', { code: 'INVALID_RESPONSE' });
    for (const item of parsed.data.data) {
      if (observed.has(item.ids.refract) || observed.size >= 20000) {
        throw new RefractError('Ensemble de titres invalide.', { code: 'INVALID_RESPONSE' });
      }
      observed.add(item.ids.refract);
    }
    const next = parsed.data.next_cursor;
    if (next === null) {
      if (observed.size !== wanted.size || [...observed].some(item => !wanted.has(item))) {
        throw new RefractError('Les titres ont changé ; relisez la liste et reconstruisez l’ordre.', { code: 'STALE_ITEM_SET' });
      }
      return;
    }
    if (cursors.has(next)) throw new RefractError('Curseur de liste répété.', { code: 'INVALID_RESPONSE' });
    cursors.add(next);
    cursor = next;
  }
  throw new RefractError('Trop de pages pour vérifier la liste.', { code: 'LIST_PAGE_LIMIT' });
}

export function createReorderListRegistration(client, approvalStorage) {
  const store = createReorderConflictStore(approvalStorage);
  let conflictStorageFailed = false;
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_list_reorder',
    invalidMessage: 'Cette réorganisation exige une approbation explicite valide pour cette liste et cet ordre. Relancez l’appel.',
    unavailableMessage: 'Cette réorganisation exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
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
    description: 'Réordonne une liste personnalisée (lists:write). Fournir tous les titres de get_list_items après pagination complète. Une liste partagée ou de visibilité indéterminée exige un formulaire MCP. Les titres non exposés gardent leur ordre relatif après les autres.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ id, ids }, { mcpReq }) => {
    const { signal } = mcpReq;
    try {
      if (conflictStorageFailed) throw new Error('Stockage des conflits indisponible.');
      const state = readState(id);
      const { needsCheck } = state;
      const visibility = (await findOwnedList(client, id, signal))?.visibility;
      const privateList = visibility === 'private';
      if (needsCheck && !isApprovalContinuation(mcpReq)) await checkItems(client, id, ids, signal);
      if (!privateList || needsCheck) {
        const audience = visibility === 'private' ? 'privée' : visibility === 'public' ? 'publique' : visibility === 'followers' ? 'visible des abonnés' : 'de visibilité indéterminée';
        const result = approval.require(mcpReq, context, createHash('sha256').update(JSON.stringify([id, ids, state.epoch, state.generation, state.listGeneration])).digest('hex'), {
          message: `Réorganisation de la liste ${id}, ${audience} lors de la vérification : ${ids.length} titres dans l’ordre fourni. Selon sa visibilité à l’écriture, cet ordre peut être visible du public ou des abonnés. Les titres non exposés conservent leur ordre relatif après les autres. Confirmez-vous ?`,
          description: 'Je confirme cet ordre et ses effets pour cette liste.',
        });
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
