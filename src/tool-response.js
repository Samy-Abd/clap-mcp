import { auditMetadata } from './audit-metadata.js';
import { t } from './language.js';
import { RefractError } from './refract-client.js';

const allowedDetails = ['stale_item_set', 'duplicate_list_name', 'ITEM_ALREADY_IN_LIST', 'remove_rewatches_first', 'unlisted_rewatches', 'not_in_library', 'unknown_run', 'day_full'];

const VERIFY_FIRST = t('Uncertain result: check the state in Refract before trying again. ', 'Résultat incertain : vérifiez l’état dans Refract avant de relancer. ');
const REDUCE = t('Use limit and cursor, or filters or a shorter period.', 'Utilisez limit et cursor, ou des filtres ou une période plus courte.');

// Messages choisis localement d’après le seul code : aucun texte Refract n’est repris.
const messages = new Map(Object.entries({
  INVALID_TOKEN: t(
    'Refract rejected the token. Ask the administrator to check the token or reconnect the account.',
    'Le jeton Refract est refusé. Demandez à l’administrateur de vérifier le jeton ou de reconnecter le compte.',
  ),
  INSUFFICIENT_SCOPE: t(
    'The token lacks the scope this operation needs. Add it in Refract or use another token.',
    'Le jeton n’a pas le scope requis pour cette opération. Ajoutez-le dans Refract ou utilisez un autre jeton.',
  ),
  NOT_FOUND: t(
    'Resource not found. Check the ID with a read tool.',
    'Ressource introuvable. Vérifiez l’identifiant avec un outil de consultation.',
  ),
  CONFLICT: t(
    'The current state in Refract prevents this operation. Read the resource before trying again.',
    'L’état actuel dans Refract empêche cette opération. Consultez la ressource avant de recommencer.',
  ),
  INVALID_CURSOR: t(
    'The cursor is invalid or was used with other arguments. Use the same parameters again, or start over without a cursor.',
    'Curseur invalide ou utilisé avec d’autres arguments. Reprenez les mêmes paramètres, ou recommencez sans curseur.',
  ),
  SYNC_RESET_REQUIRED: t(
    'The synchronization cursor has expired. Run a full export again, then continue with a new cursor.',
    'Le curseur de synchronisation a expiré. Refaites un export complet, puis reprenez avec un nouveau curseur.',
  ),
  RATE_LIMITED: t(
    'Refract quota reached. Wait before trying again, at least retry_after_seconds when it is given.',
    'Quota Refract atteint. Attendez avant de réessayer, au moins retry_after_seconds s’il est indiqué.',
  ),
  UNAVAILABLE: t(
    'Refract is temporarily unavailable. Try again later.',
    'Refract est momentanément indisponible. Réessayez plus tard.',
  ),
  SERVER_ERROR: t(
    'Refract had an internal error. Try again later.',
    'Refract a rencontré une erreur interne. Réessayez plus tard.',
  ),
  HTTP_ERROR: t(
    'Refract returned an error without details. Try again later.',
    'Refract a répondu par une erreur sans précision. Réessayez plus tard.',
  ),
  NETWORK_ERROR: t(
    'Refract cannot be reached. Check the connection, then try again.',
    'Refract est injoignable. Vérifiez la connexion, puis réessayez.',
  ),
  INVALID_RESPONSE: t(
    'The response cannot be used. After a write, check the state in Refract; otherwise try again later.',
    'La réponse reçue n’est pas exploitable. Après une écriture, vérifiez l’état dans Refract ; sinon réessayez plus tard.',
  ),
  INVALID_REQUEST: t(
    'Request refused. Check the tool parameters.',
    'Requête refusée. Vérifiez les paramètres de l’outil.',
  ),
  REQUEST_CANCELLED: t(
    'The request was cancelled. Run it again if needed.',
    'La demande a été annulée. Relancez-la si nécessaire.',
  ),
  WRITE_REFUSED: t(
    'Refract refuses this change in the current state of the resource. Read it before trying again.',
    'Refract refuse cette modification pour l’état actuel de la ressource. Consultez-la avant de recommencer.',
  ),
  FAVORITES_CAP: t(
    'The favorites limit is reached. Remove one before adding another.',
    'Le plafond de favoris est atteint. Retirez-en un avant d’en ajouter.',
  ),
  STALE_ITEM_SET: t(
    'The list has changed since it was read. Read it again, then prepare a new order.',
    'La liste a changé depuis sa lecture. Relisez-la, puis préparez un nouvel ordre.',
  ),
  STALE_LIBRARY_ENTRY: t(
    'The title has changed since the preview. Run the operation again to get a new approval.',
    'L’œuvre a changé depuis l’aperçu. Relancez l’opération pour obtenir une nouvelle approbation.',
  ),
  LIST_PAGE_LIMIT: t(
    'The list is larger than the server can go through. Edit it in Refract.',
    'La liste dépasse la taille que le serveur peut parcourir. Modifiez-la dans Refract.',
  ),
  SMART_LIST_UNSUPPORTED: t(
    'This smart list does not support this operation. Choose a regular list.',
    'Cette liste intelligente ne permet pas cette opération. Choisissez une liste ordinaire.',
  ),
  IN_LIBRARY: t(
    'The title is already in the library with another status or a history. Use set_status if this is intended.',
    'L’œuvre est déjà dans la bibliothèque avec un autre statut ou un historique. Utilisez set_status si c’est voulu.',
  ),
  INVALID_LIST_METADATA: t(
    'The list name or description contains a sensitive value. Remove it.',
    'Le nom ou la description de la liste contient une valeur sensible. Retirez-la.',
  ),
  IDEMPOTENCY_KEY_IN_USE: t(
    'Refract is still processing the same request. Check the state before trying again.',
    'La même demande est encore en cours chez Refract. Vérifiez l’état avant de recommencer.',
  ),
  IDEMPOTENCY_KEY_MISMATCH: t(
    'This idempotency key was used for another request. Use a new key for a new request.',
    'Cette clé d’idempotence a servi à une autre demande. Utilisez une nouvelle clé pour une nouvelle demande.',
  ),
  IDEMPOTENCY_KEY_MISSING: t(
    'The required idempotency key is missing. Provide one.',
    'La clé d’idempotence requise est absente. Fournissez-en une.',
  ),
  IDEMPOTENCY_WINDOW_EXPIRED: t(
    'It is too late to retry this write. Check in Refract whether it was applied.',
    'Le délai de reprise de cette écriture est dépassé. Vérifiez dans Refract si elle a été appliquée.',
  ),
  IDEMPOTENCY_CAPACITY_REACHED: t(
    'Too many writes are waiting for a retry. Check their state or ask the administrator to restart the server.',
    'Trop d’écritures sont en attente de reprise. Vérifiez leur état ou demandez à l’administrateur de redémarrer le serveur.',
  ),
  OPERATION_IN_PROGRESS: t(
    'An identical operation is already running. Wait for it to finish, then check the state.',
    'Une opération identique est déjà en cours. Attendez sa fin, puis vérifiez l’état.',
  ),
  WRITE_OUTCOME_UNCERTAIN: t(
    'The write may have been applied. Check the state in Refract before trying again.',
    'L’écriture a peut-être été appliquée. Vérifiez l’état dans Refract avant de relancer.',
  ),
  MCP_RATE_LIMITED: t(
    'Too many calls to this server in one minute. Wait before trying again.',
    'Trop d’appels à ce serveur en une minute. Attendez avant de réessayer.',
  ),
  MCP_CONCURRENCY_LIMIT: t(
    'Too many simultaneous calls. Wait for the running calls to finish.',
    'Trop d’appels simultanés. Attendez la fin des appels en cours.',
  ),
  MCP_TIME_BUDGET_EXCEEDED: t(
    `The operation exceeded the allowed time. ${REDUCE}`,
    `L’opération a dépassé le temps autorisé. ${REDUCE}`,
  ),
  MCP_REQUEST_BUDGET_EXCEEDED: t(
    `The operation needs too many Refract requests. ${REDUCE}`,
    `L’opération demande trop de requêtes Refract. ${REDUCE}`,
  ),
  MCP_RESPONSE_TOO_LARGE: t(
    'A Refract response exceeds the allowed size. Ask for smaller pages with limit.',
    'Une réponse Refract dépasse la taille autorisée. Demandez des pages plus petites avec limit.',
  ),
  MCP_UPSTREAM_BYTES_EXCEEDED: t(
    `The volume read from Refract exceeds the limit per call. ${REDUCE}`,
    `Le volume lu depuis Refract dépasse la limite par appel. ${REDUCE}`,
  ),
  MCP_RESULT_TOO_LARGE: t(
    `The result is too large. ${REDUCE} Sorting in get_library is not paged: remove sort_by.`,
    `Le résultat est trop volumineux. ${REDUCE} Le tri de get_library n’est pas paginé : retirez sort_by.`,
  ),
  MCP_UPSTREAM_QUOTA: t(
    'The Refract quota is almost reached. Try again after retry_after_seconds.',
    'Le quota Refract est proche. Réessayez après retry_after_seconds.',
  ),
  MCP_PRECONDITION_CHANGED: t(
    'The state changed while waiting. Read the resource, then start again.',
    'L’état a changé pendant l’attente. Consultez la ressource, puis recommencez.',
  ),
  MCP_ACCESS_DENIED: t(
    'The MCP configuration forbids this operation.',
    'Cette opération est interdite par la configuration MCP.',
  ),
  APPROVAL_STORAGE_UNAVAILABLE: t(
    'The approval storage is locked, damaged or not writable. Try again; if the error persists, the administrator must check MCP_APPROVAL_STATE_DIR.',
    'Le stockage des approbations est verrouillé, abîmé ou non modifiable. Réessayez ; si l’erreur persiste, l’administrateur doit vérifier MCP_APPROVAL_STATE_DIR.',
  ),
  REFRACT_REAUTH_REQUIRED: t(
    'The administrator must reconnect the Refract account.',
    'L’administrateur doit reconnecter le compte Refract.',
  ),
  REFRACT_TOKEN_UNAVAILABLE: t(
    'Renewing the Refract token failed. Try again later.',
    'Le renouvellement du jeton Refract a échoué. Réessayez plus tard.',
  ),
  REFRACT_CREDENTIALS_STATE: t(
    'The Refract authentication state cannot be used. The administrator must check the OAuth configuration.',
    'L’état d’authentification Refract est inutilisable. L’administrateur doit vérifier la configuration OAuth.',
  ),
}));

