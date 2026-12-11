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
