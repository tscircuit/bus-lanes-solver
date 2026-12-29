import { chamferOrdinaryCorners } from "./chamfer-ordinary-corners"
import { length } from "./geometry"
import { GridVisibilitySearch } from "./grid-visibility"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { RouteConflictIndex } from "./route-conflict-index"
import { tuneSharedCorridors } from "./tune-coupled-lengths"
import { fixedRouteLength, minimumLengthTargets } from "./route-lengths"
import {
  IncompleteLengthTuningError,
  tuneSmoothLengths,
} from "./smooth-length-tuning"
import type { ConnectionName, SimpleRouteJson, Trace, Wire } from "./types"
import { getLengthOnlyPairsOfMatchedBuses } from "./length-only-pairs-of-matched-buses"
import { fixedCopper, routeCopper, VectorScene } from "./vector-scene"

/**
 * Steps of the visibility search for one lane's detour. A lane that needs
 * more has no short detour on that layer and is tried on the next one.
 */
const MAX_REROUTE_SEARCH_STEPS = 4000
/**
 * Lane orders tried before giving up. Each blocked lane moves to the front
 * once, so this bounds the work of an impossible layout, not a feasible one.
 */
const MAX_TUNING_ORDERS = 64
/** Tuning patterns tried per lane, as for demand-packed corridors in BusLanesSolver. */
const TUNING_CANDIDATES_PER_LANE = 65536
/** Lengths and spacings closer than this are equal, in mm. */
const LENGTH_TOLERANCE_MM = 1e-8

/** Position of a lane in the `traces` passed to the tuner. */
type LaneIndex = number
type LayerName = string

interface DisplacementTuningContext {
  input: SimpleRouteJson
  /** Total planar length each lane must reach, fixed escapes included, in mm. */
  targets: ReadonlyMap<ConnectionName, number>
  /** Carrier layers each lane's terminals reach. */
  terminalLayers: ReadonlyMap<ConnectionName, LayerName[]>
  /** Copper of the input that no lane may move. */
  fixed: ReturnType<typeof fixedCopper>
  clearance: number
  conflicts: RouteConflictIndex
  /** Length each lane lacks before tuning, in mm, by lane index. */
  missingLengths: number[]
  /** Lanes already long enough, which stay as routed. */
  settledLanes: LaneIndex[]
}

/** One attempt to finish every lane in a given order. */
interface TuningPass {
  order: LaneIndex[]
  routes: Trace[]
  /** Lanes that reached their target, including those never moved. */
  finished: Set<LaneIndex>
  /** Lanes this pass lengthened, in the order they were finished. */
  tuned: LaneIndex[]
  /** First lane that could not be routed or tuned in this order. */
  blocked: LaneIndex | null
}

function getLaneLayer(lane: Trace): LayerName {
  return (lane.route[0] as Wire).layer
}

function getLaneWidth(lane: Trace): number {
  return (lane.route[0] as Wire).width
}

/** Length the lane's carrier must reach, without its fixed escapes, in mm. */
function getCarrierTarget(lane: Trace, ctx: DisplacementTuningContext): number {
  const connectionName = lane.connection_name!
  return (
    ctx.targets.get(connectionName)! -
    fixedRouteLength(ctx.input, connectionName)
  )
}

function lanesOverlap(
  lanes: { first: Trace; second: Trace },
  ctx: DisplacementTuningContext,
): boolean {
  const { first, second } = lanes
  if (getLaneLayer(first) !== getLaneLayer(second)) return false
  const minimumSpacing =
    (getLaneWidth(first) + getLaneWidth(second)) / 2 +
    ctx.clearance -
    LENGTH_TOLERANCE_MM
  return (
    ctx.conflicts.firstConflict(first.route, second.route, minimumSpacing) !==
    null
  )
}

/** The routing problem of one lane alone on `layer`, among finished copper. */
function getSingleLaneInput(
  params: { pass: TuningPass; laneIndex: LaneIndex; layer: LayerName },
  ctx: DisplacementTuningContext,
): SimpleRouteJson {
  const { pass, laneIndex, layer } = params
  const connection = ctx.input.connections.find(
    (candidate) => candidate.name === pass.routes[laneIndex].connection_name,
  )!
  return {
    ...ctx.input,
    connections: [
      {
        ...connection,
        pointsToConnect: connection.pointsToConnect.map((point) => ({
          ...point,
          layer,
        })),
      },
    ],
    traces: [
      ...(ctx.input.traces ?? []),
      ...[...pass.finished].map((finishedLane) => pass.routes[finishedLane]),
    ],
    buses: [],
    differentialPairs: [],
  }
}

/**
 * Shortest clear path on `layer` around finished copper that still fits the
 * lane's target length. Null when there is none.
 */
