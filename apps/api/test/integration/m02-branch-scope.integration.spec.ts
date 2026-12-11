import path from 'node:path';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { OrgService } from '../../src/modules/m01-org';
import { IamService } from '../../src/modules/m02-iam';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

/**
 * M01-UAT-002 / M02-UAT-002: a user scoped to one branch must not be able to
 * read another branch's data — the API returns nothing (modelled here as
 * null, since there is no HTTP layer yet) and the attempt is a decision a
 * route guard would log.
 *
 * seed/fake_company.yaml scopes `mgr_alx` (branch_manager) to branch ALX
 * only, in legal entity NILE-01 which also has branch CAI.
 */
describe('M02 authorization scope: a branch manager cannot read another branch', () => {
  const db = getDb();
  const org = new OrgService();
  const iam = new IamService(org);

  beforeAll(async () => {
    await db.execute(sql`truncate table
      m02_iam.role_assignments, m02_iam.roles, m02_iam.memberships, m02_iam.identities,
      m01_org.locations, m01_org.branches, m01_org.legal_entities, m01_org.tenants
      restart identity cascade`);
    await loadSeed(SEED_FILE);
  });

  afterAll(closeDb);

  it('mgr_alx (branch_manager, scope: branch ALX) can read ALX but not CAI', async () => {
    const tenant = await org.getTenantByCode('NILE');
    expect(tenant).not.toBeNull();

    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    expect(entity).not.toBeNull();

    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');
    expect(cai).not.toBeNull();
    expect(alx).not.toBeNull();

    const identity = await iam.getIdentityByEmail('mgr_alx@mizan.test');
    expect(identity).not.toBeNull();
    const membership = await iam.getMembership(identity!.id, tenant!.id);
    expect(membership).not.toBeNull();

    await expect(iam.canAccessBranch(membership!.id, tenant!.id, cai!.id)).resolves.toBe(false);
    await expect(iam.canAccessBranch(membership!.id, tenant!.id, alx!.id)).resolves.toBe(true);

    // What a route guard would actually do with that decision: CAI's data
    // comes back as nothing (404-shaped), ALX's data comes back real.
    const readBranch = async (branchId: string) =>
      (await iam.canAccessBranch(membership!.id, tenant!.id, branchId)) ? org.getBranchById(branchId) : null;

    expect(await readBranch(cai!.id)).toBeNull();
    expect((await readBranch(alx!.id))?.code).toBe('ALX');
  });

  it('admin (system_admin, no scope -> tenant-wide) can read both CAI and ALX', async () => {
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');

    const identity = await iam.getIdentityByEmail('admin@mizan.test');
    const membership = await iam.getMembership(identity!.id, tenant!.id);

    await expect(iam.canAccessBranch(membership!.id, tenant!.id, cai!.id)).resolves.toBe(true);
    await expect(iam.canAccessBranch(membership!.id, tenant!.id, alx!.id)).resolves.toBe(true);
  });

  it('sales_cai (sales_rep, scope: branch CAI) can read CAI but not ALX', async () => {
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');

    const identity = await iam.getIdentityByEmail('sales_cai@mizan.test');
    const membership = await iam.getMembership(identity!.id, tenant!.id);

    await expect(iam.canAccessBranch(membership!.id, tenant!.id, cai!.id)).resolves.toBe(true);
    await expect(iam.canAccessBranch(membership!.id, tenant!.id, alx!.id)).resolves.toBe(false);
  });

  it('storekeeper (scope: locations CAI-MAIN, CAI-DMG) resolves up to branch CAI only', async () => {
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');

    const identity = await iam.getIdentityByEmail('storekeeper@mizan.test');
    const membership = await iam.getMembership(identity!.id, tenant!.id);

    await expect(iam.canAccessBranch(membership!.id, tenant!.id, cai!.id)).resolves.toBe(true);
    await expect(iam.canAccessBranch(membership!.id, tenant!.id, alx!.id)).resolves.toBe(false);
  });

  it('accountant (scope: legal entity NILE-01) can read every branch under that entity', async () => {
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');

    const identity = await iam.getIdentityByEmail('accountant@mizan.test');
    const membership = await iam.getMembership(identity!.id, tenant!.id);

    await expect(iam.canAccessBranch(membership!.id, tenant!.id, cai!.id)).resolves.toBe(true);
    await expect(iam.canAccessBranch(membership!.id, tenant!.id, alx!.id)).resolves.toBe(true);
  });
});
