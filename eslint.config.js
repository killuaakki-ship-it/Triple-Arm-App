import js from '@eslint/js';
import globals from 'globals';
import ts from 'typescript-eslint';

export default [
  { ignores: ['dist/**', 'release/**', 'node_modules/**'] },
  { ...js.configs.recommended, files: ['desktop/**/*.cjs', 'desktop/**/*.js', 'tests/**/*.js'] },
  ...ts.configs.recommended.map(config => ({ ...config, files: ['server/**/*.ts'] })),
  {
    files: ['server/**/*.ts', 'desktop/**/*.cjs', 'tests/**/*.js'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['desktop/**/*.js'],
    languageOptions: { globals: globals.browser }
  },
  {
    files: ['desktop/game.js'],
    languageOptions: { globals: { get: 'readonly', message: 'readonly', time: 'readonly' } }
  },
  {
    files: ['server/**/*.ts'],
    rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] }
  }
];
