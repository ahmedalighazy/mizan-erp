import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { runInTransaction } from '../../src/db/context';
import { loadSeed } from '../../src/db/seed';
import { GlService } from '../../src/modules/m18-gl';
import { OrgService } from '../../src/modules/m01-org';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

describe('M18 GL: chart of accounts, periods, posting engine', () => {
  const db = getDb();
  const org = new OrgService();
  const gl = new GlService(org);
  let tenantId: string;
  let legalEntityId: string;

  async function truncateAll(): Promise<void> {
    await db.execute(sql`truncate table
      m18_gl.journal_lines, m18_gl.journal_entries, m18_gl.entry_number_counters, m18_gl.periods, m18_gl.accounts,
      m02_iam.role_permissions, m02_iam.permissions, m02_iam.role_assignments, m02_iam.roles,
      m02_iam.memberships, m02_iam.identities,
      m01_org.locations, m01_org.branches, m01_org.legal_entities, m01_org.tenants
      restart identity cascade`);
  }

  beforeAll(async () => {
    await truncateAll();
    await loadSeed(SEED_FILE);
    const tenant = await org.getTenantByCode('NILE');
    const entity = await org.getLegalEntityByCode(tenant!.id, 'NILE-01');
    tenantId = tenant!.id;
    legalEntityId = entity!.id;
  });

  afterAll(async () => {
    await truncateAll();
    await closeDb();
  });

  it('the chart of accounts is seeded with control and non-control accounts (M18-FR-001)', async () => {
    const inventory = await gl.getAccountByCode(legalEntityId, '1301');
    const branchSafe = await gl.getAccountByCode(legalEntityId, '1104');
    expect(inventory?.isControl).toBe(true);
    expect(branchSafe?.isControl).toBe(false);
  });

  it('fiscal periods cover the seeded years as open calendar months (filtered in SQL — review item #9)', async () => {
    const period = await gl.getPeriodForDate(legalEntityId, '2026-12-11');
    expect(period?.status).toBe('open');
    expect(period?.year).toBe(2026);
    expect(period?.periodNumber).toBe(12);

    const outOfRange = await gl.getPeriodForDate(legalEntityId, '2030-01-01');
    expect(outOfRange).toBeNull();
  });

  it('posts sales.delivery.posted as a balanced entry from seed/posting_rules.yaml (M18-FR-002)', async () => {
    const sourceId = randomUUID();
    const entry = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId,
      event: 'sales.delivery.posted',
      postingDate: '2026-06-15',
      payload: { cost: '1000.00' },
    });

    const lines = await gl.getLinesForEntry(entry.id);
    expect(lines).toHaveLength(2);
    const totalDebit = lines.filter((l) => l.side === 'debit').reduce((sum, l) => sum + Number(l.amount), 0);
    const totalCredit = lines.filter((l) => l.side === 'credit').reduce((sum, l) => sum + Number(l.amount), 0);
    expect(totalDebit).toBeCloseTo(1000, 4);
    expect(totalCredit).toBeCloseTo(1000, 4);
    // Every line defaults to the functional currency with fx_rate 1 when no
    // override is given, so existing rules keep working unchanged.
    expect(lines.every((l) => l.currency === 'EGP' && Number(l.fxRate) === 1)).toBe(true);
  });

  it('posting the same document+event twice (sequential calls) yields one entry, not two (M18-FR-003/UAT-003)', async () => {
    const sourceId = randomUUID();
    const request = {
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId,
      event: 'sales.delivery.posted',
      postingDate: '2026-06-16',
      payload: { cost: '500.00' },
    };

    const first = await gl.post(request);
    const second = await gl.post(request);
    expect(second.id).toBe(first.id);

    const lines = await gl.getLinesForEntry(first.id);
    expect(lines).toHaveLength(2);
  });

  it('post() is idempotent even inside ONE outer transaction, and that transaction still commits (review item #2)', async () => {
    const sourceId = randomUUID();
    const request = {
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId,
      event: 'sales.delivery.posted',
      postingDate: '2026-06-16',
      payload: { cost: '700.00' },
    };

    let firstId = '';
    let secondId = '';
    await runInTransaction(async () => {
      const first = await gl.post(request);
      const second = await gl.post(request);
      firstId = first.id;
      secondId = second.id;
    });
    expect(secondId).toBe(firstId);

    // Visible from a fresh, unrelated call — proves the transaction committed.
    const stored = await gl.getJournalEntryBySource(legalEntityId, 'm16.delivery', sourceId, 'sales.delivery.posted');
    expect(stored?.id).toBe(firstId);
    const lines = await gl.getLinesForEntry(firstId);
    expect(lines).toHaveLength(2);
  });

  it('refuses to silently return a different result when the same key is posted again with different lines (review item #3)', async () => {
    const sourceId = randomUUID();
    await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId,
      event: 'sales.delivery.posted',
      postingDate: '2026-06-16',
      payload: { cost: '100.00' },
    });

    await expect(
      gl.post({
        tenantId,
        legalEntityId,
        sourceType: 'm16.delivery',
        sourceId,
        event: 'sales.delivery.posted',
        postingDate: '2026-06-16',
        payload: { cost: '200.00' },
      }),
    ).rejects.toThrow(/already posted with different lines/);
  });

  it('rejects an unbalanced entry with the difference amount (M18-UAT-001)', async () => {
    await expect(
      gl.post({
        tenantId,
        legalEntityId,
        sourceType: 'm19.invoice',
        sourceId: randomUUID(),
        event: 'sales.invoice.posted',
        postingDate: '2026-06-15',
        payload: { total: '1000.00', net: '800.00', vat: '100.00', revenue_account: '4101' },
      }),
    ).rejects.toThrow(/not balanced/);
  });

  it('rejects posting into a closed period (M18-UAT-002)', async () => {
    await gl.closePeriod(legalEntityId, 2026, 7);

    await expect(
      gl.post({
        tenantId,
        legalEntityId,
        sourceType: 'm16.delivery',
        sourceId: randomUUID(),
        event: 'sales.delivery.posted',
        postingDate: '2026-07-10',
        payload: { cost: '200.00' },
      }),
    ).rejects.toThrow(/closed/);
  });

  it('fails the whole posting, with no partial entry, when a resolved account is missing (M18-UAT-007)', async () => {
    const sourceId = randomUUID();
    await expect(
      gl.post({
        tenantId,
        legalEntityId,
        sourceType: 'm19.invoice',
        sourceId,
        event: 'sales.invoice.posted',
        postingDate: '2026-06-15',
        payload: { total: '900.00', net: '800.00', vat: '100.00', revenue_account: 'BOGUS123' },
      }),
    ).rejects.toThrow(/No account with code "BOGUS123"/);

    const entry = await gl.getJournalEntryBySource(legalEntityId, 'm19.invoice', sourceId, 'sales.invoice.posted');
    expect(entry).toBeNull();
  });

  it('rejects posting to a non-leaf (parent) account (review item #4)', async () => {
    // "11" (Cash and equivalents) is the parent of 1101-1105 in the CSV — not postable.
    await expect(
      gl.createManualJournalEntry({
        tenantId,
        legalEntityId,
        postingDate: '2026-06-15',
        sourceId: randomUUID(),
        lines: [
          { accountCode: '11', side: 'debit', amount: '50.00' },
          { accountCode: '5302', side: 'credit', amount: '50.00' },
        ],
      }),
    ).rejects.toThrow(/not postable/);
  });

  it('rejects a manual journal entry on a control account (M18-FR-008/UAT-005)', async () => {
    await expect(
      gl.createManualJournalEntry({
        tenantId,
        legalEntityId,
        postingDate: '2026-06-15',
        sourceId: randomUUID(),
        lines: [
          { accountCode: '1201', side: 'debit', amount: '100.00' },
          { accountCode: '1104', side: 'credit', amount: '100.00' },
        ],
      }),
    ).rejects.toThrow(/control account/);
  });

  it('accepts a balanced manual journal entry on non-control accounts', async () => {
    const entry = await gl.createManualJournalEntry({
      tenantId,
      legalEntityId,
      postingDate: '2026-06-15',
      sourceId: randomUUID(),
      lines: [
        { accountCode: '5302', side: 'debit', amount: '100.00' },
        { accountCode: '1104', side: 'credit', amount: '100.00' },
      ],
    });
    const lines = await gl.getLinesForEntry(entry.id);
    expect(lines).toHaveLength(2);
  });

  it('a manual entry double-submit with the same client sourceId produces one entry, not two (review item #7)', async () => {
    const sourceId = randomUUID();
    const input = {
      tenantId,
      legalEntityId,
      postingDate: '2026-06-15',
      sourceId,
      lines: [
        { accountCode: '5302', side: 'debit' as const, amount: '75.00' },
        { accountCode: '1104', side: 'credit' as const, amount: '75.00' },
      ],
    };
    const first = await gl.createManualJournalEntry(input);
    const second = await gl.createManualJournalEntry(input);
    expect(second.id).toBe(first.id);
  });

  it('enforces accounts.currency_mode: a fixed-currency account only accepts lines in that currency (review item #1)', async () => {
    // 1102 (Bank USD) has currency_mode = 'USD'; a line defaulting to the
    // functional currency (EGP) must be rejected.
    await expect(
      gl.post({
        tenantId,
        legalEntityId,
        sourceType: 'm21.payment',
        sourceId: randomUUID(),
        event: 'ap.payment.posted',
        postingDate: '2026-06-15',
        payload: { carrying: '1000.00', fx_diff: '0', paid: '1000.00', bank_account: '1102' },
      }),
    ).rejects.toThrow(/only accepts currency USD/);

    // Overriding that line's currency via lineDetails (keyed by its amount
    // payload field, "paid") satisfies the check and is stored on the line.
    const entry = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm21.payment',
      sourceId: randomUUID(),
      event: 'ap.payment.posted',
      postingDate: '2026-06-15',
      payload: { carrying: '1000.00', fx_diff: '0', paid: '1000.00', bank_account: '1102' },
      // fx_rate x amount_in_currency must equal the functional amount exactly
      // (follow-up #B) — 50 x 20.00 = 1000.00.
      lineDetails: { paid: { currency: 'USD', fxRate: '50', amountInCurrency: '20.00' } },
    });
    const lines = await gl.getLinesForEntry(entry.id);
    const bankLine = lines.find((l) => l.currency === 'USD');
    expect(bankLine).toBeDefined();
    expect(Number(bankLine!.fxRate)).toBeCloseTo(50, 8);
    expect(Number(bankLine!.amountInCurrency)).toBeCloseTo(20.0, 4);
    // Balance is still checked on the functional amount only.
    expect(Number(bankLine!.amount)).toBeCloseTo(1000, 4);
  });

  it('carries per-line dimensions (branch, cost center, party, shipment) through to the stored line (review item #1)', async () => {
    const branchId = randomUUID();
    const costCenterId = randomUUID();
    const partyId = randomUUID();
    const shipmentId = randomUUID();

    const entry = await gl.createManualJournalEntry({
      tenantId,
      legalEntityId,
      postingDate: '2026-06-15',
      sourceId: randomUUID(),
      lines: [
        {
          accountCode: '5302',
          side: 'debit',
          amount: '40.00',
          branchId,
          costCenterId,
          partyType: 'supplier',
          partyId,
          shipmentId,
        },
        { accountCode: '1104', side: 'credit', amount: '40.00' },
      ],
    });

    const lines = await gl.getLinesForEntry(entry.id);
    const debitLine = lines.find((l) => l.side === 'debit');
    expect(debitLine?.branchId).toBe(branchId);
    expect(debitLine?.costCenterId).toBe(costCenterId);
    expect(debitLine?.partyType).toBe('supplier');
    expect(debitLine?.partyId).toBe(partyId);
    expect(debitLine?.shipmentId).toBe(shipmentId);
  });

  it('allocates sequential, gap-free entry numbers per legal entity and fiscal year (review item #6)', async () => {
    const before = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId: randomUUID(),
      event: 'sales.delivery.posted',
      postingDate: '2026-06-15',
      payload: { cost: '10.00' },
    });
    const after = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId: randomUUID(),
      event: 'sales.delivery.posted',
      postingDate: '2026-06-15',
      payload: { cost: '10.00' },
    });
    expect(before.fiscalYear).toBe(2026);
    expect(after.entryNumber).toBe((before.entryNumber as number) + 1);
  });

  it('reverse() posts the exact mirror entry, links it, and refuses to reverse twice (M18-FR-005/UAT-004)', async () => {
    const entry = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId: randomUUID(),
      event: 'sales.delivery.posted',
      postingDate: '2026-06-15',
      payload: { cost: '300.00' },
    });

    const reversal = await gl.reverse(entry.id, '2026-06-20', 'correcting delivery cost');
    expect(reversal.reversalOfEntryId).toBe(entry.id);

    const originalLines = await gl.getLinesForEntry(entry.id);
    const reversalLines = await gl.getLinesForEntry(reversal.id);
    expect(reversalLines).toHaveLength(originalLines.length);
    for (const line of originalLines) {
      const mirrored = reversalLines.find((l) => l.accountId === line.accountId);
      expect(mirrored?.side).toBe(line.side === 'debit' ? 'credit' : 'debit');
      expect(mirrored?.amount).toBe(line.amount);
    }

    // The original stays visible, unmodified.
    const stillThere = await gl.getJournalEntryBySource(legalEntityId, 'm16.delivery', entry.sourceId, 'sales.delivery.posted');
    expect(stillThere?.id).toBe(entry.id);

    await expect(gl.reverse(entry.id, '2026-06-21', 'try again')).rejects.toThrow(/already reversed/);
  });

  it('the database rejects a journal line with a bad side or a non-positive amount (review item #8)', async () => {
    const entry = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId: randomUUID(),
      event: 'sales.delivery.posted',
      postingDate: '2026-06-15',
      payload: { cost: '10.00' },
    });
    const account = await gl.getAccountByCode(legalEntityId, '5302');

    await expect(
      db.execute(sql`
        insert into m18_gl.journal_lines
          (id, journal_entry_id, account_id, side, amount, currency, amount_in_currency, fx_rate, line_number)
        values
          (${randomUUID()}, ${entry.id}, ${account!.id}, 'sideways', 10, 'EGP', 10, 1, 90)
      `),
    ).rejects.toThrow();

    await expect(
      db.execute(sql`
        insert into m18_gl.journal_lines
          (id, journal_entry_id, account_id, side, amount, currency, amount_in_currency, fx_rate, line_number)
        values
          (${randomUUID()}, ${entry.id}, ${account!.id}, 'debit', -10, 'EGP', 10, 1, 91)
      `),
    ).rejects.toThrow();
  });

  it(
    'closePeriod blocks while another transaction holds the period row FOR SHARE, and proceeds once it releases (review item #5, concurrent connections)',
    async () => {
      const year = 2026;
      const periodNumber = 9; // untouched by any other test in this file

      let lockAcquiredAt = 0;
      let releaseHold: () => void = () => {};
      const holdGate = new Promise<void>((resolve) => {
        releaseHold = resolve;
      });

      const holder = db.transaction(async (tx) => {
        await tx.execute(sql`
          select 1 from m18_gl.periods
          where legal_entity_id = ${legalEntityId} and year = ${year} and period_number = ${periodNumber}
          for share
        `);
        lockAcquiredAt = Date.now();
        await holdGate;
      });

      // Give the holder time to actually acquire its lock before racing closePeriod.
      await new Promise((resolve) => setTimeout(resolve, 150));

      let closedAt = 0;
      const closer = gl.closePeriod(legalEntityId, year, periodNumber).then((period) => {
        closedAt = Date.now();
        return period;
      });

      // closePeriod's FOR UPDATE conflicts with the held FOR SHARE lock —
      // it must still be blocked here.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(closedAt).toBe(0);

      releaseHold();
      await holder;
      const closedPeriod = await closer;
      expect(closedPeriod.status).toBe('closed');
      expect(closedAt).toBeGreaterThanOrEqual(lockAcquiredAt);
    },
    10000,
  );

  it('the functional currency comes from the legal entity (m01-org), not posting_rules.yaml (follow-up #A)', async () => {
    // upsertLegalEntity never changes an existing entity's functional
    // currency (by design — it's an invariant once set), so a brand new
    // entity with a different currency is the clean way to prove this:
    // posting_rules.yaml's functional_currency is "EGP" everywhere, but
    // this entity's lines must come out in USD regardless.
    const altEntity = await org.upsertLegalEntity({
      tenantId,
      code: 'TEST-USD',
      nameAr: 'كيان اختباري بعملة الدولار',
      functionalCurrency: 'USD',
      fiscalYearStart: '01-01',
      costingMethod: 'moving_average',
    });
    await gl.upsertAccount({ tenantId, legalEntityId: altEntity.id, code: '5101', nameAr: 'تكلفة المبيعات', type: 'expense' });
    await gl.upsertAccount({ tenantId, legalEntityId: altEntity.id, code: '1301', nameAr: 'المخزون', type: 'asset', isControl: true });
    await gl.upsertPeriod({
      tenantId,
      legalEntityId: altEntity.id,
      year: 2026,
      periodNumber: 6,
      startDate: '2026-06-01',
      endDate: '2026-06-30',
    });

    const entry = await gl.post({
      tenantId,
      legalEntityId: altEntity.id,
      sourceType: 'm16.delivery',
      sourceId: randomUUID(),
      event: 'sales.delivery.posted',
      postingDate: '2026-06-20',
      payload: { cost: '10.00' },
    });
    const lines = await gl.getLinesForEntry(entry.id);
    expect(lines.every((l) => l.currency === 'USD')).toBe(true);
  });

  it('rejects a line whose functional amount does not equal amount_in_currency × fx_rate (follow-up #B)', async () => {
    await expect(
      gl.createManualJournalEntry({
        tenantId,
        legalEntityId,
        postingDate: '2026-06-15',
        sourceId: randomUUID(),
        lines: [
          { accountCode: '5302', side: 'debit', amount: '100.00', currency: 'USD', fxRate: '48', amountInCurrency: '1.00' },
          { accountCode: '1104', side: 'credit', amount: '100.00' },
        ],
      }),
    ).rejects.toThrow(/does not equal/);
  });

  it('rejects a functional-currency line whose fx_rate is not 1, even when the amounts are internally consistent (follow-up #B)', async () => {
    await expect(
      gl.createManualJournalEntry({
        tenantId,
        legalEntityId,
        postingDate: '2026-06-15',
        sourceId: randomUUID(),
        lines: [
          // 50.00 x 2 = 100.00, so the cross-multiplication check alone would
          // pass — this must be rejected specifically because the line
          // claims to be in EGP (the functional currency) at a rate other
          // than 1.
          { accountCode: '5302', side: 'debit', amount: '100.00', currency: 'EGP', fxRate: '2', amountInCurrency: '50.00' },
          { accountCode: '1104', side: 'credit', amount: '100.00' },
        ],
      }),
    ).rejects.toThrow(/fx_rate = 1/);
  });

  it('the database allows at most one reversal per entry (follow-up #C)', async () => {
    const entry = await gl.post({
      tenantId,
      legalEntityId,
      sourceType: 'm16.delivery',
      sourceId: randomUUID(),
      event: 'sales.delivery.posted',
      postingDate: '2026-06-15',
      payload: { cost: '50.00' },
    });
    const postingDate = '2026-06-15';
    const period = await gl.getPeriodForDate(legalEntityId, postingDate);

    await db.execute(sql`
      insert into m18_gl.journal_entries
        (id, tenant_id, legal_entity_id, source_type, source_id, event, posting_date, fiscal_year, lines_hash, reversal_of_entry_id)
      values
        (${randomUUID()}, ${tenantId}, ${legalEntityId}, 'reversal-test', ${randomUUID()}, 'reversal-test.a', ${postingDate}, ${period!.year}, 'hash-a', ${entry.id})
    `);

    await expect(
      db.execute(sql`
        insert into m18_gl.journal_entries
          (id, tenant_id, legal_entity_id, source_type, source_id, event, posting_date, fiscal_year, lines_hash, reversal_of_entry_id)
        values
          (${randomUUID()}, ${tenantId}, ${legalEntityId}, 'reversal-test', ${randomUUID()}, 'reversal-test.b', ${postingDate}, ${period!.year}, 'hash-b', ${entry.id})
      `),
    ).rejects.toThrow();
  });

  it('getAccountBalance returns the functional debit-minus-credit balance, as of a date and by dimension (follow-up #D)', async () => {
    const branchId = randomUUID();
    await gl.createManualJournalEntry({
      tenantId,
      legalEntityId,
      postingDate: '2026-06-18',
      sourceId: randomUUID(),
      lines: [
        { accountCode: '5304', side: 'debit', amount: '80.00', branchId },
        { accountCode: '1104', side: 'credit', amount: '80.00' },
      ],
    });
    await gl.createManualJournalEntry({
      tenantId,
      legalEntityId,
      postingDate: '2026-06-19',
      sourceId: randomUUID(),
      lines: [
        { accountCode: '5304', side: 'debit', amount: '40.00' },
        { accountCode: '1104', side: 'credit', amount: '40.00' },
      ],
    });

    const total = await gl.getAccountBalance(legalEntityId, '5304');
    expect(total.toFixed(2)).toBe('120.00');

    const asOf18 = await gl.getAccountBalance(legalEntityId, '5304', '2026-06-18');
    expect(asOf18.toFixed(2)).toBe('80.00');

    const branchOnly = await gl.getAccountBalance(legalEntityId, '5304', undefined, { branchId });
    expect(branchOnly.toFixed(2)).toBe('80.00');

    const noneYet = await gl.getAccountBalance(legalEntityId, '5304', '2026-06-01');
    expect(noneYet.toFixed(2)).toBe('0.00');
  });
});
