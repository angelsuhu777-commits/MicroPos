# Puravigal POS — Implementation Tracker

Last updated: 2026-12-09. Current branch scope: organization-level Business Mode on `feature/business-mode`.

## Customer and supplier ledgers — branch delivery
- [x] Exact four-decimal ledger calculations and chronological running balances.
- [x] Customer ledger includes opening balance, financially issued invoices, existing invoice payments, separate customer payments, completed returns and refunds.
- [x] Draft and cancelled invoices are excluded from customer ledger balances.
- [x] Customer ledger/payment authorization follows existing staff module grants (`customers` or `finance`); owners are always allowed.
- [x] Supplier ledger and supplier payment routes remain owner-only.
- [x] Additive `customer_payments` schema and `0002_create_customer_payments.sql`, with organization-scoped composite foreign keys and organization-scoped idempotency.
- [x] Customer payment API supports invoice-linked partial payments and unallocated advances; invoice overpayments are rejected.
- [x] People screen includes customer and supplier ledger/payment actions.
- [x] Initial purchase payment above total is rejected by API and blocked by purchase form and CSV import validation.
- [x] Unit tests added for customer partial payments, advances, idempotency, over-invoice rejection, cross-organization rejection, draft/cancelled exclusion and permission decisions.
- [x] Migration discovery tests include both additive migration files; these tests do not execute SQL.

## Explicit follow-ups (not included in this branch)
- [ ] Ledger pagination and date-range filters.
- [ ] Payment void/reversal and associated audit/reconciliation workflow.
- [ ] Real-PostgreSQL integration tests for constraints, transaction rollback, concurrent payments and tenant isolation.

## Existing foundation
- [x] React/Vite workspace and transactional sales, purchase, return, inventory and audit foundations.
- [~] Staff role/module permission foundations exist; a full authorization matrix remains.
- [~] Application organization scoping exists; database row-level security and broader production security hardening remain.
- [~] Tax jurisdiction rules/provider integrations, complete reports, offline reconciliation, backup/recovery and end-to-end QA remain.

## External-provider boundary
Live integrations require real accounts, credentials, contracts or infrastructure: social OAuth, WhatsApp, SMS/email, payment acquirer, India GST/e-invoice/GSP, UAE ASP/Peppol and production database/cloud services.

## Definition of complete
A module is complete only when UI, API, persistence, authorization, validation, empty/loading/error/success states, edge cases, audit/data integrity, automated tests and responsive QA are verified. Unit tests do not replace PostgreSQL integration or production-readiness checks.


## Business Mode — `feature/business-mode`

- [x] Organization-level `organizations.business_mode`; no store-level override.
- [x] Allowed values are `retail` and `restaurant`; existing and new organizations default to `retail`.
- [x] Additive, re-runnable `0003_add_business_mode.sql` with a guarded named CHECK constraint.
- [x] Owner-only `PATCH /api/business-mode`, session-scoped organization ID, row lock, transaction and audit log.
- [x] Business mode returned from `/api/me`, SSO exchange and `/api/settings`; it is not embedded in JWT claims.
- [x] Frontend module visibility intersects the mode map with the existing role/permission access.
- [x] Owner Settings card and explicit confirmation before a mode change; organization context refreshes after success.
- [x] Unit tests added for defaults, owner authorization, invalid and cross-organization payloads, module visibility and migration version 3.
- [ ] Tests not run in this implementation session.
- [ ] Migration execution and database validation remain separate, explicitly approved work.

Restaurant-specific screens, table management, KOT, restaurant billing and order workflows are not included. Retail and Restaurant currently expose the same existing module set.
