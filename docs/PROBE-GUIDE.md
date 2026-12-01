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
- **Safety:** every step either only listens or sends read-only requests, the kind a dealer tester uses to read data. The app checks every request before it goes out, and refuses resets, coding, sessions, security access and clearing fault codes. See [DECISIONS.md](DECISIONS.md), "Probe run 2".
- **At home:**
  1. Install the new APK.
  2. Dry run: tick **Simulated**, pick "odometer only by diagnostic read", press **Connect sim**, type `5931` in **Dash km**, press **A Deep scan**, and after a minute or two press **Stop**. A good run looks like that: "ODOMETER CANDIDATE" lines and a `DEEP SUMMARY`.
  3. Charge the phone fully. The screen stays on during a scan; take a power bank if you have one.

## Run 2: one trip, both bikes

About 50 minutes per bike, most of it waiting with the engine idling. Each bike gets its own log. Do the 390 first, then the 1290.

| # | Bike | You do | The app does | Time |
|---|---|---|---|---|
| 1 | Off | Put the bike on its **center stand** near the open door. **Photograph the dash** showing the odometer and trip A (with decimals). | — | 1 min |
| 2 | Off | Plug in the 6-pin adapter and the Vgate. | — | 1 min |
| 3 | Ignition ON | Type the tag (`390-2021` or `1290-2024`) and the odometer in **Dash km**, whole km, digits only. **Scan**, tap ★ **IOS-Vlink**, wait for **Connected**. | — | 1 min |
| 4 | **Engine running**, neutral | Start the engine. Press **A Deep scan**. Leave the phone alone. | Listens to every ID (about 10 min), reads every PID and the VIN, then scans for diagnostic modules and reads their data, likeliest first. | **30–40 min** |
| 5 | Engine running | When you have to stop (at least 20 min, longer is better), press **Stop** and wait for the summary. Press **Share log** and send it to yourself as a backup. | Writes `DEEP SUMMARY`. The big text says how many odometer candidates it found. | 1 min |
| 6 | Engine running, **1st gear**, rear wheel turning on the stand (optional, see below) | Press **B Wheel watch**. Hold a steady 20–30 km/h on the dash for 3–4 minutes. Then **Stop**, neutral, engine off. **Photograph the dash** again (odometer and trip A). | Re-reads every candidate and every ID while the distance rises. | 5 min |
| 7 | Engine **off**, then follow the screen | Press **C Key cycle**. The big text says **Turn the key OFF** and **Turn the key ON**, three times. Don't start the engine. | Listens while the modules shut down and wake up. Some send a value only then. | 3 min |
| 8 | Ignition ON | Press **Share log**, then **Disconnect**. Ignition off, unplug. | — | 1 min |

### Notes
- **Step 4 runs on the engine** because there's no mains power at the garage: the alternator keeps the battery up. The log records the battery voltage between phases. If the status ever says "low", the engine has stopped.
- **On the 390, the engine ECU only answers with the engine running.** In run 1 it ignored every request with only the ignition on. That's why step 4 runs with the engine on.
- **Let step 4 run as long as you can, even after "CANDIDATE(S)!" appears.** A candidate can be a coincidence, and another trip costs far more than ten more minutes of idling. Every extra minute reads about a thousand more identifiers.
- **Don't switch to another app while a step runs** (camera included). Android may stop the probe in the background. Take the dash photos before step 3 and after step 6, or with another phone.
- **Step 6 is optional.** It confirms that a candidate really is the live odometer, and finds the odometer if it's a counter that only changes while moving. Turning only the rear wheel may light the ABS warning, as it did when you oiled the chain, and it may leave a stored ABS fault code that a dealer would see. Last time the warning cleared by itself after a ride. Skip it if you'd rather not.
- **Step 7, if the app says "Connection lost" when the key goes OFF:** the diagnostic port's 12 V is switched off with the ignition. That's useful for the PCB design (it answers "is the 12 V permanent?"), so note it. Turn the key ON, **Scan**, reconnect, and go on to step 8.
- **Stop** asks the step to finish its current request and write its summary. If it hasn't stopped after 6 seconds, the app cuts the connection; the log so far is still saved.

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
1. The log file, `probe-390-2021-….txt` or `probe-1290-2024-….txt`. Put it in `android-probe/logs/`, which git ignores because it holds the real VIN.
2. The dash photos from steps 1 and 6.
3. Whether the ABS warning came on in step 6, and whether "Connection lost" appeared in step 7.
4. Anything odd you saw: warning lights, errors on screen, the app freezing.

Then hand them over in a new chat here.
