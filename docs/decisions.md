# Decision log

Non-obvious choices for the Pitbox Tap board and why they were made. Newest first. Each entry says what was decided, why, and what not to undo without re-checking.

## Agent context (2026-12-13)
Measured from the agent sessions on this repo, as pitbox-app did the same day.
- **`.claude/settings.json` is committed** (this replaces "`.claude/` stays gitignored" below). It turns off what this project never uses: the claude.ai connectors and the engineering, productivity and modern-web-guidance plugins. Every request carried them, about 8k tokens of a 46k first request. The Artifacts tool stays. The companion is Android, not web, so modern-web-guidance doesn't help it; turn it back on here if a web UI is ever added. The tscircuit skill, worktrees and `settings.local.json` stay local.
- **AGENTS.md stays in one piece.** Claude Code reads a folder's own AGENTS.md only when files in that folder are read. The PCB lives at the repo root and its rules apply to `fabrication/`, CI and the enclosure too, so nothing in it is local to one folder. When firmware/ or companion/ gets rules of its own, they go in that folder's AGENTS.md, with a CLAUDE.md beside it that only imports it.
- **What agents learn goes in the repo, never only in an agent's memory** (AGENTS.md, "Working here"). One machine's memory held nothing the docs lacked, apart from the push rule.
- **docs/ file names are lowercase** (`spec.md`, `decisions.md`, `roadmap.md`, …), as in pitbox-app. They were capitals out of habit. Capitals are kept for the files tools look for by name: README.md, LICENSE, AGENTS.md and CLAUDE.md. Old releases' notes link to the checklist at their own tag, so they keep working.
- **Images are not the cost here:** about 1% of what agents sent, against about 18% for whole files dumped into the output. The rules in "Working here" are about reading in slices; no screenshot helper is needed.

## Probe run 2: read-only diagnostic scan (2026-12-02)
- **Decision:** the probe gets a **Deep scan** that finds every module answering diagnostics and sweeps its DIDs, besides the long passive capture. It was the "last resort" until now. The manual box may also address 0x700–0x7FF (it was 7DF/7E0–7E7).
- **Why:**
  - Run 1 found no odometer broadcast and no PID A6 on either bike.
  - OBDSTAR's tools read KTM mileage over the diagnostic port from the dash or the "MCU" body module, so it is very likely readable there. No DID is published, so the probe has to find it.
  - The bikes are in a remote garage for the winter. The owner asked for one trip per bike that tries everything, instead of trial and error.
- **Safety limits, enforced in code (`Elm.checkRequest`) and checked by the simulator tests:**
  - Read-only services only: 01, 09, 19 (report types 01/02/03/04/06/0A), 1A, 21 and 22, in the default session.
  - Request IDs 0x700–0x7FF only, never 0x7E8–0x7EF, and never an ID a module broadcasts on. Neither bike broadcasts in 0x700–0x7FF; the scan refuses to run if one does.
  - Never 10, 11, 14, 04, 23, 27, 2E, 2F, 31, 3B or 3D.
  - About 20 requests a second at most: one at a time, each waiting for its reply.
  - Every adapter setting a request depends on must answer `OK` first, or nothing is sent: a refused `ATCAF1` would send "0104" raw, which an ECU reads as service 04, Clear DTCs.
  - ISO-TP flow control is sent to the module's own request ID (`ATFCSH`), not to the reply ID minus 8, the adapter's default guess.
  - No requests at all unless Discover decoded the broadcast traffic, because the broadcast IDs are what keeps requests off normal traffic.
- **Accepted gap:** replies on 0x600–0x6FF are only seen when nothing broadcasts there. The 1290 broadcasts on 0x650, 0x6B9, 0x6E2 and 0x6F0, and a broadcast passing the reply filter would keep the adapter waiting after every request.
- **Independent review** (2026-12-02) before the trip. Fixed: spaces-off monitoring (back to the format run 1 proved), errors ending the whole scan, flow control, unchecked adapter settings, slow and multi-frame replies on the fast path, silent stretches, weak km matches shown as candidates, Dash km parsing, Stop inside long monitors.
  - The engine runs during the scan, so the battery doesn't drain. The owner has no mains power at the garage.
