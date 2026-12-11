import { currentDb, runInTransaction } from '../../../src/db/context';
import { moduleAEntries } from './db/schema';
import type { ModuleBService } from '../module-b';

export class ModuleAService {
  /**
   * The case the review asked for: opens ONE transaction, inserts its own
   * row, calls module B's public service (which also uses currentDb() and
   * so joins the same transaction), then optionally throws. If it throws,
   * BOTH modules' writes must roll back together (CMN-07).
   */
  async doWorkAndCallModuleB(
    label: string,
    moduleB: ModuleBService,
    options: { shouldFail: boolean },
  ): Promise<void> {
    await runInTransaction(async () => {
      await currentDb().insert(moduleAEntries).values({ label }).returning();
      await moduleB.insertEntry(`${label}-from-a`);
      if (options.shouldFail) {
        throw new Error('intentional failure after calling module B');
      }
    });
  }

  /**
   * Contrast case: calls module B WITHOUT opening a transaction first, then
   * always throws. Module B's row survives — proving that the rollback in
   * the test above comes from runInTransaction/currentDb(), not from luck.
   */
  async doWorkWithoutTransaction(label: string, moduleB: ModuleBService): Promise<void> {
    await moduleB.insertEntry(`${label}-from-a-no-tx`);
    throw new Error('intentional failure with no transaction open');
  }
}
