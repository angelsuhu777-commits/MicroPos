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
