import path from 'node:path';
import { closeDb } from './client';
import { loadSeed } from './seed';

// Default path assumes this runs from apps/api (ts-node from src/db, or
// compiled to dist/db — both are 4 directories below the repo root).
const DEFAULT_SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

async function main(): Promise<void> {
  const filePath = process.env.SEED_FILE ?? DEFAULT_SEED_FILE;
  await loadSeed(filePath);
  // eslint-disable-next-line no-console
  console.log(`Seed applied from ${filePath}`);
}

main()
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
