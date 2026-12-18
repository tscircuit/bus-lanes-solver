import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import type { BgaEscapeRoutingSolverInput } from "@tscircuit/bga-escape-routing-solver"
import { prepareNativeBgaSignals } from "./prepare-native-bga-signals"
import { cleanBgaWireRuns, splitBgaCarrier } from "./clean-native-bga-traces"
import { fixedCopper } from "./vector-scene"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import { finishSurfaceTiming } from "./finish-surface-timing"
import { joinSignalEscapes } from "./join-signal-escapes"
import type { FlexibleSignalState } from "./flexible-signal-state"
import type { CompletedGeneratedSurfaceCarriers } from "./finish-generated-surface-carriers"
import type { SimpleRouteJson, SolverOptions, Trace } from "./types"

/** Reuse the existing multilayer router for untimed native signals around accepted copper. */
export function* routeNativeBgaSignals({
  native,
  previous,
  options,
  terminalRouting = "start_on_pad",
}: {
  native: SimpleRouteJson
  previous?: FlexibleSignalState
  options: SolverOptions
  terminalRouting?: BgaEscapeRoutingSolverInput["terminalRouting"]
}): Generator<void, CompletedGeneratedSurfaceCarriers | null> {
  if (native.layerCount < 4) return null
  previous ??= {
    native,
    pending: native,
    retained: [],
    traces: [],
    escapes: [],
  }
  const prepared = prepareNativeBgaSignals({
    native,
    previous,
    terminalRouting,
  })
  if (!prepared) return null
  const { solver, planningInput, fixed, completed, currentNames } = prepared
  const physical = getCopperLayerNames(native.layerCount)
  while (!solver.solved && !solver.failed) {
    solver.step()
    yield
  }
  if (!solver.solved) return null
  const routed: Trace[] = solver.getOutput().map((trace) => ({
    ...trace,
    route: trace.route.map((point) => {
      if (point.route_type !== "via") return point
      return { ...point, layers: point.layers ?? physical }
    }),
  }))
  for (const [index, trace] of routed.entries()) {
    const copper = fixedCopper({
      ...native,
      traces: [...(native.traces ?? []), ...fixed, ...routed],
    })
    const cleaned = yield* cleanBgaWireRuns({
      input: planningInput,
      trace,
      copper,
    })
    if (!cleaned) return null
    routed[index] = cleaned
  }
  if (
    routed.some(
      (trace) =>
        !joinedSignalGeometryIsValid({
          input: planningInput,
          trace,
          smoothTuning: options.smoothTuning,
        }),
    )
  )
    return null
  const privateRoutes = routed.filter(
    (trace) => !currentNames.has(trace.connection_name!),
  )
  const cleanupInput = {
    ...native,
    traces: [...(native.traces ?? []), ...privateRoutes],
  }
  const split = routed
    .filter((trace) => currentNames.has(trace.connection_name!))
    .map(splitBgaCarrier)
  if (split.some((piece) => !piece)) return null
  const carriers = split.map((piece) => piece!.carrier)
  const escapes = [
    ...previous.escapes,
    ...split.flatMap((piece) => piece!.escapes),
  ]
  const finished = yield* finishSurfaceTiming(
    {
      native: cleanupInput,
      pending: cleanupInput,
      retained: completed,
      traces: carriers,
      escapes,
    },
    options,
    { preserveTiming: true },
  )
  if (!finished) return null
  const finishedCarriers = [...finished.retained, ...finished.traces]
  const traces = finishedCarriers.map((carrier) =>
    joinSignalEscapes(
      carrier,
      finished.escapes.filter(
        (escape) => escape.connection_name === carrier.connection_name,
      ),
    ),
  )
  if (
    traces.some(
      (trace) =>
        !joinedSignalGeometryIsValid({
          input: native,
          trace,
          smoothTuning: options.smoothTuning,
        }),
    )
  )
    return null
  return {
    pendingTraces: privateRoutes,
    input: {
      ...finished.pending,
      traces: finished.pending.traces?.filter(
        (trace) =>
          !privateRoutes.some(
            (reserved) => reserved.pcb_trace_id === trace.pcb_trace_id,
          ),
      ),
    },
    carriers: finishedCarriers,
    traces,
    escapes: finished.escapes,
  }
}
