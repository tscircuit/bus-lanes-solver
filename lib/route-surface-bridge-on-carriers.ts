import { getPendingBranchApproaches } from "./pending-via-sites"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import { CopperConflictIndex } from "./copper-conflict-index"
import { generatedEscapeHolesConflict } from "./expanded-signal-sites"
import { distance, length } from "./geometry"
import { joinSignalEscapes } from "./join-signal-escapes"
import {
  routeSurfaceBridge,
  surfaceBridgeEligible,
  surfaceCarrierLayers,
  type SurfaceBridgeOptions,
  type SurfaceBridgeRoute,
} from "./route-surface-bridge"
import type { Connection, SimpleRouteJson } from "./types"
import { fixedCopper } from "./vector-scene"

/** Search the permitted carrier choices without changing the native request. */
export function* routeSurfaceBridgeOnCarriers({
  input,
  connection,
  options,
}: {
  input: SimpleRouteJson
  connection: Connection
  options: SurfaceBridgeOptions
}): Generator<void, SurfaceBridgeRoute | null> {
  const native = connection.pointsToConnect[0].layer
  let carriers = surfaceCarrierLayers({ input, connection })
  // Preserve the existing configured search, including native-only bus paths.
  if (surfaceBridgeEligible(input, connection))
    carriers = input.allowedLayers!.filter((layer) => layer !== native)
  const conflicts = new CopperConflictIndex()
  const owners = getConnectionCopperOwners({ input, connection })
  const soft = [
    ...(options.softTraces ?? []),
    ...getPendingBranchApproaches(input).filter(
      (trace) =>
        !owners.has(trace.connection_name!) &&
        !owners.has(trace.source_trace_id!),
    ),
  ]
  options = { ...options, softTraces: soft }
  const softCopper = soft.map((trace) =>
    fixedCopper({ ...input, obstacles: [], traces: [trace] }),
  )
  const clearance =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  let best: SurfaceBridgeRoute | null = null
  let bestConflicts = Infinity
  let bestLength = Infinity
  for (const carrier of carriers) {
    let allowedLayers = [native, carrier]
    if (/^inner\d+$/.test(carrier)) allowedLayers = [carrier]
    let history = options.history
    if (history?.layerNames) {
      history = {
        ...history,
        layerNames: [native, carrier],
        values: [
          history.values[history.layerNames.indexOf(native)],
          history.values[history.layerNames.indexOf(carrier)],
        ],
      }
    }
    const candidate = yield* routeSurfaceBridge(
      { ...input, allowedLayers },
      connection,
      { ...options, history },
    )
    if (!candidate) continue
    if (carriers.length === 1) return candidate
    const joined = joinSignalEscapes(candidate.carrier, candidate.escapes)
    const copper = fixedCopper({ ...input, obstacles: [], traces: [joined] })
    let count = 0
    for (let index = 0; index < soft.length; index++) {
      if (
        conflicts.firstConflict(copper, softCopper[index], clearance - 1e-8) ||
        generatedEscapeHolesConflict(input, [joined], [soft[index]])
      )
        count++
    }
    const routeLength = length(joined.route)
    if (
      count < bestConflicts ||
      (count === bestConflicts && routeLength < bestLength)
    ) {
      best = candidate
      bestConflicts = count
      bestLength = routeLength
    }
    if (
      !count &&
      routeLength <=
        distance(connection.pointsToConnect[0], connection.pointsToConnect[1]) +
          1e-8
    )
      return candidate
  }
  return best
}
