import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { loadSeed } from '../../src/db/seed';
import { GlService } from '../../src/modules/m18-gl';
import { OrgService } from '../../src/modules/m01-org';

const SEED_FILE = path.join(__dirname, '../../../../seed/fake_company.yaml');

describe('M18 GL: chart of accounts, periods, posting engine', () => {
  const db = getDb();
  const org = new OrgService();
  const gl = new GlService();
  let tenantId: string;
  let legalEntityId: string;

  async function truncateAll(): Promise<void> {
    await db.execute(sql`truncate table
      m18_gl.journal_lines, m18_gl.journal_entries, m18_gl.periods, m18_gl.accounts,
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

  it('fiscal periods cover the seeded years as open calendar months', async () => {
    const period = await gl.getPeriodForDate(legalEntityId, '2026-12-11');
    expect(period?.status).toBe('open');
    expect(period?.year).toBe(2026);
    expect(period?.periodNumber).toBe(12);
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
  });

  it('posting the same document+event twice yields one entry, not two (M18-FR-003/UAT-003)', async () => {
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

  it('rejects a manual journal entry on a control account (M18-FR-008/UAT-005)', async () => {
    await expect(
      gl.createManualJournalEntry({
        tenantId,
        legalEntityId,
        postingDate: '2026-06-15',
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
      lines: [
        { accountCode: '5302', side: 'debit', amount: '100.00' },
        { accountCode: '1104', side: 'credit', amount: '100.00' },
      ],
    });
    const lines = await gl.getLinesForEntry(entry.id);
    expect(lines).toHaveLength(2);
  });
});
