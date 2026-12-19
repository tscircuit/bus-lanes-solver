import type { Trace } from "../types"
import { ownsCompleteRoute } from "./owns-complete-route"
import type { Board } from "./types"

export function getEligibleRoutes(
  input: Board & { traces: readonly Trace[] },
  protectedConnectionNames: readonly string[] = [],
) {
  const protectedNames = new Set([
    ...protectedConnectionNames,
    ...(input.differentialPairs?.flatMap((pair) => pair.connectionNames) ?? []),
    ...(input.buses?.flatMap((bus) => [
      ...bus.connectionNames,
      ...(bus.referenceConnectionNames ?? []),
      ...(bus.lengthMatchingPaths?.map((path) => path.connectionName) ?? []),
    ]) ?? []),
  ])
  return input.connections
    .flatMap((connection) => {
      if (
        connection.pointsToConnect.length !== 2 ||
        protectedNames.has(connection.name)
      )
        return []
      const owned = input.traces.flatMap((trace, index) =>
        trace.connection_name === connection.name ||
        trace.source_trace_id ===
          (connection.source_trace_id ?? connection.name)
          ? [{ trace, index }]
          : [],
      )
      if (owned.length !== 1) return []
      const [{ trace, index }] = owned
      if (
        trace.isFixed ||
        trace.curvedSegments?.length ||
        trace.coupledSection ||
        !ownsCompleteRoute(trace, connection)
      )
        return []
      const vias = trace.route.filter(
        (point) => point.route_type === "via",
      ).length
      return vias >= 2 ? [{ connection, index, vias }] : []
    })
    .sort((a, b) => b.vias - a.vias || a.index - b.index)
}
