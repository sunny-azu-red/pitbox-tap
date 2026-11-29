#!/usr/bin/env node
/**
 * Design-intent checks on the built circuit JSON (dist/index/circuit.json).
 * Requirements behind each check: docs/SPEC.md. Negative tests:
 * scripts/verify-design.selftest.mjs.
 *
 *  1. ESP32-C3 antenna: the module's PCB-antenna section overhangs the right
 *     board edge; the module is centred vertically; its pads keep >= 0.30 mm
 *     from that edge; the board corners beside the antenna are covered by
 *     keepouts and empty (no copper, pour, trace, via, part) on both layers.
 *  2. Enclosure clamping ribs: 1.2 mm strips along the top and bottom edges
 *     hold no copper, pour, trace, via, courtyard or silkscreen, and
 *     both-layer keepouts cover them.
 *  3. Left (service) edge: J1 pigtail pads 0.3-0.6 mm from the edge, and the
 *     internal USB-C (J2) facing -X with its shell lip flush on the edge.
 *  4. >= 0.8 mm between the full body outlines of the major parts.
 *  5. No mounting holes or slots (the enclosure clamps the board edges).
 *  6. Netlist: CAN, USB, CC, strapping pull-ups (to V3V3), EN RC, diode
 *     polarity, TVS on the pigtail side of the SS34, no CANH-CANL bridge.
 *  6b. Bike-side protection: the pigtail 12 V reaches the board only through
 *     F1 (<= 2 A fuse); only F1, D1, D2 and R11 touch V12_IN; U4 is the
 *     +/-58 V TCAN3414 with STB and TXD pulled up to V3V3 (standby and
 *     recessive by default) and SHDN on GND; the 12 V sense divider on an
 *     ADC1 pin stays <= 3.0 V at the TVS clamp voltage.
 *  7. 3V3 regulation: R1 senses V3V3 and the worst-case output
 *     VFB(0.74-0.79 V) x (1 + R1/R2), 1 % resistors, stays within 3.0-3.6 V.
 *  8. C1 (buck input) is rated >= 1.25 x the SMBJ18CA clamp voltage.
 *  9. Grounding: a top GND pour exists, >= 6 tented GND vias stitch the U1
 *     EPAD, and every via is tented.
 * 10. No pour inside any keepout.
 * 11. Copper clearance between different nets >= 0.15 mm (pads, plated
 *     holes, vias and round-capped trace segments on the same layer).
 * 12. Silkscreen: designators >= 0.5 mm tall, each sitting nearest its own
 *     part.
 * 13. JLC pick-and-place rotation: parts whose pin-1 frame cannot be matched
 *     to JLC's must be listed in scripts/jlc-rotation-ack.txt (and checked
 *     by hand in JLC's order preview).
 *
 * Usage: node scripts/verify-design.mjs [path/to/circuit.json]
 */
import { readFileSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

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
  const [w, hh] = rotWH(
    h.outer_width ?? h.outer_diameter ?? h.hole_width ?? h.hole_diameter,
    h.outer_height ?? h.outer_diameter ?? h.hole_height ?? h.hole_diameter,
    h.ccw_rotation,
  )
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
  const len = String(t.text).length * fs * 0.75
  const vertical = (((t.ccw_rotation ?? 0) % 180) + 180) % 180 === 90
  const w = vertical ? fs : len
  const h = vertical ? len : fs
  const a = t.anchor_alignment ?? "center"
  const p = t.anchor_position
  let x0 = p.x - w / 2
  let y0 = p.y - h / 2
  if (!vertical) {
    if (a.includes("left")) x0 = p.x
    if (a.includes("right")) x0 = p.x - w
    if (a.startsWith("top")) y0 = p.y - h
    if (a.startsWith("bottom")) y0 = p.y
  }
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
const pourCovers = (pt, layer) =>
  byType("pcb_copper_pour").find((pour) => {
    if (layer && pour.layer !== layer) return false
    const outer = pour.brep_shape?.outer_ring?.vertices ?? pour.points ?? []
    const holes = (pour.brep_shape?.inner_rings ?? []).map((r) => r.vertices)
    return pointInRing(pt, outer) && !holes.some((h) => pointInRing(pt, h))
  })
const traceSegments = () => {
  const segs = []
  for (const tr of byType("pcb_trace")) {
    const pts = tr.route
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i]
      if (a.route_type !== "wire" || b.route_type !== "wire" || a.layer !== b.layer) continue
      segs.push({ id: tr.pcb_trace_id, trace: tr, a, b, w: b.width ?? a.width ?? 0.2, layer: b.layer })
    }
  }
  return segs
}
const boxesOverlap = (a, b) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY
const boxGap = (a, b) => {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0)
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0)
  return dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)
}
const distPointBox = (p, bb) => Math.hypot(Math.max(bb.minX - p.x, 0, p.x - bb.maxX), Math.max(bb.minY - p.y, 0, p.y - bb.maxY))

