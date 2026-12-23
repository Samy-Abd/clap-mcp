import { outputSchemas } from './output-schemas.js';
import { refractErrorResponse, projectError } from './tool-response.js';
import { RefractError } from './refract-client.js';

function invalidResponse() {
  return refractErrorResponse(new RefractError('Réponse MCP invalide.', { code: 'INVALID_RESPONSE' }));
}

export function createOutputPolicy(secrets = []) {
  // Capture deployment credentials in a closure, never in tool configuration
  // or diagnostics. Search the serialized form too for JSON-escaped tokens.
  const credentials = [...new Set(secrets.filter(value => typeof value === 'string' && value.length))];
  const containsSecret = value => {
    const serialized = JSON.stringify(value);
    return credentials.some(secret => serialized?.includes(JSON.stringify(secret).slice(1, -1)));
  };
  return Object.freeze({
    schema: name => outputSchemas[name],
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
        return containsSecret(projected) ? invalidResponse() : projected;
      } catch {
        // Never expose schema diagnostics or rejected upstream field values.
        return invalidResponse();
      }
    },
  });
}
