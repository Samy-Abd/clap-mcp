import * as z from 'zod/v4';

// JSON Schema counts Unicode code points; JavaScript string.length counts UTF-16 units.
export function textSchema(minLength, maxLength) {
  return z.string().refine((value) => {
    const length = [...value].length;
    return length >= minLength && length <= maxLength;
  }, `La longueur doit être comprise entre ${minLength} et ${maxLength} caractères.`)
    .meta({ minLength, maxLength });
}

export function validateListFields({ name, description, visibility }, { requireName = false } = {}) {
  if ((requireName || name !== undefined)
      && (typeof name !== 'string' || name.length === 0 || [...name].length > 200)) {
    throw new TypeError('A list name between 1 and 200 characters is required.');
  }
  if (description !== undefined && description !== null
      && (typeof description !== 'string' || [...description].length > 2000)) {
    throw new TypeError('A list description of at most 2000 characters or null is required.');
  }
  if (visibility !== undefined && !['public', 'followers', 'private'].includes(visibility)) {
    throw new TypeError('List visibility must be public, followers or private.');
  }
}
