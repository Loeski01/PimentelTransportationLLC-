# Approval-based payments — isolated implementation plan (not live)

## Policy agreed Dec 27
For future public direct reservations, Stripe-hosted card setup and informed one-time authorization for the exact fare + selected tip are required before dispatch approval. The owner retains manual approval; a SetupIntent is **not** a payment or guarantee of available funds. Approval attempts one off-session PaymentIntent. Only a verified full payment lets the existing booking confirmation and dispatch workflow proceed. Existing reservations, direct/manual admin trips, approved corporate clients and payment records must not be reinterpreted. Existing manual quote path remains available but requires the customer to accept the exact quote and register a card before confirming.

The customer may cancel via an emailed secure token link. Apply the existing cancellation policy (24h full, confirmed <24h half, before company confirmation or company cancel full; no automatic cancellation due to flight delay). No charge when cancellation precedes approval. Once a trip has started, arrived, or one leg completed, use manual review rather than guessing partial value.

## Components and security
- Existing website: the server-calculated `preparePaidBooking` quote can be reused for the secure request (do not use `forwardPaidBooking` until payment received). Preserve bilingual details, tips, child seats, flight, stops, cancellation version. Public submission validates current price; use Stripe Checkout **setup mode**, not immediate payment mode. Require explicit consent, record timestamp and version. Reject attempts to bypass new workflow using public transfer, hourly, round-trip and old Stripe Checkout routes while enabled. No unvalidated pay-later exceptions. Feature flag default off.
- `approval-payment-gateway.js`: validates the exact immutable terms and test/live mode, creates hosted setup checkout, verifies registered card, creates an unconfirmed PaymentIntent ONLY after durable admin approval, confirms ONLY a previously stored intent ID, treats failures and uncertainty as unpaid. No public endpoints yet. Restrict eligible payment methods to suitable cards via a Stripe payment-method configuration and require the proven card type.
- `approval-payment-schema-draft.sql`: proposed additive dispatch DB tables. Isolated database integration tests needed before migration. Stripe IDs are only opaque server-side tokens, no PAN/CVC/client-secret persistence. One row per reference across one-way, hourly, round-trip. Dedicated authenticated server-to-server calls with a sufficiently strong secret and fixed HTTPS hosts; verify sandbox QA vs prod identity explicitly. No payment keys in dispatch client or frontend.
- `approval-cancellation.js`: high entropy reference-bound cancellation token (store hash), exact refund boundary, duplicate cancellation protection and manual-review cases. Send token in a URL fragment to a minimal page (no analytics or external scripts, no referrer); GET shows details, explicit POST consumes token atomically; no cancellation on link scanner access. Limit attempts, revoke tokens after completion/expiry, do not log. Do not add cancellation to existing bookings without appropriate authorization.

## Durable state transitions and race handling
1. Persist booking and immutable price + consent in DB first. Request receives a reference, not a confirmed trip. Create setup session via idempotent keys; store IDs durably before returning URL. Stripe signed webhook and server retrieval reconcile setup result by reference + customer + session + currency + exact amount + consent version. `card_registered` means unpaid; send receipt pending approval, not confirmed.
2. Admin accept action locks reservation and payment row; only card_registered can claim approval. Record admin ID and timestamp, do not approve dispatch trip or send acceptance yet. Claim intent creation in transaction before API, use deterministic reference idempotency and persist returned intent ID. A timeout still leaves the claim; reconcile exact Stripe object before retry. No new intent after idempotency expiry or unknown outcome. Existing session IDs cannot be substituted.
3. Under lock, verify cancellation flag and persisted intent ID, mark confirmation claim; then request off-session confirm. Stripe signed webhook verifies retrieved intent for matching terms and full amount (async statuses not success). Only after durable paid state can linked trip(s) be transferred/approved, with idempotent keys and outbox. Dispatch cannot assign/start unpaid guarded bookings even via manual routes. If authentication is required, send secure customer recovery link for same amount/intent after verifying outcome, never create duplicate charge.
4. Cancellation and approval contend on the same lock. If cancellation wins before confirm, no payment. If confirm is already in flight, stop dispatch and reconcile actual payment; if paid, apply stored cancellation snapshot and refund exact amount. For unpaid/failed, cancel without payment (expire open checkout and cancel any unconfirmed PI). If paid, claim refund once via deterministic idempotency, verify signed refund events and exact linked payment intent + amount; keep status refund_pending/unknown until proven. Notify customer and dispatch only after durable state. Do not refund completed/partially performed trips automatically. Do not re-try uncertain external emails blindly.
5. Preserve previous cancellation terms accepted at booking. Update new consent wording and privacy and terms before public enablement. No real financial changes until end-to-end isolated QA validates card setup, decline, authentication, double clicks, stale events, cancellation races, refund, full/partial refund and round-trip, hourly, manual quote.

