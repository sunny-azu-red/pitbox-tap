#!/usr/bin/env node
/**
 * Design-intent checks on the built circuit JSON (dist/index/circuit.json).
 *
 *  1. ESP32-C3 antenna: the module's PCB-antenna section overhangs the right
 *     board edge (no board under it); the module is centred vertically and the
 *     board corners beside the antenna are empty (no copper, traces, vias,
 *     parts) on both layers.
 *  2. M3 (DIN 7380-2) mounting holes: exactly two Ø3.2 mm NPTH holes on the
 *     left end, each with a Ø7.5 mm flange zone that holds no copper, pour,
 *     trace, via, part courtyard or silkscreen on either layer.
 *  3. Zip-tie strain-relief slots: outside both flange zones and >= 1.0 mm of
 *     FR4 from the board edge.
 *  4. >= 0.8 mm between the full body outlines of the major parts.
 *  5. USB-C shell front lip flush with the bottom edge.
 *  6. Netlist sanity: CAN, USB, CC and strapping-pin wiring, and no part
 *     (e.g. a 120R terminator) bridging CANH and CANL.
 *
 * Usage: node scripts/verify-design.mjs [path/to/circuit.json]
 */
import { readFileSync } from "node:fs"

const file = process.argv[2] ?? "dist/index/circuit.json"
const cj = JSON.parse(readFileSync(file, "utf8"))
const byType = (t) => cj.filter((e) => e.type === t)
const failures = []
const fail = (m) => failures.push(m)
const log = (m) => console.log(m)

// ------------------------------------------------------------- helpers ----
const board = byType("pcb_board")[0]
const B = {
  minX: board.center.x - board.width / 2,
  maxX: board.center.x + board.width / 2,
  minY: board.center.y - board.height / 2,
  maxY: board.center.y + board.height / 2,
}
const comps = new Map(byType("source_component").map((c) => [c.source_component_id, c]))
const pcbByRef = new Map()
const refOfPcb = new Map()
for (const pc of byType("pcb_component")) {
  const sc = comps.get(pc.source_component_id)
  if (sc) {
    pcbByRef.set(sc.name, pc)
    refOfPcb.set(pc.pcb_component_id, sc.name)
  }
}
const grow = (bb, x0, y0, x1, y1) => {
  bb.minX = Math.min(bb.minX, x0)
  bb.minY = Math.min(bb.minY, y0)
  bb.maxX = Math.max(bb.maxX, x1)
  bb.maxY = Math.max(bb.maxY, y1)
}
const emptyBox = () => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })
const rotWH = (w, h, rot) => ((((rot ?? 0) % 180) + 180) % 180 === 90 ? [h, w] : [w, h])

