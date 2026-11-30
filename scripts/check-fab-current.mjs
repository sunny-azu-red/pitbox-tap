#!/usr/bin/env node
// Fails if fabrication/ is stale: the committed circuit JSON must describe the
// same board as a fresh build (dist/index/circuit.json). Compares every pcb_*
// and source_* element except warnings and errors, ignoring generated IDs and
// element order, which change from build to build.
// Usage: node scripts/check-fab-current.mjs [built.json] [committed.json]
import { readFileSync } from "node:fs"

const [built = "dist/index/circuit.json", committed = "fabrication/pitbox-tap.circuit.json"] =
  process.argv.slice(2)

const IGNORE = /(_warning|_error)$|^source_project_metadata$/

function board(path) {
  const elements = JSON.parse(readFileSync(path, "utf8"))
  return elements
    .filter((e) => /^(pcb|source)_/.test(e.type) && !IGNORE.test(e.type))
    .map((e) =>
      JSON.stringify(e, (key, value) => (/_ids?$/.test(key) ? undefined : value)),
    )
    .sort()
}

const a = board(built)
const b = board(committed)
const onlyBuilt = a.filter((x) => !b.includes(x))
const onlyCommitted = b.filter((x) => !a.includes(x))

if (onlyBuilt.length || onlyCommitted.length) {
  console.error(`fabrication/ is stale: ${committed} doesn't match ${built}.`)
  console.error(
    `${onlyBuilt.length} element(s) only in the build, ${onlyCommitted.length} only in fabrication/.`,
  )
  for (const x of [...onlyBuilt.slice(0, 5)]) console.error("  build:     " + x.slice(0, 200))
  for (const x of [...onlyCommitted.slice(0, 5)]) console.error("  committed: " + x.slice(0, 200))
  console.error("Run `npm run fab` and commit fabrication/.")
  process.exit(1)
}
console.log(`fabrication/ is current (${a.length} board elements match the build).`)
