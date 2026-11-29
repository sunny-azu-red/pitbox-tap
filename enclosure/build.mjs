// Build the enclosure STLs (print orientation) and sanity-check the design.
// Usage: node enclosure/build.mjs
import jscad from "@jscad/modeling"
import { writeFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { buildParts, cablePath } from "./model.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, "stl")
mkdirSync(out, { recursive: true })
for (const f of readdirSync(out)) if (f.endsWith(".stl")) unlinkSync(join(out, f))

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

const { P, tube, cap, tray, gasket } = buildParts(jscad)
const { rotateY, translate } = jscad.transforms
const { intersect } = jscad.booleans
const { measureBoundingBox, measureVolume } = jscad.measurements
const endDown = (g) => rotateY(Math.PI / 2, g) // +x end on the bed

// Seal test print: the open end of the tube, to check cap, gasket and screws.
const SEAL_TEST_LEN = 14
const tubeMouth = intersect(tube, jscad.primitives.cuboid({
  size: [SEAL_TEST_LEN, 100, 100], center: [P.xOpen + SEAL_TEST_LEN / 2 - 0.01, 0, 0],
}))

// Print orientations: tube closed end down, cap plug face down (spigot up),
// tray flat, gasket flat, seal test open end up.
const printable = {
  "tube.stl": endDown(tube),
  "cap.stl": endDown(cap),
  "tray.stl": tray,
  "gasket-tpu.stl": endDown(gasket),
  "test-seal-tube.stl": rotateY(-Math.PI / 2, tubeMouth),
}
for (const [name, g] of Object.entries(printable)) {
  const [lo] = measureBoundingBox(g)
  const placed = translate([-lo[0], -lo[1], -lo[2]], g)
  const { buf, count } = toStl(placed)
  writeFileSync(join(out, name), buf)
  const [a, b] = measureBoundingBox(placed)
  console.log(`${name.padEnd(20)} ${String(count).padStart(5)} tris, ${(measureVolume(placed) / 1000).toFixed(2)} cm3, ` +
    `${(b[0] - a[0]).toFixed(1)} x ${(b[1] - a[1]).toFixed(1)} x ${(b[2] - a[2]).toFixed(1)} mm`)
}

// ---- checks ----
const errs = []
const { pts, wrapA, wrapB } = cablePath(P)
const r = P.cableD / 2
const inBay = pts.filter(([x]) => x >= P.xPlugIn)
for (const [name, C] of [["pin A", P.pinA], ["pin B", P.pinB]]) {
  const d = Math.min(...inBay.map(([x, y]) => Math.hypot(x - C[0], y - C[1])))
  if (d < P.wrapR - 0.05) errs.push(`cable passes ${d.toFixed(2)} from ${name} centre (needs ${P.wrapR})`)
}
const yMin = Math.min(...inBay.map((p) => p[1])) - r, yMax = Math.max(...inBay.map((p) => p[1])) + r
if (yMin < -P.yIn || yMax > P.yIn) errs.push(`cable hits a side wall (y ${yMin.toFixed(2)}..${yMax.toFixed(2)})`)
if (P.trayTop < P.pcbBot) errs.push("cable sits on the lower rails")
if (P.ceiling - P.pinTop >= P.cableD) errs.push("cable could hop over the pins")
const gapAB = Math.hypot(P.pinB[0] - P.pinA[0], P.pinB[1] - P.pinA[1]) - P.pinD
if (gapAB < P.cableD) errs.push(`gap between pins ${gapAB.toFixed(2)} < cable`)
if (P.pcbTop + P.tallestPart > P.ceiling - 1.0) errs.push("parts too close to the roof")
if (P.tieX + P.tieW / 2 + 0.15 > P.pinA[0] - P.pinD / 2) errs.push("zip-tie slot runs into pin A")
// plug: bore walls in the groove zone, insert vs groove, screws outboard of the gasket
const c = P.coreSec
const boreLo = P.cableZ - P.boreD / 2 - c.z0, boreHi = c.z1 - (P.cableZ + P.boreD / 2)
if (Math.min(boreLo, boreHi) < 0.6) errs.push(`cable bore wall under the gasket only ${Math.min(boreLo, boreHi).toFixed(2)} mm`)
const insertToGroove = P.groove[0] - (P.screws[0][0] + P.insertHoleD / 2)
if (insertToGroove < 0.6) errs.push(`insert hole ${insertToGroove.toFixed(2)} mm from the gasket groove`)
if (P.screws[0][0] + P.clearD / 2 > P.groove[0]) errs.push("screw hole is inboard of the gasket (leak path)")
if (P.screws[0][1] - P.insertHoleD / 2 < Math.abs(P.cableY) + P.boreD / 2 + 1) errs.push("insert too close to the cable bore")
if (P.plugSec.yh - (P.screws[0][1] + P.insertHoleD / 2) < 1.5) errs.push("insert too close to the plug side")
// gasket squeeze: nominal, and with the screws pulling the plug onto the floor
const sq = (g) => (P.gasketT - (P.grooveDepth + g)) / P.gasketT * 100
const squeeze = { nominal: sq(P.plugClear), top: sq(2 * P.plugClear), bottom: sq(0) }
if (squeeze.top < 12 || squeeze.bottom > 35) errs.push(`gasket squeeze out of range (${squeeze.top.toFixed(0)}..${squeeze.bottom.toFixed(0)} %)`)
// board passes the rounded bore at the cap end
const cz = P.rIn, cy = P.yIn - P.rIn
const cornerD = Math.hypot(P.pcbH / 2 - cy, P.pcbBot - cz)
if (P.pcbBot < cz && cornerD > P.rIn - 0.1) errs.push("board corner catches the bore fillet at the open end")

const deg = (a) => (a * 180 / Math.PI).toFixed(0)
const mu = 0.3, wrap = wrapA + wrapB
console.log(`outer ${(P.xOutR - P.xFlange).toFixed(1)} x ${(2 * P.yOut).toFixed(1)} x ${(P.zTop - P.zBot).toFixed(1)} mm` +
  ` (+ ${P.spigotLen} mm spigot)`)
console.log(`wrap A ${deg(wrapA)} deg, wrap B ${deg(wrapB)} deg, capstan x${Math.exp(mu * wrap).toFixed(1)} at mu=${mu}`)
console.log(`gasket squeeze ${squeeze.nominal.toFixed(0)} % nominal (${squeeze.top.toFixed(0)}..${squeeze.bottom.toFixed(0)} % with the plug pulled down)`)
console.log(`antenna: ${P.antennaGap} mm to the closed end, ${(P.yIn - P.antennaHalfW).toFixed(2)} mm to side walls, nearest metal ` +
  `${(P.antennaTipX - P.screws[0][0]).toFixed(0)} mm away`)
if (errs.length) { console.error("FAIL\n  " + errs.join("\n  ")); process.exit(1) }
console.log("checks OK")
