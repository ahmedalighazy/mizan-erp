import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

// A single PostgreSQL connection for the whole modular monolith (CLAUDE.md:
// "DB: single PostgreSQL. One schema per module."). Every module imports this
// client, never a connection of its own, so all writes inside one document's
// transaction (status + stock move + journal entry + outbox event, CMN-07)
// really do share one database transaction.
export type Db = PostgresJsDatabase;

let sql: ReturnType<typeof postgres> | undefined;
let db: Db | undefined;

export function getDb(connectionString = process.env.DATABASE_URL): Db {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  if (!db) {
    sql = postgres(connectionString);
    db = drizzle(sql);
  }
  return db;
}

export async function closeDb(): Promise<void> {
  if (sql) {
    await sql.end();
    sql = undefined;
    db = undefined;
  }
}

/**
 * Runs `work` inside one database transaction, with a fixed row-lock order
 * (caller passes already-sorted lock keys) so two concurrent transactions
 * can't deadlock on each other (40-architecture.md §4.6).
 */
export async function withTransaction<T>(database: Db, work: (tx: Db) => Promise<T>): Promise<T> {
  return database.transaction((tx) => work(tx as unknown as Db));
}
