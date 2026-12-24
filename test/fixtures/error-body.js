import { errorMessage } from '../../src/tool-response.js';

// Corps d'erreur attendu : le message par défaut s'ajoute au code, un message local reste prioritaire.
export const failed = (body) => (body?.code ? { message: errorMessage(body), ...body } : body);