/** Axis-aligned box of one pad / hole / courtyard element. */
const padBox = (p) => {
  const bb = emptyBox()
  if (p.shape === "polygon") for (const q of p.points) grow(bb, q.x, q.y, q.x, q.y)
  else {
    const [w, h] = rotWH(p.width ?? p.radius * 2, p.height ?? p.radius * 2, p.ccw_rotation)
    grow(bb, p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2)
  }
  return bb
}
const holeBox = (h) => {
  const w = h.outer_width ?? h.outer_diameter ?? h.hole_width ?? h.hole_diameter
  const hh = h.outer_height ?? h.outer_diameter ?? h.hole_height ?? h.hole_diameter
  return { minX: h.x - w / 2, maxX: h.x + w / 2, minY: h.y - hh / 2, maxY: h.y + hh / 2 }
}
const courtyardBoxes = (id) => {
  const out = []
  for (const c of byType("pcb_courtyard_rect").filter((e) => e.pcb_component_id === id)) {
    const [w, h] = rotWH(c.width, c.height, c.ccw_rotation)
    out.push({ minX: c.center.x - w / 2, maxX: c.center.x + w / 2, minY: c.center.y - h / 2, maxY: c.center.y + h / 2 })
  }
  for (const c of byType("pcb_courtyard_outline").filter((e) => e.pcb_component_id === id)) {
    const bb = emptyBox()
    for (const p of c.outline) grow(bb, p.x, p.y, p.x, p.y)
    out.push(bb)
  }
  return out
}
/** Approximate silkscreen text box (glyphs ~0.75 em wide). */
const textBox = (t) => {
  const fs = t.font_size ?? 1
  const w = String(t.text).length * fs * 0.75
  const h = fs
  const a = t.anchor_alignment ?? "center"
  const p = t.anchor_position
  let x0 = p.x - w / 2
  let y0 = p.y - h / 2
  if (a.includes("left")) x0 = p.x
  if (a.includes("right")) x0 = p.x - w
  if (a.startsWith("top")) y0 = p.y - h
  if (a.startsWith("bottom")) y0 = p.y
  return { minX: x0, maxX: x0 + w, minY: y0, maxY: y0 + h }
}
const pointInRing = (pt, ring) => {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
const pourCovers = (pt) =>
  byType("pcb_copper_pour").find((pour) => {
    const outer = pour.brep_shape?.outer_ring?.vertices ?? pour.points ?? []
    const holes = (pour.brep_shape?.inner_rings ?? []).map((r) => r.vertices)
    return pointInRing(pt, outer) && !holes.some((h) => pointInRing(pt, h))
  })
const traceSegments = () => {
  const segs = []
  for (const tr of byType("pcb_trace")) {
    const pts = tr.route.filter((p) => p.route_type === "wire")
    for (let i = 1; i < pts.length; i++) segs.push({ id: tr.pcb_trace_id, a: pts[i - 1], b: pts[i], w: pts[i].width ?? 0.2 })
  }
  return segs
}
const distPointSeg = (p, a, b) => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const L = dx * dx + dy * dy
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
const distPointBox = (p, bb) => {
  const dx = Math.max(bb.minX - p.x, 0, p.x - bb.maxX)
  const dy = Math.max(bb.minY - p.y, 0, p.y - bb.maxY)
  return Math.hypot(dx, dy)
}
const boxesOverlap = (a, b) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY
const boxGap = (a, b) => {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0)
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0)
  return dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)
}

/**
 * Generic "nothing in this zone" check. `inside(box)` / `segInside(a,b,w)` /
 * `ptInside(pt)` decide intersection; `allowIds` are exempt components.
 */
const checkZoneEmpty = (label, zone, { allowIds = new Set(), silkscreen = false } = {}) => {
  for (const p of byType("pcb_smtpad")) {
    if (allowIds.has(p.pcb_component_id)) continue
    if (zone.box(padBox(p))) fail(`${label}: pad of ${refOfPcb.get(p.pcb_component_id)} inside`)
  }
  for (const h of byType("pcb_plated_hole"))
    if (!allowIds.has(h.pcb_component_id) && zone.box(holeBox(h)))
      fail(`${label}: plated hole of ${refOfPcb.get(h.pcb_component_id)} inside`)
  for (const v of byType("pcb_via")) {
    const r = v.outer_diameter / 2
    if (zone.box({ minX: v.x - r, maxX: v.x + r, minY: v.y - r, maxY: v.y + r })) fail(`${label}: via ${v.pcb_via_id} inside`)
  }
  for (const s of traceSegments())
    if (zone.seg(s.a, s.b, s.w)) {
      fail(`${label}: trace ${s.id} inside`)
      break
    }
  for (const pc of byType("pcb_component")) {
    if (allowIds.has(pc.pcb_component_id)) continue
    for (const cb of courtyardBoxes(pc.pcb_component_id))
      if (zone.box(cb)) fail(`${label}: courtyard of ${refOfPcb.get(pc.pcb_component_id)} inside`)
  }
  for (let x = zone.bb.minX + 0.05; x < zone.bb.maxX; x += 0.2)
    for (let y = zone.bb.minY + 0.05; y < zone.bb.maxY; y += 0.2) {
      const pt = { x, y }
      if (!zone.pt(pt)) continue
      const pour = pourCovers(pt)
      if (pour) {
        fail(`${label}: copper pour (${pour.layer}) covers (${x.toFixed(2)}, ${y.toFixed(2)})`)
        x = Infinity
        break
      }
    }
  if (silkscreen) {
    for (const t of byType("pcb_silkscreen_text"))
      if (zone.box(textBox(t))) fail(`${label}: silkscreen text "${t.text}" inside`)
    for (const p of byType("pcb_silkscreen_path"))
      for (let i = 1; i < p.route.length; i++)
        if (zone.seg(p.route[i - 1], p.route[i], p.stroke_width ?? 0.1)) {
          fail(`${label}: silkscreen path of ${refOfPcb.get(p.pcb_component_id) ?? "board"} inside`)
          break
        }
    for (const c of byType("pcb_silkscreen_circle"))
      if (zone.box({ minX: c.center.x - c.radius, maxX: c.center.x + c.radius, minY: c.center.y - c.radius, maxY: c.center.y + c.radius }))
        fail(`${label}: silkscreen circle inside`)
  }
}
const rectZone = (bb) => ({
  bb,
  box: (b) => boxesOverlap(b, bb),
  seg: (a, b, w) => {
    const grown = { minX: bb.minX - w / 2, maxX: bb.maxX + w / 2, minY: bb.minY - w / 2, maxY: bb.maxY + w / 2 }
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05))
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const x = a.x + (b.x - a.x) * t
      const y = a.y + (b.y - a.y) * t
      if (x > grown.minX && x < grown.maxX && y > grown.minY && y < grown.maxY) return true
    }
    return false
  },
  pt: (p) => p.x > bb.minX && p.x < bb.maxX && p.y > bb.minY && p.y < bb.maxY,
})
const circleZone = (c, r) => ({
  bb: { minX: c.x - r, maxX: c.x + r, minY: c.y - r, maxY: c.y + r },
  box: (b) => distPointBox(c, b) < r - 1e-6,
  seg: (a, b, w) => distPointSeg(c, a, b) < r + w / 2 - 1e-6,
  pt: (p) => Math.hypot(p.x - c.x, p.y - c.y) < r,
})

