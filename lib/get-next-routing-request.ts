import { applyDrcTolerances } from "./apply-drc-tolerances"
import type { Obstacle, SimpleRouteJson, Trace } from "./types"

/** The request after `input`: its first pending request under that request's
 * DRC tolerances, on the board `ownTraces` leave, with `keepouts` added to its
 * obstacles. */
export function getNextRoutingRequest(
  input: SimpleRouteJson,
  params: { ownTraces: Trace[]; keepouts: Obstacle[] },
): SimpleRouteJson {
  const [next, ...later] = input.pendingRoutingAccess ?? []
  if (!next) throw Error("The request lists no later routing request")
  return {
    ...applyDrcTolerances(input, next.drcTolerances),
    connections: next.connections,
    buses: next.buses,
    differentialPairs: next.differentialPairs,
    obstacles: [...input.obstacles, ...params.keepouts],
    traces: [...(input.traces ?? []), ...params.ownTraces],
    pendingRoutingAccess: later,
    plannedRoute: undefined,
  }
}
