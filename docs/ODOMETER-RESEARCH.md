# Reading the odometer: research notes

Research from 2026-11-29 on how the dongle can get the total distance on a 2021 KTM 390 Adventure. Nothing here is confirmed on that bike yet. **Before ordering boards, probe both bikes with `android-probe/`**, an Android app driving a Vgate iCar Pro BLE adapter. It runs the listen-first sequence below and shares a log for analysis.

## Field results, run 1 (2026-11-30)

Both bikes, Vgate iCar Pro BLE on the diagnostic port, ignition on, then the engine running. The logs stay on the owner's machine (`android-probe/logs/`, not committed: they hold the real VINs).

| | 2021 390 Adventure | 2024 1290 Super Adventure S |
|---|---|---|
| Dash odometer | 27138 km | 18995 km |
| 0x55A broadcast | **No** (two 15 s listens) | **No** |
| PID A6 | **Not supported**: bitmap 0x80 is `00 08 00 00` (only 8D), so no A0 range | **Not supported**: bitmap 0x60 is `00 10 00 00`, so no 80 range |
| PID 0D (speed) | Supported | Supported |
| VIN | Mode 09 PID 02 from 0x7E8 | Mode 09 PID 02 from 0x7E8 |
| OBD with the engine off | 0x7E8 silent (`0100` NO DATA); 0x7E9 answered `22F190` with NRC 0x22, conditions not correct | 0x7E8 answers |
| IDs seen | 12 engine off, 17 running | 40 |

- The 1290 shares 0x120, 0x121, 0x128, 0x129, 0x12A, 0x12D/E/F, 0x290, 0x450, 0x540, 0x541, 0x551, 0x5A0 and 0x5B0 with the 390, and adds 0x310, 0x3C0, 0x3D5, 0x5D0/1, 0x650, 0x6B9, 0x6F0 and others.
- **Searched for the dash km:** every first and last payload of every ID, as any bit field 15–32 bits wide, both byte orders, scaled 1 km, 0.1 km, 10 m and 1 m. No match on either bike. So the odometer is either in a multiplexed frame or a page that Discover's first/last columns didn't catch, or it isn't broadcast on this bus at all.
- 0x310 on the 1290 (`FF FF FF FF 78 91 00 00`, 10 Hz, constant) looked like a counter, but 0x7891 = 30865 doesn't match 18995 km.
- 0x540 changes slowly on both bikes and may be multiplexed; it's the first thing to look at in run 2.

**Run 2 (planned, one trip per bike):** the probe's **Deep scan** does everything at once, engine running: a long discovery that splits busy ID ranges, a capture of every ID sized to its rate, a 29-bit listen, every OBD PID and mode 09 item, and the read-only diagnostic scan in source 5. Then a **Key cycle** capture and, optionally, a **Wheel watch** with the rear wheel turning on the center stand. Steps: [PROBE-GUIDE.md](PROBE-GUIDE.md).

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
- On the 390, the engine ECU supports **PID 0x31, distance since the fault codes were cleared** (km). It is a real distance counter, so odometer = PID 31 + a fixed offset, which changes only when a dealer clears the codes. A drop in PID 31 would show that, and the phone app would ask for a new dash reading. The 1290 doesn't support PID 31. The deep scan logs its value next to the dash km.
Add up distance from an odometer reading the rider enters once:
- 0x12D (rear wheel) or 0x12E (smoothed), D1–D2 × 0.1 km/h. Gen-2 390 and 1390, stand-test only.
- 0x12B, front D0–1 and rear D2–3 × 0.05627 km/h. 690 and 1290 only.
- PID 0x0D.

Calibrate against GPS. This drifts and is not the legal odometer.

### 5. Manufacturer diagnostics (read-only requests)
Now the most likely source for both bikes, after run 1.
- On a 2014 1190 Adventure, an OBDSTAR MS80 read the mileage from a chassis module (60,992 km against 61,000 on the dash). The request ID and DID aren't published.
- OBDSTAR's odometer tools list KTM mileage correction "by OBD" (searched 2026-12-02):
  - 1090/1190/1290 Super Adventure (2015–20) and 1290 Super Duke GT: two modules, "Chassis management system: Eldor **MCU**" and "Meter: VDO". The MS80 guide shows the mileage under the MCU's ECU information. Source: blog.obdii365.com, 2023-07-31, and eobdtool.co.uk's 1190 guide.
  - 390 Duke 2017+: "Meter: JNS". The 2021 390 Adventure has the same dash generation, which is a guess.
  - The "MCU 3.0" (KTM 60711033000) is sold as fitting 2017–2024 1290 Super Adventure and Super Duke, so the 2024 1290 very likely has one.
  - So the odometer is very likely readable over diagnostics from the dash or the MCU. Their CAN IDs and DIDs are not published anywhere found.
- The 1390's engine ECU answers UDS `22 F190` on 0x7E0/0x7E8: the only diagnostic exchange in the sruon dumps.
- The 2015 390 Duke ECU uses KWP2000-style service 0x21 (local IDs 0x21/0x22/0x23/0x33) on 0x7E0/0x7E8. Source: lab-vex/OBDuke.
- On the 2021 390, 0x7E9 answered `22 F190` with NRC 0x22 (conditions not correct) with the engine off: a second module that speaks UDS, probably the ABS.
- No KTM DID or local ID for the odometer is published. The probe therefore finds the modules and sweeps the DIDs itself, likeliest ranges first.
- **Rules (probe and firmware):**
  - Read-only services only: 0x22, 0x21, 0x1A, 0x19 report types 01/02/03/04/06/0A, plus OBD modes 01 and 09. All in the default session, with the bike stationary.
  - Request IDs only in 0x700–0x7FF, where neither bike broadcasts, and never 0x7E8–0x7EF (reply IDs) or an ID some module broadcasts on. The probe checks every request against these rules before sending it.
  - Never session control (0x10), security access (0x27), writes (0x2E/0x3B/0x3D), I/O control (0x2F), routines (0x31), memory reads (0x23), resets (0x11) or clearing fault codes (0x04/0x14).
  - If the odometer turns out to need an extended session or security access, that is a new decision for the owner, not something the probe tries.
- **Fault-code snapshots** (0x19 04) often record the mileage when a fault was stored, and name the DID it came from. The probe reads them for every stored code.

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
