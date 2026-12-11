import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { OrgService } from '../../src/modules/m01-org';
import { locations } from '../../src/modules/m01-org/db/schema';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

/**
 * M01 section 5: "موقع قيد النقل" (in_transit) belongs to the legal entity,
 * not a branch — the only location type allowed to have no branch, and at
 * most one per legal entity.
 */
describe('In-transit location: shared per legal entity, no branch', () => {
  const db = getDb();
  const org = new OrgService();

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

  it('is loaded by the seed: fake_company.yaml has 6 locations, one of them in_transit with no branch', async () => {
    await loadSeed(SEED_FILE);
    const rows = await db.select().from(locations);
    expect(rows).toHaveLength(6);

    const transit = rows.find((r) => r.type === 'in_transit');
    expect(transit).toBeDefined();
    expect(transit?.code).toBe('TRANSIT');
    expect(transit?.branchId).toBeNull();
  });

  it('rejects a non-transit location with no branch (DB check constraint)', async () => {
    const tenant = await org.upsertTenant({ code: 'T1', nameAr: 'تجريبي' });
    const entity = await org.upsertLegalEntity({
      tenantId: tenant.id,
      code: 'E1',
      nameAr: 'كيان',
      functionalCurrency: 'EGP',
      fiscalYearStart: '01-01',
      costingMethod: 'moving_average',
    });

    await expect(
      db.insert(locations).values({
        id: randomUUID(),
        tenantId: tenant.id,
        legalEntityId: entity.id,
        branchId: null,
        code: 'BAD',
        nameAr: 'موقع بلا فرع',
        type: 'warehouse',
        allowNegative: false,
      }),
    ).rejects.toThrow(/locations_branch_required_unless_in_transit/);
  });

  it('rejects a second in-transit location for the same legal entity (partial unique index)', async () => {
    const tenant = await org.upsertTenant({ code: 'T2', nameAr: 'تجريبي 2' });
    const entity = await org.upsertLegalEntity({
      tenantId: tenant.id,
      code: 'E2',
      nameAr: 'كيان 2',
      functionalCurrency: 'EGP',
      fiscalYearStart: '01-01',
      costingMethod: 'moving_average',
    });

    await org.upsertInTransitLocation({
      tenantId: tenant.id,
      legalEntityId: entity.id,
      code: 'TRANSIT-1',
      nameAr: 'قيد النقل',
    });

    await expect(
      db.insert(locations).values({
        id: randomUUID(),
        tenantId: tenant.id,
        legalEntityId: entity.id,
        branchId: null,
        code: 'TRANSIT-2',
        nameAr: 'قيد النقل آخر',
        type: 'in_transit',
        allowNegative: false,
      }),
    ).rejects.toThrow(/locations_one_in_transit_per_entity/);
  });

  it('upsertInTransitLocation stays idempotent (re-seeding does not create a second row)', async () => {
    const tenant = await org.upsertTenant({ code: 'T3', nameAr: 'تجريبي 3' });
    const entity = await org.upsertLegalEntity({
      tenantId: tenant.id,
      code: 'E3',
      nameAr: 'كيان 3',
      functionalCurrency: 'EGP',
      fiscalYearStart: '01-01',
      costingMethod: 'moving_average',
    });

    const first = await org.upsertInTransitLocation({
      tenantId: tenant.id,
      legalEntityId: entity.id,
      code: 'TRANSIT',
      nameAr: 'قيد النقل',
    });
    const second = await org.upsertInTransitLocation({
      tenantId: tenant.id,
      legalEntityId: entity.id,
      code: 'TRANSIT',
      nameAr: 'قيد النقل (محدث)',
    });

    expect(second.id).toBe(first.id);
    const rows = await db.select().from(locations).where(sql`${locations.legalEntityId} = ${entity.id}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].nameAr).toBe('قيد النقل (محدث)');
  });
});
