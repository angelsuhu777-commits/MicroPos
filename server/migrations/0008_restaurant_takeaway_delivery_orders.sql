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
