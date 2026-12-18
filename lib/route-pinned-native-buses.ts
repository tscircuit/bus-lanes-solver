import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import { nativeGroupCenterlines } from "./native-group-centerlines"
import { planNativePairedCarriers } from "./plan-native-paired-carriers"
import {
  getCopperLayerNames,
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import { NativeCarrierRouter } from "./native-carrier-router"
import { cleanNativeCarrierSignal } from "./native-carrier-tuning"
import { length } from "./geometry"
import { isUnroutedComponentPad } from "./is-unrouted-component-pad"
import { busLengthReports, pairLengthReports } from "./route-lengths"
import { exteriorPairSpacingReports } from "./exterior-pair-spacing"
import { generatedTraceTerminalViasAreClear } from "./terminal-via-clearance"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { initialSignalDogbones } from "./initial-signal-dogbones"
import {
  matchNativeCarrierSignals,
  type NativeCarrierProgress,
} from "./match-native-carrier-signals"
import { packageApproachRegions, pointInBox } from "./package-approach-regions"
import type { NativeSingleCarrierOptions } from "./route-matched-native-single-carrier"
import type {
  Bus,
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Trace,
} from "./types"

/** Fresh, disjoint timing groups pinned to individual non-pad copper carriers. Different
 * groups may share a carrier or connect different axis-aligned package pairs.
 * Existing fanouts and overlapping timing groups retain their original path. */
export function pinnedNativeBusesEligible(input: SimpleRouteJson) {
  // Anchored native windows currently model range skew only.
  if (input.buses?.some((bus) => bus.skewReference !== undefined)) return false
  const owners = new Set(
    input.connections.flatMap((connection) => [
      ...getConnectionCopperOwners({ input, connection }),
    ]),
  )
  if (
    input.traces?.some(
      (trace) =>
        !trace.route.length ||
        (!trace.connection_name && !trace.source_trace_id) ||
        [trace.connection_name, trace.source_trace_id].some(
          (owner) => owner !== undefined && owners.has(owner),
        ),
    ) ||
    !input.connections.length ||
    !input.buses?.length ||
    input.allowedLayers?.some(
      (l) => !getCopperLayerNames(input.layerCount).includes(l),
    )
  )
    return false
  const names = input.buses.flatMap((b) => b.connectionNames)
  if (
    names.length !== input.connections.length ||
    new Set(names).size !== names.length ||
    input.connections.some(
      (c) =>
        !names.includes(c.name) ||
        c.pointsToConnect.length !== 2 ||
        c.pointsToConnect.some(
          (p) => p.layer !== "top" || !isUnroutedComponentPad(input, c, p),
        ) ||
        (c.width ?? c.nominalTraceWidth ?? input.minTraceWidth) !==
          input.minTraceWidth,
    )
  )
    return false
  const regions = packageApproachRegions(input, 0)
  return (
    input.buses.every((bus) => {
      const members = input.connections.filter((c) =>
        bus.connectionNames.includes(c.name),
      )
      if (
        !members.length ||
        (bus.traceWidth !== undefined && bus.traceWidth !== input.minTraceWidth)
      )
        return false
      const layer = effectiveCarrierLayers(input, members[0])
      if (
        layer.length !== 1 ||
        (!/^inner\d+$/.test(layer[0]) && layer[0] !== "bottom") ||
        members.some(
          (c) => effectiveCarrierLayers(input, c).join() !== layer.join(),
        )
      )
        return false
      const pairs = (input.differentialPairs ?? []).filter((p) =>
        p.connectionNames.some((n) => bus.connectionNames.includes(n)),
      )
      if (
        pairs.length > 1 ||
        pairs.some(
          (p) =>
            !p.connectionNames.every((n) => bus.connectionNames.includes(n)),
        )
      )
        return false
      const a = regions.find((r) =>
          pointInBox(members[0].pointsToConnect[0], r.pads),
        ),
        b = regions.find((r) =>
          pointInBox(members[0].pointsToConnect[1], r.pads),
        )
      return (
        !!a &&
        !!b &&
        a !== b &&
        (Math.abs(a.pads.minX + a.pads.maxX - b.pads.minX - b.pads.maxX) <
          1e-8 ||
          Math.abs(a.pads.minY + a.pads.maxY - b.pads.minY - b.pads.maxY) <
            1e-8) &&
        members.every(
          (c) =>
            pointInBox(c.pointsToConnect[0], a.pads) &&
            pointInBox(c.pointsToConnect[1], b.pads),
        )
      )
    }) &&
    (input.differentialPairs ?? []).every((p) =>
      p.connectionNames.every((n) => names.includes(n)),
    )
  )
}

/** Reserve every local escape before allocating coupled trunks. Reservations
 * protect later groups, but only complete, matched routes become fixed copper.
 * No component, input layer restriction or timing requirement is changed. */
export function* routePinnedNativeBuses(
  input: SimpleRouteJson,
  options: NativeSingleCarrierOptions = {},
  progress?: (s: NativeCarrierProgress) => void,
): Generator<void, Trace[] | null> {
  const targets = new Map(
    input.connections.map((c) => [c.name, effectiveCarrierLayers(input, c)[0]]),
  )
  const fanout = initialSignalDogbones(
    input,
    {
      targetLayers: targets,
      viaDiameter: input.minViaPadDiameter ?? 0.3,
      viaHoleDiameter: input.minViaHoleDiameter ?? 0.15,
      traceWidth: input.minTraceWidth,
      clearance:
        input.minTraceToPadEdgeClearance ??
        input.defaultObstacleMargin ??
        0.075,
      holeToHoleClearance: input.minViaHoleEdgeToViaHoleEdgeClearance,
      boardEdgeClearance: input.minBoardEdgeClearance,
    },
    options.fanoutAttempt ?? 0,
  )
  const reservations = fanout.traces as Trace[]
  const completed: Trace[] = []
  const packageRegions = packageApproachRegions(
    input,
    input.minTraceWidth +
      Math.max(
        0,
        ...(input.differentialPairs ?? []).map((p) => p.traceGap ?? 0.1),
      ) /
        2 +
      (input.minTraceToPadEdgeClearance ?? 0.075),
  )
  const groups = input.buses!.map((bus) => {
    const connections = input.connections.filter((c) =>
      bus.connectionNames.includes(c.name),
    )
    const pairs = (input.differentialPairs ?? []).filter((p) =>
      p.connectionNames.every((n) => bus.connectionNames.includes(n)),
    )
    const regions = packageRegions.filter((r) =>
      connections.some((c) =>
        c.pointsToConnect.some((p) => pointInBox(p, r.pads)),
      ),
    )
    const margin = 20 * (input.minViaPadDiameter ?? 0.3)
    const routingBounds = {
      minX: Math.max(
        input.bounds.minX,
        Math.min(...regions.map((r) => r.copper.minX)) - margin,
      ),
      maxX: Math.min(
        input.bounds.maxX,
        Math.max(...regions.map((r) => r.copper.maxX)) + margin,
      ),
      minY: Math.max(
        input.bounds.minY,
        Math.min(...regions.map((r) => r.copper.minY)) - margin,
      ),
      maxY: Math.min(
        input.bounds.maxY,
        Math.max(...regions.map((r) => r.copper.maxY)) + margin,
      ),
    }
    const config = {
      ...options,
      routingBounds: options.routingBounds ?? routingBounds,
      gridStep: options.gridStep ?? input.minTraceWidth / 2,
      fixedConnections: [
        ...input.connections,
        ...(options.fixedConnections ?? []),
      ],
      balanceApproaches:
        options.balanceApproaches ??
        pairs.some((pair) => pair.maxUncoupledLength !== undefined),
      busTargetLength:
        options.busTargetLengths?.[bus.busId] ??
        options.busTargetLength ??
        (pairs.length && Number.isFinite(bus.maxLength)
          ? ((bus.minLength ?? 0) > 0
              ? ((bus.minLength ?? 0) + bus.maxLength!) / 2
              : bus.maxLength! - input.minTraceWidth / 2) -
            Math.max(...pairs.map((pair) => pair.lengthTolerance))
          : undefined),
      insetHandoffs: true,
      protectPairedTerminalVias: true,
      packageRegions,
      maxExpansionsPerRoute: options.maxExpansionsPerRoute ?? 300000,
      maxApproachPasses: options.maxApproachPasses ?? 50,
      maxTuningCandidates: options.maxTuningCandidates ?? 8192,
      maxPasses: options.maxPasses ?? 24,
      maxLocalPasses: options.maxLocalPasses ?? 16,
    }
    return { bus, connections, pairs, config }
  })
  const pairedByBus = new Map<
    NonNullable<SimpleRouteJson["buses"]>[number]["busId"],
    Trace[]
  >()
  // Every coupled backbone is reserved before ordinary lanes can close a later
  // package exit. A per-bus timing bank must not strand another bus's strobe.
  // Deep package terminals have fewer legal through-barrel exits. Allocate
  // those bounded pairs before shallower pairs consume their escape space.
  const coupledGroups = groups
    .filter((group) => group.pairs.length)
    .map((group) => ({
      ...group,
      escapeDepth: group.pairs.some(
        (pair) => pair.maxUncoupledLength !== undefined,
      )
        ? group.pairs
            .flatMap((pair) => pair.connectionNames)
            .reduce(
              (depth, name) =>
                depth +
                group.connections
                  .find((connection) => connection.name === name)!
                  .pointsToConnect.reduce((sum, point) => {
                    const field = packageRegions.find((region) =>
                      pointInBox(point, region.pads),
                    )!.pads
                    return (
                      sum +
                      Math.min(
                        point.x - field.minX,
                        field.maxX - point.x,
                        point.y - field.minY,
                        field.maxY - point.y,
                      )
                    )
                  }, 0),
              0,
            )
        : 0,
    }))
    .sort((a, b) => b.escapeDepth - a.escapeDepth)
  if (
    !(yield* planCoupledNativeBusGroups({
      input,
      coupledGroups,
      targets,
      pairedByBus,
      completed,
      reservations,
      packageRegions,
      options,
      progress,
    }))
  )
    return null
  // Negotiate every ordinary lane sharing a carrier together. Freezing one
  // byte's timing bank before its neighbors can trap a later data/command bus.
  // Negotiate unanchored command cohorts before data escapes become fixed.
  const carriers = [...new Set(targets.values())].sort((a, b) => {
    if (options.carrierOrder?.length) {
      const firstIndex = options.carrierOrder.indexOf(a)
      const secondIndex = options.carrierOrder.indexOf(b)
      const priority =
        (firstIndex < 0 ? options.carrierOrder.length : firstIndex) -
        (secondIndex < 0 ? options.carrierOrder.length : secondIndex)
      if (priority) return priority
    }
    return (
      Number(
        groups.some(
          (g) => targets.get(g.connections[0].name) === b && !g.pairs.length,
        ),
      ) -
        Number(
          groups.some(
            (g) => targets.get(g.connections[0].name) === a && !g.pairs.length,
          ),
        ) ||
      Number(
        groups.some(
          (g) => targets.get(g.connections[0].name) === b && g.pairs.length > 0,
        ),
      ) -
        Number(
          groups.some(
            (g) =>
              targets.get(g.connections[0].name) === a && g.pairs.length > 0,
          ),
        )
    )
  })
  for (const carrier of carriers) {
    const cohort = groups.filter(
      (g) => targets.get(g.connections[0].name) === carrier,
    )
    const names = new Set(cohort.flatMap((g) => g.bus.connectionNames))
    const fixed = getPinnedNativeFixedTraces({
      input,
      completed,
      reservations,
      excluded: names,
    })
    const paired = cohort.flatMap((g) => pairedByBus.get(g.bus.busId) ?? [])
    const local: SimpleRouteJson = {
      ...input,
      allowedLayers: [carrier],
      connections: input.connections.filter((c) => names.has(c.name)),
      buses: cohort.map((g) => g.bus),
      differentialPairs: cohort.flatMap((g) => g.pairs),
      traces: fixed,
    }
    progress?.({
      stage: "pinned_carrier_matching",
      pass: 0,
      collisions: 0,
      unfinished: local.connections
        .filter((c) => !paired.some((t) => t.connection_name === c.name))
        .map((c) => c.name),
      traces: completed,
      groupName: carrier,
      completedConnections: completed.length,
    })
    const unanchored = cohort.filter((g) => !g.pairs.length)
    const step =
      options.gridStep ?? input.minTraceWidth / (unanchored.length ? 3 : 2)
    const boxes = cohort.map((g) => g.config.routingBounds)
    const bounds = {
      minX: Math.min(...boxes.map((b) => b.minX)),
      maxX: Math.max(...boxes.map((b) => b.maxX)),
      minY: Math.min(...boxes.map((b) => b.minY)),
      maxY: Math.max(...boxes.map((b) => b.maxY)),
    }
    const localEscapes = reservations.filter(
      (trace) =>
        names.has(trace.connection_name!) &&
        !paired.some((pair) => pair.connection_name === trace.connection_name),
    )
    const config = {
      ...cohort[0].config,
      adaptiveRepair: true,
      gridStep: step,
      fineGridStep:
        options.fineGridStep ??
        input.minTraceWidth /
          (cohort.some(
            (group) =>
              (group.bus.minLength ?? 0) > 0 ||
              group.bus.maxLength !== undefined,
          )
            ? 4
            : 3),
      routingBounds: bounds,
      maxExpansionsPerRoute:
        options.maxExpansionsPerRoute ?? (unanchored.length ? 1500000 : 500000),
    }
    const report = (state: NativeCarrierProgress) =>
      progress?.({
        ...state,
        groupName: carrier,
        completedConnections: completed.length,
        traces: [
          ...fixed.filter((t) => completed.includes(t)),
          ...state.traces,
        ],
      })
    const seed: Trace[] = []
    const busTargetLengths: Record<string, number> = {
      ...options.busTargetLengths,
    }
    const clearTopologyFirst =
      unanchored.some(
        (group) =>
          (group.bus.minLength ?? 0) > 0 || group.bus.maxLength !== undefined,
      ) &&
      cohort.every(
        (group) => !group.pairs.length || group.connections.length === 2,
      )
    if (clearTopologyFirst) {
      // Command buses have no strobe length anchor. Establish a physically
      // clear topology before choosing their timing targets; independently
      // tuned shortest paths otherwise fill each other's only package exits.
      // These provisional paths remain internal. Original timing constraints
      // are restored for matching and checked again at full-board acceptance.
      let clear = yield* matchNativeCarrierSignals(
        { ...local, buses: [], differentialPairs: [] },
        paired,
        config,
        (state) => report({ ...state, stage: `pinned_clear_${state.stage}` }),
      )
      if (!clear)
        clear = yield* matchNativeCarrierSignals(
          { ...local, buses: [], differentialPairs: [] },
          paired,
          { ...config, reservedEscapes: localEscapes },
          (state) =>
            report({ ...state, stage: `pinned_reserved_clear_${state.stage}` }),
        )
      if (!clear) return null
      const pairedNames = new Set(paired.map((trace) => trace.connection_name))
      seed.push(
        ...clear.filter((trace) => !pairedNames.has(trace.connection_name)),
      )
      for (const group of unanchored)
        busTargetLengths[group.bus.busId] ??= Math.max(
          group.bus.minLength ?? 0,
          Math.ceil(
            Math.max(
              ...seed
                .filter((trace) =>
                  group.bus.connectionNames.includes(trace.connection_name!),
                )
                .map((trace) => length(trace.route)),
            ),
          ),
        )
    } else if (unanchored.length) {
      const cells =
        (Math.ceil((bounds.maxX - bounds.minX) / step) + 1) *
        (Math.ceil((bounds.maxY - bounds.minY) / step) + 1)
      const searchInput = { ...local, traces: [...fixed, ...paired] }
      const router = new NativeCarrierRouter({
        input: searchInput,
        step: step,
        history: [new Float32Array(cells), new Float32Array(cells)],
        routingBounds: bounds,
      })
      for (const group of unanchored) {
        const lengths: number[] = []
        for (const c of group.connections) {
          const raw = yield* router.route(c, {
            maxExpansions: config.maxExpansionsPerRoute,
          })
          if (!raw) return null
          const clean = cleanNativeCarrierSignal(
            searchInput,
            c,
            raw.trace,
            [],
            true,
          )
          if (!clean) return null
          seed.push(clean)
          lengths.push(length(clean.route))
        }
        busTargetLengths[group.bus.busId] ??= Math.max(
          group.bus.minLength ?? 0,
          Math.ceil(Math.max(...lengths) * 1.5),
        )
      }
    }
    let result = yield* matchNativeCarrierSignals(
      local,
      paired,
      {
        ...config,
        preserveExistingRoutes:
          options.preserveExistingRoutes ?? clearTopologyFirst,
        busTargetLengths,
        deferSearchLengthBound:
          options.deferSearchLengthBound ?? !!unanchored.length,
      },
      report,
      seed,
    )
    // Earlier cohorts may consume every grid-aligned replacement via while
    // leaving the fanout solver's original sites intact. Retry those exact
    // native handoffs; do not weaken timing, clearance or final acceptance.
    if (!result)
      result = yield* matchNativeCarrierSignals(
        local,
        paired,
        {
          ...config,
          reservedEscapes: localEscapes,
          preserveExistingRoutes:
            options.preserveExistingRoutes ?? clearTopologyFirst,
          busTargetLengths,
          deferSearchLengthBound:
            options.deferSearchLengthBound ?? !!unanchored.length,
        },
        (state) =>
          report({ ...state, stage: `pinned_reserved_${state.stage}` }),
        seed,
      )
    if (!result) return null
    for (let i = completed.length - 1; i >= 0; i--)
      if (names.has(completed[i].connection_name!)) completed.splice(i, 1)
    completed.push(...result)
  }
  if (
    completed.length !== input.connections.length ||
    input.connections.some(
      (c) => completed.filter((t) => t.connection_name === c.name).length !== 1,
    ) ||
    !completed.every(
      (trace) =>
        joinedSignalGeometryIsValid({ input, trace }) &&
        generatedTraceTerminalViasAreClear(input, trace),
    ) ||
    busLengthReports(input, completed).some(
      (b) =>
        !b.aboveMinimumLength ||
        !b.withinLengthLimit ||
        (b.toleranceMm !== null && !b.matched),
    ) ||
    pairLengthReports(input, completed).some((p) => !p.matched) ||
    exteriorPairSpacingReports(input, completed).some(
      (p) => !p.applicable || !p.matched,
    )
  )
    return null
  if (
    !validateOriginalEndpointConnectivity({
      inputSrj: input,
      routedSrj: { ...input, traces: completed },
    } as never).valid
  )
    return null
  const physicalInput = {
    ...input,
    connections: [...input.connections, ...(options.fixedConnections ?? [])],
  }
  const drc = validateRoutedCopperDrc({
    inputSrj: physicalInput,
    routedSrj: {
      ...physicalInput,
      traces: [...(input.traces ?? []), ...completed],
    },
    clearance:
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075,
    allowBlindAndBuriedVias: false,
  } as never)
  return drc.valid ? completed : null
}

/** Keep supplied copper and uncompleted package escapes immutable. */
function getPinnedNativeFixedTraces({
  input,
  completed,
  reservations,
  excluded,
}: {
  input: SimpleRouteJson
  completed: Trace[]
  reservations: Trace[]
  excluded: ReadonlySet<ConnectionName>
}): Trace[] {
  const done = new Set(completed.map((trace) => trace.connection_name))
  return [
    ...(input.traces ?? []),
    ...completed.filter((trace) => !excluded.has(trace.connection_name!)),
    ...reservations.filter(
      (trace) =>
        !done.has(trace.connection_name) &&
        !excluded.has(trace.connection_name!),
    ),
  ]
}

/** Reserve all paired backbones before ordinary lanes close later exits.
 * Geometry is board-world mm (+X right, +Y up); backtracking releases only
 * generated candidates, never supplied copper or reserved package escapes. */
function* planCoupledNativeBusGroups(params: {
  index?: number
  input: SimpleRouteJson
  coupledGroups: Array<{
    bus: Bus
    connections: Connection[]
    pairs: NonNullable<SimpleRouteJson["differentialPairs"]>
    config: NativeSingleCarrierOptions & { gridStep: number }
  }>
  targets: ReadonlyMap<ConnectionName, string>
  pairedByBus: Map<Bus["busId"], Trace[]>
  completed: Trace[]
  reservations: Trace[]
  packageRegions: ReturnType<typeof packageApproachRegions>
  options: NativeSingleCarrierOptions
  progress?: (state: NativeCarrierProgress) => void
}): Generator<void, boolean> {
  const {
    index = 0,
    input,
    coupledGroups,
    targets,
    pairedByBus,
    completed,
    reservations,
    packageRegions,
    options,
    progress,
  } = params
  if (index === coupledGroups.length) return true
  const group = coupledGroups[index]
  const pairNames = new Set(group.pairs.flatMap((p) => p.connectionNames))
  const local: SimpleRouteJson = {
    ...input,
    allowedLayers: [targets.get(group.connections[0].name)!],
    connections: group.connections,
    buses: [group.bus],
    differentialPairs: group.pairs,
    traces: getPinnedNativeFixedTraces({
      input,
      completed,
      reservations,
      excluded: pairNames,
    }),
  }
  const centers = nativeGroupCenterlines(local, {
    packageRegions,
    preferLateralDoglegs: true,
    allowReversedRails: true,
  })
  let paired: Trace[] | null = null
  for (const [attempt, centerlines] of centers.entries()) {
    progress?.({
      stage: "pinned_bus_pair",
      pass: attempt,
      collisions: 0,
      unfinished: group.pairs.flatMap((p) => p.connectionNames),
      traces: completed,
      groupName: group.bus.name ?? group.bus.busId,
      completedConnections: completed.length,
    })
    // A denser grid can choose a different via approach, not merely refine
    // the previous one. Try the native trace-width grid before abandoning a
    // corridor, while leaving ordinary carrier matching on its finer grid.
    const gridSteps =
      options.gridStep === undefined
        ? [...new Set([group.config.gridStep, input.minTraceWidth])]
        : [group.config.gridStep]
    for (const gridStep of gridSteps) {
      for (const reversePairRails of [false, true]) {
        paired = yield* planNativePairedCarriers(local, {
          ...group.config,
          centerlines,
          gridStep,
          reversePairRails,
        })
        if (
          paired?.some(
            (trace) => !joinedSignalGeometryIsValid({ input, trace }),
          )
        )
          paired = null
        if (!paired) continue
        pairedByBus.set(group.bus.busId, paired)
        const start = completed.length
        completed.push(...paired)
        if (yield* planCoupledNativeBusGroups({ ...params, index: index + 1 }))
          return true
        // Only generated candidates are released. Supplied copper and every
        // later package's reserved escape remain immutable during backtracking.
        completed.splice(start)
        pairedByBus.delete(group.bus.busId)
      }
    }
  }
  return false
}
