import { NUMERIC_PRECISION } from '@mizan/shared';
import { sql } from 'drizzle-orm';
import {
  pgSchema,
  uuid,
  text,
  date,
  timestamp,
  boolean,
  integer,
  numeric,
  uniqueIndex,
  primaryKey,
  check,
} from 'drizzle-orm/pg-core';

// M18 — the only place any journal entry is written (CLAUDE.md rule #2).
// tenantId/legalEntityId-shaped columns here are LOGICAL references to
// m01-org's rows (same reasoning as m02-iam: no cross-schema FK, so each
// module's migrations stay independent).
export const m18GlSchema = pgSchema('m18_gl');

// Chart of accounts, one tree per legal entity, loaded from
// seed/chart_of_accounts.csv (M18-FR-001). isControl=true blocks manual
// journal entries on that account (M18-FR-008) — GlService enforces this,
// not a DB constraint, since "manual" is a property of how the entry was
// created (sourceType), not of the account. isPostable=false for any
// account that is some other account's parent in the CSV tree — only leaf
// accounts can receive a journal line (Session 3 review item #4).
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
    isPostable: boolean('is_postable').notNull().default(true),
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

// Allocates gap-free, sequential entry numbers per (legal entity, fiscal
// year). The counter is incremented inside the SAME transaction that writes
// the entry, so a rolled-back posting never burns a number — but a number
// is allocated only AFTER the idempotency insert below confirms this is
// genuinely a new entry, for the same reason (Session 3 review item #6).
export const entryNumberCounters = m18GlSchema.table(
  'entry_number_counters',
  {
    legalEntityId: uuid('legal_entity_id').notNull(),
    fiscalYear: integer('fiscal_year').notNull(),
    lastNumber: integer('last_number').notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.legalEntityId, table.fiscalYear] }),
  }),
);

// One row per posted entry — automatic (sourceType names the originating
// module/document, e.g. "sales.invoice") or manual (sourceType = 'manual',
// sourceId = the caller's own idempotency key). The unique index on
// (legalEntityId, sourceType, sourceId, event) is the idempotency key
// CMN-07/M18-FR-003 require: posting the same document event twice must
// produce exactly one entry, enforced by the database, not just a check in
// application code. linesHash guards the case the index alone can't: the
// SAME key posted again with DIFFERENT resolved lines must fail loudly
// rather than silently returning the old entry (Session 3 review item #3).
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
    fiscalYear: integer('fiscal_year').notNull(),
    // Allocated after the idempotency insert succeeds — null only for the
    // instant between that insert and the follow-up UPDATE in the same tx.
    entryNumber: integer('entry_number'),
    linesHash: text('lines_hash').notNull(),
    description: text('description'),
    createdBy: text('created_by'),
    reversalOfEntryId: uuid('reversal_of_entry_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    idempotencyUnique: uniqueIndex('journal_entries_idempotency_unique').on(
      table.legalEntityId,
      table.sourceType,
      table.sourceId,
      table.event,
    ),
    entryNumberUnique: uniqueIndex('journal_entries_entry_number_unique').on(
      table.legalEntityId,
      table.fiscalYear,
      table.entryNumber,
    ),
    // At most one reversal per entry — enforced by the database, not just
    // the application's "already reversed" pre-check (Session 3 review
    // follow-up #C), so two concurrent reverse() calls cannot both succeed.
    reversalOfEntryUnique: uniqueIndex('journal_entries_reversal_of_entry_unique')
      .on(table.reversalOfEntryId)
      .where(sql`${table.reversalOfEntryId} is not null`),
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
    // Functional-currency amount — balance is checked on this column only.
    amount: numeric('amount', NUMERIC_PRECISION.money).notNull(),
    currency: text('currency').notNull(),
    amountInCurrency: numeric('amount_in_currency', NUMERIC_PRECISION.money).notNull(),
    fxRate: numeric('fx_rate', NUMERIC_PRECISION.fxRate).notNull(),
    // Dimensions, all optional.
    branchId: uuid('branch_id'),
    costCenterId: uuid('cost_center_id'),
    partyType: text('party_type'), // customer | supplier | employee
    partyId: uuid('party_id'),
    shipmentId: uuid('shipment_id'),
    lineNumber: integer('line_number').notNull(),
  },
  (table) => ({
    entryLineUnique: uniqueIndex('journal_lines_entry_line_unique').on(table.journalEntryId, table.lineNumber),
    sideCheck: check('journal_lines_side_check', sql`${table.side} in ('debit', 'credit')`),
    amountPositive: check('journal_lines_amount_positive', sql`${table.amount} > 0`),
    amountInCurrencyPositive: check(
      'journal_lines_amount_in_currency_positive',
      sql`${table.amountInCurrency} > 0`,
    ),
  }),
);
