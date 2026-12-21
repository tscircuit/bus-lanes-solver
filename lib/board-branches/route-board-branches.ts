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
import { BoardGrid, MAX_GRID_CELLS } from "./board-grid"
import { branchTraces } from "./branch-traces"
import { type BoardTrees, collectTrees, spanTree } from "./connection-trees"
import { reservePackageExits } from "./reserve-package-exits"
import {
  blockedPackages,
  needsFinerEscapes,
  reserveForcedExits,
} from "./forced-grid-exits"
import { escapeInnerPads } from "./grid-escapes"
import {
  negotiateBranches,
  reserveFixed,
  shortenBranches,
} from "./negotiate-branches"
import { shortenBranchBends } from "./shorten-branch-bends"

export function supportsGrid(
  input: SimpleRouteJson,
  searchBounds = input.bounds,
): boolean {
  const {
    bounds,
    outline,
    minTraceWidth: step,
    defaultObstacleMargin: margin,
  } = input
  if (input.layerCount !== 2 || input.pendingRoutingAccess?.length) return false
  if (
    input.allowedLayers ||
    input.differentialPairs?.length ||
    hasLengthConstraints(input)
  )
    return false
  if (
    !margin ||
    !input.minViaPadDiameter ||
    !(step > 0) ||
    margin < step / 2 ||
    input.minViaPadDiameter + margin > 32 * step
  )
    return false
  if (
    input.buses?.some(
      (bus) => bus.allowedLayers || bus.preferredLayer || bus.preferredLayers,
    )
  )
    return false
  if (
    input.connections.some(
      (c) => !c.pointsToConnect.length || signalWidth(input, c) !== step,
    )
  )
    return false
  if (
    [input.minTraceToPadEdgeClearance, input.minViaEdgeToPadEdgeClearance].some(
      (gap) => gap !== undefined && gap > margin,
    )
  )
    return false
  if (
    input.obstacles.some(
      (p) =>
        (p.type !== "rect" && p.type !== "oval") ||
        ((p.type === "oval" || p.shape === "circle") && p.width !== p.height) ||
        (p.shape !== undefined && p.shape !== "circle") ||
        (p.ccwRotationDegrees ?? 0) % 90 !== 0,
    )
  )
    return false
  const { minX, maxX, minY, maxY } = bounds
  if (
    input.connections.some((c) =>
      c.pointsToConnect.some(
        (p) =>
          p.layer !== "top" ||
          p.x < minX ||
          p.x > maxX ||
          p.y < minY ||
          p.y > maxY,
      ),
    )
  )
    return false
  if (
    outline &&
    (outline.length !== 4 ||
      outline.some(
        (p) => (p.x !== minX && p.x !== maxX) || (p.y !== minY && p.y !== maxY),
      ))
  )
    return false
  // Bound the dense search workspace before allocating the three planes.
  const cells =
    (Math.ceil((searchBounds.maxX - searchBounds.minX) / step) + 1) *
    (Math.ceil((searchBounds.maxY - searchBounds.minY) / step) + 1)
  return cells > 0 && cells <= MAX_GRID_CELLS
}

export function validateBoardBranches(
  input: SimpleRouteJson,
  traces: Trace[],
): boolean {
  if (traces.some((trace) => !joinedSignalGeometryIsValid({ input, trace })))
    return false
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
  const remaining = new Set(
    input.connections
      .filter((c) => c.pointsToConnect.length === 2)
      .map((c) => c.name),
  )
  for (const trace of fixedTraces) {
    if (!trace.connection_name || !remaining.delete(trace.connection_name))
      return
  }
  const grid = new BoardGrid(input)
  const board = collectTrees(grid, fixedTraces.slice())
  if (!board) return
  return routeBranches(grid, board)
}

function* routeBranches(
  grid: BoardGrid,
  board: BoardTrees,
): Generator<void, Trace[] | null> {
  const { input } = grid
  grid.reset(board.padOwners, false)
  reserveFixed(grid, board)
  if (!input.buses?.length && needsFinerEscapes(grid, board)) {
    grid = new BoardGrid(input, { subdivide: true })
    const finer = collectTrees(grid, board.fixed)
    if (!finer) return null
    board = finer
    grid.exactWireGap = true
    grid.relaxedPads = true
    grid.reset(board.padOwners, true)
    reserveFixed(grid, board)
    reserveForcedExits(grid, board)
  }
  if (!input.buses?.length && !BoardGrid.canSubdivide(input)) {
    for (const componentId of blockedPackages(grid, board)) {
      if (yield* reservePackageExits({ grid, board, componentId }))
        grid.exactWireGap = true
    }
  }
  const hasEscapes = !grid.exactWireGap && escapeInnerPads(grid, board)
  board.trees = board.trees.filter((tree) => tree.terminals.size > 1)
  for (const tree of board.trees) spanTree(tree, grid)
  board.trees.sort((a, b) => b.branches.length - a.branches.length)
  const search = yield* negotiateBranches({ grid, board, hasEscapes })
  if (!search) return null
  const routed = branchTraces(grid, board)
  yield* shortenBranches(search, board)
  const shorter = branchTraces(grid, board)
  if (shorter && grid.exactWireGap)
    shortenBranchBends({
      input,
      traces: shorter,
      fixedCount: board.fixed.length,
      treeByName: board.treeByName,
    })
  if (shorter && validateBoardBranches(input, shorter)) return shorter
  if (routed && validateBoardBranches(input, routed)) return routed
  return null
}
