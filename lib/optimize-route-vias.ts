import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import {
  boundsIntersection,
  distance,
  getBoundsFromPoints,
} from "@tscircuit/math-utils"
import { chamferOrdinaryCorners } from "./chamfer-ordinary-corners"
import { surfaceBridgeGridStep } from "./route-surface-bridge"
import { type Copper, fixedCopper, VectorScene } from "./vector-scene"
import { getShortestVisibleConnector } from "./vector-visibility"
import { GridVisibilitySearch } from "./grid-visibility"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { nativeSignalGeometryIsValid } from "./native-signal-geometry"
import { routeAnglesAreConventional } from "./route-angle-validation"
import type {
  Connection,
  Point,
  SimpleRouteJson,
  Terminal,
  Trace,
  Via,
  Wire,
} from "./types"

export interface RouteViaOptimizationOptions<T extends Trace = Trace> {
  /** Audit the input and, if improved, the complete proposal. A failed
   * final audit discards all tentative edits. */
  validate: (traces: readonly T[]) => boolean
  /** Additional connection names whose routed copper must remain immutable. */
  protectedConnectionNames?: readonly string[]
  /** Maximum number of existing transitions considered in a single span. */
  maxViasPerSpan?: number
  /** Maximum number of replacement spans attempted across the board. */
  maxCandidates?: number
  /** Optional search padding in mm around each original span. */
  searchPadding?: number
  /** Requested spacing in mm for blocked spans. Defaults to half a trace
   * width for small searches and a full width for larger ones. */
  gridStep?: number
  /** Board-wide limit on span attempts plus grid search steps (default 512).
   * One step expands at most 500 frontier entries. Zero disables the search. */
  maxIterations?: number
}

type RoutePoint = Wire | Via
type Replacement = { start: number; end: number; retain?: number }
type Board = Omit<SimpleRouteJson, "traces">
type SearchBudget = { remaining: number }

// Limit each leg too, so a single blocked layer cannot starve the board.
const MAX_GRID_STEPS_PER_LEG = 32
const DENSE_GRID_CELLS = 65_536
const TARGET_GRID_CELLS = 262_144
const JOIN_TOLERANCE_MM = 1e-7

function spansToReplace(
  route: readonly RoutePoint[],
  maxVias: number,
): Replacement[] {
  const offsets = route.flatMap((point, index) =>
    point.route_type === "via" ? [index] : [],
  )
  const spans: Replacement[] = []
  // A longer detour can traverse an obstacle that makes each individual
  // return to the original layer necessary. Try those spans before local cuts.
  for (let count = Math.min(maxVias, offsets.length); count >= 2; count--) {
    for (let offset = 0; offset + count <= offsets.length; offset++) {
      const before = offsets[offset] - 1
      const after = offsets[offset + count - 1] + 1
      const outerStart = (offsets[offset - 1] ?? -1) + 1
      const outerEnd = (offsets[offset + count] ?? route.length) - 1
      if (outerStart > before || outerEnd < after) continue
      const anchors = [
        [outerStart, outerEnd],
        [before, after],
        [
          Math.floor((before + outerStart) / 2),
          Math.ceil((after + outerEnd) / 2),
        ],
      ] as const
      const seen = new Set<string>()
      for (const [start, end] of anchors) {
        const key = `${start}:${end}`
        if (seen.has(key)) continue
        seen.add(key)
        if (count % 2 === 0) {
          spans.push({ start, end })
        } else {
          // Between different endpoint layers at least one transition remains
          // necessary. Keep an already drilled site with the right direction.
          for (let index = offset; index < offset + count; index += 2) {
            spans.push({ start, end, retain: offsets[index] })
          }
        }
      }
    }
  }
  return spans
}

