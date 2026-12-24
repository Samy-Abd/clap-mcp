// Language of every text shown to people: tool descriptions, approval forms, messages and command line.
// Codes, field names and Refract data are never translated.
const languages = ['en', 'fr'];

// Schemas and descriptions are built when modules load, so the language is fixed for the whole process.
export const language = languages.includes(process.env.MCP_LANGUAGE) ? process.env.MCP_LANGUAGE : 'en';

export function assertLanguage(env = process.env) {
  if (env.MCP_LANGUAGE !== undefined && !languages.includes(env.MCP_LANGUAGE)) {
    throw new Error('MCP_LANGUAGE must be en or fr.');
  }
}

// Both versions stay side by side: change them together.
export function t(english, french) {
  return language === 'fr' ? french : english;
}
