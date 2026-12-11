import { AsyncLocalStorage } from 'node:async_hooks';
import { getDb, type Db } from './client';

// CMN-07: "document status + stock moves + journal entry + outbox event in
// ONE database transaction." A document's write often fans out through
// several modules' public services (e.g. a sales delivery calls M16's stock
// service, which calls M18's posting engine). If each service opened its own
// connection via getDb(), those calls would run in separate transactions and
// CMN-07 would be impossible to satisfy.
//
// AsyncLocalStorage carries the active transaction across that whole call
// chain without passing it as a parameter through every service method.
// Every module's data access must go through currentDb() (never getDb()
// directly) so it automatically joins whatever transaction the caller
// started with runInTransaction, or falls back to the plain pool otherwise.
const transactionStorage = new AsyncLocalStorage<Db>();

/** The active transaction for this call chain, or the shared pool if none is open. */
export function currentDb(): Db {
  return transactionStorage.getStore() ?? getDb();
}

/**
 * Opens one transaction and runs `fn` with it active for every currentDb()
 * call made during `fn` — including calls made by OTHER modules' public
 * services, as long as they also use currentDb(). If `fn` throws, the whole
 * transaction (every module's writes inside it) rolls back together.
 *
 * Calling this while already inside a transaction joins the existing one
 * instead of starting a nested transaction, so a module that calls another
 * module which itself calls runInTransaction does not accidentally commit
 * early.
 */
export async function runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const existing = transactionStorage.getStore();
  if (existing) {
    return fn();
  }
  const db = getDb();
  return db.transaction((tx) => transactionStorage.run(tx as unknown as Db, fn));
}
