-- Expand accepted category identifiers without changing existing records.
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conrelid='dispatch_trips'::regclass
   AND conname='dispatch_trips_requested_vehicle_tier_check'
   AND pg_get_constraintdef(oid) LIKE '%sedan%'
 ) THEN
  ALTER TABLE dispatch_trips DROP CONSTRAINT IF EXISTS dispatch_trips_requested_vehicle_tier_check;
  ALTER TABLE dispatch_trips ADD CONSTRAINT dispatch_trips_requested_vehicle_tier_check
   CHECK (requested_vehicle_tier IN ('luxury','comfort','cadillac','sedan'));
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conrelid='booking_requests'::regclass
   AND conname='booking_requests_service_tier_check'
   AND pg_get_constraintdef(oid) LIKE '%sedan%'
 ) THEN
  ALTER TABLE booking_requests DROP CONSTRAINT IF EXISTS booking_requests_service_tier_check;
  ALTER TABLE booking_requests ADD CONSTRAINT booking_requests_service_tier_check
   CHECK (service_tier IN ('luxury','comfort','cadillac','sedan'));
 END IF;
END $$;
