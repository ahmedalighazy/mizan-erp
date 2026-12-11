# برومتات جلسات Mizan ERP — المرحلة P0

جلسة واحدة = هدف واحد. انسخ البرومت كما هو في Claude Code.
في آخر كل جلسة: شغّل الاختبارات بنفسك، واقرا PROGRESS.md، وابعت لـ Claude في الشات (claude.ai) أي حاجة مش فاهمها.

---

## الجلسة 1 — هيكل المشروع

```
Read CLAUDE.md and README.md. Do not build any business module yet.

Goal: project skeleton for Mizan ERP.
- Monorepo with: apps/api (NestJS), apps/worker (NestJS standalone), apps/web (React + Vite + TypeScript, empty RTL shell with Arabic/English toggle), packages/shared (types).
- docker-compose.yml with PostgreSQL and the api. One command to start: `docker compose up`.
- Database migrations tool set up (pick one and explain why in one paragraph).
- Testing set up for the api (unit + integration against a real PostgreSQL in Docker).
- A lint rule that forbids importing another module's database entities or repositories (module boundaries). Add a tiny example that proves the rule fails when broken.
- Money type: a shared Decimal helper (no JS floats for money). Add tests: 0.1 + 0.2 must equal 0.3 exactly; rounding to 2 decimals half-up.
- CI file (GitHub Actions) that runs lint + tests.
- Create PROGRESS.md.

Done when: `docker compose up` works, all tests pass, and PROGRESS.md lists what was done and the next session goal.
Explain to me in simple terms how to run it on my machine.
```

---

## الجلسة 2 — الشركات والفروع والمستخدمين (أساسي)

```
Read CLAUDE.md, docs/spec/modules/M01.md, docs/spec/modules/M02.md and the CMN rules in docs/spec/00-overview-decisions-matrix-cmn.md.

Goal: minimal M01 + M02 needed by later modules. Not the full modules.
- M01: Tenant → LegalEntity → Branch → Location (types: warehouse, damaged, pos, in_transit). Each LegalEntity has functional currency and fiscal year start.
- M02: User, Role, Permission, RoleAssignment with scope (entity / branch / location) and validity dates. Server-side guard that checks permission + scope on every request.
- Seed loader that reads seed/fake_company.yaml (entities, branches, locations, users) — idempotent: running it twice creates nothing new.
- Tests: a branch manager of ALX cannot read CAI data (M02 acceptance); running the seed twice gives the same counts.

Done when: tests pass and PROGRESS.md is updated. Do not add UI screens yet except a simple login if needed.
```

---

## الجلسة 3 — دليل الحسابات والفترات ومحرك القيود

```
Read CLAUDE.md, docs/spec/modules/M18.md, seed/chart_of_accounts.csv, seed/posting_rules.yaml.

Goal: M18 core — the most important piece of the system.
- Chart of accounts per legal entity loaded from seed/chart_of_accounts.csv (is_control flag respected).
- Fiscal periods with status: open / soft_closed / closed.
- JournalEntry + JournalLine (account, debit, credit, currency, amount_in_currency, fx_rate, functional amount, dimensions: branch, cost_center, party, shipment).
- Posting engine: receives an event {source_type, source_id, event, payload}, loads the rule from posting_rules.yaml, builds lines, rejects if unbalanced, writes the entry. Supports `side: auto`, `skip_if_zero`, and placeholders like {bank_account}.
- Idempotency: unique (source_type, source_id, event). Posting the same event twice returns the existing entry.
- Manual journal service that rejects any line on a control account.
- Posting into a closed period is rejected.
- Tests: every rule in posting_rules.yaml with sample payloads; duplicate event; unbalanced rule; control account; closed period.

Done when: tests pass and PROGRESS.md is updated. Ask me before changing posting_rules.yaml.
```

---

## الجلسة 4 — دفتر المخزون والمتوسط المرجح

```
Read CLAUDE.md, docs/spec/modules/M15.md (only items/UoM basics), docs/spec/modules/M16.md, and the costing parts of docs/spec/30-flows-and-ownership.md (flows 3, 4, 5, 10).

Goal: M15 minimal items + M16 stock ledger with moving weighted average per legal entity (D-04).
- Item (code, name_ar, name_en, uom). Load items from seed/fake_company.yaml.
- StockMove: append-only, with source reference (doc type, id, line), qty, unit cost, location.
- StockBalance per (location, item) and ItemCost per (legal_entity, item) updated in the SAME transaction as the move, with row locks in a fixed order.
- Receipt raises the average; issue uses the current average; transfer keeps cost; negative stock allowed only in locations with allow_negative=true.
- Cost adjustment that splits an amount between on-hand stock and already-sold quantity (needed for landed cost): returns {on_hand_share, sold_share}.
- Nightly-style check function: balances = sum of moves; valuation = GL account 1301.
- Tests including: receive 1,000 @ 960 → avg 960; issue 200; adjust +140,000 → on_hand_share 112,000, sold_share 28,000, avg 1,100.

Done when: tests pass and PROGRESS.md is updated.
```

---

## الجلسة 5 — مشغّل السيناريوهات و FLOW-10

```
Read CLAUDE.md, test/scenarios/acceptance_flows.yaml and docs/spec/30-flows-and-ownership.md (flow 10).

Goal: a scenario runner + make FLOW-10 pass end to end.
- A test runner that reads acceptance_flows.yaml, resets the database, loads the seed, executes steps through the real services (not by writing to tables directly), then checks every item under `expect` and `invariants`.
- Implement only the minimal services FLOW-10 needs: FX rates, purchase order, goods receipt, supplier invoice (USD), sales invoice (local + export USD), import VAT, landed cost (by quantity), supplier payment and customer receipt with realized FX.
- Each service emits posting events to the M18 engine and stock moves to M16 in one transaction.
- Other scenarios may stay skipped for now.

Rule: do NOT change any expected number in the YAML. If a number looks wrong, stop and explain.
Done when: FLOW-10 passes, and PROGRESS.md lists which scenarios are next.
```

---

## الجلسات التالية (بعد ما FLOW-10 ينجح)

6. FLOW-04 — مطابقة ثلاثية وفرق السعر.
7. FLOW-03 — أمر بيع وتسليم جزئي وإشعار دائن.
8. FLOW-05 — تحويلات وقيد النقل.
9. FLOW-09 — مطابقة البنك وإقفال الفترة.
10. FLOW-OPEN — الأرصدة الافتتاحية والحساب الوسيط.
11. M03 موافقات أساسية + سجل المراجعة.
12. التنصيب والنسخ الاحتياطي والاستعادة (Docker Compose للعميل).

كل واحدة بنفس الشكل: "Read CLAUDE.md and <spec files>. Goal: make FLOW-xx pass. Do not change expected numbers."