const conflictMessages = new Map(Object.entries({
  stale_item_set: t(
    'The list has changed since it was read. Read it again, then prepare a new order.',
    'La liste a changé depuis sa lecture. Relisez-la, puis préparez un nouvel ordre.',
  ),
  duplicate_list_name: t(
    'A list already has this name. Choose another one.',
    'Une liste porte déjà ce nom. Choisissez-en un autre.',
  ),
  ITEM_ALREADY_IN_LIST: t(
    'The title is already in the list.',
    'L’œuvre est déjà dans la liste.',
  ),
  remove_rewatches_first: t(
    'Remove the rewatches of this movie before its first watch.',
    'Supprimez d’abord les revisionnages de ce film avant son premier visionnage.',
  ),
  unlisted_rewatches: t(
    'Imported rewatches without a date block the removal. Manage them in Refract.',
    'Des revisionnages importés sans date bloquent la suppression. Gérez-les dans Refract.',
  ),
}));

const unknownMessage = t('The operation failed. Try again later; if the error persists, send the code and request_id to the administrator.', 'L’opération a échoué. Réessayez plus tard ; si l’erreur persiste, transmettez le code et request_id à l’administrateur.');

export function errorMessage({ code, detail, uncertain }) {
  const base = (code === 'CONFLICT' && conflictMessages.get(detail)) || messages.get(code) || unknownMessage;
  return uncertain === true && code !== 'WRITE_OUTCOME_UNCERTAIN' ? VERIFY_FIRST + base : base;
}

