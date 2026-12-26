# Pimentel Driver GPS for iPhone (development prototype, not distributed)

A separate SwiftUI companion for the existing dispatch; the driver marks the trip
En camino in the current dispatch interface, then selects that actual trip and opts
into native tracking. Uses the iOS Location Updates background capability and When
In Use permission plus the system usage indicator, activated only by driver action.
No location history, remote GPS activation, or automatic relaunch on boot/force quit.

**Production connection is OFF** in Info.plist. No credentials or actual location may
be used in this prototype. The native-specific backend consent-version handshake
must be reviewed and enabled with the pilot before any signed release. The app does
not claim to be installed, vetted by Apple, or lab-tested on actual iPhone hardware.

Build on macOS with Xcode / XcodeGen (requires xcodegen installed):

```sh
xcodegen generate
xcodebuild -project PimentelDriverGPS.xcodeproj -scheme PimentelDriverGPS -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

Device distribution requires the business's Apple Developer signing team and an
approved distribution method such as TestFlight; no enrollment or purchase here.
See dispatch/LIVE-GPS-IOS-PLAN.md for release gates. The server must keep the native
specific per-trip consent, active-trip check, one-driver pilot allowlist, token
bound session and latest-point TTL. Any future production test must be explicitly
consented and performed stationary first.