// ------------------------------------------------- 1. ESP32 antenna -------
const ANT_START = 5.6 // shield/antenna boundary, module frame
const ANT_END = 11.0
const ANT_HALF_W = 6.6
{
  const u1 = pcbByRef.get("U1")
  const o = u1.footprint_origin ?? u1.center
  const antStart = o.x + ANT_START
  if (((u1.rotation % 360) + 360) % 360 !== 270) fail(`U1 rotation must be 270 (antenna +X), got ${u1.rotation}`)
  if (Math.abs(o.y - (B.minY + B.maxY) / 2) > 0.05) fail(`U1 not vertically centred (y=${o.y})`)
  if (Math.abs(antStart - B.maxX) > 0.05)
    fail(`antenna section starts at x=${antStart.toFixed(2)}; board edge must be there (x=${B.maxX}) so the antenna overhangs`)
  // module pads keep >= 0.25 mm from the right edge
  const u1pads = byType("pcb_smtpad").filter((p) => p.pcb_component_id === u1.pcb_component_id)
  const padMaxX = Math.max(...u1pads.map((p) => padBox(p).maxX))
  if (B.maxX - padMaxX < 0.25) fail(`U1 pads only ${(B.maxX - padMaxX).toFixed(3)} mm from the right edge`)

  // the board corners beside the antenna must be covered by keepouts and empty
  const shieldTop = o.y + 6.85
  const shieldBot = o.y - 6.85
  const rectKeepouts = byType("pcb_keepout").filter((k) => k.shape === "rect" && k.center.x > B.maxX - 6)
  const need = [
    { name: "top", minX: B.maxX - 4, maxX: B.maxX, minY: shieldTop, maxY: B.maxY },
    { name: "bottom", minX: B.maxX - 4, maxX: B.maxX, minY: B.minY, maxY: shieldBot },
  ]
  for (const n of need) {
    const k = rectKeepouts.find((k) => {
      const kb = { minX: k.center.x - k.width / 2, maxX: k.center.x + k.width / 2, minY: k.center.y - k.height / 2, maxY: k.center.y + k.height / 2 }
      return kb.minX <= n.minX + 1e-6 && kb.maxX >= n.maxX - 1e-6 && kb.minY <= n.minY + 1e-6 && kb.maxY >= n.maxY - 1e-6 &&
        k.layers.includes("top") && k.layers.includes("bottom")
    })
    if (!k) fail(`no both-layer keepout covers the ${n.name} antenna corner x ${n.minX}..${n.maxX}, y ${n.minY}..${n.maxY}`)
    checkZoneEmpty(`antenna ${n.name} corner`, rectZone(n))
  }
  log(
    `ESP32 U1: origin (${o.x}, ${o.y}), board edge x=${B.maxX} = antenna start ${antStart.toFixed(2)}; ` +
      `antenna overhangs to x=${(o.x + ANT_END).toFixed(2)} (y ±${ANT_HALF_W}); corner keepouts empty`,
  )
}