// Signale une incertitude découverte après la création de l’erreur, sans écraser un message local.
export function markUncertain(output) {
  const replace = output.message === undefined || output.message === errorMessage(output);
  output.uncertain = true;
  if (replace) output.message = errorMessage(output);
  return output;
}

export function projectError(value) {
  const output = { code: /^[A-Z][A-Z0-9_]{0,127}$/.test(value?.code ?? '') ? value.code : 'REFRACT_ERROR' };
  if (typeof value?.request_id === 'string' && /^[A-Za-z0-9._:/-]{1,256}$/.test(value.request_id)) {
    output.request_id = value.request_id;
  }
  if (value?.uncertain === true) output.uncertain = true;
  if (allowedDetails.includes(value?.detail)) output.detail = value.detail;
  if (output.code === 'SYNC_RESET_REQUIRED' && value?.full_sync_required === true) output.full_sync_required = true;
  if (Number.isFinite(value?.retry_after_seconds) && value.retry_after_seconds >= 0) {
    output.retry_after_seconds = value.retry_after_seconds;
  }
  // These messages are supplied by local approval/access handlers. Refract
  // problem titles and details are never copied here by refractErrorResponse.
  output.message = typeof value?.message === 'string' && value.message.length <= 2048
    ? value.message : errorMessage(output);
  return output;
}

export function refractErrorResponse(error) {
  const output = { code: 'REFRACT_ERROR' };
  if (error instanceof RefractError) {
    output.code = error.code ?? output.code;
    if (typeof error.requestId === 'string' && /^[A-Za-z0-9._:/-]{1,256}$/.test(error.requestId)) output.request_id = error.requestId;
    if (error.uncertain === true) output.uncertain = true;
    if (allowedDetails.includes(error.detail)) output.detail = error.detail;
    if (Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds >= 0) {
      output.retry_after_seconds = error.retryAfterSeconds;
    }
  }
  const value = projectError(output);
  const result = { isError: true, structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] };
  if (error instanceof RefractError && error.auditField) auditMetadata.set(result, error.auditField);
  return result;
}
