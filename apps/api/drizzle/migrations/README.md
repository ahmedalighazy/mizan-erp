Intentionally empty (zero migrations) — there are no real modules under
`src/modules/*/db/schema.ts` yet (Session 1 is the project skeleton only).
`meta/_journal.json` exists with an empty `entries` array so `pnpm db:migrate`
/ the docker-compose `migrate` service have something valid to run against.

Session 2+: once a module adds a `db/schema.ts`, run
`pnpm --filter @mizan/api run db:generate` to produce the first real
migration here.
