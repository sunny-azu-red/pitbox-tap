/**
 * The default tscircuit autorouter (capacity-autorouter's
 * AutoroutingPipelineSolver9_PreloadedTraceGraph, the same version core
 * bundles), run with a minimum obstacle margin.
 *
 * Why: several of the router's internal stages fall back to a 0.1 mm
 * trace/via clearance instead of the board's minTraceToPadEdgeClearance, so
 * dense spots finish at ~0.09-0.12 mm even with the board set to 0.15 mm.
 * Those stages take max(their clearance, srj.defaultObstacleMargin), and core
 * exposes no prop for that field, so this wrapper sets it. It can also raise
 * the router's own clearance targets above the board's DRC limits, so the
 * finished copper clears DRC with margin (board props set both the router
 * targets and the DRC limits, so they cannot be raised there). The routing
 * input is otherwise unchanged.
 *
 * Use: <board autorouter={{ algorithmFn: marginAutorouter({ margin: 0.2 }) }} ...>
 */
import { AutoroutingPipelineSolver9_PreloadedTraceGraph as Solver } from "@tscircuit/capacity-autorouter"

type Handler = (event: any) => void

export type MarginOptions = {
  /** srj.defaultObstacleMargin (mm) */
  margin: number
  /** router-only targets (mm); each only ever raises the value core passes */
  traceToPad?: number
  viaToPad?: number
  traceToHole?: number
}

const atLeast = (v: number | undefined, min: number | undefined) => (min === undefined ? v : Math.max(v ?? 0, min))

export const marginAutorouter = (opts: MarginOptions) => async (simpleRouteJson: any) => {
  const handlers: Record<string, Handler[]> = { complete: [], error: [], progress: [] }
  const input = {
    ...simpleRouteJson,
    defaultObstacleMargin: atLeast(simpleRouteJson.defaultObstacleMargin, opts.margin),
    minTraceToPadEdgeClearance: atLeast(simpleRouteJson.minTraceToPadEdgeClearance, opts.traceToPad),
    minViaEdgeToPadEdgeClearance: atLeast(simpleRouteJson.minViaEdgeToPadEdgeClearance, opts.viaToPad),
    minTraceToHoleEdgeClearance: atLeast(simpleRouteJson.minTraceToHoleEdgeClearance, opts.traceToHole),
  }
  const solver = new Solver(input, {})
  return {
    solver,
    on(event: string, handler: Handler) {
      ;(handlers[event] ??= []).push(handler)
    },
    start() {
      setTimeout(() => {
        try {
          solver.solve()
          if (solver.failed) throw new Error(solver.error || "Routing failed")
          for (const h of handlers.complete) h({ type: "complete", traces: solver.getOutputSimplifiedPcbTraces() })
        } catch (error) {
          for (const h of handlers.error) h({ type: "error", error })
        }
      }, 0)
    },
    stop() {},
  }
}