- **Not done:** extended session (10 03) or security access, even though more DIDs may be readable that way. If the odometer needs them, the owner decides.
- **Kept:** the hardware keeps CAN transmit, and the firmware decides what to send (Rev 7). A request the Vgate finds is a plain CAN frame the ESP32-C3's TWAI can send.

## Tagged releases (2026-11-30)
- **Decision:** a pushed `v*` tag publishes a GitHub Release with the JLC files (named with the tag), the whole `fabrication/` folder as a zip, the probe APK and `SHA256SUMS`. This is the same `v*` scheme as pitbox-app.
- **Why:** each board order has to be traceable to one fixed set of files and one commit. A downloaded `pitbox-tap-gerbers.zip` can't be told from the next revision's, but `pitbox-tap-v0.1.0-gerbers.zip` can.
- **How:**
  - The release job runs only after `pcb` and `probe` pass on the tagged commit.
  - It publishes the committed `fabrication/` files as they are (`scripts/release_assets.py`). It doesn't rebuild them: the `pcb` job has just checked that they match a fresh build, and a rebuild on another machine differs in last-digit float noise.
  - The release is created with `gh` and the job's own token, so no third-party release action is needed.
  - The notes list the commits since the previous `v*` tag, with a compare link; the first release links to the history (added 2026-12-05, as in pitbox-app). GitHub's generated notes list pull requests only, and changes go straight to `master`, so v0.2.0's showed none of its eight commits, and would list only Dependabot's once one is merged. The release job checks out the whole history for it, and `release_assets.py` fails on a shallow clone rather than call it a first release.
- **Probe signing:** the release key is optional and comes only from CI secrets, read through environment variables in `build.gradle.kts`. Without it, the release gets a debug APK signed with a one-off CI key, and the release notes say it won't install over other copies.
  - A key in the repo was ruled out: anyone could then sign an update to the installed app.
  - Failing the release without a key was ruled out: the JLC files matter more than the APK.
- **Kept on purpose:** the version number belongs to the project, not the board revision. The notes name the board revision, read from the header of `index.circuit.tsx`.

## In line with pitbox-app (2026-11-30)
- **pitbox-app is self-hosted, not a cloud app.** It runs on the owner's home server: plain HTTP, no login, no JSON API, reached on the home network or over the VPN, never directly from the internet. The docs used to say "cloud app" and "cloud endpoint". How the companion reaches it (over the VPN, or only the endpoint on the internet behind a reverse proxy, with a token) is open, and is decided in pitbox-app with the endpoint itself; roadmap.md, phase 8, lists what this side needs from it.
- **Who does what, and how a vehicle is linked** (owner, 2026-12-09). This replaces the same day's "the firmware sends a VIN, an odometer and its unit". The whole design is in roadmap.md, "Who does what" and phases 6 and 8.
  - **The firmware only reads and relays** the odometer, plus the VIN and unit when it finds them. The companion, not the firmware, talks to pitbox-app, so the firmware needs no network, no settings and no idea of vehicles.
  - **A vehicle is saved in the companion only when pitbox-app confirms its VIN and unit, and only with an odometer reading from the dongle.** The VIN and unit come from the dongle when it finds them, otherwise from the owner.
  - **Nothing converts a reading, and the unit is the owner's job in pitbox-app:** each vehicle's unit is set to the unit the dongle reads. Reading the unit from the bike is doubtful while the odometer itself isn't found yet. A mismatch is refused (a 422), not guessed at.
  - **No password or token while pitbox-app stays off the internet.** A per-vehicle password, made in pitbox-app and typed into the companion, was considered and dropped for now: obscurity behind the VPN is enough. For the same reason the docs don't name the server's host.
  - **A dongle is known by its ESP32-C3 factory MAC,** sent as its own dongle ID. It isn't the BLE address the phone sees, which a firmware privacy setting would change.
  - **One endpoint in pitbox-app,** answering 200, 204, 404 or 422 as proposed in roadmap.md, phase 8. pitbox-app confirms the codes when it builds it.