function rankReplacementSpans(
  route: readonly RoutePoint[],
  maxViasPerSpan: number,
  minTraceWidth: number,
): Replacement[] {
  const pathLengths = [0]
  const viaCounts = [0]
  for (let i = 1; i < route.length; i++) {
    pathLengths[i] = pathLengths[i - 1] + distance(route[i - 1], route[i])
    viaCounts[i] = viaCounts[i - 1] + Number(route[i].route_type === "via")
  }
  return spansToReplace(route, maxViasPerSpan)
    .map((span) => {
      const eliminated =
        viaCounts[span.end] -
        viaCounts[span.start] -
        Number(span.retain !== undefined)
      const length = pathLengths[span.end] - pathLengths[span.start]
      // A splice in the middle of a wire has to match its incoming heading.
      // Prefer terminal/via anchors and one planar solve over two around
      // a retained via. Break ties by transitions saved, then by length.
      const joins =
        Number(route[span.start - 1]?.route_type === "wire") +
        Number(route[span.end + 1]?.route_type === "wire")
      return {
        span,
        joins,
        eliminated,
        retainsVia: Number(span.retain !== undefined),
        priority: eliminated / Math.max(length, minTraceWidth),
      }
    })
    .sort(
      (a, b) =>
        a.joins - b.joins ||
        a.retainsVia - b.retainsVia ||
        b.eliminated - a.eliminated ||
        b.priority - a.priority,
    )
    .map(({ span }) => span)
}

function containsTerminal(wire: Wire, terminal: Terminal): boolean {
  return (
    (terminal.layers ?? [terminal.layer]).includes(wire.layer) &&
    distance(wire, terminal) <= JOIN_TOLERANCE_MM
  )
}

function ownsCompleteRoute(trace: Trace, connection: Connection): boolean {
  const first = trace.route[0]
  const last = trace.route.at(-1)
  if (first?.route_type !== "wire" || last?.route_type !== "wire") return false
  const [a, b] = connection.pointsToConnect
  return (
    (containsTerminal(first, a) && containsTerminal(last, b)) ||
    (containsTerminal(first, b) && containsTerminal(last, a))
  )
}

function localBounds(
  board: Board,
  span: RoutePoint[],
  padding: number | undefined,
) {
  if (padding === undefined) return board.bounds
  const bounds = getBoundsFromPoints(span)
  if (!bounds) return null
  return boundsIntersection(board.bounds, {
    minX: bounds.minX - padding,
    maxX: bounds.maxX + padding,
    minY: bounds.minY - padding,
    maxY: bounds.maxY + padding,
  })
}

function* solvePlanarSpan({
  input,
  connection,
  start,
  end,
  fixed,
  bounds,
  gridStep,
  budget,
}: {
  input: Board
  connection: Connection
  start: Wire
  end: Wire
  fixed: Copper[]
  bounds: Board["bounds"]
  gridStep?: number
  budget: SearchBudget
}): Generator<void, Wire[] | undefined> {
  if (
    start.layer !== end.layer ||
    input.allowedLayers?.includes(start.layer) === false
  ) {
    return undefined
  }
  if (distance(start, end) <= JOIN_TOLERANCE_MM) return [start, end]
  const terminals = [start, end].map(({ x, y, layer }) => ({ x, y, layer }))
  const local = { ...input, bounds }
  const scene = new VectorScene(
    local,
    { ...connection, pointsToConnect: terminals },
    start.width,
    fixed,
  )
  const wire = ({ x, y }: Point): Wire => ({
    route_type: "wire",
    width: start.width,
    layer: start.layer,
    x,
    y,
  })
  const direct = getShortestVisibleConnector({ scene, start, end })
  if (direct) return direct.map(wire)
  if (!budget.remaining) return undefined

  // Use the existing lane grid, aligned to the first anchor. Keep the
  // physical limits on the scene even when the raster extends past them.
  const width = bounds.maxX - bounds.minX
  const height = bounds.maxY - bounds.minY
  // Halving the pitch quadruples raster work. Only use that resolution by
  // default when the smaller search area can absorb the extra cells.
  const denseStep = start.width / 2
  const useDenseGrid = width * height <= DENSE_GRID_CELLS * denseStep ** 2
  const step = surfaceBridgeGridStep(
    width,
    height,
    gridStep ?? (useDenseGrid ? denseStep : start.width),
    TARGET_GRID_CELLS,
  )
  if (!Number.isFinite(step)) return undefined
  const search = new GridVisibilitySearch(scene, start, end, [], 4, undefined, {
    bounds: {
      ...bounds,
      minX: start.x - Math.ceil((start.x - bounds.minX) / step) * step,
      minY: start.y - Math.ceil((start.y - bounds.minY) / step) * step,
    },
    step,
    allTerminalAttachments: true,
  })
  try {
    const limit = Math.min(budget.remaining, MAX_GRID_STEPS_PER_LEG)
    for (let i = 0; i < limit && !search.failed && !search.solved; i++) {
      budget.remaining--
      search.step()
      yield
    }
    if (!search.solved) return undefined
    const route = reduceOrdinaryTurns(search.result, scene).map(wire)
    const trace: Trace = {
      route,
      connection_name: connection.name,
      type: "pcb_trace",
      pcb_trace_id: connection.name,
    }
    if (nativeSignalGeometryIsValid(trace)) return route
    return chamferOrdinaryCorners(local, [trace], scene.copper)[0]
      .route as Wire[]
  } finally {
    search.cancel()
  }
}

