# Roadmap

The goal is to keep each bike's odometer up to date in pitbox-app, the owner's self-hosted parts and service tracker. The chain is: KTM CAN bus → dongle (this PCB and its firmware) → BLE → companion → pitbox-app on the home network.

Each phase has a gate. **Nothing is ordered from JLCPCB until phase 2 proves the odometer can be read.**

| # | Phase | Status | Gate to move on |
|---|---|---|---|
| 0 | PCB design rev 7 (bike-safe 12 V and CAN interface) | Done, committed | — |
| 0b | Probe (`probe/`) | Built. Independent review done; findings fixed. | — |
| 1 | **Field probe** of the 2021 390 Adventure and the 2024 1290 Super Adventure S, using [probe-guide.md](probe-guide.md) | Done 2026-11-30. Results in [odometer-research.md](odometer-research.md), "Field results". | Logs from both bikes, with the dash km noted |
| 2 | **Analyse and iterate.** Decode the logs, improve the probe if needed, run again. | **In progress.** No odometer found in run 1. The probe now has a one-trip Deep scan (long passive capture plus a read-only diagnostic scan), a Key cycle and a Wheel watch. Next: run 2 on both bikes. | **Go:** the odometer is readable on the bike(s) the dongle is for. The VIN is optional. **Stop:** if the odometer can't be read, end the project before ordering parts. |
| 3 | Record the findings in [odometer-research.md](odometer-research.md): IDs, scaling, rates, request/response, VIN source | — | Findings written up |
| 4 | **Finish the dongle electrically.** Check rev 7 against the findings, then run an independent review of the whole design. | — | Review clean, all gates pass |
| 5 | **Order from JLCPCB** (assembled), using [jlc-order-checklist.md](jlc-order-checklist.md) | — | Boards arrive; bench bring-up passes |
| 6 | **Firmware** in `firmware/` (ESP32-C3): listen-only CAN by default, odometer and VIN decoding, low-battery and bus-silence sleep, a BLE service the companion finds by itself | — | Reads the odometer on both bikes and survives a week on the bike without draining the battery |
| 7 | **Enclosure** (`enclosure/`): finish rev C and the open questions (tray, PCB retention, countersinks) | In progress in a separate session | Printed, fits, passes the seal test |
| 8 | **Companion** in `companion/` (Android): finds the dongles by itself, saves each vehicle once pitbox-app confirms its VIN and unit, and syncs its odometer | — | pitbox-app shows the current odometer for each bike |

## Who does what

- **Dongle** (the PCB at the repo root, in its `enclosure/`): powers itself from the diagnostic port and connects the ESP32-C3 to the CAN bus. It must never harm the bike (spec.md, "Bike safety").
- **Firmware** (`firmware/`): reads and relays, nothing more.
  - It reads the odometer as a whole number, and the VIN and the unit when it can find them.
  - It relays them over BLE with its dongle ID.
  - It knows nothing about pitbox-app or vehicles. Phase 6.
- **Companion** (`companion/`, Android): finds the dongles in range by itself, saves each as a vehicle once pitbox-app confirms its VIN and unit, and syncs the odometer to pitbox-app. Phase 8.
- **pitbox-app** (a separate repo): one endpoint that checks a VIN and unit and saves an odometer. It holds each vehicle's unit, which the owner sets to the unit the dongle reads. Phase 8.
- **Probe** (`probe/`, Android): the research tool that reads a bike through a Vgate adapter. It stays as it is, to find the odometer and VIN on vehicles the firmware doesn't decode yet (its Deep scan).

## Phase notes

### 1–2: probe
- Iteration may need firmware-style experiments in the probe:
  - A longer capture.
  - A specific ID filter.
  - A read-only UDS request to a particular ECU address, sent with `ATSH`.
  - These go through the probe's allowlisted manual box, or become new buttons.
- **Stop criterion:** the odometer is critical, the VIN is optional. If neither the passive broadcast nor any read-only request yields the odometer on the bike that matters, stop.

### 4: electrical
- The PCB keeps CAN transmit possible in hardware; firmware decides what may be sent. See spec.md, "Bike safety".
- If phase 2 shows passive listening is enough, the firmware can stay listen-only for good.
- An independent review of rev 7 was deliberately deferred until after the probe results.

### 6: firmware
- Base it on the decode found in phase 2 and on spec.md, "Firmware requirements".
- That means: TWAI listen-only by default, STB low only while awake, deep-sleep on bus silence and low battery, watchdogs.
- **Relay only.** It reads the odometer (a whole number) and serves the latest reading over BLE, with the VIN and the unit (`km` or `mi`) when it can find them.
  - It sends nothing to the network and knows nothing about vehicles.
  - Reading the unit from the bike is doubtful. When the decode doesn't know it, the reading has no unit and the owner picks one in the companion.
