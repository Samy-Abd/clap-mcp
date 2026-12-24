import * as z from 'zod/v4';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({});

export function registerGetUpNext(server, client) {
  server.registerTool(
    'get_up_next',
    {
      description: 'Consulte les prochains épisodes des séries et animes dans Refract (scope history:read).',
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (_args, { signal }) => {
      const data = [];
      try {
        for await (const page of client.upNextPages({ signal })) {
          for (const item of page) {
            if (knownReadEntry('up_next', item) && item?.show?.type === 'show') data.push(item);
          }
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      const output = { data };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
