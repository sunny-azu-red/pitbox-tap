#!/usr/bin/env bash
# Build, validate and export the JLCPCB fabrication package into ./fabrication
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=ktm-ble-odo
OUT="$PWD/fabrication"
ENTRY=index.circuit.tsx
CJ=dist/index/circuit.json

echo "==> tsci build"
npx tsci build "$ENTRY" --schematic-png

echo "==> tsci checks"
npx tsci check shorts "$ENTRY"
npx tsci check pcb-style "$ENTRY"
npx tsci check placement "$ENTRY" >/dev/null
npx tsci check netlist "$ENTRY" >/dev/null
echo "==> design-intent checks (antenna keepout, CAN/USB netlist)"
node scripts/verify-design.mjs "$CJ"

echo "==> exports"
rm -rf "$OUT" && mkdir -p "$OUT/preview"
TMP="$OUT/.tsci-gerbers.zip"
npx tsci export "$CJ" -f gerbers -o "$TMP"
python3 scripts/split_fab.py "$TMP" "$OUT" "$NAME"
rm -f "$TMP"
npx tsci export "$CJ" -f pcb-png -o "$OUT/preview/$NAME-pcb-top.png"
npx tsci export "$CJ" -f pcb-png --layer bottom -o "$OUT/preview/$NAME-pcb-bottom.png"
npx tsci export "$CJ" -f pcb-svg -o "$OUT/preview/$NAME-pcb.svg"
npx tsci export "$CJ" -f schematic-svg -o "$OUT/preview/$NAME-schematic.svg"
npx tsci export "$CJ" -f assembly-svg -o "$OUT/preview/$NAME-assembly.svg"
npx tsci export "$CJ" -f readable-netlist -o "$OUT/preview/$NAME-netlist.txt"
cp dist/index/schematic.png "$OUT/preview/$NAME-schematic.png" 2>/dev/null || true
echo "==> done"; find "$OUT" -type f | sort