- **Found without a search.** It advertises a fixed Pitbox Tap service UUID, so the companion recognises its dongles by itself, with no search screen and no Android Bluetooth pairing.
- **A dongle ID.** It is the ESP32-C3's factory MAC, burnt into its eFuse, so it is unique and permanent.
  - It is in the advertisement and in a readable characteristic, and the companion keeps it with the vehicle.
  - Not the BLE address Android sees: that is the same MAC only while the firmware uses a public address, and a privacy or random-address setting would change it.
- The rest of the service format (UUIDs, characteristics, encoding) is designed with the firmware.

### 8: companion
- A different app from the probe: it talks to the dongle's BLE, not the Vgate's. A simple GUI for several vehicles, each with its own dongle. Every vehicle in range syncs, so both bikes running near the phone sync together.
- **It connects by itself** to every Pitbox Tap dongle in range (phase 6), and shows Connected or Not connected for each saved vehicle.
- **Saving a vehicle.** A dongle not linked to a vehicle yet is offered as a new vehicle. The form:
  - **Name:** optional, kept in the companion only, never sent.
  - **VIN:** required. Filled in when the dongle found it, otherwise typed by hand.
  - **Unit:** required, "kilometers" or "miles" (values `km` and `mi`). Filled in when the dongle found it, otherwise picked; km by default.
  - The odometer is shown. **Without an odometer reading from the dongle, the vehicle can't be saved.**
  - **Save** asks pitbox-app to check the VIN and unit. Only a 200 saves the vehicle, which keeps the dongle ID, name, VIN and unit. A 404 puts "Not Found" on the VIN field; a 422 puts the error pitbox-app named on the unit field.
  - If a linked dongle later reports another VIN (moved to another bike), the companion holds its readings back and shows why.
- **Sync** sends only the VIN, the unit and the odometer.
  - It can be started by hand, and it also runs by itself in the background, as often as the sync frequency setting says.
  - It tries whenever the phone has mobile data or Wi-Fi and pitbox-app answers on `/healthz` (HTTP 200, `{"status":"ok",…}`).
- **Settings:**
  - **pitbox-app's address.** It is never written in these docs: the repos are on GitHub, and the host is meant to stay unknown.
  - **Sync frequency:** how often the automatic sync runs.
- **History** per vehicle: each sync with its date and odometer.
  - A 204 is a success.
  - A 422 is a failure with the error pitbox-app named.
  - A 404 is "Not Found": the vehicle was deleted in pitbox-app, or its VIN changed there.
  - A failed reading isn't sent again. The rest (what else it shows, how long it keeps) is refined later.
- **What pitbox-app has to provide.** It is a separate repo, `sunny-azu-red/pitbox-app`, changed from here only in its docs about this project (see AGENTS.md). The endpoint is specified and built there, in its `docs/roadmap.md`, "Odometer readings from Pitbox Tap". The status codes below are a first proposal, to be confirmed or improved there.
  - **One endpoint.** It takes a VIN and a unit, and optionally an odometer:
    - **200 OK:** the VIN and unit match a vehicle and no odometer was sent. This is the companion's Save check.
    - **204 No Content:** they match and the odometer was saved.
    - **404 Not Found:** no vehicle has this VIN, and only that.
    - **422 Unprocessable Content:** the VIN is found but the unit isn't the vehicle's, or `SetOdometer` refuses the odometer. The response names the error.
  - **No token and no login, for now.** pitbox-app is a server-rendered Go app on the owner's home server, plain HTTP, reached on the home network or over the VPN, never directly from the internet, and the companion reaches it there. Obscurity behind the VPN is enough for now (the owner's call, 2026-12-09).
  - **VIN rules** (checked 2026-11-30). A VIN entered in pitbox-app is 17 letters and digits without I, O or Q, saved upper case without spaces. No two vehicles (archived ones too) share it, so a VIN finds exactly one vehicle or none. It is optional there, but a vehicle needs one to sync.
  - **Units.** Each vehicle is km or mi, chosen on its form. The owner sets it to the unit the dongle reads, which is the number the companion shows; how the dash displays it doesn't matter. Nothing converts a reading.
  - **`SetOdometer`'s rules apply.** A reading below the purchase reading or the highest logged service is refused (a 422). An unchanged one changes nothing. It leaves the vehicle's version alone, so an edit form open at the time still saves.
