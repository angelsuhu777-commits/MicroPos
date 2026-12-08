create unique index if not exists ux_customers_org_id on customers(organization_id,id);
create unique index if not exists ux_invoices_org_id_customer on invoices(organization_id,id,customer_id);

create table if not exists customer_payments(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 customer_id uuid not null, invoice_id uuid, amount numeric(19,4) not null check(amount>0),
 payment_date date not null, method text not null, reference text, idempotency_key text not null,
 created_by uuid references users(id), created_at timestamptz not null default now(),
 foreign key(organization_id,customer_id) references customers(organization_id,id),
 foreign key(organization_id,invoice_id,customer_id) references invoices(organization_id,id,customer_id)
);
create unique index if not exists ux_customer_payments_idempotency on customer_payments(organization_id,idempotency_key);
create index if not exists idx_customer_payments_org_customer_date on customer_payments(organization_id,customer_id,payment_date);
create index if not exists idx_customer_payments_org_invoice on customer_payments(organization_id,invoice_id);
