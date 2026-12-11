import { pgSchema, serial, text, timestamp } from 'drizzle-orm/pg-core';

// One pgSchema per module. No other module may import this file directly —
// the lint rule in tools/eslint-plugin-mizan-boundaries enforces that; only
// sample-a's own service may touch this table.
export const sampleASchema = pgSchema('sample_a');

export const sampleAItems = sampleASchema.table('items', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