/**
 * Generic "nothing in this zone" check: pads, plated holes, vias, traces,
 * courtyards and pours; `allowIds` are exempt components.
 */
const checkZoneEmpty = (label, zone, { allowIds = new Set() } = {}) => {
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
}
/** Silkscreen (text, paths, circles) inside a zone. */
const checkSilkscreenZone = (label, zone) => {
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
const keepoutBox = (k) => ({ minX: k.center.x - k.width / 2, maxX: k.center.x + k.width / 2, minY: k.center.y - k.height / 2, maxY: k.center.y + k.height / 2 })

const R_TOL = 0.01 // 1 % resistors
const TVS_CLAMP_V = 29.2 // SMBJ18CA Vc at Ipp

// ------------------------------------------------------------- netlist ----
const ports = byType("source_port")
const portById = new Map(ports.map((p) => [p.source_port_id, p]))
const keyToNet = new Map()
for (const n of byType("source_net")) keyToNet.set(n.subcircuit_connectivity_map_key, n.name)
const netOfKey = (k) => (k ? (keyToNet.get(k) ?? k) : undefined)
const findPort = (ref, pinName) => {
  const comp = [...comps.values()].find((c) => c.name === ref)
  if (!comp) return undefined
  return ports.find((p) => p.source_component_id === comp.source_component_id && (p.name === pinName || (p.port_hints ?? []).includes(pinName)))
}
const portNet = (ref, pinName) => {
  const p = findPort(ref, pinName)
  return p && keyToNet.get(p.subcircuit_connectivity_map_key)
}
const expectNet = (ref, pin, net) => {
  const got = portNet(ref, pin)
  if (got !== net) fail(`${ref}.${pin} expected on ${net}, got ${got}`)
}

// ------------------------------------------------- 1. ESP32 antenna -------
const ANT_START = 5.6 // shield/antenna boundary, module frame
const ANT_END = 11.0
const ANT_HALF_W = 6.6
const U1_PAD_EDGE_MIN = 0.3
const u1 = pcbByRef.get("U1")
const u1Origin = u1.footprint_origin ?? u1.center
{
  const o = u1Origin
  const antStart = o.x + ANT_START
  if (((u1.rotation % 360) + 360) % 360 !== 270) fail(`U1 rotation must be 270 (antenna +X), got ${u1.rotation}`)
  if (Math.abs(o.y - (B.minY + B.maxY) / 2) > 0.05) fail(`U1 not vertically centred (y=${o.y})`)
  if (Math.abs(antStart - B.maxX) > 0.05)
    fail(`antenna section starts at x=${antStart.toFixed(2)}; board edge must be there (x=${B.maxX}) so the antenna overhangs`)
  const u1pads = byType("pcb_smtpad").filter((p) => p.pcb_component_id === u1.pcb_component_id)
  const padMaxX = Math.max(...u1pads.map((p) => padBox(p).maxX))
  if (B.maxX - padMaxX < U1_PAD_EDGE_MIN - 1e-6)
    fail(`U1 pads only ${(B.maxX - padMaxX).toFixed(3)} mm from the right edge (want >= ${U1_PAD_EDGE_MIN})`)

  const shieldTop = o.y + 6.85
  const shieldBot = o.y - 6.85
  const rectKeepouts = byType("pcb_keepout").filter((k) => k.shape === "rect" && k.center.x > B.maxX - 6)
  const need = [
    { name: "top", minX: B.maxX - 4, maxX: B.maxX, minY: shieldTop, maxY: B.maxY },
    { name: "bottom", minX: B.maxX - 4, maxX: B.maxX, minY: B.minY, maxY: shieldBot },
  ]
  for (const n of need) {
    const k = rectKeepouts.find((k) => {
      const kb = keepoutBox(k)
      return kb.minX <= n.minX + 1e-6 && kb.maxX >= n.maxX - 1e-6 && kb.minY <= n.minY + 1e-6 && kb.maxY >= n.maxY - 1e-6 &&
        k.layers.includes("top") && k.layers.includes("bottom")
    })
    if (!k) fail(`no both-layer keepout covers the ${n.name} antenna corner x ${n.minX}..${n.maxX}, y ${n.minY}..${n.maxY}`)
    checkZoneEmpty(`antenna ${n.name} corner`, rectZone(n))
  }
  log(
    `ESP32 U1: origin (${o.x}, ${o.y}), board edge x=${B.maxX} = antenna start ${antStart.toFixed(2)}; ` +
      `antenna overhangs to x=${(o.x + ANT_END).toFixed(2)} (y ±${ANT_HALF_W}); pads ${(B.maxX - padMaxX).toFixed(2)} mm from the edge; corner keepouts empty`,
  )
}

// ------------------------------------------------- 2. clamping-rib margins --
const EDGE_MARGIN = 1.2
{
  const strips = [
    { name: "top", minX: B.minX, maxX: B.maxX, minY: B.maxY - EDGE_MARGIN, maxY: B.maxY },
    { name: "bottom", minX: B.minX, maxX: B.maxX, minY: B.minY, maxY: B.minY + EDGE_MARGIN },
  ]
  const kos = byType("pcb_keepout").filter((k) => k.shape === "rect")
  for (const st of strips) {
    const covered = kos.some((k) => {
      const kb = keepoutBox(k)
      return kb.minX <= st.minX + 1e-6 && kb.maxX >= st.maxX - 1e-6 && kb.minY <= st.minY + 1e-6 && kb.maxY >= st.maxY - 1e-6 &&
        k.layers.includes("top") && k.layers.includes("bottom")
    })
    if (!covered) fail(`no both-layer keepout covers the ${st.name} ${EDGE_MARGIN} mm clamping margin`)
    checkZoneEmpty(`${st.name} clamping margin`, rectZone(st))
    checkSilkscreenZone(`${st.name} clamping margin`, rectZone(st))
  }
  log(`Clamping margins: ${EDGE_MARGIN} mm strips along top and bottom edges are free of copper, parts and silkscreen`)
}

// ------------------------------------------------- 3. left service edge ----
{
  const j1 = pcbByRef.get("J1")
  const j1Cu = byType("pcb_plated_hole").filter((h) => h.pcb_component_id === j1.pcb_component_id)
  const j1Edge = Math.min(...j1Cu.map((h) => holeBox(h).minX)) - B.minX
  if (j1Edge < 0.3 - 1e-6 || j1Edge > 0.6 + 1e-6) fail(`J1 copper is ${j1Edge.toFixed(3)} mm from the left edge (want 0.3-0.6)`)
  const ys = j1Cu.map((h) => h.y).sort((a, b) => a - b)
  const pitch = Math.min(...ys.slice(1).map((y, i) => y - ys[i]))
  const padGap = pitch - Math.max(...j1Cu.map((h) => h.outer_diameter ?? h.outer_width))
  if (padGap < 0.6 - 1e-6) fail(`J1 pad copper gap ${padGap.toFixed(2)} mm (want >= 0.6 for hand soldering)`)
  log(`J1 pigtail pads: copper ${j1Edge.toFixed(3)} mm from the left edge, pitch ${pitch.toFixed(2)} mm, copper gap ${padGap.toFixed(2)} mm`)

  const j2 = pcbByRef.get("J2")
  const silk = byType("pcb_silkscreen_path").filter((e) => e.pcb_component_id === j2.pcb_component_id)
  const lip = Math.min(...silk.flatMap((p) => p.route.map((q) => q.x)))
  if (((j2.rotation % 360) + 360) % 360 !== 270) fail(`J2 must be rotated 270 (mouth facing -X), got ${j2.rotation}`)
  if (Math.abs(lip - B.minX) > 0.02) fail(`J2 shell front lip at x=${lip.toFixed(3)} mm, expected flush with x=${B.minX}`)
  const jb = emptyBox()
  for (const p of byType("pcb_smtpad").filter((e) => e.pcb_component_id === j2.pcb_component_id)) {
    const pb = padBox(p)
    grow(jb, pb.minX, pb.minY, pb.maxX, pb.maxY)
  }
  for (const h of byType("pcb_plated_hole").filter((e) => e.pcb_component_id === j2.pcb_component_id)) {
    const hb = holeBox(h)
    grow(jb, hb.minX, hb.minY, hb.maxX, hb.maxY)
  }
  if (jb.minX - B.minX < 0.3) fail(`J2 copper only ${(jb.minX - B.minX).toFixed(3)} mm from the left edge`)
  log(`USB-C J2: faces -X, shell front lip x=${lip.toFixed(3)} mm (board edge ${B.minX} mm)`)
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
const MAJOR = ["J1", "J2", "U1", "U2", "U4", "D1", "D2", "L1"]
{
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
}

// ------------------------------------------------- 5. no holes / slots ----
// (footprint-owned holes such as the USB-C locating pegs are fine)
{
  const boardHoles = byType("pcb_hole").filter((h) => !h.pcb_component_id)
  if (boardHoles.length) fail(`found ${boardHoles.length} board-level non-plated hole(s)/slot(s); the board should have none`)
}

// ------------------------------------------------- 6. netlist -------------
expectNet("U1", "IO4", "CAN_TX")
expectNet("U4", "TXD", "CAN_TX")
expectNet("U1", "IO5", "CAN_RX")
expectNet("U4", "RXD", "CAN_RX")
expectNet("U1", "IO6", "CAN_STB")
expectNet("U4", "STB", "CAN_STB")
expectNet("U4", "SHDN", "GND")
// bus-safe defaults: standby (driver off) and recessive TXD until firmware acts
expectNet("R9", "pin1", "V3V3")
expectNet("R9", "pin2", "CAN_STB")
expectNet("R10", "pin1", "V3V3")
expectNet("R10", "pin2", "CAN_TX")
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
expectNet("U4", "VCC", "V3V3")
expectNet("U1", "3V3", "V3V3")
expectNet("J1", "CANH", "CANH")
expectNet("J1", "CANL", "CANL")
expectNet("U4", "CANH", "CANH")
expectNet("U4", "CANL", "CANL")
// strapping pins + EN: pull-ups go to the 3V3 rail itself
const STRAPS = [
  ["R5", "EN", "U1", "EN"],
  ["R6", "BOOT", "U1", "IO9"],
  ["R7", "IO8", "U1", "IO8"],
  ["R8", "IO2", "U1", "IO2"],
]
for (const [r, net, u, pin] of STRAPS) {
  expectNet(r, "pin1", "V3V3")
  expectNet(r, "pin2", net)
  expectNet(u, pin, net)
}
expectNet("C8", "pin1", "EN")
expectNet("C8", "pin2", "GND")
expectNet("JP1", "BOOT", "BOOT")
expectNet("JP1", "GND", "GND")
// diode polarity
const DIODES = [
  ["D1", "V12_IN", "VIN_P", "reverse-polarity diode"],
  ["D3", "GND", "SW", "buck catch diode"],
  ["D5", "VBUS", "VIN_P", "USB OR-ing diode"],
]
for (const [d, anode, cathode, what] of DIODES) {
  if (portNet(d, "anode") !== anode || portNet(d, "cathode") !== cathode)
    fail(`${d} (${what}) polarity: anode=${portNet(d, "anode")} cathode=${portNet(d, "cathode")}, want anode=${anode} cathode=${cathode}`)
}
// TVS on the pigtail side of D1 (clamps before the series diode), near J1
expectNet("D2", "K", "V12_IN")
expectNet("D2", "A", "GND")
{
  const d2 = bodyBox("D2")
  const j1 = bodyBox("J1")
  if (d2 && j1 && boxGap(d2, j1) > 8) fail(`D2 (TVS) is ${boxGap(d2, j1).toFixed(1)} mm from J1; keep it beside the pigtail`)
}
for (const c of comps.values()) {
  const ns = new Set(ports.filter((p) => p.source_component_id === c.source_component_id).map((p) => keyToNet.get(p.subcircuit_connectivity_map_key)))
  if (ns.has("CANH") && ns.has("CANL") && c.name !== "U4" && c.name !== "J1") fail(`${c.name} bridges CANH and CANL (termination is not allowed)`)
}
const res120 = byType("source_component").filter((c) => c.ftype === "simple_resistor" && Math.abs(c.resistance - 120) < 1)
if (res120.length) fail(`found 120R resistor(s): ${res120.map((c) => c.name)}`)
log(`Netlist: CAN/USB/CC wiring, strapping pull-ups to V3V3, diode polarity (${DIODES.map((d) => d[0]).join(",")}), TVS on V12_IN`)

// ------------------------------------------------- 6b. bike-side protection
// Nothing on this board may load the bike's 12 V (diag fuse shared with the
// ABS unit and dash) or its CAN bus, even when a part here fails.
const FUSE_MAX_A = 2
const CAN_XCVR_LCSC = "C22396693" // TCAN3414DR: +/-58 V bus fault, 3.3 V
const ADC1_PINS = ["IO0", "IO1", "IO2", "IO3", "IO4"]
const SENSE_MAX_V = 3.0
{
  const comp = (ref) => [...comps.values()].find((c) => c.name === ref)
  const netMembers = (net) =>
    ports
      .filter((p) => keyToNet.get(p.subcircuit_connectivity_map_key) === net)
      .map((p) => `${comps.get(p.source_component_id)?.name}.${p.name}`)
  // 1. fuse first
  const f1 = comp("F1")
  const raw = netMembers("V12_RAW")
  if (!f1) fail("F1 (input fuse) missing")
  else {
    const amps = f1.current_rating_amps
    if (!(amps <= FUSE_MAX_A)) fail(`F1 current rating ${amps} A must be <= ${FUSE_MAX_A} A`)
    const f1Nets = new Set(ports.filter((p) => p.source_component_id === f1.source_component_id).map((p) => keyToNet.get(p.subcircuit_connectivity_map_key)))
    if (!(f1Nets.has("V12_RAW") && f1Nets.has("V12_IN"))) fail(`F1 must join V12_RAW to V12_IN (got ${[...f1Nets]})`)
  }
  expectNet("J1", "V12", "V12_RAW")
  const rawOthers = raw.filter((m) => !/^(J1|F1)\./.test(m))
  if (raw.length !== 2 || rawOthers.length) fail(`V12_RAW (pigtail 12 V before F1) must hold only J1.V12 and F1, got ${raw.join(", ")}`)
  const allowedIn = new Set(["F1", "D1", "D2", "R11"])
  const strayIn = netMembers("V12_IN").filter((m) => !allowedIn.has(m.split(".")[0]))
  if (strayIn.length) fail(`only F1, D1, D2 and R11 may touch V12_IN, found ${strayIn.join(", ")}`)
  // 2. CAN transceiver
  const u4 = comp("U4")
  if (!(u4?.supplier_part_numbers?.jlcpcb ?? []).includes(CAN_XCVR_LCSC)) fail(`U4 must be the TCAN3414DR (${CAN_XCVR_LCSC}, +/-58 V bus fault protection)`)
  // 3. 12 V sense
  expectNet("R11", "pin1", "V12_IN")
  expectNet("R11", "pin2", "V12_SENSE")
  expectNet("R12", "pin1", "V12_SENSE")
  expectNet("R12", "pin2", "GND")
  expectNet("C10", "pin1", "V12_SENSE")
  expectNet("C10", "pin2", "GND")
  const adc = ADC1_PINS.filter((p) => portNet("U1", p) === "V12_SENSE")
  if (adc.length !== 1) fail(`V12_SENSE must reach exactly one ADC1 pin of U1 (${ADC1_PINS.join("/")}), got ${adc.join(",") || "none"}`)
  const r11 = comp("R11")?.resistance
  const r12 = comp("R12")?.resistance
  if (!r11 || !r12) fail("R11/R12 resistance missing")
  else {
    const vmax = (TVS_CLAMP_V * r12 * (1 + R_TOL)) / (r12 * (1 + R_TOL) + r11 * (1 - R_TOL))
    if (vmax > SENSE_MAX_V) fail(`12 V sense reads ${vmax.toFixed(2)} V at the ${TVS_CLAMP_V} V TVS clamp (> ${SENSE_MAX_V} V)`)
    log(`Bike side: F1 ${f1?.current_rating_amps} A fuse first (V12_RAW = ${raw.join(" + ")}); U4 = TCAN3414; STB/TXD pulled up; 12 V sense ${r11 / 1000}k/${r12 / 1000}k on ${adc[0]} reads <= ${vmax.toFixed(2)} V at ${TVS_CLAMP_V} V`)
  }
}

// ------------------------------------------------- 7. 3V3 regulation ------
const VFB = { min: 0.74, typ: 0.765, max: 0.79 } // LV284 datasheet SNVSA23B, 6.5
const VOUT_LIMITS = { min: 3.0, max: 3.6 } // ESP32-C3 supply range
{
  expectNet("U2", "FB", "FB")
  expectNet("R1", "pin1", "V3V3")
  expectNet("R1", "pin2", "FB")
  expectNet("R2", "pin1", "FB")
  expectNet("R2", "pin2", "GND")
  expectNet("L1", "pin1", "V3V3")
  const r1 = [...comps.values()].find((c) => c.name === "R1")?.resistance
  const r2 = [...comps.values()].find((c) => c.name === "R2")?.resistance
  if (!r1 || !r2) fail("R1/R2 resistance missing")
  else {
    const vmin = VFB.min * (1 + (r1 * (1 - R_TOL)) / (r2 * (1 + R_TOL)))
    const vtyp = VFB.typ * (1 + r1 / r2)
    const vmax = VFB.max * (1 + (r1 * (1 + R_TOL)) / (r2 * (1 - R_TOL)))
    if (vmin < VOUT_LIMITS.min || vmax > VOUT_LIMITS.max)
      fail(`3V3 rail worst case ${vmin.toFixed(3)}-${vmax.toFixed(3)} V leaves ${VOUT_LIMITS.min}-${VOUT_LIMITS.max} V`)
    log(`3V3 rail: R1 senses ${portNet("R1", "pin1")}; R1/R2 = ${r1 / 1000}k/${r2 / 1000}k -> ${vmin.toFixed(3)} / ${vtyp.toFixed(3)} / ${vmax.toFixed(3)} V (min/typ/max)`)
  }
}

// ------------------------------------------------- 8. C1 voltage rating ---
{
  expectNet("C1", "pin1", "VIN_P")
  const c1 = [...comps.values()].find((c) => c.name === "C1")
  const v = c1?.max_voltage_rating
  if (!(v >= 1.25 * TVS_CLAMP_V)) fail(`C1 rated ${v} V; needs >= ${(1.25 * TVS_CLAMP_V).toFixed(1)} V (1.25 x ${TVS_CLAMP_V} V TVS clamp)`)
  else log(`C1 (buck input): ${v} V rating >= ${(1.25 * TVS_CLAMP_V).toFixed(1)} V`)
}

// ------------------------------------------------- 9. grounding -----------
const GND_KEY = byType("source_net").find((n) => n.name === "GND")?.subcircuit_connectivity_map_key
{
  const topGnd = byType("pcb_copper_pour").filter((p) => p.layer === "top" && netOfKey(p.subcircuit_connectivity_map_key ?? GND_KEY) === "GND")
  if (!byType("pcb_copper_pour").some((p) => p.layer === "top")) fail("no top-layer copper pour")
  // U1 EPAD = the module's centre pad segments (GND22-GND30)
  const epadPads = byType("pcb_smtpad").filter((p) => {
    if (p.pcb_component_id !== u1.pcb_component_id) return false
    const sp = portById.get(byType("pcb_port").find((q) => q.pcb_port_id === p.pcb_port_id)?.source_port_id)
    return /^GND(2[2-9]|30)$/.test(sp?.name ?? "")
  })
  const eb = emptyBox()
  for (const p of epadPads) {
    const pb = padBox(p)
    grow(eb, pb.minX, pb.minY, pb.maxX, pb.maxY)
  }
  const ring = { minX: eb.minX - 1.6, maxX: eb.maxX + 1.6, minY: eb.minY - 1.6, maxY: eb.maxY + 1.6 }
  const epadVias = byType("pcb_via").filter((v) => v.subcircuit_connectivity_map_key === GND_KEY && distPointBox(v, ring) === 0)
  if (epadPads.length < 9) fail(`U1 EPAD: found ${epadPads.length} GND segments, expected 9`)
  if (epadVias.length < 6) fail(`U1 EPAD: only ${epadVias.length} GND vias within 1.6 mm of the EPAD (want >= 6)`)
  // the top pour must bond the EPAD segments (sample the gaps between them)
  const cx = (eb.minX + eb.maxX) / 2
  const cy = (eb.minY + eb.maxY) / 2
  const pitch = (eb.maxX - eb.minX - 1.45) / 2
  const gapPts = [-0.5, 0.5].flatMap((s) => [
    { x: cx + s * pitch, y: cy },
    { x: cx, y: cy + s * pitch },
  ])
  const unbonded = gapPts.filter((pt) => !pourCovers(pt, "top"))
  if (topGnd.length && unbonded.length) fail(`U1 EPAD: top GND pour does not fill ${unbonded.length}/4 gaps between EPAD segments`)
  // router vias carry no flag and inherit the board default
  const tented = (v, side) => v[`tented_on_${side}`] ?? board[`default_via_tented_on_${side}`] ?? false
  const untented = byType("pcb_via").filter((v) => !(tented(v, "top") && tented(v, "bottom")))
  if (untented.length) fail(`${untented.length} via(s) not tented on both sides, e.g. (${untented[0].x.toFixed(2)}, ${untented[0].y.toFixed(2)})`)
  log(`Grounding: top pour ${topGnd.length ? "present" : "MISSING"}; U1 EPAD ${epadPads.length} segments, ${epadVias.length} GND vias; ${byType("pcb_via").length} vias, all tented`)
}

// ------------------------------------------------- 10. pours vs keepouts --
{
  let bad = 0
  for (const k of byType("pcb_keepout").filter((k) => k.shape === "rect")) {
    const kb = keepoutBox(k)
    for (let x = kb.minX + 0.05; x < kb.maxX && !bad; x += 0.15)
      for (let y = kb.minY + 0.05; y < kb.maxY; y += 0.15) {
        const layers = k.layers ?? ["top", "bottom"]
        const pour = layers.map((l) => pourCovers({ x, y }, l)).find(Boolean)
        if (pour) {
          fail(`copper pour (${pour.layer}) inside keepout at (${x.toFixed(2)}, ${y.toFixed(2)})`)
          bad++
          break
        }
      }
  }
  log(`Pours: none inside the ${byType("pcb_keepout").length} keepouts`)
}

// ------------------------------------------------- 11. copper clearance ---
const MIN_CLEARANCE = 0.15
{
  const pcbPorts = new Map(byType("pcb_port").map((p) => [p.pcb_port_id, p]))
  const pcbPortNet = (id) => netOfKey(portById.get(pcbPorts.get(id)?.source_port_id)?.subcircuit_connectivity_map_key)
  const pcbPortName = (id) => {
    const sp = portById.get(pcbPorts.get(id)?.source_port_id)
    return sp ? `${comps.get(sp.source_component_id)?.name}.${sp.name}` : id
  }
  const netById = new Map(byType("source_net").map((n) => [n.source_net_id, n.name]))
  const traceNet = (t) => {
    const id = t.connection_name?.match(/^source_net_\d+/)?.[0]
    if (id && netById.has(id)) return netById.get(id)
    const pid = (t.connectsTo ?? [])[0] ?? t.route.find((p) => p.start_pcb_port_id)?.start_pcb_port_id
    return (pid && pcbPortNet(pid)) ?? `trace:${t.pcb_trace_id}`
  }
  const rot = (x, y, cx, cy, deg) => {
    const a = (deg * Math.PI) / 180
    return { x: cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), y: cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a) }
  }
  const poly = (pts) => ({ segs: pts.map((p, i) => [p, pts[(i + 1) % pts.length]]), r: 0, poly: pts })
  const capsule = (a, b, r) => ({ segs: [[a, b]], r })
  const shapes = []
  for (const p of byType("pcb_smtpad")) {
    const net = (p.pcb_port_id && pcbPortNet(p.pcb_port_id)) ?? `pad:${p.pcb_smtpad_id}`
    const label = p.pcb_port_id ? pcbPortName(p.pcb_port_id) : p.pcb_smtpad_id
    let s
    if (p.shape === "polygon") s = poly(p.points)
    else if (p.shape === "circle") s = capsule(p, p, p.radius)
    else if (p.shape === "pill") {
      const r = Math.min(p.width, p.height) / 2
      const L = Math.abs(p.width - p.height) / 2
      s = p.width >= p.height ? capsule({ x: p.x - L, y: p.y }, { x: p.x + L, y: p.y }, r) : capsule({ x: p.x, y: p.y - L }, { x: p.x, y: p.y + L }, r)
    } else s = poly([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => rot(p.x + (sx * p.width) / 2, p.y + (sy * p.height) / 2, p.x, p.y, p.ccw_rotation ?? 0)))
    shapes.push({ ...s, net, layer: p.layer, label })
  }
  for (const h of byType("pcb_plated_hole")) {
    const net = (h.pcb_port_id && pcbPortNet(h.pcb_port_id)) ?? `hole:${h.pcb_plated_hole_id}`
    const label = h.pcb_port_id ? pcbPortName(h.pcb_port_id) : "plated hole"
    let s
    if (h.shape === "circle") s = capsule(h, h, h.outer_diameter / 2)
    else {
      const w = h.outer_width
      const hh = h.outer_height
      const deg = h.ccw_rotation ?? 0
      const L = Math.abs(w - hh) / 2
      const a = w >= hh ? rot(h.x - L, h.y, h.x, h.y, deg) : rot(h.x, h.y - L, h.x, h.y, deg)
      const b = w >= hh ? rot(h.x + L, h.y, h.x, h.y, deg) : rot(h.x, h.y + L, h.x, h.y, deg)
      s = capsule(a, b, Math.min(w, hh) / 2)
    }
    for (const layer of ["top", "bottom"]) shapes.push({ ...s, net, layer, label })
  }
  for (const v of byType("pcb_via"))
    for (const layer of ["top", "bottom"])
      shapes.push({ ...capsule(v, v, v.outer_diameter / 2), net: netOfKey(v.subcircuit_connectivity_map_key) ?? `via:${v.pcb_via_id}`, layer, label: `via (${v.x.toFixed(2)}, ${v.y.toFixed(2)})` })
  for (const s of traceSegments()) {
    if (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) < 1e-9) continue
    shapes.push({ ...capsule(s.a, s.b, s.w / 2), net: traceNet(s.trace), layer: s.layer, label: `${traceNet(s.trace)} trace` })
  }
  const segDist = (p1, p2, p3, p4) => {
    const d = (a, b, c) => {
      const dx = c.x - b.x
      const dy = c.y - b.y
      const L = dx * dx + dy * dy
      const t = L ? Math.max(0, Math.min(1, ((a.x - b.x) * dx + (a.y - b.y) * dy) / L)) : 0
      return Math.hypot(a.x - (b.x + t * dx), a.y - (b.y + t * dy))
    }
    const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    const d1 = cross(p3, p4, p1)
    const d2 = cross(p3, p4, p2)
    const d3 = cross(p1, p2, p3)
    const d4 = cross(p1, p2, p4)
    if (d1 * d2 < 0 && d3 * d4 < 0) return 0
    return Math.min(d(p1, p3, p4), d(p2, p3, p4), d(p3, p1, p2), d(p4, p1, p2))
  }
  for (const s of shapes) {
    const xs = s.segs.flatMap(([a, b]) => [a.x, b.x])
    const ys = s.segs.flatMap(([a, b]) => [a.y, b.y])
    s.bb = { minX: Math.min(...xs) - s.r, maxX: Math.max(...xs) + s.r, minY: Math.min(...ys) - s.r, maxY: Math.max(...ys) + s.r }
  }
  let worst = { g: Infinity }
  let count = 0
  for (let i = 0; i < shapes.length; i++)
    for (let j = i + 1; j < shapes.length; j++) {
      const A = shapes[i]
      const C = shapes[j]
      if (A.layer !== C.layer || A.net === C.net) continue
      if (A.bb.minX > C.bb.maxX + MIN_CLEARANCE || C.bb.minX > A.bb.maxX + MIN_CLEARANCE || A.bb.minY > C.bb.maxY + MIN_CLEARANCE || C.bb.minY > A.bb.maxY + MIN_CLEARANCE) continue
      let g
      if ((A.poly && pointInRing(C.segs[0][0], A.poly)) || (C.poly && pointInRing(A.segs[0][0], C.poly))) g = -1
      else {
        let m = Infinity
        for (const [a, b] of A.segs) for (const [c, d] of C.segs) m = Math.min(m, segDist(a, b, c, d))
        g = m - A.r - C.r
      }
      if (g < MIN_CLEARANCE - 1e-4) count++
      if (g < worst.g) worst = { g, a: A.label, b: C.label, layer: A.layer }
    }
  if (count) fail(`${count} copper pair(s) closer than ${MIN_CLEARANCE} mm; worst ${worst.g.toFixed(3)} mm (${worst.layer}: ${worst.a} | ${worst.b})`)
  log(`Copper clearance: min ${worst.g.toFixed(3)} mm between different nets (${worst.layer}: ${worst.a} | ${worst.b}), required ${MIN_CLEARANCE} mm`)
}