function* replaceSpan({
  input,
  trace,
  connection,
  span,
  fixed,
  searchPadding,
  gridStep,
  budget,
}: {
  input: Board
  trace: Trace
  connection: Connection
  span: Replacement
  fixed: Copper[]
  searchPadding?: number
  gridStep?: number
  budget: SearchBudget
}): Generator<void, RoutePoint[] | undefined> {
  const start = trace.route[span.start]
  const end = trace.route[span.end]
  if (
    start?.route_type !== "wire" ||
    end?.route_type !== "wire" ||
    start.width !== end.width
  )
    return undefined
  const removed = trace.route.slice(span.start, span.end + 1)
  // Changing width or removing an intermediate port attachment would change
  // the physical net contract even if the two selected anchors still join.
  if (
    removed.some(
      (point, i) =>
        point.route_type === "wire" &&
        (point.width !== start.width ||
          (i > 0 &&
            i < removed.length - 1 &&
            (point.start_pcb_port_id || point.end_pcb_port_id))),
    )
  )
    return undefined
  const prefix = trace.route.slice(0, span.start + 1)
  const suffix = trace.route.slice(span.end)
  const bounds = localBounds(input, removed, searchPadding)
  if (!bounds) return undefined

  const retained =
    span.retain === undefined ? undefined : trace.route[span.retain]
  const crossing =
    retained?.route_type === "via"
      ? {
          entry: {
            route_type: "wire" as const,
            x: retained.x,
            y: retained.y,
            layer: retained.from_layer,
            width: start.width,
          },
          via: retained,
          exit: {
            route_type: "wire" as const,
            x: retained.x,
            y: retained.y,
            layer: retained.to_layer,
            width: start.width,
          },
        }
      : undefined
  const solve = (a: Wire, b: Wire) =>
    solvePlanarSpan({
      input,
      connection,
      start: a,
      end: b,
      fixed,
      bounds,
      gridStep,
      budget,
    })

  if (!crossing) {
    const lane = yield* solve(start, end)
    return lane ? [...prefix, ...lane.slice(1, -1), ...suffix] : undefined
  }
  const left = yield* solve(start, crossing.entry)
  const right = left && (yield* solve(crossing.exit, end))
  if (!left || !right) return undefined
  return [
    ...prefix,
    ...(distance(start, crossing.entry) > JOIN_TOLERANCE_MM
      ? left.slice(1)
      : []),
    crossing.via,
    ...(distance(crossing.exit, end) > JOIN_TOLERANCE_MM
      ? right.slice(0, -1)
      : []),
    ...suffix,
  ]
}

// Imported routes may already contain non-octilinear segments. Check newly
// routed copper and both joins without disqualifying distant, untouched bends.
function validReplacement(
  trace: Trace,
  route: RoutePoint[],
  span: Replacement,
) {
  const end = route.length - (trace.route.length - span.end)
  if (
    !nativeSignalGeometryIsValid({
      ...trace,
      route: route.slice(span.start, end + 1),
    })
  )
    return false
  let first = span.start
  let last = end
  while (first > 0 && distance(route[first], route[span.start]) < 1e-8) first--
  while (last + 1 < route.length && distance(route[last], route[end]) < 1e-8)
    last++
  return routeAnglesAreConventional([
    { ...trace, route: route.slice(first, last + 1) },
  ])
}

function countPhysicalVias(input: Board, traces: readonly Trace[]): number {
  const sites = new Set<string>()
  const layerNames = getCopperLayerNames(input.layerCount)
  for (const trace of traces) {
    for (const point of trace.route) {
      if (point.route_type !== "via") continue
      const layers = getRouteViaSpanLayers({
        fromLayer: point.from_layer,
        toLayer: point.to_layer,
        layers: point.layers,
        layerNames,
        allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
      })
      sites.add(`${point.x},${point.y},${layers.join(",")}`)
    }
  }
  return sites.size
}

/** Reduce drilled vias on a complete, audited routing. Existing constrained
 * nets, split routes, fixed copper and terminal anchors stay in place. */
