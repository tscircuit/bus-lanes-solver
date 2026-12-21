import { routeConnectionTrees as routeTrees } from "@tscircuit/solver-utils/connection-tree-routing"
import { supportsConnectionTreeRouting } from "@tscircuit/solver-utils/connection-tree-routing/internals"
import { getConnectionCopperOwners } from "../get-connection-copper-owners"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import {
  type BusLanesPipelineOptions,
  BusLanesPipelineSolver,
} from "../bus-lanes-pipeline-solver"
import { joinedSignalGeometryIsValid } from "../joined-signal-geometry"
import { signalWidth } from "../repair-bus-dogbones"
import { hasLengthConstraints } from "../route-lengths"
import type { SimpleRouteJson, Trace } from "../types"

export function supportsGrid(
  input: SimpleRouteJson,
  searchBounds = input.bounds,
): boolean {
  if (
    input.pendingRoutingAccess?.length ||
    input.allowedLayers ||
    hasLengthConstraints(input) ||
    input.buses?.some(
      (bus) => bus.allowedLayers || bus.preferredLayer || bus.preferredLayers,
    )
  )
    return false
  return supportsConnectionTreeRouting(input, {
    searchBounds,
    getTraceWidth: (connection) => signalWidth(input, connection),
  })
}

export function validateBoardBranches(
  input: SimpleRouteJson,
  traces: Trace[],
): boolean {
  return (
    traces.every((trace) => joinedSignalGeometryIsValid({ input, trace })) &&
    validateBranchCopper(input, traces)
  )
}

function validateBranchCopper(
  input: SimpleRouteJson,
  traces: Trace[],
): boolean {
  const inputSrj = {
    ...input,
    obstacles: input.obstacles.map((pad) => ({
      ...pad,
      type: "rect" as const,
    })),
    traces: [],
  }
  const copper = traces.map((trace) => {
    if (!trace.connection_name) throw Error("Missing branch owner")
    return { ...trace, connection_name: trace.connection_name }
  })
  const options = { inputSrj, routedSrj: { ...inputSrj, traces: copper } }
  const connections = validateOriginalEndpointConnectivity(options)
  if (
    !connections.valid ||
    connections.connectedConnectionCount !== input.connections.length
  )
    return false
  return validateRoutedCopperDrc({
    ...options,
    clearance: input.defaultObstacleMargin!,
  }).valid
}

// Independent two-terminal banks share the board with unrelated multi-drop
// nets. Route and lock the banks together, then negotiate only the branches.
export function* routeBoardBranches(
  input: SimpleRouteJson,
  options: BusLanesPipelineOptions,
): Generator<void, Trace[] | null> {
  if (
    options.fanout === "none" ||
    options.goal === "connectivity" ||
    input.traces?.length ||
    !input.buses?.length ||
    !supportsGrid(input)
  )
    return null
  const members = new Set(input.buses?.flatMap((bus) => bus.connectionNames))
  const connections = input.connections.filter((c) => members.has(c.name))
  if (
    !connections.length ||
    connections.length !== members.size ||
    connections.some((c) => c.pointsToConnect.length !== 2)
  )
    return null
  const solver = new BusLanesPipelineSolver({ ...input, connections }, options)
  while (!solver.solved && !solver.failed) {
    solver.step()
    yield
  }
  if (!solver.solved) return null
  const routing = routeConnectionTrees({ input, fixedTraces: solver.traces })
  if (!routing) return null
  return yield* routing
}

/** Route the open branches of each net. A supplied pad-to-pad trace is an
 * existing edge of the tree, including when a different branch owns the net. */
export function routeConnectionTrees({
  input,
  fixedTraces,
}: {
  input: SimpleRouteJson
  fixedTraces: Trace[]
}): Generator<void, Trace[] | null> | undefined {
  if (!supportsGrid(input)) return
  return routeTrees({
    input,
    fixedTraces,
    preservePackageAccess: !input.buses?.length,
    getTraceWidth: (connection) => signalWidth(input, connection),
    getCopperOwners: (connection) =>
      getConnectionCopperOwners({ input, connection }),
    validateRoutes: (traces) => validateBranchCopper(input, traces),
  })
}
