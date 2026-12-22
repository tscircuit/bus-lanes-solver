import { alignPairLaunches } from "./align-pair-launches"
import { validateBoardBranches } from "./board-branches/route-board-branches"
import { allocateSignalLayers } from "./allocate-signal-layers"
import { getEscapeSiteReservations } from "./escape-site-reservations"
import { finishSurfaceTiming } from "./finish-surface-timing"
import {
  joinedSignalTraces,
  type FlexibleSignalState,
} from "./flexible-signal-state"
import { hasSharedPairNets } from "./has-shared-pair-nets"
import { initialSignalDogbones } from "./initial-signal-dogbones"
import { planSharedPairCorridors } from "./plan-shared-pair-corridors"
import { ownedSignalEscapes, signalDogboneOptions } from "./repair-bus-dogbones"
import { retargetGeneratedEscape } from "./retarget-generated-escape"
import { scopeInput } from "./scope-input"
import { getComponentPad } from "./get-component-pad"
import type { BusLanesPipelineOptions } from "./bus-lanes-pipeline-solver"
import type { ConnectionName, SimpleRouteJson, Trace } from "./types"

export function* matchCorridors({
  native,
  allocation,
  escapes,
  options,
}: {
  native: SimpleRouteJson
  allocation: SimpleRouteJson
  escapes: Trace[]
  options: BusLanesPipelineOptions
}): Generator<void, FlexibleSignalState | null> {
  const names = new Set(
    native.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  const timing = scopeInput(native, names)
  const generated = escapes.filter((t) => names.has(t.connection_name!))
  const local = hasSharedPairNets(native)
    ? allocation
    : scopeInput(allocation, names)
  const terminalLayers = new Map(
    local.connections.map((c) => [c.name, [c.pointsToConnect[0].layer]]),
  )
  const plans = planSharedPairCorridors({
    input: { ...local, traces: generated },
    nativeInput: native,
    generatedEscapes: generated,
    terminalLayers,
    freshDogbones: true,
    preferPackageOnlyTuning: true,
  })
  for (const plan of plans) {
    if (!plan) {
      yield
      continue
    }
    const byName = new Map(plan.traces.map((t) => [t.connection_name, t]))
    const approaches: Trace[] = []
    for (const escape of plan.escapes) {
      const start = byName.get(escape.connection_name)?.route[0]
      if (start?.route_type === "wire")
        approaches.push(retargetGeneratedEscape(escape, start.layer))
    }
    const matched = yield* finishSurfaceTiming(
      {
        native: timing,
        pending: local,
        escapes: approaches,
        retained: plan.traces,
        traces: [],
      },
      options,
      { preserveTiming: true },
    )
    if (matched) return matched
  }
  return null
}

export function* reserveBranchPairs({
  request,
  options,
}: {
  request: SimpleRouteJson
  options: BusLanesPipelineOptions
}): Generator<void, Trace[] | null> {
  let native = request
  if (options.reserveEscapeSites)
    native = {
      ...request,
      obstacles: [...request.obstacles, ...getEscapeSiteReservations(request)],
    }
  const { targets } = allocateSignalLayers(native, 0)
  const bones = initialSignalDogbones(
    native,
    signalDogboneOptions(native, targets),
    0,
  )
  let escapes = ownedSignalEscapes(native, bones.traces)
  let allocation: SimpleRouteJson = {
    ...native,
    connections: bones.connections as SimpleRouteJson["connections"],
  }
  const split = separatePackages(native)
  if (
    native.connections.some((c) => c.pointsToConnect.length > 2) &&
    !hasSharedPairNets(native)
  ) {
    const aligned = alignPairLaunches({
      native,
      allocation,
      escapes,
      targets,
      split,
    })
    escapes = aligned.escapes
    allocation = aligned.allocation
  }
  if (!split.size || hasSharedPairNets(native)) {
    const matched = yield* matchCorridors({
      native,
      allocation,
      escapes,
      options,
    })
    return matched && joinedSignalTraces(matched)
  }
  const rest = new Set(
    native.connections.map((c) => c.name).filter((name) => !split.has(name)),
  )
  const retained = yield* matchCorridors({
    native: scopeInput(native, rest),
    allocation,
    escapes,
    options,
  })

  if (!retained) return null
  const ends = scopeInput(native, split)
  const settings = signalDogboneOptions(ends, targets)
  const candidates = [0, 1, 2, 3].map((attempt) =>
    initialSignalDogbones(ends, settings, attempt),
  )

  for (const launches of candidates.sort(
    (a, b) => carrierSpan(a) - carrierSpan(b),
  )) {
    const pair = yield* matchCorridors({
      native: ends,
      allocation: {
        ...ends,
        connections: launches.connections as SimpleRouteJson["connections"],
      },
      escapes: ownedSignalEscapes(ends, launches.traces),
      options,
    })

    if (!pair) continue
    const traces = [
      ...joinedSignalTraces(retained),
      ...joinedSignalTraces(pair),
    ]
    const paired = scopeInput(
      native,
      new Set(native.differentialPairs?.flatMap((p) => p.connectionNames)),
    )
    const clearance =
      native.minTraceToPadEdgeClearance ?? native.defaultObstacleMargin ?? 0.075
    if (
      validateBoardBranches(
        { ...paired, defaultObstacleMargin: clearance },
        traces,
      )
    )
      return traces
  }
  return null
}

// When the pair starts on separate packages (for example two series
// resistors), its short fanout can rotate independently of the ball array.
function separatePackages(input: SimpleRouteJson): Set<ConnectionName> {
  const byName = new Map(input.connections.map((c) => [c.name, c]))
  const split = new Set<ConnectionName>()
  for (const pair of input.differentialPairs ?? []) {
    const packages = new Set<string>()
    for (const name of pair.connectionNames) {
      const connection = byName.get(name)!
      for (const point of connection.pointsToConnect) {
        const id = getComponentPad({ input, connection, point })?.componentId
        if (id) packages.add(id)
      }
    }
    if (packages.size > 2)
      for (const name of pair.connectionNames) split.add(name)
  }
  return split
}

function carrierSpan(
  launches: ReturnType<typeof initialSignalDogbones>,
): number {
  let span = 0
  for (const connection of launches.connections) {
    const [a, b] = connection.pointsToConnect
    span += Math.hypot(a.x - b.x, a.y - b.y)
  }
  return span
}
