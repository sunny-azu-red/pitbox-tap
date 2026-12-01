# Pitbox Tap probe (Android)

A small, one-screen Android app that talks to a **Vgate iCar Pro BLE 4.0** (ELM327) adapter over Bluetooth LE, without pairing. It finds out how the odometer can be read from a KTM's CAN bus before any boards are ordered. Background: [../docs/ODOMETER-RESEARCH.md](../docs/ODOMETER-RESEARCH.md).

- **A Deep scan** is the one-trip run (run 2): engine running, as long as you let it, ending with one `DEEP SUMMARY` line. It does everything below the passive way first, then the read-only diagnostic scan. **B Wheel watch** and **C Key cycle** follow it. **[../docs/PROBE-GUIDE.md](../docs/PROBE-GUIDE.md) is the step-by-step guide for the bikes.**
- **▶ Run all** is the short run 1 sequence, about three minutes, ending with one `SUMMARY` line (bike, odometer, VIN, dash-km candidates). **[../docs/PROBE-GUIDE.md](../docs/PROBE-GUIDE.md) is the step-by-step guide for the bikes.**
- **Passive first.**
  - *Listen 55A* watches only for the dash frame 0x55A, which carries the odometer on newer KTMs.
  - *Discover* lists every CAN ID the bike broadcasts, with its rate, data and printable ASCII.
  - *Capture* then filters on one ID at a time and logs every distinct payload, with how many values each byte took. Bytes that change on every frame (rolling counters, checksums) are masked, so each multiplexed page shows as one line. A monitor cut short by `BUFFER FULL` starts again until the ID's window is used up.
  - The deep scan's Discover listens 10 s per range and splits any range that overflows into halves, down to single IDs, so a slow ID hidden among fast ones still shows up. It also listens for 29-bit frames on protocol 7.
  - *Key cycle* listens while the rider turns the key off and on, three times over different ID ranges, for values sent only at shutdown or wake-up.
  - **Dash km:** type the odometer from the dash before Run all or Capture. The captured payloads are searched for it (2-4 byte fields, both byte orders, 1 km / 0.1 km / 10 m / 1 m per bit) and every match is logged as a `candidate`.
  - All of these send only adapter (AT) commands, and set their own state first: fixed protocol 6, so the adapter never runs a transmitting protocol search; `ATCSM1`, silent monitoring with no ACKs; raw frame display. They work without Init.
- **Requests second**, on the buttons marked `*`. All are read-only, and every one is checked by `Elm.checkRequest` before it is sent:
  - Supported PIDs, PID A6 (odometer), PID 0D (speed). The deep scan reads every supported PID and mode 09 item, including PID 31 (km since the fault codes were cleared).
  - VIN: mode 09 PID 02, then UDS `22 F190`. Multi-frame replies are reassembled.
  - **Diagnostic scan** (deep scan only):
    1. `22 F190` to each request ID in 0x700–0x7FF, to find the modules that answer. It skips 0x7DF, 0x7E8–0x7EF and any broadcast ID, and refuses to run if a module broadcasts in that range. A module counts only if it answers twice.
    2. For each module: identification DIDs F180–F19F; KWP2000 `1A` and `21 00..FF` if it speaks them; stored fault codes with their snapshot and extended data (`19 02/04/06`), which often record the mileage.
    3. A DID sweep (`22 xxxx`), likeliest ranges first (identification, F4xx, DDxx, low manufacturer ranges, FD00–FEFF), all modules per range, then the rest of the 65536, until Stop. About 50 ms a read.
    4. Every positive reply is searched for the dash km and logged. A match counts as an `ODOMETER CANDIDATE` (log and screen) only if a second read gives the same bytes; a broadcast match only if the same bytes appear in at least 3 frames. Others are logged as weak.
  - **Safeguards:** every adapter setting a request depends on (protocol 6, CAN auto-formatting, header, reply filter) must be confirmed with `OK`, or the step stops without sending. Flow control is sent to the module's own request ID (`ATFCSH`), never left to the adapter's guess. The scan refuses to run if Discover decoded no traffic, since the broadcast IDs are what keeps requests off normal traffic. A phase that fails is logged and the deep scan goes on with the next one. After 32 silent reads from a module that was answering, the adapter is set up again and those reads repeated.
  - **Not covered:** replies on 0x600–0x6FF when a module broadcasts there (the 1290 does). A broadcast passing the reply filter would keep the adapter waiting after every request.
- **Manual box:** strict allowlists, checked before anything is sent.
  - Adapter commands: only a short list of harmless AT commands. `ATSH` is limited to the diagnostic range 0x700–0x7FF, except the reply IDs 0x7E8–0x7EF.
  - Bus services: only the read-only 01, 09, 19 (report types), 1A, 21 and 22.
  - Only letters, digits and spaces are accepted, so a pasted line break can't add a second command.
  - Refused: flow-control tricks (`ATFC…`), CAN IDs outside 0x700–0x7FF, raw mode (`ATCAF0`), session control, resets, security access, writes, memory reads, routines and DTC clearing.
  - CAN auto-formatting is forced on before every manual bus request.
