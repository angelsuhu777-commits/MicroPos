create unique index if not exists ux_suppliers_org_id on suppliers(organization_id,id);
create unique index if not exists ux_suppliers_purchases_org_id_supplier on suppliers_purchases(organization_id,id,supplier_id);

create table if not exists supplier_payments(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 supplier_id uuid not null, purchase_id uuid, amount numeric(19,4) not null check(amount>0),
 payment_date date not null, method text not null, reference text, idempotency_key text not null,
 created_by uuid references users(id), created_at timestamptz not null default now(),
 foreign key(organization_id,supplier_id) references suppliers(organization_id,id),
 foreign key(organization_id,purchase_id,supplier_id) references suppliers_purchases(organization_id,id,supplier_id)
);

create unique index if not exists ux_supplier_payments_idempotency on supplier_payments(organization_id,idempotency_key);
create index if not exists idx_supplier_payments_org_supplier_date on supplier_payments(organization_id,supplier_id,payment_date);
create index if not exists idx_supplier_payments_org_purchase on supplier_payments(organization_id,purchase_id);
