#!/usr/bin/env node
/**
 * Negative tests for scripts/verify-design.mjs: copy the built circuit JSON
 * to a temp dir, apply one mutation per check and assert the verifier fails
 * with the expected message (and that the unmodified file passes).
 *
 * Usage: node scripts/verify-design.selftest.mjs [path/to/circuit.json] [--allow-failing-baseline]
 * (the flag is for development: a case then passes if its message appears
 * only after the mutation)
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const args = process.argv.slice(2)
const allowFailingBaseline = args.includes("--allow-failing-baseline")
const src = args.find((a) => !a.startsWith("--")) ?? "dist/index/circuit.json"
const verifier = join(dirname(fileURLToPath(import.meta.url)), "verify-design.mjs")
const base = JSON.parse(readFileSync(src, "utf8"))
const dir = mkdtempSync(join(tmpdir(), "verify-selftest-"))

const run = (cj, name) => {
  const f = join(dir, `${name}.json`)
  writeFileSync(f, JSON.stringify(cj))
  const r = spawnSync("node", [verifier, f], { encoding: "utf8" })
  return { code: r.status, out: r.stdout + r.stderr }
}
// ---- helpers over a (mutable) copy ----
const by = (cj, t) => cj.filter((e) => e.type === t)
const comp = (cj, ref) => by(cj, "source_component").find((c) => c.name === ref)
const port = (cj, ref, pin) => {
  const c = comp(cj, ref)
  return by(cj, "source_port").find((p) => p.source_component_id === c.source_component_id && (p.name === pin || (p.port_hints ?? []).includes(pin)))
}
const netKey = (cj, net) => by(cj, "source_net").find((n) => n.name === net).subcircuit_connectivity_map_key
const pcbComp = (cj, ref) => by(cj, "pcb_component").find((p) => p.source_component_id === comp(cj, ref).source_component_id)
const setNet = (ref, pin, net) => (cj) => (port(cj, ref, pin).subcircuit_connectivity_map_key = netKey(cj, net))
const board = (cj) => by(cj, "pcb_board")[0]

const cases = [
  ["strapping pull-up not on V3V3", setNet("R6", "pin1", "IO8"), "R6.pin1 expected on V3V3"],
  ["EN cap not to GND", setNet("C8", "pin2", "V3V3"), "C8.pin2 expected on GND"],
  ["catch diode reversed", (cj) => {
    const a = port(cj, "D3", "anode")
    const k = port(cj, "D3", "cathode")
    ;[a.subcircuit_connectivity_map_key, k.subcircuit_connectivity_map_key] = [k.subcircuit_connectivity_map_key, a.subcircuit_connectivity_map_key]
  }, "D3 (buck catch diode) polarity"],
  ["USB OR-ing diode to wrong net", setNet("D5", "cathode", "V3V3"), "D5 (USB OR-ing diode) polarity"],
  ["R1 senses the wrong net", setNet("R1", "pin1", "VIN_P"), "R1.pin1 expected on V3V3"],
  ["divider gives an out-of-range rail", (cj) => (comp(cj, "R1").resistance = 47000), "3V3 rail worst case"],
  ["C1 under-rated", (cj) => (comp(cj, "C1").max_voltage_rating = 25), "C1 rated 25 V"],
  ["TVS after the SS34", setNet("D2", "K", "VIN_P"), "D2.K expected on V12_IN"],
  // bike-side protection (rev 7)
  ["part ahead of the fuse", setNet("D2", "K", "V12_RAW"), "V12_RAW (pigtail 12 V before F1) must hold only"],
  ["fuse rated too high", (cj) => (comp(cj, "F1").current_rating_amps = 5), "F1 current rating 5 A"],
  ["stray load on V12_IN", setNet("C9", "pin1", "V12_IN"), "only F1, D1, D2 and R11 may touch V12_IN"],
  ["CAN transceiver swapped back to a +/-16 V part", (cj) => (comp(cj, "U4").supplier_part_numbers = { jlcpcb: ["C12084"] }), "U4 must be the TCAN3414DR"],
  ["STB pull-up missing", setNet("R9", "pin1", "GND"), "R9.pin1 expected on V3V3"],
  ["TXD pull-up missing", setNet("R10", "pin2", "V3V3"), "R10.pin2 expected on CAN_TX"],
  ["transceiver SHDN not grounded", setNet("U4", "SHDN", "V3V3"), "U4.SHDN expected on GND"],
  ["12 V sense over the ADC range", (cj) => (comp(cj, "R12").resistance = 100000), "12 V sense reads"],
  ["12 V sense on a non-ADC pin", (cj) => {
    setNet("U1", "IO0", "GND")(cj)
    setNet("U1", "IO7", "V12_SENSE")(cj)
  }, "V12_SENSE must reach exactly one ADC1 pin"],
  ["EPAD vias missing", (cj) => {
    const o = pcbComp(cj, "U1").footprint_origin
    const keep = (e) => !(e.type === "pcb_via" && Math.abs(e.x - o.x) < 4.5 && Math.abs(e.y - o.y) < 4.5)
    cj.splice(0, cj.length, ...cj.filter(keep))
  }, "U1 EPAD: only"],
  ["no top pour", (cj) => cj.splice(0, cj.length, ...cj.filter((e) => !(e.type === "pcb_copper_pour" && e.layer === "top"))), "no top-layer copper pour"],
  ["untented via", (cj) => (by(cj, "pcb_via")[0].tented_on_top = false), "not tented"],
  ["pour inside a keepout", (cj) => {
    const B = board(cj)
    const y = B.center.y - B.height / 2 + 0.6
    cj.push({ type: "pcb_copper_pour", pcb_copper_pour_id: "selftest_pour", layer: "bottom", shape: "polygon",
      points: [{ x: -2, y: y - 0.3 }, { x: 2, y: y - 0.3 }, { x: 2, y: y + 0.3 }, { x: -2, y: y + 0.3 }] })
  }, "copper pour"],
  ["clearance below 0.15 mm", (cj) => {
    const t = by(cj, "pcb_trace").find((tr) => tr.route.some((p) => p.route_type === "wire" && p.layer === "top" && (p.width ?? 0) > 0))
    const p = t.route.find((q) => q.route_type === "wire" && q.layer === "top")
    const v = structuredClone(by(cj, "pcb_via").find((q) => q.subcircuit_connectivity_map_key === netKey(cj, "GND")))
    if (t.connection_name?.startsWith(by(cj, "source_net").find((n) => n.name === "GND").source_net_id)) throw new Error("picked a GND trace")
    Object.assign(v, { pcb_via_id: "selftest_via", x: p.x + 0.35, y: p.y })
    cj.push(v)
  }, "closer than 0.15 mm"],
  ["silkscreen in the clamp strip", (cj) => {
    const B = board(cj)
    const t = by(cj, "pcb_silkscreen_text").find((q) => q.pcb_component_id)
    t.anchor_position = { x: 0, y: B.center.y + B.height / 2 - 0.6 }
  }, "clamping margin: silkscreen text"],
  ["designator over the wrong part", (cj) => {
    const t = by(cj, "pcb_silkscreen_text").find((q) => q.text === "R5")
    const c7 = pcbComp(cj, "C7").center
    t.anchor_position = { ...c7 }
    t.anchor_alignment = "center"
  }, "designator R5 sits nearer"],
  ["tiny designator", (cj) => (by(cj, "pcb_silkscreen_text").find((q) => q.text === "R5").font_size = 0.4), "designator R5 is 0.4 mm tall"],
  ["unverified rotation not acknowledged", (cj) => delete pcbComp(cj, "U2").pin1_location, "U2: JLC rotation unverified"],
  ["U1 pads too close to the antenna edge", (cj) => {
    const id = pcbComp(cj, "U1").pcb_component_id
    for (const p of by(cj, "pcb_smtpad").filter((q) => q.pcb_component_id === id)) {
      if (p.points) p.points = p.points.map((q) => ({ ...q, x: q.x + 0.1 }))
      else p.x += 0.1
    }
  }, "U1 pads only"],
]

let failed = 0
const clean = run(base, "unmodified")
if (clean.code !== 0 && !allowFailingBaseline) {
  console.error(`selftest: the unmodified circuit JSON must pass verify-design first:\n${clean.out}`)
  rmSync(dir, { recursive: true, force: true })
  process.exit(1)
}
for (const [name, mutate, expected] of cases) {
  const cj = structuredClone(base)
  try {
    mutate(cj)
  } catch (e) {
    console.log(`FAIL  ${name}: mutation error ${e.message}`)
    failed++
    continue
  }
  const r = run(cj, name.replace(/\W+/g, "_"))
  const ok = r.code === 1 && r.out.includes(expected) && !(clean.code !== 0 && clean.out.includes(expected))
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` (exit ${r.code}; expected "${expected}")`}`)
  if (!ok) failed++
}
rmSync(dir, { recursive: true, force: true })
if (failed) {
  console.error(`selftest: ${failed}/${cases.length} negative test(s) did not trip verify-design`)
  process.exit(1)
}
console.log(`selftest: all ${cases.length} negative tests tripped verify-design as expected`)
