import { nativeGroupCenterlines } from "./native-group-centerlines"
import { planNativePairedCarriers } from "./plan-native-paired-carriers"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import type { NativeCarrierProgress } from "./match-native-carrier-signals"
import type { NativeSingleCarrierOptions } from "./route-matched-native-single-carrier"
import type { packageApproachRegions } from "./package-approach-regions"
import type {
  Bus,
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Trace,
} from "./types"

/** Keep supplied copper and uncompleted package escapes immutable. */
export function getPinnedNativeFixedTraces({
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
export function* planCoupledNativeBusGroups(params: {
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
