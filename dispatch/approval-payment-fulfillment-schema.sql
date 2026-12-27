-- Apply only after the payment and dispatch schemas, in isolated QA first.
-- One fulfillment and one mapping per leg, both created in the same transaction.
CREATE TABLE IF NOT EXISTS pt_booking_payment_fulfillments (
 reference TEXT PRIMARY KEY REFERENCES pt_booking_payment_authorizations(reference),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pt_booking_payment_dispatch_legs (
 reference TEXT NOT NULL REFERENCES pt_booking_payment_fulfillments(reference),
 leg TEXT NOT NULL CHECK(leg IN ('single','outbound','return')),
 trip_id BIGINT NOT NULL UNIQUE REFERENCES dispatch_trips(id),
 PRIMARY KEY(reference,leg)
);

-- This table-level backstop protects payment-managed rides even if an older
-- admin or driver endpoint is accidentally called directly. Ordinary rides
-- are untouched. All new paid legs must use the reserved reference namespace.
CREATE OR REPLACE FUNCTION pt_guard_payment_managed_trip() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 ref TEXT;
 p pt_booking_payment_authorizations%ROWTYPE;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.booking_reference IS NULL OR NEW.booking_reference NOT LIKE 'PT-A-%' THEN RETURN NEW; END IF;
  IF NEW.booking_reference !~ '^PT-A-[A-F0-9]{24}(-OUTBOUND|-RETURN)?$' THEN RAISE EXCEPTION 'Invalid payment-managed trip reference' USING ERRCODE='23514'; END IF;
  ref := substring(NEW.booking_reference from 1 for 29);
  SELECT a.* INTO p FROM pt_booking_payment_authorizations a JOIN pt_booking_payment_fulfillments f USING(reference)
    WHERE a.reference=ref;
  IF NOT FOUND OR p.state<>'paid' OR p.cancellation_requested_at IS NOT NULL OR p.amount_received_cents<>p.amount_cents
    OR NEW.status<>'approved' OR NEW.driver_id IS NOT NULL OR p.approved_by IS NULL THEN
    RAISE EXCEPTION 'Payment must be verified before creating a dispatch trip' USING ERRCODE='23514';
  END IF;
  IF (p.booking_kind='round_trip' AND NEW.booking_reference=ref)
    OR (p.booking_kind<>'round_trip' AND NEW.booking_reference<>ref) THEN
    RAISE EXCEPTION 'Payment booking leg mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 SELECT reference INTO ref FROM pt_booking_payment_dispatch_legs WHERE trip_id=OLD.id;
 IF NOT FOUND THEN
  IF OLD.booking_reference LIKE 'PT-A-%' OR (TG_OP='UPDATE' AND NEW.booking_reference LIKE 'PT-A-%') THEN
    RAISE EXCEPTION 'Payment-managed trip mapping required' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Payment-managed audit history must be retained' USING ERRCODE='23514'; END IF;
 SELECT * INTO p FROM pt_booking_payment_authorizations WHERE reference=ref;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing linked payment' USING ERRCODE='23514'; END IF;
 IF ROW(NEW.booking_reference,NEW.passenger_surname,NEW.passenger_phone,NEW.pickup_address,NEW.destination_address,NEW.pickup_at,
    NEW.fare_cents,NEW.requested_vehicle_tier,NEW.arrival_sms_consent_phone,NEW.arrival_sms_consented_at,NEW.driver_operational_details,
    NEW.stops,NEW.manual_service_type,NEW.manual_group,NEW.manual_duration_minutes)
  IS DISTINCT FROM ROW(OLD.booking_reference,OLD.passenger_surname,OLD.passenger_phone,OLD.pickup_address,OLD.destination_address,OLD.pickup_at,
    OLD.fare_cents,OLD.requested_vehicle_tier,OLD.arrival_sms_consent_phone,OLD.arrival_sms_consented_at,OLD.driver_operational_details,
    OLD.stops,OLD.manual_service_type,OLD.manual_group,OLD.manual_duration_minutes) THEN
  RAISE EXCEPTION 'Payment-managed booking terms require reconciliation before changing' USING ERRCODE='23514';
 END IF;
 IF NEW.status='cancelled' THEN
  IF p.cancellation_requested_at IS NULL OR p.state NOT IN ('cancelled','cancellation_pending','refund_pending','refunded','partially_refunded')
    THEN RAISE EXCEPTION 'Cancel through the payment reservation to calculate the refund' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF p.state<>'paid' OR p.cancellation_requested_at IS NOT NULL OR p.amount_received_cents<>p.amount_cents THEN
  RAISE EXCEPTION 'Payment is not verified or cancellation is pending' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS pt_guard_payment_managed_trip ON dispatch_trips;
CREATE TRIGGER pt_guard_payment_managed_trip BEFORE INSERT OR UPDATE OR DELETE ON dispatch_trips
 FOR EACH ROW EXECUTE FUNCTION pt_guard_payment_managed_trip();
