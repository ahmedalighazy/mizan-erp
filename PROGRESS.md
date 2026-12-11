# Progress

## Session 1 — Project skeleton (done)

**Goal:** a working monorepo skeleton for Mizan ERP. No business modules yet.

### What was built

- **Monorepo** (pnpm workspaces): `apps/api` (NestJS), `apps/worker` (NestJS standalone), `apps/web`
  (React + Vite + TypeScript), `packages/shared` (shared types/helpers), `tools/eslint-plugin-mizan-boundaries`
  (the module-boundary lint rule, as its own small package).
- **`apps/api`**: NestJS app with a `/health` endpoint, a PostgreSQL connection via Drizzle
  (`src/db/client.ts`), and two throwaway example modules — `modules/sample-a` and `modules/sample-b` —
  that exist only to prove the skeleton works: each owns its own `pgSchema`, and `sample-a` calls
  `sample-b`'s public service (never its table) across the module boundary.
- **`apps/worker`**: a NestJS application context (no HTTP) that starts `pg-boss` against the same
  database and registers one example job queue (`example.ping`), demonstrating the "worker as a
  separate process from the same code, no Redis" architecture from `docs/spec/40-architecture.md`.
- **`apps/web`**: an empty Vite + React + TypeScript shell. `dir="rtl"`/`lang="ar"` by default, with a
  button that toggles to English (`lang="en"`, `dir="ltr"`) — the minimum CMN-18 needs on day one.
- **Database migrations**: Drizzle ORM + drizzle-kit. See "Why Drizzle" below. One `pgSchema` per module
  under `src/modules/*/db/schema.ts`; `drizzle-kit generate` already produced the first migration
  (`apps/api/drizzle/migrations/0000_*.sql`), creating `sample_a` and `sample_b` schemas and their tables.
- **Module boundary lint rule** (`tools/eslint-plugin-mizan-boundaries`): a custom ESLint rule,
  `mizan-boundaries/no-cross-module-internals`, applied to `apps/api/src/modules/**/*.ts`. It allows
  importing another module's public barrel (`modules/<name>` or `modules/<name>/index`) but blocks any
  deeper import (`modules/<name>/db/...`, `.../repositories/...`, etc.) — i.e. CLAUDE.md rule #1
  ("a module never reads or writes another module's tables directly"). The rule has its own test suite
  (`tools/eslint-plugin-mizan-boundaries/test/`) that proves both sides: legitimate barrel imports pass,
  and a deep cross-module import is reported as an error. Running `pnpm run lint` against the real
  `sample-a`/`sample-b` modules currently passes (they only use the public barrel); the rule's own tests
  separately prove it *would* fail on a violation, without committing broken code to the app itself.
- **Money type**: `packages/shared/src/money.ts`, a `Money` class wrapping `decimal.js` — every value is
  built from a string/integer and every result stays a `Decimal` until written out as a string (for a
  `numeric` column) or a fixed-point string (for display). Never touches a JS `number` for arithmetic.
  Tests prove `0.1 + 0.2` equals `0.3` exactly, and half-up rounding to 2 decimals (ties away from zero,
  including for negative values).
- **`docker-compose.yml`**: `postgres` (16-alpine) + `api` + `worker`, one network, one command:
  `docker compose up`. `api`/`worker` wait on postgres's healthcheck before starting.
- **CI** (`.github/workflows/ci.yml`): on every push/PR — installs deps, builds `@mizan/shared`, runs
  `pnpm run lint` (module-boundary rule included), `pnpm run test` (all unit tests across every package),
  then `pnpm --filter @mizan/api run test:integration` against a real `postgres:16-alpine` service
  container.

### Why Drizzle ORM + drizzle-kit (not Prisma/TypeORM)

Drizzle was chosen because it matches this project's non-negotiables directly rather than working
around them: it has first-class support for `pgSchema` (so "one schema per module" is a native concept,
not a workaround), it never silently coerces `numeric` columns to JS numbers (they come back as strings,
which is exactly what the "money is numeric, never float" rule needs), its query builder is just a thin
layer over real SQL so `SELECT ... FOR UPDATE` and explicit, nested transactions (needed for the
fixed-lock-order stock/ledger writes in M16/M18) are first-class and not fought against, and `drizzle-kit`
generates plain, readable SQL migration files that a single developer can review and reason about by eye
— unlike Prisma's own schema DSL and migration engine, or TypeORM's heavier entity/decorator metadata
system, both of which add a layer we don't need for a one-developer, modular-monolith project.

