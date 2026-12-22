import { busLaneViolation } from "./bus-lane-violation"
import {
  carrierCompactionView,
  signalEnvelope,
} from "./carrier-compaction-view"
import { validateSurfaceTiming } from "./finish-surface-timing"
import { joinSignalEscapes } from "./join-signal-escapes"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import {
  IncompleteLengthTuningError,
  tuneSmoothLengths,
} from "./smooth-length-tuning"
import { surfaceBusShortcutCandidates } from "./surface-bus-shortcuts"
import { traceLength } from "./trace-length"
import type {
  ConnectionName,
  SimpleRouteJson,
  SolverOptions,
  Trace,
} from "./types"

function viaCount(trace: Trace): number {
  return trace.route.filter((point) => point.route_type === "via").length
}

/** After matching, the longest lane can still take a large detour around a
 * congested escape. Reopen just that lane against the final copper. Keep it
 * inside every existing length range so no neighbor needs retuning. */
export function* shortenMatchedDetour({
  input,
  traces,
  options,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  options: SolverOptions
}): Generator<void, Trace[]> {
  if (
    input.traces?.length ||
    !input.buses?.some((bus) => bus.maxLengthSkew !== undefined)
  )
    return traces
  if (input.connections.some((c) => c.pointsToConnect.length !== 2))
    return traces
  const lengths = new Map<ConnectionName, number>()
  for (const trace of traces) {
    if (!trace.connection_name || lengths.has(trace.connection_name))
      return traces
    lengths.set(trace.connection_name, traceLength(input, trace))
  }
  // Limit the extra search to one lane per board, independent of bus count.
  const [, candidate] = yield* surfaceBusShortcutCandidates(
    { native: input, pending: input, traces, retained: [], escapes: [] },
    { maxAttempts: 1, maxExpansions: 16_384 },
  )
  if (!candidate) return traces
  const index = candidate.traces.findIndex((t, i) => t !== traces[i])
  if (index < 0) return traces
  const original = traces[index]
  const name = original.connection_name!
  const shortcut = {
    ...joinSignalEscapes(candidate.traces[index], candidate.escapes),
    pcb_trace_id: original.pcb_trace_id,
  }
  if (viaCount(shortcut) !== viaCount(original)) return traces
  const view = carrierCompactionView({
    input,
    traces: traces.with(index, shortcut),
    preserveEscapes: true,
  })
  if (!view) return traces
  const targets = new Map(lengths)
  targets.set(name, traceLength(input, shortcut))
  for (const bus of input.buses) {
    if (bus.maxLengthSkew === undefined || !bus.connectionNames.includes(name))
      continue
    const members = bus.connectionNames.map((n) => lengths.get(n) ?? Infinity)
    const floor = Math.min(...members)
    targets.set(name, Math.max(floor, bus.minLength ?? 0, targets.get(name)!))
  }
  if (targets.get(name)! >= lengths.get(name)! - input.minTraceWidth)
    return traces
  let carriers: Trace[]
  try {
    carriers = tuneSmoothLengths(view.input, view.carriers, targets, {
      maxCandidates: 4096,
      keepPendingViaSites: true,
    })
  } catch (error) {
    if (error instanceof IncompleteLengthTuningError) return traces
    throw error
  }
  if (carriers.some((trace, i) => i !== index && trace !== view.carriers[i]))
    return traces
  const trace = view.join(carriers)[index]
  if (traceLength(input, trace) >= lengths.get(name)! - input.minTraceWidth)
    return traces
  if (!joinedSignalGeometryIsValid({ input, trace, smoothTuning: true }))
    return traces
  const result = traces.with(index, trace)
  if (
    signalEnvelope(result).areaMm2 > signalEnvelope(traces).areaMm2 + 1e-8 ||
    busLaneViolation(input, result)
  )
    return traces
  const valid = yield* validateSurfaceTiming({
    input: view.input,
    traces: carriers,
    options,
  })
  return valid ? result : traces
}
