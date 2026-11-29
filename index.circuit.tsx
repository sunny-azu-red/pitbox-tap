/**
 * KTM OBD-II BLE Odometer — rev 7. 35 x 25 mm, 2-layer FR4, top-side assembly.
 * The ESP32-C3-MINI-1 PCB antenna overhangs the right board edge by 5.4 mm
 * (Espressif's preferred placement), so the assembly is ~40.4 x 25 mm.
 * Requirements and decision log: docs/SPEC.md, docs/DECISIONS.md.
 *
 * Bike 6-pin diag pigtail (12V/GND/CANH/CANL) -> F1 1 A fast fuse (so no
 * fault on this board can blow the bike's diag fuse, which also feeds the
 * ABS unit and dash) -> SMBJ18CA TVS on V12_IN -> SS34 reverse-polarity
 * diode -> VIN_P -> LV2843 buck -> V3V3 (3.3 V).
 * USB-C VBUS -> 1N5819WS -> VIN_P (the buck also runs from USB; UVLO 4 V).
 * The FB divider senses V3V3 directly: Vout = VFB (0.74-0.79 V) x (1 + 33k/10k)
 * = 3.13-3.45 V worst case with 1 % resistors (nominal 3.29 V).
 * ESP32-C3-MINI-1-N4 (native USB on GPIO18/19) + TCAN3414 CAN transceiver
 * (+/-58 V bus fault protection, passive when unpowered). It powers up in
 * standby (STB pulled high, driver off) and TXD is pulled recessive, so the
 * bus is untouched until firmware deliberately enables it. 12 V sense divider
 * (220k/22k) on IO0 for battery protection in firmware.
 * NO 120R CAN termination (bike ECU + dash already terminate the bus).
 *
 * Board origin is the board centre: x = -17.5..+17.5 mm, y = -12.5..+12.5 mm.
 * Left end = service end: OBD pigtail pads (J1) and the internal USB-C (J2,
 * flashing only) both on the left edge. The enclosure clamps the top/bottom
 * edges, so a 1.2 mm copper/part-free margin runs along both of them.
 */
import { ESP32_C3_MINI_1_N4 } from "./imports/ESP32_C3_MINI_1_N4"
import { TYPE_C_31_M_12 } from "./imports/TYPE_C_31_M_12"
import { TCAN3414DR } from "./imports/TCAN3414DR"
import { LV2843DDCR } from "./imports/LV2843DDCR"
import { SMBJ18CA } from "./imports/SMBJ18CA"
import { SS34 } from "./imports/SS34"
import { A_1N5819WS } from "./imports/A_1N5819WS"
import { MSS6132T_223MLC } from "./imports/MSS6132T_223MLC"
import { PigtailPads } from "./lib/PigtailPads"
import { BootPads } from "./lib/BootPads"
import { marginAutorouter } from "./lib/marginAutorouter"

// JLCPCB Basic parts (verified against the JLC parts DB via `tsci search`)
const LCSC = {
  C100n_0402: "C1525", // 100nF 16V X7R 0402
  C1u_0402: "C52923", // 1uF 25V X5R 0402
  C10u_1206_50V: "C13585", // 10uF 50V X5R 1206 (buck input, sees the 29 V TVS clamp)
  C10u_0805_25V: "C15850", // 10uF 25V X5R 0805
  C10u_0603: "C19702", // 10uF 10V X5R 0603
  R10k_0402: "C25744",
  R5k1_0402: "C25905",
  R33k_0402: "C25779",
  R22k_0402: "C25768",
  R220k_0402: "C25767", // JLC "preferred" (no setup fee)
}
/** F1: Littelfuse 0466001.NRHF, 1 A fast-acting, 63 V, 1206 (Extended) */
const LCSC_FUSE_1A = "C151135"

// Board outline
const BOARD_W = 35
const BOARD_H = 25
const EDGE_R = BOARD_W / 2 // +17.5 mm
const EDGE_T = BOARD_H / 2 // +12.5 mm

