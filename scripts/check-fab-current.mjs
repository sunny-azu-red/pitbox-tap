#!/usr/bin/env node
// Fails if fabrication/ is stale: the committed circuit JSON must describe the
// same board as a fresh build (dist/index/circuit.json).
// - Compares every pcb_* and source_* element except warnings and errors.
// - Pairs elements by their own ID (e.g. pcb_trace_id); order doesn't matter.
// - Numbers may differ by up to TOL mm: pour clipping produces last-digit float
//   noise between machines, far below anything a fab can make.
// - Copper pour outlines are compared as shapes, not vertex by vertex: every
//   vertex of each outline must lie within POUR_TOL of the other outline. The
//   clipper leaves sub-micron edges and almost-straight vertices, and another
//   machine's float noise keeps or drops a few of them (880 vs 883 vertices on
//   GitHub's runners), which changes nothing on the board.
// Usage: node scripts/check-fab-current.mjs [built.json] [committed.json]
import { readFileSync } from "node:fs"

const TOL = 1e-3 // mm
// A design change moves a pour edge by at least a trace clearance (0.15 mm);
// 5 µm is far below that and far above the clipper's noise.
const POUR_TOL = 5e-3 // mm
const [built = "dist/index/circuit.json", committed = "fabrication/pitbox-tap.circuit.json"] =
  process.argv.slice(2)

const IGNORE = /(_warning|_error)$|^source_project_metadata$/

function board(path) {
  const map = new Map()
  for (const e of JSON.parse(readFileSync(path, "utf8"))) {
    if (!/^(pcb|source)_/.test(e.type) || IGNORE.test(e.type)) continue
    const id = e[`${e.type}_id`] ?? JSON.stringify(e)
    map.set(`${e.type} ${id}`, e)
  }
  return map
}

let maxNoise = 0

// Distance from p to the segment a-b.
function segDist(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

// The largest distance from a vertex of ring a to the closed outline of ring b.
function ringReach(a, b) {
  let worst = 0
  for (const p of a) {
    let best = Infinity
    for (let i = 0; i < b.length && best > 0; i++) best = Math.min(best, segDist(p, b[i], b[(i + 1) % b.length]))
    worst = Math.max(worst, best)
  }
  return worst
}

const isRing = (r) => Array.isArray(r) && r.every((v) => v && typeof v.x === "number" && typeof v.y === "number" && !v.bulge)

// How far apart two straight-edged rings are (both directions), or null when
// either has arcs (bulges) and must be compared vertex by vertex.
function ringGap(a, b) {
  if (!isRing(a) || !isRing(b) || !a.length || !b.length) return null
  return Math.max(ringReach(a, b), ringReach(b, a))
}

// First difference between two pour shapes, as "path: …", or null.
function brepDiff(a, b, path) {
  const ra = [a.outer_ring?.vertices, ...(a.inner_rings ?? []).map((r) => r.vertices)]
  const rb = [b.outer_ring?.vertices, ...(b.inner_rings ?? []).map((r) => r.vertices)]
  if (ra.length !== rb.length) return `${path}: ${ra.length - 1} vs ${rb.length - 1} holes`
  const unused = new Set(rb.keys())
  for (let i = 0; i < ra.length; i++) {
    // The outer ring pairs with the outer ring; each hole with its nearest hole.
    let best = null
    for (const j of i === 0 ? [0] : [...unused].filter((j) => j > 0)) {
      const g = ringGap(ra[i], rb[j])
      if (g === null) return diff(a, b, path, true)
      if (!best || g < best.g) best = { g, j }
    }
    const name = i === 0 ? "outer_ring" : `inner_rings[${i - 1}]`
    if (!best || best.g > POUR_TOL) return `${path}.${name}: outlines up to ${best?.g.toFixed(4)} mm apart`
    unused.delete(best.j)
    maxNoise = Math.max(maxNoise, best.g)
  }
  return null
}
// First difference between a and b beyond TOL, as "path: a vs b", or null.
function diff(a, b, path = "", plain = false) {
  if (!plain && path.endsWith("brep_shape") && a?.outer_ring && b?.outer_ring) return brepDiff(a, b, path)
  if (typeof a === "number" && typeof b === "number") {
    const d = Math.abs(a - b)
    if (d > TOL) return `${path}: ${a} vs ${b}`
    maxNoise = Math.max(maxNoise, d)
    return null
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return `${path}: array vs non-array`
    if (a.length !== b.length) return `${path}: length ${a.length} vs ${b.length}`
    for (let i = 0; i < a.length; i++) {
      const d = diff(a[i], b[i], `${path}[${i}]`)
      if (d) return d
    }
    return null
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = diff(a[k], b[k], path ? `${path}.${k}` : k)
      if (d) return d
    }
    return null
  }
  return a === b ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`
}

const a = board(built)
const b = board(committed)
const problems = []
for (const [key, e] of a) {
  if (!b.has(key)) problems.push(`only in the build:    ${key}`)
  else {
    const d = diff(e, b.get(key))
    if (d) problems.push(`differs: ${key}\n    ${d}`)
  }
}
for (const key of b.keys()) if (!a.has(key)) problems.push(`only in fabrication/: ${key}`)

if (problems.length) {
  console.error(`fabrication/ is stale: ${committed} doesn't match ${built}.`)
  console.error(`${problems.length} element(s) differ by more than ${TOL} mm (build vs committed):`)
  for (const p of problems.slice(0, 40)) console.error("  " + p)
  if (problems.length > 40) console.error(`  ... and ${problems.length - 40} more`)
  console.error("Run `npm run fab` and commit fabrication/.")
  process.exit(1)
}
console.log(
  `fabrication/ is current (${a.size} board elements match the build; largest float difference ${maxNoise.toExponential(1)} mm).`,
)
