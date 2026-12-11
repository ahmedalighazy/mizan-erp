import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { closeDb, getDb } from './client';

async function main() {
  const db = getDb();
  await migrate(db, { migrationsFolder: './drizzle/migrations' });
  await closeDb();
  // eslint-disable-next-line no-console
  console.log('Migrations applied.');
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
