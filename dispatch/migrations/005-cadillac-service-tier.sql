-- Widen the existing service-tier check. No rows are rewritten or deleted.
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conrelid='booking_requests'::regclass
    AND conname='booking_requests_service_tier_check'
    AND pg_get_constraintdef(oid) LIKE '%cadillac%'
 ) THEN
  ALTER TABLE booking_requests DROP CONSTRAINT IF EXISTS booking_requests_service_tier_check;
  ALTER TABLE booking_requests ADD CONSTRAINT booking_requests_service_tier_check
    CHECK (service_tier IN ('luxury','comfort','cadillac'));
 END IF;
END $$;