- **Each repo's agents may edit the other's docs about the link, and nothing else there** (relaxed the same day; it was "never edit pitbox-app from here"). The owner had to relay every change between the two sessions by hand.
  - **From here, in pitbox-app:** its AGENTS.md section "Pitbox Tap, the sister project", its roadmap entry "Odometer readings from Pitbox Tap", its README's Related section, `.gitignore` and `.gitattributes`.
  - **From pitbox-app, here:** the AGENTS.md section "pitbox-app, the sister project", roadmap.md phase 8, the README and decisions.md lines that mention pitbox-app, `.gitignore` and `.gitattributes`.
  - **Safeguards:**
    - Run `git status` in the other repo first.
    - Leave alone any file its own session has uncommitted changes in.
    - Make a separate commit there, holding only those files, in its commit format.
    - Never push or tag: a push to pitbox-app's `master` deploys to the real data.
  - The rule itself is in AGENTS.md, "pitbox-app, the sister project". pitbox-app's AGENTS.md has the same rule.
- **Borrowed from pitbox-app:**
  - Actions pinned to commit SHAs with the tag in a comment, and `.github/dependabot.yml` with monthly grouped updates. A moving tag can change what CI runs without a commit here.
  - CI cancels an older run only on a pull request. A run on `master` always finishes.
  - AGENTS.md: "Checks the change needs" table, the commit subject format (type prefix, plain words, why in the body), and "never weaken a check to get CI green".
- **Dependabot leaves npm out on purpose.** A tscircuit update changes the autorouted layout, so it is a board revision: update by hand, run `npm run fab`, review the board, commit `fabrication/`. Gradle (probe) and GitHub Actions are covered.

## Repo setup for GitHub (2026-11-30)
- **Agent instructions:** live in `AGENTS.md`, which any coding agent reads. `CLAUDE.md` is a one-line `@AGENTS.md` import so Claude Code loads the same rules. Edit `AGENTS.md`, not `CLAUDE.md`.
- **tscircuit skill:** `.claude/` stays gitignored (except `.claude/settings.json` since 2026-12-13), so the tscircuit skill isn't committed. Each machine installs it with `npx skills add tscircuit/skill`.
- **Line endings:** `.gitattributes` keeps `gradlew` and `*.sh` LF and `*.bat` CRLF. It marks `fabrication/**` as `-text`, so Git never rewrites the byte-exact JLC files (their CSVs are CRLF).
- **npm:** `package.json` is `"private": true`, so the repo can't be published to npm by accident.
- **`npm run check`:** runs the README gates in order, building before the checks that read `dist/`. It used to skip the build, which only worked when an old `dist/` existed.
- **CI:** GitHub Actions runs `npm run check` and `./gradlew test assembleDebug` on every push to `master` and every PR.
  - `scripts/check-fab-current.mjs` compares the committed `fabrication/pitbox-tap.circuit.json` with the fresh build. It looks at every `pcb_*` and `source_*` element, ignoring warnings, errors, generated IDs and element order, so a stale `fabrication/` can't reach a JLC order unnoticed.
  - A fresh clone reproduces the committed board exactly (checked on 2026-11-30).
  - It compares the circuit JSON only, not the Gerber zip; `npm run fab` regenerates both together.
  - Elements are paired by their own ID, and numbers may differ by up to 0.001 mm. The first CI run on GitHub failed on 34 pours and pour-touching traces whose first 200 characters were identical, while local rebuilds matched exactly. Pour clipping gives last-digit float noise across machines, so an exact comparison was too strict. On failure, the checker names the field and both values, and CI keeps the build as the `pcb-build` artifact.
  - **Pour outlines are compared as shapes** (since 2026-11-30): every vertex of each outline must lie within 0.005 mm of the other outline. A later CI run failed on the same board with 880 vs 883 vertices in two pours. The clipper leaves sub-micron edges and almost-straight vertices, and another machine's float noise keeps or drops a few of them. A design change moves a pour edge by at least a trace clearance (0.15 mm), so 0.005 mm still catches it. Tested: dropping every near-straight vertex passes; moving one vertex by 0.01 mm, a pour by 0.006 mm, a trace by 0.002 mm, or removing a pour fails. Everything else still compares at 0.001 mm.
  - CI uses the Node version in `.nvmrc`, which matches the local machine.

## Project name: Pitbox Tap (2026-11-30)
- **Decision:** the project, repo and build outputs are called **Pitbox Tap** (`pitbox-tap`), on GitHub as `sunny-azu-red/pitbox-tap`.
  - Fabrication files are `fabrication/pitbox-tap-*`.
  - The probe APK is `pitbox-tap-probe-debug.apk`.
  - Earlier names, `pcb-ble-odo`, `ktm-ble-odo` and `ktm-obd-probe`, are retired.
