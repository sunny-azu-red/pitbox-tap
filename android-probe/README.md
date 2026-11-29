# KTM OBD probe (Android)

A small, one-screen Android app that talks to a **Vgate iCar Pro BLE 4.0** (ELM327) adapter over Bluetooth LE, without pairing. It finds out how the odometer can be read from a KTM's CAN bus before any boards are ordered. Background: [../docs/ODOMETER-RESEARCH.md](../docs/ODOMETER-RESEARCH.md).

- **Passive first.**
  - *Listen 55A* watches only for the dash frame 0x55A, which carries the odometer on newer KTMs.
  - *Discover* lists every CAN ID the bike broadcasts, with its rate and data.
  - Both send only adapter (AT) commands. `ATCSM1` asks the ELM327 to monitor silently, with no ACKs.
- **Requests second**, on the buttons marked `*`:
  - Supported PIDs, PID A6 (odometer), PID 0D (speed), VIN.
  - These are standard, read-only OBD-II queries.
- **Manual box:**
  - Allows AT commands and only read-only services 01, 09 and 22.
  - Refuses session control, resets, security access, writes, routines and DTC clearing before anything is sent.
- **Every session is logged** to the app's storage as `probe-<bike>-<time>.txt`. **Share log** sends the file anywhere (Drive, email, chat) so it can be analysed.
- **Simulated mode** runs the whole app against a fake ELM327 and bike. The scenarios are: 0x55A broadcast; PID A6 only; silent bus.

Requirements: Android 12+ (built for a Pixel 9 Pro XL). Package `dev.ktmodo.probe`. It has no Internet permission.

## Build (WSL, user-local toolchain)

```sh
T=~/.local/android-toolchain
export JAVA_HOME=$T/jdk17 ANDROID_HOME=$T/sdk
./gradlew test assembleDebug
# APK: app/build/outputs/apk/debug/ktm-obd-probe-debug.apk
```

`./gradlew test` runs:
- The parser and allowlist unit tests.
- **End-to-end runs of the real probe logic against the simulated adapter.** The simulator fragments replies, echoes commands, applies filters, overflows its buffer and hangs on purpose.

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
$ADB install -r app/build/outputs/apk/debug/ktm-obd-probe-debug.apk
```

The phone and the PC must be on the same WiFi. If WSL can't reach the phone (NAT networking), use option B.

**Option B: copy the file**
1. From Windows Explorer, open `\\wsl$\<distro>\home\seth\pcb-ble-odo\android-probe\app\build\outputs\apk\debug\`.
2. Copy `ktm-obd-probe-debug.apk` to the phone (USB or Drive).
3. Open it on the phone and allow "install unknown apps" for the Files app.

## On the bike

**Don't pair the Vgate** in Android's Bluetooth settings: that binds its Classic side. The app connects to its BLE side, which is usually called **IOS-Vlink**.

1. Plug the adapter into the bike (through your 6-pin to OBD-16 adapter). Ignition **ON**, engine off.
2. Open the app and type the bike tag, e.g. `390-2021` or `1290S-2024`. Press **Scan** and tap the ★ adapter. Grant the Bluetooth permissions the first time.
3. **1 Init.** Check for `ELM327`, the battery voltage and `ISO 15765-4 (CAN 11/500)`.
4. **2 Listen 55A** (15 s). If a km value appears, **compare it with the dash.** That's the answer.
5. **3 Discover** (about 32 s). This lists every broadcast ID. Run it with the engine off, and again with the engine running if possible.
6. **4 PIDs\*** shows whether the bike answers OBD and whether A6 is supported. Then **5 Odo A6\*** and **Speed\***.
7. Press **Share log** and send the file back.

Repeat on the other bike. Also note the odometer on each dash, so the logs can be matched.

## What the results mean

| Result | Meaning for the dongle |
|---|---|
| Listen 55A shows the dash km | Passive reading works. The firmware can stay listen-only. |
| No 0x55A, but Discover shows other 1 Hz IDs | One may hold the odometer. Compare the log against the dash km, or record a short ride. |
| PIDs lists A6 | A standard request works. The firmware sends `01A6` rarely. |
| Nothing at all | Check the 6-pin adapter pinout (CAN-H / CAN-L / GND) and that the ignition is on. |

## Files

| File | What |
|---|---|
| `Probe.kt` | The probe sequences, in plain Kotlin. Used by the buttons and the tests. |
| `Elm.kt` | ELM327 parsing, PID decoding, 0x55A decoding and the command allowlist |
| `ElmLink.kt` | Link interface, plus prompt/line framing shared by the real and simulated links |
| `BleElmLink.kt` | BLE GATT link (auto-detects the adapter's serial characteristic) |
| `SimElmLink.kt` | Simulated ELM327 and bike scenarios |
| `MainActivity.kt` | The one screen: scan, buttons, log, share |
| `SessionLog.kt`, `LogProvider.kt` | Log files and sharing them |
