# Progress

## M18 follow-ups (A–D) + Session 4 — M15 items, M16 inventory ledger (done)

Three commits, each pushed after its own green lint+build+test run:
`e0836b4` (M18 follow-ups), `2641581` (Session 4a — M15 items), `1291024` (Session 4b — M16 inventory).

### M18 follow-ups

A. **Functional currency from the legal entity, not `posting_rules.yaml`.** `GlService` now takes
   `OrgService` in its constructor and resolves a line's default currency via
   `org.getLegalEntityById(legalEntityId).functionalCurrency`, in `post()`, `createManualJournalEntry()`
   and `reverse()`. `OrgService` gained `getLegalEntityById` and `getLocationById` for this and for M16's
   negative-stock check. `GlModule` now imports `OrgModule`; the two direct `new GlService()` call sites
   (`seed.ts`, `m18-gl.integration.spec.ts`) became `new GlService(org)`.
B. **Line FX consistency.** Every resolved line is validated before it's written: functional `amount`
   must equal `round_half_up(amount_in_currency × fx_rate, 4)`, and a line whose `currency` **is** the
   functional currency must carry `fx_rate = 1` — both checked even when the cross-multiplication alone
   would pass (a line can't claim to be "in EGP at a rate of 2" just because the amounts still balance).
C. **One reversal per entry, enforced by the database.** New partial unique index
   `journal_entries_reversal_of_entry_unique` on `reversal_of_entry_id WHERE reversal_of_entry_id IS NOT
   NULL` (migration `0005_bitter_doorman.sql`) — proven with two raw inserts sharing one
   `reversal_of_entry_id`, bypassing `GlService`'s own "already reversed" application check entirely.
D. **`GlService.getAccountBalance(legalEntityId, accountCode, asOfDate?, dimensions?)`** — the functional
   debit-minus-credit balance, as a SQL-side aggregate joined to `journal_entries`, optionally filtered to
   a date and/or any of the five line dimensions. M16's reconciliation check calls this against `1301`.

### Session 4a — M15 items (minimal)

`apps/api/src/modules/m15-items` (pgSchema `m15_items`): one `items` table — `code`, bilingual name,
`type` (`stock`/`service`/`non_stock_consumable`), `base_uom`, `status` — unique on `(tenant_id, code)`.
`ItemsService.upsertItem`/`getItemByCode`/`getItemById` is the only public surface, wired into
`AppModule`. **Out of scope, as instructed:** UOM conversions, barcodes, batches/serials, tax codes,
categories.

### Session 4b — M16 inventory ledger, moving weighted average (D-04)

`apps/api/src/modules/m16-inventory` (pgSchema `m16_inventory`): `stock_balances` (per location, derived),
`item_costs` (per legal entity — the moving-average pool, `qty_on_hand` + `total_value`, average always
*derived* as `total_value / qty_on_hand` rather than stored, so it can't drift), `stock_movements`
(append-only; unique on `(legal_entity_id, source_type, source_id)`), `cost_adjustments` (same idempotency
shape). Cross-module id columns (`tenant_id`, `legal_entity_id`, `location_id`, `item_id`) are logical
references only — same convention as `m18-gl` — since a real FK across module schemas would violate the
module-boundary lint rule and couple migrations together.

`InventoryService` (constructor takes `GlService` + `OrgService`):
- **`receiveStock`/`issueStock`** — each one `runInTransaction`: lock `stock_balances` **then**
  `item_costs` (fixed order, always in that direction, to rule out a two-table deadlock), insert the
  `stock_movements` row via `ON CONFLICT DO NOTHING RETURNING` *first* — mirroring `GlService`'s own
  idempotency-before-mutation order — and only mutate the balance/cost rows and call `gl.post(...)` if
  that insert actually returned a new row; a resubmit with the same `sourceId` returns the original
  movement untouched, with no double counting. `issueStock` charges the *current* entity-level moving
  average and rejects a resulting negative **location** balance unless `locations.allow_negative` is true
  (checked via `OrgService.getLocationById`).
- **`splitCostAdjustment(amount, onHandQty, soldQty)`** — a pure proportional-by-quantity split;
  `sold_share` is `amount − on_hand_share` (not its own division) so the two always sum to exactly
  `amount` with no rounding drift.
- **`adjustCost`** — applies `on_hand_share` to `item_costs.total_value` (quantity untouched) and posts via
  the **existing** `purchase.landed_cost.posted` rule in `seed/posting_rules.yaml` — it already has exactly
  this shape (`1301` debit `on_hand_share`, `5101` debit `sold_share` if non-zero, `2103` credit `total`),
  so no YAML change was needed.
- **`checkReconciliation(legalEntityId)`** — the spec's own invariant: sum of `stock_movements` per
  `(location, item)` must equal `stock_balances.qty_on_hand`, and total `item_costs.total_value` for the
  entity must equal `GlService.getAccountBalance(legalEntityId, '1301')`.

**Required test passes with the exact numbers given**, in `m16-inventory.integration.spec.ts`: receive
1,000 @ 960 → avg 960 → issue 200 → avg still 960 (qty 800, value 768,000) → cost adjustment +140,000 →
`on_hand_share` 112,000, `sold_share` 28,000 → new value 880,000 → avg 1,100; `checkReconciliation` confirms
both moves-equal-balances and valuation-equals-GL-1301 (880,000 = 880,000). None of these numbers were
changed from what was specified.

**Out of scope, as instructed:** reservations, transfers, stock counts, batches/serials, and any costing
method other than moving weighted average.

### Test results

```
pnpm run lint   → 0 errors, 0 warnings
pnpm run build  → all packages OK
pnpm run test   → 5/5 packages, 55/55 unit tests pass (unchanged from before this session)

pnpm --filter @mizan/api run test:integration (DATABASE_URL -> dockerized postgres) → 9 suites, 55/55 passed:
  transaction-propagation.integration.spec.ts      3
  seed-idempotency.integration.spec.ts             1
  m02-branch-scope.integration.spec.ts             5
  in-transit-location.integration.spec.ts          4
  m02-permissions.integration.spec.ts              5
  branches-permission.integration.spec.ts          5
  m18-gl.integration.spec.ts                       24  (5 new — follow-ups A/B(x2)/C/D)
  m15-items.integration.spec.ts                     3  (new)
  m16-inventory.integration.spec.ts                 5  (new — incl. the required scenario)
```

## Session 3 review fixes — M18 GL posting engine (done)

A review of Session 3 found the posting engine — the core of the system — needed nine fixes before
Session 4. All nine are done, each with a test. `seed/posting_rules.yaml` was **not** changed; the
extension needed for currency/dimensions lives entirely in application code (`PostRequest.lineDetails`,
optional and additive — every existing rule keeps working unchanged when no override is given).

1. **Currency + dimensions on journal lines.** `journal_lines` gained `currency`, `amount_in_currency
   numeric(19,4)`, `fx_rate numeric(19,8)` (the existing `amount` column is now explicitly documented as
   the functional-currency amount — **balance is still checked on it alone**), and five nullable
   dimensions: `branch_id`, `cost_center_id`, `party_type` + `party_id`, `shipment_id`. A line defaults to
   the functional currency, `fx_rate` 1, `amount_in_currency = amount`, and no dimensions unless the
   caller supplies a `lineDetails` override keyed by the rule line's `amount` payload field name (e.g.
   `{ paid: { currency: 'USD', fxRate: '48.5', amountInCurrency: '20.62' } }` for a `{bank_account}` line).
   `accounts.currency_mode` is now enforced: an account with a fixed currency (e.g. `1102` / USD) rejects
   any line not in that currency, with a clear error naming both.
2. **Idempotency moved fully inside the transaction.** The old catch-unique-violation pattern is gone.
   `insertEntryWithLines` now does `INSERT ... ON CONFLICT (legal_entity_id, source_type, source_id, event)
   DO NOTHING RETURNING *`; if nothing comes back, it selects the existing entry instead. Proven by calling
   `post()` twice for the same event **inside one `runInTransaction`** — one entry, and the transaction
   still commits (verified by reading the entry back afterward, from outside that transaction).
3. **Different lines under the same key now throws.** Every entry stores a `lines_hash` (sha256 of its
   resolved, canonical lines). On a conflicting insert, the existing entry's hash is compared to the
   newly-resolved one; a mismatch throws instead of silently returning the old entry.
4. **Only leaf accounts are postable.** `accounts.is_postable` is computed during seeding — `false` for
   any code that is some other row's `parent` in `chart_of_accounts.csv`. `post()`,
   `createManualJournalEntry()`, and `reverse()` all reject a non-postable account.
5. **Period check moved inside the posting transaction, with real row locks.** `post()`/manual entries/
   `reverse()` all lock the period row `FOR SHARE` before checking its status; `closePeriod` takes
   `FOR UPDATE` on the same row. Proven with two genuinely concurrent Postgres connections (not mocked):
   one transaction holds the period row `FOR SHARE` open; `closePeriod()` (real production code, a separate
   connection from the pool) is shown to block for as long as that lock is held, then proceed the instant
   it's released — timestamps confirm the ordering, not just that both calls eventually returned.
6. **Entry numbering + reversal.** `journal_entries` gained `entry_number` (sequential and gap-free per
   `(legal_entity_id, fiscal_year)` — allocated via an atomic upsert-increment counter table, and only
   *after* the idempotency insert confirms this is genuinely a new entry, so a resubmit or a rolled-back
   posting never burns a number), `description`, `created_by`, `reversal_of_entry_id`. New
   `GlService.reverse(entryId, date, reason)` posts the exact mirror entry (every line's side swapped,
   same accounts/amounts/currency/dimensions), links it via `reversal_of_entry_id`, leaves the original
   entry visible and unmodified, and refuses to reverse the same entry twice.
7. **Manual entries take a caller-supplied idempotency key.** `createManualJournalEntry` now requires a
   `sourceId` (the client's own key) instead of generating a random one internally, going through the
   exact same idempotent-insert path as `post()` — a double submit with the same `sourceId` produces one
   entry, not two.
8. **DB check constraints**: `journal_lines.side IN ('debit','credit')`, `amount > 0`,
   `amount_in_currency > 0` — proven by two raw inserts that bypass `GlService` entirely and are rejected
   by Postgres itself.
9. **`getPeriodForDate` filters in SQL**, not by fetching every period and filtering in JS.

### Test results

```
pnpm run lint   → 0 errors, 0 warnings
pnpm run test   → 5/5 packages, all unit tests pass
pnpm run build  → all packages OK

pnpm --filter @mizan/api run test:integration (DATABASE_URL -> dockerized postgres) → 7 suites, 42/42 passed:
  transaction-propagation.integration.spec.ts      3
  seed-idempotency.integration.spec.ts             1
  m02-branch-scope.integration.spec.ts              5
  in-transit-location.integration.spec.ts           4
  m02-permissions.integration.spec.ts               5
  branches-permission.integration.spec.ts           5
  m18-gl.integration.spec.ts                       19  (9 new/rewritten for this review, incl. the
                                                         two-connection FOR SHARE/FOR UPDATE lock test)
```

## Session 2 gaps + Session 3 — M18 GL (done)

### Gap 1 — in-transit location

The seed loaded only 5 locations; `seed/fake_company.yaml` has 6 — `TRANSIT` is entity-level, not tied to
a branch. Fixed:

- `locations.branch_id` is now nullable, but only for `type = 'in_transit'`: a DB **check constraint**
  (`locations_branch_required_unless_in_transit`) rejects a non-transit location with no branch, and a
  **partial unique index** (`locations_one_in_transit_per_entity`, `WHERE type = 'in_transit'`) allows at
  most one in-transit location per legal entity.
- `OrgService.upsertInTransitLocation` is the dedicated, idempotent upsert for it (targets that partial
  index via `targetWhere`); `seed.ts` now loads `entitySeed.in_transit_location`.
- 4 new tests (`test/integration/in-transit-location.integration.spec.ts`): the seed gives 6 locations
  including `TRANSIT` with no branch; a raw insert of a non-transit location with no branch is rejected by
  the check constraint; a second in-transit location for the same entity is rejected by the partial unique
  index; the upsert is idempotent.

### Gap 2 — permissions and a server-side guard

- **`m02-iam`** gains `permissions` (a fixed catalog — `org.read`, `gl.journal.post`, `gl.journal.manual`,
  `inventory.move.post`) and `role_permissions`. `permission-catalog.ts` holds the catalog and sensible
  default grants per seeded role (`system_admin` gets all four; `accountant` gets `org.read` +
  `gl.journal.*`; `storekeeper` gets `org.read` + `inventory.move.post`; everyone else gets `org.read`).
- **`IamService.can(membershipId, tenantId, permissionCode, scope?)`** combines permission + scope +
  validity dates in one decision — the call a route guard makes. `getAccessibleBranchIds`/
  `canAccessBranch` were refactored to share the same active-assignment lookup instead of duplicating the
  validity-date filter.
- **`PermissionGuard` + `@RequirePermission`** (`apps/api/src/auth/`), applied to the new
  `GET /org/branches/:id` (`apps/api/src/http/branches.controller.ts`). Authentication is a **dev-only**
  `X-User-Email`/`X-Tenant-Code` header pair — there is no real login flow yet — and the guard
  **hard-rejects every request with 401 when `NODE_ENV=production`**, so this can never reach a real
  deployment.
- 9 new tests across `test/integration/branches-permission.integration.spec.ts` (HTTP, via `supertest`:
  `mgr_alx` gets 200 for branch ALX and 403 for branch CAI; no headers → 401; unknown identity → 401;
  valid headers still rejected with 401 when `NODE_ENV=production`; `admin` gets 200 for both branches) and
  `test/integration/m02-permissions.integration.spec.ts` (direct `IamService.can()`: a cashier is denied
  `gl.journal.post` but allowed `org.read`; an accountant has both `gl.journal.post` and
  `gl.journal.manual`; a storekeeper has `inventory.move.post` but not `gl.journal.post`; `mgr_alx`'s
  `org.read` is true for ALX and false for CAI; a permission never granted to a role is denied even with a
  matching scope).

### Session 3 — M18 GL: chart of accounts, periods, posting engine

Read `docs/spec/modules/M18.md`, `seed/chart_of_accounts.csv` and `seed/posting_rules.yaml` first, as
instructed. Built the P0 slice the spec calls out as "what gets built first after the platform": the
central posting engine, control accounts, and the idempotency guarantee — plus the chart of accounts and
fiscal periods the engine needs to run at all. **`seed/posting_rules.yaml` was not modified** — only read.

- **`apps/api/src/modules/m18-gl`** (pgSchema `m18_gl`), module folder/schema name exactly as instructed:
  - `accounts` — one chart per legal entity, loaded from `seed/chart_of_accounts.csv` (42 accounts:
    assets/liabilities/equity/revenue/expense, each flagged `is_control` or not, with a currency mode).
  - `periods` — calendar-month fiscal periods per legal entity, `status` open/closed. **M18's own spec
    assigns period status to M25** ("حالة الفترة لـ M25"), which doesn't exist yet; this table is a
    deliberate placeholder documented in the schema comment for M25 to take over once it's built — it
    exists now only because the posting engine needs *some* answer to "is this date's period open?".
  - `journal_entries` / `journal_lines` — one row per posted entry (automatic or manual), with a
    **unique index on `(legal_entity_id, source_type, source_id, event)`** — the idempotency key
    M18-FR-003/CMN-07 require, enforced by the database, not just an application-level check.
  - `journal_lines.amount` uses `numeric` built from `NUMERIC_PRECISION.money` (`packages/shared`), per
    instruction, for every amount column.
- **`posting-rules.ts`**: loads and caches `seed/posting_rules.yaml` once per process — the accountant
  edits that file to change how an event maps to accounts, never this code (D-08 / CLAUDE.md rule #2).
- **`GlService.post(request)`** — the central posting engine (M18-FR-002):
  1. Idempotency pre-check (`getJournalEntryBySource`) returns the existing entry if this
     `(legalEntityId, sourceType, sourceId, event)` was already posted — the **DB unique index is still
     the actual guarantee** under real concurrency; a unique-violation on insert falls back to re-fetching
     and returning the entry that won the race, rather than erroring.
  2. Rejects if the posting date's period doesn't exist or is closed (M18-UAT-002).
  3. Resolves the event's rule from `posting_rules.yaml`, substitutes `{placeholder}` account codes and
     amount fields from the request's payload, applies `side: auto` (positive → debit, negative → credit)
     and `skip_if_zero`.
  4. Rejects if debits ≠ credits, naming the difference (M18-UAT-001).
  5. Resolves every line's account code **before writing anything** — if any account is missing, the
     whole posting fails with no partial entry (M18-UAT-007).
  6. Writes the entry + all lines in one transaction (`runInTransaction`).
- **`GlService.createManualJournalEntry(...)`** — a minimal manual-entry path (no draft/submit/approve
  workflow yet — that's explicitly P1, left for a later session): balance + period checks like `post()`,
  plus the one check that's specific to manual entries — **rejects any line on a control account**
  (M18-FR-008/UAT-005), since that restriction is about *how* an entry was created, not a property of the
  account itself (the engine posts to control accounts like inventory constantly and correctly).
- **Seed**: the chart of accounts is loaded per legal entity (idempotent upsert, re-seeding never changes
  an existing row's `is_control`/etc. by surprise); fiscal periods are seeded as open calendar months for
  `[current year − 1, current year, current year + 1]`, so the seed stays usable without ever needing a
  date update.
- 9 new tests (`test/integration/m18-gl.integration.spec.ts`): chart of accounts has both control and
  non-control accounts; a period exists and is open for today; `sales.delivery.posted` posts a balanced
  entry straight from `posting_rules.yaml`; posting the same document+event twice yields one entry, not
  two; an unbalanced entry is rejected naming the difference; posting into a closed period is rejected;
  a missing account fails the whole posting with no partial entry left behind; a manual entry on a control
  account is rejected; a manual entry on non-control accounts succeeds.

**Deferred, out of this session's asked-for scope** (chart of accounts + periods + posting engine only):
exchange rates/FX revaluation (M18-FR-006/007), the manual-entry draft→submit→approve→posted workflow and
entry reversal (M18-FR-004/005), opening balances (M18-FR-009), the control-account reconciliation report
(M18-FR-010), and an HTTP layer for M18 (no controller yet — `GlService` is called directly, the same way
`IamService`/`OrgService` were before Session 2 added the first guarded route).

### Test results

```
pnpm run lint   → 0 errors, 0 warnings
pnpm run test   → 5/5 packages, all unit tests pass (unchanged from Session 2)
pnpm run build  → all packages OK

pnpm --filter @mizan/api run test:integration (DATABASE_URL -> dockerized postgres) → 7 suites, 32/32 passed:
  transaction-propagation.integration.spec.ts     3
  seed-idempotency.integration.spec.ts            1  (now asserts 6 locations, not 5)
  m02-branch-scope.integration.spec.ts             5
  in-transit-location.integration.spec.ts          4  (gap 1)
  m02-permissions.integration.spec.ts              5  (gap 2)
  branches-permission.integration.spec.ts          5  (gap 2)
  m18-gl.integration.spec.ts                       9  (session 3)
```

## Session 2 follow-ups + M01/M02 (done)

Before Session 2, three small follow-ups from reviewing the Session 1 fixes:

- **A — auto-derive the module registry.** The module-boundary lint rule used to need a manually
  maintained `MIZAN_MODULES` list in `.eslintrc.cjs`. It's now derived automatically:
  `tools/eslint-plugin-mizan-boundaries/lib/discover-modules.js` scans `apps/api/src/modules/` for
  folders matching the naming convention (`mNN-name`, e.g. `m01-org`) and derives each one's pgSchema
  name by replacing dashes with underscores (`m01_org`). A new module is covered as soon as its folder
  exists — nothing to edit in `.eslintrc.cjs`. 6 new tests cover the derivation (matching folders, ignoring
  non-matching ones and files, sorting, a missing directory).
- **B — forbid `db/client` inside a module.** New rule `no-db-client-in-modules`: a file under
  `apps/api/src/modules/**` may not import `db/client` (`getDb`) directly — only `currentDb()`/
  `runInTransaction` from `db/context`, so a module's data access always joins whatever transaction the
  caller started (CMN-07). 8 new tests.
- **C — documented in CLAUDE.md (rule #13):** never catch an error inside `runInTransaction` and
  continue. A nested `runInTransaction` call joins the OUTER transaction — there's no savepoint — so
  swallowing an inner error and carrying on can leave the outer transaction in a state Postgres has
  already half-aborted. Let every error inside `runInTransaction` propagate.

Then Session 2 itself, per `PROMPTS.md`: a minimal, real slice of **M01** (Tenant → LegalEntity → Branch →
Location) and **M02** (Identity → Membership → Role → RoleAssignment with scope + validity dates), named
per the convention above:

- **`apps/api/src/modules/m01-org`** (pgSchema `m01_org`): `tenants`, `legal_entities`, `branches`,
  `locations` tables, each carrying `tenant_id`/`legal_entity_id`/`branch_id` as CLAUDE.md rule #8
  requires. `OrgService` (its only public surface, via `index.ts`) upserts each of these idempotently
  (natural-key unique constraints + `onConflictDoUpdate`) and exposes `listBranchIdsForLegalEntity` /
  `getBranchIdForLocation`, the two lookups M02 needs to expand a legal-entity- or location-scoped role
  assignment down to the branches it covers — without M02 ever touching M01's schema directly.
- **`apps/api/src/modules/m02-iam`** (pgSchema `m02_iam`): `identities` (global, by email — the same
  person can belong to more than one tenant), `memberships` (an identity's membership in one tenant),
  `roles`, `role_assignments` (membership + role + `scope_type` ∈ {tenant, legal_entity, branch, location}
  + `scope_id` + validity dates). `tenant_id`/`scope_id` here are *logical* references to m01-org's rows,
  validated in application code, not DB foreign keys — a cross-schema FK would couple the two modules'
  migrations together, defeating "one schema per module". `IamService.getAccessibleBranchIds` /
  `canAccessBranch` resolve a membership's currently-active assignments to the set of branches it can
  reach (expanding legal_entity/location scopes via `OrgService`, imported only through `m01-org`'s
  barrel) — this is the function a route guard will call once there's an HTTP layer.
- **Seed loader** (`apps/api/src/db/seed.ts`, `pnpm --filter @mizan/api run db:seed`): loads
  `seed/fake_company.yaml` — the *fictional* test company, never real customer data — into both modules.
  Every write is a natural-key upsert, so running it twice produces the same rows, not duplicates (proven
  by `test/integration/seed-idempotency.integration.spec.ts`, and by actually running
  `pnpm --filter @mizan/api run db:seed` twice against the Dockerized Postgres — row counts were identical
  both times: 1 tenant, 2 branches, 5 locations, 6 identities, 7 role assignments).
- **First real migration**: `apps/api/drizzle/migrations/0000_quiet_human_fly.sql`, generated by
  `drizzle-kit generate` once these two modules' `db/schema.ts` existed — replacing the empty placeholder
  journal from Session 1. Verified against a completely fresh Docker volume: the `migrate` service applies
  it and exits 0, `api`/`worker` start only after.
- **Integration tests also now auto-apply migrations**: `jest-integration.config.js` gained a
  `globalSetup` that runs the Drizzle migrator once before the suite (idempotent — safe to run on a
  schema that's already up to date), so `test:integration` never runs against a stale or missing schema,
  locally or in CI. It also sets `maxWorkers: 1` — these tests share one real Postgres and some of them
  `TRUNCATE` whole tables, which raced against each other's inserts when Jest ran spec files in parallel.

### The acceptance test: ALX branch manager cannot read CAI data

`test/integration/m02-branch-scope.integration.spec.ts` seeds the real fixture company, then proves:

- `mgr_alx` (role `branch_manager`, scoped to branch `ALX`) **cannot** access branch `CAI` — composed with
  `OrgService.getBranchById`, the attempt returns `null` (what a 404 route guard would do) — but **can**
  access `ALX`.
- `admin` (`system_admin`, no scope → tenant-wide) can access both.
- `sales_cai` (scoped to branch `CAI`) can access `CAI` but not `ALX`.
- `storekeeper` (scoped to two *locations* inside CAI) resolves up to branch `CAI` only, not `ALX` —
  proving the location→branch expansion in `IamService.getAccessibleBranchIds`.
- `accountant` (scoped to the whole legal entity `NILE-01`) can access every branch under it (`CAI` and
  `ALX`) — proving the legal_entity→branch expansion.

### Test results

```
pnpm run lint   → 0 errors, 0 warnings
pnpm run test   → 5/5 packages, all unit tests pass:
  tools/eslint-plugin-mizan-boundaries   31 passed (+14 for discover-modules / no-db-client-in-modules)
  packages/shared                        14 passed
  apps/web                                 3 passed
  apps/worker                              2 passed
  apps/api                                 5 passed
pnpm run build  → all 4 packages OK

docker compose down -v && docker compose up -d --build   → fresh volume, migrate exits 0
  ("Migrations applied."), postgres healthy, api + worker start after migrate
curl localhost:3000/health   → {"status":"ok"}

pnpm --filter @mizan/api run test:integration (DATABASE_URL -> dockerized postgres) → 3 suites, 9/9 passed:
  transaction-propagation.integration.spec.ts     (3 — unchanged from the Session 1 review fixes)
  seed-idempotency.integration.spec.ts            (1 — same rows whether run once or twice)
  m02-branch-scope.integration.spec.ts             (5 — ALX/CAI + admin/sales_cai/storekeeper/accountant scopes)

pnpm --filter @mizan/api run db:seed, run twice against the dockerized Postgres → same row counts both
times (1 tenant, 2 branches, 5 locations, 6 identities, 7 role_assignments) — no duplicates.
```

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

### Next session — done in Session 2, see the top of this file

M01 + M02's minimal slice, the seed loader, and the ALX/CAI authorization-scope test are now built —
see "Session 2 follow-ups + M01/M02" above. What Session 2 did NOT build, left for later sessions as
each module's own slice grows: M01's fiscal calendar/numbering series, M02's field-level permissions,
PIN/POS credentials, SoD rules, API clients, and any HTTP layer (NestJS controllers/guards) — the
guard Session 3+ needs is `IamService.canAccessBranch`, already built and tested here.

### Open questions / things to confirm with you

- None blocking the next session. Reminder for later: the chart of accounts (`seed/chart_of_accounts.csv`) is
  still a draft pending the accountant's review, and D-04/D-08/D-10 remain working assumptions we're
  building on, kept config-driven per your instruction.
