import { auditMetadata } from './audit-metadata.js';
import { RefractError } from './refract-client.js';

const allowedDetails = ['stale_item_set', 'duplicate_list_name', 'ITEM_ALREADY_IN_LIST', 'remove_rewatches_first', 'unlisted_rewatches'];

const VERIFY_FIRST = 'Résultat incertain : vérifiez l’état dans Refract avant de relancer. ';
const REDUCE = 'Utilisez limit et cursor, ou des filtres ou une période plus courte.';

// Messages choisis localement d’après le seul code : aucun texte Refract n’est repris.
const messages = new Map(Object.entries({
  INVALID_TOKEN: 'Le jeton Refract est refusé. Demandez à l’administrateur de vérifier le jeton ou de reconnecter le compte.',
  INSUFFICIENT_SCOPE: 'Le jeton n’a pas le scope requis pour cette opération. Ajoutez-le dans Refract ou utilisez un autre jeton.',
  NOT_FOUND: 'Ressource introuvable. Vérifiez l’identifiant avec un outil de consultation.',
  CONFLICT: 'L’état actuel dans Refract empêche cette opération. Consultez la ressource avant de recommencer.',
  INVALID_CURSOR: 'Curseur invalide ou utilisé avec d’autres arguments. Reprenez les mêmes paramètres, ou recommencez sans curseur.',
  SYNC_RESET_REQUIRED: 'Le curseur de synchronisation a expiré. Refaites un export complet, puis reprenez avec un nouveau curseur.',
  RATE_LIMITED: 'Quota Refract atteint. Attendez avant de réessayer, au moins retry_after_seconds s’il est indiqué.',
  UNAVAILABLE: 'Refract est momentanément indisponible. Réessayez plus tard.',
  SERVER_ERROR: 'Refract a rencontré une erreur interne. Réessayez plus tard.',
  HTTP_ERROR: 'Refract a répondu par une erreur sans précision. Réessayez plus tard.',
  NETWORK_ERROR: 'Refract est injoignable. Vérifiez la connexion, puis réessayez.',
  INVALID_RESPONSE: 'La réponse reçue n’est pas exploitable. Après une écriture, vérifiez l’état dans Refract ; sinon réessayez plus tard.',
  INVALID_REQUEST: 'Requête refusée. Vérifiez les paramètres de l’outil.',
  REQUEST_CANCELLED: 'La demande a été annulée. Relancez-la si nécessaire.',
  WRITE_REFUSED: 'Refract refuse cette modification pour l’état actuel de la ressource. Consultez-la avant de recommencer.',
  FAVORITES_CAP: 'Le plafond de favoris est atteint. Retirez-en un avant d’en ajouter.',
  STALE_ITEM_SET: 'La liste a changé depuis sa lecture. Relisez-la, puis préparez un nouvel ordre.',
  STALE_LIBRARY_ENTRY: 'L’œuvre a changé depuis l’aperçu. Relancez l’opération pour obtenir une nouvelle approbation.',
  LIST_PAGE_LIMIT: 'La liste dépasse la taille que le serveur peut parcourir. Modifiez-la dans Refract.',
  SMART_LIST_UNSUPPORTED: 'Cette liste intelligente ne permet pas cette opération. Choisissez une liste ordinaire.',
  IN_LIBRARY: 'L’œuvre est déjà dans la bibliothèque avec un autre statut ou un historique. Utilisez set_status si c’est voulu.',
  INVALID_LIST_METADATA: 'Le nom ou la description de la liste contient une valeur sensible. Retirez-la.',
  IDEMPOTENCY_KEY_IN_USE: 'La même demande est encore en cours chez Refract. Vérifiez l’état avant de recommencer.',
  IDEMPOTENCY_KEY_MISMATCH: 'Cette clé d’idempotence a servi à une autre demande. Utilisez une nouvelle clé pour une nouvelle demande.',
  IDEMPOTENCY_KEY_MISSING: 'La clé d’idempotence requise est absente. Fournissez-en une.',
  IDEMPOTENCY_WINDOW_EXPIRED: 'Le délai de reprise de cette écriture est dépassé. Vérifiez dans Refract si elle a été appliquée.',
  IDEMPOTENCY_CAPACITY_REACHED: 'Trop d’écritures sont en attente de reprise. Vérifiez leur état ou demandez à l’administrateur de redémarrer le serveur.',
  OPERATION_IN_PROGRESS: 'Une opération identique est déjà en cours. Attendez sa fin, puis vérifiez l’état.',
  WRITE_OUTCOME_UNCERTAIN: 'L’écriture a peut-être été appliquée. Vérifiez l’état dans Refract avant de relancer.',
  MCP_RATE_LIMITED: 'Trop d’appels à ce serveur en une minute. Attendez avant de réessayer.',
  MCP_CONCURRENCY_LIMIT: 'Trop d’appels simultanés. Attendez la fin des appels en cours.',
  MCP_TIME_BUDGET_EXCEEDED: `L’opération a dépassé le temps autorisé. ${REDUCE}`,
  MCP_REQUEST_BUDGET_EXCEEDED: `L’opération demande trop de requêtes Refract. ${REDUCE}`,
  MCP_RESPONSE_TOO_LARGE: 'Une réponse Refract dépasse la taille autorisée. Demandez des pages plus petites avec limit.',
  MCP_UPSTREAM_BYTES_EXCEEDED: `Le volume lu depuis Refract dépasse la limite par appel. ${REDUCE}`,
  MCP_RESULT_TOO_LARGE: `Le résultat est trop volumineux. ${REDUCE} Le tri de get_library n’est pas paginé : retirez sort_by.`,
  MCP_UPSTREAM_QUOTA: 'Le quota Refract est proche. Réessayez après retry_after_seconds.',
  MCP_PRECONDITION_CHANGED: 'L’état a changé pendant l’attente. Consultez la ressource, puis recommencez.',
  MCP_ACCESS_DENIED: 'Cette opération est interdite par la configuration MCP.',
  REFRACT_REAUTH_REQUIRED: 'L’administrateur doit reconnecter le compte Refract.',
  REFRACT_TOKEN_UNAVAILABLE: 'Le renouvellement du jeton Refract a échoué. Réessayez plus tard.',
  REFRACT_CREDENTIALS_STATE: 'L’état d’authentification Refract est inutilisable. L’administrateur doit vérifier la configuration OAuth.',
}));

const conflictMessages = new Map(Object.entries({
  stale_item_set: 'La liste a changé depuis sa lecture. Relisez-la, puis préparez un nouvel ordre.',
  duplicate_list_name: 'Une liste porte déjà ce nom. Choisissez-en un autre.',
  ITEM_ALREADY_IN_LIST: 'L’œuvre est déjà dans la liste.',
  remove_rewatches_first: 'Supprimez d’abord les revisionnages de ce film avant son premier visionnage.',
  unlisted_rewatches: 'Des revisionnages importés sans date bloquent la suppression. Gérez-les dans Refract.',
}));

const unknownMessage = 'L’opération a échoué. Réessayez plus tard ; si l’erreur persiste, transmettez le code et request_id à l’administrateur.';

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
