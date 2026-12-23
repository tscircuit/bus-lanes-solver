import { pairedPadLaunches, routePadLaunches } from "./paired-pad-launches"
import { boardOutlineError } from "./board-outline"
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
  // Try the area around the pads first. Distant parts and board edges only
  // slow the search down, but a pair may still need the whole board.
  const nearPads = limitToPads(pairs)
  let solver = new BusLanesPipelineSolver(nearPads)
  yield* stepUntilDone(solver)
  if (!solver.solved && nearPads !== pairs) {
    solver = new BusLanesPipelineSolver(pairs)
    yield* stepUntilDone(solver)
  }
  if (!solver.solved) throw Error(solver.error ?? "Pair routing failed")
  return solver.traces.map((trace) => {
    if (!trace.connection_name) throw Error("Missing pair connection")
    return { ...trace, connection_name: trace.connection_name }
  })
}

function* stepUntilDone(solver: BusLanesPipelineSolver): Generator<string> {
  while (!solver.solved && !solver.failed) {
    solver.step()
    yield solver.phase
  }
}

type Bounds = SimpleRouteJson["bounds"]

/** Cut a board outline down to a rectangular window. Clearance checks visit
 * every edge of a notched outline, so distant notches are expensive. */
function clipOutline(outline: Point[], window: Bounds): Point[] {
  const sides = [
    { axis: "x" as const, limit: window.minX, inward: 1 },
    { axis: "x" as const, limit: window.maxX, inward: -1 },
    { axis: "y" as const, limit: window.minY, inward: 1 },
    { axis: "y" as const, limit: window.maxY, inward: -1 },
  ]
  let ring = outline
  for (const { axis, limit, inward } of sides)
    ring = ring.flatMap((point, i) => {
      const next = ring[(i + 1) % ring.length]
      const depth = (point[axis] - limit) * inward
      const nextDepth = (next[axis] - limit) * inward
      const kept = depth >= 0 ? [point] : []
      const crossesSide = depth >= 0 !== nextDepth >= 0
      if (!crossesSide) return kept
      const fraction = depth / (depth - nextDepth)
      const crossing = {
        x: point.x + (next.x - point.x) * fraction,
        y: point.y + (next.y - point.y) * fraction,
      }
      return [...kept, crossing]
    })
  return ring
}

/** Limit the board to the pads plus half their span on every side. Returns the
 * input itself when that is the whole board. */
function limitToPads(input: SimpleRouteJson): SimpleRouteJson {
  const pads = input.connections.flatMap((c) => c.pointsToConnect)
  const xs = pads.map((pad) => pad.x)
  const ys = pads.map((pad) => pad.y)
  const [minX, maxX] = [Math.min(...xs), Math.max(...xs)]
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)]
  const margin = Math.hypot(maxX - minX, maxY - minY) / 2
  const board = input.bounds
  const window = {
    minX: Math.max(minX - margin, board.minX),
    maxX: Math.min(maxX + margin, board.maxX),
    minY: Math.max(minY - margin, board.minY),
    maxY: Math.min(maxY + margin, board.maxY),
  }
  const isWholeBoard =
    window.minX === board.minX &&
    window.maxX === board.maxX &&
    window.minY === board.minY &&
    window.maxY === board.maxY
  if (isWholeBoard) return input
  const outline = input.outline && clipOutline(input.outline, window)
  // A notch can split the window into pieces that touch along its side.
  if (outline && boardOutlineError(outline)) return input
  const obstacles = input.obstacles.filter(({ center, width, height }) => {
    const reach = Math.hypot(width, height) / 2
    return (
      center.x + reach >= window.minX &&
      center.x - reach <= window.maxX &&
      center.y + reach >= window.minY &&
      center.y - reach <= window.maxY
    )
  })
  return { ...input, bounds: window, outline, obstacles }
}
