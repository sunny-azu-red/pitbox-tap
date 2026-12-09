# Pitbox Tap: board specification

What the board must do and the constraints it is held to. `scripts/verify-design.mjs` checks every item marked **[checked]** on each build. The reasons behind each choice are in [DECISIONS.md](DECISIONS.md).

## Purpose

A small dongle for a 2021 KTM 390 Adventure.
- It connects by a soldered pigtail to the bike's 6-pin diagnostic connector.
- It reads the odometer from the bike's CAN bus (500 kbit/s). The preferred source is a frame the dash broadcasts by itself; diagnostic requests are a fallback. See [ODOMETER-RESEARCH.md](ODOMETER-RESEARCH.md).
- It advertises the reading over BLE to the companion, the Android app on the rider's phone (jacket pocket or tank bag). What each part does: [ROADMAP.md](ROADMAP.md#who-does-what), "Who does what".
- It lives under the seat in a 3D-printed ASA enclosure.
- **It must never harm the bike.** No fault on this board may blow the bike's fuses, disturb its CAN bus or drain its battery. See "Bike safety" below.
- The USB-C port is internal and used only for flashing and diagnostics on the bench, before the board goes into the enclosure.

## Mechanical

| Item | Requirement |
|---|---|
| Board | 35 x 25 mm, 2-layer FR4, 1.6 mm, all parts on top. Origin at board centre. |
| Antenna | The ESP32-C3-MINI-1 antenna section overhangs the right edge by 5.4 mm, and the board ends at the shield/antenna boundary. Corners beside the antenna: 4 mm keepouts, no copper or parts on either layer. U1 pads stay at least 0.30 mm from that edge. **[checked]** |
| Clamp strips | 1.2 mm strips along the top and bottom edges carry no copper, pour, trace, via, part or silkscreen. The enclosure rails grip them. **[checked]** |
| Service edge (left) | J1 pigtail pads sit 0.3 to 0.6 mm from the edge in the upper half, at 2.54 mm pitch with 1.8 mm pads (0.74 mm copper gap), labelled 12V/GND/CANL/CANH. USB-C J2 is rotated -90 with its shell lip flush on the edge, in the lower half. **[checked]** |
| Holes | None: no mounting holes or slots. **[checked]** |
| Spacing | At least 0.8 mm between the body outlines of J1, J2, U1, U2, U4, D1, D2 and L1. **[checked]** |
| Enclosure | `enclosure/model.mjs` (JSCAD) is the source of truth. Its `DEFAULTS` hold hand-copied values from this design: board size, J1 pad positions, antenna overhang, strip width and tallest part (3.26 mm). Changing any of them here needs a matching edit there. There is no USB opening. |

## Electrical

```
Bike 12V --J1--(V12_RAW)-- F1 1A fast --+-- D2 SMBJ18CA TVS to GND (clamps ~29.2 V)
                              (V12_IN)  +-- R11 220k / R12 22k / C10 --> IO0 (V12_SENSE)
                                        |
                                        +-- D1 SS34 --+-- VIN_P --C1 10uF 50V-- U2 LV2843 buck --L1 22uH--+-- V3V3
USB-C VBUS ------------------- D5 1N5819WS -----------+               (D3 1N5819WS catch diode)          |   (C3, C6, C7)
                                                                                                          +-- U1 ESP32-C3-MINI-1-N4
                                                                                                          +-- U4 TCAN3414 -- CANH/CANL -- J1
```

### Power **[checked]**

- F1 (1 A fast-acting) is the first part after the pigtail. Every other part sits behind it.
- The TVS sits on V12_IN, on the pigtail side of D1, so it clamps either polarity before the transient reaches the series diode.
- C1 must be rated at least 1.25 x 29.2 V = 36.5 V. It is 50 V.
- One rail. The buck runs from either source: bike 12 V through D1, or USB VBUS through D5.
- The FB divider senses V3V3 directly: R1 = 33k from V3V3 to FB, R2 = 10k from FB to GND.

3V3 worst case, using V_FB = 0.74 / 0.765 / 0.79 V (LV284 datasheet SNVSA23B, section 6.5) and 1 % resistors:

| | V_FB | R1/R2 | V_out |
|---|---|---|---|
| min | 0.74 | 32.67k / 10.1k | **3.13 V** |
| typ | 0.765 | 33k / 10k | **3.29 V** |
| max | 0.79 | 33.33k / 9.9k | **3.45 V** |

