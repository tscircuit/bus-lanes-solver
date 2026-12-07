import { applyDrcTolerances } from "./apply-drc-tolerances"
import type {
  LaterRoutingRequest,
  Obstacle,
  SimpleRouteJson,
  Trace,
} from "./types"

/** The input of `laterRoutingRequest`, the request after `input`: its
 * connections and buses under its own DRC tolerances, on the board
 * `ownTraces` leave, with `keepouts` added to its obstacles. */
export function getNextRoutingRequest(
  input: SimpleRouteJson,
  params: {
    laterRoutingRequest: LaterRoutingRequest
    ownTraces: Trace[]
    keepouts: Obstacle[]
  },
): SimpleRouteJson {
  const { laterRoutingRequest, ownTraces, keepouts } = params
  return {
    ...applyDrcTolerances(input, laterRoutingRequest.drcTolerances),
    connections: laterRoutingRequest.connections,
    buses: laterRoutingRequest.buses,
    differentialPairs: undefined,
    obstacles: [...input.obstacles, ...keepouts],
    traces: [...(input.traces ?? []), ...ownTraces],
  }
}
