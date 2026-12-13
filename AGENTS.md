# Working on this repo

Pitbox Tap is a CAN-to-BLE dongle for KTM motorcycles: the PCB (tscircuit), its enclosure (JSCAD), an Android app called the probe, and later firmware and a second Android app, the companion. See [README.md](README.md) for the layout.

## Rules

- Read [docs/spec.md](docs/spec.md) and [docs/decisions.md](docs/decisions.md) before changing the design. Keep every decision listed there unless the user explicitly reopens it.
- tscircuit docs are in `.claude/skills/tscircuit/`. That folder is not committed; if it's missing, install it with `npx skills add tscircuit/skill`. Read SKILL.md and the relevant `elements/*.md` before using a prop you haven't used here, and check unfamiliar props in `node_modules/@tscircuit/props/dist/index.d.ts`.
- Run `tsci` through `npx` (bun is a local dev dependency). Never use sudo or global installs. `tsci export -o` needs an absolute path.
- Verify every new LCSC code with `npx tsci search --jlcpcb "Cxxxxx" --json`. Prefer Basic parts.
- Use positions from the `P` table in `index.circuit.tsx`. The buck cluster, its hand routes, vias and keep-clear pours all hang off `BUCK`.
- After every layout change, run all the gates listed in README.md. `npm run fab` runs them all and regenerates `fabrication/`.
- Bike safety is the top requirement (spec.md, "Bike safety"). Never put a part ahead of F1, never swap U4 for a transceiver with weaker bus-fault protection, and keep the STB/TXD pull-ups. CAN transmit stays possible in hardware; restrictions belong in firmware.
- The enclosure (`enclosure/model.mjs`) holds hand-copied board size, J1 pad positions and part heights from this design in its `DEFAULTS`. Moving J1 or the board edges needs a matching enclosure change.
- When a new design decision is made, record it in docs/decisions.md. Ideas for later go in docs/roadmap.md.
- Commit finished, verified work without asking. Never push, and never create or push a tag: tags publish releases (README, "Releases"). The owner pushes.
- CI (`.github/workflows/ci.yml`) runs `npm run check`, checks that `fabrication/` matches the design, and builds and tests the probe. After a layout change, run `npm run fab` and commit `fabrication/`, or CI fails.
- Never weaken or skip a check, a gate or the `fabrication/` freshness check to get CI green. Fabrication files go to JLCPCB as they are, so a failing gate is fixed in the design.
- Third-party actions in CI are pinned to a commit with the tag in a comment (`uses: owner/action@<sha> # vX.Y.Z`); Dependabot proposes updates. Never pin to a bare tag.

## Working here

- **What lasts goes in the repo.** Write a preference, decision or correction that should last into this file, a folder's AGENTS.md or a doc, in the commit with the work. Never keep it only in an agent's private memory: other machines, checkouts and agents never see that.
- **Pushing:** the owner pushes from their IDE over HTTPS. This shell has no GitHub credentials, on purpose: never set up or suggest SSH keys, tokens, credential helpers or `gh`. Once work is committed, give the push command.
- **Read big files in slices.** `grep -n` first, then read only the lines you need: `index.circuit.tsx` (positions are in the `P` table at the top), `scripts/verify-design.mjs`, the generated `imports/*.tsx`, anything in `fabrication/` and `node_modules` type files. Never `cat` several files into one output. Whole files dumped into the output were about 18% of what agents sent here, and each one is sent again with every later turn of the session.
- **Look as little as answers the question.** `verify-design.mjs` and the tsci checks measure the board as text; read their output before an image. Look at a render only when the question needs eyes. Send a loop of more than a couple of renders (tuning, comparing options) to a subagent that reports in words.
- **A folder's own rules** go in that folder's AGENTS.md, with a CLAUDE.md beside it holding only `@AGENTS.md`, so they load only when work reaches that folder. Do this when firmware/ or companion/ gets rules of its own. Rules for the PCB stay here: it lives at the repo root.

## Checks the change needs

Run these before committing. CI runs all of them again on every push.

| Change | Run |
|---|---|
| PCB (`index.circuit.tsx`, `lib/`, `imports/`) | `npm run fab`, then commit `fabrication/` with it |
| `scripts/verify-design*.mjs` | `npm run check` |
| Enclosure | `node enclosure/build.mjs` |
| Probe | `cd probe && ./gradlew test assembleDebug` |
| Release job or `scripts/release_assets.py` | `python3 scripts/release_assets.py v0.0.0-test <debug APK> debug <scratch dir>`, then read its `notes.md` |
| Docs only | nothing |

## Commits

- Small, focused commits. The subject has a type prefix and, where it helps, the part as scope (`feat(pcb):`, `fix(probe):`, `feat(enclosure):`, `docs:`, `ci:`, `chore:`), and says in plain words what changed. The body says why.
- This matches pitbox-app's convention, so the two histories read alike.

## pitbox-app, the sister project

[pitbox-app](https://github.com/sunny-azu-red/pitbox-app) (`~/pitbox-app` on the owner's machine) is the owner's parts and service tracker, where the odometer readings end up (roadmap.md, phase 8).
- It is a separate repo with its own agent rules. You may read all of it. From a session in this repo you may change only its docs about this project, so the two sides stay in step without a round trip through the owner:
  - the "Pitbox Tap, the sister project" section of its AGENTS.md;
  - its `docs/roadmap.md` entry "Odometer readings from Pitbox Tap", and its README's Related section;
  - its `.gitignore` and `.gitattributes`, to keep the two repos' conventions alike.
  
  Never its code, templates, migrations, tests, CI or other docs. Its own session may be working there: run `git status` in it first and leave any file with uncommitted changes alone. Commit there separately, only the files you changed (`git commit -- <paths>`), in its commit format; never push or tag (a push to its `master` deploys to the real data). Tell the owner the commit.
- Its agents may likewise change this repo's docs about pitbox-app: this section, roadmap.md phase 8, and the README and decisions.md lines that mention pitbox-app, plus `.gitignore` and `.gitattributes`. Write down here what pitbox-app needs from this side, in roadmap.md, phase 8.
- It runs on the owner's home server, reached on the home network or over the VPN, never directly from the internet: no login and no JSON API yet. Its endpoint for the companion is specified and built there.
- Its own facts (odometer rules, units, VIN) are summed up in roadmap.md, phase 8. Check them against its code before relying on them, as they may have changed.
- Keep the two repos' conventions alike (agent rules, commits, CI, releases). pitbox-app's AGENTS.md has the matching section about this repo.