// ESP32-C3-MINI-1 (rotated -90 deg so its antenna points +X). In the module's
// own frame the shield spans y -5.6..+5.6 mm and the antenna section
// y +5.6..+11.0 mm. The board ends exactly at the shield/antenna boundary so
// the whole antenna section overhangs the right edge; module centred in Y.
const MODULE_X = EDGE_R - 5.6 // 11.9
const MODULE_Y = 0
const MODULE_HALF_H = 6.85 // module courtyard half-height (y)
// Board corners beside the overhanging antenna: no copper/parts within 4 mm.
const ANT_CORNER_W = 4
// EPAD (3 x 3 grid of 1.45 mm squares, 1.975 mm pitch) centre = module origin
const EPAD_PITCH = 1.975

// Copper/part-free strips along the top and bottom edges (enclosure ribs)
const EDGE_MARGIN = 1.2

/** The buck cluster (U2, C1, C2, D3, L1, its hand routes, vias and keep-clear
 * pours) is laid out in one frame; BUCK shifts it as a whole. */
const BUCK = { x: 0, y: 0.05 }
const b = (x: number, y: number) => ({ x: x + BUCK.x, y: y + BUCK.y })

/** PCB placement of every part: x, y (mm, board centre origin), rotation (deg). */
const P = {
  J1: { x: -16.25, y: 6.2, r: 0 },
  J2: { x: -12.106, y: -6.075, r: -90 },
  F1: { x: -12.55, y: 8.6, r: 90 },
  D1: { x: -7.6, y: 9.6, r: 180 },
  D2: { x: -7.75, y: 5, r: 0 },
  D5: { x: -7.4, y: -1, r: 270 },
  R3: { x: -8.4, y: -3.9, r: 90 },
  R4: { x: -8.45, y: -8.3, r: 270 },
  U2: { ...b(-4.3, -3.9), r: 90 },
  C1: { ...b(-5.0, -8.35), r: 270 },
  D3: { ...b(-2.95, -7.98), r: 270 },
  C2: { ...b(-1.98, -3.9), r: 270 },
  L1: { ...b(1.93, -6.8), r: 180 },
  C3: { x: 7.2, y: -8.6, r: 90 },
  R1: { x: -4.25, y: -0.25, r: 270 },
  R2: { x: -5.55, y: -0.25, r: 90 },
  U4: { x: 1.5, y: 2.05, r: 90 },
  C9: { x: 3.8, y: 5.45, r: 0 },
  R9: { x: -3.05, y: 0.4, r: 270 },
  R10: { x: 0.5, y: -1.5, r: 0 },
  R11: { x: -3.4, y: 6.6, r: 90 },
  R12: { x: -2, y: 6.6, r: 90 },
  C10: { x: -0.5, y: 6.6, r: 90 },
  R6: { x: 2.4, y: -2.5, r: 0 },
  R7: { x: 4.3, y: -2.6, r: 0 },
  JP1: { x: 1.55, y: 9.3, r: 0 },
  C6: { x: 11.9, y: 10, r: 0 },
  C7: { x: 13, y: 7.85, r: 90 },
  R5: { x: 10.4, y: 7.85, r: 270 },
  C8: { x: 9.2, y: 7.85, r: 90 },
  R8: { x: 11.7, y: 7.85, r: 270 },
}
/**
 * Designator placement: offset from the part centre in BOARD axes (mm) and
 * font size, chosen so each label sits beside its own part, clear of pads,
 * other parts and the clamp strips. Applied through pcbSx, which works in the
 * part's rotated frame, so the offset is rotated back here.
 */
const LABEL: Partial<Record<keyof typeof P, [number, number, number]>> = {
  R5: [-0.7, 1.6, 0.8],
  C8: [-0.9, 0, 0.8],
  C6: [-2.1, 0.6, 0.8],
  R1: [0, 1.6, 0.8],
  R2: [0, 1.6, 0.8],
  R9: [0, 1.6, 0.8],
  D5: [-1.4, 0.8, 0.8],
  R3: [0.9, 0, 0.8],
  R4: [0.9, 0, 0.8],
  C2: [0.9, 1.1, 0.8],
  C3: [-1.4, 0, 0.8],
  R6: [0, 0.9, 0.8],
  R7: [0, 0.9, 0.8],
  C9: [0, 0.9, 0.8],
  D3: [0, -2.6, 0.8],
  C1: [-1.6, 0, 0.8],
  U2: [-2.2, 0, 0.8],
  U4: [0, 0, 0.8],
  D1: [4.0, 0, 0.8],
  F1: [1.6, -1.2, 0.8],
  R10: [-1.55, 0, 0.8],
  R11: [0, -1.6, 0.8],
  R12: [0, 1.6, 0.8],
  C10: [1.2, 0, 0.8],
  D2: [0, -2.5, 0.8],
}
/** R8 and C7 are boxed in (R8/C6/U1/antenna keepout): their vertical
 * designators are hidden and replaced by horizontal board-level labels in
 * the 0.9 mm gap above them. */