function rerouteLaneAroundFinishedCopper(
  params: {
    pass: TuningPass
    laneIndex: LaneIndex
    layer: LayerName
    singleLaneInput: SimpleRouteJson
  },
  ctx: DisplacementTuningContext,
): Trace | null {
  const { pass, laneIndex, layer, singleLaneInput } = params
  const lane = pass.routes[laneIndex]
  const width = getLaneWidth(lane)
  const hardCopper = [
    ...ctx.fixed,
    ...[...pass.finished].flatMap((finishedLane) =>
      routeCopper(pass.routes[finishedLane]),
    ),
  ]
  const scene = new VectorScene(
    ctx.input,
    singleLaneInput.connections[0],
    width,
    hardCopper,
  )
  const search = new GridVisibilitySearch(
    scene,
    lane.route[0],
    lane.route.at(-1)!,
    [],
    0,
    undefined,
    {
      maxLength: getCarrierTarget(lane, ctx),
      paretoLength: true,
      checkReachability: true,
    },
  )
  try {
    let steps = 0
    while (
      !search.solved &&
      !search.failed &&
      steps++ < MAX_REROUTE_SEARCH_STEPS
    )
      search.step()
    if (!search.solved) return null
    const rerouted: Trace = {
      ...lane,
      curvedSegments: undefined,
      route: reduceOrdinaryTurns(search.result, scene).map((point) => ({
        ...point,
        route_type: "wire",
        layer,
        width,
      })),
    }
    return chamferOrdinaryCorners(singleLaneInput, [rerouted], hardCopper)[0]
  } finally {
    search.cancel()
  }
}

/**
 * The lane at its target length on `layer`, clear of finished copper. A lane
 * on another layer, or one that a finished tuning pattern overlaps, is routed
 * again first. Null when the layer has no room for it.
 */
function finishLaneOnLayer(
  params: { pass: TuningPass; laneIndex: LaneIndex; layer: LayerName },
  ctx: DisplacementTuningContext,
): Trace | null {
  const { pass, laneIndex, layer } = params
  const singleLaneInput = getSingleLaneInput(params, ctx)
  let lane: Trace | null = pass.routes[laneIndex]
  const isDisplaced = pass.tuned.some((tunedLane) =>
    lanesOverlap(
      { first: pass.routes[laneIndex], second: pass.routes[tunedLane] },
      ctx,
    ),
  )
  if (getLaneLayer(lane) !== layer || isDisplaced) {
    lane = rerouteLaneAroundFinishedCopper({ ...params, singleLaneInput }, ctx)
  }
  if (!lane) return null
  const unfinishedLanes = pass.order.filter(
    (otherLane) => otherLane !== laneIndex && !pass.finished.has(otherLane),
  )
  const connectionName = lane.connection_name!
  // Alone, the lane has no timing path, so its fixed escapes are measured
  // from its own ends. The carrier still has to reach the same length.
  const singleLaneTarget =
    getCarrierTarget(lane, ctx) +
    fixedRouteLength(singleLaneInput, connectionName)
  try {
    return tuneSmoothLengths(
      singleLaneInput,
      [lane],
      new Map([[connectionName, singleLaneTarget]]),
      {
        maxCandidates: TUNING_CANDIDATES_PER_LANE,
        packMeanders: true,
        // Leave each pad that a later request routes a via site. Bus-wide
        // matching leaves each one a site of its own, so its meanders stay
        // off the ball field that later requests escape through. A lane that
        // fails without moving its neighbors may leave a pad only the site
        // Core reserved for its net.
        keepPendingViaSites: true,
        countReservedViaSites: true,
        // Prefer the tuning pattern that moves the fewest unfinished lanes.
        candidateScore: (candidate) =>
          unfinishedLanes.filter((otherLane) =>
            lanesOverlap(
              { first: candidate, second: pass.routes[otherLane] },
              ctx,
            ),
          ).length,
      },
    )[0]
  } catch (error) {
    if (!(error instanceof IncompleteLengthTuningError)) throw error
    return null
  }
}

/**
 * Length that the lanes now on `layer` lacked before tuning, in mm. A layer
 * whose lanes needed little is the better place to move a lane to.
 */
function getLayerTuningDemand(
  params: { pass: TuningPass; layer: LayerName },
  ctx: DisplacementTuningContext,
): number {
  let demand = 0
  for (const [laneIndex, lane] of params.pass.routes.entries()) {
    if (getLaneLayer(lane) === params.layer) {
      demand += ctx.missingLengths[laneIndex]
    }
  }
  return demand
}

