import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/db/client';
import { sampleAItems } from '../../src/modules/sample-a/db/schema';
import { SampleAService } from '../../src/modules/sample-a/sample-a.service';
import { SampleBService } from '../../src/modules/sample-b/sample-b.service';

/**
 * Runs against the real PostgreSQL started by docker-compose:
 *   docker compose up -d postgres
 *   DATABASE_URL=postgres://mizan:mizan@localhost:5432/mizan pnpm --filter @mizan/api run test:integration
 */
describe('SampleAService (integration, real PostgreSQL)', () => {
  const db = getDb();

  beforeAll(async () => {
    await db.execute(sql`create schema if not exists sample_a`);
    await db.execute(sql`create schema if not exists sample_b`);
    await db.execute(sql`
      create table if not exists sample_a.items (
        id serial primary key,
        name text not null,
        created_at timestamptz not null default now()
      )
    `);
    await db.execute(sql`
      create table if not exists sample_b.widgets (
        id serial primary key,
        label text not null
      )
    `);
  });

  afterEach(async () => {
    await db.execute(sql`truncate table sample_a.items restart identity`);
    await db.execute(sql`truncate table sample_b.widgets restart identity`);
  });

  afterAll(async () => {
    await closeDb();
  });

  it('writes a row for real and reads it back', async () => {
    const service = new SampleAService(new SampleBService());
    const created = await service.createItem('hello-mizan');

    const rows = await service.listItems();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: created.id, name: 'hello-mizan' });
  });

  it('locks the row with SELECT ... FOR UPDATE inside a transaction and renames it', async () => {
    const service = new SampleAService(new SampleBService());
    const created = await service.createItem('before');

    await service.lockAndRename(created.id, 'after');

    const [row] = await db.select().from(sampleAItems);
    expect(row.name).toBe('after');
  });

  it('calls sample-b through its public service across module boundaries', async () => {
    const sampleB = new SampleBService();
    const widget = await sampleB.createWidget('widget-label');

    const service = new SampleAService(sampleB);
    const created = await service.createItemWithWidgetLabel(widget.id);

    expect(created.name).toBe('widget-label');
  });
});