const BOARD_LABELS: Array<{ text: string; x: number; y: number }> = [
  { text: "R8", x: 11.7, y: 8.95 },
  { text: "C7", x: 13.0, y: 8.95 },
]
const xy = (p: { x: number; y: number }): [number, number] => [p.x, p.y]
const labelSx = (ref: keyof typeof P) => {
  if (BOARD_LABELS.some((l) => l.text === ref)) return { pcbSx: { "& silkscreentext": { visibility: "hidden" as const } } }
  const l = LABEL[ref]
  if (!l) return {}
  const a = (-P[ref].r * Math.PI) / 180
  const lx = l[0] * Math.cos(a) - l[1] * Math.sin(a)
  const ly = l[0] * Math.sin(a) + l[1] * Math.cos(a)
  return { pcbSx: { "& silkscreentext": { pcbX: +lx.toFixed(3), pcbY: +ly.toFixed(3), fontSize: l[2] } } }
}
const at = (ref: keyof typeof P) => ({ pcbX: P[ref].x, pcbY: P[ref].y, pcbRotation: P[ref].r, ...labelSx(ref) })
/** Board coordinates -> the local frame of a part (what pcbPath expects). */
const toLocal = (ref: keyof typeof P, x: number, y: number) => {
  const { x: cx, y: cy, r } = P[ref]
  const a = (-r * Math.PI) / 180
  const dx = x - cx
  const dy = y - cy
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) }
}


/** Tented GND stitching vias (hand placed). */
const GND_VIAS: Array<[number, number]> = [
  // U1 EPAD: the four gap crossings between the 3 x 3 pad grid ...
  ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => [MODULE_X + (sx * EPAD_PITCH) / 2, MODULE_Y + (sy * EPAD_PITCH) / 2] as [number, number])),
  // ... and the free ring between the EPAD and the module's edge pads
  [MODULE_X - 1, MODULE_Y + 4.0],
  [MODULE_X + 1, MODULE_Y + 4.0],
  [MODULE_X - 1, MODULE_Y - 4.0],
  [MODULE_X + 1, MODULE_Y - 4.0],
  // beside U1 pins 1/2 (GND1/GND2)
  [MODULE_X + 3.6, MODULE_Y + 4.6],
  // buck hot-loop ground point: C1- / D3 anode
  xy(b(-6.05, -9.8)),
  xy(b(-3.6, -9.95)),
  xy(b(-2.0, -9.15)),
]

