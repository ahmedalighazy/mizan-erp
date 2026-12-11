/** Unit tests only — no database required. Integration tests live under
 * test/integration and run via jest-integration.config.js against the real
 * PostgreSQL started by docker-compose. */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testRegex: 'src/.*\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
};