- **Never repeats a command by accident.** On an ELM327 a bare CR repeats the last command, so the app stops monitors and busy commands with a space. After a timeout it re-syncs with `ATI`.
- **Stop:** while a step runs, *Disconnect* turns into *Stop*. The step finishes its current request and writes its summary; if it hasn't after 6 s, the app cuts the connection. The screen stays on while a step runs. If the adapter is unplugged or goes out of range, the app says "Connection lost" right away.
- **Adapter setting:** `ATSP6` is stored in the adapter. If the adapter was on automatic protocol when Init ran, the app sets it back to automatic (`ATSP0`) on Disconnect, so it behaves as before in your car.
- **Every session is logged** to the app's storage as `probe-<bike>-<time>.txt`. **Share log** sends the file anywhere (Drive, email, chat) so it can be analysed.
- **Simulated mode** runs the whole app against a fake ELM327 and bike. The scenarios are: 0x55A broadcast; PID A6 only; odometer in a multiplexed 0x540; odometer only by diagnostic read (a dash module with a DID, a stored fault code and a KWP2000 module); silent bus. In simulated mode the deep scan uses short windows, so a dry run reaches the diagnostic scan in about a minute.

Requirements: Android 12+ (built for a Pixel 9 Pro XL). Package `dev.ktmodo.probe`, an ID kept from before the project was named Pitbox Tap so that installed copies update in place. It has no Internet permission.

## Build (WSL, user-local toolchain)

```sh
T=~/.local/android-toolchain
export JAVA_HOME=$T/jdk17 ANDROID_HOME=$T/sdk
./gradlew test assembleDebug
# APK: app/build/outputs/apk/debug/pitbox-tap-probe-debug.apk
```

`./gradlew test` runs 40 tests:
- 16 parser, VIN, allowlist, read-only request and km-search unit tests.
- 24 **end-to-end runs of the real probe logic against the simulated adapter.**
  - The simulator fragments replies, echoes commands, repeats the last command on a bare CR, applies filters, overflows its buffer and hangs on purpose.
  - It also records anything a real adapter would have put on the bus unsafely: raw-mode requests and automatic protocol searches.
  - It also flags any request that isn't read-only, or that goes to an ID outside 0x700–0x7FF or to a broadcast ID.
  - It can refuse chosen AT commands, to test that a refused setting stops the requests.
  - The tests assert that nothing like that happens. They also cover the independent review's findings: the manual box after Listen, passive steps without Init, BUFFER FULL in every bucket, link loss and a silent bus.

The Bluetooth layer itself (`BleElmLink.kt`) can only be tested on the phone, so it logs every service, characteristic and the first raw notifications.

## Install on the phone

**Option A: wireless debugging from WSL**
1. On the phone, turn on Developer options: Settings → About phone → tap *Build number* 7 times.
2. Then: Settings → System → Developer options → **Wireless debugging** → on → *Pair device with pairing code*.
3. In WSL:

```sh
ADB=~/.local/android-toolchain/sdk/platform-tools/adb
$ADB pair <phone-ip>:<pairing-port>      # enter the 6-digit code
$ADB connect <phone-ip>:<debug-port>     # the port shown on the Wireless debugging screen
$ADB install -r app/build/outputs/apk/debug/pitbox-tap-probe-debug.apk
```

The phone and the PC must be on the same WiFi. If WSL can't reach the phone (NAT networking), use option C.

**Option B: from a GitHub Release**

Download `pitbox-tap-probe-<tag>.apk` from the release and open it on the phone, as in option C. A release APK won't install over a copy you built yourself (it has a different signing key), so share the logs you want to keep, then uninstall that copy first. A `-debug.apk` from a release won't install over any other copy. See "Releases" in the [main README](../README.md).

**Option C: copy the file**
1. From Windows Explorer, open `\\wsl$\<distro>\<path to repo>\android-probe\app\build\outputs\apk\debug\`.
2. Copy `pitbox-tap-probe-debug.apk` to the phone (USB or Drive).
3. Open it on the phone and allow "install unknown apps" for the Files app.

## On the bike

See **[../docs/PROBE-GUIDE.md](../docs/PROBE-GUIDE.md)**. In short:
1. Ignition ON. Type the bike tag and the dash km.
2. Scan, then tap ★ **IOS-Vlink**. Don't pair it in Android's Bluetooth settings.
3. Start the engine, press **A Deep scan**, wait 30–40 minutes, press **Stop**, then **Share log**.
4. Optional **B Wheel watch** in 1st gear on the stand, then **C Key cycle** with the engine off.

## What the results mean

| Result | Meaning for the dongle |
|---|---|
| Listen 55A shows the dash km | Passive reading works. The firmware can stay listen-only. |
| VIN shown (in the SUMMARY line) | The odometer can be matched to the bike. Note whether it came via `0902` or `22F190`. |
| `candidate` lines after Capture | A field matches the dash km. Confirm it: it must stay put with the engine off and rise as the bike is ridden. |
| `ODOMETER CANDIDATE` from a diagnostic read | The module and DID that hold it. The firmware sends that one request rarely, after listening. Wheel watch shows whether it rises with distance. |
| No candidate at all | Not readable with read-only requests in the default session. The next options are owner decisions: extended session, or distance from wheel speed (PID 31 on the 390). |
| PIDs lists A6 | A standard request works. The firmware sends `01A6` rarely. |
| Nothing at all | Check the 6-pin adapter pinout (CAN-H / CAN-L / GND) and that the ignition is on. |

## Files

| File | What |
|---|---|
| `Probe.kt` | The probe sequences, in plain Kotlin. Used by the buttons and the tests. |
| `Elm.kt` | ELM327 parsing, PID decoding, 0x55A decoding, dash-km search, ISO-TP/VIN decoding and the command allowlists |
| `ElmLink.kt` | Link interface, plus prompt/line framing shared by the real and simulated links |
| `BleElmLink.kt` | BLE GATT link (auto-detects the adapter's serial characteristic) |
| `SimElmLink.kt` | Simulated ELM327 and bike scenarios |
| `MainActivity.kt` | The one screen: scan, buttons, log, share |
| `SessionLog.kt`, `LogProvider.kt` | Log files and sharing them |
