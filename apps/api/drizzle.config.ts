import type { Config } from 'drizzle-kit';

// One pgSchema per module (CLAUDE.md: "DB: single PostgreSQL. One schema per
// module."). drizzle-kit scans every module's db/schema.ts and generates a
// single migration set covering all of them.
export default {
  schema: './src/modules/*/db/schema.ts',
  out: './drizzle/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://mizan:mizan@localhost:5432/mizan',
  },
} satisfies Config;
