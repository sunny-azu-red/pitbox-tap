# Pitbox Tap

A small module that taps into a motorcycle's diagnostic CAN bus and makes the bike's data available over Bluetooth LE. Its first job is to keep each bike's odometer up to date in **[pitbox-app](https://github.com/sunny-azu-red/pitbox-app)**, the owner's self-hosted parts and service tracker.

```
KTM CAN bus ──► pitbox-tap dongle (PCB + firmware) ──BLE──► companion ──► pitbox-app (home server)
```

The project started as a PCB and grew into the whole chain:

| Part | Where | Status |
|---|---|---|
| **Hardware**: a 35 x 25 mm, 2-layer PCB with an ESP32-C3 and a CAN transceiver | repo root (`index.circuit.tsx`) | Rev 7 designed; not ordered yet |
| **Enclosure**: a 3D-printed ASA case | [`enclosure/`](enclosure/) | Prototype; rev C in progress |
| **Probe**: an Android app that reads the bike through an off-the-shelf Vgate iCar Pro BLE adapter, to prove the data can be read before any boards are ordered | [`probe/`](probe/) | Built; field testing next |
| **Firmware** for the ESP32-C3: reads the odometer and VIN and relays them over BLE | [`firmware/`](firmware/) | Not started |
| **Companion**: an Android app that finds the dongles by itself, saves each bike once pitbox-app confirms its VIN and unit, and syncs the odometer to pitbox-app | [`companion/`](companion/) | Not started |

