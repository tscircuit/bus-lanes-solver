import type { BusLanesPipelineOptions } from "./bus-lanes-pipeline-solver"
import type { RoutingRequestKey, SimpleRouteJson } from "./types"

const requestCollections = new Set([
  "obstacles",
  "traces",
  "connections",
  "buses",
  "differentialPairs",
])

/** Identifies a routing problem: its rules, pads, supplied copper, the
 * connections to route, the requests still to come and the solver options.
 * Two requests with the same key have the same routes.
 *
 * Supplied traces count by geometry alone, so labels a caller adds to them
 * (ids, `isFixed`) do not change the key. Rules count by name and value, in
 * whatever order the caller set them. A route already planned for the request
 * and the time budget are not part of the problem. */
export function getRoutingRequestKey(
  input: SimpleRouteJson,
  options: BusLanesPipelineOptions,
): RoutingRequestKey {
  const suppliedRoutes = (input.traces ?? [])
    .map((trace) => JSON.stringify(trace.route))
    .sort()
  const rules = Object.entries(input)
    .filter(
      ([name, rule]) => rule !== undefined && !requestCollections.has(name),
    )
    .sort(([nameA], [nameB]) => (nameA < nameB ? -1 : 1))
  return JSON.stringify([
    rules,
    input.obstacles,
    suppliedRoutes,
    input.connections,
    input.buses ?? [],
    input.differentialPairs ?? [],
    options.laterRoutingRequests ?? [],
    {
      ...options,
      laterRoutingRequests: undefined,
      plannedRoute: undefined,
      maxRoutingTimeMs: undefined,
    },
  ])
}
