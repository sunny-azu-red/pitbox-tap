# KTM 390 BLE odometer: board specification

What the board must do and the constraints it is held to. `scripts/verify-design.mjs` checks every item marked **[checked]** on each build. The reasons behind each choice are in [DECISIONS.md](DECISIONS.md).

## Purpose

A small dongle for a 2021 KTM 390 Adventure.
- It connects by a soldered pigtail to the bike's 6-pin diagnostic connector.
- It reads the odometer over CAN: OBD-II mode 01, PID A6, at 500 kbit/s.
- It advertises the reading over BLE to the rider's phone (jacket pocket or tank bag).
- It lives under the seat in a 3D-printed ASA enclosure.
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
| Enclosure | `enclosure/model.mjs` (JSCAD) is the source of truth. It reads the board size, J1 pad positions, antenna overhang, strip width and tallest part (3.26 mm) from this design, so changes to those need a matching enclosure change. There is no USB opening. |

## Electrical

```
Bike 12V --J1--+-- D2 SMBJ18CA TVS to GND (clamps ~29.2 V)
   (V12_IN)    |
               +-- D1 SS34 --+-- VIN_P --C1 10uF 50V-- U2 LV2843 buck --L1 22uH--+-- V3V3
USB-C VBUS ---------- D5 1N5819WS --+                (D3 1N5819WS catch diode)  |   (C3, C6, C7)
                                                                                 +-- U1 ESP32-C3-MINI-1-N4
                                                                                 +-- U4 SN65HVD230 -- CANH/CANL -- J1
```

### Power **[checked]**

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
| CAN | SN65HVD230 (U4): D from IO4, R to IO5, Rs from IO6 with a 10k pull-up (R9). |
| CAN termination | None (no 120 ohm). The bike's ECU and dash already terminate the bus. |

## Layout rules

| Item | Rule |
|---|---|
| Copper clearance | At least 0.15 mm between different nets on the same layer (pads, plated holes, vias, round-capped traces). DRC uses the same limit, and the router targets more through `lib/marginAutorouter.ts`. Rev 6 minimum is 0.159 mm. **[checked]** |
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
| U4 | SN65HVD230DR | C12084 | Extended (preferred, no setup fee) |
| L1 | Coilcraft MSS6132T-223MLC 22 uH | C7276166 | Extended (low stock) |
| J2 | TYPE-C-31-M-12 | C165948 | Extended |
| D1 | SS34 | C8678 | Basic |
| D2 | SMBJ18CA | C83327 | Extended |
| D3, D5 | 1N5819WS | C191023 | Basic |
| C1 | 10 uF 50 V X5R 1206 | C13585 | Basic |
| C3 | 10 uF 25 V X5R 0805 | C15850 | Basic |
| C6 | 10 uF 10 V X5R 0603 | C19702 | Basic |
| C2, C7, C9 | 100 nF 16 V X7R 0402 | C1525 | Basic |
| C8 | 1 uF 25 V X5R 0402 | C52923 | Basic |
| R1 | 33k 1 % 0402 | C25779 | Basic |
| R2, R5–R9 | 10k 1 % 0402 | C25744 | Basic |
| R3, R4 | 5.1k 1 % 0402 | C25905 | Basic |
| J1, JP1 | bare pads, not placed | — | — |
