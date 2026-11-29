# JLCPCB order checklist

Use this when ordering the board with assembly. All files come from `npm run fab`, which writes them to `fabrication/`.

## Upload

1. **Gerber:** `fabrication/ktm-ble-odo-gerbers.zip`. Choose 2 layers, 1.6 mm FR4 and HASL or ENIG. Leave the dimensions as detected (35 x 25 mm).
2. **Assembly:** top side only.
   - BOM: `fabrication/ktm-ble-odo-bom-jlcpcb.csv`
   - CPL: `fabrication/ktm-ble-odo-cpl-jlcpcb.csv`
3. J1 (pigtail pads) and JP1 (BOOT pads) are bare copper and are intentionally absent from the BOM and CPL.

## Check in JLC's order preview before paying

Read `fabrication/JLC-ROTATION-CHECK.txt` first. It lists the parts whose rotation tscircuit could not verify (currently U1, U4 and L1), with their CPL rows.

| Part | What to check |
|---|---|
| **U1** ESP32-C3-MINI-1 | The antenna end points off the right board edge (+X). The module body sits on the pad ring, not rotated 90 or 180 degrees. |
| **U4** SN65HVD230 (SOIC-8) | The pin-1 dot is on the pad wired to CAN_TX: the pin at the bottom of U4's right-hand column, nearest the module. |
| **L1** 22 uH inductor | Centred on its pads. It is non-polar, so a 180-degree turn is harmless. |
| **J2** USB-C | The receptacle mouth is flush with the left board edge and its shell pegs sit in the two holes. The CPL uses the EasyEDA footprint origin, which is 0.425 mm from tscircuit's pad-box centre. If the preview shows the part offset by about 0.4 mm along X, move it. |
| **D1, D3, D5** (diodes) | The cathode band faces the pad marked on the silkscreen: D1's cathode is toward VIN_P (right), D3's toward U2's SW pin (top), D5's toward VIN_P (top). |
| **D2** SMBJ18CA | Bidirectional, so orientation doesn't matter. |
| **C1** | Shows as a 1206 part (10 uF 50 V, C13585), not 0805. |
| **Stock** | L1 (C7276166) stock is low. If it is short, see docs/DECISIONS.md for the fallback part. |

## After assembly

- Solder the pigtail to J1: 12V, GND, CANL, CANH, top to bottom.
- Bootloader entry: short the BOOT pads while plugging in USB-C.
