# Pitbox Tap probe (Android)

A small, one-screen Android app that talks to a **Vgate iCar Pro BLE 4.0** (ELM327) adapter over Bluetooth LE, without pairing. It finds out how the odometer can be read from a KTM's CAN bus before any boards are ordered. Background: [../docs/ODOMETER-RESEARCH.md](../docs/ODOMETER-RESEARCH.md).

- **▶ Run all** does the whole sequence for one bike in about three minutes and ends with one `SUMMARY` line (bike, odometer, VIN, dash-km candidates). **[../docs/PROBE-GUIDE.md](../docs/PROBE-GUIDE.md) is the step-by-step guide for the bikes.**
- **Passive first.**
  - *Listen 55A* watches only for the dash frame 0x55A, which carries the odometer on newer KTMs.
  - *Discover* lists every CAN ID the bike broadcasts, with its rate, data and printable ASCII.
  - *Capture* then filters on one ID at a time and logs every distinct payload, with how many values each byte took. That shows multiplexed frames and slow counters, which Discover's first/last columns miss.
  - **Dash km:** type the odometer from the dash before Run all or Capture. The captured payloads are searched for it (2-4 byte fields, both byte orders, 1 km / 0.1 km / 10 m / 1 m per bit) and every match is logged as a `candidate`.
  - All three send only adapter (AT) commands, and set their own state first: fixed protocol 6, so the adapter never runs a transmitting protocol search; `ATCSM1`, silent monitoring with no ACKs; raw frame display. They work without Init.
- **Requests second**, on the buttons marked `*`. These are standard, read-only queries:
  - Supported PIDs, PID A6 (odometer), PID 0D (speed).
  - VIN: mode 09 PID 02, then UDS `22 F190`. Multi-frame replies are reassembled.
- **Manual box:** strict allowlists, checked before anything is sent.
  - Adapter commands: only a short list of harmless AT commands. `ATSH` is limited to the OBD request IDs 7DF/7E0–7E7.
  - Bus services: only the read-only 01, 09 and 22.
  - Only letters, digits and spaces are accepted, so a pasted line break can't add a second command.
  - Refused: flow-control tricks (`ATFC…`), arbitrary CAN IDs, raw mode (`ATCAF0`), session control, resets, security access, writes, routines and DTC clearing.
  - CAN auto-formatting is forced on before every manual bus request.
- **Never repeats a command by accident.** On an ELM327 a bare CR repeats the last command, so the app stops monitors and busy commands with a space. After a timeout it re-syncs with `ATI`.
- **Stop:** while a step runs, *Disconnect* turns into *Stop*, which aborts it. If the adapter is unplugged or goes out of range, the app says "Connection lost" right away.
- **Adapter setting:** `ATSP6` is stored in the adapter. If the adapter was on automatic protocol when Init ran, the app sets it back to automatic (`ATSP0`) on Disconnect, so it behaves as before in your car.
- **Every session is logged** to the app's storage as `probe-<bike>-<time>.txt`. **Share log** sends the file anywhere (Drive, email, chat) so it can be analysed.
- **Simulated mode** runs the whole app against a fake ELM327 and bike. The scenarios are: 0x55A broadcast; PID A6 only; odometer in a multiplexed 0x540; silent bus.

Requirements: Android 12+ (built for a Pixel 9 Pro XL). Package `dev.ktmodo.probe`, an ID kept from before the project was named Pitbox Tap so that installed copies update in place. It has no Internet permission.

## Build (WSL, user-local toolchain)

```sh
T=~/.local/android-toolchain
export JAVA_HOME=$T/jdk17 ANDROID_HOME=$T/sdk
./gradlew test assembleDebug
# APK: app/build/outputs/apk/debug/pitbox-tap-probe-debug.apk
```

`./gradlew test` runs 29 tests:
- 13 parser, VIN, allowlist and km-search unit tests.
- 16 **end-to-end runs of the real probe logic against the simulated adapter.**
  - The simulator fragments replies, echoes commands, repeats the last command on a bare CR, applies filters, overflows its buffer and hangs on purpose.
  - It also records anything a real adapter would have put on the bus unsafely: raw-mode requests and automatic protocol searches.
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
1. Ignition ON, engine off. Type the bike tag and the dash km.
2. Scan, then tap ★ **IOS-Vlink**. Don't pair it in Android's Bluetooth settings.
3. Press **▶ Run all**, wait about three minutes, then **Share log**.

## What the results mean

| Result | Meaning for the dongle |
|---|---|
| Listen 55A shows the dash km | Passive reading works. The firmware can stay listen-only. |
| VIN shown (in the SUMMARY line) | The odometer can be matched to the bike. Note whether it came via `0902` or `22F190`. |
| `candidate` lines after Capture | A field matches the dash km. Confirm it: it must stay put with the engine off and rise as the bike is ridden. |
| No 0x55A and no candidate | The odometer isn't broadcast where the Vgate listens. Next: read-only UDS requests to each ECU (`ATSH7E0`..`7E7`, then `22xxxx`). |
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