## Test progress
Pure gateway and cancellation logic tested locally. Stripe sandbox experiment using documented test card succeeded: card setup with zero PaymentIntents, one $80 simulated charge only on approval, re-run kept one charge, refund successful, cancelled request zero payments and later decline zero amount received. This does NOT exercise customer booking UI, admin accept button, database races, or signed production webhook; no live feature is enabled. Complete the actual dispatch/website integration before production.

## Phase 2 draft components
- `approval-payment-store.js` implements SQL claims and immutable states with database row locks for the cancellation capability. PGlite test runs the actual PostgreSQL engine in isolation: fare replay integrity, repeated admin click, single intent creation/confirm claim, stale failure cannot downgrade paid, one-time cancellation token, claimed payment concurrent with cancellation, refund due, refund claim and duplicate outcome guard. Actual persistent service DB and real concurrent transactions still require staging tests.
- `approval-payment-coordinator.js` drives the gateway through those durable claims. `approval-payment-bridge.js` defines a secret-authenticated narrow fixed-host cross-service protocol. `approval-payment-http.js` defines default-off API boundary with signed webhook, exact Stripe mode and ID checks, scoped admin approval, public cancellation POST preview/confirm and required dependency injection for actual canonical booking persistence, anti-abuse, fulfillment and notifications. Local HTTP tests use the Stripe SDK to verify a signed synthetic event.
- `cancelar-reserva.html` and `approval-cancellation-link.js` implement English-first/Spanish toggle and secure fragment link preview/explicit confirmation. No customer payment or cancellation can be performed yet in production; the link is not emitted by the real email system. The draft intentionally does not mount the new routes or change the public booking form until the integration is complete.
- 175 local tests pass, including isolated SQL-engine and frontend cancellation tests. The new APIs require the actual canonical booking writer (both booking schemas), dispatch admin and driver gates, secure cancellation transaction with trip row locks, outbox/notification implementation, checkout form, and hosted sandbox integration. Review and test each before any merge.

### Atomic canonical holding adapter (draft)
`approval-payment-holding.js` now stores a server-prepared complete booking
payload and its digest in the same transaction as the authorization row. The
authenticated bridge accepts only the canonical request, not a bare amount or
client-supplied pickup instant. Exact retries preserve original consent and
reject any changed passenger, contact, itinerary, service, amount or time.
Boston local times are explicitly resolved and nonexistent/ambiguous times
fail closed. The new holding table stays separate from legacy dispatch rows.
The adapter is not yet mounted; the admin inbox, outbox fulfillment, customer
recovery, cancellation of actual trip rows and integrated QA remain pending.

### Private admin control (draft)
`dispatch/approval-payment-admin.js` defines an admin-session-only inbox and
explicit same-origin approval POST. The charge client allows only the exact
expected QA or production booking server. No amount or actor is accepted from
the browser; the durable record and session provide them. The independent UI
extension `dispatch/approval-payment-admin-ui.js` displays Boston AM/PM, agreed
total, and payment state, with an explicit confirmation before "Aceptar y cobrar".
It must be included in the current dispatch panel only with the completed
payment/fulfillment composition. Neither server registers these routes yet.

### Paid fulfillment and cancellation lock (draft)
`dispatch/approval-payment-fulfillment.js` locks the authorization first and
creates the actual dispatch legs, audit rows, fulfillment mapping and two notice
rows in one database transaction, only after the exact amount is verified and
manual approval recorded. One-way, hourly and round-trip fixtures preserve
tier, ordered stops, flight/seat information, arrival SMS consent and hourly
duration; a round-trip total lives on the authorization rather than being
duplicated on its two legs. All new legs are approved but unassigned.
Customer cancellation holds the same authorization lock and locks the actual
trip rows, preventing fulfillment after cancellation or cancellation after
service has begun. The same link is reproducible from a dedicated secret
without storing a plaintext token. `approval-payment-outbox.js` claims each
recipient separately only in the appropriate verified state; uncertain
provider transmission is not silently retried. The adapter is not mounted.
The existing admin/driver routes still need explicit payment-managed-trip
guards before enabling; any adjustment to the fare, trip, cancellation or
deletion must not bypass reconciliation. In-flight notices require review.