// ------------------------------------------------- 2. M3 mounting holes ---
const M3_HOLE = 3.2
const FLANGE_ZONE_R = 7.5 / 2
const holes = byType("pcb_hole")
const mountHoles = holes.filter(
  (h) => (h.hole_shape ?? "circle") === "circle" && Math.abs((h.hole_diameter ?? 0) - M3_HOLE) < 0.01,
)
if (mountHoles.length !== 2) fail(`expected exactly 2 Ø${M3_HOLE} mm mounting holes, found ${mountHoles.length}`)
for (const h of mountHoles) {
  if (h.x > B.minX + board.width * 0.25) fail(`mounting hole at x=${h.x} is not on the left end`)
  const edge = Math.min(h.x - B.minX, B.maxX - h.x, h.y - B.minY, B.maxY - h.y)
  if (edge < 6.9 / 2 + 0.25) fail(`M3 flange (Ø6.9) at (${h.x}, ${h.y}) only ${(edge - 3.45).toFixed(2)} mm from the board edge`)
  checkZoneEmpty(`M3 flange zone (${h.x}, ${h.y})`, circleZone(h, FLANGE_ZONE_R), { silkscreen: true })
}
// flange keepouts present in the design (pour + router avoidance)
const circleKeepouts = byType("pcb_keepout").filter((k) => k.shape === "circle")
for (const h of mountHoles)
  if (!circleKeepouts.some((k) => Math.hypot(k.center.x - h.x, k.center.y - h.y) < 0.01 && k.radius >= FLANGE_ZONE_R - 1e-6 &&
      k.layers.includes("top") && k.layers.includes("bottom")))
    fail(`no Ø7.5 both-layer keepout centred on mounting hole (${h.x}, ${h.y})`)
log(`M3 mounting holes: ${mountHoles.map((h) => `(${h.x}, ${h.y})`).join(", ")}; Ø7.5 flange zones empty on both layers`)

// ------------------------------------------------- 3. zip-tie slots -------
const slots = holes.filter((h) => h.hole_shape === "pill")
if (slots.length < 2) fail(`expected 2 zip-tie slots, found ${slots.length}`)
for (const s of slots) {
  const bb = { minX: s.x - s.hole_width / 2, maxX: s.x + s.hole_width / 2, minY: s.y - s.hole_height / 2, maxY: s.y + s.hole_height / 2 }
  const edge = Math.min(bb.minX - B.minX, B.maxX - bb.maxX, bb.minY - B.minY, B.maxY - bb.maxY)
  if (edge < 1.0) fail(`zip-tie slot at (${s.x}, ${s.y}) leaves only ${edge.toFixed(2)} mm FR4 to the edge`)
  for (const h of mountHoles) {
    const d = distPointBox(h, bb)
    if (d < FLANGE_ZONE_R) fail(`zip-tie slot at (${s.x}, ${s.y}) enters the flange zone of (${h.x}, ${h.y}) (${d.toFixed(2)} mm)`)
  }
  log(`zip-tie slot (${s.x}, ${s.y}) ${s.hole_width}x${s.hole_height} mm: ${edge.toFixed(2)} mm FR4 to edge, ` +
    `${Math.min(...mountHoles.map((h) => distPointBox(h, bb))).toFixed(2)} mm from flange centres (zone r=${FLANGE_ZONE_R})`)
}

