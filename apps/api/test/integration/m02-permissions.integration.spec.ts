import path from 'node:path';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { OrgService } from '../../src/modules/m01-org';
import { IamService } from '../../src/modules/m02-iam';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

/**
 * IamService.can() combines permission + scope + validity dates — this is
 * the decision PermissionGuard (apps/api/src/auth/permission.guard.ts) makes
 * for every guarded route.
 */
describe('M02 permissions: can() combines permission + scope', () => {
  const db = getDb();
  const org = new OrgService();
  const iam = new IamService(org);

  async function truncateAll(): Promise<void> {
    await db.execute(sql`truncate table
      m02_iam.role_permissions, m02_iam.permissions, m02_iam.role_assignments, m02_iam.roles,
      m02_iam.memberships, m02_iam.identities,
      m01_org.locations, m01_org.branches, m01_org.legal_entities, m01_org.tenants
      restart identity cascade`);
  }

  beforeAll(async () => {
    await truncateAll();
    await loadSeed(SEED_FILE);
  });

  afterAll(async () => {
    await truncateAll();
    await closeDb();
  });

  async function membershipFor(email: string) {
    const tenant = await org.getTenantByCode('NILE');
    const identity = await iam.getIdentityByEmail(email);
    const membership = await iam.getMembership(identity!.id, tenant!.id);
    return { tenant: tenant!, membership: membership! };
  }

  it('a cashier does not have gl.journal.post (not a sensible default grant for that role)', async () => {
    const { tenant, membership } = await membershipFor('cashier1@mizan.test');
    await expect(iam.can(membership.id, tenant.id, 'gl.journal.post')).resolves.toBe(false);
    await expect(iam.can(membership.id, tenant.id, 'org.read')).resolves.toBe(true);
  });

  it('an accountant has gl.journal.post and gl.journal.manual', async () => {
    const { tenant, membership } = await membershipFor('accountant@mizan.test');
    await expect(iam.can(membership.id, tenant.id, 'gl.journal.post')).resolves.toBe(true);
    await expect(iam.can(membership.id, tenant.id, 'gl.journal.manual')).resolves.toBe(true);
  });

  it('a storekeeper has inventory.move.post but not gl.journal.post', async () => {
    const { tenant, membership } = await membershipFor('storekeeper@mizan.test');
    await expect(iam.can(membership.id, tenant.id, 'inventory.move.post')).resolves.toBe(true);
    await expect(iam.can(membership.id, tenant.id, 'gl.journal.post')).resolves.toBe(false);
  });

  it("mgr_alx's org.read is scoped to branch ALX: true for ALX, false for CAI", async () => {
    const entity = await org.getLegalEntityByCode((await org.getTenantByCode('NILE'))!.id, 'NILE-01');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');
    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    const { tenant, membership } = await membershipFor('mgr_alx@mizan.test');

    await expect(iam.can(membership.id, tenant.id, 'org.read', { branchId: alx!.id })).resolves.toBe(true);
    await expect(iam.can(membership.id, tenant.id, 'org.read', { branchId: cai!.id })).resolves.toBe(false);
  });

  it('a permission the role was never granted is denied even with a matching scope', async () => {
    const entity = await org.getLegalEntityByCode((await org.getTenantByCode('NILE'))!.id, 'NILE-01');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');
    const { tenant, membership } = await membershipFor('mgr_alx@mizan.test');

    await expect(iam.can(membership.id, tenant.id, 'gl.journal.post', { branchId: alx!.id })).resolves.toBe(false);
  });
});
