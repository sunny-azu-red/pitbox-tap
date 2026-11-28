#!/usr/bin/env node
/**
 * Design-intent checks on the built circuit JSON (dist/index/circuit.json):
 *  1. ESP32-C3 antenna keepout: no traces, vias, pads, holes, copper pour or
 *     other component bodies inside the antenna area, on either layer.
 *  2. Netlist sanity: CAN, USB, CC and strapping-pin wiring as specified, and
 *     no 120R (or any) part directly bridging CANH and CANL.
 * Usage: node scripts/verify-design.mjs [path/to/circuit.json]
 */
import { readFileSync } from "node:fs"

const file = process.argv[2] ?? "dist/index/circuit.json"
const cj = JSON.parse(readFileSync(file, "utf8"))
const byType = (t) => cj.filter((e) => e.type === t)
const failures = []
const fail = (m) => failures.push(m)

// ---------------------------------------------------------------- keepout --
const keepouts = byType("pcb_keepout")
if (keepouts.length === 0) fail("no pcb_keepout found")
// the antenna keepout is the one furthest right (it runs to the board edge)
const ko = [...keepouts].sort((a, b) => b.center.x - a.center.x)[0]
const K = {
  minX: ko.center.x - ko.width / 2,
  maxX: ko.center.x + ko.width / 2,
  minY: ko.center.y - ko.height / 2,
  maxY: ko.center.y + ko.height / 2,
}
const excluded = new Set(ko.excluded_pcb_component_ids ?? [])
const inK = (x, y, pad = 0) =>
  x + pad > K.minX && x - pad < K.maxX && y + pad > K.minY && y - pad < K.maxY

// segment/rect intersection (sampled densely; segments are short)
const segHitsK = (a, b, w) => {
  const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    if (inK(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, w / 2)) return true
  }
  return false
}

for (const tr of byType("pcb_trace")) {
  const pts = tr.route.filter((p) => p.route_type === "wire")
  for (let i = 1; i < pts.length; i++) {
    if (segHitsK(pts[i - 1], pts[i], pts[i].width ?? 0.2)) {
      fail(`trace ${tr.pcb_trace_id} enters antenna keepout`)
      break
    }
  }
}
for (const v of byType("pcb_via"))
  if (inK(v.x, v.y, v.outer_diameter / 2)) fail(`via ${v.pcb_via_id} in keepout`)
for (const p of byType("pcb_smtpad")) {
  if (excluded.has(p.pcb_component_id)) continue
  const hw = (p.width ?? 0) / 2
  const hh = (p.height ?? 0) / 2
  const x = p.x ?? 0
  const y = p.y ?? 0
  if (x + hw > K.minX && x - hw < K.maxX && y + hh > K.minY && y - hh < K.maxY)
    fail(`smtpad ${p.pcb_smtpad_id} in keepout`)
}
// The module's own pads must also stay out of the antenna section
for (const p of byType("pcb_smtpad").filter((p) => excluded.has(p.pcb_component_id))) {
  if (p.shape === "polygon") continue
  if (inK(p.x, p.y, Math.max(p.width, p.height) / 2))
    fail(`module pad ${p.pcb_smtpad_id} lies under the antenna section`)
}
for (const h of byType("pcb_plated_hole"))
  if (inK(h.x, h.y, (h.outer_diameter ?? h.outer_width ?? 1) / 2))
    fail(`plated hole ${h.pcb_plated_hole_id} in keepout`)
