import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Money, type MoneyInput } from '@mizan/shared';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { currentDb, runInTransaction } from '../../db/context';
import { OrgService } from '../m01-org';
import { accounts, entryNumberCounters, journalEntries, journalLines, periods } from './db/schema';
import { getPostingRule, type PostingRuleDefinition } from './posting-rules';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type PeriodStatus = 'open' | 'closed';
export type JournalLineSide = 'debit' | 'credit';
export type PartyType = 'customer' | 'supplier' | 'employee';

export interface Account {
  id: string;
  tenantId: string;
  legalEntityId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  type: AccountType;
  parentCode: string | null;
  isControl: boolean;
  isPostable: boolean;
  currencyMode: string;
  status: string;
}

export interface Period {
  id: string;
  tenantId: string;
  legalEntityId: string;
  year: number;
  periodNumber: number;
  startDate: string;
  endDate: string;
  status: PeriodStatus;
}

export interface JournalEntry {
  id: string;
  tenantId: string;
  legalEntityId: string;
  branchId: string | null;
  sourceType: string;
  sourceId: string;
  event: string;
  postingDate: string;
  fiscalYear: number;
  entryNumber: number | null;
  linesHash: string;
  description: string | null;
  createdBy: string | null;
  reversalOfEntryId: string | null;
}

export interface JournalLine {
  id: string;
  journalEntryId: string;
  accountId: string;
  side: JournalLineSide;
  amount: string;
  currency: string;
  amountInCurrency: string;
  fxRate: string;
  branchId: string | null;
  costCenterId: string | null;
  partyType: PartyType | null;
  partyId: string | null;
  shipmentId: string | null;
  lineNumber: number;
}

/**
 * Per-line currency/FX/dimension overrides, keyed by the posting rule
 * line's `amount` payload field name (e.g. "cost", "total"). Additive and
 * optional: seed/posting_rules.yaml itself was not changed, so every
 * existing rule keeps working unchanged — a line with no override defaults
 * to the functional currency, fx_rate 1, amount_in_currency = amount, and
 * no dimensions.
 */
export interface LineDetailOverride {
  currency?: string;
  fxRate?: string;
  amountInCurrency?: MoneyInput;
  branchId?: string;
  costCenterId?: string;
  partyType?: PartyType;
  partyId?: string;
  shipmentId?: string;
}

export interface PostRequest {
  tenantId: string;
  legalEntityId: string;
  branchId?: string | null;
  sourceType: string;
  sourceId: string;
  event: string;
  /** YYYY-MM-DD */
  postingDate: string;
  /** Amount fields (as safe-integer numbers or decimal strings — see Money.of) and account-placeholder fields (as account codes). */
  payload: Record<string, MoneyInput>;
  lineDetails?: Record<string, LineDetailOverride>;
}

export interface ManualJournalLineInput {
  accountCode: string;
  side: JournalLineSide;
  amount: MoneyInput;
  currency?: string;
  fxRate?: string;
  amountInCurrency?: MoneyInput;
  branchId?: string;
  costCenterId?: string;
  partyType?: PartyType;
  partyId?: string;
  shipmentId?: string;
}

export interface ManualJournalEntryInput {
  tenantId: string;
  legalEntityId: string;
  branchId?: string | null;
  postingDate: string;
  /** Caller-supplied idempotency key — a double submit with the same sourceId produces one entry. */
  sourceId: string;
  description?: string;
  createdBy?: string;
  lines: ManualJournalLineInput[];
}

interface ResolvedLine {
  accountCode: string;
  side: JournalLineSide;
  amount: Money;
  currency: string;
  fxRate: string;
  amountInCurrency: Money;
  branchId: string | null;
  costCenterId: string | null;
  partyType: PartyType | null;
  partyId: string | null;
  shipmentId: string | null;
}

interface InsertEntryParams {
  tenantId: string;
  legalEntityId: string;
  branchId?: string | null;
  sourceType: string;
  sourceId: string;
  event: string;
  postingDate: string;
  description?: string | null;
  createdBy?: string | null;
  reversalOfEntryId?: string | null;
  lines: ResolvedLine[];
  enforceControlAccountRestriction: boolean;
  functionalCurrency: string;
}

