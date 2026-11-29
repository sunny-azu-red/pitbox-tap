/**
 * KTM OBD-II BLE Odometer — 35 x 25 mm, 2-layer FR4, top-side assembly only.
 * The ESP32-C3-MINI-1 PCB antenna overhangs the right board edge by 5.4 mm
 * (Espressif's preferred placement), so the assembly is ~40.4 x 25 mm.
 *
 * Bike 6-pin diag pigtail (12V/GND/CANH/CANL) -> SS34 reverse-polarity diode
 * -> SMBJ18CA TVS -> LV2843 (TI LV284 family, 4-40 V) buck @ ~3.55 V
 * -> 1N5819WS isolation diode -> 3V3 rail.
 * USB-C VBUS -> 1N5819WS -> ME6211 3.3 V LDO -> 3V3 rail (desk flashing).
 * ESP32-C3-MINI-1-N4 (native USB on GPIO18/19) + SN65HVD230 CAN transceiver.
 * NO 120R CAN termination (bike ECU + dash already terminate the bus).
 *
 * Board origin is the board centre: x = -17.5..+17.5 mm, y = -12.5..+12.5 mm.
 * Left end = service end: OBD pigtail pads (J1) and the internal USB-C (J2,
 * flashing only) both on the left edge. The enclosure clamps the top/bottom
 * edges, so a 1.2 mm copper/part-free margin runs along both of them.
 */
import { ESP32_C3_MINI_1_N4 } from "./imports/ESP32_C3_MINI_1_N4"
import { TYPE_C_31_M_12 } from "./imports/TYPE_C_31_M_12"
import { SN65HVD230DR } from "./imports/SN65HVD230DR"
import { LV2843DDCR } from "./imports/LV2843DDCR"
import { ME6211C33M5G_N } from "./imports/ME6211C33M5G_N"
import { SMBJ18CA } from "./imports/SMBJ18CA"
import { SS34 } from "./imports/SS34"
import { A_1N5819WS } from "./imports/A_1N5819WS"
import { MSS6132T_223MLC } from "./imports/MSS6132T_223MLC"
import { PigtailPads } from "./lib/PigtailPads"
import { BootPads } from "./lib/BootPads"

// JLCPCB Basic parts (verified against the JLC parts DB via `tsci search`)
const LCSC = {
  C100n_0402: "C1525", // 100nF 16V X7R 0402
  C1u_0402: "C52923", // 1uF 25V X5R 0402
  C10u_0805_25V: "C15850", // 10uF 25V X5R 0805
  C10u_0603: "C19702", // 10uF 10V X5R 0603
  R10k_0402: "C25744",
  R5k1_0402: "C25905",
  R12k_0402: "C25752",
  R3k3_0402: "C25890",
}

// Board outline
const BOARD_W = 35
const BOARD_H = 25
const EDGE_L = -BOARD_W / 2 // -17.5 mm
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

