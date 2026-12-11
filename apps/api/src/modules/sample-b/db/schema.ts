import { pgSchema, serial, text } from 'drizzle-orm/pg-core';

export const sampleBSchema = pgSchema('sample_b');

export const sampleBWidgets = sampleBSchema.table('widgets', {
  id: serial('id').primaryKey(),
  label: text('label').notNull(),
});