function checkBalance(lines: ResolvedLine[], label: string): void {
  let totalDebit = Money.zero();
  let totalCredit = Money.zero();
  for (const line of lines) {
    totalDebit = line.side === 'debit' ? totalDebit.add(line.amount) : totalDebit;
    totalCredit = line.side === 'credit' ? totalCredit.add(line.amount) : totalCredit;
  }
  if (!totalDebit.equals(totalCredit)) {
    const difference = totalDebit.subtract(totalCredit);
    throw new Error(
      `${label} is not balanced: debit ${totalDebit.toFixed(4)} vs credit ${totalCredit.toFixed(4)} ` +
        `(difference ${difference.toFixed(4)}).`,
    );
  }
}

// Review item #B: amount (functional) must equal
// round_half_up(amount_in_currency × fx_rate, 4), and a line whose currency
// IS the functional currency must carry fx_rate = 1 — a line can't claim to
// be "in EGP" at a rate other than 1 when EGP is already the functional
// currency.
function validateLineConsistency(line: ResolvedLine, functionalCurrency: string): void {
  const expected = line.amountInCurrency.multiply(line.fxRate).round(4);
  const actual = line.amount.round(4);
  if (!expected.equals(actual)) {
    throw new Error(
      `Line on account ${line.accountCode}: functional amount ${actual.toFixed(4)} does not equal ` +
        `amount_in_currency (${line.amountInCurrency.toFixed(4)}) × fx_rate (${line.fxRate}) = ${expected.toFixed(4)}.`,
    );
  }
  if (line.currency === functionalCurrency && Number(line.fxRate) !== 1) {
    throw new Error(
      `Line on account ${line.accountCode}: a functional-currency (${functionalCurrency}) line must have ` +
        `fx_rate = 1, got ${line.fxRate}.`,
    );
  }
}

