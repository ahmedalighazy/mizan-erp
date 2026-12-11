import { Injectable, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getDb } from '../../db/client';
import { sampleBWidgets } from './db/schema';

@Injectable()
export class SampleBService {
  async getWidgetLabel(id: number): Promise<string> {
    const [row] = await getDb().select().from(sampleBWidgets).where(eq(sampleBWidgets.id, id));
    if (!row) throw new NotFoundException(`widget ${id} not found`);
    return row.label;
  }

  async createWidget(label: string): Promise<{ id: number; label: string }> {
    const [row] = await getDb().insert(sampleBWidgets).values({ label }).returning();
    return row;
  }
}