### Test results (run on this machine; Docker is NOT installed here — see note below)

```
pnpm run lint     → 0 errors, 0 warnings (all 6 workspace projects)
pnpm run test     → 5/5 workspace packages passed:
  packages/shared                        8 passed  (Money: 0.1+0.2, half-up rounding, FLOW-10 VAT split, etc.)
  apps/web                                3 passed  (i18n: AR/EN translations, RTL/LTR mapping, toggle)
  tools/eslint-plugin-mizan-boundaries    7 passed  (boundary rule: 4 "allowed" cases, 3 "blocked" cases)
  apps/worker                             2 passed  (BossService starts safely without DATABASE_URL)
  apps/api                                2 passed  (health check; sample-a calling sample-b's service)

pnpm --filter @mizan/shared run build   → OK
pnpm --filter @mizan/api run build      → OK (nest build)
pnpm --filter @mizan/worker run build   → OK (nest build)
pnpm --filter @mizan/web run build      → OK (tsc -b && vite build)

Manual smoke test: `node dist/main.js` in apps/api, then `curl localhost:3000/health`
  → {"status":"ok"}   (NestJS booted, sample-a/sample-b modules wired, server listened)

npx drizzle-kit generate (apps/api) → generated apps/api/drizzle/migrations/0000_*.sql correctly
  (CREATE SCHEMA sample_a / sample_b + their tables)

docker compose up -d               → postgres (healthy), api, worker all started
curl localhost:3000/health         → {"status":"ok"}
pnpm --filter @mizan/api run test:integration (DATABASE_URL -> dockerized postgres)
  → 3/3 passed (real insert/read, SELECT...FOR UPDATE + transaction, cross-module call via sample-b)
```

**Found and fixed one real bug while verifying this:** `docker compose up` initially failed —
`apps/api/Dockerfile` and `apps/worker/Dockerfile` copied `pnpm-workspace.yaml` and `package.json` into
the build stage but never `pnpm-lock.yaml`, so `pnpm install --frozen-lockfile` had nothing to verify
against and errored with `ERR_PNPM_NO_LOCKFILE`. Fixed by adding `pnpm-lock.yaml` to that `COPY` line in
both Dockerfiles (commit `7fcdc82`). After the fix, `docker compose up -d` builds and starts all three
services cleanly, as shown above.

Docker Desktop was not installed on this machine at the start of this session; it has since been
installed (via Homebrew, `brew install --cask docker-desktop`) and confirmed running. Everything above,
including the Docker and integration-test steps, is now verified on this machine — nothing from Session
1's "done when" criteria is still unverified.

### How to run it on your machine

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Node.js 20+ if you don't
   have them, and enable `corepack` once: `corepack enable`.
2. From the project root (`mizan-erp/`):
   ```bash
   docker compose up
   ```
   This starts PostgreSQL, the API (port 3000) and the worker, all talking to each other. Leave this
   running in its own terminal.
3. Check it worked: open `http://localhost:3000/health` in a browser, or run
   ```bash
   curl http://localhost:3000/health
   ```
   You should see `{"status":"ok"}`.
4. To run the web shell locally (not yet in docker-compose):
   ```bash
   pnpm install
   pnpm run dev:web
   ```
   then open `http://localhost:5173` — you'll see "ميزان" with a button that switches to English.
5. To run every automated test (lint + all unit tests, no Docker needed):
   ```bash
   pnpm install
   pnpm run lint
   pnpm run test
   ```
6. To also run the database integration tests (needs step 2's `postgres` container running):
   ```bash
   DATABASE_URL=postgres://mizan:mizan@localhost:5432/mizan pnpm --filter @mizan/api run test:integration
   ```

### Next session (Session 2, per PROMPTS.md)

M01 (Tenant → LegalEntity → Branch → Location) + M02 (User/Role/Permission/RoleAssignment with
scope + validity dates) — the minimal slice later modules depend on, not the full modules. Plus: a seed
loader that reads `seed/fake_company.yaml` idempotently, and the first authorization-scope test (a branch
manager of ALX cannot read CAI data).

### Open questions / things to confirm with you

- None blocking Session 2. Reminder for later: the chart of accounts (`seed/chart_of_accounts.csv`) is
  still a draft pending the accountant's review, and D-04/D-08/D-10 remain working assumptions we're
  building on, kept config-driven per your instruction.
