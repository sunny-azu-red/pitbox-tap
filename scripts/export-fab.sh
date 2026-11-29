#!/usr/bin/env bash
# Build, validate and export the JLCPCB fabrication package into ./fabrication
# Fails on any gate, and on any part whose JLC pick-and-place rotation
# tscircuit cannot verify unless it is acknowledged in scripts/jlc-rotation-ack.txt.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=ktm-ble-odo
OUT="$PWD/fabrication"
ENTRY=index.circuit.tsx
CJ=dist/index/circuit.json
ACK=scripts/jlc-rotation-ack.txt
LOG="$(mktemp -d)/fab.log"

echo "==> tsci build"
npx tsci build "$ENTRY" --schematic-png 2>&1 | tee -a "$LOG"

echo "==> tsci checks"
npx tsci check netlist "$ENTRY" >/dev/null
npx tsci check source "$ENTRY" >/dev/null
npx tsci check schematic-placement "$ENTRY" >/dev/null
npx tsci check placement "$ENTRY" >/dev/null
npx tsci check shorts "$CJ"
npx tsci check pcb-style "$CJ"
echo "==> design-intent checks"
node scripts/verify-design.mjs "$CJ"
node scripts/verify-design.selftest.mjs "$CJ"

echo "==> exports"
rm -rf "$OUT" && mkdir -p "$OUT/preview"
TMP="$OUT/.tsci-gerbers.zip"
npx tsci export "$CJ" -f gerbers -o "$TMP" 2>&1 | tee -a "$LOG"
python3 scripts/split_fab.py "$TMP" "$OUT" "$NAME" "$CJ"
rm -f "$TMP"
cp "$CJ" "$OUT/$NAME.circuit.json"
npx tsci export "$CJ" -f pcb-png -o "$OUT/preview/$NAME-pcb-top.png"
npx tsci export "$CJ" -f pcb-png --layer bottom -o "$OUT/preview/$NAME-pcb-bottom.png"
npx tsci export "$CJ" -f pcb-svg -o "$OUT/preview/$NAME-pcb.svg"
npx tsci export "$CJ" -f schematic-svg -o "$OUT/preview/$NAME-schematic.svg"
npx tsci export "$CJ" -f assembly-svg -o "$OUT/preview/$NAME-assembly.svg"
npx tsci export "$CJ" -f readable-netlist -o "$OUT/preview/$NAME-netlist.txt"
cp dist/index/schematic.png "$OUT/preview/$NAME-schematic.png" 2>/dev/null || true

echo "==> JLC pick-and-place rotation check"
mapfile -t UNVERIFIED < <(grep -oE '[A-Z]+[0-9]+: cannot verify [a-z]+ pick-and-place rotation \([a-z0-9_]+\)' "$LOG" | sort -u)
if grep -q "cannot verify" "$LOG" && [ ${#UNVERIFIED[@]} -eq 0 ]; then
  echo "ERROR: export reported unverified rotations but none could be parsed:" >&2
  grep "cannot verify" "$LOG" >&2
  exit 1
fi
acked() { grep -vE '^\s*(#|$)' "$ACK" | awk '{print $1}' | grep -qx "$1"; }
UNACKED=()
{
  echo "JLC pick-and-place rotation check ($(date -u +%Y-%m-%dT%H:%MZ))"
  echo "tscircuit could not verify the CPL rotation of these parts. Check each one"
  echo "by eye in JLC's order preview (pin-1 mark / orientation) before paying:"
  echo
  for line in "${UNVERIFIED[@]}"; do
    ref="${line%%:*}"
    row=$(grep -E "^$ref," "$OUT/$NAME-cpl-jlcpcb.csv" || true)
    note=$(grep -E "^$ref\s" "$ACK" | sed -E "s/^$ref\s+//" || true)
    echo "  $ref   CPL: $row"
    echo "       $(echo "$line" | sed -E 's/^[^(]*//')  ${note:+-> $note}"
    acked "$ref" || UNACKED+=("$ref")
  done
  [ ${#UNVERIFIED[@]} -eq 0 ] && echo "  (none)"
} > "$OUT/JLC-ROTATION-CHECK.txt"
echo "################################################################"
sed 's/^/# /' "$OUT/JLC-ROTATION-CHECK.txt"
echo "################################################################"
if [ ${#UNACKED[@]} -gt 0 ]; then
  echo "ERROR: unverified rotation for ${UNACKED[*]} (not in $ACK). Check them and add them there." >&2
  exit 1
fi
echo "==> done"; find "$OUT" -type f | sort
