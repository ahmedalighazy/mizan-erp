import path from 'node:path';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { branches, legalEntities, locations, tenants } from '../../src/modules/m01-org/db/schema';
import { identities, memberships, roleAssignments, roles } from '../../src/modules/m02-iam/db/schema';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

/**
 * The seed loader must be idempotent (PROMPTS.md Session 2 "done when"):
 * running it twice against the same database must produce the same rows,
 * never duplicates — it's meant to be safe to re-run on every deploy.
 */
describe('Seed loader idempotency (seed/fake_company.yaml)', () => {
  const db = getDb();

  async function truncateAll(): Promise<void> {
    await db.execute(sql`truncate table
      m02_iam.role_assignments, m02_iam.roles, m02_iam.memberships, m02_iam.identities,
      m01_org.locations, m01_org.branches, m01_org.legal_entities, m01_org.tenants
      restart identity cascade`);
  }

  beforeEach(truncateAll);
  afterAll(async () => {
    await truncateAll();
    await closeDb();
  });

  it('creates the same rows whether run once or run twice', async () => {
    await loadSeed(SEED_FILE);
    const firstRun = {
      tenants: await db.select().from(tenants),
      legalEntities: await db.select().from(legalEntities),
      branches: await db.select().from(branches),
      locations: await db.select().from(locations),
      identities: await db.select().from(identities),
      memberships: await db.select().from(memberships),
      roles: await db.select().from(roles),
      roleAssignments: await db.select().from(roleAssignments),
    };

    // Run again. Nothing in the inputs changed, so nothing should change here.
    await loadSeed(SEED_FILE);
    const secondRun = {
      tenants: await db.select().from(tenants),
      legalEntities: await db.select().from(legalEntities),
      branches: await db.select().from(branches),
      locations: await db.select().from(locations),
      identities: await db.select().from(identities),
      memberships: await db.select().from(memberships),
      roles: await db.select().from(roles),
      roleAssignments: await db.select().from(roleAssignments),
    };

    for (const key of Object.keys(firstRun) as (keyof typeof firstRun)[]) {
      expect(secondRun[key]).toHaveLength(firstRun[key].length);
      expect(secondRun[key].map((r) => r.id).sort()).toEqual(firstRun[key].map((r) => r.id).sort());
    }

    // Sanity-check the counts actually reflect the fixture (NILE-01, branches CAI/ALX).
    expect(firstRun.tenants).toHaveLength(1);
    expect(firstRun.legalEntities).toHaveLength(1);
    expect(firstRun.branches).toHaveLength(2);
    expect(firstRun.locations).toHaveLength(6); // CAI-MAIN, CAI-DMG, CAI-POS, ALX-MAIN, ALX-POS, TRANSIT
    expect(firstRun.identities).toHaveLength(6); // admin, accountant, storekeeper, sales_cai, mgr_alx, cashier1
  });
});