- **Why:**
  - The project grew from a PCB into a whole chain: PCB, enclosure, probe, firmware and companion.
  - The odometer is only its first use, so the name doesn't mention it.
  - It sits next to the owner's self-hosted app, pitbox-app.
  - "Tap" means tapping into the bike's bus. It doesn't make the hardware read-only: CAN transmit stays possible in hardware, and firmware restricts it (see Rev 7).
- **The two Android apps are the probe and the companion** (owner, 2026-12-09), named like their folders, `probe/` and `companion/`. The probe is the research app that reads the bike through a Vgate adapter; the companion is the app that saves vehicles from the dongle and syncs their odometers to pitbox-app. The repo's top level is one folder per part: `probe/` (it was `android-probe/`), `companion/`, `firmware/`, `enclosure/`, `fabrication/`.
- **Kept on purpose:** the probe's Android ID stays `dev.ktmodo.probe`, so installed copies update in place. The real companion will get its own ID.

## Rev 7 (2026-11-29): bike-safe 12 V and CAN interface

Requirement from the owner: nothing on this board may affect the bike (fuses, CAN bus, battery), and the bike is under warranty. CAN transmit stays physically possible so firmware can request the odometer if it has to.

### F1: 1 A fast fuse ahead of everything
- **Decision:** Littelfuse 0466001.NRHF (C151135, 1206, 63 V, Extended). Order: J1.V12 → `V12_RAW` → F1 → `V12_IN` → TVS, SS34 and the sense divider.
- **Why:**
  - The diag-port supply is fuse 7 (10 A) on the RC 390 platform, shared with the ABS unit and the dash. A short here (a cracked C1, a failed TVS) must open our fuse, not the bike's.
  - Melting I²t is 0.042 A²s, against about 0.001 A²s of C1 hot-plug inrush. A 1 A fast fuse clears a hard short in milliseconds.
  - A one-time fuse was chosen over a PTC: a tripped PTC keeps drawing current from the battery, but an open fuse draws nothing.
- **Placement:** J1's silkscreen labels fill x −15.1 to −12.7. F1 stands vertical just right of them, and D1 and D2 moved right by 2.5 and 1.45 mm.
- **Don't:** connect anything to `V12_RAW` except J1 and F1. `verify-design.mjs` checks this.

### Rev 7 placement
- **Moved:**
  - D1 and D2 moved right for F1. BOOT pads JP1 moved to x 1.55 so the 12 V sense cluster (R11/R12/C10 at y 6.6) and its labels fit.
  - R10 sits under U4.
- **Search:** a parallel nudge search (30 rounds) settled BUCK.y at 0.05 (the cluster moved as one unit, so the hot loop is unchanged at 7.7 mm²), with small shifts of U4, R7, R10 and R11.
- **Result:** 0 build errors, no shorts, 0 pcb-style issues, minimum clearance 0.151 mm, 51 vias.

### U4: TCAN3414DR instead of SN65HVD230
- **Decision:** TI TCAN3414DR (C22396693, Extended, 629 in stock). It's the same SOIC-8 footprint on the same pads.
  - TXD ← IO4, with R10 10k pull-up.
  - RXD → IO5.
  - STB ← IO6, with R9 10k pull-up.
  - SHDN → GND.
- **Why:**
  - The HVD230's bus pins only tolerate −4 to +16 V. A lost pigtail ground pulls the board up towards 12 V relative to the bus, and so would a CAN wire shorted to 12 V or a 24 V jump start. Its clamp diodes would then load the bike's bus.
  - The TCAN3414 has ±58 V bus fault protection, ±30 V common mode, ±10 kV IEC 61000-4-2 on the bus pins, and is passive when unpowered (5 µA). It runs from 3.3 V, so no 5 V rail is needed.
- **Rejected:**
  - TCAN337/TCAN330: they have a silent pin, but only ±14 V fault protection.
  - MAX33053E: ±65 V and a silent pin, but 10 in stock at about $14.
  - TJA1051/SIT1051/TCAN1051HV: need a 5 V rail.