The ESP32-C3 needs 3.0 to 3.6 V.

USB-only headroom: with VIN_P = 4.75 V - 0.45 V (D5 drop) = 4.30 V, D_MAX = 96 %, high-side R_DSon = 0.5 ohm, catch diode Vf = 0.4 V, L1 DCR = 0.25 ohm and 0.35 A load:
- The minimum VIN to hold 3.45 V is (3.45 + 0.4 + 0.0875) / 0.96 - 0.4 + 0.175 = **3.88 V**, below the 4.0 V UVLO.
- So the buck regulates whenever it runs.

Known limit: L1 (MSS6132T-223MLC) saturates at 1.22 A. The LV2843 current limit is 1.5 A, and TI suggests a part rated about 1.6 A. Normal load is about 0.15 A, so this only matters for an output short or overload. No JLC-stocked shielded 22 uH part of 6.3 mm or less reaches 1.5 A; see DECISIONS.md.

### MCU and CAN **[checked]**

| Function | Connection |
|---|---|
| USB | IO18 = D-, IO19 = D+, native USB. CC1/CC2 to GND through 5.1k (R3, R4). |
| EN | 10k pull-up (R5) and 1 uF to GND (C8). |
| Strapping pull-ups | 10k from V3V3 on IO9/BOOT (R6), IO8 (R7) and IO2 (R8). Exposed BOOT/GND pads (JP1). |
| 3V3 decoupling | C6 10 uF and C7 100 nF at the module. |
| CAN | TCAN3414 (U4): TXD from IO4 with a 10k pull-up (R10); RXD to IO5; STB from IO6 with a 10k pull-up (R9); SHDN to GND. |
| 12 V sense | V12_IN through R11 220k / R12 22k (ratio 11) with C10 100 nF into IO0 (ADC1_CH0). 14.4 V reads 1.31 V; the 29.2 V clamp reads 2.70 V worst case. |
| CAN termination | None (no 120 ohm). The bike's ECU and dash already terminate the bus. |

## Bike safety **[checked]**

The board plugs into the bike's diagnostic port. On the RC 390, which shares this platform, that port is fed by fuse 7 (10 A), which also supplies the ABS unit and the dash. Its CAN bus links the ECU, ABS and dash. So the board is designed to fail on its own side:

| Hazard to the bike | Protection |
|---|---|
| A part here fails short (a cracked MLCC, a failed TVS, the buck) | F1, a Littelfuse 0466001.NRHF 1 A fast-acting fuse (63 V, melting I²t 0.042 A²s), is the only path from the pigtail. It opens in milliseconds, long before a 10 A blade fuse. Hot-plug inrush into C1 is about 0.001 A²s. |
| Reverse polarity | D1 (SS34) blocks it. The bidirectional TVS doesn't conduct at 12 V either way. |
| Lost pigtail ground, a short to 12 V or a 24 V jump start | The TCAN3414's bus pins withstand ±58 V and ±30 V common mode, with ±10 kV IEC ESD built in. The old SN65HVD230 only tolerated −4 to +16 V; past that its clamp diodes would have loaded the bike's bus. |
| The board is unpowered (3V3 dead, buck failed) | The TCAN3414 is passive and adds no load to the bus (5 µA leakage). |
| ESP32 in reset, booting, flashing, crashed or asleep | STB is pulled high (R9 plus an internal pull-up), so the transceiver stays in standby with its driver off. TXD is pulled recessive (R10). Nothing reaches the bus until firmware drives IO6 low and actively transmits. |
| Firmware stuck driving TXD dominant | The transceiver's TXD dominant timeout (1.2 ms) releases the bus. |
| Battery drain (the diag 12 V is probably permanent) | Sleep draw is about 0.12 mA: buck Iq 30 µA, sense divider 57 µA, TCAN3414 standby ~15 µA, ESP32 deep sleep. Firmware cuts off on low battery using the 12 V sense (see below). |
| Warranty | Plug-in only: use a mating diag plug and never cut or splice a bike wire. Nothing is written to the bike in normal operation. Unplug the dongle before any dealer visit. No hardware can guarantee warranty status. |

Transmitting on CAN is deliberately still possible in hardware, because reading the odometer may need a diagnostic request. Firmware decides what may be sent.

