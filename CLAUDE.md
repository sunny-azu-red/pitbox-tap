# Working on this repo

- Read [docs/SPEC.md](docs/SPEC.md) and [docs/DECISIONS.md](docs/DECISIONS.md) before changing the design. Keep every decision listed there unless the user explicitly reopens it.
- tscircuit docs are in `.claude/skills/tscircuit/`. Read SKILL.md and the relevant `elements/*.md` before using a prop you haven't used here, and check unfamiliar props in `node_modules/@tscircuit/props/dist/index.d.ts`.
- Run `tsci` through `npx` (bun is a local dev dependency). Never use sudo or global installs. `tsci export -o` needs an absolute path.
- Verify every new LCSC code with `npx tsci search --jlcpcb "Cxxxxx" --json`. Prefer Basic parts.
- Use positions from the `P` table in `index.circuit.tsx`. The buck cluster, its hand routes, vias and keep-clear pours all hang off `BUCK`.
- After every layout change, run all the gates listed in README.md. `npm run fab` runs them all and regenerates `fabrication/`.
- The enclosure (`enclosure/model.mjs`) reads the board size, J1 pad positions and part heights from this design. Moving J1 or the board edges needs a matching enclosure change.
- When a new design decision is made, record it in docs/DECISIONS.md.
- Commit only when asked.
