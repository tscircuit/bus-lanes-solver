import { pairedPadLaunches, routePadLaunches } from "./paired-pad-launches"
import { BusLanesPipelineSolver } from "./bus-lanes-pipeline-solver"
import type { SimpleRouteJson, Trace, Point, ConnectionName } from "./types"

export type PairPaths = (Trace & { connection_name: ConnectionName })[]

/** Reserve the paired corridors before negotiating individual data signals.
 * Unpaired requests still participate in the final length windows. */
export function* routeCoupledCarriers(
  input: SimpleRouteJson,
  protectedSites: Point[],
): Generator<string, PairPaths> {
  if (!input.differentialPairs?.length) return []
  if (protectedSites.length && !input.minViaPadDiameter) {
    throw Error("Reserving drill sites requires the via pad diameter")
  }
  const rails = new Set(
    input.differentialPairs.flatMap((pair) => pair.connectionNames),
  )
  const pairs = {
    ...input,
    obstacles: [
      ...input.obstacles,
      ...protectedSites.map((center) => ({
        type: "rect" as const,
        shape: "circle" as const,
        center,
        width: input.minViaPadDiameter!,
        height: input.minViaPadDiameter!,
        layers: [
          "top",
          ...Array.from(
            { length: input.layerCount - 2 },
            (_, i) => "inner" + (i + 1),
          ),
          "bottom",
        ],
        connectedTo: [],
      })),
    ],
    buses: input.buses
      ?.map((b) => ({
        ...b,
        connectionNames: b.connectionNames.filter((c) => rails.has(c)),
        lengthMatchingPaths: b.lengthMatchingPaths?.filter((p) =>
          rails.has(p.connectionName),
        ),
      }))
      .filter((b) => b.connectionNames.length > 1),
    connections: input.connections.filter((c) => rails.has(c.name)),
  }
  const launches = pairedPadLaunches(pairs)
  if (launches) {
    const paths = yield* routePadLaunches({
      input: { ...input, obstacles: pairs.obstacles },
      launches,
    })
    if (paths) return paths
  }
  const solver = new BusLanesPipelineSolver(pairs)
  while (!solver.solved && !solver.failed) {
    solver.step()
    yield solver.phase
  }
  if (!solver.solved) throw Error(solver.error ?? "Pair routing failed")
  return solver.traces.map((trace) => {
    if (!trace.connection_name) throw Error("Missing pair connection")
    return { ...trace, connection_name: trace.connection_name }
  })
}
