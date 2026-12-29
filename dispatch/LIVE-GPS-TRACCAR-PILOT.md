# Traccar Client pilot — free companion, existing dispatch map

**Default OFF, synthetic QA only until real-device consent and sign-off.**
This uses the free official Traccar Client on iPhone/Android, not the hosted
Traccar service, public demo, Apple Developer membership, or a new server.
The app sends GPS to a dedicated endpoint on the existing dispatch server.
Existing hosting/data costs remain; no guarantee of exact reporting cadence.

Official upstream source was also inspected on December 26:
- https://github.com/traccar/traccar-client/blob/main/lib/settings_screen.dart — string ID,
  HTTPS endpoint and settings confirmation; advanced offline buffer and stop detection.
- https://github.com/traccar/traccar-client/blob/main/lib/preferences.dart — defaults to
  public demo URL, buffered uploads and lower cadence. Never enable Tracking with defaults.
- https://github.com/traccar/traccar-client-sdk/blob/main/core/src/commonMain/kotlin/org/traccar/client/HttpUploader.kt
  — `submitForm` POST includes id, lat, lon, timestamp in whole epoch seconds, accuracy and optional telemetry.
  The form fixture now matches this real wire format.
- https://github.com/traccar/traccar-client-sdk/blob/main/core/src/iosMain/kotlin/org/traccar/client/IosLocationSource.kt
  — enables background location, may request Always permission; accepts When In Use
  when already authorized; stop calls both CoreLocation stop methods.
- https://github.com/traccar/traccar-client/blob/main/lib/push_service.dart — external client
  may request push notifications and register a notification token. The dispatch endpoint
  rejects notification-only bodies and does not implement notification registration,
  remote tracking commands or token forwarding. Deny notification permission for our pilot.
  Traccar is external software using Firebase for diagnostics and messaging; review its
  own privacy disclosures. Our dispatch backend does not share GPS with another provider.
  Do not claim all external-app telemetry is disabled.

Official sources:
- https://www.traccar.org/client/
- https://www.traccar.org/client-configuration/
- https://www.traccar.org/osmand/
- https://www.traccar.org/traccar-client-sdk/
- https://apps.apple.com/us/app/traccar-client/id843156974

## Safety and driver setup, while parked
1. Test on a consenting pilot only, with an active assigned trip, and only after
   a separate deployment review. Keep existing web pilot and approved ID scope.
   Enable `DRIVER_LIVE_GPS_TRACCAR_ENABLED=true` and the separate `DRIVER_LIVE_GPS_TRACCAR_PILOT_IDS` allowlist only in isolated QA until approved. An empty secondary allowlist disables it for everyone.
2. Install the official free app; keep it disabled. Do not accept defaults such
   as the public demo server. In the authenticated dispatch driver view, check
   the separate background consent, generate a private trip credential, and
   enter Server URL and Device Identifier in Traccar. No phone number is used.
   Do not distribute, log, screenshot, or share the identifier with others.
3. Use HTTPS on the dispatch host. Turn off Offline buffering (if unavailable,
   do not proceed). For a short controlled test: Accuracy Highest, Interval 20s,
   Distance 0, Angle 0, Heartbeat 60s if available, Stop detection OFF. This uses
   more battery. Restore less demanding settings after the test, if appropriate.
   Test moving and stationary behavior; the OS may pause transmission.
   Ensure only POST body format, not URL parameters. Decline notifications (not
   required). Grant location permissions personally only if desired. iOS may
   present an Always prompt; the driver can deny or change permission. Sharing
   is voluntary. Explicitly start Tracking from Traccar's UI.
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
- No extra device telemetry stored by dispatch, no history, no database changes, no third
  party GPS or map calls by dispatch. Phone OS and the app itself have their own permissions.
  The guide requires disabling offline buffering; real versions must be checked.
- Actual iOS App Store app compatibility, permission flows, background cadence,
  battery/phone impact and consent are not confirmed by mocked HTTP requests.
  Do not claim genuine locked-screen functionality until a real controlled test
  succeeds. Existing web GPS behavior is preserved when this flag is off.

## QA
Run `npm run check` in dispatch, and `scripts/live-gps-ui-smoke.cjs` with an
isolated Chromium and Playwright. Fixtures simulate a driver/role, active trip,
private form and JSON packets, and hidden web page without any external GPS.

`tests/traccar-session.test.js` additionally exercises signed express-session
cookies with a real isolated MemoryStore, separate driver/admin accounts,
logout and re-login, independent revocation, slow database queries with
concurrent revocation/logout, trip reassignment/completion, in-flight duplicate
rejection, and the six-hour hard cap. The external position packet never needs
a browser cookie; the server verifies the original consenting session. This
is not a live PostgreSQL or real iPhone test.


**Dec. 29 update:** Rebased onto the one-action departure and planned-route code. Keep the original driver foreground departure confirmation. The pilot is an explicit handover from that already-active consent session; the external app must be personally started and stopped, no remote activation. It remains off and unconfigured for production. The pilot user can revoke it even while the background app itself is open. A dedicated synthetic test verifies the integration with the newest dispatch; genuine locked-screen delivery still requires a consenting parked iPhone. No dedicated new server or Apple purchase authorized.

**Dec. 29 physical QA:** A consenting owner tested his own iPhone while parked against an isolated private server with no genuine trips: 44 accepted reports in total, including screen lock, Google Maps and Waze, and a confirmed manual stop plus server revocation. This supports background operation on that device and those settings, not a guarantee in traffic or across phones. Setup has explicit individual copy buttons and a manual fallback, to avoid putting per-trip credentials into deep-link URLs, QR codes or messages. The pilot remains OFF in production. Road use, driver-by-driver consent, and permission/battery/network differences still need validation before rollout.