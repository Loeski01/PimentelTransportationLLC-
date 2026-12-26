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
- Driver can stop immediately. GPS stops on hiding/leaving the app, logout,
  completion when trip status refreshes, denied permission, and server rejection.
  Restart requires a fresh opt-in. Unreachable device's last point is marked
  stale after 45 seconds and is discarded after 120 seconds. The server never
  presents a position for a finished, cancelled, reassigned or inactive trip.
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
   explicit stop, trip completion, reassignment, expiry, browser visibility,
   logout, unauthorized roles, and that no other driver or customer sees positions.
3. Test on a consenting driver's real iPhone/Android while stationary. Confirm the
   device controls, map and disconnect indication. Explain browser limitations.
4. Roll out only after consent and operational validation; remove the allowlist
   or set the feature flag false to disable instantly on next restart.
