# Roadmap

The goal is to keep each bike's odometer up to date in pitbox-app, the owner's self-hosted parts and service tracker. The chain is: KTM CAN bus → dongle (this PCB and its firmware) → BLE → phone app → pitbox-app on the home network.

Each phase has a gate. **Nothing is ordered from JLCPCB until phase 2 proves the odometer can be read.**

| # | Phase | Status | Gate to move on |
|---|---|---|---|
| 0 | PCB design rev 7 (bike-safe 12 V and CAN interface) | Done, committed | — |
| 0b | Probe app (`android-probe/`) | Built. Independent review done; findings fixed. | — |
| 1 | **Field probe** of the 2021 390 Adventure and the 2024 1290 Super Adventure S, using [PROBE-GUIDE.md](PROBE-GUIDE.md) | **Next: owner runs it** | Logs from both bikes, with the dash km noted |
| 2 | **Analyse and iterate.** Decode the logs, improve the probe if needed, run again. | Waiting on phase 1 | **Go:** the odometer is readable on the bike(s) the dongle is for. The VIN is optional. **Stop:** if the odometer can't be read, end the project before ordering parts. |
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
- The ESP32-C3's BLE service format still has to be designed.

### 8: phone app
- This is a different app from the probe.
- It reads the dongle's BLE (not the Vgate's), then sends the VIN and odometer to pitbox-app.
- What pitbox-app is today (checked 2026-11-30; it is a separate repo, `sunny-azu-red/pitbox-app`, changed only from its own sessions):
  - **Home network only.** A server-rendered Go app on the owner's home server, plain HTTP, no authentication, and never exposed to the internet. The phone app reaches it on home Wi-Fi or over the owner's VPN, so it must keep the last reading and send it when it can, not expect to post from the roadside.
  - **No JSON API.** Pages and HTML forms only. The endpoint the phone app posts to is a new feature of pitbox-app, designed and built there; this repo only states what it needs.
  - **Vehicles carry an optional VIN.** Matching a reading to a bike by VIN needs the VIN filled in on each vehicle in pitbox-app. If the VIN can't be read (it is optional, phase 2), the phone app needs another way: the owner picks the vehicle once per dongle.
  - **The odometer is a whole number** in pitbox-app's distance unit setting (km by default). The unit is only a label there, nothing is converted, so the phone app sends whole km, and the endpoint needs to refuse a reading while the setting isn't km.
  - **It only accepts a reading that fits:** never below the purchase reading or the highest logged service. A lower reading from the dongle means a decode error; the phone app shows it and doesn't retry. Sending the same reading again changes nothing.
