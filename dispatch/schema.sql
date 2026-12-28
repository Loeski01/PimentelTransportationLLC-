-- Development-only schema; apply only to isolated dispatch database.
CREATE TABLE IF NOT EXISTS dispatch_drivers (
 id BIGSERIAL PRIMARY KEY,
 display_name TEXT NOT NULL,
 pin_hash TEXT NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS dispatch_trips (
 id BIGSERIAL PRIMARY KEY,
 passenger_surname TEXT NOT NULL,
 passenger_phone TEXT,
 pickup_address TEXT NOT NULL,
 destination_address TEXT NOT NULL,
 pickup_at TIMESTAMPTZ NOT NULL,
 arrived_at TIMESTAMPTZ,
 on_my_way_at TIMESTAMPTZ,
 fare_cents INTEGER CHECK (fare_cents IS NULL OR fare_cents >= 0),
 driver_id BIGINT REFERENCES dispatch_drivers(id),
 status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','assigned','accepted','rejected','started','completed','cancelled','no_show')),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Additive fields for manually entered service types. Existing rides remain one-way unless classified separately.
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS manual_service_type TEXT CHECK (manual_service_type IN ('round_outbound','round_return','hourly'));
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS manual_group UUID;
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS driver_operational_details JSONB;
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS stops TEXT[] NOT NULL DEFAULT '{}'::text[];
-- Booking-linked trips require separate payment review before editing the amount.
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS booking_reference TEXT;
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS requested_vehicle_tier TEXT CHECK (requested_vehicle_tier IN ('luxury','comfort','cadillac','sedan'));
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS manual_duration_minutes SMALLINT CHECK (manual_duration_minutes BETWEEN 30 AND 1440);
-- Explicit arrival SMS consent is bound to the passenger's current phone.
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS arrival_sms_consent_phone TEXT;
ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS arrival_sms_consented_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS dispatch_trips_driver_idx ON dispatch_trips(driver_id,pickup_at);
CREATE TABLE IF NOT EXISTS dispatch_trip_audit (
 id BIGSERIAL PRIMARY KEY,
 trip_id BIGINT REFERENCES dispatch_trips(id),
 actor_role TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 action TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Milestone state and administrator inbox (dispatch only).
-- Existing databases must apply migrations/003-trip-milestones-notifications.sql.
CREATE TABLE IF NOT EXISTS dispatch_admin_notifications (
 id BIGSERIAL PRIMARY KEY,
 trip_id BIGINT NOT NULL REFERENCES dispatch_trips(id),
 driver_id BIGINT NOT NULL REFERENCES dispatch_drivers(id),
 event_type TEXT NOT NULL CHECK (event_type IN ('on_my_way','arrived_at_pickup','trip_completed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 read_at TIMESTAMPTZ,
 UNIQUE (trip_id, event_type)
);
CREATE INDEX IF NOT EXISTS dispatch_admin_notifications_unread_idx
 ON dispatch_admin_notifications(read_at,created_at DESC);
-- No public permissions or row-level access are granted by this schema.

CREATE TABLE IF NOT EXISTS website_promotion (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  enabled BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS passenger_screens (
  vehicle_id TEXT PRIMARY KEY CHECK (vehicle_id IN ('vehicle-1', 'vehicle-2')),
  mode TEXT NOT NULL CHECK (mode IN ('pimentel', 'partner')),
  tips BOOLEAN NOT NULL
);

ALTER TABLE passenger_screens ADD COLUMN IF NOT EXISTS partner_tips BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS passenger_ratings (
  submission_id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL CHECK (vehicle_id IN ('vehicle-1', 'vehicle-2')),
  score SMALLINT NOT NULL CHECK (score BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE passenger_ratings ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS passenger_ratings_active_idx
  ON passenger_ratings (created_at DESC, submission_id DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS passenger_ratings_archive_idx
  ON passenger_ratings (archived_at DESC, submission_id DESC) WHERE archived_at IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'passenger_screens'::regclass
      AND conname = 'passenger_screens_vehicle_id_check' AND pg_get_constraintdef(oid) LIKE '%ipad-backup%'
  ) THEN
    ALTER TABLE passenger_screens DROP CONSTRAINT IF EXISTS passenger_screens_vehicle_id_check;
    ALTER TABLE passenger_screens ADD CONSTRAINT passenger_screens_vehicle_id_check
      CHECK (vehicle_id IN ('vehicle-1', 'vehicle-2', 'ipad-backup'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'passenger_ratings'::regclass
      AND conname = 'passenger_ratings_vehicle_id_check' AND pg_get_constraintdef(oid) LIKE '%ipad-backup%'
  ) THEN
    ALTER TABLE passenger_ratings DROP CONSTRAINT IF EXISTS passenger_ratings_vehicle_id_check;
    ALTER TABLE passenger_ratings ADD CONSTRAINT passenger_ratings_vehicle_id_check
      CHECK (vehicle_id IN ('vehicle-1', 'vehicle-2', 'ipad-backup'));
  END IF;
END $$;

-- Independent passenger VIP settings; existing screens and dispatch rows are untouched.
CREATE TABLE IF NOT EXISTS passenger_vip_settings (
  vehicle_id TEXT PRIMARY KEY CHECK (vehicle_id IN ('vehicle-1','vehicle-2','ipad-backup')),
  settings JSONB NOT NULL,
  previous JSONB,
  revision INTEGER NOT NULL CHECK (revision > 0)
);
