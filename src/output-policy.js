import * as z from 'zod/v4';
import { auditMetadata } from './audit-metadata.js';
import { outputSchemas } from './output-schemas.js';
import { refractErrorResponse, projectError } from './tool-response.js';
import { RefractError } from './refract-client.js';

const fields = new Set(['data', 'id', 'ids', 'refract', 'type', 'title', 'status', 'value', 'target', 'movie', 'show', 'episode', 'season', 'number', 'watched_at', 'local', 'next_cursor', 'has_more', 'cursor', 'visibility', 'name', 'items']);
function invalidResponse(field) {
  return refractErrorResponse(new RefractError('Invalid MCP response.', { code: 'INVALID_RESPONSE', auditField: field }));
}
function issueField(error) {
  const path = error?.issues?.[0]?.path;
  return Array.isArray(path) ? path.findLast(part => typeof part === 'string' && fields.has(part)) ?? 'shape' : 'shape';
}

export function createOutputPolicy(secrets = []) {
  // Capture deployment credentials in a closure, never in tool configuration
  // or diagnostics. Search the serialized form too for JSON-escaped tokens.
  // A function keeps renewed tokens covered.
  const fixed = typeof secrets === 'function' ? undefined : [...secrets];
  const credentials = () => (fixed ?? secrets()).filter(value => typeof value === 'string' && value.length);
  const containsSecret = value => {
    const serialized = JSON.stringify(value);
    return credentials().some(secret => serialized?.includes(JSON.stringify(secret).slice(1, -1)));
  };
  const discoverySchemas = Object.fromEntries(Object.entries(outputSchemas).map(([name, schema]) => {
    const original = schema['~standard'];
    const compact = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output', reused: 'ref' });
    return [name, { '~standard': { ...original, jsonSchema: { ...original.jsonSchema, output: () => compact } } }];
  }));
  return Object.freeze({
    schema: name => discoverySchemas[name],
    project(name, result) {
      try {
        // The SDK drives approvals after this callback. Their requestState and
        // inputRequests must survive unchanged, including legacy elicitation.
        if (result?.resultType === 'input_required') return containsSecret(result) ? invalidResponse() : result;
        const schema = outputSchemas[name];
        if (!result?.isError && !schema) return containsSecret(result) ? invalidResponse() : result;
        const value = result?.isError ? projectError(result.structuredContent) : schema.parse(result?.structuredContent);
        const projected = {
          ...(result.isError ? { isError: true } : {}),
          structuredContent: value,
          content: [{ type: 'text', text: !result.isError && name === 'export_data' ? value.data.content : JSON.stringify(value) }],
        };
        // Text-only clients must also learn that the export continues.
        if (!result.isError && name === 'export_data' && value.has_more) {
          projected.content.push({ type: 'text', text: JSON.stringify({ has_more: true, next_cursor: value.next_cursor }) });
        }
        if (containsSecret(projected)) return invalidResponse();
        if (auditMetadata.has(result)) auditMetadata.set(projected, auditMetadata.get(result));
        return projected;
      } catch (error) {
        // Never expose schema diagnostics or rejected upstream field values.
        return invalidResponse(issueField(error));
      }
    },
  });
}
