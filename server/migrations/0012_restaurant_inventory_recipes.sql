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
