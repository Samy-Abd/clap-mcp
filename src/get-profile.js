import * as z from 'zod/v4';
import { t } from './language.js';
import { refractErrorResponse } from './tool-response.js';

const nullableText = z.string().nullable();
export const profileSchema = z.object({
  id: z.string().min(1),
  username: nullableText,
  display_name: nullableText,
  avatar_url: nullableText,
  bio: nullableText,
  country: nullableText,
  locale: z.string().min(1),
  timezone: z.string().min(1),
  profile_url: nullableText,
  created_at: z.iso.datetime(),
  // Older Member responses omit the credential block.
  credential: z.object({ scopes: z.array(z.string().min(1)) }).optional(),
});

export function registerGetProfile(server, client) {
  server.registerTool('get_profile', {
    description: t(
      'Reads the profile of the Refract member using this connection and the credential scope names when Refract provides them (profile:read).',
      'Consulte le profil du membre Refract associé à cette connexion et les noms des scopes du jeton lorsque Refract les fournit (profile:read).',
    ),
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async (_args, { signal }) => {
    try {
      const output = { data: await client.profile({ signal }) };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
