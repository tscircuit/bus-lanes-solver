import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import { optimizeRouteViasSteps } from "./optimize-route-vias"
import { generatedTraceTerminalViasAreClear } from "./terminal-via-clearance"
import type { Connection, SimpleRouteJson, Trace } from "./types"

/** Work on a private proposal. Keep the cost of the full-board audit independent
 * of the number of edits, and publish nothing unless the whole result passes. */
export function* optimizePipelineVias(
  input: SimpleRouteJson,
  signals: Trace[],
  fixedConnections: Connection[] = [],
): Generator<void, Trace[]> {
  const fixed = input.traces ?? []
  const copper = [...fixed, ...signals]
  const proposal = yield* optimizeRouteViasSteps(
    { ...input, traces: copper },
    {
      // Bound optional cleanup independently of the main routing budget.
      maxIterations: 256,
      maxCandidates: 32,
      searchPadding: 2.5,
      // Keep each routed signal compact even when another net got shorter.
      lengthBudget: "span",
      validate: (traces) =>
        traces.every(
          (trace, i) =>
            trace === copper[i] ||
            (i >= fixed.length &&
              joinedSignalGeometryIsValid({ input, trace }) &&
              generatedTraceTerminalViasAreClear(input, trace)),
        ),
    },
  )
  if (proposal.every((trace, i) => trace === copper[i])) return signals
  yield

  // Fixed fanouts are obstacles with owners, not signals we must finish.
  const routedSrj = { ...input, traces: proposal }
  if (
    !validateOriginalEndpointConnectivity({
      inputSrj: input,
      routedSrj,
    } as Parameters<typeof validateOriginalEndpointConnectivity>[0]).valid
  )
    return signals
  yield
  const connections = [...input.connections, ...fixedConnections]
  const drc = validateRoutedCopperDrc({
    inputSrj: { ...input, connections },
    routedSrj: { ...routedSrj, connections },
    clearance:
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075,
    allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
  } as Parameters<typeof validateRoutedCopperDrc>[0])
  return drc.valid ? proposal.slice(fixed.length) : signals
}
