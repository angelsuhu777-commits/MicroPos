ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS restaurant_discount_type text NOT NULL DEFAULT 'fixed'
    CHECK (restaurant_discount_type IN ('fixed', 'percent')),
  ADD COLUMN IF NOT EXISTS restaurant_discount_value numeric(19,4) NOT NULL DEFAULT 0
    CHECK (restaurant_discount_value >= 0),
  ADD COLUMN IF NOT EXISTS restaurant_discount_reason text;
