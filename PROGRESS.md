# Progress

## Session 1 — Project skeleton (done)

**Goal:** a working monorepo skeleton for Mizan ERP. No business modules yet.

### What was built

- **Monorepo** (pnpm workspaces): `apps/api` (NestJS), `apps/worker` (NestJS standalone), `apps/web`
  (React + Vite + TypeScript), `packages/shared` (shared types/helpers), `tools/eslint-plugin-mizan-boundaries`
  (the module-boundary lint rule, as its own small package).
- **`apps/api`**: NestJS app with a `/health` endpoint and a PostgreSQL connection via Drizzle
  (`src/db/client.ts`). Originally also had two throwaway example modules, `modules/sample-a` and
  `modules/sample-b`, to prove the skeleton worked end to end — **removed in the review-fixes pass below**
  once their job was done; see that section for where their purpose lives on.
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

## Session 1 — review fixes (done)

A code review of Session 1 found 7 issues. All are fixed, each with a test.

1. **Migrations on startup.** Added a one-shot `migrate` service to `docker-compose.yml` (same image as
   `api`, command `node dist/db/migrate.js`, `restart: "no"`). `api` and `worker` now `depends_on: migrate`
   with `condition: service_completed_successfully`, in addition to waiting on postgres's healthcheck.
   The same command (`docker compose up migrate` or `pnpm --filter @mizan/api run db:migrate`) is what a
   customer upgrade will run later.
2. **Transaction propagation (CMN-07), the critical one.** Every module used to call `getDb()` directly,
   so a cross-module call couldn't join the caller's transaction — CMN-07 ("document + stock move +
   journal entry + outbox = ONE transaction") silently didn't hold once a write crossed a module
   boundary. Added `apps/api/src/db/context.ts`: an `AsyncLocalStorage`-backed `currentDb()` (returns the
   active transaction if one is open, else the pool) and `runInTransaction(fn)` (opens one transaction,
   or joins the existing one if called while already inside one). **Every module's data access must now
   use `currentDb()`, never `getDb()` directly.** Proven with real test fixtures
   (`apps/api/test/fixtures/module-a`, `module-b` — test-only, not real modules, not subject to the
   boundary rule) and an integration test
   (`apps/api/test/integration/transaction-propagation.integration.spec.ts`): module A opens a
   transaction, inserts its own row, calls module B's public service (which inserts a row using
   `currentDb()`), then throws — **module B's row does not exist afterwards.** A third test proves the
   contrast case (no transaction open → B's row survives A's later throw), so the rollback is shown to
   come from `runInTransaction`, not luck. A unit test (`src/db/context.spec.ts`) covers the
   `AsyncLocalStorage` mechanics directly (nesting, fallback to pool) without a database.
3. **Boundary rule gaps**, both now covered by `tools/eslint-plugin-mizan-boundaries`:
   - **(a) Raw SQL.** The rule now also inspects `` sql`...` `` tagged templates and `.execute("...")`
     calls (string or tagged-template argument) for another module's schema name, via a `modules: [{name,
     schema}]` rule option (wired in `.eslintrc.cjs` as `MIZAN_MODULES` — empty until Session 2 adds
     real modules, since there's nothing to protect yet).
   - **(b) Path aliases.** The rule now resolves tsconfig-style path aliases too, via an `aliases:
     [{prefix, replacement}]` option (wired as `MIZAN_MODULE_ALIASES`, also empty today — the codebase
     uses only relative imports). An aliased import is resolved the same way a relative one is, then
     checked by the same "is this the module's public barrel?" logic.
   - 10 new rule tests cover both (alias-resolved barrel import allowed / deep import blocked; raw SQL
     naming another module's schema blocked in a tagged template, in `tx.execute(sql\`...\`)`, and in a
     plain string; own-schema references and unrelated tagged templates never flagged).
4. **`Money.of(number)` was too permissive.** It only rejected non-finite numbers, so `Money.of(0.1)`
   silently built a `Decimal` from a JS float that might not be exact. It now accepts a number only if
   `Number.isSafeInteger(input)` is true; any decimal or out-of-safe-integer-range number throws, with a
   message pointing at passing a string instead. New tests: `Money.of(100)` / `Money.of(0)` /
   `Money.of(Number.MAX_SAFE_INTEGER)` succeed; `Money.of(0.1)`, `Money.of(1.5)`, and
   `Money.of(Number.MAX_SAFE_INTEGER + 2)` all throw.
