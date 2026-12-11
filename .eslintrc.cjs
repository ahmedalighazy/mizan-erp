/* eslint-env node */

// Registry for the module-boundary rule. Add an entry here for every real
// module under apps/api/src/modules/ as it's created (Session 2+: M01, M02, ...)
// so the rule can flag raw SQL that names another module's pgSchema directly.
const MIZAN_MODULES = [
  // { name: 'm01-org', schema: 'm01_org' },
];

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
