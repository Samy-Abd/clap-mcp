import * as z from 'zod/v4';
import { RefractError } from './refract-client.js';

export const daySchema = z.iso.date();
const calendarFactSchema = z.object({
  local: z.union([daySchema, z.iso.datetime({ offset: true })]),
  tz: z.string().min(1).nullable(),
});

export function watchedDay(watchedAt) {
  if (watchedAt === null) return null;
  const parsed = calendarFactSchema.safeParse(watchedAt);
  if (!parsed.success) {
    throw new RefractError('Refract returned an invalid watch date.', { code: 'INVALID_RESPONSE' });
  }
  return parsed.data.local.slice(0, 10);
}