// ------------------------------------------------- 12. silkscreen ---------
const MIN_DESIGNATOR_MM = 0.5
{
  const designators = byType("pcb_silkscreen_text").filter((t) => t.pcb_component_id && t.text === refOfPcb.get(t.pcb_component_id))
  const small = designators.filter((t) => (t.font_size ?? 1) < 0.8 - 1e-6)
  for (const t of designators) {
    if ((t.font_size ?? 1) < MIN_DESIGNATOR_MM - 1e-6) fail(`designator ${t.text} is ${t.font_size} mm tall (< ${MIN_DESIGNATOR_MM} mm)`)
    const c = { x: (textBox(t).minX + textBox(t).maxX) / 2, y: (textBox(t).minY + textBox(t).maxY) / 2 }
    const own = bodyBox(t.text)
    if (!own) continue
    const dOwn = distPointBox(c, own)
    for (const [ref] of pcbByRef) {
      if (ref === t.text) continue
      const bb = bodyBox(ref)
      if (!bb || ref === "U1") continue // the module is large; small parts sit beside it
      if (distPointBox(c, bb) + 0.15 < dOwn) {
        fail(`designator ${t.text} sits nearer ${ref} (${distPointBox(c, bb).toFixed(2)} mm) than its own part (${dOwn.toFixed(2)} mm)`)
        break
      }
    }
  }
  log(`Silkscreen: ${designators.length} designators, ${small.length} below 0.8 mm (min ${Math.min(...designators.map((t) => t.font_size ?? 1)).toFixed(2)} mm)`)
}

