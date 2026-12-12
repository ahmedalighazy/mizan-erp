import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { locations } from '../../src/modules/m01-org/db/schema';
import { OrgService } from '../../src/modules/m01-org';
import { GlService } from '../../src/modules/m18-gl';
import { ItemsService } from '../../src/modules/m15-items';
import { InventoryService } from '../../src/modules/m16-inventory';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

describe('M16 inventory: stock ledger and moving weighted average', () => {
  const db = getDb();
  const org = new OrgService();
  const gl = new GlService(org);
  const items = new ItemsService();
  const inventory = new InventoryService(gl, org);

  let tenantId: string;
  let legalEntityId: string;
  let caiMainLocationId: string;
  let alxPosLocationId: string;

  async function truncateAll(): Promise<void> {
    await db.execute(sql`truncate table
      m16_inventory.cost_adjustments, m16_inventory.stock_movements, m16_inventory.item_costs, m16_inventory.stock_balances,
      m15_items.items,
      m18_gl.journal_lines, m18_gl.journal_entries, m18_gl.entry_number_counters, m18_gl.periods, m18_gl.accounts,
      m02_iam.role_permissions, m02_iam.permissions, m02_iam.role_assignments, m02_iam.roles,
      m02_iam.memberships, m02_iam.identities,
      m01_org.locations, m01_org.branches, m01_org.legal_entities, m01_org.tenants
      restart identity cascade`);
  }

  async function locationIdByCode(code: string): Promise<string> {
    const [row] = await db.select().from(locations).where(eq(locations.code, code));
    return row!.id;
  }

  beforeAll(async () => {
    await truncateAll();
    await loadSeed(SEED_FILE);
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    tenantId = tenant!.id;
    legalEntityId = entity!.id;
    caiMainLocationId = await locationIdByCode('CAI-MAIN');
    alxPosLocationId = await locationIdByCode('ALX-POS');
  });

  afterAll(async () => {
    await truncateAll();
    await closeDb();
  });

  it(
    'receive 1,000 @ 960 -> avg 960; issue 200 -> avg still 960; cost adjustment +140,000 -> ' +
      'on_hand_share 112,000, sold_share 28,000, avg 1,100; valuation equals GL 1301',
    async () => {
      const item = await items.upsertItem({ tenantId, code: 'REQ-SCENARIO', nameAr: 'صنف اختبار السيناريو المطلوب', type: 'stock', baseUom: 'PCS' });

      await inventory.receiveStock({
        tenantId,
        legalEntityId,
        locationId: caiMainLocationId,
        itemId: item.id,
        qty: '1000',
        unitCost: '960',
        sourceType: 'test.grn',
        sourceId: randomUUID(),
        movementDate: '2026-07-01',
      });
      let cost = await inventory.getItemCost(legalEntityId, item.id);
      expect(cost.averageCost.toFixed(4)).toBe('960.0000');
      expect(cost.totalValue.toFixed(4)).toBe('960000.0000');
      expect((await inventory.getStockBalance(caiMainLocationId, item.id)).toFixed(6)).toBe('1000.000000');

      await inventory.issueStock({
        tenantId,
        legalEntityId,
        locationId: caiMainLocationId,
        itemId: item.id,
        qty: '200',
        sourceType: 'test.delivery',
        sourceId: randomUUID(),
        movementDate: '2026-07-02',
      });
      cost = await inventory.getItemCost(legalEntityId, item.id);
      expect(cost.averageCost.toFixed(4)).toBe('960.0000');
      expect(cost.qtyOnHand.toFixed(6)).toBe('800.000000');
      expect(cost.totalValue.toFixed(4)).toBe('768000.0000');

      const split = inventory.splitCostAdjustment('140000', '800', '200');
      expect(split.on_hand_share.toFixed(4)).toBe('112000.0000');
      expect(split.sold_share.toFixed(4)).toBe('28000.0000');

      await inventory.adjustCost({
        tenantId,
        legalEntityId,
        itemId: item.id,
        amount: '140000',
        onHandQty: '800',
        soldQty: '200',
        sourceType: 'test.landed_cost',
        sourceId: randomUUID(),
        postingDate: '2026-07-03',
      });
      cost = await inventory.getItemCost(legalEntityId, item.id);
      expect(cost.totalValue.toFixed(4)).toBe('880000.0000');
      expect(cost.averageCost.toFixed(4)).toBe('1100.0000');

      const recon = await inventory.checkReconciliation(legalEntityId);
      expect(recon.movesMatchBalances).toBe(true);
      expect(recon.valuationMatchesGl).toBe(true);
      expect(recon.totalValuation.toFixed(4)).toBe('880000.0000');
      expect(recon.glInventoryBalance.toFixed(4)).toBe('880000.0000');
    },
  );

  it('rejects an issue that would leave a location with negative stock when the location does not allow it', async () => {
    const item = await items.upsertItem({ tenantId, code: 'NEG-DISALLOWED', nameAr: 'صنف سالب ممنوع', type: 'stock', baseUom: 'PCS' });
    await inventory.receiveStock({
      tenantId,
      legalEntityId,
      locationId: caiMainLocationId,
      itemId: item.id,
      qty: '5',
      unitCost: '10',
      sourceType: 'test.grn',
      sourceId: randomUUID(),
      movementDate: '2026-07-05',
    });

    await expect(
      inventory.issueStock({
        tenantId,
        legalEntityId,
        locationId: caiMainLocationId,
        itemId: item.id,
        qty: '10',
        sourceType: 'test.delivery',
        sourceId: randomUUID(),
        movementDate: '2026-07-05',
      }),
    ).rejects.toThrow(/does not allow negative stock/);
  });

  it('allows an issue that leaves a location with negative stock when locations.allow_negative = true', async () => {
    const item = await items.upsertItem({ tenantId, code: 'NEG-ALLOWED', nameAr: 'صنف سالب مسموح', type: 'stock', baseUom: 'PCS' });
    await inventory.receiveStock({
      tenantId,
      legalEntityId,
      locationId: alxPosLocationId,
      itemId: item.id,
      qty: '10',
      unitCost: '100',
      sourceType: 'test.grn',
      sourceId: randomUUID(),
      movementDate: '2026-07-06',
    });

    const movement = await inventory.issueStock({
      tenantId,
      legalEntityId,
      locationId: alxPosLocationId,
      itemId: item.id,
      qty: '15',
      sourceType: 'test.delivery',
      sourceId: randomUUID(),
      movementDate: '2026-07-06',
    });
    expect(movement.value).toBe('1500.0000');

    const balance = await inventory.getStockBalance(alxPosLocationId, item.id);
    expect(balance.toFixed(6)).toBe('-5.000000');
  });

  it('a receive double-submitted with the same sourceId produces one movement, not two', async () => {
    const item = await items.upsertItem({ tenantId, code: 'IDEMPOTENT-RECEIVE', nameAr: 'صنف استلام متكرر', type: 'stock', baseUom: 'PCS' });
    const sourceId = randomUUID();

    const first = await inventory.receiveStock({
      tenantId,
      legalEntityId,
      locationId: caiMainLocationId,
      itemId: item.id,
      qty: '50',
      unitCost: '20',
      sourceType: 'test.grn',
      sourceId,
      movementDate: '2026-07-07',
    });
    const second = await inventory.receiveStock({
      tenantId,
      legalEntityId,
      locationId: caiMainLocationId,
      itemId: item.id,
      qty: '50',
      unitCost: '20',
      sourceType: 'test.grn',
      sourceId,
      movementDate: '2026-07-07',
    });
    expect(second.id).toBe(first.id);

    const balance = await inventory.getStockBalance(caiMainLocationId, item.id);
    expect(balance.toFixed(6)).toBe('50.000000');
  });

  it('the database rejects a stock movement with a non-positive quantity', async () => {
    const item = await items.upsertItem({ tenantId, code: 'ZERO-QTY', nameAr: 'صنف كمية صفرية', type: 'stock', baseUom: 'PCS' });
    await expect(
      db.execute(sql`
        insert into m16_inventory.stock_movements
          (id, tenant_id, legal_entity_id, location_id, item_id, type, qty, unit_cost, value, source_type, source_id, movement_date)
        values
          (${randomUUID()}, ${tenantId}, ${legalEntityId}, ${caiMainLocationId}, ${item.id}, 'receive', 0, 10, 0, 'test.bad', ${randomUUID()}, '2026-07-08')
      `),
    ).rejects.toThrow();
  });
});