What each part does, and how they hand over: [docs/ROADMAP.md](docs/ROADMAP.md#who-does-what), "Who does what".

The odometer is only the first use. With an ESP32-C3 and a CAN transceiver, the same hardware can later carry other bike data over BLE without a hardware change.

Target bikes: a 2021 KTM 390 Adventure and a 2024 KTM 1290 Super Adventure S.

## Bike safety comes first

The dongle lives permanently on a bike someone rides. Nothing in this project may blow the bike's fuses, disturb its CAN bus or drain its battery.
- **Hardware:** the dongle has its own 1 A fuse ahead of everything else. The TCAN3414 transceiver has ±58 V bus-fault protection, and pull-ups hold it silent until the firmware is running.
- **Firmware:** listens only by default. The hardware can still transmit on purpose; what may be sent is a firmware decision.
- **Probe:** listens first. It sends only standard read-only diagnostic queries, and its manual box refuses anything that could change the bike.

The full rules are in "Bike safety" in [docs/SPEC.md](docs/SPEC.md).

## Where things stand

The details are in [docs/ROADMAP.md](docs/ROADMAP.md). In short:
1. **Now:** run the probe on both bikes and confirm the odometer can be read from the CAN bus.
2. **Go/stop gate:** if the odometer can't be read, the project stops before any boards are ordered.
3. **Then:** finish and review the PCB, order it from JLCPCB with assembly, write the firmware, finish the enclosure, and build the companion.

## Documentation

- [docs/ROADMAP.md](docs/ROADMAP.md): the phases from probe to pitbox-app, and the gate before ordering boards.
- [docs/PROBE-GUIDE.md](docs/PROBE-GUIDE.md): how to run the probe on the bikes and what to send back.
- [docs/ODOMETER-RESEARCH.md](docs/ODOMETER-RESEARCH.md): what is known about KTM CAN frames and the diagnostic connector, and the firmware strategy.
- [docs/SPEC.md](docs/SPEC.md): requirements, bike safety, rail math, layout rules, BOM, and firmware requirements.
- [docs/DECISIONS.md](docs/DECISIONS.md): why things are the way they are. Read this before changing parts or layout.
- [docs/JLC-ORDER-CHECKLIST.md](docs/JLC-ORDER-CHECKLIST.md): upload steps, what to check in JLC's preview, and bench and bike bring-up.
- [probe/README.md](probe/README.md): building and installing the probe.

## Repo layout

| Path | What |
|---|---|
| `index.circuit.tsx` | The PCB design. All PCB positions are in the `P` table at the top. The buck cluster moves as one unit via `BUCK`. |
| `lib/` | Custom footprints (J1 pigtail pads, JP1 BOOT pads) and `marginAutorouter.ts`, the default router run with stricter clearances. |
| `imports/` | JLC/EasyEDA part imports. The ESP32 (EPAD pins), USB-C and MSS6132 files are hand-edited; see DECISIONS.md. |
| `scripts/verify-design.mjs` | Design-intent checks (antenna, clamp strips, netlist, rail math, clearance, silkscreen, JLC rotation). |
| `scripts/verify-design.selftest.mjs` | Negative tests: each mutation must make verify-design fail. |
| `scripts/check-fab-current.mjs` | Fails if `fabrication/` no longer matches a fresh build. Run in CI. |
| `scripts/release_assets.py` | Collects the files and notes for a tagged GitHub Release. Run in CI. |
| `scripts/export-fab.sh`, `scripts/split_fab.py` | Build, run all gates, export the JLC files to `fabrication/`. |
| `scripts/jlc-rotation-ack.txt` | Parts whose JLC rotation can't be verified automatically. They must be checked in the order preview. |
| `fabrication/` | Release outputs: Gerber zip, BOM, CPL, circuit JSON, previews and the rotation-check list. |
| `enclosure/` | 3D-printed ASA enclosure (JSCAD). `node enclosure/build.mjs` writes the STLs. The board size, J1 pad positions and part heights are hand-copied into its `DEFAULTS`, so moving J1 or the board edges needs a matching enclosure change. |
| `probe/` | The probe, an Android app (Kotlin). It drives a Vgate iCar Pro BLE (ELM327) adapter through a 6-pin to OBD-16 cable. It includes a simulated adapter for dry runs at home. |
| `firmware/` | The ESP32-C3 firmware. Not started; its README says what it will do. |
| `companion/` | The companion, an Android app. Not started; its README says what it will do. |
| `docs/` | Everything listed under Documentation. |
| `AGENTS.md` | Rules for AI coding agents working on this repo. `CLAUDE.md` just imports it. |

`dist/` and `checks/` are build outputs and are not committed.

## Hardware

```
Bike 12V --J1-- F1 1A -- TVS -- SS34 --+-- LV2843 buck -- 3V3 -- ESP32-C3 (BLE, native USB, 12 V sense on IO0)
USB-C VBUS ---- 1N5819WS --------------+                    \--- TCAN3414 -- CANH/CANL -- J1
```

- Parts: ESP32-C3-MINI-1 (U1), TCAN3414 CAN transceiver (U4), and a TI LV2843 buck from the bike's 12 V behind a 1 A fuse.
- Connection: J1 is a pigtail to the bike's 6-pin diagnostic connector (12 V, GND, CAN-H, CAN-L).
- Design tool: [tscircuit](https://tscircuit.com).
- Fabrication: JLCPCB with assembly.

### Build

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

`npm run check` runs the same gates without exporting.

### CI

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push to `master`, every `v*` tag and every pull request:
- **PCB gates:** `npm run check`, then `node scripts/check-fab-current.mjs`, which fails if `fabrication/` no longer matches a fresh build of the design. After a layout change, run `npm run fab` and commit `fabrication/` with it.
- **Probe:** `./gradlew test assembleDebug`. The debug APK is attached to the run for 14 days. It is signed with CI's own debug key, so uninstall a locally built copy before installing it (logs in the app's storage go with it).

### Releases

Pushing a `v<version>` tag, as in pitbox-app, publishes a GitHub Release. CI first runs both jobs on the tagged commit, and the release job runs only when both pass.

```sh
git tag -a v0.1.0 -m v0.1.0
git push origin v0.1.0
```

Each release holds these files, all named with the tag:
- the JLC upload files: Gerber zip, BOM, CPL and the rotation-check list
- the whole `fabrication/` folder as one zip
- the probe APK
- `SHA256SUMS`

The fabrication files are the committed ones, which CI has just checked against a fresh build. The notes name the board revision (from the header of `index.circuit.tsx`) and the order steps, and list the commits since the previous tag with a compare link. The version number belongs to the project, not the board: a release may change only the probe.

**Probe signing key.** Without a release key, the release's APK is a debug build signed with a one-off CI key. It won't install over any other copy, so you have to uninstall first, and the app's logs go with it. With a release key, each release installs over the previous one. To set the key up once:

```sh
T=~/.local/android-toolchain
$T/jdk17/bin/keytool -genkeypair -keystore ~/.android/pitbox-tap-probe-release.jks \
  -alias probe -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Pitbox Tap probe"
base64 -w0 ~/.android/pitbox-tap-probe-release.jks; echo
```

Then add four repository secrets on GitHub (Settings → Secrets and variables → Actions):
- `PROBE_KEYSTORE_BASE64`: the base64 output
- `PROBE_KEYSTORE_PASSWORD`: the password you chose
- `PROBE_KEY_ALIAS`: `probe`
- `PROBE_KEY_PASSWORD`: the same password (keytool's default PKCS12 keystore uses one password for both)

Back up the keystore and its password outside the repo. Without them, later releases can't install over copies signed with the key.

The key was made on 2026-11-30. Its certificate's SHA-256 is `a0f31bdf3c37afcd6a047dbce0dd41f5489938582bcbfdbbfac420092ef428ce`. To check a downloaded APK, run `apksigner verify --print-certs <apk>` and compare.

### Gotchas

- **Absolute output paths:** `npx tsci export <file> -f <fmt> -o <path>` needs an absolute `-o` path.
- **Part numbers:** verify every LCSC code and its Basic/Extended class with `npx tsci search --jlcpcb "Cxxxxx" --json`. Never guess one.
- **Placement first:** fix placement errors before looking at routing. A placement error makes the build skip autorouting entirely.
- **The autorouter is chaotic:** a 0.05 mm nudge can change everything. To fix a pcb-style or clearance hit, nudge the parts it joins (by 0.3 mm or less) and rerun every gate.
- **Clearance:** the router's own clearance targets are set in `lib/marginAutorouter.ts`, not on `<board>`; the board props are the DRC limits.
- **Hand routing:** only for short traces where nothing else wants to go. The router doesn't reliably avoid hand-routed (`pcbPath`) traces, and the pour ignores hand-routed vias.
- **The build's placement DRC is stricter than `tsci check placement`:** it treats touching courtyards (for example against U1's courtyard edge at y = ±6.85) as overlaps.

## Enclosure

```sh
node enclosure/build.mjs     # writes the STLs to enclosure/stl/
```

## Probe

See [probe/README.md](probe/README.md) to build and install it, and [docs/PROBE-GUIDE.md](docs/PROBE-GUIDE.md) to run it on a bike.

## Related

[pitbox-app](https://github.com/sunny-azu-red/pitbox-app) is the owner's self-hosted parts and service tracker, where the odometer readings end up. Its roadmap entry "Odometer readings from Pitbox Tap" is the other side of phase 8 in [docs/ROADMAP.md](docs/ROADMAP.md).

## License

MIT. See [LICENSE](LICENSE).