- **No external CAN ESD diode:** the transceiver's own IEC rating covers it, and an extra diode across the bus is one more part that could fail short.
- **Bus-safe defaults:** STB high means standby with the driver off; TXD high means recessive. The internal pull-ups are only a failsafe, so TI advises external ones, and R9/R10 are those.

### Transmit kept possible (owner's decision)
- Hard-wiring TXD recessive, or fitting a silent-mode transceiver, was offered and declined. If the 2021 bike doesn't broadcast the odometer, firmware has to send a request, and boards that can't transmit would be useless.
- Restrictions live in firmware: see spec.md, "Firmware requirements".

### 12 V sense
- **Decision:** R11 220k (C25767, preferred) / R12 22k (C25768, Basic), with C10 100 nF, into IO0 (ADC1_CH0). It senses V12_IN, which is behind F1.
- **Why:**
  - The diag 12 V is probably permanent. Firmware needs the battery voltage to stop before it drains the battery, and to see charging voltage.
  - The ratio is 11. 29.2 V reads at most 2.70 V, within the ADC's 11 dB range, and the pin can never see 3.3 V.
  - It draws about 57 µA.
  - The whole divider sits at the 12 V end, so the long trace to the module carries only a 220k-limited signal.
- **Rejected:** a hardware UVLO on the buck's SHDN pin. USB-only bench power (about 4.3 V on VIN_P) has to keep working too, and D5's reverse leakage into VBUS made a combined divider unreliable.

### Rev 6 electrical review (done before rev 7, no changes needed)
- **Checked against the LV284 datasheet:** pin map, SHDN tied to VIN, 95 ns minimum on-time (about 160 ns at the 29.2 V clamp), 45 V abs max, inductor ripple (about 0.17 A), and output capacitance (about 13 µF effective, inside 4.7–100 µF).
- **Pin maps:** the ESP32, USB-C and CAN pin maps are correct.
- **BOM:** all LCSC codes resolve to the intended parts.
- **Accepted small items:** USB pair lengths differ by 5 mm; VIN_P has a 0.38 mm neck; U4's label sits on its body; L1 saturates at 1.22 A; the bench-only USB port has no ESD diode.

## Rev 6 (2026-11-29): fixes from an independent review

### Single power path: USB feeds the buck, no LDO
- **Decision:** Delete the ME6211 LDO (U3), C4, C5 and the buck isolation diode D4. USB VBUS reaches VIN_P through D5, and the FB divider senses V3V3 directly.
- **Why:**
  - In rev 5, R1 sensed the buck output before D4. D4's load-dependent 0.1 to 0.5 V drop then let the rail wander between about 2.9 and 3.6 V.
  - The LV284 datasheet (SNVSA23B, section 6.5) gives D_MAX 96 %, R_DSon 0.5 ohm and UVLO 4.0 V rising / 3.0 V falling. So from about 4.3 V of USB the buck can still make about 3.8 V, and it stays in regulation down to about 3.9 V input (see spec.md).
  - Removing the LDO also removes one Extended part and four placements.
- **Don't:** add a second 3V3 source without isolating it from the FB sense point.

### Divider 33k / 10k
- **Decision:** R1 = 33k (C25779), R2 = 10k (C25744).
- **Why:**
  - Worst case 3.13 to 3.45 V, nominal 3.29 V. Both are Basic, and 10k is already in the BOM.
  - The 22k / 6.8k pair suggested in the review was rejected because 6.8k (C25917) is not a Basic part.

### C1: 10 uF 50 V X5R 1206 (C13585, Basic)
- **Why:** The SMBJ18CA clamps at about 29.2 V, and the old 25 V 0805 part was under-rated. 10 uF was chosen over the 4.7 uF X7R (C29823) because it keeps more capacitance under DC bias.
- **Note:** No Basic 50 V 0805 exists at JLC. A 0805 would shrink the hot loop by about 1.5 mm², but only as an Extended part.

### TVS moved to V12_IN
- **Decision:** D2.K connects to the pigtail side of the SS34 D1.
- **Why:** So that negative transients don't stress D1 on its own.

