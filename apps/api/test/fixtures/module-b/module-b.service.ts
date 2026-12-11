import { currentDb } from '../../../src/db/context';
import { moduleBEntries } from './db/schema';

export class ModuleBService {
  /** Uses currentDb(), never getDb() directly, so it joins the caller's transaction if one is open. */
  async insertEntry(label: string): Promise<{ id: number; label: string }> {
    const [row] = await currentDb().insert(moduleBEntries).values({ label }).returning();
    return row;
  }
}