for (const c of byType("pcb_component")) {
  if (excluded.has(c.pcb_component_id)) continue
  const hw = c.width / 2
  const hh = c.height / 2
  if (
    c.center.x + hw > K.minX &&
    c.center.x - hw < K.maxX &&
    c.center.y + hh > K.minY &&
    c.center.y - hh < K.maxY
  )
    fail(`component ${c.pcb_component_id} body overlaps keepout`)
}
const pointInRing = (pt, ring) => {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside
  }
  return inside
}
for (const pour of byType("pcb_copper_pour")) {
  const rings = []
  const outer = pour.brep_shape?.outer_ring?.vertices ?? pour.points ?? []
  const holes = (pour.brep_shape?.inner_rings ?? []).map((r) => r.vertices)
  // grid-sample the keepout: no sample may be covered by pour copper
  for (let x = K.minX + 0.05; x < K.maxX; x += 0.25) {
    for (let y = K.minY + 0.05; y < K.maxY; y += 0.25) {
      const pt = { x, y }
      if (pointInRing(pt, outer) && !holes.some((h) => pointInRing(pt, h))) {
        fail(`copper pour ${pour.pcb_copper_pour_id} (${pour.layer}) covers (${x.toFixed(2)}, ${y.toFixed(2)}) in keepout`)
        x = Infinity
        break
      }
    }
  }
  if (pour.brep_shape) {
    rings.push(pour.brep_shape.outer_ring.vertices)
  } else if (pour.points) rings.push(pour.points)
  for (const ring of rings) {
    // a pour vertex strictly inside the keepout, or an edge crossing it
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      if (segHitsK(a, b, -0.02)) {
        fail(`copper pour ${pour.pcb_copper_pour_id} (${pour.layer}) enters keepout`)
        break
      }
    }
  }
}

// ---------------------------------------------------------------- netlist --
const comps = new Map(byType("source_component").map((c) => [c.source_component_id, c]))
const ports = byType("source_port")
const nets = byType("source_net")
// connectivity key -> net name
const keyToNet = new Map()
for (const n of nets) keyToNet.set(n.subcircuit_connectivity_map_key, n.name)
const portNet = (ref, pinName) => {
  const comp = [...comps.values()].find((c) => c.name === ref)
  if (!comp) return undefined
  const p = ports.find(
    (p) =>
      p.source_component_id === comp.source_component_id &&
      (p.name === pinName || (p.port_hints ?? []).includes(pinName)),
  )
  return p && keyToNet.get(p.subcircuit_connectivity_map_key)
}
const expectNet = (ref, pin, net) => {
  const got = portNet(ref, pin)
  if (got !== net) fail(`${ref}.${pin} expected on ${net}, got ${got}`)
}

expectNet("U1", "IO4", "CAN_TX")
expectNet("U4", "D", "CAN_TX")
expectNet("U1", "IO5", "CAN_RX")
expectNet("U4", "R", "CAN_RX")
expectNet("U1", "IO6", "CAN_RS")
expectNet("U4", "RS", "CAN_RS")
expectNet("R9", "pin1", "V3V3")
expectNet("R9", "pin2", "CAN_RS")
expectNet("U1", "IO19", "USB_DP")
expectNet("U1", "IO18", "USB_DM")
for (const p of ["DP1", "DP2"]) expectNet("J2", p, "USB_DP")
for (const p of ["DN1", "DN2"]) expectNet("J2", p, "USB_DM")
expectNet("J2", "CC1", "CC1")
expectNet("R3", "pin1", "CC1")
expectNet("R3", "pin2", "GND")
expectNet("J2", "CC2", "CC2")
expectNet("R4", "pin1", "CC2")
expectNet("R4", "pin2", "GND")
expectNet("U1", "EN", "EN")
expectNet("R5", "pin2", "EN")
expectNet("C8", "pin1", "EN")
expectNet("U1", "IO9", "BOOT")
expectNet("R6", "pin2", "BOOT")
expectNet("U4", "VCC", "V3V3")
expectNet("U1", "3V3", "V3V3")
expectNet("J1", "CANH", "CANH")
expectNet("J1", "CANL", "CANL")
expectNet("U4", "CANH", "CANH")
expectNet("U4", "CANL", "CANL")

// No two-terminal part may bridge CANH <-> CANL (i.e. no termination resistor)
for (const c of comps.values()) {
  const cps = ports.filter((p) => p.source_component_id === c.source_component_id)
  const ns = new Set(cps.map((p) => keyToNet.get(p.subcircuit_connectivity_map_key)))
  if (ns.has("CANH") && ns.has("CANL") && c.name !== "U4" && c.name !== "J1")
    fail(`${c.name} bridges CANH and CANL (termination is not allowed)`)
}
const anyRes120 = byType("source_component").filter(
  (c) => c.ftype === "simple_resistor" && Math.abs(c.resistance - 120) < 1,
)
if (anyRes120.length) fail(`found 120R resistor(s): ${anyRes120.map((c) => c.name)}`)

