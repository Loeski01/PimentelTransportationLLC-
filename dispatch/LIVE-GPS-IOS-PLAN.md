# iPhone: continuous GPS while using another app

## Decision

The real web pilot delivered a location to the administrator, then stopped
sharing. A PWA cannot reliably execute GPS updates with the phone locked or
another app foregrounded. Browser version 2 resumes only when the user returns
to the visible app AND the same active assigned trip is revalidated, after
explicit v2 consent. It is not background tracking.

For reliable iPhone background updates, build a signed native driver app
(or a native GPS companion app for the existing dispatch), using Apple
Core Location. Do not attempt to circumvent iOS suspension. Apple's
[Handling location updates in the background](https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background)
and [requestWhenInUseAuthorization](https://developer.apple.com/documentation/corelocation/cllocationmanager/requestWhenInUseAuthorization%28%29)
documentation confirms starting an authorized location session while foreground,
with the Location Updates background capability, can continue when backgrounded.
Do not request Always access for this per-trip approach. An OS force-quit,
permission revocation, network loss or other OS action can still interrupt
updates; report freshness honestly.

## Native pilot architecture

- Native authentication using the existing driver-ID + PIN service over HTTPS;
  a separate session cookie in ephemeral networking storage, never logged or
  passed in URLs. Keep existing trip controls and admin role separation; do
  not add a supervisor-controlled remote GPS start.
- On the driver's own visible screen, select only that driver's already-active
  assigned trip and show an explicit native-specific consent notice: location
  may continue while another app is visible or the device is locked, only until
  this trip completes, is reassigned, or permission is revoked; Stop button
  and iOS location indication always honored. Request When In Use from that action.
- Core Location: start while foreground with `allowsBackgroundLocationUpdates`
  and `showsBackgroundLocationIndicator` enabled for the active consent session.
  Throttle network submissions to about 20 seconds, discard previous/cached
  samples when not fresh. Send only current coordinates, accuracy, observed
  time and ephemeral sharing token over HTTPS to the existing private GPS API.
  No third-party routing service, analytics, passive tracking, history, or tracking
  outside active trips.
- Backend must recognize a specific **native-v1 consent version** only after
  native client review and testing; each submit still checks driver's session,
  assignment, service state and allowlist. Expire stale locations and reject
  after trip end/login expiry. App stops local Core Location on explicit stop,
  failed/revoked eligibility, logout, loss of authorization, or prolonged
  inability to validate against server. Never restart after force-quit/boot
  without a fresh consent. Keep tokens/coordinates in memory.
- Testing: simulated GPS with mock backend, real stationary consenting iPhone
  pilot, lock screen/foreground another app/reopen, location indicator,
  permission revoke/Stop/logout/end, stale link and offline behavior. Verify the
  admin sees fresh signal during app switch without coordinates in any logs.
- Distribution: build/sign in Xcode on macOS, sign with the business's Apple
  Developer account, use TestFlight or an appropriate Apple-supported
  distribution channel. Apple's [distribution guide](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)
  explains the developer membership requirement for TestFlight. No purchase,
  membership enrollment or app submission without the owner's authorization.

## Release gates

The web resumption patch is separate and can be safely tested without Apple
credentials. A native source prototype is not a signed or installed iPhone app.
Do not label this feature complete until the device lock and navigation-app
switch pass on a consenting iPhone with real installation. Keep the production
pilot allowlist restricted until approved. No live trip, billing or database
migration is required for the initial companion feasibility work.