/** Finishes the lanes in `order` and stops at the first one with no room. */
function tuneLanesInOrder(
  params: { traces: Trace[]; order: LaneIndex[] },
  ctx: DisplacementTuningContext,
): TuningPass {
  const pass: TuningPass = {
    order: params.order,
    routes: [...params.traces],
    finished: new Set(ctx.settledLanes),
    tuned: ctx.settledLanes.filter((i) => params.traces[i].coupledSection),
    blocked: null,
  }
  for (const laneIndex of params.order) {
    const ownLayer = getLaneLayer(pass.routes[laneIndex])
    const otherLayers = (
      ctx.terminalLayers.get(pass.routes[laneIndex].connection_name!) ?? []
    )
      .filter((layer) => layer !== ownLayer)
      .sort(
        (firstLayer, secondLayer) =>
          getLayerTuningDemand({ pass, layer: firstLayer }, ctx) -
          getLayerTuningDemand({ pass, layer: secondLayer }, ctx),
      )
    let finishedLane: Trace | null = null
    for (const layer of [ownLayer, ...otherLayers]) {
      finishedLane = finishLaneOnLayer({ pass, laneIndex, layer }, ctx)
      if (finishedLane) break
    }
    if (!finishedLane) {
      pass.blocked = laneIndex
      return pass
    }
    pass.routes[laneIndex] = finishedLane
    pass.finished.add(laneIndex)
    pass.tuned.push(laneIndex)
  }
  return pass
}

/**
 * Length matching for lanes whose added length does not fit beside their
 * neighbors. Lanes are finished one at a time, largest missing length first:
 * each is tuned against finished copper only, and an unfinished lane that a
 * finished tuning pattern overlaps is routed again around it before its own
 * turn, never beyond its own target. A lane with no room on its layer moves to
 * another layer its terminals reach, least tuning demand first. A lane that
 * finds no room at all is moved to the front and the order is tried again.
 * Already matched lanes and tuned pairs stay put. The caller adopts
 * the returned carrier layers. Lengths are planar board mm and include each
 * lane's fixed escapes.
 */
export function tuneLengthsWithDisplacement(params: {
  input: SimpleRouteJson
  traces: Trace[]
  targets: ReadonlyMap<ConnectionName, number>
  terminalLayers: ReadonlyMap<ConnectionName, LayerName[]>
}): Trace[] {
  const { input, terminalLayers } = params
  const traces = [...params.traces]
  let targets = params.targets
  // Give each pair a shared tuning corridor before displacing individual
  // lanes. A length correction on one rail can raise another bus's target.
  if (traces.some((t) => t.coupledSection)) {
    const settled = traces.filter((t) => {
      const name = t.connection_name!
      const total = length(t.route) + fixedRouteLength(input, name)
      return (
        t.coupledSection || total >= targets.get(name)! - LENGTH_TOLERANCE_MM
      )
    })
    tuneSharedCorridors({
      input,
      result: settled,
      options: { packMeanders: true },
      busTargets: targets,
    })
    for (const rail of settled) {
      if (!rail.coupledSection) continue
      const index = traces.findIndex(
        (t) => t.connection_name === rail.connection_name,
      )
      traces[index] = rail
    }
    targets = minimumLengthTargets(input, traces)
  }
  // A leg of a length-only pair may only change layer together with its
  // partner, which lane negotiation does; here it stays where it is.
  const pairLegs = new Set(
    getLengthOnlyPairsOfMatchedBuses(input).flatMap(
      (pair) => pair.connectionNames,
    ),
  )
  const ctx: DisplacementTuningContext = {
    input,
    targets,
    terminalLayers: new Map(
      [...terminalLayers].filter(([name]) => !pairLegs.has(name)),
    ),
    fixed: fixedCopper(input),
    clearance:
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075,
    conflicts: new RouteConflictIndex(),
    missingLengths: [],
    settledLanes: [],
  }
  ctx.missingLengths = traces.map(
    (lane) => getCarrierTarget(lane, ctx) - length(lane.route),
  )
  if (
    traces.some(
      (lane, index) =>
        lane.coupledSection && ctx.missingLengths[index] >= LENGTH_TOLERANCE_MM,
    )
  )
    throw new Error("Paired lanes still require a shared tuning corridor")
  ctx.settledLanes = traces
    .map((_, laneIndex) => laneIndex)
    .filter((laneIndex) => ctx.missingLengths[laneIndex] < LENGTH_TOLERANCE_MM)

  let order = traces
    .map((_, laneIndex) => laneIndex)
    .filter((laneIndex) => !ctx.settledLanes.includes(laneIndex))
    .sort(
      (firstLane, secondLane) =>
        ctx.missingLengths[secondLane] - ctx.missingLengths[firstLane],
    )
  const attemptedOrders = new Set<string>()
  let pass = tuneLanesInOrder({ traces, order }, ctx)
  while (pass.blocked !== null && attemptedOrders.size < MAX_TUNING_ORDERS) {
    attemptedOrders.add(order.join())
    const blockedLane = pass.blocked
    order = [
      blockedLane,
      ...order.filter((laneIndex) => laneIndex !== blockedLane),
    ]
    if (attemptedOrders.has(order.join())) break
    pass = tuneLanesInOrder({ traces, order }, ctx)
  }
  if (pass.blocked !== null) {
    throw new IncompleteLengthTuningError(
      pass.routes,
      order
        .filter((laneIndex) => !pass.finished.has(laneIndex))
        .map((laneIndex) => traces[laneIndex].connection_name!),
    )
  }
  return pass.routes
}
