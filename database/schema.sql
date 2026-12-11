-- Puravigal POS production-oriented PostgreSQL foundation.
-- India-first, UAE-ready, globally extensible.
create extension if not exists pgcrypto;

create table if not exists organizations(
 id uuid primary key default gen_random_uuid(), name text not null, legal_name text,
 country_code char(2) not null default 'IN', currency_code char(3) not null default 'INR',
 gst_enabled boolean not null default false,
 timezone text not null default 'Asia/Kolkata', locale text not null default 'en-IN',
 tax_registration_number text, tax_registration_type text, address jsonb not null default '{}'::jsonb,
 business_mode text not null default 'retail',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint organizations_business_mode_check check (business_mode in ('retail','restaurant'))
);
create table if not exists stores(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 name text not null, code text, address jsonb not null default '{}'::jsonb, is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(organization_id,code)
);
create table if not exists users(
 id uuid primary key default gen_random_uuid(), email text not null unique, password_hash text,
 display_name text not null, phone text, is_verified boolean not null default false,
 is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists password_reset_otps(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references users(id) on delete cascade,
 otp_hash text not null,
 expires_at timestamptz not null,
 attempts smallint not null default 0,
 consumed_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists idx_password_reset_otps_user_created on password_reset_otps(user_id,created_at desc);
create index if not exists idx_password_reset_otps_expires on password_reset_otps(expires_at);
create table if not exists sessions(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade,
 token_hash text not null unique, expires_at timestamptz not null, revoked_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists organization_users(
 organization_id uuid not null references organizations(id) on delete cascade,
 user_id uuid not null references users(id) on delete cascade,
 role text not null default 'staff' check(role in('owner','admin','manager','cashier','inventory')),
 permissions jsonb not null default '["billing","customers","inventory"]'::jsonb,
 created_at timestamptz not null default now(), primary key(organization_id,user_id)
);
create table if not exists role_permissions(
 role text not null, permission text not null, primary key(role,permission)
);
create table if not exists business_settings(
 organization_id uuid primary key references organizations(id) on delete cascade,
 invoice_prefix text not null default 'INV', invoice_next bigint not null default 1,
 tax_mode text not null default 'exclusive', negative_stock_allowed boolean not null default false,
 default_payment_method text not null default 'cash', receipt_width text not null default '80mm',
 updated_at timestamptz not null default now()
);
create table if not exists categories(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 name text not null, is_active boolean not null default true, created_at timestamptz not null default now(),
 unique(organization_id,name)
);
create table if not exists brands(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 name text not null, is_active boolean not null default true, unique(organization_id,name)
);
create table if not exists units(
 id uuid primary key default gen_random_uuid(), organization_id uuid references organizations(id) on delete cascade,
 code text not null, name text not null, decimals smallint not null default 0 check(decimals between 0 and 6),
 unique(organization_id,code)
);
create table if not exists tax_profiles(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 name text not null, country_code char(2) not null, tax_code text, rate numeric(9,4) not null default 0,
 components jsonb not null default '[]'::jsonb, effective_from date, effective_to date,
 is_zero_rated boolean not null default false, is_exempt boolean not null default false,
 unique(organization_id,name)
);
create table if not exists products(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 category_id uuid references categories(id), brand_id uuid references brands(id), unit_id uuid references units(id),
 name text not null, sku text, barcode text, description text,
 purchase_price numeric(19,4) not null default 0 check(purchase_price>=0),
 selling_price numeric(19,4) not null default 0 check(selling_price>=0), currency_code char(3) not null default 'INR',
 tax_profile_id uuid references tax_profiles(id), hsn_sac text, min_stock numeric(19,4) not null default 0,
 stock_tracking boolean not null default true, image_url text, is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(organization_id,sku), unique(organization_id,barcode)
);
create table if not exists customers(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 name text not null, phone text, email text, tax_id text, address jsonb not null default '{}'::jsonb,
 notes text, credit_limit numeric(19,4) not null default 0, opening_balance numeric(19,4) not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists customers_org_email_unique on customers(organization_id, lower(trim(email))) where email is not null and trim(email) <> '';
create unique index if not exists ux_customers_org_id on customers(organization_id,id);

create table if not exists suppliers(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 name text not null, phone text, email text, tax_id text, address jsonb not null default '{}'::jsonb,
 notes text, opening_balance numeric(19,4) not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists ux_suppliers_org_id on suppliers(organization_id,id);
create table if not exists invoices(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 store_id uuid not null references stores(id), customer_id uuid references customers(id),
 invoice_number text not null, status text not null default 'draft' check(status in('draft','issued','partially_paid','paid','cancelled','refunded')),
 invoice_type text not null default 'tax_invoice', currency_code char(3) not null,
 subtotal numeric(19,4) not null default 0, discount_total numeric(19,4) not null default 0,
 restaurant_discount_type text not null default 'fixed' check(restaurant_discount_type in('fixed','percent')),
 restaurant_discount_value numeric(19,4) not null default 0 check(restaurant_discount_value>=0),
 restaurant_discount_reason text,
 taxable_total numeric(19,4) not null default 0, tax_total numeric(19,4) not null default 0,
 grand_total numeric(19,4) not null default 0, paid_total numeric(19,4) not null default 0,
 tax_snapshot jsonb not null default '{}'::jsonb, buyer_snapshot jsonb not null default '{}'::jsonb,
 seller_snapshot jsonb not null default '{}'::jsonb, created_by uuid references users(id),
 idempotency_key text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(organization_id,store_id,invoice_number), unique(organization_id,idempotency_key)
);
create unique index if not exists ux_invoices_org_id_customer on invoices(organization_id,id,customer_id);
create table if not exists invoice_items(
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null references invoices(id) on delete restrict,
 product_id uuid references products(id), description text not null, quantity numeric(19,4) not null check(quantity>0),
 unit_price numeric(19,4) not null check(unit_price>=0), discount_amount numeric(19,4) not null default 0,
 taxable_amount numeric(19,4) not null default 0, tax_rate numeric(9,4) not null default 0,
 tax_amount numeric(19,4) not null default 0, line_total numeric(19,4) not null
);
create table if not exists payments(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 invoice_id uuid references invoices(id), method text not null, amount numeric(19,4) not null check(amount>0),
 currency_code char(3) not null, status text not null default 'paid',
 reference text, metadata jsonb not null default '{}'::jsonb, created_by uuid references users(id), created_at timestamptz not null default now()
);
alter table payments add column if not exists idempotency_key text;
create unique index if not exists ux_payments_org_idempotency
  on payments(organization_id,idempotency_key)
  where idempotency_key is not null;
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
create table if not exists stock_balances(
 organization_id uuid not null references organizations(id) on delete cascade,
 store_id uuid not null references stores(id) on delete cascade,
 product_id uuid not null references products(id) on delete cascade,
 quantity numeric(19,4) not null default 0, updated_at timestamptz not null default now(),
 primary key(organization_id,store_id,product_id)
);
create table if not exists stock_movements(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 store_id uuid not null references stores(id), product_id uuid not null references products(id),
 movement_type text not null check(movement_type in('opening','purchase','sale','sale_return','purchase_return','damage','adjustment','transfer_in','transfer_out')),
 quantity numeric(19,4) not null, unit_cost numeric(19,4) not null default 0, reference_type text,
 reference_id uuid, reason text, created_by uuid references users(id), created_at timestamptz not null default now(),
 idempotency_key text
);
create table if not exists suppliers_purchases(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 store_id uuid not null references stores(id), supplier_id uuid references suppliers(id),
 purchase_number text not null, status text not null default 'received',
 currency_code char(3) not null, subtotal numeric(19,4) not null default 0,
 tax_total numeric(19,4) not null default 0, total numeric(19,4) not null default 0,
 paid_total numeric(19,4) not null default 0, created_by uuid references users(id),
 created_at timestamptz not null default now(), unique(organization_id,store_id,purchase_number)
);
create unique index if not exists ux_suppliers_purchases_org_id_supplier on suppliers_purchases(organization_id,id,supplier_id);
create table if not exists supplier_payments(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 supplier_id uuid not null, purchase_id uuid, amount numeric(19,4) not null check(amount>0),
 payment_date date not null, method text not null, reference text, idempotency_key text not null,
 created_by uuid references users(id), created_at timestamptz not null default now(),
 foreign key(organization_id,supplier_id) references suppliers(organization_id,id),
 foreign key(organization_id,purchase_id,supplier_id) references suppliers_purchases(organization_id,id,supplier_id)
);
create table if not exists purchase_items(
 id uuid primary key default gen_random_uuid(), purchase_id uuid not null references suppliers_purchases(id) on delete restrict,
 product_id uuid not null references products(id), quantity numeric(19,4) not null check(quantity>0),
 unit_cost numeric(19,4) not null check(unit_cost>=0), tax_amount numeric(19,4) not null default 0,
 line_total numeric(19,4) not null
);
create table if not exists returns(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 store_id uuid not null references stores(id), invoice_id uuid references invoices(id),
 customer_id uuid references customers(id), return_number text not null, status text not null default 'completed',
 reason text, total numeric(19,4) not null default 0, created_by uuid references users(id), created_at timestamptz not null default now(),
 unique(organization_id,store_id,return_number)
);
create table if not exists return_items(
 id uuid primary key default gen_random_uuid(), return_id uuid not null references returns(id) on delete restrict,
 invoice_item_id uuid references invoice_items(id), product_id uuid references products(id),
 quantity numeric(19,4) not null check(quantity>0), refund_amount numeric(19,4) not null default 0
);
create table if not exists refund_transactions(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 return_id uuid references returns(id), payment_id uuid references payments(id), method text not null,
 amount numeric(19,4) not null check(amount>0), status text not null default 'completed',
 reference text, created_at timestamptz not null default now()
);
create table if not exists invoice_deliveries(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 invoice_id uuid not null references invoices(id), channel text not null check(channel in('print','whatsapp','email','sms','share')),
 status text not null default 'queued', destination text, provider_reference text, error_message text,
 attempts int not null default 0, next_retry_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists plans(
 id uuid primary key default gen_random_uuid(), code text unique not null, name text not null, price numeric(19,4) not null default 0,
 currency_code char(3) not null default 'INR', billing_period text not null default 'monthly', is_active boolean not null default true
);
create table if not exists plan_entitlements(
 plan_id uuid not null references plans(id) on delete cascade, feature text not null,
 limit_value bigint, primary key(plan_id,feature)
);
create table if not exists organization_subscriptions(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 plan_id uuid not null references plans(id), status text not null default 'active',
 starts_at timestamptz not null default now(), ends_at timestamptz, metadata jsonb not null default '{}'::jsonb
);
create table if not exists usage_counters(
 organization_id uuid not null references organizations(id) on delete cascade, feature text not null,
 period_start date not null, count bigint not null default 0, primary key(organization_id,feature,period_start)
);
create table if not exists notifications(
 id uuid primary key default gen_random_uuid(), organization_id uuid references organizations(id) on delete cascade,
 user_id uuid references users(id) on delete cascade, type text not null, title text not null, body text not null,
 read_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists import_jobs(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id) on delete cascade,
 entity_type text not null, status text not null default 'uploaded', source_filename text,
 total_rows int default 0, valid_rows int default 0, invalid_rows int default 0,
 errors jsonb not null default '[]'::jsonb, mapping jsonb not null default '{}'::jsonb,
 created_by uuid references users(id), created_at timestamptz not null default now(), completed_at timestamptz
);
create table if not exists offline_operations(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations(id),
 device_id text not null, operation_key text not null, operation_type text not null,
 payload jsonb not null, status text not null default 'queued', conflict jsonb,
 created_at timestamptz not null default now(), processed_at timestamptz,
 unique(organization_id,operation_key)
);
create table if not exists audit_logs(
 id uuid primary key default gen_random_uuid(), organization_id uuid references organizations(id),
 user_id uuid references users(id), action text not null, entity_type text, entity_id uuid,
 before_data jsonb, after_data jsonb, ip_address inet, user_agent text, created_at timestamptz not null default now()
);

create index if not exists idx_products_org on products(organization_id);
create index if not exists idx_products_barcode on products(organization_id,barcode);
create index if not exists idx_products_name on products(organization_id,name);
create index if not exists idx_stock_product on stock_movements(organization_id,product_id,created_at);
create index if not exists idx_stock_balance_product on stock_balances(organization_id,product_id);
create index if not exists idx_invoices_org_date on invoices(organization_id,created_at);
create index if not exists idx_payments_invoice on payments(invoice_id,created_at);
create index if not exists idx_purchases_org_date on suppliers_purchases(organization_id,created_at);
create unique index if not exists ux_supplier_payments_idempotency on supplier_payments(organization_id,idempotency_key);
create index if not exists idx_supplier_payments_org_supplier_date on supplier_payments(organization_id,supplier_id,payment_date);
create index if not exists idx_supplier_payments_org_purchase on supplier_payments(organization_id,purchase_id);
create index if not exists idx_audit_org_date on audit_logs(organization_id,created_at);
create index if not exists idx_notifications_user on notifications(user_id,read_at,created_at);
create index if not exists idx_offline_status on offline_operations(organization_id,status,created_at);

insert into role_permissions(role,permission) values
('owner','*'),('admin','*'),
('manager','billing'),('manager','products'),('manager','inventory'),('manager','purchases'),('manager','customers'),('manager','suppliers'),('manager','reports'),
('cashier','billing'),('cashier','customers'),
('inventory','products'),('inventory','inventory'),('inventory','purchases')
on conflict do nothing;

insert into plans(code,name,price,currency_code,billing_period) values
('free','Free',0,'INR','monthly'),('standard','Standard',0,'INR','monthly')
on conflict(code) do nothing;

-- Idempotency and operational hardening added after initial foundation.
alter table suppliers_purchases add column if not exists idempotency_key text;
alter table returns add column if not exists idempotency_key text;
create unique index if not exists ux_purchase_idempotency on suppliers_purchases(organization_id,idempotency_key) where idempotency_key is not null;
create unique index if not exists ux_return_idempotency on returns(organization_id,idempotency_key) where idempotency_key is not null;
create unique index if not exists ux_stock_movement_idempotency on stock_movements(organization_id,idempotency_key) where idempotency_key is not null;
create index if not exists idx_sessions_user_active on sessions(user_id,revoked_at,expires_at);
create index if not exists idx_org_users_user on organization_users(user_id,organization_id);
create index if not exists idx_invoice_items_invoice on invoice_items(invoice_id);
create index if not exists idx_returns_invoice on returns(invoice_id,created_at);
create index if not exists idx_purchase_items_purchase on purchase_items(purchase_id);

-- Reference masters used by onboarding and regional defaults.
insert into units(organization_id,code,name,decimals)
select null,'PCS','Piece',0
where not exists(select 1 from units where organization_id is null and code='PCS');

-- Business-level GST switch; GST is opt-in per organization.
alter table organizations add column if not exists gst_enabled boolean not null default false;



-- Restaurant Phase 1A: tables, open orders, order items and immutable KOT snapshots.
-- Keep this migration and database/schema.sql in sync. All DDL is additive and rerunnable.

create unique index if not exists ux_stores_org_id
  on stores(organization_id,id);
create unique index if not exists ux_products_org_id
  on products(organization_id,id);
create unique index if not exists ux_invoices_org_id_restaurant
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

ALTER TABLE restaurant_kots
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'new';

ALTER TABLE restaurant_kots
  ADD COLUMN IF NOT EXISTS preparing_at timestamptz;

ALTER TABLE restaurant_kots
  ADD COLUMN IF NOT EXISTS ready_at timestamptz;

ALTER TABLE restaurant_kots
  ADD COLUMN IF NOT EXISTS served_at timestamptz;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'restaurant_kots_status_check'
      AND conrelid = 'restaurant_kots'::regclass
  ) THEN
    ALTER TABLE restaurant_kots
      ADD CONSTRAINT restaurant_kots_status_check
      CHECK (status IN ('new', 'preparing', 'ready', 'served'));
  END IF;
END;
$migration$;

-- Restaurant Phase 1: product variants, add-on groups and immutable order snapshots.
-- Safe to apply repeatedly. Existing restaurant and Retail billing tables remain additive.

CREATE TABLE IF NOT EXISTS restaurant_product_option_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, product_id),
  FOREIGN KEY (organization_id, product_id)
    REFERENCES products(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, created_by)
    REFERENCES organization_users(organization_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, updated_by)
    REFERENCES organization_users(organization_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS restaurant_product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  option_set_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  price numeric(19,4) NOT NULL CHECK (price >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, option_set_id, name),
  FOREIGN KEY (organization_id, option_set_id)
    REFERENCES restaurant_product_option_sets(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, product_id)
    REFERENCES products(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_restaurant_product_variants_product
  ON restaurant_product_variants(organization_id, product_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS restaurant_product_addon_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  option_set_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  min_selections integer NOT NULL DEFAULT 0 CHECK (min_selections BETWEEN 0 AND 50),
  max_selections integer NOT NULL DEFAULT 1 CHECK (max_selections BETWEEN min_selections AND 50),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, option_set_id, name),
  FOREIGN KEY (organization_id, option_set_id)
    REFERENCES restaurant_product_option_sets(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, product_id)
    REFERENCES products(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_restaurant_product_addon_groups_product
  ON restaurant_product_addon_groups(organization_id, product_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS restaurant_product_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  addon_group_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  price numeric(19,4) NOT NULL DEFAULT 0 CHECK (price >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, addon_group_id, name),
  FOREIGN KEY (organization_id, addon_group_id)
    REFERENCES restaurant_product_addon_groups(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, product_id)
    REFERENCES products(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_restaurant_product_addons_group
  ON restaurant_product_addons(organization_id, addon_group_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS restaurant_product_option_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  request_snapshot jsonb NOT NULL,
  response_snapshot jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, product_id)
    REFERENCES products(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, created_by)
    REFERENCES organization_users(organization_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_restaurant_product_option_requests_product
  ON restaurant_product_option_requests(organization_id, product_id, created_at DESC);

ALTER TABLE restaurant_order_items
  ADD COLUMN IF NOT EXISTS variant_id uuid;

ALTER TABLE restaurant_order_items
  ADD COLUMN IF NOT EXISTS variant_snapshot jsonb;

ALTER TABLE restaurant_order_items
  ADD COLUMN IF NOT EXISTS addons_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Restaurant Phase 1B: takeaway and delivery orders with per-store daily tokens.
-- Existing dine-in orders retain their table and receive the dine_in default.

ALTER TABLE restaurant_orders
  ALTER COLUMN table_id DROP NOT NULL;

ALTER TABLE restaurant_kots
  ALTER COLUMN table_id DROP NOT NULL;

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'dine_in';

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS customer_name text;

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS customer_phone text;

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS delivery_address text;

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS token_date date;

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS token_number integer;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'restaurant_orders_order_type_check'
      AND conrelid = 'restaurant_orders'::regclass
  ) THEN
    ALTER TABLE restaurant_orders
      ADD CONSTRAINT restaurant_orders_order_type_check
      CHECK (order_type IN ('dine_in','takeaway','delivery'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'restaurant_orders_service_fields_check'
      AND conrelid = 'restaurant_orders'::regclass
  ) THEN
    ALTER TABLE restaurant_orders
      ADD CONSTRAINT restaurant_orders_service_fields_check
      CHECK (
        (
          order_type = 'dine_in'
          AND table_id IS NOT NULL
          AND token_date IS NULL
          AND token_number IS NULL
        )
        OR
        (
          order_type IN ('takeaway','delivery')
          AND table_id IS NULL
          AND customer_name IS NOT NULL
          AND char_length(trim(customer_name)) > 0
          AND customer_phone IS NOT NULL
          AND char_length(trim(customer_phone)) > 0
          AND token_date IS NOT NULL
          AND token_number IS NOT NULL
          AND token_number > 0
          AND (order_type <> 'delivery' OR char_length(trim(coalesce(delivery_address,''))) > 0)
        )
      );
  END IF;
END;
$migration$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_stores_org_id_id
  ON stores(organization_id,id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_restaurant_orders_store_daily_token
  ON restaurant_orders(organization_id,store_id,token_date,token_number)
  WHERE token_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_restaurant_orders_store_type_status
  ON restaurant_orders(organization_id,store_id,order_type,status,created_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_daily_tokens (
  organization_id uuid NOT NULL,
  store_id uuid NOT NULL,
  token_date date NOT NULL,
  last_token integer NOT NULL DEFAULT 0 CHECK (last_token >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,store_id,token_date),
  FOREIGN KEY (organization_id,store_id)
    REFERENCES stores(organization_id,id) ON DELETE CASCADE
);


-- Restaurant Phase 1C: table move and merge idempotency records.
-- KOT rows and immutable snapshots are intentionally retained on the source order.

CREATE TABLE IF NOT EXISTS restaurant_table_operation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  operation_type text NOT NULL CHECK (operation_type IN ('move','merge')),
  idempotency_key text NOT NULL,
  request_snapshot jsonb NOT NULL,
  response_snapshot jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, created_by)
    REFERENCES organization_users(organization_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_restaurant_table_operation_requests_created
  ON restaurant_table_operation_requests(organization_id, created_at DESC);

-- Restaurant Phase 1H: organization-scoped reservations with optional table assignment.
-- Additive and rerunnable; existing Retail tables and sales flows are untouched.

CREATE TABLE IF NOT EXISTS restaurant_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  store_id uuid NOT NULL,
  table_id uuid,
  customer_name text NOT NULL CHECK (char_length(trim(customer_name)) BETWEEN 1 AND 120),
  customer_phone text NOT NULL CHECK (char_length(trim(customer_phone)) BETWEEN 1 AND 40),
  reservation_date date NOT NULL,
  starts_at time NOT NULL,
  ends_at time NOT NULL,
  party_size integer NOT NULL CHECK (party_size BETWEEN 1 AND 100),
  notes text,
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed','seated','completed','cancelled','no_show')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  idempotency_key text NOT NULL,
  request_snapshot jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,idempotency_key),
  FOREIGN KEY (organization_id,store_id)
    REFERENCES stores(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,store_id,table_id)
    REFERENCES restaurant_tables(organization_id,store_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,created_by)
    REFERENCES organization_users(organization_id,user_id) ON DELETE RESTRICT,
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_restaurant_reservations_schedule
  ON restaurant_reservations(organization_id,store_id,reservation_date,starts_at,status);

CREATE INDEX IF NOT EXISTS idx_restaurant_reservations_table_slot
  ON restaurant_reservations(organization_id,store_id,table_id,reservation_date,starts_at,ends_at)
  WHERE table_id IS NOT NULL AND status IN ('confirmed','seated');

-- Restaurant Phase 1I: raw-material stock, product recipes and atomic recipe deductions.
-- Additive and rerunnable. Retail product stock and shared sales are unchanged.

CREATE TABLE IF NOT EXISTS restaurant_raw_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  unit_code text NOT NULL CHECK (unit_code IN ('g','kg','ml','l','pcs')),
  low_stock_threshold numeric(19,4) NOT NULL DEFAULT 0 CHECK (low_stock_threshold >= 0),
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,created_by)
    REFERENCES organization_users(organization_id,user_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_restaurant_raw_materials_org_name
  ON restaurant_raw_materials(organization_id,lower(trim(name)));
CREATE INDEX IF NOT EXISTS idx_restaurant_raw_materials_active
  ON restaurant_raw_materials(organization_id,is_active,name);

CREATE TABLE IF NOT EXISTS restaurant_raw_material_balances (
  organization_id uuid NOT NULL,
  store_id uuid NOT NULL,
  raw_material_id uuid NOT NULL,
  quantity numeric(19,4) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,store_id,raw_material_id),
  FOREIGN KEY (organization_id,store_id)
    REFERENCES stores(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,raw_material_id)
    REFERENCES restaurant_raw_materials(organization_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS restaurant_raw_material_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  store_id uuid NOT NULL,
  raw_material_id uuid NOT NULL,
  movement_type text NOT NULL CHECK (movement_type IN ('stock_in','recipe_deduction','adjustment')),
  quantity numeric(19,4) NOT NULL CHECK (quantity <> 0),
  reference_type text,
  reference_id uuid,
  reason text,
  idempotency_key text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,store_id)
    REFERENCES stores(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,raw_material_id)
    REFERENCES restaurant_raw_materials(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,created_by)
    REFERENCES organization_users(organization_id,user_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_restaurant_raw_material_movements_idempotency
  ON restaurant_raw_material_movements(organization_id,idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_restaurant_raw_material_movements_history
  ON restaurant_raw_material_movements(organization_id,store_id,raw_material_id,created_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_product_recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  product_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,product_id),
  FOREIGN KEY (organization_id,product_id)
    REFERENCES products(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,created_by)
    REFERENCES organization_users(organization_id,user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,updated_by)
    REFERENCES organization_users(organization_id,user_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS restaurant_product_recipe_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  recipe_id uuid NOT NULL,
  raw_material_id uuid NOT NULL,
  quantity_per_product numeric(19,4) NOT NULL CHECK (quantity_per_product > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,recipe_id,raw_material_id),
  FOREIGN KEY (organization_id,recipe_id)
    REFERENCES restaurant_product_recipes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,raw_material_id)
    REFERENCES restaurant_raw_materials(organization_id,id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_restaurant_product_recipe_items_material
  ON restaurant_product_recipe_items(organization_id,raw_material_id);

CREATE TABLE IF NOT EXISTS restaurant_inventory_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  request_type text NOT NULL CHECK (request_type IN ('material_create','stock_in','recipe_save')),
  request_snapshot jsonb NOT NULL,
  response_snapshot jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,idempotency_key),
  FOREIGN KEY (organization_id,created_by)
    REFERENCES organization_users(organization_id,user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_requests_type
  ON restaurant_inventory_requests(organization_id,request_type,created_at DESC);
