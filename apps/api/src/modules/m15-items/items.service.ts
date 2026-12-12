import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { currentDb } from '../../db/context';
import { items } from './db/schema';

export type ItemType = 'stock' | 'service' | 'non_stock_consumable';

export interface Item {
  id: string;
  tenantId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  type: ItemType;
  baseUom: string;
  status: string;
}

/**
 * M15's public service — the single writer of the item master (CLAUDE.md
 * rule #2). Minimal slice: code, bilingual name, type, base UOM, status.
 * UOM conversions, barcodes, batches/serials, tax codes and categories are
 * out of scope for this session.
 */
@Injectable()
export class ItemsService {
  async upsertItem(input: {
    tenantId: string;
    code: string;
    nameAr: string;
    nameEn?: string | null;
    type: ItemType;
    baseUom: string;
    status?: string;
  }): Promise<Item> {
    const [row] = await currentDb()
      .insert(items)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        code: input.code,
        nameAr: input.nameAr,
        nameEn: input.nameEn ?? null,
        type: input.type,
        baseUom: input.baseUom,
        status: input.status ?? 'active',
      })
      .onConflictDoUpdate({
        target: [items.tenantId, items.code],
        set: {
          nameAr: input.nameAr,
          nameEn: input.nameEn ?? null,
          type: input.type,
          baseUom: input.baseUom,
          status: input.status ?? 'active',
        },
      })
      .returning();
    return row as Item;
  }

  async getItemByCode(tenantId: string, code: string): Promise<Item | null> {
    const [row] = await currentDb()
      .select()
      .from(items)
      .where(and(eq(items.tenantId, tenantId), eq(items.code, code)));
    return (row as Item) ?? null;
  }

  async getItemById(id: string): Promise<Item | null> {
    const [row] = await currentDb().select().from(items).where(eq(items.id, id));
    return (row as Item) ?? null;
  }
}
