import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Money, type MoneyInput } from '@mizan/shared';
import { and, eq } from 'drizzle-orm';
import { currentDb, runInTransaction } from '../../db/context';
import { accounts, journalEntries, journalLines, periods } from './db/schema';
import { getPostingRule } from './posting-rules';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type PeriodStatus = 'open' | 'closed';
export type JournalLineSide = 'debit' | 'credit';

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
}

export interface JournalLine {
  id: string;
  journalEntryId: string;
  accountId: string;
  side: JournalLineSide;
  amount: string;
  lineNumber: number;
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
}

export interface ManualJournalLineInput {
  accountCode: string;
  side: JournalLineSide;
  amount: MoneyInput;
}

export interface ManualJournalEntryInput {
  tenantId: string;
  legalEntityId: string;
  branchId?: string | null;
  postingDate: string;
  lines: ManualJournalLineInput[];
}

const POSTGRES_UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === POSTGRES_UNIQUE_VIOLATION;
}

/**
 * M18's public service — the only place that writes a journal entry
 * (CLAUDE.md rule #2). Every other module calls `post()` with a posting
 * event; it never constructs journal lines itself.
 */
@Injectable()
export class GlService {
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
    const rows = await currentDb()
      .select()
      .from(periods)
      .where(eq(periods.legalEntityId, legalEntityId));
    const match = (rows as Period[]).find((p) => p.startDate <= date && date <= p.endDate);
    return match ?? null;
  }

  async closePeriod(legalEntityId: string, year: number, periodNumber: number): Promise<Period> {
    const [row] = await currentDb()
      .update(periods)
      .set({ status: 'closed' })
      .where(
        and(
          eq(periods.legalEntityId, legalEntityId),
          eq(periods.year, year),
          eq(periods.periodNumber, periodNumber),
        ),
      )
      .returning();
    if (!row) throw new Error(`No period ${year}-${periodNumber} for this legal entity`);
    return row as Period;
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
   * The central posting engine (M18-FR-002/D-08): converts a module's
   * posting event into a balanced journal entry using seed/posting_rules.yaml
   * — never account logic hard-coded here. Idempotent on
   * (legalEntityId, sourceType, sourceId, event): calling this twice for the
   * same document+event returns the SAME entry rather than creating a
   * second one (M18-FR-003/M18-UAT-003), enforced by a DB unique index, not
   * just the pre-check below (which only protects against the common case
   * of a straightforward retry — the DB constraint is what makes this safe
   * under real concurrency).
   */
  async post(request: PostRequest): Promise<JournalEntry> {
    const existing = await this.getJournalEntryBySource(
      request.legalEntityId,
      request.sourceType,
      request.sourceId,
      request.event,
    );
    if (existing) return existing;

    const period = await this.getPeriodForDate(request.legalEntityId, request.postingDate);
    if (!period) {
      throw new Error(`No fiscal period covers ${request.postingDate} for this legal entity.`);
    }
    if (period.status === 'closed') {
      throw new Error(
        `Period ${period.year}-${String(period.periodNumber).padStart(2, '0')} is closed; cannot post ` +
          `"${request.event}" dated ${request.postingDate}. Change the date or ask for the period to be reopened.`,
      );
    }

    const rule = getPostingRule(request.event);
    if (!rule) {
      throw new Error(`No posting rule for event "${request.event}" in seed/posting_rules.yaml.`);
    }

    const resolvedLines: { accountCode: string; side: JournalLineSide; amount: Money }[] = [];
    for (const lineDef of rule.lines) {
      const accountCode = lineDef.account.startsWith('{')
        ? String(request.payload[lineDef.account.slice(1, -1)])
        : lineDef.account;

      const rawAmount = request.payload[lineDef.amount];
      if (rawAmount === undefined) {
        throw new Error(`Posting event "${request.event}" is missing payload field "${lineDef.amount}".`);
      }

      const signedAmount = Money.of(rawAmount);
      if (lineDef.skip_if_zero && signedAmount.isZero()) continue;

      const side: JournalLineSide = lineDef.side === 'auto' ? (signedAmount.isNegative() ? 'credit' : 'debit') : lineDef.side;
      const amount = signedAmount.isNegative() ? signedAmount.negate() : signedAmount;
      if (amount.isZero()) continue;

      resolvedLines.push({ accountCode, side, amount });
    }

    if (resolvedLines.length === 0) {
      throw new Error(`Posting event "${request.event}" produced no lines to post.`);
    }

    let totalDebit = Money.zero();
    let totalCredit = Money.zero();
    for (const line of resolvedLines) {
      totalDebit = line.side === 'debit' ? totalDebit.add(line.amount) : totalDebit;
      totalCredit = line.side === 'credit' ? totalCredit.add(line.amount) : totalCredit;
    }
    if (!totalDebit.equals(totalCredit)) {
      const difference = totalDebit.subtract(totalCredit);
      throw new Error(
        `Journal entry for "${request.event}" is not balanced: debit ${totalDebit.toFixed(4)} vs ` +
          `credit ${totalCredit.toFixed(4)} (difference ${difference.toFixed(4)}).`,
      );
    }

    // Resolve every account up front — if ANY is missing, the whole posting
    // fails before anything is written (M18-UAT-007: no partial entry).
    const accountIdByCode = new Map<string, string>();
    for (const line of resolvedLines) {
      if (!accountIdByCode.has(line.accountCode)) {
        const account = await this.getAccountByCode(request.legalEntityId, line.accountCode);
        if (!account) {
          throw new Error(
            `No account with code "${line.accountCode}" in this legal entity's chart of accounts ` +
              `(posting event "${request.event}").`,
          );
        }
        accountIdByCode.set(line.accountCode, account.id);
      }
    }

    try {
      return await runInTransaction(async () => {
        const [entry] = await currentDb()
          .insert(journalEntries)
          .values({
            id: randomUUID(),
            tenantId: request.tenantId,
            legalEntityId: request.legalEntityId,
            branchId: request.branchId ?? null,
            sourceType: request.sourceType,
            sourceId: request.sourceId,
            event: request.event,
            postingDate: request.postingDate,
          })
          .returning();

        let lineNumber = 1;
        for (const line of resolvedLines) {
          await currentDb().insert(journalLines).values({
            id: randomUUID(),
            journalEntryId: entry.id,
            accountId: accountIdByCode.get(line.accountCode)!,
            side: line.side,
            amount: line.amount.toFixed(4),
            lineNumber: lineNumber++,
          });
        }
        return entry as JournalEntry;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        const racedEntry = await this.getJournalEntryBySource(
          request.legalEntityId,
          request.sourceType,
          request.sourceId,
          request.event,
        );
        if (racedEntry) return racedEntry;
      }
      throw err;
    }
  }

  /**
   * A human-entered journal entry (M18-FR-004 minimal slice: no
   * draft/submit/approve workflow yet, just the control-account guard and
   * balance/period checks every entry — manual or automatic — must satisfy).
   * sourceType is always 'manual'; a fresh sourceId makes every manual entry
   * its own idempotency key.
   */
  async createManualJournalEntry(input: ManualJournalEntryInput): Promise<JournalEntry> {
    if (input.lines.length === 0) {
      throw new Error('A manual journal entry needs at least one line.');
    }

    const period = await this.getPeriodForDate(input.legalEntityId, input.postingDate);
    if (!period) {
      throw new Error(`No fiscal period covers ${input.postingDate} for this legal entity.`);
    }
    if (period.status === 'closed') {
      throw new Error(
        `Period ${period.year}-${String(period.periodNumber).padStart(2, '0')} is closed; cannot post a ` +
          `manual entry dated ${input.postingDate}.`,
      );
    }

    const resolvedLines: { accountId: string; side: JournalLineSide; amount: Money }[] = [];
    let totalDebit = Money.zero();
    let totalCredit = Money.zero();
    for (const line of input.lines) {
      const account = await this.getAccountByCode(input.legalEntityId, line.accountCode);
      if (!account) {
        throw new Error(`No account with code "${line.accountCode}" in this legal entity's chart of accounts.`);
      }
      if (account.isControl) {
        throw new Error(
          `Account ${line.accountCode} (${account.nameAr}) is a control account — manual journal entries ` +
            'are not allowed on it (M18-FR-008). Post the correction through its subsidiary-ledger document instead.',
        );
      }
      const amount = Money.of(line.amount);
      if (!amount.isPositive()) {
        throw new Error(`Manual journal line amount for account ${line.accountCode} must be positive.`);
      }
      resolvedLines.push({ accountId: account.id, side: line.side, amount });
      totalDebit = line.side === 'debit' ? totalDebit.add(amount) : totalDebit;
      totalCredit = line.side === 'credit' ? totalCredit.add(amount) : totalCredit;
    }

    if (!totalDebit.equals(totalCredit)) {
      const difference = totalDebit.subtract(totalCredit);
      throw new Error(
        `Manual journal entry is not balanced: debit ${totalDebit.toFixed(4)} vs credit ${totalCredit.toFixed(4)} ` +
          `(difference ${difference.toFixed(4)}).`,
      );
    }

    return runInTransaction(async () => {
      const [entry] = await currentDb()
        .insert(journalEntries)
        .values({
          id: randomUUID(),
          tenantId: input.tenantId,
          legalEntityId: input.legalEntityId,
          branchId: input.branchId ?? null,
          sourceType: 'manual',
          sourceId: randomUUID(),
          event: 'manual.journal.posted',
          postingDate: input.postingDate,
        })
        .returning();

      let lineNumber = 1;
      for (const line of resolvedLines) {
        await currentDb().insert(journalLines).values({
          id: randomUUID(),
          journalEntryId: entry.id,
          accountId: line.accountId,
          side: line.side,
          amount: line.amount.toFixed(4),
          lineNumber: lineNumber++,
        });
      }
      return entry as JournalEntry;
    });
  }
}