export default () => (
  <board
    width={`${BOARD_W}mm`}
    height={`${BOARD_H}mm`}
    layers={2}
    fabricatorPreset="jlcpcb_standard"
    defaultTraceWidth="0.2mm"
    minTraceWidth="0.15mm"
    minViaHoleDiameter="0.3mm"
    minViaPadDiameter="0.6mm"
    minBoardEdgeClearance="0.3mm"
    minTraceToPadEdgeClearance="0.15mm"
    minViaEdgeToPadEdgeClearance="0.15mm"
    minPadEdgeToPadEdgeClearance="0.15mm"
    defaultViaTenting="top_and_bottom_tented"
    autorouter={{ algorithmFn: marginAutorouter({ margin: 0.2, traceToPad: 0.16, viaToPad: 0.25, traceToHole: 0.25 }) }}
    pcbStyle={{ viaHoleDiameter: "0.3mm", viaPadDiameter: "0.6mm", silkscreenFontSize: "0.8mm" }}
  >
    <schematicsheet name="main" displayName="KTM OBD BLE Odometer" sheetIndex={0} />
    <schematicsection name="input" displayName="Bike pigtail + 12V protection" />
    <schematicsection name="buck" displayName="LV2843 buck -> 3V3" />
    <schematicsection name="usb" displayName="USB-C (flashing) -> VIN_P" />
    <schematicsection name="mcu" displayName="ESP32-C3-MINI-1-N4" />
    <schematicsection name="can" displayName="TCAN3414 CAN (no 120R termination)" />
    <net name="GND" isGroundNet />
    <net name="V3V3" isPowerNet nominalTraceWidth="0.3mm" />
    <net name="VIN_P" isPowerNet nominalTraceWidth="0.5mm" />
    <net name="V12_RAW" isPowerNet nominalTraceWidth="0.5mm" />
    <net name="V12_IN" isPowerNet nominalTraceWidth="0.5mm" />
    <net name="SW" nominalTraceWidth="0.4mm" />
    <net name="VBUS" isPowerNet nominalTraceWidth="0.2mm" />
    {/* 0.15 mm: the A/B-row bridges must pass between 0.5 mm-pitch pads */}
    <net name="USB_DP" nominalTraceWidth="0.15mm" />
    <net name="USB_DM" nominalTraceWidth="0.15mm" />

    {/* ---- RF: the antenna section overhangs the right edge (nothing under
         it). Keep the board corners beside it free of copper, traces, vias
         and parts on both layers. The GND pour may run under the shield. ---- */}
    {[1, -1].map((side) => (
      <keepout
        key={`ant${side}`}
        shape="rect"
        pcbX={EDGE_R - ANT_CORNER_W / 2}
        pcbY={side * (MODULE_HALF_H + (EDGE_T - MODULE_HALF_H) / 2)}
        width={ANT_CORNER_W}
        height={EDGE_T - MODULE_HALF_H}
        layers={["top", "bottom"]}
        excludeRefs={[".U1"]}
      />
    ))}

    {/* ---- Enclosure clamping ribs: no copper, traces, vias or parts within
         EDGE_MARGIN of the top and bottom edges (both layers). ---- */}
    {[1, -1].map((side) => (
      <keepout
        key={`rib${side}`}
        shape="rect"
        pcbX={0}
        pcbY={side * (EDGE_T - EDGE_MARGIN / 2)}
        width={BOARD_W}
        height={EDGE_MARGIN}
        layers={["top", "bottom"]}
      />
    ))}

    {/* J2's two plastic locating-peg holes (NPTH): the router does not see
        them, so reserve them with small keepouts. */}
    {[-1, 1].map((side) => {
      const h = { x: P.J2.x + 0.9056, y: P.J2.y - side * 2.8999 } // J2 rot -90
      return (
        <keepout
          key={`peg${side}`}
          shape="rect"
          pcbX={h.x}
          pcbY={h.y}
          width={1.2}
          height={1.2}
          layers={["top", "bottom"]}
          excludeRefs={[".J2"]}
        />
      )
    })}

    {/* ---------------- Bike pigtail pads (left edge) ---------------------- */}
    <PigtailPads name="J1" {...at("J1")}
      schX={-10.46}
      schY={6.5}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="J1.V12" to="net.V12_RAW" />
    <trace from="J1.GND" to="net.GND" />
    <trace from="J1.CANH" to="net.CANH" />
    <trace from="J1.CANL" to="net.CANL" />

    {/* ---------------- 12 V input protection ------------------------------ */}
    {/* F1 is the first part after the pigtail. Every other part on the board
        (TVS, SS34, buck, sense divider) sits behind it, so a shorted part
        here opens F1 (1 A fast, I2t 0.042 A2s) long before the bike's 10 A
        diag fuse (shared with ABS and the dash) could see the fault. */}
    <fuse
      name="F1"
      footprint="1206"
      currentRating="1A"
      voltageRating="63V"
      {...at("F1")}
      supplierPartNumbers={{ jlcpcb: [LCSC_FUSE_1A] }}
      manufacturerPartNumber="0466001.NRHF"
      schX={-9.0}
      schY={8.8}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="F1.pin1" to="net.V12_RAW" />
    <trace from="F1.pin2" to="net.V12_IN" />
    {/* TVS directly on the pigtail (before the SS34) so it clamps both
        polarities of a transient before it reaches the series diode. */}
    <SMBJ18CA name="D2" {...at("D2")}
      schX={-8.39}
      schY={6.2}
      schRotation={270}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="D2.K" to="net.V12_IN" />
    <trace from="D2.A" to="net.GND" />

    <SS34 name="D1" {...at("D1")}
      schX={-7.2}
      schY={7.6}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="D1.anode" to="net.V12_IN" />
    <trace from="D1.cathode" to="net.VIN_P" />

    {/* ---------------- LV2843 buck, VOUT = 0.765*(1+33k/10k) = 3.29 V ----- */}
    <capacitor
      name="C1"
      capacitance="10uF"
      maxVoltageRating="50V"
      footprint="1206"
      {...at("C1")}
      maxDecouplingTraceLength={8}
      supplierPartNumbers={{ jlcpcb: [LCSC.C10u_1206_50V] }}
      schX={-6.12}
      schY={6.2}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="C1.pin1" to="net.VIN_P" />
    <trace from="C1.pin2" to="net.GND" />
    {/* Hot loop (C1 -> U2 VIN -> SW -> D3 -> C1) hand routed on top: C1+ is
        1.2 mm below VIN, and D3's anode returns straight to C1- where
        three GND vias tie the loop to the bottom plane at one point. */}
    <trace from="C1.pin1" to="U2.VIN" thickness="0.5mm" pcbPath={[toLocal("C1", ...xy(b(-4.3, -6.19)))]} />
    <trace from="D3.anode" to="C1.pin2" thickness="0.6mm" pcbPath={[toLocal("D3", ...xy(b(-3.6, -9.8)))]} />

    <LV2843DDCR name="U2" {...at("U2")}
      schX={-3.15}
      schY={6.6}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="U2.VIN" to="U2.N_SHDN" thickness="0.5mm" pcbPath={[]} />
    <trace from="U2.CB" to="C2.pin1" thickness="0.3mm" pcbPath={[toLocal("U2", ...xy(b(-2.55, -2.55))), toLocal("U2", ...xy(b(-1.98, -3.12)))]} />
    <trace from="U2.VIN" to="net.VIN_P" />
    <trace from="U2.N_SHDN" to="net.VIN_P" />
    <trace from="U2.GND" to="net.GND" />
    {/* SW node hand routed: shortest possible copper, no vias. U2.SW drops
        straight to D3's cathode, which faces L1.pin2 across a 2 mm gap. */}
    <trace from="U2.SW" to="D3.cathode" thickness="0.5mm" pcbPath={[toLocal("U2", ...xy(b(-3.35, -6.41)))]} />
    <trace from="D3.cathode" to="L1.pin2" thickness="0.6mm" pcbPath={[]} />
    <trace from="U2.SW" to="C2.pin2" thickness="0.4mm" pcbPath={[toLocal("U2", ...xy(b(-2.8, -5.25)))]} />
    <trace from="U2.SW" to="net.SW" />
    <trace from="U2.CB" to="net.CB" />
    <trace from="U2.FB" to="net.FB" />

    <capacitor
      name="C2"
      capacitance="100nF"
      footprint="0402"
      {...at("C2")}
      supplierPartNumbers={{ jlcpcb: [LCSC.C100n_0402] }}
      schX={-1.08}
      schY={7.8}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="C2.pin1" to="net.CB" />
    <trace from="C2.pin2" to="net.SW" />

    <A_1N5819WS name="D3" {...at("D3")}
      schX={-0.9}
      schY={5.4}
      schRotation={90}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="D3.cathode" to="net.SW" />
    <trace from="D3.anode" to="net.GND" />

    <MSS6132T_223MLC name="L1" {...at("L1")}
      schX={0.54}
      schY={6.8}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="L1.pin2" to="net.SW" />
    <trace from="L1.pin1" to="net.V3V3" />

    <capacitor
      name="C3"
      capacitance="10uF"
      maxVoltageRating="25V"
      footprint="0805"
      {...at("C3")}
      supplierPartNumbers={{ jlcpcb: [LCSC.C10u_0805_25V] }}
      schX={5.2}
      schY={3.6}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="C3.pin1" to="net.V3V3" />
    <trace from="C3.pin2" to="net.GND" />

    {/* FB divider senses the 3V3 rail itself (no diode inside the loop) */}
    <resistor
      name="R1"
      resistance="33k"
      footprint="0402"
      {...at("R1")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R33k_0402] }}
      schX={-5.4}
      schY={4.6}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="R1.pin1" to="net.V3V3" />
    <trace from="R1.pin2" to="net.FB" />
    <resistor
      name="R2"
      resistance="10k"
      footprint="0402"
      {...at("R2")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={-5.4}
      schY={3.2}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="R2.pin1" to="net.FB" />
    <trace from="R2.pin2" to="net.GND" />

    {/* ---------------- USB-C (power + native USB) ------------------------- */}
    <TYPE_C_31_M_12 name="J2" {...at("J2")}
      schX={-9.4}
      schY={-3}
      schSectionName="usb"
      schSheetName="main"
      allowOffBoard
    />
    <trace from="J2.VBUS1" to="net.VBUS" />
    <trace from="J2.VBUS2" to="net.VBUS" />
    <trace from="J2.GND1" to="net.GND" />
    <trace from="J2.GND2" to="net.GND" />
    <trace from="J2.EH1" to="net.GND" />
    <trace from="J2.EH2" to="net.GND" />
    <trace from="J2.EH3" to="net.GND" />
    <trace from="J2.EH4" to="net.GND" />
    {/* USB-C A/B rows both carry D+/D- (cable can be flipped). A
        <differentialpair> can't be used: it needs exactly one 2-pad trace per
        side, and the A/B bridge makes each net 3 pads. Equal nominal widths
        and placement keep the pair short and together instead. */}
    <trace from="J2.DP1" to="net.USB_DP" />
    <trace from="J2.DP2" to="net.USB_DP" />
    <trace from="J2.DN1" to="net.USB_DM" />
    <trace from="J2.DN2" to="net.USB_DM" />
    <trace from="J2.CC1" to="net.CC1" />
    <trace from="J2.CC2" to="net.CC2" />

    <resistor
      name="R3"
      resistance="5.1k"
      footprint="0402"
      {...at("R3")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R5k1_0402] }}
      schX={-7.6}
      schY={-5.2}
      schRotation={270}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="R3.pin1" to="net.CC1" />
    <trace from="R3.pin2" to="net.GND" />
    <resistor
      name="R4"
      resistance="5.1k"
      footprint="0402"
      {...at("R4")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R5k1_0402] }}
      schX={-6.4}
      schY={-5.2}
      schRotation={270}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="R4.pin1" to="net.CC2" />
    <trace from="R4.pin2" to="net.GND" />

    {/* USB VBUS feeds the buck input (OR-ed with the bike supply via D1) */}
    <A_1N5819WS name="D5" {...at("D5")}
      schX={-5.85}
      schY={-1.2}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="D5.anode" to="net.VBUS" />
    <trace from="D5.cathode" to="net.VIN_P" />

    {/* ---------------- ESP32-C3-MINI-1-N4 --------------------------------- */}
    <ESP32_C3_MINI_1_N4
      name="U1"
      pcbX={MODULE_X}
      pcbY={MODULE_Y}
      pcbRotation={-90}
      schX={7.4}
      schY={0}
      schSectionName="mcu"
      schSheetName="main"
      allowOffBoard
    />
    <trace from="U1.3V3" to="net.V3V3" />
    {[
      "GND1", "GND2", "GND3", "GND4", "GND5", "GND6", "GND7", "GND8", "GND9",
      "GND10", "GND11", "GND12", "GND13", "GND14", "GND15", "GND16", "GND17",
      "GND18", "GND19", "GND20", "GND21", "GND22",
      // EPAD segments (see imports/ESP32_C3_MINI_1_N4.tsx)
      "GND23", "GND24", "GND25", "GND26", "GND27", "GND28", "GND29", "GND30",
    ].map((g) => (
      <trace key={g} from={`U1.${g}`} to="net.GND" />
    ))}
    <trace from="U1.EN" to="net.EN" />
    <trace from="U1.IO9" to="net.BOOT" />
    <trace from="U1.IO8" to="net.IO8" />
    <trace from="U1.IO2" to="net.IO2" />
    <trace from="U1.IO18" to="net.USB_DM" />
    <trace from="U1.IO19" to="net.USB_DP" />
    <trace from="U1.IO4" to="net.CAN_TX" />
    <trace from="U1.IO5" to="net.CAN_RX" />
    <trace from="U1.IO6" to="net.CAN_STB" />
    <trace from="U1.IO0" to="net.V12_SENSE" />

    {/* 3V3 decoupling right beside module pin 3 (3V3) */}
    <capacitor
      name="C6"
      capacitance="10uF"
      footprint="0603"
      {...at("C6")}
      supplierPartNumbers={{ jlcpcb: [LCSC.C10u_0603] }}
      schX={3.2}
      schY={3.6}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="C6.pin1" to="net.V3V3" />
    <trace from="C6.pin2" to="net.GND" />
    <capacitor
      name="C7"
      capacitance="100nF"
      footprint="0402"
      {...at("C7")}
      maxDecouplingTraceLength={3}
      supplierPartNumbers={{ jlcpcb: [LCSC.C100n_0402] }}
      schX={4.2}
      schY={3.6}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="C7.pin1" to="net.V3V3" />
    {/* 100 nF straight to the 3V3 pin: up out of the pad, along y 6.6 (clear
        of the NC1/IO2 pads below and the antenna-corner keepout above) */}
    <trace from="C7.pin1" to="U1.3V3" thickness="0.25mm" pcbPath={[toLocal("C7", 13.0, 6.6), toLocal("C7", 14.3, 6.6)]} />
    <trace from="C7.pin2" to="net.GND" />

    {/* EN: 10k pull-up + 1uF to GND */}
    <resistor
      name="R5"
      resistance="10k"
      footprint="0402"
      {...at("R5")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={2.88}
      schY={-1.0}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="R5.pin1" to="net.V3V3" />
    <trace from="R5.pin2" to="net.EN" />
    <capacitor
      name="C8"
      capacitance="1uF"
      footprint="0402"
      {...at("C8")}
      supplierPartNumbers={{ jlcpcb: [LCSC.C1u_0402] }}
      schX={2.88}
      schY={-3.0}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="C8.pin1" to="net.EN" />
    <trace from="C8.pin2" to="net.GND" />

    {/* Strapping pins: GPIO9 (BOOT), GPIO8, GPIO2 pulled up to 3V3 */}
    <resistor
      name="R6"
      resistance="10k"
      footprint="0402"
      {...at("R6")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={11.34}
      schY={2.8}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="R6.pin1" to="net.V3V3" />
    <trace from="R6.pin2" to="net.BOOT" />
    <resistor
      name="R7"
      resistance="10k"
      footprint="0402"
      {...at("R7")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={12.24}
      schY={2.8}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="R7.pin1" to="net.V3V3" />
    <trace from="R7.pin2" to="net.IO8" />
    <resistor
      name="R8"
      resistance="10k"
      footprint="0402"
      {...at("R8")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={13.14}
      schY={2.8}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="R8.pin1" to="net.V3V3" />
    <trace from="R8.pin2" to="net.IO2" />

    {/* Manual bootloader entry: short BOOT pads (GPIO9 -> GND) at power-up */}
    <BootPads name="JP1" {...at("JP1")}
      schX={11.52}
      schY={-3.4}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="JP1.BOOT" to="net.BOOT" />
    <trace from="JP1.GND" to="net.GND" />

    {/* ---------------- CAN transceiver ------------------------------------ */}
    {/* TX stays physically possible (firmware decides what may be sent).
        Bus-safe defaults in hardware: STB pulled high (R9 + internal) keeps
        the transceiver in standby with its driver off until firmware drives
        IO6 low; R10 holds TXD recessive while the ESP32 is in reset, boot,
        deep sleep or being flashed; SHDN is tied low (never shut down). */}
    <TCAN3414DR name="U4" {...at("U4")}
      schX={16.0}
      schY={0}
      schSectionName="can"
      schSheetName="main"
    />
    <trace from="U4.VCC" to="net.V3V3" />
    <trace from="U4.GND" to="net.GND" />
    <trace from="U4.TXD" to="net.CAN_TX" />
    <trace from="U4.RXD" to="net.CAN_RX" />
    <trace from="U4.STB" to="net.CAN_STB" />
    <trace from="U4.SHDN" to="net.GND" />
    <trace from="U4.CANH" to="net.CANH" />
    <trace from="U4.CANL" to="net.CANL" />

    <capacitor
      name="C9"
      capacitance="100nF"
      footprint="0402"
      {...at("C9")}
      supplierPartNumbers={{ jlcpcb: [LCSC.C100n_0402] }}
      schX={6.2}
      schY={3.6}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="C9.pin1" to="net.V3V3" />
    <trace from="C9.pin2" to="net.GND" />
    <resistor
      name="R9"
      resistance="10k"
      footprint="0402"
      {...at("R9")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={17.9}
      schY={2.8}
      schRotation={270}
      schSectionName="can"
      schSheetName="main"
    />
    <trace from="R9.pin1" to="net.V3V3" />
    <trace from="R9.pin2" to="net.CAN_STB" />
    <resistor
      name="R10"
      resistance="10k"
      footprint="0402"
      {...at("R10")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={19.2}
      schY={2.8}
      schRotation={270}
      schSectionName="can"
      schSheetName="main"
    />
    <trace from="R10.pin1" to="net.V3V3" />
    <trace from="R10.pin2" to="net.CAN_TX" />

    {/* ---------------- 12 V sense for firmware battery protection --------
        V12_IN (behind F1) / 11 into IO0 (ADC1_CH0): 14.4 V -> 1.31 V,
        TVS clamp 29.2 V -> 2.65 V. The whole divider sits at the 12 V end,
        so the long trace to the module carries only a 220k-limited signal.
        ~57 uA from the battery. */}
    <resistor
      name="R11"
      resistance="220k"
      footprint="0402"
      {...at("R11")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R220k_0402] }}
      schX={-4.8}
      schY={9.8}
      schRotation={270}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="R11.pin1" to="net.V12_IN" />
    <trace from="R11.pin2" to="net.V12_SENSE" />
    <resistor
      name="R12"
      resistance="22k"
      footprint="0402"
      {...at("R12")}
      supplierPartNumbers={{ jlcpcb: [LCSC.R22k_0402] }}
      schX={-3.4}
      schY={9.8}
      schRotation={270}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="R12.pin1" to="net.V12_SENSE" />
    <trace from="R12.pin2" to="net.GND" />
    <capacitor
      name="C10"
      capacitance="100nF"
      footprint="0402"
      {...at("C10")}
      supplierPartNumbers={{ jlcpcb: [LCSC.C100n_0402] }}
      schX={-2.0}
      schY={9.8}
      schRotation={270}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="C10.pin1" to="net.V12_SENSE" />
    <trace from="C10.pin2" to="net.GND" />

    {/* ---------------- GND copper -------------------------------------------
        Full GND pours on both layers (keepouts are excluded automatically),
        plus "unbroken" pours (router obstacles for every other net) under the
        buck on both layers, so nothing else is routed through or under the
        hot loop, and under the module EPAD (top). */}
    <copperpour connectsTo="net.GND" layer="top" clearance="0.25mm" boardEdgeMargin="0.4mm" />
    <copperpour connectsTo="net.GND" layer="bottom" clearance="0.25mm" boardEdgeMargin="0.4mm" />
    <copperpour
      connectsTo="net.GND"
      layer="bottom"
      unbroken
      clearance="0.25mm"
      outline={[b(-6.2, -10.3), b(13.2, -10.3), b(13.2, -2.0), b(-6.2, -2.0)]}
    />
    <copperpour
      connectsTo="net.GND"
      layer="top"
      unbroken
      clearance="0.25mm"
      outline={[b(-4.9, -10.45), b(2.8, -10.45), b(2.8, -3.9), b(-1.4, -3.9), b(-1.4, -1.25), b(-4.9, -1.25)]}
    />
    <copperpour
      connectsTo="net.GND"
      layer="top"
      unbroken
      clearance="0.25mm"
      outline={[
        { x: MODULE_X - 4.0, y: MODULE_Y - 4.9 },
        { x: MODULE_X + 5.0, y: MODULE_Y - 4.9 },
        { x: MODULE_X + 5.0, y: MODULE_Y + 4.9 },
        { x: MODULE_X - 4.0, y: MODULE_Y + 4.9 },
      ]}
    />
    {BOARD_LABELS.map((l) => (
      <silkscreentext key={`lbl${l.text}`} text={l.text} pcbX={l.x} pcbY={l.y} fontSize="0.5mm" anchorAlignment="center" />
    ))}
    {GND_VIAS.map(([x, y]) => (
      <via
        key={`gv${x.toFixed(2)}_${y.toFixed(2)}`}
        pcbX={x}
        pcbY={y}
        fromLayer="top"
        toLayer="bottom"
        holeDiameter="0.3mm"
        outerDiameter="0.6mm"
        connectsTo="net.GND"
        tented
      />
    ))}
  </board>
)
