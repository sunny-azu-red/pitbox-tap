# KTM 390 BLE odometer

A 35 x 25 mm, 2-layer dongle for a 2021 KTM 390 Adventure. It reads the odometer (OBD-II PID 01 A6) from the bike's diagnostic CAN bus and advertises it over BLE.
- Parts: ESP32-C3-MINI-1 (U1), SN65HVD230 CAN transceiver (U4), and a TI LV2843 buck from the bike's 12 V.
- Design tool: [tscircuit](https://tscircuit.com).
- Fabrication: JLCPCB with assembly.

```
Bike 12V --J1-- TVS -- SS34 --+-- LV2843 buck -- 3V3 -- ESP32-C3 (BLE, native USB)
USB-C VBUS ---- 1N5819WS -----+                    \--- SN65HVD230 -- CANH/CANL -- J1
```

- [docs/SPEC.md](docs/SPEC.md): requirements, rail math, layout rules, BOM.
- [docs/DECISIONS.md](docs/DECISIONS.md): why things are the way they are. Read this before changing parts or layout.
- [docs/JLC-ORDER-CHECKLIST.md](docs/JLC-ORDER-CHECKLIST.md): upload steps and what to check in JLC's preview.

## Layout of the repo

| Path | What |
|---|---|
| `index.circuit.tsx` | The design. All PCB positions are in the `P` table at the top. The buck cluster moves as one unit via `BUCK`. |
| `lib/` | Custom footprints (J1 pigtail pads, JP1 BOOT pads) and `marginAutorouter.ts`, the default router run with stricter clearances. |
| `imports/` | JLC/EasyEDA part imports. The ESP32 (EPAD pins), USB-C and MSS6132 files are hand-edited; see DECISIONS.md. |
| `scripts/verify-design.mjs` | Design-intent checks (antenna, clamp strips, netlist, rail math, clearance, silkscreen, JLC rotation). |
| `scripts/verify-design.selftest.mjs` | Negative tests: each mutation must make verify-design fail. |
| `scripts/export-fab.sh`, `scripts/split_fab.py` | Build, run all gates, export the JLC files to `fabrication/`. |
| `scripts/jlc-rotation-ack.txt` | Parts whose JLC rotation can't be verified automatically. They must be checked in the order preview. |
| `fabrication/` | Release outputs: Gerber zip, BOM, CPL, circuit JSON, previews and the rotation-check list. |
| `enclosure/` | 3D-printed ASA enclosure (JSCAD). `node enclosure/build.mjs` writes the STLs. |

`dist/` and `checks/` are build outputs and are not committed.

## Build

`tsci` needs bun, which is installed locally as a dev dependency. Always run it through `npx`. Don't use sudo or global installs.

```sh
npm install
npm run fab          # build + every gate + fabrication export
```

### Acceptance gates

`npm run fab` runs all of these and stops at the first failure.

```sh
npx tsci check netlist index.circuit.tsx
npx tsci check source index.circuit.tsx
npx tsci check schematic-placement index.circuit.tsx
npx tsci check placement index.circuit.tsx            # exits 1 on any suggestion
npx tsci build index.circuit.tsx                      # must report 0 errors
npx tsci check shorts dist/index/circuit.json
npx tsci check pcb-style dist/index/circuit.json
node scripts/verify-design.mjs
node scripts/verify-design.selftest.mjs
```

### Gotchas

- **Absolute output paths:** `npx tsci export <file> -f <fmt> -o <path>` needs an absolute `-o` path.
- **Part numbers:** verify every LCSC code and its Basic/Extended class with `npx tsci search --jlcpcb "Cxxxxx" --json`. Never guess one.
- **Placement first:** fix placement errors before looking at routing. A placement error makes the build skip autorouting entirely.
- **The autorouter is chaotic:** a 0.05 mm nudge can change everything. To fix a pcb-style or clearance hit, nudge the parts it joins (by 0.3 mm or less) and rerun every gate.
- **Clearance:** the router's own clearance targets are set in `lib/marginAutorouter.ts`, not on `<board>`; the board props are the DRC limits.
- **Hand routing:** only for short traces where nothing else wants to go. The router doesn't reliably avoid hand-routed (`pcbPath`) traces, and the pour ignores hand-routed vias.
- **The build's placement DRC is stricter than `tsci check placement`:** it treats touching courtyards (for example against U1's courtyard edge at y = ±6.85) as overlaps.
