import { NUMERIC_PRECISION } from '@mizan/shared';
import { pgSchema, uuid, text, date, timestamp, boolean, integer, numeric, uniqueIndex } from 'drizzle-orm/pg-core';

// M18 — the only place any journal entry is written (CLAUDE.md rule #2).
// tenantId/legalEntityId-shaped columns here are LOGICAL references to
// m01-org's rows (same reasoning as m02-iam: no cross-schema FK, so each
// module's migrations stay independent).
export const m18GlSchema = pgSchema('m18_gl');

// Chart of accounts, one tree per legal entity, loaded from
// seed/chart_of_accounts.csv (M18-FR-001). isControl=true blocks manual
// journal entries on that account (M18-FR-008) — GlService enforces this,
// not a DB constraint, since "manual" is a property of how the entry was
// created (sourceType), not of the account.
export const accounts = m18GlSchema.table(
  'accounts',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en'),
    type: text('type').notNull(), // asset | liability | equity | revenue | expense
    parentCode: text('parent_code'),
    isControl: boolean('is_control').notNull().default(false),
    currencyMode: text('currency_mode').notNull().default('any'), // 'any' or an ISO-4217 code
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    entityCodeUnique: uniqueIndex('accounts_entity_code_unique').on(table.legalEntityId, table.code),
  }),
);

// Fiscal periods, per legal entity. M18 spec section 5 assigns period
// STATUS to M25 ("حالة الفترة لـ M25"), which doesn't exist yet — this table
// is a deliberate placeholder M25 will take ownership of once it's built;
// it exists now only because the posting engine needs *some* answer to
// "is this date's period open?" (M18-UAT-002).
export const periods = m18GlSchema.table(
  'periods',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    year: integer('year').notNull(),
    periodNumber: integer('period_number').notNull(), // 1-12
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    status: text('status').notNull().default('open'), // open | closed
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    entityYearPeriodUnique: uniqueIndex('periods_entity_year_period_unique').on(
      table.legalEntityId,
      table.year,
      table.periodNumber,
    ),
  }),
);

// One row per posted entry — automatic (sourceType names the originating
// module/document, e.g. "sales.invoice") or manual (sourceType = 'manual').
// The unique index on (legalEntityId, sourceType, sourceId, event) is the
// idempotency key CMN-07/M18-FR-003 require: posting the same document
// event twice must produce exactly one entry, enforced by the database, not
// just a check in application code.
export const journalEntries = m18GlSchema.table(
  'journal_entries',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    legalEntityId: uuid('legal_entity_id').notNull(),
    branchId: uuid('branch_id'),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    event: text('event').notNull(),
    postingDate: date('posting_date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    idempotencyUnique: uniqueIndex('journal_entries_idempotency_unique').on(
      table.legalEntityId,
      table.sourceType,
      table.sourceId,
      table.event,
    ),
  }),
);

export const journalLines = m18GlSchema.table(
  'journal_lines',
  {
    id: uuid('id').primaryKey(),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    side: text('side').notNull(), // debit | credit
    amount: numeric('amount', NUMERIC_PRECISION.money).notNull(),
    lineNumber: integer('line_number').notNull(),
  },
  (table) => ({
    entryLineUnique: uniqueIndex('journal_lines_entry_line_unique').on(table.journalEntryId, table.lineNumber),
  }),
);
