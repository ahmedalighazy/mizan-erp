/* eslint-env node */

const path = require('path');
const { discoverModules } = require('./tools/eslint-plugin-mizan-boundaries/lib/discover-modules');

// Derived automatically from the folders under apps/api/src/modules/ (each
// must be named "mNN-name", e.g. m01-org; its pgSchema is the same name with
// dashes replaced by underscores, e.g. m01_org). A new module is covered as
// soon as its folder exists — nothing to edit here.
const MIZAN_MODULES = discoverModules(path.join(__dirname, 'apps/api/src/modules'));

// tsconfig-style path aliases to resolve for the module-boundary rule, if any
// are ever added to apps/api/tsconfig.json's compilerOptions.paths. Empty for
// now — every import in the codebase is relative.
const MIZAN_MODULE_ALIASES = [];

module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint', 'mizan-boundaries'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: { node: true, es2022: true },
  ignorePatterns: ['dist', 'build', 'node_modules', 'drizzle/migrations', '*.cjs'],
  rules: {
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
  },
  overrides: [
    {
      // Module-boundary enforcement (CLAUDE.md rule #1): a module never reads
      // or writes another module's tables directly, only its public service.
      files: ['apps/api/src/modules/**/*.ts'],
      rules: {
        'mizan-boundaries/no-cross-module-internals': [
          'error',
          { aliases: MIZAN_MODULE_ALIASES, modules: MIZAN_MODULES },
        ],
        // A module must use currentDb()/runInTransaction from db/context,
        // never db/client (getDb) directly (CMN-07 transaction propagation).
        'mizan-boundaries/no-db-client-in-modules': 'error',
      },
    },
    {
      files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts'],
      env: { jest: true },
    },
    {
      files: ['apps/web/**/*.tsx', 'apps/web/**/*.ts'],
      env: { browser: true },
    },
  ],
};
