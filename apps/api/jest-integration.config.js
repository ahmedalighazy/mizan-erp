/** Integration tests against a real PostgreSQL (docker-compose service "postgres").
 * Run `docker compose up -d postgres` first, then `pnpm --filter @mizan/api run test:integration`. */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testRegex: 'test/integration/.*\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  // Applies drizzle migrations once before the whole suite runs (idempotent),
  // so these tests never run against a stale/missing schema.
  globalSetup: '<rootDir>/test/integration-global-setup.js',
  // These tests all hit the same real, shared PostgreSQL and several of them
  // truncate whole tables in beforeEach/beforeAll. Running spec files in
  // parallel workers races those truncations against each other's inserts,
  // so force one spec file at a time.
  maxWorkers: 1,
};
