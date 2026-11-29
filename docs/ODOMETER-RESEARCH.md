# Reading the odometer: research notes

Research from 2026-11-29 on how the dongle can get the total distance on a 2021 KTM 390 Adventure. Nothing here is confirmed on that bike yet. **Before ordering boards, probe both bikes with `android-probe/`**, an Android app driving a Vgate iCar Pro BLE adapter. It runs the listen-first sequence below and shares a log for analysis.

## The bus at the diagnostic port

| Item | Finding | Confidence |
|---|---|---|
| Connector | 2020+ India-built bikes use the Euro 5 ISO 19689 6-pin connector: pin 2 CAN-H, pin 5 CAN-L, pin 3 GND, pin 4 power ("F7"). The Gen-1 Duke pinout (1 = +12 V, 2 = CAN-H, 3 = CAN-L, 6 = GND) is different. | Medium (one owner, 2020 Svartpilen 401 repair manual). **Check it with a meter before wiring the pigtail.** |
| Bit rate | 500 kbit/s, 11-bit IDs | High (Gen-1 Duke 390 and Gen-2 390 Adventure captures) |
| 12 V supply | Probably permanent (battery), not switched | Low. **Measure it with the key off.** |
| Fuse | RC 390 (same platform): fuse 7, 10 A, shared by the ABS unit, the dash and the diag connector | Medium. That is why this board has its own 1 A fuse. |

## Odometer sources, best first

### 1. Passive broadcast: ID 0x55A (no transmit needed)
- **Layout:** D0–D2 big-endian, × 0.1 km. It is sent once a second from key-on.
- **Seen on:**
  - 2026 390 Adventure (Gen 2): 21430 = 2,143.0 km, matching the dash. Source: github.com/jayasuryashaju/adv390-dash `docs/DECODING.md`, referenced by github.com/lab-vex/OBDuke `docs/can-ids.md`.
  - 2024 1390 Super Duke R Evo: raw log `55A#0017160000000000` = 591.0 km, 41 frames at 1 Hz, captured at the diag connector. Source: github.com/sruon/ktm-1390-can `dumps/start_engine.log`.
- The two bikes also share 0x120, 0x128, 0x12D/E/F, 0x290, 0x541 and 0x551, which suggests a common dash protocol. The sending module isn't documented; it starts at key-on, so probably the dash.
- **Unknown:** whether the 2017–2024 390 TFT sends it. Nothing is published for the 1290 Super Adventure, 1090/1190 or 790/890 either.
- **Candidate backup:** 0x553 (1 Hz), which might be a trip or service counter.

### 2. A counter found by capture
If 0x55A is missing, log a short ride and look for a 3-byte value that rises about once per 100 m, at 1–10 Hz.

### 3. OBD-II mode 01 (needs transmit)
- Euro 5 KTMs answer basic mode 01 PIDs. A 2018 790 Duke worked with a generic reader, and a 2020 Svartpilen 401 returned fuel trims through an ELM327.
- **No report says any KTM answers PID A6 (odometer).**
- Procedure:
  1. Ask for the supported-PID bitmaps first (`01 00`, then `01 A0`) on 0x7DF.
  2. The ECU replies on 0x7E8 (requests go to 0x7E0).
  3. Use A6 only if its bit is set, at a low rate.

### 4. Integrated speed (needs a starting value)
Add up distance from an odometer reading the rider enters once:
- 0x12D (rear wheel) or 0x12E (smoothed), D1–D2 × 0.1 km/h. Gen-2 390 and 1390, stand-test only.
- 0x12B, front D0–1 and rear D2–3 × 0.05627 km/h. 690 and 1290 only.
- PID 0x0D.

Calibrate against GPS. This drifts and is not the legal odometer.

### 5. Manufacturer diagnostics (last resort)
- On a 2014 1190 Adventure, an OBDSTAR MS80 read the mileage from a chassis module (60,992 km against 61,000 on the dash). The request ID and DID aren't published.
- The 2015 390 Duke ECU uses KWP2000-style service 0x21 (local IDs 0x21/0x22/0x23/0x33) on 0x7E0/0x7E8. Source: lab-vex/OBDuke.
- Rules if this is ever tried:
  - Read-only services only (0x21 / 0x22), with the bike stationary.
  - Never session control, security access, writes, routine control or resets.

## VIN
- The VIN lets each odometer reading be matched to its bike. It's optional for the dongle.
- **Standard sources, both read-only requests:**
  - OBD-II mode 09 PID 02. Motorcycles often don't implement it.
  - The UDS identifier F190 via service 22.
  - Both replies span several CAN frames (ISO-TP).
- **Passive source:** unknown. The probe's Discover table shows printable ASCII so a broadcast VIN would stand out.
- The probe tries `0900`, then `0902`, then `22F190`, and reports which one answered.

## Firmware strategy
- Hardware: the transceiver powers up in standby with TXD recessive. Transmit is possible but off by default. See SPEC.md, "Bike safety" and "Firmware requirements".
- Order of attempts:
  1. Listen-only (TWAI listen-only mode, STB low). Decode 0x55A. Accept a value only if it is stable, rises slowly and roughly matches a one-time dash reading the rider enters.
  2. If that fails, run a capture session (approach 2 above) and add the ID found.
  3. Only then enable a transmit path, gated by a firmware setting:
     - Request the supported-PID list once.
     - Use A6 only if supported, at 1 request per 10 s or slower.
     - Fall back to speed integration.