5. **CI/pnpm version drift.** Added `"packageManager": "pnpm@11.22.0"` to the root `package.json` (the
   exact version this machine has) and removed `.github/workflows/ci.yml`'s hard-coded
   `pnpm/action-setup@v4` `version: 11` — it now reads the version from `packageManager` automatically, so
   CI and local installs can never silently diverge.
6. **Removed `sample-a`/`sample-b`.** Deleted both modules, their old migration (`0000_*`), and their old
   integration test. Regenerated migrations from a clean state — there are no real modules yet, so
   `apps/api/drizzle/migrations/` now holds only an empty, valid journal (`meta/_journal.json`, `entries:
   []`) plus a README explaining why, so `db:migrate` has something valid to run until Session 2 adds the
   first real schema. The pattern the samples demonstrated (own `pgSchema`, public-barrel cross-module
   calls, row locking) now lives only as: (a) synthetic file paths in the lint rule's own tests, and (b)
   the real `module-a`/`module-b` fixtures under `apps/api/test/fixtures/` used solely by the transaction
   integration test above — never under `src/modules`, so they're outside the boundary rule's scope and
   can't be mistaken for a real module later.
7. **Numeric precision convention.** Added `packages/shared/src/precision.ts`: `NUMERIC_PRECISION` (money
   `numeric(19,4)`, quantities/unit costs `numeric(19,6)`, FX rates `numeric(19,8)`) and
   `roundForDocumentTotal(money)` — the *only* sanctioned place to round money to 2 decimals (half-up);
   it must never be called before posting a value to the ledger. Documented as CLAUDE.md rule #12, with
   the reasoning (quantities/FX need the extra precision because they're multiplied/divided repeatedly
   before becoming money; rounding early would drift the ledger across many postings).

**Two more real bugs found and fixed while actually re-running `docker compose up` after these changes**
(not asked for by the review, but caught by verifying rather than assuming):
- Pinning `pnpm@11.22.0` via `packageManager` (fix #5) made `corepack enable` inside the Docker build
  install that exact pnpm version — which requires Node ≥ 22.13. The Dockerfiles were still on
  `node:20-slim`. Bumped both to `node:22-slim` (and root `package.json`'s `engines.node` to `>=22.13`,
  and CI's `actions/setup-node` to `node-version: 22`) to match.
- After that, pnpm's post-`COPY . .` dependency-drift check tried to interactively confirm purging
  `node_modules` and aborted with no TTY in the Docker build. Added `ENV CI=true` to both Dockerfiles'
  build stage (pnpm's own documented fix for this).

### Test results (all run on this machine, including Docker)

```
pnpm run lint     → 0 errors, 0 warnings (all 6 workspace projects)
pnpm run test     → 5/5 workspace packages passed, 41 tests total:
  packages/shared                        14 passed  (Money incl. safe-integer guard; numeric precision)
  apps/web                                3 passed  (i18n: AR/EN translations, RTL/LTR mapping, toggle)
  tools/eslint-plugin-mizan-boundaries   17 passed  (import boundary, path-alias resolution, raw-SQL schema checks)
  apps/worker                             2 passed  (BossService starts safely without DATABASE_URL)
  apps/api                                5 passed  (health check; AsyncLocalStorage transaction context)

pnpm --filter @mizan/{shared,api,worker,web} run build   → all OK

docker compose up -d --build   → migrate (exit 0, "Migrations applied."), postgres (healthy), api, worker
curl localhost:3000/health     → {"status":"ok"}

pnpm --filter @mizan/api run test:integration (DATABASE_URL -> dockerized postgres) → 3/3 passed:
  ✓ commits both modules' writes together when the transaction succeeds
  ✓ rolls back module B's row too when module A throws after calling module B   <- the review's required test
  ✓ without a transaction, module B's write survives A's later throw (contrast case)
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
