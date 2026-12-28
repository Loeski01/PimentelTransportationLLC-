# Conductores en vivo / live GPS pilot

This release is default OFF; the authenticated admin can see a static regional map and
disabled status, with no driver positions. A pilot requires both
`DRIVER_LIVE_GPS_ENABLED=true` and an explicit comma-separated list of existing
driver IDs in `DRIVER_LIVE_GPS_PILOT_IDS`. An admin cannot turn on an individual's
GPS remotely. The driver signs in using their usual driver ID and PIN, enters an
active trip (En camino, Llegué, or Iniciar), reads the notice, checks opt-in,
presses Compartir ubicación, and grants device permission. Never ask drivers to
operate a phone while driving. No tracking based on telephone number.

- HTTPS, same-origin POST, existing authenticated roles and pilot allowlist.
  Server checks assigned active trip and active driver on start, each submission,
  and admin retrieval; the sharing token additionally belongs to the login session.
- A fresh foreground position is requested approximately every 20 seconds
  (timeouts and network latency may increase this). Admin refreshes every
  15 seconds. No background/locked-screen guarantee in a web app.
- Driver can stop immediately. In consent version 2 the browser stops collecting
  when hidden. The last point remains explicitly marked paused, only until
  its original TTL (max 120 seconds). Position writes using a paused token
  are rejected, including a position still pending when pause arrives.
  On return to the visible page, the same already-consented active trip
  is revalidated using the fresh driver trip list; it may resume automatically
  if the first location was successfully sent. Consent stays in the tab's
  memory, never across a reload, new trip, logout, explicit stop, permission
  denial or expired login. Legacy consent has no automatic resume.
  If unreachable, stale after 45 seconds and discarded after 120 seconds.
  No position for a finished, cancelled, reassigned or inactive trip.
- Latest location only, in memory. No historical traces, database migration,
  coordinate logs, public sharing links, third-party routing or live positioning
  service. Restarts intentionally clear sessions. One server instance is required
  for this pilot; a multi-instance deployment needs a reviewed privacy-preserving
  shared store with TTL. Four-digit PIN limitations and existing session security
  should be assessed before increasing pilot scope.
- Local generalized geographic base from [US Census TIGERweb](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb)
  State_County layer 0 (states MA, RI, NH, CT, VT, ME, NY) and Transportation layer
  0 (interstates, bounding box -73.9,40.5,-69.7,43.4) and 3 (secondary roads, -72.1,41.5,-70.4,43.1), retrieved December 26, 2026.
  Government base-map data is not live traffic or navigation. Coordinates are
  never sent to a map provider; zoom follows the driver positions locally.
- ETA with road traffic, background native tracking, route history, or passenger
  sharing are not implemented. Do not claim those features work in this phase.

## Pilot sign-off

1. In isolated QA enable only a fictitious pilot driver; simulate location.
2. Test explicit refusal, active-trip opt-in, live position, 45-second stale label,
   explicit stop, trip completion, reassignment, expiry, browser visibility, automatic consented foreground resumption,
   logout, unauthorized roles, and that no other driver or customer sees positions.
3. Test on a consenting driver's real iPhone/Android while stationary. Confirm the
   device controls, map and disconnect indication. Explain browser limitations.
4. Roll out only after consent and operational validation; remove the allowlist
   or set the feature flag false to disable instantly on next restart.

## One-action departure pilot (2026-12-28)

`DRIVER_LIVE_GPS_REQUIRED_ON_DEPARTURE=true` enables the new mandatory departure gate **only for the existing explicitly allowlisted GPS pilot drivers**, and only when `DRIVER_LIVE_GPS_ENABLED=true`. Keep the new switch off in production until a parked, consented physical-device test has succeeded. Never add a driver to the pilot without their direct informed agreement. Existing nonpilots and older optional mode keep their ordinary departure flow.

The assigned driver sees the GPS notice when accepting (explicit consent in the open session), then taps **En camino** once. If an earlier acceptance/session lacks that consent, show the consent notice at departure. The phone requests its own location permission if needed; the server requires a fresh initial point, locks the driver to one active trip, records departure and its normal alert, then issues a trip/session-bound GPS token and publishes only the latest point in private dispatch memory. The driver can stop sharing at any time; no collection before departure, after finishing, or from an unrelated trip. If permission or a valid reading is unavailable, do not record a GPS-confirmed departure: tell the driver to contact dispatch while parked. No silent retry after refusal. The map distinguishes accepted awaiting departure, live, old/paused, and no confirmed GPS. Do not treat a dot as proof of identity or route adherence.

iPhone Safari/PWA can suspend GPS when the device is locked or Waze/another app is open. The last point must be labelled paused/stale, never displayed as live; foreground resume in the same open session follows existing v2 explicit consent. Native background tracking remains a separate real-device validation. Never require the driver to handle the phone while moving.

Tests: local route and GPS HTTP handlers with isolated PostgreSQL (PGlite), synthetic mobile Chromium viewport with fictitious data and geolocation; no real trip, driver, payment, or SMS. Real iPhone background/power/network behaviors are not inferred from these tests. No changes to existing prices, Stripe activation, booking or passenger screen.
