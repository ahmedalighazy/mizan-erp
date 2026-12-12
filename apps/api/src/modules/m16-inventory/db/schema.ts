import { sql } from 'drizzle-orm';
import { pgSchema, uuid, text, numeric, timestamp, date, uniqueIndex, check } from 'drizzle-orm/pg-core';
import { NUMERIC_PRECISION } from '@mizan/shared';

// M16 — the quantity ledger. Three invariants (spec M16): (1) every
// quantity change is a posted StockMovement, never an edited balance; (2)
// valuation is a MOVING WEIGHTED AVERAGE per item at the LEGAL-ENTITY
// level (D-04) — quantities themselves are tracked per location; (3) total
// stock valuation must equal the GL's account 1301 balance at any moment.
//
// tenantId/legalEntityId/locationId/itemId columns are LOGICAL references
// to other modules' rows (same convention as m18-gl: no cross-schema FK,
// so each module's migrations stay independent).
export const m16InventorySchema = pgSchema('m16_inventory');

// Derived from stock_movements, kept in sync in the SAME transaction as the
// movement that changes it (never written to independently).
export const stockBalances = m16InventorySchema.table(
  'stock_balances',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    locationId: uuid('location_id').notNull(),
    itemId: uuid('item_id').notNull(),
    qtyOnHand: numeric('qty_on_hand', NUMERIC_PRECISION.quantity).notNull().default('0'),
  },
  (table) => ({
    locationItemUnique: uniqueIndex('stock_balances_location_item_unique').on(table.locationId, table.itemId),
  }),
);

// The average cost is DERIVED as totalValue / qtyOnHand rather than stored,
// so it can never drift from its own inputs.
export const itemCosts = m16InventorySchema.table(
  'item_costs',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    itemId: uuid('item_id').notNull(),
    qtyOnHand: numeric('qty_on_hand', NUMERIC_PRECISION.quantity).notNull().default('0'),
    totalValue: numeric('total_value', NUMERIC_PRECISION.money).notNull().default('0'),
  },
  (table) => ({
    entityItemUnique: uniqueIndex('item_costs_entity_item_unique').on(table.legalEntityId, table.itemId),
  }),
);

// Append-only — a StockBalance/ItemCost is never edited directly, only
// through a new movement row (spec M16 invariant #1).
export const stockMovements = m16InventorySchema.table(
  'stock_movements',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    locationId: uuid('location_id').notNull(),
    itemId: uuid('item_id').notNull(),
    type: text('type').notNull(), // 'receive' | 'issue'
    qty: numeric('qty', NUMERIC_PRECISION.quantity).notNull(),
    unitCost: numeric('unit_cost', NUMERIC_PRECISION.quantity).notNull(),
    value: numeric('value', NUMERIC_PRECISION.money).notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    movementDate: date('movement_date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // One movement per (legal entity, source document, source event) — a
    // double-submitted receive/issue produces one movement, not two.
    idempotencyUnique: uniqueIndex('stock_movements_idempotency_unique').on(
      table.legalEntityId,
      table.sourceType,
      table.sourceId,
    ),
    qtyPositive: check('stock_movements_qty_positive', sql`${table.qty} > 0`),
  }),
);

export const costAdjustments = m16InventorySchema.table(
  'cost_adjustments',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    itemId: uuid('item_id').notNull(),
    amount: numeric('amount', NUMERIC_PRECISION.money).notNull(),
    onHandShare: numeric('on_hand_share', NUMERIC_PRECISION.money).notNull(),
    soldShare: numeric('sold_share', NUMERIC_PRECISION.money).notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    idempotencyUnique: uniqueIndex('cost_adjustments_idempotency_unique').on(
      table.legalEntityId,
      table.sourceType,
      table.sourceId,
    ),
  }),
);
