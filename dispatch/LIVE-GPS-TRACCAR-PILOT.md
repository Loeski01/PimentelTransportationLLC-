# Traccar Client pilot — free companion, existing dispatch map

**Default OFF, synthetic QA only until real-device consent and sign-off.**
This uses the free official Traccar Client on iPhone/Android, not the hosted
Traccar service, public demo, Apple Developer membership, or a new server.
The app sends GPS to a dedicated endpoint on the existing dispatch server.
Existing hosting/data costs remain; no guarantee of exact reporting cadence.

Official sources:
- https://www.traccar.org/client/
- https://www.traccar.org/client-configuration/
- https://www.traccar.org/osmand/
- https://www.traccar.org/traccar-client-sdk/
- https://apps.apple.com/us/app/traccar-client/id843156974

## Safety and driver setup, while parked
1. Test on a consenting pilot only, with an active assigned trip, and only after
   a separate deployment review. Keep existing web pilot and approved ID scope.
   Enable `DRIVER_LIVE_GPS_TRACCAR_ENABLED=true` only in isolated QA until approved.
2. Install the official free app; keep it disabled. Do not accept defaults such
   as the public demo server. In the authenticated dispatch driver view, check
   the separate background consent, generate a private trip credential, and
   enter Server URL and Device Identifier in Traccar. No phone number is used.
   Do not distribute, log, screenshot, or share the identifier with others.
3. Use HTTPS on the dispatch host. Turn off Offline buffering (if unavailable,
   do not proceed), select sufficiently frequent updates for the pilot and
   test moving/stationary behavior; the operating system may pause transmission.
   Ensure only POST body format, not URL parameters. Grant device permissions
   personally as needed and explicitly start Traccar from its UI.
4. Confirm a fresh signal, lock the screen, test a separate navigation app while
   parked and then verify on a safe controlled route; no phone handling while
   driving. Stop Traccar and revoke via dispatch when done. If radio/GPS
   interrupted or credential expires, do not ask the driver to reconfigure
   while moving.
5. Confirm that dispatch rejects old packets on completion, reassignment, stop,
   logout/expiration, inactivity or new session. Explicitly stop Traccar itself:
   dispatch does NOT control Traccar's OS location collection remotely.
   An app left running may continue to collect and attempt uploads, even though
   dispatch rejects them, so ensure the driver understands this before testing.

## Integration/security
- Separate default-off flag; also gated by existing explicit pilot allowlist.
- Individual random 192-bit trip code, hash kept only in server memory,
  no credentials in URLs. No public feed. Only authenticated admin sees positions.
- Authenticated driver must provide explicit separate consent, with current
  active trip. Each ingest checks original driver session still valid,
  eligibility and credential; late, future, pre-consent, duplicate, out-of-range,
  and unauthenticated reports rejected. Form or nested JSON POST only, size
  bounded; no URL parameters accepted, no automatic start or remote tracking.
- Ten-minute initial setup; 120-second timeout after first report, hard six-hour
  expiry. Stale label after 45 seconds; only latest point stored; restart clears
  code and positions. Revoke in dispatch at any time; driver may also stop app.
- No extra device telemetry stored, no history, no database changes, no third
  party GPS or map calls. Phone OS and the app itself have their own permissions.
  The guide requires disabling offline buffering; real versions must be checked.
- Actual iOS App Store app compatibility, permission flows, background cadence,
  battery/phone impact and consent are not confirmed by mocked HTTP requests.
  Do not claim genuine locked-screen functionality until a real controlled test
  succeeds. Existing web GPS behavior is preserved when this flag is off.

## QA
Run `npm run check` in dispatch, and `scripts/live-gps-ui-smoke.cjs` with an
isolated Chromium and Playwright. Fixtures simulate a driver/role, active trip,
private form and JSON packets, and hidden web page without any external GPS.
