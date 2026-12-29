# Pimentel VIP Entertainment

The existing app and its service worker remain in place. Install VIP separately at `/passenger/vehicle-1/vip/` (Suburban), `/passenger/vehicle-2/vip/` (other company profile), or `/passenger/ipad-backup/vip/` (backup). VIP defaults to full Pimentel branding on Suburban and neutral mode on the other-company screen, independently of the old app. The backup defaults to inheriting its old mode and tip policy. The administrator can change VIP mode for each device independently. The VIP settings table does not alter existing screen, reservation or payment records. The private control is in **Pantallas de pasajeros → Administrar Pimentel VIP Entertainment** and requires an authenticated admin session. "Restore" swaps the current and previous configurations for the selected screen only. A revision conflict fails without overwriting another session's changes.

## Media and credits

Music by Kevin MacLeod (incompetech.com), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). All MP3s re-encoded for playback. Official source pages:

- BossaBossa (USUAN1600055), Latin
- Off to Osaka (USUAN1100128), jazz
- Reawakening (USUAN1400017), instrumental
- Life of Riley (USUAN1400054), pop
- Continue Life (USUAN1100282), relaxing

Source format: https://incompetech.com/music/royalty-free/index.html?Search=Search&isrc=USUAN1600055 (replace ISRC as applicable).

“Ride in style” uses original company-approved footage and an edited BossaBossa excerpt. “New England views” uses an edited Continue Life excerpt and credited tourist images; see [photo licenses](../slides/CREDITS.md). The image frames derived from CC BY-SA imagery retain their original licenses. Neither video autoplays on selection. Passengers do not sign into any service. On iPadOS use the hardware volume buttons or the on-screen mute button.

## Test before retiring the old icon

1. In Safari, open the correct route, wait for the welcome page, and use Share → Add to Home Screen (enable “Open as Web App” if shown). Keep the old icon until verified.
2. Open the new green icon. Check mode, English/Spanish, 60-second cover, tap-to-return, enlarged QR codes, both video controls and all three tip QR codes without completing a transaction. Confirm music only starts upon touching Play. Check the volume buttons.
3. In the private panel, select one screen and use Preview. Publish a reversible welcome message to that screen, confirm the second remained unchanged, and then Restore. Presence is a best-effort last signal reported in standalone mode, not proof that the device is online.
4. While parked, stop the browser on the desired screen and use Settings → Accessibility → Guided Access to enable it. Open VIP, triple-click the iPad’s top button, choose Guided Access and leave **Touch** enabled. Start. The configured passcode or biometric authentication is required to end the session. Confirm Guided Access on the correct app only.
5. After opening successfully online, use airplane mode to confirm the shell, cached screens and games still load. Music and videos may require connectivity; no personal information is stored in the offline cache.


## Optional split view

On any of the three VIP tablets, tap **Split view** to keep existing entertainment on the left and a rotating information card on the right (65/35 on landscape tablets). Tap **Full view** to restore the existing presentation. The choice stays on that device, independently of the other devices, unless disabled by the administrator. The existing VIP settings panel exposes a per-screen **Modo de pantalla dividida** switch. Older saved settings default to making the option available.

Pimentel mode shows company photographs, the current vehicle-specific booking QR when enabled, and the published business phone. Neutral/partner mode displays scenic photographs only, without Pimentel booking or phone details; its existing dock remains unchanged. A separately configured review QR may appear in its side card. No new reservation, payment, or driver screen is created.

Embedded YouTube is an optional passenger-initiated feature with normal Internet, provider and device restrictions; no audio starts automatically, and closing the player removes the iframe. Local games, media controls, reviews and tips retain their original entry points. The physical iPad/Android installation must still be tested with the owner while parked.
