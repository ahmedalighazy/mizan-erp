import { pgSchema, uuid, text, timestamp, boolean, uniqueIndex } from 'drizzle-orm/pg-core';

// M01 — Tenant -> LegalEntity -> Branch -> Location. Owns every table a
// document's scope keys reference (CLAUDE.md rule #8: every record carries
// tenant_id, legal_entity_id, branch_id where relevant).
export const m01OrgSchema = pgSchema('m01_org');

export const tenants = m01OrgSchema.table(
  'tenants',
  {
    id: uuid('id').primaryKey(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    codeUnique: uniqueIndex('tenants_code_unique').on(table.code),
  }),
);

export const legalEntities = m01OrgSchema.table(
  'legal_entities',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en'),
    // M01 rule: the functional currency never changes after the first posted
    // entry (no column for that yet — there is nothing to post in Session 2).
    functionalCurrency: text('functional_currency').notNull(),
    taxId: text('tax_id'),
    fiscalYearStart: text('fiscal_year_start').notNull(),
    costingMethod: text('costing_method').notNull().default('moving_average'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantCodeUnique: uniqueIndex('legal_entities_tenant_code_unique').on(table.tenantId, table.code),
  }),
);

export const branches = m01OrgSchema.table(
  'branches',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    legalEntityId: uuid('legal_entity_id')
      .notNull()
      .references(() => legalEntities.id),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    entityCodeUnique: uniqueIndex('branches_entity_code_unique').on(table.legalEntityId, table.code),
  }),
);

// Location types per M01 section 3 ("المخازن والمواقع"): warehouse (قابل
// للبيع), damaged (تالف), returns_hold (مرتجعات/حجر), in_transit (قيد
// النقل), plus pos (POS register location) used by the fake test company's
// seed data.
export const locations = m01OrgSchema.table(
  'locations',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    legalEntityId: uuid('legal_entity_id')
      .notNull()
      .references(() => legalEntities.id),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    type: text('type').notNull(),
    allowNegative: boolean('allow_negative').notNull().default(false),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    branchCodeUnique: uniqueIndex('locations_branch_code_unique').on(table.branchId, table.code),
  }),
);