### L1 stays MSS6132T-223MLC (known 1.22 A saturation)
- **Why:** On 2026-11-29 no JLC-stocked shielded 22 uH part of 6.3 mm or less was rated 1.5 A or more. Searched:

  | Part | LCSC | Size | Saturation | Notes |
  |---|---|---|---|---|
  | CLF6045NIT-220M-D | C138611 | 6.3 mm | 1.4 A | AEC-Q200 |
  | CMLW5040S220MST | C431346 | 5 x 5 mm | 1.4 A | |
  | CKCS6020 | C5291863 | | 1.05 A | |
  | SDR0805-220ML | C139488 | 7.8 mm | | unshielded |

- **Note:** L1 stock at JLC is low (about 134). If it runs out, CLF6045NIT-220M-D is the closest drop-in, but it needs a new footprint import (`npx tsci import C138611`).

### Layout approach for the buck
- **Decision:** The hot loop is hand-routed on top with no vias: C1+ to U2.VIN, U2.SW to D3.K, D3.K to L1.pin2, D3.A to C1-. Also hand-routed: VIN to N_SHDN, CB to C2, SW to C2, and the 2.7 mm C7 to U1.3V3 decoupling link. Three GND vias at the C1-/D3 anode point. The measured loop area is 7.7 mm², against 21.7 mm² in rev 5.
- **Limit on the loop area:** below this needs an 0805 50 V input cap (Extended only at JLC) or overlapping courtyards. The floor is set by the courtyards of the 1206 C1, the SOD-323 D3 and the SOT-23-6 U2.
- **Why:**
  - The autorouter repeatedly sent other nets (USB D+, V3V3) through the 2 mm gap between D3 and L1, which forced SW into 3-via detours.
  - "Unbroken" GND pours (`<copperpour unbroken outline>`) on both layers are router obstacles for every other net, which keeps the area over and under the buck clear.
- **Don't:**
  - Hand-route long traces. The capacity autorouter in tscircuit 0.0.3301 does not reliably treat hand-routed (`pcbPath`) traces as obstacles; it put GND vias and traces across a hand-routed USB pair.
  - Hand-route traces that change layer. The GND pour filled straight over those vias, which is a short.
  - Short hand routes in places nothing else needs, like the buck internals, have been reliable.

### USB D+/D- routing
- **Decision:** The pair is autorouted. The unbroken buck pours steer it into the lane along the bottom edge, below the buck. Result: 2 vias each, both 0.15 mm wide (still true in rev 7). Rev 6 lengths were D+ 35.8 mm and D- 30.5 mm; rev 7 re-routed them along the same lane.
- **Why:**
  - A `<differentialpair>` can't be used: it needs exactly one 2-pad trace per side, and the USB-C A/B-row bridge makes each net three pads.
  - The 0.15 mm width is needed for the A/B bridges between 0.5 mm-pitch pads.
  - The 5 mm length difference is about 30 ps. That is irrelevant at USB full speed (12 Mbit/s, 83 ns per bit).
- **Don't:** hand-route the pair. See the hand-routing notes under "Layout approach for the buck".

### ESP32 EPAD as nine GND pins
- **Decision:** In `imports/ESP32_C3_MINI_1_N4.tsx`, the eight square EPAD segments are pins 54 to 61 (GND23 to GND30).
- **Why:** As duplicate "pin49" pads, tscircuit made them internal ports with no net, so the pour and DRC treated them as foreign copper. They are now real GND pads, bonded by the top pour and stitched with tented vias.

### Clearance 0.15 mm, and the margin router
- **Decision:** The board sets `minTraceToPadEdgeClearance`, `minViaEdgeToPadEdgeClearance` and `minPadEdgeToPadEdgeClearance` to 0.15 mm. These are also the DRC limits.
- **Router wrapper:** `lib/marginAutorouter.ts` runs the same default solver core uses (capacity-autorouter 0.0.1165, AutoroutingPipelineSolver9_PreloadedTraceGraph) with:

  | Router-only setting | Value |
  |---|---|
  | `defaultObstacleMargin` | 0.2 mm |
  | trace-to-pad target | 0.16 mm |
  | via-to-pad target | 0.25 mm |
  | trace-to-hole target | 0.25 mm |

- **Why:**
  - Several router stages fall back to a 0.1 mm trace/via clearance and ignore the board setting, so dense spots finished at 0.09 to 0.12 mm. That is below JLC's 0.1 mm process minimum in places.
  - Board props set both the router targets and the DRC limits, so they can't be raised without also raising DRC.
  - A higher `<autoroutingphase>` target made the router run out of iterations. `autorouterEffortLevel` had no effect.
  - At a 0.15 mm margin the wrapper reproduces the stock routing exactly.
