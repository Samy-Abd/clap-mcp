import { RefractError } from './refract-client.js';

const allowedDetails = ['stale_item_set', 'duplicate_list_name', 'ITEM_ALREADY_IN_LIST', 'remove_rewatches_first', 'unlisted_rewatches'];

export function refractErrorResponse(error) {
  const output = { code: 'REFRACT_ERROR' };
  if (error instanceof RefractError) {
    output.code = error.code ?? output.code;
    if (typeof error.requestId === 'string') output.request_id = error.requestId;
    if (allowedDetails.includes(error.detail)) output.detail = error.detail;
    if (Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds >= 0) {
      output.retry_after_seconds = error.retryAfterSeconds;
    }
  }
  return { isError: true, structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}
