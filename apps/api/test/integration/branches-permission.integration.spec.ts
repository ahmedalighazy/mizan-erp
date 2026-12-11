import path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { OrgService } from '../../src/modules/m01-org';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

/**
 * End-to-end proof that PermissionGuard + @RequirePermission actually
 * enforce 'org.read' + branch scope on GET /org/branches/:id
 * (M01-UAT-002 / M02-UAT-002).
 */
describe('GET /org/branches/:id (PermissionGuard + RequirePermission)', () => {
  let app: INestApplication;
  const db = getDb();
  const org = new OrgService();

  beforeAll(async () => {
    await db.execute(sql`truncate table
      m02_iam.role_permissions, m02_iam.permissions, m02_iam.role_assignments, m02_iam.roles,
      m02_iam.memberships, m02_iam.identities,
      m01_org.locations, m01_org.branches, m01_org.legal_entities, m01_org.tenants
      restart identity cascade`);
    await loadSeed(SEED_FILE);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await closeDb();
  });

  async function branchIds() {
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    const alx = await org.getBranchByCode(entity!.id, 'ALX');
    const cai = await org.getBranchByCode(entity!.id, 'CAI');
    return { alx: alx!.id, cai: cai!.id };
  }

  it('mgr_alx (branch_manager, scoped to ALX) gets 200 for ALX and 403 for CAI', async () => {
    const { alx, cai } = await branchIds();

    await request(app.getHttpServer())
      .get(`/org/branches/${alx}`)
      .set('X-User-Email', 'mgr_alx@mizan.test')
      .set('X-Tenant-Code', 'NILE')
      .expect(200);

    await request(app.getHttpServer())
      .get(`/org/branches/${cai}`)
      .set('X-User-Email', 'mgr_alx@mizan.test')
      .set('X-Tenant-Code', 'NILE')
      .expect(403);
  });

  it('a request with no dev-auth headers at all is rejected with 401', async () => {
    const { alx } = await branchIds();
    await request(app.getHttpServer()).get(`/org/branches/${alx}`).expect(401);
  });

  it('an unknown identity is rejected with 401', async () => {
    const { alx } = await branchIds();
    await request(app.getHttpServer())
      .get(`/org/branches/${alx}`)
      .set('X-User-Email', 'nobody@mizan.test')
      .set('X-Tenant-Code', 'NILE')
      .expect(401);
  });

  it('the dev-only X-User-Email header auth is disabled in production, even with valid headers', async () => {
    const { alx } = await branchIds();
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await request(app.getHttpServer())
        .get(`/org/branches/${alx}`)
        .set('X-User-Email', 'admin@mizan.test')
        .set('X-Tenant-Code', 'NILE')
        .expect(401);
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('admin (system_admin, tenant-wide) gets 200 for both branches', async () => {
    const { alx, cai } = await branchIds();

    await request(app.getHttpServer())
      .get(`/org/branches/${alx}`)
      .set('X-User-Email', 'admin@mizan.test')
      .set('X-Tenant-Code', 'NILE')
      .expect(200);

    await request(app.getHttpServer())
      .get(`/org/branches/${cai}`)
      .set('X-User-Email', 'admin@mizan.test')
      .set('X-Tenant-Code', 'NILE')
      .expect(200);
  });
});
