# RangeLogix Timer for iPad

The iPad twin of the Fire tablet app (`D:\projects\rangelogix-fire`): the RangeLogix website full
screen, plus a Bluetooth link to a shot timer. When the timer records a string, the time goes straight
into Range Entry's **Raw time** box, live as each shot lands, and is corrected from the timer's own
full string when it stops. The Range Officer checks it and taps **Save score** as usual. CSV import on
the site stays as the backup.

Safari on iPad has no Web Bluetooth, which is why this is an app and not just the website.

It runs the **same page script** as the Fire app (`Core/PageBridge.swift`, tested character for
character against it), so the site needs no iPad-specific code. The Commander driver, the string
logic and the demo timer are line-for-line ports, with the Fire app's unit tests ported too.

## Timers

| Timer | Status |
|---|---|
| AMG Lab Commander | Supported, same decoding as the Fire app. Not yet tried on a real Commander. |
| Anything else | Shows under **Show all devices**. Picking it offers to **record** everything it sends (Diagnostics › Share log), so a driver can be written. |

## Using it

1. Open the app and sign in to RangeLogix as usual.
2. Tap **Connect timer**, allow Bluetooth, turn the timer on and pick it. The app remembers it and
   reconnects by itself (on launch, when the timer is switched off and on, or comes back into range).
3. On Range Entry, pick the shooter and the course. Shoot. The raw time fills in. Tap **Save score**.
   - **Start** starts the timer from the iPad. **Fill time** types the last string's time again.
4. **Diagnostics** shows iPad checks and the Bluetooth log. **Share log** sends it by Mail or Messages.
5. **Demo timer** at the bottom of the picker fakes a Commander for demos and App Review.

The screen stays awake while the app is open. Site `alert`/`confirm` dialogs, file pickers, the
camera (Shot Tracker) and CSV downloads (shown as a share sheet: Save to Files, Mail...) all work.
Links off the site open in Safari.

## Build and test

There's no Mac needed: GitHub Actions builds it on a Mac runner (`.github/workflows/ipad.yml`) on
every push that touches `ipad/`, and runs the unit tests plus UI tests that drive the app with the demo
timer against a bundled copy of Range Entry's raw-time box (`Resources/test-range.html`).

On a Mac: `brew install xcodegen`, then in this folder `xcodegen` and open `RangeLogixTimer.xcodeproj`.
The project file is generated from `project.yml` and not kept in git.

The iOS simulator has no Bluetooth, so the real timer can only be tested on an iPad.

## TestFlight

Run the **iPad app** workflow by hand with **testflight** ticked. It needs these repository secrets:

| Secret | What |
|---|---|
| `APPLE_TEAM_ID` | The 10-character Team ID (developer.apple.com › Membership) |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect › Users and Access › Integrations › Team Keys |
| `ASC_KEY_P8` | The contents of that key's `.p8` file |

The app record (bundle ID `com.rangelogix.timer`) must exist in App Store Connect first. Signing is
automatic: Xcode creates the certificate and profile with the API key. Build numbers are the
workflow run number.