// ------------------------------------------------- mechanical / geometry ---
const board = byType("pcb_board")[0]
const B = {
  minX: board.center.x - board.width / 2,
  maxX: board.center.x + board.width / 2,
  minY: board.center.y - board.height / 2,
  maxY: board.center.y + board.height / 2,
}
const pcbByRef = new Map()
for (const pc of byType("pcb_component")) {
  const sc = comps.get(pc.source_component_id)
  if (sc) pcbByRef.set(sc.name, pc)
}
const grow = (bb, x0, y0, x1, y1) => {
  bb.minX = Math.min(bb.minX, x0)
  bb.minY = Math.min(bb.minY, y0)
  bb.maxX = Math.max(bb.maxX, x1)
  bb.maxY = Math.max(bb.maxY, y1)
}
/** Full body outline (axis-aligned) = courtyard ∪ all copper of the part. */
const bodyBox = (ref) => {
  const pc = pcbByRef.get(ref)
  if (!pc) return undefined
  const id = pc.pcb_component_id
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const c of byType("pcb_courtyard_rect").filter((e) => e.pcb_component_id === id)) {
    const rot = (((c.ccw_rotation ?? 0) % 180) + 180) % 180
    const [w, h] = rot === 90 ? [c.height, c.width] : [c.width, c.height]
    grow(bb, c.center.x - w / 2, c.center.y - h / 2, c.center.x + w / 2, c.center.y + h / 2)
  }
  for (const c of byType("pcb_courtyard_outline").filter((e) => e.pcb_component_id === id))
    for (const p of c.outline) grow(bb, p.x, p.y, p.x, p.y)
  for (const p of byType("pcb_smtpad").filter((e) => e.pcb_component_id === id)) {
    if (p.shape === "polygon") {
      for (const q of p.points) grow(bb, q.x, q.y, q.x, q.y)
      continue
    }
    const rot = ((p.ccw_rotation ?? 0) % 180 + 180) % 180
    const [w, h] = rot === 90 ? [p.height, p.width] : [p.width ?? p.radius * 2, p.height ?? p.radius * 2]
    grow(bb, p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2)
  }
  for (const h of byType("pcb_plated_hole").filter((e) => e.pcb_component_id === id)) {
    const w = h.outer_width ?? h.outer_diameter
    const hh = h.outer_height ?? h.outer_diameter
    grow(bb, h.x - w / 2, h.y - hh / 2, h.x + w / 2, h.y + hh / 2)
  }
  return bb
}
const boxGap = (a, b) => {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0)
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0)
  return dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)
}

// (a) >= 0.8 mm between the full body outlines of the major parts
const MIN_BODY_GAP = 0.8
const MAJOR = ["J1", "J2", "U1", "U2", "U3", "U4", "D1", "D2", "L1"]
const bodies = Object.fromEntries(MAJOR.map((r) => [r, bodyBox(r)]))
let minGap = { gap: Infinity }
for (let i = 0; i < MAJOR.length; i++) {
  for (let j = i + 1; j < MAJOR.length; j++) {
    const a = bodies[MAJOR[i]]
    const b = bodies[MAJOR[j]]
    if (!a || !b) {
      fail(`body outline missing for ${!a ? MAJOR[i] : MAJOR[j]}`)
      continue
    }
    const g = boxGap(a, b)
    if (g < minGap.gap) minGap = { gap: g, pair: `${MAJOR[i]}/${MAJOR[j]}` }
    if (g < MIN_BODY_GAP - 1e-6)
      fail(`${MAJOR[i]} and ${MAJOR[j]} body outlines are ${g.toFixed(3)} mm apart (< ${MIN_BODY_GAP} mm)`)
  }
}

