import { Injectable } from '@nestjs/common';
import { eq, sql as rawSql } from 'drizzle-orm';
import { getDb, withTransaction } from '../../db/client';
import { sampleAItems } from './db/schema';
import { SampleBService } from '../sample-b';

/**
 * A tiny stand-in module used by Session 1 only to prove the project
 * skeleton works end to end: a NestJS module with its own pgSchema table,
 * a service that calls another module through its public barrel (allowed),
 * and a transaction that takes a row lock (SELECT ... FOR UPDATE).
 */
@Injectable()
export class SampleAService {
  constructor(private readonly sampleB: SampleBService) {}

  async createItem(name: string): Promise<{ id: number; name: string }> {
    const db = getDb();
    const [row] = await db.insert(sampleAItems).values({ name }).returning();
    return row;
  }

  async listItems(): Promise<Array<{ id: number; name: string }>> {
    return getDb().select().from(sampleAItems);
  }

  /** Demonstrates the fixed-order row-lock pattern required for stock/ledger writes. */
  async lockAndRename(id: number, newName: string): Promise<void> {
    const db = getDb();
    await withTransaction(db, async (tx) => {
      await tx.execute(rawSql`select * from sample_a.items where id = ${id} for update`);
      await tx.update(sampleAItems).set({ name: newName }).where(eq(sampleAItems.id, id));
    });
  }

  /** Calls sample-b's PUBLIC service — never sample-b's table directly. */
  async createItemWithWidgetLabel(widgetId: number): Promise<{ id: number; name: string }> {
    const label = await this.sampleB.getWidgetLabel(widgetId);
    return this.createItem(label);
  }
}
