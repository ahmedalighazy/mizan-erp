/** Integration tests against a real PostgreSQL (docker-compose service "postgres").
 * Run `docker compose up -d postgres` first, then `pnpm --filter @mizan/api run test:integration`. */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testRegex: 'test/integration/.*\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
};
