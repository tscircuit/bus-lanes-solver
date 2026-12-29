import {
  type FlexibleSignalState,
  joinedSignalTraces,
  replaceSignalCarrier,
} from "./flexible-signal-state"
import { joinSignalEscapes } from "./join-signal-escapes"
import { signalWidth } from "./repair-bus-dogbones"
import { retargetGeneratedEscape } from "./retarget-generated-escape"
import { busLengthReports, maximumCarrierLength } from "./route-lengths"
import { routeOnPadLayer } from "./route-on-pad-layer"
import { traceLength } from "./trace-length"
import type { ConnectionName, SimpleRouteJson, Trace } from "./types"

interface SpanTarget {
  name: ConnectionName
  length: number
  limit: number
  tolerance: number
}

// A longer via can use spare matching length. Never raise the longest
// member of any owning bus, even when a lane belongs to several groups.
function spanTargets({
  input,
  joined,
}: {
  input: SimpleRouteJson
  joined: Trace[]
}): SpanTarget[] {
  const targets = new Map<ConnectionName, SpanTarget>()
  const protectedNames = new Set(
    input.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  for (const bus of input.buses ?? []) {
    for (const name of bus.referenceConnectionNames ?? [])
      protectedNames.add(name)
    if (
      bus.preferredLayer ||
      bus.preferredLayers?.length ||
      bus.lengthMatchingPaths?.length
    ) {
      for (const name of bus.connectionNames) protectedNames.add(name)
    }
  }
  for (const report of busLengthReports(input, joined)) {
    const longest = report.lengths.reduce(
      (max, member) => Math.max(max, member.totalLengthMm ?? 0),
      0,
    )
    for (const member of report.lengths) {
      const { name, carrierLengthMm, fixedLengthMm } = member
      if (protectedNames.has(name) || carrierLengthMm === null) continue
      const previous = targets.get(name)
      targets.set(name, {
        name,
        length: carrierLengthMm,
        limit: Math.min(previous?.limit ?? Infinity, longest - fixedLengthMm),
        tolerance: Math.min(
          previous?.tolerance ?? Infinity,
          report.toleranceMm ?? Infinity,
        ),
      })
    }
  }
  // Give the smallest timing windows first access to free surface channels.
  return [...targets.values()].sort(
    (a, b) => a.tolerance - b.tolerance || a.length - b.length,
  )
}

/** Each approach must end on a single plated barrel, with no wire
 * beyond the drill that would also have to change layers. */
function farSurface(escape: Trace): string | undefined {
  const via = escape.route.at(-2)
  const end = escape.route.at(-1)
  if (via?.route_type !== "via" || end?.route_type !== "wire") return
  if (via.x !== end.x || via.y !== end.y || via.to_layer !== end.layer) return
  if (escape.route.some((p) => p !== via && p.route_type === "via")) return
  if (via.from_layer !== "top" && via.from_layer !== "bottom") return
  const layer = via.from_layer === "top" ? "bottom" : "top"
  if (via.layers?.includes(layer)) return layer
}

/** Use the far ends of existing through holes when doing so takes up
 * spare matching length. The drills and pad approaches stay in place. */
export function* useThroughViaSpan(
  state: FlexibleSignalState,
): Generator<void, FlexibleSignalState> {
  const { native } = state
  if (!native.layerDepths || native.layerCount < 3) return state
  const joined = joinedSignalTraces(state)
  const targets = spanTargets({ input: native, joined })
  const byName = new Map(native.connections.map((c) => [c.name, c]))
  const owned = Map.groupBy(state.escapes, (e) => e.connection_name)

  for (const { name, length, limit } of targets) {
    const connection = byName.get(name)
    if (
      connection?.pointsToConnect.length !== 2 ||
      connection.parentConnectionName
    )
      continue
    const old = state.traces.find((t) => t.connection_name === name)
    const ends = owned.get(name)
    if (!old || old.coupledSection || ends?.length !== 2) continue
    const layer = farSurface(ends[0])
    if (!layer || farSurface(ends[1]) !== layer) continue
    const start = old.route[0]
    const end = old.route.at(-1)
    if (start?.route_type !== "wire" || end?.route_type !== "wire") continue
    if (!start.layer.startsWith("inner")) continue
    const width = signalWidth(native, connection)
    const uniform = old.route.every(
      (p) =>
        p.route_type === "wire" && p.layer === start.layer && p.width === width,
    )
    if (!uniform) continue

    const moved = ends.map((t) => retargetGeneratedEscape(t, layer))
    const budget = Math.min(limit, maximumCarrierLength(native, name))
    const maxLength =
      budget - traceLength(native, moved[0]) - traceLength(native, moved[1])
    if (maxLength < Math.hypot(start.x - end.x, start.y - end.y)) continue
    const fixed = joined.filter((trace) => trace.connection_name !== name)
    const pointsToConnect = [
      { ...start, layer },
      { ...end, layer },
    ]
    const path = yield* routeOnPadLayer({
      input: { ...native, traces: [...(native.traces ?? []), ...fixed] },
      connection: { ...connection, pointsToConnect },
      maxLength,
    })
    if (!path) continue
    const carrier = {
      ...old,
      curvedSegments: undefined,
      route: path.carrier.route,
    }
    const next = joinSignalEscapes(carrier, moved)
    const total = traceLength(native, next)
    if (total < length || total > budget + 1e-8) continue
    const index = joined.findIndex((t) => t.connection_name === name)
    joined[index] = next
    state = replaceSignalCarrier({ state, carrier, approaches: moved })
  }
  return state
}