export function optimizeRouteVias<T extends Trace>(
  input: Board & { traces: readonly T[] },
  options: RouteViaOptimizationOptions<T>,
): T[] {
  const search = optimizeRouteViasSteps(input, options)
  let step = search.next()
  while (!step.done) step = search.next()
  return step.value
}

/** The pipeline advances this search cooperatively within its routing budget. */
export function* optimizeRouteViasSteps<T extends Trace>(
  input: Board & { traces: readonly T[] },
  options: RouteViaOptimizationOptions<T>,
): Generator<void, T[]> {
  const { traces: copper, ...board } = input
  const {
    maxViasPerSpan = 6,
    maxCandidates = 512,
    maxIterations = 512,
    searchPadding,
    gridStep,
  } = options
  if (!Number.isInteger(maxViasPerSpan) || maxViasPerSpan < 2)
    throw Error("maxViasPerSpan must be an integer of at least two")
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 0)
    throw Error("maxIterations must be a nonnegative integer")
  if (!Number.isInteger(maxCandidates) || maxCandidates < 0)
    throw Error("maxCandidates must be a nonnegative integer")
  if (
    searchPadding !== undefined &&
    (!Number.isFinite(searchPadding) || searchPadding < 0)
  )
    throw Error("searchPadding must be finite and nonnegative")
  if (gridStep !== undefined && (!Number.isFinite(gridStep) || gridStep <= 0))
    throw Error("gridStep must be finite and positive")
  if (!options.validate(copper))
    throw Error("Via optimization requires valid pre-routed copper")

  const traces = [...copper]
  if (!maxCandidates || !maxIterations) return traces
  const protectedNames = new Set([
    ...(options.protectedConnectionNames ?? []),
    ...(input.differentialPairs?.flatMap((pair) => pair.connectionNames) ?? []),
    ...(input.buses?.flatMap((bus) => [
      ...bus.connectionNames,
      ...(bus.referenceConnectionNames ?? []),
      ...(bus.lengthMatchingPaths?.map((path) => path.connectionName) ?? []),
    ]) ?? []),
  ])
  const eligible = input.connections
    .flatMap((connection) => {
      if (
        connection.pointsToConnect.length !== 2 ||
        protectedNames.has(connection.name)
      )
        return []
      const owned = traces.flatMap((trace, index) =>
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

  if (!eligible.length) return traces
  let candidatesLeft = maxCandidates
  const budget = { remaining: maxIterations }
  // VectorScene excludes the active net by ownership. Reuse all board
  // copper until an edit changes the obstacles for subsequent spans.
  let fixed = fixedCopper({ ...board, traces })
  const initialVias = countPhysicalVias(board, traces)
  let viaCount = initialVias
  const getSpans = (index: number) =>
    rankReplacementSpans(
      traces[index].route,
      maxViasPerSpan,
      input.minTraceWidth,
    )
  // Each first attempt consumes at least one iteration and one candidate.
  let pending = eligible
    .slice(0, Math.min(maxIterations, maxCandidates))
    .map((route) => ({
      ...route,
      spans: getSpans(route.index),
      cursor: 0,
    }))
  // Share the global budget in rounds. A densely routed connection can have
  // hundreds of candidate spans and should not starve the other connections.
  while (candidatesLeft > 0 && budget.remaining > 0 && pending.length > 0) {
    for (const candidate of pending) {
      if (!candidatesLeft || !budget.remaining) break
      const { index, connection } = candidate
      const span = candidate.spans[candidate.cursor++]
      if (!span) continue
      candidatesLeft--
      budget.remaining--
      yield
      const trace = traces[index]
      const route = yield* replaceSpan({
        input: board,
        trace,
        connection,
        span,
        fixed,
        searchPadding,
        gridStep,
        budget,
      })
      if (!route || !validReplacement(trace, route, span)) continue
      const proposal = traces.with(index, { ...trace, route })
      const proposedViaCount = countPhysicalVias(board, proposal)
      if (proposedViaCount >= viaCount) continue
      traces[index] = proposal[index]
      fixed = fixedCopper({ ...board, traces })
      viaCount = proposedViaCount
      candidate.spans = getSpans(index)
      candidate.cursor = 0
    }
    pending = pending.filter(
      (candidate) => candidate.cursor < candidate.spans.length,
    )
  }
  if (viaCount < initialVias && !options.validate(traces)) return [...copper]
  return traces
}
