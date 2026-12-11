import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { moduleAEntries } from '../fixtures/module-a/db/schema';
import { ModuleAService } from '../fixtures/module-a';
import { moduleBEntries } from '../fixtures/module-b/db/schema';
import { ModuleBService } from '../fixtures/module-b';

/**
 * Proves CMN-07 ("document status + stock move + journal entry + outbox
 * event = ONE database transaction") holds across a cross-module call, now
 * that every module uses currentDb() instead of opening its own connection.
 *
 * Run against the real PostgreSQL started by docker-compose:
 *   docker compose up -d postgres
 *   DATABASE_URL=postgres://mizan:mizan@localhost:5432/mizan pnpm --filter @mizan/api run test:integration
 */
describe('Transaction propagation across module boundaries (CMN-07)', () => {
  const db = getDb();

  beforeAll(async () => {
    await db.execute(sql`create schema if not exists fixture_module_a`);
    await db.execute(sql`create schema if not exists fixture_module_b`);
    await db.execute(sql`
      create table if not exists fixture_module_a.entries (
        id serial primary key,
        label text not null
      )
    `);
    await db.execute(sql`
      create table if not exists fixture_module_b.entries (
        id serial primary key,
        label text not null
      )
    `);
  });

  afterEach(async () => {
    await db.execute(sql`truncate table fixture_module_a.entries restart identity`);
    await db.execute(sql`truncate table fixture_module_b.entries restart identity`);
  });

  afterAll(async () => {
    await closeDb();
  });

  it("commits both modules' writes together when the transaction succeeds", async () => {
    const a = new ModuleAService();
    const b = new ModuleBService();

    await a.doWorkAndCallModuleB('ok', b, { shouldFail: false });

    expect(await db.select().from(moduleAEntries)).toHaveLength(1);
    expect(await db.select().from(moduleBEntries)).toHaveLength(1);
  });

  it("rolls back module B's row too when module A throws after calling module B", async () => {
    const a = new ModuleAService();
    const b = new ModuleBService();

    await expect(a.doWorkAndCallModuleB('fails', b, { shouldFail: true })).rejects.toThrow(
      'intentional failure after calling module B',
    );

    expect(await db.select().from(moduleAEntries)).toHaveLength(0);
    // The requirement this test exists for: B's row must NOT exist.
    expect(await db.select().from(moduleBEntries)).toHaveLength(0);
  });

  it("without a transaction, module B's write survives A's later throw (contrast case)", async () => {
    const a = new ModuleAService();
    const b = new ModuleBService();

    await expect(a.doWorkWithoutTransaction('no-tx', b)).rejects.toThrow(
      'intentional failure with no transaction open',
    );

    // Proves the rollback above comes from runInTransaction/currentDb(), not from luck.
    expect(await db.select().from(moduleBEntries)).toHaveLength(1);
  });
});
