-- DRAFT until isolated PostgreSQL integration tests are complete.
-- No existing booking row is modified or backfilled.
CREATE TABLE IF NOT EXISTS pt_booking_payment_authorizations (
  reference TEXT PRIMARY KEY CHECK (reference ~ '^PT-[A-Z0-9-]{8,64}$'),
  booking_kind TEXT NOT NULL CHECK (booking_kind IN ('transfer','hourly','round_trip')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000),
  currency TEXT NOT NULL CHECK (currency = 'usd'),
  consent_version TEXT NOT NULL CHECK (consent_version = 'approval-charge-v1'),
  consent_accepted_at TIMESTAMPTZ NOT NULL,
  cancellation_policy_version TEXT NOT NULL,
  first_pickup_at TIMESTAMPTZ NOT NULL,
  stripe_livemode BOOLEAN NOT NULL,
  stripe_customer_id TEXT UNIQUE,
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_setup_intent_id TEXT UNIQUE,
  stripe_payment_method_id TEXT,
  stripe_payment_intent_id TEXT UNIQUE,
  state TEXT NOT NULL DEFAULT 'pending_card_setup' CHECK (state IN (
    'pending_card_setup','card_registered','approved_pending_payment',
    'pending_verification','customer_action_required','paid','cancelled',
    'cancellation_pending','refund_pending','refunded','partially_refunded','expired'
  )),
  approval_requested_at TIMESTAMPTZ,
  approved_by TEXT,
  intent_creation_claimed_at TIMESTAMPTZ,
  confirmation_claimed_at TIMESTAMPTZ,
  recovery_authorized_at TIMESTAMPTZ,
  amount_received_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_received_cents >= 0),
  amount_refunded_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_refunded_cents >= 0),
  cancellation_requested_at TIMESTAMPTZ,
  cancellation_actor TEXT CHECK (cancellation_actor IN ('customer','company')),
  cancellation_admin_id TEXT,
  cancellation_confirmed_at_request BOOLEAN,
  cancellation_refund_percent INTEGER CHECK (cancellation_refund_percent IN (50,100)),
  cancellation_grant_hash TEXT UNIQUE,
  cancellation_grant_expires_at TIMESTAMPTZ,
  cancellation_grant_consumed_at TIMESTAMPTZ,
  refund_due_cents INTEGER CHECK (refund_due_cents >= 0),
  refund_claimed_at TIMESTAMPTZ,
  stripe_refund_id TEXT UNIQUE,
  last_reconcile_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (amount_received_cents <= amount_cents),
  CHECK (amount_refunded_cents <= amount_received_cents),
  CHECK (refund_due_cents IS NULL OR refund_due_cents <= amount_received_cents),
  CHECK (state <> 'paid' OR (amount_received_cents = amount_cents AND stripe_payment_intent_id IS NOT NULL)),
  CHECK (stripe_payment_intent_id IS NULL OR (stripe_setup_intent_id IS NOT NULL AND approval_requested_at IS NOT NULL)),
  CHECK (state <> 'card_registered' OR (stripe_setup_intent_id IS NOT NULL AND stripe_payment_method_id IS NOT NULL AND stripe_customer_id IS NOT NULL)),
  CHECK ((approval_requested_at IS NULL) = (approved_by IS NULL))
);
-- Unique event IDs and outbox keys make webhook reconciliation and notices
-- durable. Do not send confirmations from the return page or on setup success.
CREATE TABLE IF NOT EXISTS pt_booking_payment_events (
  stripe_event_id TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reference TEXT REFERENCES pt_booking_payment_authorizations(reference)
);
CREATE TABLE IF NOT EXISTS pt_booking_payment_outbox (
  reference TEXT NOT NULL REFERENCES pt_booking_payment_authorizations(reference),
  notice_type TEXT NOT NULL CHECK (notice_type IN ('request_registered','payment_confirmed','payment_action_required','cancellation_confirmed','refund_confirmed')),
  recipient TEXT NOT NULL CHECK (recipient IN ('customer','admin')),
  delivery_state TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_state IN ('pending','sending','sent','failed','unknown','suppressed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  PRIMARY KEY(reference,notice_type,recipient)
);

-- A new direct booking is held here until Stripe payment is verified.
-- Never write to the legacy dispatch inbox from card-setup success.
CREATE TABLE IF NOT EXISTS pt_booking_payment_requests (
 reference TEXT PRIMARY KEY REFERENCES pt_booking_payment_authorizations(reference),
 canonical_digest TEXT NOT NULL CHECK (canonical_digest ~ '^[0-9a-f]{64}$'),
 booking_payload JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK (jsonb_typeof(booking_payload) = 'object')
);