// Copper/part-free strips along the top and bottom edges (enclosure ribs)
const EDGE_MARGIN = 1.2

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
    defaultViaTenting="top_and_bottom_tented"
    pcbStyle={{ viaHoleDiameter: "0.3mm", viaPadDiameter: "0.6mm" }}
  >
    <schematicsheet name="main" displayName="KTM OBD BLE Odometer" sheetIndex={0} />
    <schematicsection name="input" displayName="Bike pigtail + 12V protection" />
    <schematicsection name="buck" displayName="LV2843 buck (3.55V) + isolation diode" />
    <schematicsection name="usb" displayName="USB-C + ME6211 3.3V LDO" />
    <schematicsection name="mcu" displayName="ESP32-C3-MINI-1-N4" />
    <schematicsection name="can" displayName="SN65HVD230 CAN (no 120R termination)" />
    <net name="GND" isGroundNet />
    <net name="V3V3" isPowerNet nominalTraceWidth="0.4mm" />
    <net name="VIN_P" isPowerNet nominalTraceWidth="0.5mm" />
    <net name="V12_IN" isPowerNet nominalTraceWidth="0.5mm" />
    <net name="VBUCK" isPowerNet nominalTraceWidth="0.4mm" />
    <net name="SW" nominalTraceWidth="0.4mm" />
    <net name="VBUS" isPowerNet nominalTraceWidth="0.4mm" />
    <net name="VBUS_D" isPowerNet nominalTraceWidth="0.4mm" />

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

    {/* ---------------- Bike pigtail pads (left edge) ---------------------- */}
    <PigtailPads name="J1" pcbX={-16.15} pcbY={4.8}
      schX={-10.3}
      schY={6.5}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="J1.V12" to="net.V12_IN" />
    <trace from="J1.GND" to="net.GND" />
    <trace from="J1.CANH" to="net.CANH" />
    <trace from="J1.CANL" to="net.CANL" />

    {/* ---------------- 12 V input protection ------------------------------ */}
    <SS34 name="D1" pcbX={-10.35} pcbY={9.5} pcbRotation={180}
      schX={-8.55}
      schY={7.6}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="D1.anode" to="net.V12_IN" />
    <trace from="D1.cathode" to="net.VIN_P" />

    <SMBJ18CA name="D2" pcbX={-1.735} pcbY={9.1} pcbRotation={0.0}
      schX={-7.2}
      schY={6.2}
      schRotation={270}
      schSectionName="input"
      schSheetName="main"
    />
    <trace from="D2.K" to="net.VIN_P" />
    <trace from="D2.A" to="net.GND" />

    {/* ---------------- LV2843 buck, VOUT = 0.765*(1+12k/3.3k) = 3.55 V ---- */}
    <capacitor
      name="C1"
      capacitance="10uF"
      maxVoltageRating="25V"
      footprint="0805"
      pcbX={1.995}
      pcbY={-5.2}
      pcbRotation={270}
      supplierPartNumbers={{ jlcpcb: [LCSC.C10u_0805_25V] }}
      schX={-6.12}
      schY={6.2}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="C1.pin1" to="net.VIN_P" />
    <trace from="C1.pin2" to="net.GND" />

    <LV2843DDCR name="U2" pcbX={1.995} pcbY={-9.1} pcbRotation={-90}
      schX={-3.15}
      schY={6.6}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="U2.VIN" to="net.VIN_P" />
    <trace from="U2.N_SHDN" to="net.VIN_P" />
    <trace from="U2.GND" to="net.GND" />
    <trace from="U2.SW" to="net.SW" />
    <trace from="U2.CB" to="net.CB" />
    <trace from="U2.FB" to="net.FB" />

    <capacitor
      name="C2"
      capacitance="100nF"
      footprint="0402"
      pcbX={-0.302}
      pcbY={-9.1}
      pcbRotation={90}
      supplierPartNumbers={{ jlcpcb: [LCSC.C100n_0402] }}
      schX={-1.08}
      schY={7.8}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="C2.pin1" to="net.CB" />
    <trace from="C2.pin2" to="net.SW" />

    <A_1N5819WS name="D3" pcbX={-2.202} pcbY={-3.7} pcbRotation={180}
      schX={-0.9}
      schY={5.4}
      schRotation={90}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="D3.cathode" to="net.SW" />
    <trace from="D3.anode" to="net.GND" />

    <MSS6132T_223MLC name="L1" pcbX={-4.232} pcbY={-7.95}
      schX={0.54}
      schY={6.8}
      schSectionName="buck"
      schSheetName="main"
      pcbRotation={0}
    />
    <trace from="L1.pin2" to="net.SW" />
    <trace from="L1.pin1" to="net.VBUCK" />

    <capacitor
      name="C3"
      capacitance="10uF"
      maxVoltageRating="25V"
      footprint="0805"
      pcbX={-6.102}
      pcbY={-3.65}
      pcbRotation={0}
      supplierPartNumbers={{ jlcpcb: [LCSC.C10u_0805_25V] }}
      schX={1.98}
      schY={5.8}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="C3.pin1" to="net.VBUCK" />
    <trace from="C3.pin2" to="net.GND" />

    <resistor
      name="R1"
      resistance="12k"
      footprint="0402"
      pcbX={4.333}
      pcbY={-8.3}
      pcbRotation={270}
      supplierPartNumbers={{ jlcpcb: [LCSC.R12k_0402] }}
      schX={-5.4}
      schY={4.6}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="R1.pin1" to="net.VBUCK" />
    <trace from="R1.pin2" to="net.FB" />
    <resistor
      name="R2"
      resistance="3.3k"
      footprint="0402"
      pcbX={4.333}
      pcbY={-10.2}
      pcbRotation={90}
      supplierPartNumbers={{ jlcpcb: [LCSC.R3k3_0402] }}
      schX={-5.4}
      schY={3.2}
      schRotation={270}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="R2.pin1" to="net.FB" />
    <trace from="R2.pin2" to="net.GND" />

    {/* buck -> 3V3 isolation diode */}
    <A_1N5819WS name="D4" pcbX={-5.802} pcbY={-1.75} pcbRotation={180}
      schX={3.24}
      schY={6.8}
      schSectionName="buck"
      schSheetName="main"
    />
    <trace from="D4.anode" to="net.VBUCK" />
    <trace from="D4.cathode" to="net.V3V3" />

    {/* ---------------- USB-C (power + native USB) ------------------------- */}
    <TYPE_C_31_M_12 name="J2" pcbX={-12.106} pcbY={-6.075}
      schX={-9.4}
      schY={-3}
      schSectionName="usb"
      schSheetName="main"
      pcbRotation={-90}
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
      pcbX={-8.282}
      pcbY={-5.6}
      pcbRotation={270}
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
      pcbX={-8.282}
      pcbY={-7.9}
      pcbRotation={90}
      supplierPartNumbers={{ jlcpcb: [LCSC.R5k1_0402] }}
      schX={-6.4}
      schY={-5.2}
      schRotation={270}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="R4.pin1" to="net.CC2" />
    <trace from="R4.pin2" to="net.GND" />

    <A_1N5819WS name="D5" pcbX={11.4} pcbY={-9.35}
      pcbRotation={90}
      schX={-5.85}
      schY={-1.2}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="D5.anode" to="net.VBUS" />
    <trace from="D5.cathode" to="net.VBUS_D" />

    <capacitor
      name="C4"
      capacitance="1uF"
      footprint="0402"
      pcbX={13.0}
      pcbY={-9.5}
      pcbRotation={90}
      supplierPartNumbers={{ jlcpcb: [LCSC.C1u_0402] }}
      schX={-4.32}
      schY={-2.4}
      schRotation={270}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="C4.pin1" to="net.VBUS_D" />
    <trace from="C4.pin2" to="net.GND" />

    <ME6211C33M5G_N name="U3" pcbX={8.3} pcbY={-9.5} pcbRotation={90}
      schX={-2.34}
      schY={-1.6}
      schSectionName="usb"
      schSheetName="main"
    />
    <trace from="U3.VIN" to="net.VBUS_D" />
    <trace from="U3.CE" to="net.VBUS_D" />
    <trace from="U3.VSS" to="net.GND" />
    <trace from="U3.VOUT" to="net.V3V3" />

    <capacitor
      name="C5"
      capacitance="1uF"
      footprint="0402"
      pcbX={8.3}
      pcbY={-7.33}
      pcbRotation={0}
      supplierPartNumbers={{ jlcpcb: [LCSC.C1u_0402] }}
      schX={5.2}
      schY={3.6}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="C5.pin1" to="net.V3V3" />
    <trace from="C5.pin2" to="net.GND" />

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
    <trace from="U1.IO6" to="net.CAN_RS" />

    {/* 3V3 decoupling right beside module pin 3 (3V3) */}
    <capacitor
      name="C6"
      capacitance="10uF"
      footprint="0603"
      pcbX={10.9}
      pcbY={7.6}
      pcbRotation={180}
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
      pcbX={13.0}
      pcbY={7.85}
      pcbRotation={90}
      supplierPartNumbers={{ jlcpcb: [LCSC.C100n_0402] }}
      schX={4.2}
      schY={3.6}
      schRotation={270}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="C7.pin1" to="net.V3V3" />
    <trace from="C7.pin2" to="net.GND" />

    {/* EN: 10k pull-up + 1uF to GND */}
    <resistor
      name="R5"
      resistance="10k"
      footprint="0402"
      pcbX={8.7}
      pcbY={7.85}
      pcbRotation={90}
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
      pcbX={7.4}
      pcbY={7.85}
      pcbRotation={270}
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
      pcbX={5.315}
      pcbY={-2.4}
      pcbRotation={90}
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
      pcbX={4.215}
      pcbY={-2.4}
      pcbRotation={90}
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
      pcbX={6.1}
      pcbY={7.85}
      pcbRotation={90}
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
    <BootPads name="JP1" pcbX={1.165} pcbY={1.0}
      pcbRotation={0}
      schX={11.52}
      schY={-3.4}
      schSectionName="mcu"
      schSheetName="main"
    />
    <trace from="JP1.BOOT" to="net.BOOT" />
    <trace from="JP1.GND" to="net.GND" />

    {/* ---------------- CAN transceiver ------------------------------------ */}
    <SN65HVD230DR name="U4" pcbX={-7.4} pcbY={3.1} pcbRotation={90}
      schX={16.0}
      schY={0}
      schSectionName="can"
      schSheetName="main"
    />
    <trace from="U4.VCC" to="net.V3V3" />
    <trace from="U4.GND" to="net.GND" />
    <trace from="U4.D" to="net.CAN_TX" />
    <trace from="U4.R" to="net.CAN_RX" />
    <trace from="U4.RS" to="net.CAN_RS" />
    <trace from="U4.CANH" to="net.CANH" />
    <trace from="U4.CANL" to="net.CANL" />

    <capacitor
      name="C9"
      capacitance="100nF"
      footprint="0402"
      pcbX={-2.8}
      pcbY={3.9}
      pcbRotation={270}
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
      pcbX={-1.5}
      pcbY={3.9}
      pcbRotation={270}
      supplierPartNumbers={{ jlcpcb: [LCSC.R10k_0402] }}
      schX={17.9}
      schY={2.8}
      schRotation={270}
      schSectionName="can"
      schSheetName="main"
    />
    <trace from="R9.pin1" to="net.V3V3" />
    <trace from="R9.pin2" to="net.CAN_RS" />

    {/* GND pour on bottom only (keepout region is excluded automatically) */}
    <copperpour connectsTo="net.GND" layer="bottom" clearance="0.25mm" boardEdgeMargin="0.4mm" />
  </board>
)
