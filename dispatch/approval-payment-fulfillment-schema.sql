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
