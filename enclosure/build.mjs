// Build the enclosure STLs and sanity-check the cable path.
// Usage: node enclosure/build.mjs
import jscad from "@jscad/modeling"
import { writeFileSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { buildParts, cablePath } from "./model.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, "stl")
mkdirSync(out, { recursive: true })

function toStl(geom) {
  const polys = jscad.geometries.geom3.toPolygons(geom)
  const tris = []
  for (const p of polys) for (let i = 1; i < p.vertices.length - 1; i++) tris.push([p.vertices[0], p.vertices[i], p.vertices[i + 1]])
  const buf = Buffer.alloc(84 + tris.length * 50)
  buf.write("ktm-ble-odo enclosure", 0)
  buf.writeUInt32LE(tris.length, 80)
  let o = 84
  for (const [a, b, c] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const l = Math.hypot(...n) || 1
    for (const x of [n[0] / l, n[1] / l, n[2] / l, ...a, ...b, ...c]) { buf.writeFloatLE(x, o); o += 4 }
    o += 2
  }
  return { buf, count: tris.length }
}

const { P, base, lid } = buildParts(jscad)
const { rotateX, translate } = jscad.transforms
const { measureBoundingBox, measureVolume } = jscad.measurements

// Print orientations: base floor-down, lid roof-down.
const printable = {
  "base.stl": base,
  "lid.stl": rotateX(Math.PI, lid),
}
// Hook test print: the last few mm of the antenna end of base and lid, full
// width and height, so the hook fit can be checked before printing the box.
const COUPON_LEN = 14
const { intersect } = jscad.booleans
const coupon = (g) => intersect(g, jscad.primitives.cuboid({
  size: [COUPON_LEN, 100, 100], center: [P.xOutR - COUPON_LEN / 2 + 0.01, 0, 0],
}))
if (P.retention === "hook") {
  printable["test-hook-base.stl"] = coupon(base)
  printable["test-hook-lid.stl"] = rotateX(Math.PI, coupon(lid))
}
for (const [name, g] of Object.entries(printable)) {
  const [lo] = measureBoundingBox(g)
  const placed = translate([-lo[0], -lo[1], -lo[2]], g)
  const { buf, count } = toStl(placed)
  writeFileSync(join(out, name), buf)
  const [a, b] = measureBoundingBox(placed)
  console.log(`${name.padEnd(20)} ${count} tris, ${(measureVolume(placed) / 1000).toFixed(2)} cm3, ` +
    `${(b[0] - a[0]).toFixed(1)} x ${(b[1] - a[1]).toFixed(1)} x ${(b[2] - a[2]).toFixed(1)} mm`)
}

// ---- checks ----
const errs = []
const { pts, wrapA, wrapB } = cablePath(P)
const r = P.cableD / 2
const inBay = pts.filter(([x]) => x >= P.xInL + P.clampLen)
for (const [name, C] of [["pin A", P.pinA], ["pin B", P.pinB]]) {
  const d = Math.min(...inBay.map(([x, y]) => Math.hypot(x - C[0], y - C[1])))
  if (d < P.wrapR - 0.05) errs.push(`cable passes ${d.toFixed(2)} from ${name} centre (needs ${P.wrapR})`)
}
const yMin = Math.min(...inBay.map((p) => p[1])) - r, yMax = Math.max(...inBay.map((p) => p[1])) + r
if (yMin < -P.yIn) errs.push(`cable hits side wall (y ${yMin.toFixed(2)})`)
if (yMax > P.yIn) errs.push(`cable hits side wall (y ${yMax.toFixed(2)})`)
const gapAB = Math.hypot(P.pinB[0] - P.pinA[0], P.pinB[1] - P.pinA[1]) - P.pinD
if (gapAB < P.cableD) errs.push(`gap between pins ${gapAB.toFixed(2)} < cable`)
if (P.pcbTop + P.tallestPart > P.ceiling - 1.0) errs.push("parts too close to the lid")
// cable vs the left-hand bosses
for (const c of P.bosses.slice(0, 2)) {
  const d = Math.min(...pts.filter(([x]) => x > P.xInL).map(([x, y]) => Math.hypot(x - c[0], y - c[1])))
  if (d < P.bossR + r + 0.3) errs.push(`cable passes ${d.toFixed(2)} from a boss centre`)
}
if (Math.abs(P.cableY) + P.clampD / 2 > P.bosses[0][1] - P.bossR) errs.push("clamp bore runs into a boss")
// brass inserts nearest to the antenna
const ant = (c) => Math.hypot(Math.max(0, c[0] - P.antennaTipX), Math.max(0, Math.abs(c[1]) - P.antennaHalfW))
const metal = P.bosses.length > 2 ? Math.min(...P.bosses.slice(2).map(ant)) : null
if (P.retention === "hook") {
  const skin = P.xOutR - (P.noseRootX + P.noseDepth + P.tabClear)
  if (skin < 1.2) errs.push(`end wall skin behind hook pocket only ${skin.toFixed(2)} mm`)
  if (P.noseZ[0] - 0.3 < P.tabBottom - P.tabClear) errs.push("hook pocket runs below the slot")
  console.log(`hook: ${P.hookW} mm wide, nose ${P.noseDepth} mm, crush ${(P.crush - P.noseGap).toFixed(2)} mm, wall skin ${skin.toFixed(2)} mm`)
}
const sideGap = P.yIn - P.antennaHalfW
const deg = (a) => (a * 180 / Math.PI).toFixed(0)
const mu = 0.3, wrap = wrapA + wrapB
console.log(`outer ${(P.xOutR - P.xOutL).toFixed(1)} x ${(2 * P.yOut).toFixed(1)} x ${(P.zTop - P.zBot).toFixed(1)} mm`)
console.log(`wrap A ${deg(wrapA)} deg, wrap B ${deg(wrapB)} deg, capstan x${Math.exp(mu * wrap).toFixed(1)} at mu=${mu}`)
console.log(`pin gap ${gapAB.toFixed(2)} mm; antenna: ${P.antennaGap} mm to end wall, ${sideGap.toFixed(2)} mm to side walls, ` +
  (metal === null ? "no metal at the antenna end" : `${metal.toFixed(1)} mm to nearest insert centre`))
if (errs.length) { console.error("FAIL\n  " + errs.join("\n  ")); process.exit(1) }
console.log("checks OK")
