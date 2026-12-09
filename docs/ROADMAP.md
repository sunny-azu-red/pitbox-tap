# Roadmap

The goal is to keep each bike's odometer up to date in pitbox-app, the owner's self-hosted parts and service tracker. The chain is: KTM CAN bus → dongle (this PCB and its firmware) → BLE → phone app → pitbox-app on the home network.

Each phase has a gate. **Nothing is ordered from JLCPCB until phase 2 proves the odometer can be read.**

| # | Phase | Status | Gate to move on |
|---|---|---|---|
| 0 | PCB design rev 7 (bike-safe 12 V and CAN interface) | Done, committed | — |
| 0b | Probe app (`android-probe/`) | Built. Independent review done; findings fixed. | — |
| 1 | **Field probe** of the 2021 390 Adventure and the 2024 1290 Super Adventure S, using [PROBE-GUIDE.md](PROBE-GUIDE.md) | Done 2026-11-30. Results in [ODOMETER-RESEARCH.md](ODOMETER-RESEARCH.md), "Field results". | Logs from both bikes, with the dash km noted |
| 2 | **Analyse and iterate.** Decode the logs, improve the probe if needed, run again. | **In progress.** No odometer found in run 1. The probe now has a one-trip Deep scan (long passive capture plus a read-only diagnostic scan), a Key cycle and a Wheel watch. Next: run 2 on both bikes. | **Go:** the odometer is readable on the bike(s) the dongle is for. The VIN is optional. **Stop:** if the odometer can't be read, end the project before ordering parts. |
| 3 | Record the findings in [ODOMETER-RESEARCH.md](ODOMETER-RESEARCH.md): IDs, scaling, rates, request/response, VIN source | — | Findings written up |
| 4 | **Finish the dongle electrically.** Check rev 7 against the findings, then run an independent review of the whole design. | — | Review clean, all gates pass |
| 5 | **Order from JLCPCB** (assembled), using [JLC-ORDER-CHECKLIST.md](JLC-ORDER-CHECKLIST.md) | — | Boards arrive; bench bring-up passes |
| 6 | **Firmware** in a new `firmware/` directory (ESP32-C3): listen-only CAN by default, odometer and VIN decoding, low-battery and bus-silence sleep, BLE service | — | Reads the odometer on both bikes and survives a week on the bike without draining the battery |
| 7 | **Enclosure** (`enclosure/`): finish rev C and the open questions (tray, PCB retention, countersinks) | In progress in a separate session | Printed, fits, passes the seal test |
| 8 | **Phone app** that reads the dongle over BLE and sends the VIN and odometer to pitbox-app | — | pitbox-app shows the current odometer for each bike |

## Phase notes

### 1–2: probe
- Iteration may need firmware-style experiments in the probe:
  - A longer capture.
  - A specific ID filter.
  - A read-only UDS request to a particular ECU address, sent with `ATSH`.
  - These go through the probe's allowlisted manual box, or become new buttons.
- **Stop criterion:** the odometer is critical, the VIN is optional. If neither the passive broadcast nor any read-only request yields the odometer on the bike that matters, stop.

### 4: electrical
- The PCB keeps CAN transmit possible in hardware; firmware decides what may be sent. See SPEC.md, "Bike safety".
- If phase 2 shows passive listening is enough, the firmware can stay listen-only for good.
- An independent review of rev 7 was deliberately deferred until after the probe results.

### 6: firmware
- Base it on the decode found in phase 2 and on SPEC.md, "Firmware requirements".
- That means: TWAI listen-only by default, STB low only while awake, deep-sleep on bus silence and low battery, watchdogs.
- The ESP32-C3's BLE service format still has to be designed. A reading carries the VIN (when the bike gives it), the odometer as a whole number, and its unit, `km` or `mi`, as found on the bike (phase 8).

### 8: phone app
- This is a different app from the probe.
- It reads the dongle's BLE (not the Vgate's), then sends the VIN and odometer to pitbox-app.
- What pitbox-app is today (checked 2026-11-30 from both repos; it is a separate repo, `sunny-azu-red/pitbox-app`, changed from here only in its docs about this project, see AGENTS.md). The endpoint is a new pitbox-app feature, specified and built there, in its `docs/roadmap.md`, "Odometer readings from Pitbox Tap". This repo only states what it needs.
  - **No API and no login.** A server-rendered Go app (pages and HTML forms only) on the owner's home server, plain HTTP, reachable only over the VPN. **The biggest open decision:** the phone joins the VPN, or only the endpoint is put on the internet behind a reverse proxy, with a token (pitbox-app's deployment docs allow a proxy that adds a login). Either way the phone app keeps the last reading and sends it when it can.
  - **The VIN is optional but unique and checked.** In pitbox-app, a VIN entered is 17 letters and digits without I, O or Q, saved upper case without spaces, and no two vehicles (archived ones too) share it. So a VIN finds exactly one vehicle or none, and the endpoint refuses one it doesn't find. The owner fills it in on each bike. When the dongle can't read the VIN (it is optional, phase 2), the owner enters it, or picks the vehicle, once per dongle in the phone app.
  - **A reading is a VIN, a whole odometer number and its unit, `km` or `mi`.** The firmware sends the odometer as the bike gives it, in whatever unit it finds it in, with no conversion on either side. The endpoint accepts a reading only when the VIN finds a vehicle and the unit matches that vehicle's own unit (km or mi, chosen on its form), and then saves the number as it is. Any other reading is refused, and the phone app shows why. When the dongle can't read the VIN, the phone app sends the one the owner entered for that dongle.
  - **Some readings are refused:** anything below the purchase reading or the highest logged service. The endpoint has to say what happens to a refused automatic reading. From this side, a lower reading means a decode error: the phone app shows it and doesn't retry. Sending the same reading again changes nothing. A reading goes through pitbox-app's `SetOdometer`, which leaves the vehicle's version alone, so an edit form open at the time still saves.
