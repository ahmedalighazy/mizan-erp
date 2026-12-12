import { pgSchema, uuid, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

// M15 — item master. Minimal slice: one Item per tenant, shared across the
// tenant's legal entities. UOM conversions, barcodes, batches/serials, tax
// codes and categories are explicitly out of scope for this session.
//
// tenantId is a LOGICAL reference to m01-org's row (same convention as
// m18-gl: no cross-schema FK, so each module's migrations stay independent
// and the module-boundary lint rule allows no cross-module schema import).
export const m15ItemsSchema = pgSchema('m15_items');

export const items = m15ItemsSchema.table(
  'items',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en'),
    type: text('type').notNull(), // 'stock' | 'service' | 'non_stock_consumable'
    baseUom: text('base_uom').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantCodeUnique: uniqueIndex('items_tenant_code_unique').on(table.tenantId, table.code),
  }),
);
