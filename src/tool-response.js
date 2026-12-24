import { auditMetadata } from './audit-metadata.js';
import { RefractError } from './refract-client.js';

const allowedDetails = ['stale_item_set', 'duplicate_list_name', 'ITEM_ALREADY_IN_LIST', 'remove_rewatches_first', 'unlisted_rewatches'];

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
  if (typeof value?.message === 'string' && value.message.length <= 2048) output.message = value.message;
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
