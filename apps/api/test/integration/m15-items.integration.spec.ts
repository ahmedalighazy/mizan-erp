import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { OrgService } from '../../src/modules/m01-org';
import { ItemsService } from '../../src/modules/m15-items';

describe('M15 items: minimal item master', () => {
  const db = getDb();
  const org = new OrgService();
  const items = new ItemsService();
  let tenantId: string;

  async function truncateAll(): Promise<void> {
    await db.execute(sql`truncate table m15_items.items, m01_org.tenants restart identity cascade`);
  }

  beforeAll(async () => {
    await truncateAll();
    const tenant = await org.upsertTenant({ code: 'ITEMS-T', nameAr: 'مستأجر اختبار الأصناف' });
    tenantId = tenant.id;
  });

  afterAll(async () => {
    await truncateAll();
    await closeDb();
  });

  it('upserts an item by (tenant, code) and reads it back by code and by id', async () => {
    const created = await items.upsertItem({
      tenantId,
      code: 'ITEM-001',
      nameAr: 'صنف تجريبي',
      nameEn: 'Test Item',
      type: 'stock',
      baseUom: 'PCS',
    });
    expect(created.status).toBe('active');

    const byCode = await items.getItemByCode(tenantId, 'ITEM-001');
    expect(byCode?.id).toBe(created.id);

    const byId = await items.getItemById(created.id);
    expect(byId?.nameEn).toBe('Test Item');
  });

  it('re-upserting the same (tenant, code) updates the row instead of creating a second one', async () => {
    const first = await items.upsertItem({
      tenantId,
      code: 'ITEM-002',
      nameAr: 'اسم أول',
      type: 'service',
      baseUom: 'HR',
    });
    const second = await items.upsertItem({
      tenantId,
      code: 'ITEM-002',
      nameAr: 'اسم محدث',
      type: 'service',
      baseUom: 'HR',
    });
    expect(second.id).toBe(first.id);
    expect(second.nameAr).toBe('اسم محدث');

    const byCode = await items.getItemByCode(tenantId, 'ITEM-002');
    expect(byCode?.id).toBe(first.id);
    expect(byCode?.nameAr).toBe('اسم محدث');
  });

  it('getItemByCode returns null for an unknown code', async () => {
    const missing = await items.getItemByCode(tenantId, 'NO-SUCH-ITEM');
    expect(missing).toBeNull();
  });
});
