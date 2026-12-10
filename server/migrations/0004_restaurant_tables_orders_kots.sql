-- Restaurant Phase 1A: tables, open orders, order items and immutable KOT snapshots.
-- Keep this migration and database/schema.sql in sync. All DDL is additive and rerunnable.

create unique index if not exists ux_stores_org_id
  on stores(organization_id,id);
create unique index if not exists ux_products_org_id
  on products(organization_id,id);
create unique index if not exists ux_invoices_org_id_restaurant
  on invoices(organization_id,id);
create unique index if not exists ux_invoices_org_id
  on invoices(organization_id,id);

create table if not exists restaurant_tables(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  store_id uuid not null,
  table_number text not null,
  capacity integer not null default 2 check(capacity between 1 and 100),
  area text not null default 'Main',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  version integer not null default 1 check(version > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id,id),
  unique(organization_id,store_id,table_number),
  unique(organization_id,store_id,id),
  foreign key(organization_id,store_id)
    references stores(organization_id,id) on delete restrict,
  foreign key(organization_id,created_by)
    references organization_users(organization_id,user_id) on delete restrict
);

create index if not exists idx_restaurant_tables_org_store_active
  on restaurant_tables(organization_id,store_id,is_active,sort_order);

create table if not exists restaurant_orders(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  store_id uuid not null,
  table_id uuid not null,
  customer_id uuid,
  status text not null default 'open'
    check(status in ('open','billed','closed','cancelled')),
  invoice_id uuid,
  billed_at timestamptz,
  closed_at timestamptz,
  version integer not null default 1 check(version > 0),
  idempotency_key text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id,id),
  foreign key(organization_id,store_id,table_id)
    references restaurant_tables(organization_id,store_id,id) on delete restrict,
  foreign key(organization_id,customer_id)
    references customers(organization_id,id) on delete restrict,
  foreign key(organization_id,invoice_id)
    references invoices(organization_id,id) on delete restrict,
  foreign key(organization_id,created_by)
    references organization_users(organization_id,user_id) on delete restrict
);

create unique index if not exists ux_restaurant_orders_active_table
  on restaurant_orders(organization_id,table_id)
  where status in ('open','billed');
create unique index if not exists ux_restaurant_orders_idempotency
  on restaurant_orders(organization_id,idempotency_key)
  where idempotency_key is not null;
create index if not exists idx_restaurant_orders_org_status
  on restaurant_orders(organization_id,status,created_at desc);

create table if not exists restaurant_order_items(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  order_id uuid not null,
  product_id uuid not null,
  product_name_snapshot text not null,
  unit_price_snapshot numeric(19,4) not null check(unit_price_snapshot >= 0),
  quantity numeric(19,4) not null check(quantity > 0),
  sent_quantity numeric(19,4) not null default 0 check(sent_quantity >= 0),
  cancelled_quantity numeric(19,4) not null default 0 check(cancelled_quantity >= 0),
  note text,
  version integer not null default 1 check(version > 0),
  idempotency_key text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id,id),
  check(sent_quantity <= quantity),
  check(cancelled_quantity <= sent_quantity),
  foreign key(organization_id,order_id)
    references restaurant_orders(organization_id,id) on delete cascade,
  foreign key(organization_id,product_id)
    references products(organization_id,id) on delete restrict,
  foreign key(organization_id,created_by)
    references organization_users(organization_id,user_id) on delete restrict
);

create unique index if not exists ux_restaurant_order_items_idempotency
  on restaurant_order_items(organization_id,idempotency_key)
  where idempotency_key is not null;
create index if not exists idx_restaurant_order_items_order
  on restaurant_order_items(organization_id,order_id,created_at);

create table if not exists restaurant_kots(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  order_id uuid not null,
  table_id uuid not null,
  kot_number integer not null check(kot_number > 0),
  kot_type text not null default 'items'
    check(kot_type in ('items','cancellation')),
  snapshot jsonb not null,
  idempotency_key text not null,
  version integer not null default 1 check(version > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique(organization_id,id),
  unique(organization_id,order_id,kot_number),
  foreign key(organization_id,order_id)
    references restaurant_orders(organization_id,id) on delete cascade,
  foreign key(organization_id,table_id)
    references restaurant_tables(organization_id,id) on delete restrict,
  foreign key(organization_id,created_by)
    references organization_users(organization_id,user_id) on delete restrict
);

create unique index if not exists ux_restaurant_kots_idempotency
  on restaurant_kots(organization_id,idempotency_key);
create index if not exists idx_restaurant_kots_order
  on restaurant_kots(organization_id,order_id,kot_number);
