import { pgSchema, serial, text } from 'drizzle-orm/pg-core';

export const moduleBSchema = pgSchema('fixture_module_b');

export const moduleBEntries = moduleBSchema.table('entries', {
  id: serial('id').primaryKey(),
  label: text('label').notNull(),
});
