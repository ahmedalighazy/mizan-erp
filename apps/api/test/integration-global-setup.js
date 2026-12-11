// Jest's globalSetup runs in its own process, before ts-jest's transform is
// available, so this is plain JS that registers ts-node itself. Applying
// migrations here (idempotent — drizzle tracks what's already applied)
// means `pnpm --filter @mizan/api run test:integration` always runs against
// an up-to-date schema, locally and in CI, without a separate manual step.
require('ts-node/register/transpile-only');

module.exports = async function globalSetup() {
  const { migrate } = require('drizzle-orm/postgres-js/migrator');
  const { getDb, closeDb } = require('../src/db/client');

  const db = getDb();
  await migrate(db, { migrationsFolder: './drizzle/migrations' });
  await closeDb();
};
