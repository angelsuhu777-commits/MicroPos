-- Restaurant Phase 1B: idempotent generic payments for invoice settlement.
-- Safe to apply repeatedly; non-null keys are unique within each organization.
alter table payments add column if not exists idempotency_key text;
create unique index if not exists ux_payments_org_idempotency
  on payments(organization_id,idempotency_key)
  where idempotency_key is not null;