// Identifies a posting uniquely by its RESOLVED content, not just its
// source key — the same (sourceType, sourceId, event) posted again with
// different lines must fail loudly rather than silently returning the old
// entry (Session 3 review item #3).
function computeLinesHash(lines: ResolvedLine[]): string {
  const canonical = lines.map((line) => ({
    accountCode: line.accountCode,
    side: line.side,
    amount: line.amount.toFixed(4),
    currency: line.currency,
    amountInCurrency: line.amountInCurrency.toFixed(4),
    fxRate: line.fxRate,
    branchId: line.branchId,
    costCenterId: line.costCenterId,
    partyType: line.partyType,
    partyId: line.partyId,
    shipmentId: line.shipmentId,
  }));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * M18's public service — the only place that writes a journal entry
 * (CLAUDE.md rule #2). Every other module calls `post()` with a posting
 * event; it never constructs journal lines itself.
 */
@Injectable()
export class GlService {
  constructor(private readonly org: OrgService) {}

  /** The functional currency is the legal entity's own (m01-org), never posting_rules.yaml (review item #A). */
  private async getFunctionalCurrency(legalEntityId: string): Promise<string> {
    const entity = await this.org.getLegalEntityById(legalEntityId);
    if (!entity) {
      throw new Error(`No legal entity with id "${legalEntityId}".`);
    }
    return entity.functionalCurrency;
  }

  // ---------------------------------------------------------------- accounts

  async upsertAccount(input: {
    tenantId: string;
    legalEntityId: string;
    code: string;
    nameAr: string;
    nameEn?: string | null;
    type: AccountType;
    parentCode?: string | null;
    isControl?: boolean;
    isPostable?: boolean;
    currencyMode?: string;
  }): Promise<Account> {
    const [row] = await currentDb()
      .insert(accounts)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        code: input.code,
        nameAr: input.nameAr,
        nameEn: input.nameEn ?? null,
        type: input.type,
        parentCode: input.parentCode ?? null,
        isControl: input.isControl ?? false,
        isPostable: input.isPostable ?? true,
        currencyMode: input.currencyMode ?? 'any',
      })
      .onConflictDoUpdate({
        target: [accounts.legalEntityId, accounts.code],
        set: {
          nameAr: input.nameAr,
          nameEn: input.nameEn ?? null,
          type: input.type,
          parentCode: input.parentCode ?? null,
          isControl: input.isControl ?? false,
          isPostable: input.isPostable ?? true,
          currencyMode: input.currencyMode ?? 'any',
        },
      })
      .returning();
    return row as Account;
  }

  async getAccountByCode(legalEntityId: string, code: string): Promise<Account | null> {
    const [row] = await currentDb()
      .select()
      .from(accounts)
      .where(and(eq(accounts.legalEntityId, legalEntityId), eq(accounts.code, code)));
    return (row as Account) ?? null;
  }

  async getAccountById(id: string): Promise<Account | null> {
    const [row] = await currentDb().select().from(accounts).where(eq(accounts.id, id));
    return (row as Account) ?? null;
  }

  // ----------------------------------------------------------------- periods

  async upsertPeriod(input: {
    tenantId: string;
    legalEntityId: string;
    year: number;
    periodNumber: number;
    startDate: string;
    endDate: string;
  }): Promise<Period> {
    const [row] = await currentDb()
      .insert(periods)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        year: input.year,
        periodNumber: input.periodNumber,
        startDate: input.startDate,
        endDate: input.endDate,
      })
      // Deliberately never touches `status` on conflict: re-seeding must
      // never silently reopen a period someone closed.
      .onConflictDoUpdate({
        target: [periods.legalEntityId, periods.year, periods.periodNumber],
        set: { startDate: input.startDate, endDate: input.endDate },
      })
      .returning();
    return row as Period;
  }

  async getPeriodForDate(legalEntityId: string, date: string): Promise<Period | null> {
    const [row] = await currentDb()
      .select()
      .from(periods)
      .where(and(eq(periods.legalEntityId, legalEntityId), lte(periods.startDate, date), gte(periods.endDate, date)));
    return (row as Period) ?? null;
  }

  /**
   * Locks the period row covering `date` for the duration of the caller's
   * transaction — 'share' for a posting (many postings may share a read of
   * "is this period open", but none may proceed past a concurrent close),
   * 'update' for closePeriod itself. Must be called from inside
   * runInTransaction; Postgres only honors FOR SHARE/UPDATE within one.
   */
  private async lockPeriodForDate(legalEntityId: string, date: string, mode: 'share' | 'update'): Promise<Period | null> {
    const [row] = await currentDb()
      .select()
      .from(periods)
      .where(and(eq(periods.legalEntityId, legalEntityId), lte(periods.startDate, date), gte(periods.endDate, date)))
      .for(mode);
    return (row as Period) ?? null;
  }

  async closePeriod(legalEntityId: string, year: number, periodNumber: number): Promise<Period> {
    return runInTransaction(async () => {
      const [locked] = await currentDb()
        .select()
        .from(periods)
        .where(
          and(eq(periods.legalEntityId, legalEntityId), eq(periods.year, year), eq(periods.periodNumber, periodNumber)),
        )
        .for('update');
      if (!locked) throw new Error(`No period ${year}-${periodNumber} for this legal entity`);

      const [row] = await currentDb()
        .update(periods)
        .set({ status: 'closed' })
        .where(eq(periods.id, (locked as Period).id))
        .returning();
      return row as Period;
    });
  }

  // ---------------------------------------------------------------- posting

  async getJournalEntryBySource(
    legalEntityId: string,
    sourceType: string,
    sourceId: string,
    event: string,
  ): Promise<JournalEntry | null> {
    const [row] = await currentDb()
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.legalEntityId, legalEntityId),
          eq(journalEntries.sourceType, sourceType),
          eq(journalEntries.sourceId, sourceId),
          eq(journalEntries.event, event),
        ),
      );
    return (row as JournalEntry) ?? null;
  }

  async getLinesForEntry(journalEntryId: string): Promise<JournalLine[]> {
    return (await currentDb()
      .select()
      .from(journalLines)
      .where(eq(journalLines.journalEntryId, journalEntryId))) as JournalLine[];
  }

  /**
   * The functional-currency balance of one account (debit − credit),
   * optionally as of a date and/or filtered to matching dimensions. M16
   * needs this to reconcile stock valuation against account 1301.
   */
  async getAccountBalance(
    legalEntityId: string,
    accountCode: string,
    asOfDate?: string,
    dimensions?: {
      branchId?: string;
      costCenterId?: string;
      partyType?: PartyType;
      partyId?: string;
      shipmentId?: string;
    },
  ): Promise<Money> {
    const account = await this.getAccountByCode(legalEntityId, accountCode);
    if (!account) {
      throw new Error(`No account with code "${accountCode}" in this legal entity's chart of accounts.`);
    }

    const conditions = [eq(journalEntries.legalEntityId, legalEntityId), eq(journalLines.accountId, account.id)];
    if (asOfDate) conditions.push(lte(journalEntries.postingDate, asOfDate));
    if (dimensions?.branchId) conditions.push(eq(journalLines.branchId, dimensions.branchId));
    if (dimensions?.costCenterId) conditions.push(eq(journalLines.costCenterId, dimensions.costCenterId));
    if (dimensions?.partyType) conditions.push(eq(journalLines.partyType, dimensions.partyType));
    if (dimensions?.partyId) conditions.push(eq(journalLines.partyId, dimensions.partyId));
    if (dimensions?.shipmentId) conditions.push(eq(journalLines.shipmentId, dimensions.shipmentId));

    const [result] = await currentDb()
      .select({
        balance: sql<string>`coalesce(sum(case when ${journalLines.side} = 'debit' then ${journalLines.amount} else -${journalLines.amount} end), 0)`,
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
      .where(and(...conditions));

    return Money.of(result.balance);
  }

  private resolveRuleLines(
    rule: PostingRuleDefinition,
    payload: Record<string, MoneyInput>,
    lineDetails: Record<string, LineDetailOverride> | undefined,
    functionalCurrency: string,
  ): ResolvedLine[] {
    const resolved: ResolvedLine[] = [];

    for (const lineDef of rule.lines) {
      const accountCode = lineDef.account.startsWith('{')
        ? String(payload[lineDef.account.slice(1, -1)])
        : lineDef.account;

      const rawAmount = payload[lineDef.amount];
      if (rawAmount === undefined) {
        throw new Error(`Posting event is missing payload field "${lineDef.amount}".`);
      }

      const signedAmount = Money.of(rawAmount);
      if (lineDef.skip_if_zero && signedAmount.isZero()) continue;

      const side: JournalLineSide = lineDef.side === 'auto' ? (signedAmount.isNegative() ? 'credit' : 'debit') : lineDef.side;
      const amount = signedAmount.isNegative() ? signedAmount.negate() : signedAmount;
      if (amount.isZero()) continue;

      const detail = lineDetails?.[lineDef.amount];
      resolved.push({
        accountCode,
        side,
        amount,
        currency: detail?.currency ?? functionalCurrency,
        fxRate: detail?.fxRate ?? '1',
        amountInCurrency: detail?.amountInCurrency !== undefined ? Money.of(detail.amountInCurrency) : amount,
        branchId: detail?.branchId ?? null,
        costCenterId: detail?.costCenterId ?? null,
        partyType: detail?.partyType ?? null,
        partyId: detail?.partyId ?? null,
        shipmentId: detail?.shipmentId ?? null,
      });
    }

    if (resolved.length === 0) {
      throw new Error('Posting event produced no lines to post.');
    }
    return resolved;
  }

  /**
   * Writes one journal entry + its lines, inside the CALLER's transaction
   * (post/createManualJournalEntry/reverse each open it via
   * runInTransaction). Idempotent on (legalEntityId, sourceType, sourceId,
   * event) via `INSERT ... ON CONFLICT DO NOTHING RETURNING` — if nothing
   * is returned, the existing entry is fetched and compared by content
   * hash (Session 3 review items #2/#3): same key + same lines returns the
   * existing entry (and the transaction still commits with nothing new to
   * write); same key + different lines throws.
   */
  private async insertEntryWithLines(params: InsertEntryParams): Promise<JournalEntry> {
    checkBalance(params.lines, `Journal entry "${params.event}"`);

    const period = await this.lockPeriodForDate(params.legalEntityId, params.postingDate, 'share');
    if (!period) {
      throw new Error(`No fiscal period covers ${params.postingDate} for this legal entity.`);
    }
    if (period.status === 'closed') {
      throw new Error(
        `Period ${period.year}-${String(period.periodNumber).padStart(2, '0')} is closed; cannot post ` +
          `"${params.event}" dated ${params.postingDate}. Change the date or ask for the period to be reopened.`,
      );
    }

    const linesHash = computeLinesHash(params.lines);

    const [inserted] = await currentDb()
      .insert(journalEntries)
      .values({
        id: randomUUID(),
        tenantId: params.tenantId,
        legalEntityId: params.legalEntityId,
        branchId: params.branchId ?? null,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        event: params.event,
        postingDate: params.postingDate,
        fiscalYear: period.year,
        entryNumber: null,
        linesHash,
        description: params.description ?? null,
        createdBy: params.createdBy ?? null,
        reversalOfEntryId: params.reversalOfEntryId ?? null,
      })
      .onConflictDoNothing({
        target: [journalEntries.legalEntityId, journalEntries.sourceType, journalEntries.sourceId, journalEntries.event],
      })
      .returning();

    if (!inserted) {
      const existing = await this.getJournalEntryBySource(
        params.legalEntityId,
        params.sourceType,
        params.sourceId,
        params.event,
      );
      if (!existing) {
        throw new Error(`Posting "${params.event}" conflicted but no existing entry was found.`);
      }
      if (existing.linesHash !== linesHash) {
        throw new Error(
          `"${params.sourceType}/${params.sourceId}/${params.event}" was already posted with different lines — ` +
            'refusing to silently return a different result.',
        );
      }
      return existing;
    }

    // Resolve + validate every account up front — if ANY line fails, the
    // whole posting fails (including the tentative insert above, rolled
    // back with the rest of this transaction) before any line is written
    // (M18-UAT-007: no partial entry).
    const accountIdByCode = new Map<string, string>();
    for (const line of params.lines) {
      validateLineConsistency(line, params.functionalCurrency);
      if (accountIdByCode.has(line.accountCode)) continue;
      const account = await this.getAccountByCode(params.legalEntityId, line.accountCode);
      if (!account) {
        throw new Error(
          `No account with code "${line.accountCode}" in this legal entity's chart of accounts ` +
            `(posting event "${params.event}").`,
        );
      }
      if (!account.isPostable) {
        throw new Error(
          `Account ${line.accountCode} (${account.nameAr}) is not postable — it has sub-accounts in the chart ` +
            'of accounts; post to one of its leaf accounts instead.',
        );
      }
      if (params.enforceControlAccountRestriction && account.isControl) {
        throw new Error(
          `Account ${line.accountCode} (${account.nameAr}) is a control account — manual journal entries ` +
            'are not allowed on it (M18-FR-008). Post the correction through its subsidiary-ledger document instead.',
        );
      }
      if (account.currencyMode !== 'any' && account.currencyMode !== line.currency) {
        throw new Error(
          `Account ${line.accountCode} (${account.nameAr}) only accepts currency ${account.currencyMode}, ` +
            `but this line is in ${line.currency}.`,
        );
      }
      accountIdByCode.set(line.accountCode, account.id);
    }

    // Entry number is allocated only now — AFTER we know this is genuinely
    // a new entry — so a resubmitted/idempotent call never burns a number
    // and the per-entity, per-fiscal-year sequence stays gap-free.
    const [counter] = await currentDb()
      .insert(entryNumberCounters)
      .values({ legalEntityId: params.legalEntityId, fiscalYear: period.year, lastNumber: 1 })
      .onConflictDoUpdate({
        target: [entryNumberCounters.legalEntityId, entryNumberCounters.fiscalYear],
        set: { lastNumber: sql`${entryNumberCounters.lastNumber} + 1` },
      })
      .returning();

    const [entry] = await currentDb()
      .update(journalEntries)
      .set({ entryNumber: counter.lastNumber })
      .where(eq(journalEntries.id, inserted.id))
      .returning();

    let lineNumber = 1;
    for (const line of params.lines) {
      await currentDb().insert(journalLines).values({
        id: randomUUID(),
        journalEntryId: entry.id,
        accountId: accountIdByCode.get(line.accountCode)!,
        side: line.side,
        amount: line.amount.toFixed(4),
        currency: line.currency,
        amountInCurrency: line.amountInCurrency.toFixed(4),
        fxRate: line.fxRate,
        branchId: line.branchId,
        costCenterId: line.costCenterId,
        partyType: line.partyType,
        partyId: line.partyId,
        shipmentId: line.shipmentId,
        lineNumber: lineNumber++,
      });
    }
    return entry as JournalEntry;
  }

  /**
   * The central posting engine (M18-FR-002/D-08): converts a module's
   * posting event into a balanced journal entry using seed/posting_rules.yaml
   * — never account logic hard-coded here.
   */
  async post(request: PostRequest): Promise<JournalEntry> {
    const rule = getPostingRule(request.event);
    if (!rule) {
      throw new Error(`No posting rule for event "${request.event}" in seed/posting_rules.yaml.`);
    }
    const functionalCurrency = await this.getFunctionalCurrency(request.legalEntityId);
    const resolvedLines = this.resolveRuleLines(rule, request.payload, request.lineDetails, functionalCurrency);

    return runInTransaction(() =>
      this.insertEntryWithLines({
        tenantId: request.tenantId,
        legalEntityId: request.legalEntityId,
        branchId: request.branchId,
        sourceType: request.sourceType,
        sourceId: request.sourceId,
        event: request.event,
        postingDate: request.postingDate,
        lines: resolvedLines,
        enforceControlAccountRestriction: false,
        functionalCurrency,
      }),
    );
  }

  /**
   * A human-entered journal entry (M18-FR-004 minimal slice: no
   * draft/submit/approve workflow yet, just the control-account guard and
   * balance/period checks every entry — manual or automatic — must satisfy).
   * sourceType is always 'manual'; `input.sourceId` is the caller's own
   * idempotency key, so a double submit (same sourceId) produces one entry
   * rather than two.
   */
  async createManualJournalEntry(input: ManualJournalEntryInput): Promise<JournalEntry> {
    if (input.lines.length === 0) {
      throw new Error('A manual journal entry needs at least one line.');
    }

    const functionalCurrency = await this.getFunctionalCurrency(input.legalEntityId);
    const resolvedLines: ResolvedLine[] = input.lines.map((line) => {
      const amount = Money.of(line.amount);
      if (!amount.isPositive()) {
        throw new Error(`Manual journal line amount for account ${line.accountCode} must be positive.`);
      }
      return {
        accountCode: line.accountCode,
        side: line.side,
        amount,
        currency: line.currency ?? functionalCurrency,
        fxRate: line.fxRate ?? '1',
        amountInCurrency: line.amountInCurrency !== undefined ? Money.of(line.amountInCurrency) : amount,
        branchId: line.branchId ?? null,
        costCenterId: line.costCenterId ?? null,
        partyType: line.partyType ?? null,
        partyId: line.partyId ?? null,
        shipmentId: line.shipmentId ?? null,
      };
    });

    return runInTransaction(() =>
      this.insertEntryWithLines({
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        branchId: input.branchId ?? null,
        sourceType: 'manual',
        sourceId: input.sourceId,
        event: 'manual.journal.posted',
        postingDate: input.postingDate,
        description: input.description ?? null,
        createdBy: input.createdBy ?? null,
        lines: resolvedLines,
        enforceControlAccountRestriction: true,
        functionalCurrency,
      }),
    );
  }

  /**
   * Posts the exact mirror of `entryId` (every line's side swapped, same
   * accounts/amounts/currency/dimensions), linked via reversalOfEntryId.
   * Refuses to reverse an entry that was already reversed — the original
   * stays visible either way (M18-FR-005/UAT-004).
   */
  async reverse(entryId: string, date: string, reason: string): Promise<JournalEntry> {
    const [original] = await currentDb().select().from(journalEntries).where(eq(journalEntries.id, entryId));
    if (!original) {
      throw new Error(`No journal entry with id "${entryId}".`);
    }

    const [alreadyReversed] = await currentDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.reversalOfEntryId, entryId));
    if (alreadyReversed) {
      throw new Error(`Journal entry ${entryId} was already reversed by entry ${(alreadyReversed as JournalEntry).id}.`);
    }

    const originalEntry = original as JournalEntry;
    const originalLines = await this.getLinesForEntry(entryId);
    const mirroredLines: ResolvedLine[] = [];
    for (const line of originalLines) {
      const account = await this.getAccountById(line.accountId);
      if (!account) {
        throw new Error(`Original entry references an unknown account (id "${line.accountId}").`);
      }
      mirroredLines.push({
        accountCode: account.code,
        side: line.side === 'debit' ? 'credit' : 'debit',
        amount: Money.of(line.amount),
        currency: line.currency,
        fxRate: line.fxRate,
        amountInCurrency: Money.of(line.amountInCurrency),
        branchId: line.branchId,
        costCenterId: line.costCenterId,
        partyType: line.partyType,
        partyId: line.partyId,
        shipmentId: line.shipmentId,
      });
    }

    const functionalCurrency = await this.getFunctionalCurrency(originalEntry.legalEntityId);

    return runInTransaction(() =>
      this.insertEntryWithLines({
        tenantId: originalEntry.tenantId,
        legalEntityId: originalEntry.legalEntityId,
        branchId: originalEntry.branchId,
        sourceType: 'reversal',
        sourceId: entryId,
        event: 'journal.entry.reversed',
        postingDate: date,
        description: reason,
        reversalOfEntryId: entryId,
        lines: mirroredLines,
        enforceControlAccountRestriction: false,
        functionalCurrency,
      }),
    );
  }
}
