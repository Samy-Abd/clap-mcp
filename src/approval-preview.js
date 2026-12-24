// Libellés des formulaires d’approbation. Les titres et les noms lus dans Refract sont des données :
// ils sont neutralisés, bornés et placés entre guillemets, jamais interprétés.
import { findOwnedList } from './find-owned-list.js';
import { RefractError } from './refract-client.js';
import { isApprovalContinuation } from './tool-approval.js';

const MAX_TEXT_LENGTH = 120;

export function displayText(value) {
  if (typeof value !== 'string') return;
  const clean = value.slice(0, MAX_TEXT_LENGTH).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, ' ').trim();
  if (clean) return clean + (value.length > MAX_TEXT_LENGTH ? '…' : '');
}

// Vrai seulement à la première demande d’un client capable de recevoir un formulaire : une reprise
// approuvée ne relit rien, et HTTP legacy est refusé sans lecture inutile.
export function needsPreview(mcpReq, { era, requestInfo }) {
  return !isApprovalContinuation(mcpReq) && !(era === 'legacy' && requestInfo);
}

// Une ressource absente ou un scope de lecture manquant n’empêchent pas le formulaire, qui le signale.
// Tout le reste se propage (annulation, jeton refusé, quota, panne) : l’écriture passerait par le même
// jeton et le même quota, et une nouvelle tentative permettra un aperçu vérifié.
export function unverifiedReason(error, signal, scope, absent) {
  if (!signal?.aborted && error instanceof RefractError) {
    if (absent && error.status === 404 && error.code === 'NOT_FOUND') return absent;
    if (error.status === 403 && error.code === 'INSUFFICIENT_SCOPE') return `le jeton n’a pas le scope ${scope}`;
  }
  throw error;
}

export function describeWork(id, work) {
  const title = displayText(work?.title) ?? displayText(work?.original_title);
  const kind = { movie: 'film', show: 'série' }[work?.type];
  const details = [
    kind && (work.is_anime === true ? `${kind} anime` : kind),
    Number.isSafeInteger(work?.year) ? work.year : undefined,
  ].filter(Boolean).join(', ');
  return `Titre Refract : ${title ? JSON.stringify(title) : 'non renseigné'}${details ? ` (${details})` : ''}, ID ${id}.`;
}

export function unverifiedWork(id, reason) {
  return `Titre non vérifié (${reason}) : contrôlez l’identifiant avant d’accepter, ID ${id}.`;
}

export async function previewWork(client, id, signal) {
  try {
    return describeWork(id, await client.libraryEntry(id, { signal }));
  } catch (error) {
    return unverifiedWork(id, unverifiedReason(error, signal, 'library:read', 'œuvre absente de la bibliothèque Refract'));
  }
}

export function describeList(id, list, reason = 'liste introuvable ou illisible parmi vos listes') {
  const name = displayText(list?.name);
  if (!name) return `Nom de liste non vérifié (${reason}) : contrôlez l’identifiant avant d’accepter, ID ${id}.`;
  const count = list.item_count >= 0 ? ` (${list.item_count} entrée(s))` : '';
  return `Liste : ${JSON.stringify(name)}${count}, ID ${id}.`;
}

export async function previewList(client, id, signal) {
  try {
    return describeList(id, await findOwnedList(client, id, signal));
  } catch (error) {
    return describeList(id, undefined, unverifiedReason(error, signal, 'lists:read'));
  }
}
