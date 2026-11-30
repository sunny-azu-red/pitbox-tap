#!/usr/bin/env node
// Fails if fabrication/ is stale: the committed circuit JSON must describe the
// same board as a fresh build (dist/index/circuit.json).
// - Compares every pcb_* and source_* element except warnings and errors.
// - Pairs elements by their own ID (e.g. pcb_trace_id); order doesn't matter.
// - Numbers may differ by up to TOL mm: pour clipping produces last-digit float
//   noise between machines, far below anything a fab can make.
// Usage: node scripts/check-fab-current.mjs [built.json] [committed.json]
import { readFileSync } from "node:fs"

const TOL = 1e-3 // mm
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
// First difference between a and b beyond TOL, as "path: a vs b", or null.
function diff(a, b, path = "") {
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
