import { balanceChannelBends } from "./balance-channel-bends"
import { busLaneViolation } from "./bus-lane-violation"
import {
  carrierCompactionView,
  signalEnvelope,
} from "./carrier-compaction-view"
import { exteriorPairSpacingReports } from "./exterior-pair-spacing"
import { validateSurfaceTiming } from "./finish-surface-timing"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import { traceLength } from "./trace-length"
import { hasSharedPairNets } from "./has-shared-pair-nets"
import { pairCouplingReports } from "./pair-coupling"
import { fixedCopper, routeCopper } from "./vector-scene"
import type { SimpleRouteJson, SolverOptions, Trace } from "./types"

/** Spend available package clearance on residual pair skew without adding a
 * bend or moving the shared run. Validate the final bank once, after compaction. */
export function* balancePairApproaches({
  input,
  traces,
  options,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  options: SolverOptions
}): Generator<void, Trace[]> {
  const pairs = input.differentialPairs?.filter(
    (p) => p.maxUncoupledLength !== undefined,
  )
  if (!pairs?.length || input.traces?.length || hasSharedPairNets(input))
    return traces
  const byName = new Map(traces.map((t) => [t.connection_name, t]))
  if (byName.size !== traces.length) return traces
  const copper = fixedCopper({ ...input, traces })
  const connections = new Map(input.connections.map((c) => [c.name, c]))
  let result = traces
  for (const pair of pairs) {
    const [a, b] = pair.connectionNames.map((name) => byName.get(name))
    if (!a?.coupledSection || !b?.coupledSection) continue
    const delta = traceLength(input, a) - traceLength(input, b)
    if (Math.abs(delta) < 1e-7) continue
    const [shorter, reference] = delta < 0 ? [a, b] : [b, a]
    const connection = connections.get(shorter.connection_name!)
    if (connection?.pointsToConnect.length !== 2) continue
    const route = balanceChannelBends({
      input,
      connection,
      route: shorter.route,
      reference,
      approach: shorter,
      copper,
    })
    if (route === shorter.route) continue
    const trace = { ...shorter, route }
    if (
      Math.abs(traceLength(input, trace) - traceLength(input, reference)) > 1e-7
    )
      continue
    if (
      !joinedSignalGeometryIsValid({
        input,
        trace,
        smoothTuning: options.smoothTuning,
      })
    )
      continue
    const local = { ...input, differentialPairs: [pair] }
    const next = result.map((t) => (t === shorter ? trace : t))
    if (!pairCouplingReports(local, next)[0].matched) continue
    if (!exteriorPairSpacingReports(local, next)[0].matched) continue
    copper.push(...routeCopper(trace))
    byName.set(trace.connection_name, trace)
    result = next
    yield
  }
  if (result === traces || busLaneViolation(input, result)) return traces
  if (signalEnvelope(result).areaMm2 > signalEnvelope(traces).areaMm2 + 1e-8)
    return traces
  const view = carrierCompactionView({
    input,
    traces: result,
    preserveEscapes: true,
  })
  if (!view) return traces
  const valid = yield* validateSurfaceTiming({
    input: view.input,
    traces: view.carriers,
    options,
  })
  return valid ? result : traces
}
