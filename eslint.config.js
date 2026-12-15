import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'native/**',
      'cep/lib/**',
      'jsx/**',
      '.venv-native/**',
      'sdk/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExportDefaultDeclaration',
          message: 'Default exports are forbidden by PLAN.md §1. Use named exports.',
        },
      ],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['../bridge*', '../../bridge*', '../../../bridge*'], message: 'src/core cannot import from src/bridge.' },
            { group: ['../panel*', '../../panel*', '../../../panel*'], message: 'src/core cannot import from src/panel.' },
            { group: ['node:*', 'fs', 'path', 'os', 'http', 'https', 'child_process', 'crypto', 'net', 'vm'], message: 'src/core cannot import Node built-ins.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/panel/**/*.ts', 'src/searchbar/**/*.ts', 'src/animator/**/*.ts', 'src/background/**/*.ts', 'src/demo/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*', 'fs', 'path', 'os', 'http', 'https', 'child_process', 'crypto', 'net', 'vm'], message: 'UI/panel code cannot import Node built-ins directly.' },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'tools/**/*.mjs', 'tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['vite.config.ts', 'vitest.config.ts', 'eslint.config.js', 'src/env.d.ts'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
);
