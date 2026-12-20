import { DEFAULT_VIA_PAD_DIAMETER_MM } from "./default-via-pad-diameter-mm"
import { repairGridJogs } from "./repair-grid-jogs"
import { maximumCarrierLength, hasLengthConstraints } from "./route-lengths"
import { routeAnalyticLane } from "./route-analytic-lane"
import { refineRouteCandidates } from "./refine-route-candidates"
import { routeViaWaypoint } from "./route-via-waypoint"
import { pendingLaneCertificates } from "./pending-lane-certificates"
import { RouteCandidatePool } from "./select-route-candidates"
import { routeCoupledPair } from "./coupled-pair-routing"
import { GridHistoryProjector, GridVisibilitySearch } from "./grid-visibility"
import { VectorScene, routeCopper, type Copper } from "./vector-scene"
import { length } from "./geometry"
import { RouteConflictIndex } from "./route-conflict-index"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { repairLaneClosures } from "./repair-lane-closures"
import { getLengthOnlyPairsOfMatchedBuses } from "./length-only-pairs-of-matched-buses"
import {
  findNewlyWalledPads,
  findWalledPads,
  getWaitingPads,
  routeCrossesWayOut,
} from "./pad-way-out"
import type {
  SimpleRouteJson,
  Connection,
  Obstacle,
  ConnectionName,
  Trace,
  Wire,
  Terminal,
} from "./types"

type CopperLayer = Terminal["layer"]

/** Lane searches a walled-in pad's lanes get to route again around its way
 * out, per unit of the negotiation, before the pad is left walled in. */
const WALLED_PAD_SWEEPS = 3

/** Initial carrier length budget in mm, reserving one percent for tuning. */
export function compactLaneLimit(members: Connection[]): number {
  return 1.5 * 0.99 * Math.max(...members.map((c) => length(c.pointsToConnect)))
}

/** Queue-based rip-up routing adapted from the reference's negotiate-fine.ts.
 * Supplied copper and generated paired corridors remain fixed. Runtime candidate
 * selection can combine earlier compatible alternatives; only complete,
 * nonoverlapping solutions are returned. Board-world mm. */
