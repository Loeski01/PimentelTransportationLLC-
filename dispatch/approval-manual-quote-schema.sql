CREATE TABLE IF NOT EXISTS pt_manual_payment_quotes (
 reference TEXT PRIMARY KEY CHECK(reference ~ '^PT-Q-[A-F0-9]{24}$'),
 stripe_livemode BOOLEAN NOT NULL,
 canonical_digest TEXT NOT NULL CHECK(canonical_digest ~ '^[a-f0-9]{64}$'),
 booking_payload JSONB NOT NULL,
 first_pickup_at TIMESTAMPTZ NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending_quote' CHECK(status IN ('pending_quote','quoted','converted','expired','cancelled')),
 base_fare_cents INTEGER,
 total_cents INTEGER,
 quoted_by TEXT,
 quoted_at TIMESTAMPTZ,
 grant_hash TEXT UNIQUE,
 grant_expires_at TIMESTAMPTZ,
 payment_reference TEXT UNIQUE REFERENCES pt_booking_payment_authorizations(reference),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(base_fare_cents IS NULL OR base_fare_cents BETWEEN 1 AND 10000000),
 CHECK(total_cents IS NULL OR total_cents BETWEEN 1 AND 10000000),
 CHECK(status<>'quoted' OR (base_fare_cents IS NOT NULL AND total_cents IS NOT NULL AND quoted_by IS NOT NULL AND grant_hash IS NOT NULL AND grant_expires_at IS NOT NULL)),
 CHECK(status<>'converted' OR payment_reference IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS pt_manual_payment_quote_outbox (
 reference TEXT NOT NULL REFERENCES pt_manual_payment_quotes(reference),
 notice TEXT NOT NULL CHECK(notice IN ('request','quote')),
 recipient TEXT NOT NULL CHECK(recipient IN ('admin','customer')),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','unknown')),
 PRIMARY KEY(reference,notice,recipient)
);
