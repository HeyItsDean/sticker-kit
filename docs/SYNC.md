# Syncing two devices

More, Sync with another device. Show a code on one device and scan or type it on the other. Your stickers go straight between the two devices, with no account and no server holding them.

## How a transfer survives a bad connection
- Both devices send and receive at the same time, a few pictures in flight at once, so the link is never idle.
- Each picture is stored the moment it arrives and checked against its hash. A damaged one is skipped and fetched by the next sync.
- If the connection drops (the phone dozed off, Wi-Fi hiccuped), the dialog reconnects with the same code, up to 5 times, and carries on. Nothing needs saving for that: a new sync only asks for what is still missing, so starting again is resuming. Pictures already received are not sent again.
- Silence while the page is in the background does not count as a stall, and coming back to the front starts the count again.
- The screen is kept on while a sync runs (the browser's Wake Lock, or on Android a screen-on flag and a CPU wake lock held by `KeepAwakePlugin`). It is released when the sync ends, and after an hour at most.
- The progress line shows bytes moved, speed and time left. The sender tells the receiver the total up front (`plan` message), so the numbers are real, not guessed.

## When a connection opens but nothing moves
"Connects but does not transfer" means the link reported itself open while no data crossed it. These guards make that visible and self-healing:
- After connecting, the other device's first message (its hello, a few bytes) must arrive within 15 seconds (`FIRST_MESSAGE_MS`). If not, the sync fails with "Connected, but nothing came through" and, because that is not a fatal error, the auto-resume opens a fresh connection with the same code. A one-time send does not use this watchdog, because it waits on a person's answer.
- The log (Details, then Copy diagnostics) now starts with the app version and device, and holds a snapshot of the WebRTC route when the connection is made and when it stalls: ICE state, whether the route is `host` (same network), `srflx` (through the internet) or `relay`, bytes each way on the route, and the data channel state. One pasted log says whether the route or the sync is at fault.
- Bluetooth: the hello and the code check each get 20 seconds (`STEP_MS`) instead of the whole two-minute wait. The Android plugin reports each setup step (`Bluetooth: ...` lines in the log), gives up with the step name if setup takes over 20 seconds, looks up services even if the phone never answers the packet-size request, and treats a device that is already sending as connected even if its subscription never reached us.
- **Send as a file** (on the first screen and on every error screen) always works: it exports the library or the chosen collections as a ZIP through the system share sheet (Quick Share, Nearby Share, Bluetooth, any chat app). The other device opens it with Sticker Kit, or uses Add and picks it. Nothing it already has is added twice.

## Testing without a phone
- `node e2e/sync-loopback/run.mjs [stickers] [kbEach]` runs two real browser contexts with real WebRTC and a tiny local relay (no internet needed) and checks both libraries end up holding everything.
- `node e2e/sync-dialog.mjs` (after `pnpm build:web`) opens the Sync dialog at 360 px and checks the buttons are reachable.
- Unit tests cover the watchdogs, the route description and the Bluetooth step timeouts. Real Bluetooth radios, Android WebView WebRTC and carrier networks can only be tested on devices.

## Bluetooth, when the internet route cannot connect
When the connection fails, the error screen offers Bluetooth. It carries the same messages as the internet route, so the sync itself is unchanged. It is slower (expect tens of KB per second; a library with hundreds of MB will take a long time) and needs the two devices close together.

Bluetooth Low Energy has two roles. The *peripheral* waits to be found; the *central* looks and connects. A web page can only be a central. So the device that shows the code must be one that can be a peripheral, and the device where the code is typed must be a central.

| This device | Can show the code (wait) | Can type the code (look) | How |
|---|---|---|---|
| Android app | yes | yes | `BlePlugin` (our own, in Java) |
| Chrome / Edge on desktop or Android (web app) | no | yes | Web Bluetooth |
| Chrome / Edge extension side panel | no | yes (untested) | Web Bluetooth |
| Desktop app on Windows | no | probably (Edge WebView) | Web Bluetooth, untested |
| Desktop app on macOS / Linux | no | no | the system web views have no Web Bluetooth |
| Safari, Firefox, iOS | no | no | no Web Bluetooth |

So these pairs work: **phone with phone**, **phone with a Chrome or Edge browser**, **phone with the Chrome or Edge extension**. Desktop with desktop does not, because neither side can wait to be found. A native desktop Bluetooth plugin (Tauri) would add the central role on macOS and Linux; it was left out because it adds a native dependency that cannot be tested here.

### How the Bluetooth link is built (packages/app/src/sync/ble.ts)
1. The central subscribes, then both sides swap a random nonce (HELLO). The peripheral also says how big a packet may be.
2. A key is made from the pairing code and both nonces with PBKDF2 (100,000 rounds, SHA-256). The code never travels. Each message is encrypted with AES-GCM; each side first proves it holds the key.
3. A neighbour's phone that connects first with the wrong code is turned away, and the waiting device keeps waiting for the right one.
4. Messages are cut into packets that fit the link. The receiver acknowledges as it goes, and the sender never has more than 48 packets unacknowledged, so a slow link is not flooded.

What each platform supplies is a small `BlePort` (write a packet, hear packets, hear the link close). Tests use an in-memory pair and run a whole library sync across it.

## Things this does not do
- A one-time send or receive of collections is all-or-nothing, so it does not auto-resume (a full sync does).
- A foreground service is not used. The screen stays on and the CPU is held awake, but if Android kills the app in the background the sync stops until the app is opened again, then resumes.
- If one device finishes and leaves while the other missed the last file, the other cannot reconnect to nobody. It shows the error; syncing again picks it up.
