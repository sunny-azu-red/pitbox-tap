# Probing the bikes: field guide

How to run the probe app on both bikes and bring back results that answer two questions:
- **Can the odometer be read from the CAN bus?** This one is critical.
- **Can the VIN be read?** This one is optional; it lets each odometer reading be matched to its bike.

App details: [../android-probe/README.md](../android-probe/README.md). Background: [ODOMETER-RESEARCH.md](ODOMETER-RESEARCH.md).

## What you need
- Pixel with the app installed. See "Install on the phone" in the app README.
- Vgate iCar Pro BLE 4.0, plus the 6-pin to OBD-16 adapter for each bike.
- **Do not pair the Vgate in Android's Bluetooth settings.** The app connects to its BLE side, **IOS-Vlink**, directly. If you paired it before, "Forget" it.
- Pen and paper, or a photo of each dash.

## Before you start
- **Safety:** the app first only listens. The `*` buttons and the end of **Run all** send standard, read-only OBD queries, the same kind any scanner sends. The manual box refuses anything that could change the bike (resets, coding, clearing codes).
- **Dry run at home:** tick **Simulated**, press **Connect sim**, then **▶ Run all**. You'll see what a good run looks like.

## On each bike

Do the 2021 390 Adventure and the 2024 1290 Super Adventure S separately. Each gets its own log file.

1. **Note the dash odometer.** Write down the exact value, or take a photo of the dash. You'll type it into the app too: this is how the CAN values get matched.
2. **Connect the adapter.**
   - Bike off. Plug the 6-pin adapter into the diagnostic connector (under the seat), then the Vgate into it.
   - Turn the ignition **ON** and leave the engine **OFF**. Wait for the dash to finish its start-up sweep.
3. **Connect the app.**
   - Type the bike tag, exactly `390-2021` or `1290-2024`, and the dash odometer in **Dash km** (whole km).
   - Press **Scan** and tap ★ **IOS-Vlink**. Grant the Bluetooth permissions the first time.
   - Wait for **Connected**.
4. **Press ▶ Run all** and leave the phone alone for about three minutes. It runs, in order:
   1. Init: the adapter only.
   2. Listen for 0x55A, 15 s, passive.
   3. Discover all CAN IDs, about 32 s, passive.
   4. Capture each ID found, 2.5 s each, passive, and search the payloads for the dash km.
   5. Supported OBD PIDs.
   6. The odometer through PID A6, if the bike supports it.
   7. The VIN.
5. **Read the result.** The big text shows the odometer, the number of km candidates, or "no odometer"; the small text shows the VIN. The log ends with a `SUMMARY` line. If the km on screen matches the dash, write "match" on your note.
6. **Share log.** Send the file to yourself, for example by Drive or email, and keep the file name.
7. **Optional, very useful: an engine-running capture.**
   - Start the engine and keep the bike on its stand. Press **3 Discover**, then **3b Capture**, and wait for each to finish (about 30 s, then about 2 min).
   - On the 390, the engine ECU only answered OBD requests after the engine had been started (2026-11-30). If the PIDs or VIN come back empty with the engine off, run **4 PIDs\*** and **VIN\*** again with it running.
   - Then **Share log** again. Running-engine traffic shows which IDs carry speed and RPM.
   - If you can, a short ride with a passenger holding the phone, pressing **2 Listen 55A** every few km, shows whether the value moves with the distance ridden.
8. Press **Disconnect** before unplugging. This puts the Vgate's protocol setting back to automatic, as it was for your car. Then ignition off and unplug.

## If something goes wrong

| Symptom | Try |
|---|---|
| No ★ device in the scan | Check the Vgate's light is on. Forget it in Android Bluetooth settings. Toggle Bluetooth. Scan again. |
| "BLE setup timed out" or "no serial characteristic" | Share the log anyway: it lists the adapter's services, which tells me what to change. |
| Init shows no `ELM327` | Unplug and replug the Vgate, then reconnect. |
| Everything says `CAN ERROR` / no IDs discovered | The ignition must be ON. The 6-pin adapter pinout may not match: the 2020+ connector is expected to be pin 2 CAN-H, pin 5 CAN-L, pin 3 GND, pin 4 power. Share the log. |
| `BUFFER FULL` in Discover | Fine. It's noted in the log, and that bucket's results are still partly useful. |
| A step seems stuck | Press **Stop** (the Disconnect button while a step runs), then **Scan** and connect again. |
| "Connection lost" | The Vgate was unplugged, lost power or is out of range. Scan and connect again. |

## What to send back
For each bike:
1. The **log file(s)**, `probe-390-2021-….txt` and `probe-1290-2024-….txt`. Put them in `android-probe/logs/`, which git ignores because they hold the real VINs. Include the engine-running ones if you made them.
2. The **dash odometer** you noted, and the photo if you took one.
3. Anything odd you saw: warning lights, errors on screen, the app freezing.

Then hand them over in a new chat here.