// ------------------------------------------------- 4. body clearance ------
const bodyBox = (ref) => {
  const pc = pcbByRef.get(ref)
  if (!pc) return undefined
  const id = pc.pcb_component_id
  const bb = emptyBox()
  for (const cb of courtyardBoxes(id)) grow(bb, cb.minX, cb.minY, cb.maxX, cb.maxY)
  for (const p of byType("pcb_smtpad").filter((e) => e.pcb_component_id === id)) {
    const pb = padBox(p)
    grow(bb, pb.minX, pb.minY, pb.maxX, pb.maxY)
  }
  for (const h of byType("pcb_plated_hole").filter((e) => e.pcb_component_id === id)) {
    const hb = holeBox(h)
    grow(bb, hb.minX, hb.minY, hb.maxX, hb.maxY)
  }
  return bb
}
const MIN_BODY_GAP = 0.8
const MAJOR = ["J1", "J2", "U1", "U2", "U3", "U4", "D1", "D2", "L1"]
const bodies = Object.fromEntries(MAJOR.map((r) => [r, bodyBox(r)]))
let minGap = { gap: Infinity }
for (let i = 0; i < MAJOR.length; i++)
  for (let j = i + 1; j < MAJOR.length; j++) {
    const a = bodies[MAJOR[i]]
    const b = bodies[MAJOR[j]]
    if (!a || !b) {
      fail(`body outline missing for ${!a ? MAJOR[i] : MAJOR[j]}`)
      continue
    }
    const g = boxGap(a, b)
    if (g < minGap.gap) minGap = { gap: g, pair: `${MAJOR[i]}/${MAJOR[j]}` }
    if (g < MIN_BODY_GAP - 1e-6) fail(`${MAJOR[i]} and ${MAJOR[j]} body outlines are ${g.toFixed(3)} mm apart (< ${MIN_BODY_GAP} mm)`)
  }
log(`Body clearance (${MAJOR.join(",")}): min ${minGap.gap.toFixed(3)} mm (${minGap.pair}), required ${MIN_BODY_GAP} mm`)

// ------------------------------------------------- 5. USB-C lip -----------
{
  const j2 = pcbByRef.get("J2")
  const silk = byType("pcb_silkscreen_path").filter((e) => e.pcb_component_id === j2.pcb_component_id)
  const lip = Math.min(...silk.flatMap((p) => p.route.map((q) => q.y)))
  if (j2.rotation % 360 !== 0) fail(`J2 must be unrotated (mouth facing -Y), got ${j2.rotation}`)
  if (Math.abs(lip - B.minY) > 0.02) fail(`J2 shell front lip at y=${lip.toFixed(3)} mm, expected flush with y=${B.minY}`)
  const jb = emptyBox()
  for (const p of byType("pcb_smtpad").filter((e) => e.pcb_component_id === j2.pcb_component_id)) {
    const pb = padBox(p)
    grow(jb, pb.minX, pb.minY, pb.maxX, pb.maxY)
  }
  for (const h of byType("pcb_plated_hole").filter((e) => e.pcb_component_id === j2.pcb_component_id)) {
    const hb = holeBox(h)
    grow(jb, hb.minX, hb.minY, hb.maxX, hb.maxY)
  }
  if (jb.minY - B.minY < 0.3) fail(`J2 copper only ${(jb.minY - B.minY).toFixed(3)} mm from bottom edge`)
  log(`USB-C J2: shell front lip y=${lip.toFixed(3)} mm (board edge ${B.minY} mm)`)
}

// ------------------------------------------------- 6. netlist -------------
const ports = byType("source_port")
const keyToNet = new Map()
for (const n of byType("source_net")) keyToNet.set(n.subcircuit_connectivity_map_key, n.name)
const portNet = (ref, pinName) => {
  const comp = [...comps.values()].find((c) => c.name === ref)
  if (!comp) return undefined
  const p = ports.find(
    (p) => p.source_component_id === comp.source_component_id && (p.name === pinName || (p.port_hints ?? []).includes(pinName)),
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
for (const c of comps.values()) {
  const ns = new Set(
    ports.filter((p) => p.source_component_id === c.source_component_id).map((p) => keyToNet.get(p.subcircuit_connectivity_map_key)),
  )
  if (ns.has("CANH") && ns.has("CANL") && c.name !== "U4" && c.name !== "J1")
    fail(`${c.name} bridges CANH and CANL (termination is not allowed)`)
}
const res120 = byType("source_component").filter((c) => c.ftype === "simple_resistor" && Math.abs(c.resistance - 120) < 1)
if (res120.length) fail(`found 120R resistor(s): ${res120.map((c) => c.name)}`)

// ------------------------------------------------- report -----------------
log(
  `Checked ${byType("pcb_trace").length} traces, ${byType("pcb_via").length} vias, ${byType("pcb_smtpad").length} pads, ` +
    `${byType("pcb_copper_pour").length} pour(s), ${comps.size} components on a ${board.width} x ${board.height} mm board`,
)
if (failures.length) {
  console.error(`\nFAILED (${failures.length}):\n - ` + failures.join("\n - "))
  process.exit(1)
}
log("All design-intent checks passed.")
