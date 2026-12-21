# Stripe QA dispatch receiver (not production)

The QA receiver wraps the dispatcher from this branch. It starts a fresh PostgreSQL database
and dispatch child on random loopback ports. The child starts with a constructed environment,
not the host environment: no Stripe, Brevo, destination email, production schema flags or
production database credentials are inherited. The receiver stores the two paid-booking
notification payloads locally; it never sends them. The PostgreSQL database and its fixture
data are erased on service restart; this environment is not a durable ledger.

From the repository root: build with `npm ci --prefix dispatch --include=dev`.
Start the dedicated Render service `pimentel-dispatch-qa-isolated` with
`node booking/qa-receiver.js`, and supply separate `STRIPE_QA_TOKEN` (64 lowercase-hex random
characters) and `STRIPE_QA_EMAIL` (matching the synthetic `qa-<24 lowercase hex>@example.test`
identity in test-mode writer fixtures). Do not import a production environment group
or configure external notifications or an external database. Listen via `PORT` on the outer
Render service only; it exposes `/ready` and authenticated, synthetic-only `/qa/*` routes.
The regular dispatcher port is loopback only.

Run `node --test booking/qa-receiver.test.js` and `npm --prefix dispatch run check` after the build.
The integration test exercises provider-independent paid fixture intake, duplicates,
notice capture and actual transfer of both round-trip legs. The test does not perform Stripe
operations, simulate card auth, or verify the final approval email with an external provider.
