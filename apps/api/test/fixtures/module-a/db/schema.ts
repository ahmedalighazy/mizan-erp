import { pgSchema, serial, text } from 'drizzle-orm/pg-core';

// Test-only fixture (not a real module under src/modules): exercises the
// AsyncLocalStorage transaction context and the module-boundary pattern
// (own schema, public service barrel) without being subject to the
// production module-boundary lint rule, which only scans apps/api/src/modules.
export const moduleASchema = pgSchema('fixture_module_a');

export const moduleAEntries = moduleASchema.table('entries', {
  id: serial('id').primaryKey(),
  label: text('label').notNull(),
});