### Cross-server composition (draft, disabled by default)
An authenticated, fixed-host fulfillment bridge now carries only the allowed
actions and verifies the mode and reference in each acknowledgement.
The booking server composes the real gateway, coordinator, remote stores,
signed webhook, notice sender and public approval routes only when
`APPROVAL_PAYMENT_ENABLED=true` and separate dedicated secrets are configured.
Legacy direct booking/create-checkout paths are closed while the feature is
enabled; the legacy webhook is retained for existing paid bookings. The
dispatch app composes its real admin and internal endpoints and additive
migration with explicit QA/production host checks. It inserts the new inbox
into the current admin page only when enabled. The QA sender never sends
actual email. Source web customer checkout UI, payment recovery, safe manual
quote flow, durable reconciliation worker and payment-managed trip mutation
guards remain prerequisites for live enablement. Do not deploy this main
dispatch tree over the independently published dispatch branch.

### Customer-facing controlled rollout (draft)
The public form checks the approval feature and, only if enabled, presents a
single secure card-registration option instead of immediate pay/Zelle/Venmo/
pay later. It requires explicit consent for the exact quoted fare plus tip,
and the server independently verifies that amount before registering a card.
A dedicated session status return shows "pending approval; no charge" when
Stripe SetupIntent is verified, never "paid". Browser storage contains only
random attempt, digest, reference and Stripe session ID; no passenger fields.
An unused checkout can be explicitly abandoned only after verifying its
session and status, before a changed request can be created; completed checkout
is reconciled, not expired. Shared passenger screens direct the customer to
their personal phone. Legacy manual quote submission is deliberately blocked
when this feature is enabled until the secure manual-quote flow is complete.
Mobile Chromium smoke test (isolated HTTP fixture, no external network or live
payment): launch `node booking/qa/approval-ui-fixture.cjs` then run
`CHROMIUM_PATH=/path/to/chromium python booking/qa/approval-ui-smoke.py`.
It validates the actual reserve form/quote, exact $88 total including tip,
explicit cancellation and card consent, mock hosted Stripe redirect, and
pending approval receipt with the form cleared. This is not a live Stripe test.

### Payment-managed trip guard, company cancellation, recovery and reconciliation (draft)
Database trigger protects the reserved payment reference on INSERT and rejects
legacy mutation of paid booking terms, unsupported direct cancellation and
destructive deletion. The completed-trip cleanup excludes linked payment
records only when the new feature is enabled. Normal driver assignment and
trip progression are allowed for paid, uncancelled rides. Company cancellation
is a distinct same-origin administrator action, audited with the authenticated
administrator ID, and applies the published full-refund policy when service has
not begun. Cancellation reconciles the exact existing PaymentIntent, cancelling
unpaid actionable intents in Stripe rather than leaving a usable client secret;
if payment settled, it processes the verified refund. After trip commencement,
manual review still applies.

Payment failures can send a customer-only, HMAC-bound recovery link with a
separate purpose from the cancellation capability. This page requires exact
amount consent again, then receives only the *existing* PaymentIntent's client
secret and a mode-matched public Stripe key. Stripe.js handles bank authentication
or a replacement card with a card Element; no card data goes through our server.
A durable recovery claim is required before exposing an existing intent secret,
and replacement card evidence is accepted only for that same customer, intent,
currency, amount and an actual card payment method. Cancelled/expired requests
cannot recover. The browser verifies the result server-side.

A bounded background worker claims references via PostgreSQL and reconciles
existing processor state; uncertain creation/refund claims search only exact
reference-bound Stripe objects, never issue a replacement payment or refund
just because a prior result was lost. Notification outbox claims stay
per-recipient; unknown transmissions remain for manual reconciliation.
All of these components are still behind activation flags; real Stripe QA and
the secure manual-price workflow must be completed before enabling production.

### Manual-price fallback retained without unsecured dispatch
If the regular transfer calculator cannot verify a fare, the enabled site now
submits a separate unpriced request (no card, no payment, no dispatch trip).
An authenticated administrator enters the base trip fare, which the server
combines with the previously requested seats and tip preference; the amount is
immutable after issue. The customer receives a quote-specific capability link,
reviews the exact total and accepts both the cancellation policy and the
approval-charge terms. Conversion to the canonical payment authorization row
is atomic and replay-safe, with the same single payment reference on retry.
Only then does secure Stripe card registration start, still without a charge.
Quote notifications have separate durable recipient claims and are processed by
the bounded worker. English/Spanish terms and privacy disclosures now explain
save-card versus a hold, agreed amount, recovery and cancellation links,
unchanged existing bookings and opaque processor identifiers.
