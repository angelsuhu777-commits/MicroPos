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