// (b) USB-C shell front lip flush with the bottom board edge. The lowest
// J2 silkscreen line is the shell's front edge (y = -5.394 in the footprint).
{
  const j2 = pcbByRef.get("J2")
  const silk = byType("pcb_silkscreen_path").filter((e) => e.pcb_component_id === j2.pcb_component_id)
  const lip = Math.min(...silk.flatMap((p) => p.route.map((q) => q.y)))
  if (j2.rotation % 360 !== 0) fail(`J2 must be unrotated (mouth facing -Y), got ${j2.rotation}`)
  if (Math.abs(lip - B.minY) > 0.02)
    fail(`J2 shell front lip at y=${lip.toFixed(3)} mm, expected flush with board edge y=${B.minY}`)
  // copper must stay on the board with >= 0.3 mm edge clearance
  const jb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of byType("pcb_smtpad").filter((e) => e.pcb_component_id === j2.pcb_component_id)) {
    if (p.shape === "polygon") for (const q of p.points) grow(jb, q.x, q.y, q.x, q.y)
    else grow(jb, p.x - p.width / 2, p.y - p.height / 2, p.x + p.width / 2, p.y + p.height / 2)
  }
  for (const h of byType("pcb_plated_hole").filter((e) => e.pcb_component_id === j2.pcb_component_id))
    grow(jb, h.x - h.outer_width / 2, h.y - h.outer_height / 2, h.x + h.outer_width / 2, h.y + h.outer_height / 2)
  if (jb.minY - B.minY < 0.3) fail(`J2 copper only ${(jb.minY - B.minY).toFixed(3)} mm from bottom edge`)
  console.log(`USB-C J2: shell front lip y=${lip.toFixed(3)} mm (board edge ${B.minY} mm)`)
}

// (c) ESP32 module centred vertically, antenna end flush on the right edge,
// and the keepout covering the full antenna strip >= 4 mm above and below.
{
  const u1 = pcbByRef.get("U1")
  const o = u1.footprint_origin ?? u1.center
  const silk = byType("pcb_silkscreen_path").filter((e) => e.pcb_component_id === u1.pcb_component_id)
  const antEnd = Math.max(...silk.flatMap((p) => p.route.map((q) => q.x)))
  const ant = { minX: o.x + 5.6, maxX: o.x + 11.0, minY: o.y - 6.6, maxY: o.y + 6.6 }
  if (((u1.rotation % 360) + 360) % 360 !== 270) fail(`U1 rotation must be 270 (antenna +X), got ${u1.rotation}`)
  if (Math.abs(o.y - (B.minY + B.maxY) / 2) > 0.05) fail(`U1 not vertically centred (y=${o.y})`)
  if (Math.abs(antEnd - B.maxX) > 0.05) fail(`U1 antenna end at x=${antEnd.toFixed(3)}, expected flush with ${B.maxX}`)
  const need = {
    minX: ant.minX,
    maxX: B.maxX,
    minY: Math.max(B.minY, ant.minY - 4),
    maxY: Math.min(B.maxY, ant.maxY + 4),
  }
  if (K.minX > need.minX + 1e-6 || K.maxX < need.maxX - 1e-6 || K.minY > need.minY + 1e-6 || K.maxY < need.maxY - 1e-6)
    fail(
      `keepout x ${K.minX}..${K.maxX}, y ${K.minY}..${K.maxY} does not cover antenna strip ` +
        `x ${need.minX}..${need.maxX}, y ${need.minY}..${need.maxY}`,
    )
  console.log(
    `ESP32 U1: origin (${o.x}, ${o.y}), antenna x ${ant.minX.toFixed(2)}..${antEnd.toFixed(2)} mm, ` +
      `clear strip above/below antenna: ${(K.maxY - ant.maxY).toFixed(2)} / ${(ant.minY - K.minY).toFixed(2)} mm`,
  )
}
console.log(
  `Body clearance (${MAJOR.join(",")}): min ${minGap.gap.toFixed(3)} mm (${minGap.pair}), required ${MIN_BODY_GAP} mm`,
)

// --------------------------------------------------------------- report ---
console.log(
  `Antenna keepout: x ${K.minX.toFixed(2)}..${K.maxX.toFixed(2)} mm, ` +
    `y ${K.minY.toFixed(2)}..${K.maxY.toFixed(2)} mm, layers ${ko.layers.join("+")}`,
)
console.log(
  `Checked ${byType("pcb_trace").length} traces, ${byType("pcb_via").length} vias, ` +
    `${byType("pcb_smtpad").length} pads, ${byType("pcb_copper_pour").length} pour(s), ` +
    `${comps.size} components`,
)
if (failures.length) {
  console.error(`\nFAILED (${failures.length}):\n - ` + failures.join("\n - "))
  process.exit(1)
}
console.log("All design-intent checks passed.")
