# Working on this repo

- Read [docs/SPEC.md](docs/SPEC.md) and [docs/DECISIONS.md](docs/DECISIONS.md) before changing the design. Keep every decision listed there unless the user explicitly reopens it.
- tscircuit docs are in `.claude/skills/tscircuit/`. That folder is not committed; if it's missing, install it with `npx skills add tscircuit/skill`. Read SKILL.md and the relevant `elements/*.md` before using a prop you haven't used here, and check unfamiliar props in `node_modules/@tscircuit/props/dist/index.d.ts`.
- Run `tsci` through `npx` (bun is a local dev dependency). Never use sudo or global installs. `tsci export -o` needs an absolute path.
- Verify every new LCSC code with `npx tsci search --jlcpcb "Cxxxxx" --json`. Prefer Basic parts.
- Use positions from the `P` table in `index.circuit.tsx`. The buck cluster, its hand routes, vias and keep-clear pours all hang off `BUCK`.
- After every layout change, run all the gates listed in README.md. `npm run fab` runs them all and regenerates `fabrication/`.
- Bike safety is the top requirement (SPEC.md, "Bike safety"). Never put a part ahead of F1, never swap U4 for a transceiver with weaker bus-fault protection, and keep the STB/TXD pull-ups. CAN transmit stays possible in hardware; restrictions belong in firmware.
- The enclosure (`enclosure/model.mjs`) holds hand-copied board size, J1 pad positions and part heights from this design in its `DEFAULTS`. Moving J1 or the board edges needs a matching enclosure change.
- When a new design decision is made, record it in docs/DECISIONS.md.
- Commit finished, verified work without asking. Never push; the owner pushes.
- CI (`.github/workflows/ci.yml`) runs `npm run check`, checks that `fabrication/` matches the design, and builds and tests the probe app. After a layout change, run `npm run fab` and commit `fabrication/`, or CI fails.
