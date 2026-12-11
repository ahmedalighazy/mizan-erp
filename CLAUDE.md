# Mizan ERP — Project Context for Claude

Full spec (Arabic) is in `docs/spec/`:
- `00-overview-decisions-matrix-cmn.md` — verdict, approved decisions, 32-module matrix, shared rules CMN-01..CMN-20
- `modules/M01.md` … `modules/M32.md` — one file per module: purpose, users, screens, workflow, ownership, rules, FR and UAT tables
- `30-flows-and-ownership.md` — 10 end-to-end flows with journal entries + ownership decisions
- `40-architecture.md` — architecture, transactions, idempotency, POS offline, security targets
- `50-roadmap-effort-pricing-decisions.md` — phases, decision log D-01..D-18

Before building a module, read its file in `docs/spec/modules/` and the CMN rules. Requirement IDs look like M16-FR-003, tests like M16-UAT-002. Reference them in code comments and test names.

## Product
- Mizan ERP: commercial ERP, licensed (no source handover, D-14), private deployment per customer via Docker Compose (D-01).
- Country: Egypt first (D-02). Arabic + English, RTL from day one.
- Pilot customer: import / wholesale / export company (D-09). Retail POS comes later (P1b).
- Developer: one person (the founder) working with Claude (D-15). Keep things simple.

## Stack
- Backend: NestJS (TypeScript), modular monolith. One NestJS module per M-module.
- DB: single PostgreSQL. One schema per module. Money = numeric, never float (see rule #12 for exact scales).
- Background jobs: separate worker process, PostgreSQL-backed queue (pg-boss or Graphile Worker). No Redis.
- Web: React + TypeScript. POS later: same web UI in a desktop shell (Tauri or Electron, D-07) + SQLite.
- No Flutter before P4.

## Non-negotiable rules
1. A module never reads or writes another module's tables. Call its public service. Enforce with a lint rule in CI.
2. Only the posting engine in M18 writes journal entries (D-08). Modules emit posting events; `seed/posting_rules.yaml` maps events to accounts.
3. Document status change + stock moves + journal entry + outbox event = ONE database transaction (CMN-07).
4. Idempotency everywhere: unique (source_type, source_id, event) for postings; (device_id, receipt_uuid) for POS sync; Idempotency-Key for API writes.
5. Stock ledger and audit log are append-only. Balances are caches rebuilt from moves and checked nightly.
6. Control accounts (`is_control=true` in `seed/chart_of_accounts.csv`) reject manual journals.
7. Inventory costing: moving weighted average per legal entity (D-04, pending accountant sign-off).
8. Every record carries tenant_id, legal_entity_id, branch_id where relevant. Authorization is checked on the server.
9. Documents snapshot party, price, tax and FX rate at posting.
10. Never call external systems (ETA, banks) inside a DB transaction. The worker does it after commit.
11. No tax rates, payroll rates or legal deadlines hard-coded. They are effective-dated configuration marked "needs local validation".
12. Numeric column precision (see `@mizan/shared`'s `NUMERIC_PRECISION`): money columns are `numeric(19,4)`, quantities and unit costs are `numeric(19,6)`, FX rates are `numeric(19,8)`. Round a money value to 2 decimals (half-up) only at a document's or report's printed TOTAL line (`roundForDocumentTotal`) — never inside the ledger (JournalLine, StockMove, ItemCost) before posting it, or repeated postings drift.
13. Never catch an error inside `runInTransaction` and continue (`apps/api/src/db/context.ts`). A nested `runInTransaction` call joins the OUTER transaction — there is no savepoint — so catching an error from the inner work and carrying on leaves the outer transaction holding a write that looks fine in application code but that Postgres may already be treating as part of a failed statement. Let every error inside `runInTransaction` propagate, so the outermost call's transaction rolls back everything, including the writes made before the error.

## Phases
P0 platform → P1 import/wholesale/export (smallest sellable) → P1b POS → P2 → P3 HR/payroll → P4 enterprise.

## Starter data
- `seed/chart_of_accounts.csv` — temporary chart of accounts (replace with the accountant's).
- `seed/posting_rules.yaml` — temporary posting rules, status: draft.
- `seed/fake_company.yaml` — fictional test company "شركة النيل للاستيراد والتجارة". All data invented.
- `test/scenarios/acceptance_flows.yaml` — 8 acceptance scenarios with hand-computed expected numbers. FLOW-10 is the first target.

## Working agreement
- Each session has one small goal. Finish with passing tests and update `PROGRESS.md`: done, next, open questions.
- Never weaken or change an expected number in `test/scenarios/` to make a test pass. If you think a number is wrong, stop and explain why.
- Ask before changing a decision listed in the decision log (D-xx).
- Pending decisions to confirm before relying on them: D-04, D-08, D-10.
