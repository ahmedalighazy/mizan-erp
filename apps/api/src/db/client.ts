import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

// A single PostgreSQL connection for the whole modular monolith (CLAUDE.md:
// "DB: single PostgreSQL. One schema per module."). Modules never open a
// connection of their own; they go through currentDb() in ./context, which
// falls back to the pool returned here when no transaction is open.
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