- **Extra check:** `verify-design.mjs` measures true copper geometry (round-capped traces, pads, vias). The built-in DRC and `tsci check shorts` missed a 17 µm GND-via-on-VIN_P overlap in one build. Rev 6 minimum: 0.159 mm. Rev 7 minimum: 0.151 mm (C8.pin1 to a V3V3 trace), with 51 vias.
- **Placement:** this placement came from a parallel nudge search over the small parts. The router is deterministic but chaotic: moving C6 by 0.3 mm re-routed the board into two clearance violations. After any placement change, rerun every gate.
- **Known deviation:** VIN_P is 0.5 mm from D1 to D5. Between D5 and U2.N_SHDN it narrows to 0.38 to 0.44 mm for about 1.5 mm, plus a 0.06 mm-long neck at the SHDN pad entry. That is fine for under 0.5 A.

### Silkscreen
- **Designators:** placed through `pcbSx` offsets (the `LABEL` table in `index.circuit.tsx`), 0.8 mm tall, each beside its own part.
- **R8 and C7:** boxed in by R8/C6/U1 and the antenna keepout. Their own vertical designators are hidden, and horizontal 0.5 mm board-level labels sit in the 0.9 mm gap above them.
- **Note:** `pcbStyle.silkscreenTextPosition` exists in the props but core ignores it.

### JLC rotation acknowledgements
- **Decision:** `scripts/jlc-rotation-ack.txt` lists the parts tscircuit can't verify: U1, U4, L1. `export-fab.sh` and `verify-design.mjs` fail on any other unverified part.
- **Why:**
  - U4's pads are a standard SOIC (pin 1 bottom-left, counter-clockwise); only the footprint's pin-1 label disagrees with JLC's. That is still true for the rev 7 TCAN3414 import, which uses the same footprint.
  - U1 has no pin-1 metadata.
  - L1 is non-polar.
- **CPL position:** CPL "Mid X/Y" is the EasyEDA footprint origin, not tscircuit's pad bounding-box centre. They differ only for J2, by 0.425 mm.

### Repo housekeeping
- `.agents/` (a duplicate of `.claude/skills/tscircuit`) was deleted.
- `dist/` and `checks/` are build outputs, so they are gitignored and untracked. The release keeps `fabrication/pitbox-tap.circuit.json`.

## Rev 3 to rev 5 (2026-11-29): size and enclosure

- **Board size:**
  - Rev 3: 35 x 25 mm with the antenna overhang and M3 holes.
  - Rev 4: 33 x 25 mm, with no holes (the enclosure clamps the edges). 32 mm does not fit.
  - Rev 5 and later: back to 35 x 25 mm for breathing room.
- **Antenna:** The module's antenna overhangs the right edge (Espressif's preferred placement), with 4 mm corner keepouts.
- **Clamp strips:** 1.2 mm copper- and part-free strips along the top and bottom edges, for the enclosure rails.
- **USB-C:** used only to flash on the bench before the board goes in. The enclosure has no USB opening.
- **Vias:** tented (`defaultViaTenting`), so silkscreen can print over them.

## Rev 2 (2026-11-28): part choices

- **TVS:** SMBJ18CA (C83327) instead of SMBJ24CA, so that the clamp (about 29 V) stays below the buck's absolute maximum.
- **Buck:** TI LV2843DDCR (C575580, 4 to 40 V, non-synchronous, so it needs catch diode D3). It replaced the TPS54302, which JLC doesn't stock.
- **BOOT entry:** exposed pads (JP1), not a tactile switch.
- **No 120 ohm CAN termination:** the ECU and dash already terminate the bus.
- **Wrong spec codes:** several LCSC codes in the original spec were wrong:

  | Code | Actually is |
  |---|---|
  | C17414 | 10k 0805 resistor |
  | C15849 | 1 uF capacitor |
  | C111033 | op-amp |
  | C9865 | TPS54331 |

  Always verify a code with `npx tsci search --jlcpcb`.
- **L1 footprint:** the curved Coilcraft pads got extra rectangular "router anchor" pads inside them.
