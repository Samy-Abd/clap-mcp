import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: ['node_modules/', 'coverage/', 'tmp/', '.agents/', '.approval-state/'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      'no-debugger': 'error',
      // ignoreRestSiblings : `const { cle, ...reste } = objet` sert à retirer une clé, pas de bruit à signaler.
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    // Le transport stdio réserve stdout au protocole MCP : seuls les messages d'erreur sont autorisés.
    files: ['src/**/*.js'],
    rules: {
      'no-console': ['error', { allow: ['error'] }],
    },
  },
];
