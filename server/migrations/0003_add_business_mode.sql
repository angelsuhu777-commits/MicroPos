ALTER TABLE organizations
ADD COLUMN IF NOT EXISTS business_mode TEXT NOT NULL DEFAULT 'retail';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'organizations_business_mode_check'
      AND conrelid = 'organizations'::regclass
  ) THEN
    ALTER TABLE organizations
    ADD CONSTRAINT organizations_business_mode_check
    CHECK (business_mode IN ('retail', 'restaurant'));
  END IF;
END
$$;