export function* negotiateLanes({
  input,
  connections,
  fixedCopper: suppliedFixedCopper,
  pairedTraces,
  traceWidths,
  reportProgress,
  terminalLayers = new Map(),
  enableTerminalReservations = () => true,
  deferRetainedSelfClearance = false,
  checkReachability = false,
  analyticFallback = false,
  keepWaitingPadsOpen = false,
  reportKeptWaysOut,
}: {
  input: SimpleRouteJson
  connections: Connection[]
  fixedCopper: Copper[]
  pairedTraces: Trace[]
  traceWidths: Map<ConnectionName, number>
  reportProgress?: (pass: number, conflictingLanes: number) => void
  terminalLayers?: ReadonlyMap<ConnectionName, CopperLayer[]>
  enableTerminalReservations?: () => boolean
  deferRetainedSelfClearance?: boolean
  checkReachability?: boolean
  analyticFallback?: boolean
  /** A complete route that walls in a pad a later request starts from is
   * not finished: the pad's way out is kept and the lanes over it are routed
   * again around it. A pad no route frees stays walled in. */
  keepWaitingPadsOpen?: boolean
  /** Receives the ways out kept open, as obstacles of their pads' nets. */
  reportKeptWaysOut?: (keepouts: Obstacle[]) => void
}): Generator<Trace[], Trace[] | null> {
  const flexibleTerminals = connections.some(
    (connection) => (terminalLayers.get(connection.name)?.length ?? 1) > 1,
  )
  // Fixed approaches do not move within a lane search. Parent retries build a
  // new request, so measure each hard copper bound once per negotiation.
  const hardLengthLimitsMm = new Map<ConnectionName, number>(
    input.connections.map((connection) => [
      connection.name,
      maximumCarrierLength(input, connection.name),
    ]),
  )
  const routed = new Map<ConnectionName, Trace>()
  const histories = new Map<CopperLayer, Float32Array>()
  const searches = new Map<CopperLayer, GridHistoryProjector>()
  const clearance =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const pairs = (input.differentialPairs ?? []).filter(
    (p) =>
      (p.traceGap !== undefined || p.maxUncoupledLength !== undefined) &&
      p.connectionNames.every((n) => connections.some((c) => c.name === n)),
  )
  const pairedNames = new Set(pairs.flatMap((p) => p.connectionNames))
  // Each leg of a length-only pair follows the layer its partner is routed on.
  const lengthOnlyPartner = new Map<ConnectionName, ConnectionName>(
    getLengthOnlyPairsOfMatchedBuses(input).flatMap((pair) => {
      const [first, second] = pair.connectionNames
      return [
        [first!, second!],
        [second!, first!],
      ]
    }),
  )
  // Short taps must not claim the primary paths' corridors first. The queue
  // still negotiates and moves every provisional route after this initial order.
  const units = [
    ...pairs.map((pair) => ({
      pair,
      connections: pair.connectionNames.map(
        (n) => connections.find((c) => c.name === n)!,
      ),
    })),
    ...connections
      .filter((c) => !pairedNames.has(c.name))
      .map((c) => ({ pair: undefined, connections: [c] })),
  ].sort(
    (a, b) =>
      Number(!a.pair) - Number(!b.pair) ||
      Number(a.connections[0].parentConnectionName !== undefined) -
        Number(b.connections[0].parentConnectionName !== undefined) ||
      length(a.connections[0].pointsToConnect) -
        length(b.connections[0].pointsToConnect),
  )
  const limits = new Map<ConnectionName, number>()
  const ceilings = new Map<ConnectionName, number>()
  for (const bus of input.buses ?? []) {
    const members = connections.filter((c) =>
      bus.connectionNames.includes(c.name),
    )
    const limit = compactLaneLimit(members)
    for (const member of members) {
      const hardLimit = hardLengthLimitsMm.get(member.name)!
      limits.set(member.name, Math.min(limit, hardLimit))
      ceilings.set(member.name, Math.min((limit * 4) / 3, hardLimit))
    }
  }
  const candidates = new RouteCandidatePool(clearance, 240)
  const conflicts = new RouteConflictIndex()
  const unitNames = units.map((unit) => unit.connections[0].name)
  for (const [leg, partner] of lengthOnlyPartner)
    if (unitNames.includes(leg) && unitNames.includes(partner))
      candidates.keepOnOneLayer(leg, partner)
  const matchingGroups = [
    ...(input.buses ?? []).map((bus) =>
      units
        .filter((unit) =>
          unit.connections.some((c) => bus.connectionNames.includes(c.name)),
        )
        .map((unit) => unit.connections[0].name),
    ),
    ...units
      .filter(
        (unit) =>
          !unit.connections.some((c) =>
            (input.buses ?? []).some((bus) =>
              bus.connectionNames.includes(c.name),
            ),
          ),
      )
      .map((unit) => [unit.connections[0].name]),
  ]
  const copperCache = new WeakMap<Trace, Copper[]>()
  const getCopper = (trace: Trace) => {
    let copper = copperCache.get(trace)
    if (!copper) {
      copper = routeCopper(trace)
      copperCache.set(trace, copper)
    }
    return copper
  }
  const pairedCopper = pairedTraces.flatMap(getCopper)
  const visits = new Map<ConnectionName, number>()
  const queue = [...units]
  let bestCount = 0,
    lastProgress = 0,
    pairRefresh = 0,
    closureAttempts = 0,
    refinementAttempts = 0,
    lastClosureRepair = -Infinity
  /**
   * True when fixed copper on `layer` lies between the two rails of a coupled
   * pair at one of its ends, so the rails cannot leave that end side by side.
   * Board-world mm.
   */
  const pairEndsAreSeparatedOnLayer = (
    rails: Connection[],
    layer: CopperLayer,
  ): boolean => {
    const width = traceWidths.get(rails[0].name)!
    const scene = new VectorScene(
      input,
      {
        ...rails[0],
        pointsToConnect: rails[0].pointsToConnect.map((point) => ({
          ...point,
          layer,
        })),
      },
      width,
      fixedCopper,
    )
    // Each rail's own via land surrounds its terminal; look between them.
    const terminalReach =
      (input.minViaPadDiameter ?? DEFAULT_VIA_PAD_DIAMETER_MM) / 2 +
      clearance +
      width / 2
    return rails[0].pointsToConnect.some((terminal, end) => {
      const other = rails[1].pointsToConnect[end]
      const span = Math.hypot(other.x - terminal.x, other.y - terminal.y)
      if (span <= 2 * terminalReach) return false
      const pointAt = (offset: number) => ({
        x: terminal.x + ((other.x - terminal.x) * offset) / span,
        y: terminal.y + ((other.y - terminal.y) * offset) / span,
      })
      return !scene.visible(
        pointAt(terminalReach),
        pointAt(span - terminalReach),
      )
    })
  }
  // Ways out kept open for walled-in pads are fixed copper of their pads'
  // nets for every search from then on.
  let fixedCopper = suppliedFixedCopper
  const waitingPads = keepWaitingPadsOpen ? getWaitingPads(input) : []
  const keptWaysOut: Copper[] = []
  const keptWayOutKeepouts: Obstacle[] = []
  /** Pads that stay walled in: no route was found around their way out. */
  const abandonedPads = new Set<string>()
  /** The pad whose lanes are being routed again, with the complete route
   * and the kept ways out from before. */
  let protecting:
    | {
        pcb_port_id: string
        routes: Map<ConnectionName, Trace>
        copperCount: number
        keepoutCount: number
        deadline: number
      }
    | undefined
  /** Gives up the pad being protected: its way out is no longer kept and the
   * complete route from before is back. */
  const abandonProtectedPad = () => {
    const { pcb_port_id, routes, copperCount, keepoutCount } = protecting!
    abandonedPads.add(pcb_port_id)
    keptWaysOut.length = copperCount
    keptWayOutKeepouts.length = keepoutCount
    fixedCopper = [...suppliedFixedCopper, ...keptWaysOut]
    routed.clear()
    for (const [name, trace] of routes) {
      routed.set(name, trace)
      for (const point of connections.find((c) => c.name === name)!
        .pointsToConnect)
        point.layer = (trace.route[0] as Wire).layer
    }
    queue.length = 0
    protecting = undefined
  }
  /** With every lane routed: keeps the way out of the next walled-in pad and
   * queues the lanes over it to be routed again. False when no pad is left
   * to protect. */
  const protectNextWalledPad = (iteration: number): boolean => {
    protecting = undefined
    if (!waitingPads.length) return false
    const lanes = [...routed.values()]
    const pads = waitingPads.filter(
      (pad) => !abandonedPads.has(pad.pcb_port_id),
    )
    const pairLanes = lanes
      .filter((trace) => pairedNames.has(trace.connection_name!))
      .flatMap(getCopper)
    const singleLanes = lanes
      .filter((trace) => !pairedNames.has(trace.connection_name!))
      .flatMap(getCopper)
    // A coupled pair moves only for a pad that single lanes cannot free.
    // Coupled pairs stay: a pair moved off a pad's way out loses the room
    // its own length matching needs.
    const [walled] = findWalledPads({
      input,
      pads,
      fixedCopper: [...fixedCopper, ...pairedCopper, ...pairLanes],
      movableCopper: singleLanes,
      limit: 1,
    })
    if (!walled) return false
    protecting = {
      pcb_port_id: walled.pcb_port_id,
      routes: new Map(routed),
      copperCount: keptWaysOut.length,
      keepoutCount: keptWayOutKeepouts.length,
      deadline: iteration + 1 + WALLED_PAD_SWEEPS * units.length,
    }
    keptWaysOut.push(...walled.copper)
    keptWayOutKeepouts.push(...walled.keepouts)
    fixedCopper = [...suppliedFixedCopper, ...keptWaysOut]
    const displaced = new Set(
      walled.wayOut.displaced.flatMap((copper) => copper.owners),
    )
    for (const unit of units) {
      if (!unit.connections.some((c) => displaced.has(c.name))) continue
      for (const c of unit.connections) routed.delete(c.name)
      if (!queue.includes(unit)) queue.push(unit)
    }
    // Stored alternatives over the kept way out are no longer routes.
    for (const name of unitNames) {
      const crosses = (traces: Trace[]) =>
        traces.some((trace) =>
          routeCrossesWayOut({ trace, wayOut: walled.copper, clearance }),
        )
      let any = false
      candidates.transformUnit(name, (traces) => {
        any ||= crosses(traces)
        return traces
      })
      if (any)
        candidates.transformUnit(name, (traces) =>
          crosses(traces) ? null : traces,
        )
    }
    lastProgress = iteration
    return true
  }
  /** Finishes the complete route in `routed`. */
  function* finish(): Generator<Trace[], Trace[] | null> {
    const result = [...pairedTraces, ...routed.values()]
    // Straightening can close a waiting pad's last way out. Such a pad's way
    // out is kept and the lanes are straightened again around it.
    const routesBefore = waitingPads.length
      ? result.map((trace) => structuredClone(trace.route))
      : undefined
    let routesAccepted: Trace["route"][] | undefined
    let keptBefore = keptWaysOut.length
    let keepoutsBefore = keptWayOutKeepouts.length
    const restore = (routes: Trace["route"][]) => {
      for (const [index, trace] of result.entries())
        trace.route = structuredClone(routes[index]!)
    }
    // A kept way out stays kept, so the sweeps end by themselves.
    while (true) {
      for (const trace of routed.values()) {
        if (trace.coupledSection) continue
        const connection = connections.find(
            (c) => c.name === trace.connection_name,
          )!,
          width = traceWidths.get(connection.name)!
        const scene = new VectorScene(input, connection, width, [
          ...fixedCopper,
          ...result.flatMap(routeCopper),
        ])
        trace.route = reduceOrdinaryTurns(trace.route, scene).map((p) => ({
          ...p,
          route_type: "wire",
          layer: connection.pointsToConnect[0].layer,
          width,
        }))
      }
      let repairedAll = true
      if (!deferRetainedSelfClearance) {
        const repair = repairGridJogs(input, result, fixedCopper)
        let repaired = repair.next()
        try {
          while (!repaired.done) {
            yield result
            repaired = repair.next()
          }
        } finally {
          if (!repaired.done) repair.return(false)
        }
        repairedAll = repaired.value
      }
      if (!repairedAll) {
        if (!routesAccepted) return null
        // The lanes straightened before this way out was kept stand.
        restore(routesAccepted)
        keptWaysOut.length = keptBefore
        keptWayOutKeepouts.length = keepoutsBefore
        fixedCopper = [...suppliedFixedCopper, ...keptWaysOut]
        break
      }
      if (!routesBefore) break
      const walled = findNewlyWalledPads({
        input,
        pads: waitingPads,
        fixedCopper,
        before: result.flatMap((trace, index) =>
          routeCopper({ ...trace, route: routesBefore[index]! }),
        ),
        after: result.flatMap(routeCopper),
      })
      if (!walled.length) break
      routesAccepted = result.map((trace) => structuredClone(trace.route))
      keptBefore = keptWaysOut.length
      keepoutsBefore = keptWayOutKeepouts.length
      for (const { copper, keepouts } of walled) {
        keptWaysOut.push(...copper)
        keptWayOutKeepouts.push(...keepouts)
      }
      fixedCopper = [...suppliedFixedCopper, ...keptWaysOut]
      restore(routesBefore)
    }
    reportKeptWaysOut?.(keptWayOutKeepouts)
    return result
  }
  /** Where the negotiation would end without a route: while a pad is being
   * protected, that pad is given up instead and the complete route from
   * before goes on. `undefined` means the negotiation continues. */
  function* endWithoutRoute(
    iteration: number,
  ): Generator<Trace[], Trace[] | null | undefined> {
    if (!protecting) return null
    abandonProtectedPad()
    if (protectNextWalledPad(iteration)) return undefined
    return yield* finish()
  }
  routing: for (
    let iteration = 0;
    iteration < 12000 && queue.length;
    iteration++
  ) {
    if (protecting && iteration >= protecting.deadline) {
      const ended = yield* endWithoutRoute(iteration)
      if (ended !== undefined) return ended
      continue
    }
    const pass = Math.floor(iteration / Math.max(1, connections.length / 4))
    const congestionPenalty = 10 + pass * 4
    // A locked pair corridor can impose a poor topology on the entire bus.
    // Recompute one coupled alternative after a full stagnant routing sweep;
    // candidate selection keeps each pair atomic and checks it against all lanes.
    if (iteration - lastProgress >= units.length * 8) {
      // The first compact budget is a search preference, not a proof of
      // impossibility. Widen it gradually; candidate selection still minimizes
      // each bus's longest carrier before length matching.
      for (const [name, limit] of limits) {
        const ceiling = ceilings.get(name)!
        if (limit < ceiling) limits.set(name, Math.min(ceiling, limit * 1.025))
      }
      const waitingLayers = new Set(
        queue.flatMap((unit) =>
          unit.connections.map((c) => c.pointsToConnect[0].layer),
        ),
      )
      const coupled = units.filter(
        (unit) =>
          unit.pair &&
          waitingLayers.has(unit.connections[0].pointsToConnect[0].layer),
      )
      if (coupled.length) {
        const unit = coupled[pairRefresh++ % coupled.length]
        const queued = queue.indexOf(unit)
        if (queued >= 0) queue.splice(queued, 1)
        queue.unshift(unit)
      }
      lastProgress = iteration
    }
    const currentUnit = queue.shift()!
    const sweep = [currentUnit]
    for (const unit of sweep) {
      const connection = unit.connections[0]
      const visit = (visits.get(connection.name) ?? 0) + 1
      visits.set(connection.name, visit)
      const previous = unit.connections.flatMap((c) =>
        routed.has(c.name) ? [routed.get(c.name)!] : [],
      )
      for (const c of unit.connections) routed.delete(c.name)
      const partnerName = lengthOnlyPartner.get(connection.name)
      const partner =
        partnerName === undefined ? undefined : routed.get(partnerName)
      const partnerLayer = partner && (partner.route[0] as Wire).layer
      const available = terminalLayers
        .get(connection.name)
        ?.filter(
          (layer) =>
            unit.connections.every((c) =>
              terminalLayers.get(c.name)?.includes(layer),
            ) &&
            (partnerLayer === undefined || layer === partnerLayer),
        ) ?? [connection.pointsToConnect[0].layer]
      const projected = previous.length
        ? previous
        : unit.connections.map((c) => ({
            connection_name: c.name,
            route: c.pointsToConnect,
          }))
      const layerCost = (layer: string) => {
        let cost = layer === connection.pointsToConnect[0].layer ? 0 : 0.25
        for (const other of routed.values()) {
          if (
            (connection.source_trace_id ?? connection.name) ===
            other.source_trace_id
          )
            continue
          if ((other.route[0] as Wire).layer !== layer) continue
          const hit = projected.some((trace) =>
            conflicts.firstConflict(
              trace.route,
              other.route,
              (traceWidths.get(trace.connection_name!)! +
                (other.route[0] as Wire).width) /
                2 +
                clearance -
                1e-8,
            ),
          )
          if (hit) cost++
        }
        return cost
      }
      if (available.length > 1) {
        const layerCosts = new Map(
          available.map((layer) => [layer, layerCost(layer)]),
        )
        // A layer on which fixed copper splits a coupled pair's terminals
        // comes after every layer on which the rails can leave side by side.
        const separatedLayers = new Set(
          unit.pair
            ? available.filter((layer) =>
                pairEndsAreSeparatedOnLayer(unit.connections, layer),
              )
            : [],
        )
        available.sort(
          (a, b) =>
            Number(separatedLayers.has(a)) - Number(separatedLayers.has(b)) ||
            layerCosts.get(a)! - layerCosts.get(b)!,
        )
      }
      const chosenLayer = available[0]
      for (const c of unit.connections)
        for (const point of c.pointsToConnect) point.layer = chosenLayer
      const width = traceWidths.get(connection.name)!,
        layer = connection.pointsToConnect[0].layer
      routed.delete(connection.name)
      const routedLanes = [...routed.values()]
      const progressRoutes = [...pairedTraces, ...routedLanes]
      const routedCopper = routedLanes.flatMap(getCopper)
      const sceneCopper = [
        ...fixedCopper,
        ...pairedCopper,
        ...(!unit.pair
          ? routedLanes
              .filter((t) => pairedNames.has(t.connection_name!))
              .flatMap(getCopper)
          : []),
      ]
      const scene = new VectorScene(input, connection, width, sceneCopper)
      if (unit.pair) {
        // Paired alternatives use their own coupled search. They only need
        // the shared grid coordinates for accumulated intersection history.
        const projector = new GridHistoryProjector(scene)
        if (!histories.has(layer))
          histories.set(layer, new Float32Array(projector.cellCount))
        searches.set(layer, projector)
        // Generate rigid paired alternatives independently of provisional
        // lanes; compatibility selection can then move those lanes around the
        // new corridor instead of forcing every retry back to the old topology.
        const generator = routeCoupledPair(input, unit.pair, fixedCopper, {
          copper: [],
          penalty: 0,
          variant: visit - 1,
        })
        let step = generator.next()
        try {
          // The enclosing solver owns the work budget. Fine package searches
          // may need more steps before yielding a feasible coupled corridor.
          while (!step.done) {
            yield routedLanes
            step = generator.next()
          }
        } finally {
          if (!step.done) step = generator.return(null)
        }
        if (!step.value) {
          if (previous.length !== unit.connections.length) {
            const ended = yield* endWithoutRoute(iteration)
            if (ended !== undefined) return ended
            continue routing
          }
          for (const trace of previous) {
            routed.set(trace.connection_name!, trace)
            const c = unit.connections.find(
              (c) => c.name === trace.connection_name,
            )!
            for (const point of c.pointsToConnect)
              point.layer = (trace.route[0] as Wire).layer
          }
          continue
        }
        candidates.add(connection.name, step.value)
        for (const trace of step.value)
          routed.set(trace.connection_name!, trace)
        continue
      }
      let pendingCopper: Copper[] = []
      let certificatePaths: Trace[] = []
      if (
        input.buses?.length &&
        iteration >= units.length * 4 &&
        enableTerminalReservations()
      ) {
        const generator = pendingLaneCertificates(
          input,
          connections.filter((c) => !pairedNames.has(c.name)),
          sceneCopper,
          traceWidths,
        )
        let step = generator.next()
        try {
          while (!step.done) {
            yield progressRoutes
            step = generator.next()
          }
        } finally {
          if (!step.done) generator.return([])
        }
        const paths = step.value!
        certificatePaths = paths
        pendingCopper = paths
          .filter(
            (t) =>
              t.connection_name !== connection.name &&
              !routed.has(t.connection_name!),
          )
          .flatMap(getCopper)
      }
      // Port of compact-bays/route-controls.ts: search every reachable signal
      // layer and compare actual routes, rather than projecting a guessed path.
      let bestChoice: { trace: Trace; score: number } | undefined
      for (const candidateLayer of available) {
        for (const point of connection.pointsToConnect)
          point.layer = candidateLayer
        const candidateScene =
          candidateLayer === layer
            ? scene
            : new VectorScene(input, connection, width, sceneCopper)
        let candidateSearch: GridVisibilitySearch
        let paretoLength = false
        // Most lanes need one cost per grid point. Retain cost/length
        // alternatives only if that first bounded search cannot finish.
        do {
          candidateSearch = new GridVisibilitySearch(
            candidateScene,
            connection.pointsToConnect[0],
            connection.pointsToConnect[1],
            [...routedCopper, ...pendingCopper],
            congestionPenalty,
            histories.get(candidateLayer),
            {
              maxLength: limits.get(connection.name),
              paretoLength,
              checkReachability,
            },
          )
          if (!histories.has(candidateLayer))
            histories.set(
              candidateLayer,
              new Float32Array(candidateSearch.cellCount),
            )
          searches.set(candidateLayer, candidateSearch)
          try {
            while (!candidateSearch.solved && !candidateSearch.failed) {
              candidateSearch.step()
              yield progressRoutes
            }
          } finally {
            if (!candidateSearch.solved && !candidateSearch.failed)
              candidateSearch.cancel()
          }
          if (
            candidateSearch.solved ||
            paretoLength ||
            !Number.isFinite(hardLengthLimitsMm.get(connection.name)!)
          )
            break
          paretoLength = true
        } while (true)
        if (!candidateSearch.solved && limits.has(connection.name)) {
          // A soft-cost length-constrained search can exhaust its current
          // ordering even though a hard-clear path exists. Keep that shortest
          // hard-clear alternative and negotiate the displaced lanes again.
          candidateSearch = new GridVisibilitySearch(
            candidateScene,
            connection.pointsToConnect[0],
            connection.pointsToConnect[1],
            [],
            0,
            undefined,
            {
              checkReachability,
              maxLength: hardLengthLimitsMm.get(connection.name)!,
            },
          )
          try {
            while (!candidateSearch.solved && !candidateSearch.failed) {
              candidateSearch.step()
              yield progressRoutes
            }
          } finally {
            if (!candidateSearch.solved && !candidateSearch.failed)
              candidateSearch.cancel()
          }
          if (
            candidateSearch.solved &&
            length(candidateSearch.result) > limits.get(connection.name)!
          ) {
            const bus = input.buses!.find((b) =>
              b.connectionNames.includes(connection.name),
            )!
            for (const name of bus.connectionNames)
              limits.set(
                name,
                Math.min(
                  length(candidateSearch.result) * 1.05,
                  hardLengthLimitsMm.get(name)!,
                ),
              )
          }
        }
        if (!candidateSearch.solved) continue
        const paths = [candidateSearch.result]
        if (visit > 1 && visit % 2 === 0 && limits.has(connection.name)) {
          const [a, b] = connection.pointsToConnect
          const vertical = Math.abs(b.y - a.y) >= Math.abs(b.x - a.x)
          const coordinates = [
            ...connections.flatMap((c) => c.pointsToConnect),
            ...input.obstacles
              .filter((o) => o.componentId)
              .flatMap((o) => [
                {
                  x: o.center.x - o.width / 2 - 0.6,
                  y: o.center.y - o.height / 2 - 0.6,
                },
                {
                  x: o.center.x + o.width / 2 + 0.6,
                  y: o.center.y + o.height / 2 + 0.6,
                },
              ]),
            ...[...routed.values()]
              .filter((t) => t.coupledSection)
              .flatMap((t) => t.route),
          ].map((p) => (vertical ? p.x : p.y))
          const low = Math.min(...coordinates) - (width + clearance) * 2
          const high = Math.max(...coordinates) + (width + clearance) * 2
          // Sweep interior corridors as well as the two outside channels.
          // A coprime traversal changes both axes on each retry without a
          // board-specific waypoint list or saved routing schedule.
          const trial = Math.floor(visit / 2) - 1
          const cross = low + ((high - low) * ((trial * 5) % 9)) / 8
          const along = [-0.15, 0.2, 0.5, 0.8, 1.15, 0.35, 0.65, 0.1, 0.9][
            trial % 9
          ]
          let waypoint = vertical
            ? { x: cross, y: a.y + (b.y - a.y) * along }
            : { x: a.x + (b.x - a.x) * along, y: cross }
          const generator = routeViaWaypoint(
            candidateScene,
            waypoint,
            routedCopper,
            congestionPenalty,
            histories.get(candidateLayer),
            limits.get(connection.name)!,
          )
          let step = generator.next()
          try {
            while (!step.done) {
              yield progressRoutes
              step = generator.next()
            }
          } finally {
            if (!step.done) generator.return(null)
          }
          if (step.value) paths.push(step.value)
        }
        for (const path of paths) {
          if (length(path) > hardLengthLimitsMm.get(connection.name)! + 1e-7)
            continue
          let hits = 0
          for (const other of routed.values()) {
            if (
              (connection.source_trace_id ?? connection.name) ===
              other.source_trace_id
            )
              continue
            if ((other.route[0] as Wire).layer !== candidateLayer) continue
            const hit = conflicts.firstConflict(
              path,
              other.route,
              (width + (other.route[0] as Wire).width) / 2 + clearance - 1e-8,
            )
            if (hit) hits++
          }
          const score = length(path) + hits * length(connection.pointsToConnect)
          const choice: { score: number; trace: Trace } = {
            score,
            trace: {
              type: "pcb_trace",
              pcb_trace_id: `bus_lane_${connection.name}`,
              connection_name: connection.name,
              source_trace_id: connection.source_trace_id ?? connection.name,
              route: path.map((p) => ({
                ...p,
                route_type: "wire",
                layer: candidateLayer,
                width,
              })),
            },
          }
          candidates.add(connection.name, [choice.trace])
          if (!bestChoice || score < bestChoice.score) bestChoice = choice
        }
      }
      if (!bestChoice && analyticFallback) {
        const analytic = routeAnalyticLane({
          input,
          connection,
          width,
          layers: available,
          hardCopper: sceneCopper,
          routedTraces: [...routed.values()],
          maxLengthMm: hardLengthLimitsMm.get(connection.name)!,
        })
        let step = analytic.next()
        while (!step.done) {
          yield progressRoutes
          step = analytic.next()
        }
        bestChoice = step.value
      }
      if (!bestChoice) {
        if (!certificatePaths.length) {
          const ended = yield* endWithoutRoute(iteration)
          if (ended !== undefined) return ended
          continue routing
        }
        // No candidate in this visit preserves the other terminals. Keep
        // exploring new waypoint/paired alternatives instead of committing a
        // route that closes a neighbor's only exit.
        for (const trace of previous) {
          routed.set(trace.connection_name!, trace)
          const restored = unit.connections.find(
            (c) => c.name === trace.connection_name,
          )!
          for (const point of restored.pointsToConnect)
            point.layer = (trace.route[0] as Wire).layer
        }
        queue.push(unit)
        reportProgress?.(iteration + 1, connections.length - routed.size)
        yield [...pairedTraces, ...routed.values()]
        continue routing
      }
      for (const point of connection.pointsToConnect)
        point.layer = (bestChoice.trace.route[0] as Wire).layer
      candidates.add(connection.name, [bestChoice.trace])
      routed.set(connection.name, bestChoice.trace)
    }
    const selected = candidates.select(unitNames, matchingGroups)
    if (selected) {
      routed.clear()
      for (const trace of selected) {
        routed.set(trace.connection_name!, trace)
        const connection = connections.find(
          (c) => c.name === trace.connection_name,
        )!
        for (const point of connection.pointsToConnect)
          point.layer = (trace.route[0] as Wire).layer
      }
    }
    const pending = new Set<string>()
    const lanes = [...routed.values()]
    for (let a = 0; a < lanes.length; a++)
      for (let b = 0; b < a; b++) {
        const first = lanes[a],
          second = lanes[b]
        if (
          first.source_trace_id &&
          first.source_trace_id === second.source_trace_id
        )
          continue
        const layer = (first.route[0] as Wire).layer
        if (layer !== (second.route[0] as Wire).layer) continue
        const required =
          ((first.route[0] as Wire).width + (second.route[0] as Wire).width) /
            2 +
          clearance
        const conflict = conflicts.firstConflict(
          first.route,
          second.route,
          required - 1e-8,
        )
        if (conflict) {
          const [i, j] = conflict
          pending.add(first.connection_name!)
          pending.add(second.connection_name!)
          searches
            .get(layer)!
            .penalizeIntersection(
              histories.get(layer)!,
              first.route[i - 1],
              first.route[i],
              second.route[j - 1],
              second.route[j],
              required * 1.25,
              true,
            )
        }
      }
    // Rip up only the conflicting older units; the new route remains in place.
    // All candidates remain available for conflict-constrained selection.
    if (pending.size) {
      for (const unit of units) {
        if (
          unit === currentUnit ||
          !unit.connections.some((c) => pending.has(c.name))
        )
          continue
        for (const c of unit.connections) routed.delete(c.name)
        if (!queue.includes(unit)) queue.push(unit)
      }
    }
    if (routed.size > bestCount) {
      bestCount = routed.size
      lastProgress = iteration
    }
    let missing = connections.length - routed.size
    // A nearly complete bus can have a small pocket sealed by otherwise legal
    // lanes. Repair the local hard-constraint assignment instead of repeating
    // whole-board soft-cost sweeps. The parent still owns the shared budget.
    if (
      missing > 0 &&
      missing <= 3 &&
      !flexibleTerminals &&
      closureAttempts < 6 &&
      iteration >= units.length * 2 &&
      iteration - lastClosureRepair >= units.length * 4 &&
      connections.every((c) => routed.has(c.name) || !pairedNames.has(c.name))
    ) {
      closureAttempts++
      lastClosureRepair = iteration
      const generator = repairLaneClosures(
        input,
        connections,
        [...fixedCopper, ...pairedCopper],
        [...routed.values()],
        traceWidths,
        {
          deferRetainedSelfClearance,
          maxSubsetSize: 5,
          maxSearches: 64,
          maxSearchSteps: 6000,
          maxLengths: ceilings,
        },
      )
      let step = generator.next()
      try {
        while (!step.done) {
          yield [...pairedTraces, ...routed.values()]
          step = generator.next()
        }
      } finally {
        if (!step.done) generator.return(null)
      }
      if (step.value) {
        routed.clear()
        for (const trace of step.value)
          routed.set(trace.connection_name!, trace)
        missing = 0
      }
    }
    if (
      missing > 0 &&
      missing <= 3 &&
      (!flexibleTerminals || hasLengthConstraints(input)) &&
      refinementAttempts < 2 &&
      iteration >=
        units.length *
          (input.buses?.length
            ? 8 + refinementAttempts * 4
            : 2 + refinementAttempts * 2) &&
      candidates.hasEveryUnit(unitNames)
    ) {
      refinementAttempts++
      const generator = refineRouteCandidates(
        input,
        [...fixedCopper, ...pairedCopper],
        traceWidths,
        candidates,
        unitNames,
        matchingGroups,
        terminalLayers,
      )
      let step = generator.next()
      try {
        while (!step.done) {
          yield [...pairedTraces, ...routed.values()]
          step = generator.next()
        }
      } finally {
        if (!step.done) generator.return(null)
      }
      if (step.value) {
        routed.clear()
        for (const trace of step.value) {
          routed.set(trace.connection_name!, trace)
          for (const point of connections.find(
            (c) => c.name === trace.connection_name,
          )!.pointsToConnect)
            point.layer = (trace.route[0] as Wire).layer
        }
        missing = 0
      }
    }
    reportProgress?.(iteration + 1, missing)
    yield [...pairedTraces, ...routed.values()]
    if (missing) continue
    if (protectNextWalledPad(iteration)) continue
    return yield* finish()
  }
  if (protecting) {
    abandonProtectedPad()
    return yield* finish()
  }
  return null
}
