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