// ------------------------------------------------- 13. JLC rotation -------
{
  const here = dirname(fileURLToPath(import.meta.url))
  const ackFile = join(here, "jlc-rotation-ack.txt")
  const acked = new Set(
    existsSync(ackFile)
      ? readFileSync(ackFile, "utf8").split("\n").map((l) => l.replace(/#.*/, "").trim().split(/\s+/)[0]).filter(Boolean)
      : [],
  )
  const V = { top: [0, 1], bottom: [0, -1], left: [-1, 0], right: [1, 0] }
  const parseLoc = (s) => {
    const m = /^(top|bottom|left|right)side_(top|bottom|left|right)$/.exec(s ?? "")
    return m && [V[m[1]], V[m[2]]]
  }
  const r90 = ([x, y]) => [-y, x]
  const same = (a, b) => a[0] === b[0] && a[1] === b[1]
  const compatible = (a, b) => {
    let [s, e] = a
    for (let k = 0; k < 4; k++) {
      if (same(s, b[0]) && same(e, b[1])) return true
      s = r90(s)
      e = r90(e)
    }
    return false
  }
  const unverified = []
  for (const pc of byType("pcb_component")) {
    const sc = comps.get(pc.source_component_id)
    if (!sc || pc.do_not_place || !(sc.supplier_part_numbers?.jlcpcb ?? []).length) continue
    const local = parseLoc(pc.pin1_location)
    const supplier = parseLoc(pc.supplier_pin1_location_map?.jlcpcb)
    const reason = !local ? "no pin1_location" : !supplier ? "no JLC pin-1 frame" : !compatible(local, supplier) ? `pin-1 ${pc.pin1_location} vs JLC ${pc.supplier_pin1_location_map.jlcpcb}` : null
    if (reason) unverified.push({ ref: sc.name, reason })
  }
  const unacked = unverified.filter((u) => !acked.has(u.ref))
  for (const u of unacked) fail(`${u.ref}: JLC rotation unverified (${u.reason}) and not listed in scripts/jlc-rotation-ack.txt`)
  if (unverified.length)
    log(`JLC rotation UNVERIFIED (check in JLC's order preview): ${unverified.map((u) => `${u.ref} [${u.reason}]`).join("; ")}`)
}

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
