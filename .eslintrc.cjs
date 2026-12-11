/* eslint-env node */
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
        'mizan-boundaries/no-cross-module-internals': 'error',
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