## Firmware requirements

The hardware makes the bus-safe state the default. Firmware must keep it that way:
1. Configure TWAI in **listen-only** mode by default, which sends no ACKs and no error frames. Use normal mode only for an explicit, rate-limited request, and only after listening has failed. See [ODOMETER-RESEARCH.md](ODOMETER-RESEARCH.md).
2. Drive IO6 (STB) low only while the bike is awake and the transceiver is needed. Let it float high, which means standby, at every other time.
3. **Low-battery cutoff:** if V12 (IO0 × 11) stays below about 12.0 V with the engine off, stop BLE and deep-sleep. Wake on a timer to re-check, or on CAN activity: in standby, RXD (IO5, an RTC GPIO) signals the bus wake-up pattern.
4. **Bus silence:** when the bus has been quiet for a few seconds (bike off), deep-sleep.
5. Enable the task and RTC watchdogs, so a hang can't hold the board awake.
6. Never use diagnostic services that change state: no session control, writes, routines or resets.

## Layout rules

| Item | Rule |
|---|---|
| Copper clearance | At least 0.15 mm between different nets on the same layer (pads, plated holes, vias, round-capped traces). DRC uses the same limit, and the router targets more through `lib/marginAutorouter.ts`. Rev 7 minimum is 0.151 mm (rev 6: 0.159 mm). **[checked]** |
| Vias | 0.3 mm drill, 0.6 mm pad, tented both sides. **[checked]** |
| Buck hot loop | The C1 to U2 VIN to SW to D3 loop (7.7 mm²) is hand-routed on top with no vias. C1- and D3's anode share one ground point with three GND vias. "Unbroken" GND pours on both layers keep every other net out from over and under the buck. |
| Grounding | Full GND pours on both layers. The U1 EPAD (nine segments, each a GND pin) is bonded by the top pour and stitched by at least 6 vias. **[checked]** |
| USB | D+/D- run along the bottom edge, below the buck: 0.15 mm wide, 2 vias each. |
| Silkscreen | Designators at least 0.5 mm tall, each beside its own part. All are 0.8 mm except R8 and C7, which have 0.5 mm board labels. **[checked]** |

## Fabrication

- JLCPCB standard 2-layer with assembly; Basic parts preferred.
- Parts whose CPL rotation tscircuit can't verify are listed in `scripts/jlc-rotation-ack.txt`, and must be checked in JLC's order preview. See [JLC-ORDER-CHECKLIST.md](JLC-ORDER-CHECKLIST.md).

### BOM

LCSC codes and classes were verified with `npx tsci search --jlcpcb` on 2026-11-29.

| Ref | Part | LCSC | JLC class |
|---|---|---|---|
| U1 | ESP32-C3-MINI-1-N4 | C2838502 | Extended |
| U2 | TI LV2843DDCR buck | C575580 | Extended |
| U4 | TI TCAN3414DR CAN transceiver | C22396693 | Extended |
| F1 | Littelfuse 0466001.NRHF 1 A fast fuse, 63 V, 1206 | C151135 | Extended |
| L1 | Coilcraft MSS6132T-223MLC 22 uH | C7276166 | Extended (low stock) |
| J2 | TYPE-C-31-M-12 | C165948 | Extended |
| D1 | SS34 | C8678 | Basic |
| D2 | SMBJ18CA | C83327 | Extended |
| D3, D5 | 1N5819WS | C191023 | Basic |
| C1 | 10 uF 50 V X5R 1206 | C13585 | Basic |
| C3 | 10 uF 25 V X5R 0805 | C15850 | Basic |
| C6 | 10 uF 10 V X5R 0603 | C19702 | Basic |
| C2, C7, C9, C10 | 100 nF 16 V X7R 0402 | C1525 | Basic |
| C8 | 1 uF 25 V X5R 0402 | C52923 | Basic |
| R1 | 33k 1 % 0402 | C25779 | Basic |
| R2, R5–R10 | 10k 1 % 0402 | C25744 | Basic |
| R11 | 220k 1 % 0402 | C25767 | Extended (preferred, no setup fee) |
| R12 | 22k 1 % 0402 | C25768 | Basic |
| R3, R4 | 5.1k 1 % 0402 | C25905 | Basic |
| J1, JP1 | bare pads, not placed | — | — |
