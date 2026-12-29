import { preferPairCorridors } from "./prefer-pair-corridors"
import { planPairTransitions } from "./plan-pair-transitions"
import { validateBoardBranches } from "./board-branches/route-board-branches"
import { carrierCompactionView } from "./carrier-compaction-view"
import { finishPairTiming } from "./finish-surface-timing"
import { signalLayers } from "./flexible-signal-state"
import { joinSignalEscapes } from "./join-signal-escapes"
import {
  negotiateBranchChannels,
  octileDistance,
} from "./negotiate-surface-channels"
import { pairCouplingReports } from "./pair-coupling"
import { scopeInput } from "./scope-input"
import {
  rawChannelTrace,
  type ChannelBranch,
} from "@tscircuit/solver-utils/connection-tree-routing/internals"
import { type BranchAccess, branchAccess } from "./branch-access"
import { signalWidth } from "./repair-bus-dogbones"
import {
  busLengthReports,
  pairLengthReports,
  hasBusLengthConstraints,
} from "./route-lengths"
import { finishSurfaceBridge } from "./route-surface-bridge"
import {
  type SurfaceChannelGrid,
  buildSurfaceChannelGrid,
} from "./surface-channel-grid"
import { fixedCopper } from "./vector-scene"
import type {
  SimpleRouteJson,
  Trace,
  ConnectionName,
  Connection,
} from "./types"
import type { BusLanesPipelineOptions } from "./bus-lanes-pipeline-solver"
import { reserveBranchPairs } from "./reserve-branch-pairs"

function* matchPairLengths({
  input,
  traces,
  options,
  paired,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  options: BusLanesPipelineOptions
  paired: Set<ConnectionName>
}): Generator<void, Trace[] | null> {
  const fixed = traces.filter((t) => !paired.has(t.connection_name!))
  const view = carrierCompactionView({
    input: { ...scopeInput(input, paired), traces: fixed },
    traces: traces.filter((t) => paired.has(t.connection_name!)),
  })
  if (!view) return null
  const state = yield* finishPairTiming({
    state: {
      native: view.input,
      pending: view.input,
      retained: [],
      traces: view.carriers,
      escapes: [],
    },
    options,
    preserveTiming: true,
  })
  if (!state) return null
  const byName = new Map(
    [...state.retained, ...state.traces].map((t) => [t.connection_name, t]),
  )
  return [
    ...fixed,
    ...view.join(view.carriers.map((t) => byName.get(t.connection_name)!)),
  ]
}

function finishBranches({
  input,
  raw,
  paired,
  reservations,
}: {
  input: SimpleRouteJson
  reservations: Trace[]
  raw: { connection: Connection; trace: Trace }[]
  paired: Trace[]
}): Trace[] | null {
  const copper = fixedCopper({
    ...input,
    traces: [...paired, ...reservations, ...raw.map((r) => r.trace)],
  })
  const traces = paired.slice()
  for (const { connection, trace } of raw) {
    const via = trace.route.find((p) => p.route_type === "via")
    const start = trace.route[0]
    if (start?.route_type !== "wire") return null
    const surface = start.layer
    const opposite = surface === "top" ? "bottom" : "top"
    const result = finishSurfaceBridge({
      input,
      connection,
      route: trace.route,
      bridgeLayer: via?.to_layer ?? opposite,
      refinementCopper: copper.filter(
        (p) => !p.owners.includes(connection.name),
      ),
    })
    if (!result) return null
    const joined = joinSignalEscapes(result.carrier, result.escapes)
    joined.pcb_trace_id = trace.pcb_trace_id
    copper.push(...fixedCopper({ ...input, obstacles: [], traces: [joined] }))
    traces.push(joined)
  }
  return traces
}

function collectBranches({
  input,
  grid,
  demands,
  trees,
}: {
  input: SimpleRouteJson
  grid: SurfaceChannelGrid
  demands: BranchAccess[]
  trees: ChannelBranch[][]
}): { raw: { connection: Connection; trace: Trace }[]; reservations: Trace[] } {
  const reservations: Trace[] = []
  const raw: { connection: Connection; trace: Trace }[] = []
  for (const [index, branches] of trees.entries()) {
    const { connection, reservation } = demands[index]
    for (const [leg, { from, to, path }] of branches.entries()) {
      const trace = rawChannelTrace({
        input,
        connection: { ...connection, pointsToConnect: [from, to] },
        grid,
        cells: path.cells,
      })
      trace.pcb_trace_id = "bus_branch_" + index + "_" + leg
      if (reservation || leg >= connection.pointsToConnect.length - 1)
        reservations.push(trace)
      else raw.push({ connection, trace })
    }
  }
  return { raw, reservations }
}

/** Negotiate all legs of each branched bus together, before a point-to-point
 * route can close a tap. Supplied copper and explicit timing paths stay in
 * the existing fixed-handoff and path-aware planners. */
export function* routeBranchChannels({
  input,
  request,
  options,
}: {
  input: SimpleRouteJson
  request: SimpleRouteJson
  options: BusLanesPipelineOptions
}): Generator<void, Trace[] | null> {
  const pairs = input.differentialPairs
  if (
    !pairs?.length ||
    options.fanout === "none" ||
    options.goal === "connectivity" ||
    input.layerCount <= 2 ||
    input.traces?.length ||
    input.allowBlindAndBuriedVias ||
    input.allowViaInPad ||
    input.pendingRoutingAccess?.some((p) => p.buses?.length) ||
    input.outline?.length
  )
    return null
  const paired = new Set(pairs.flatMap((p) => p.connectionNames))
  const coupled = pairs.some(
    (p) => p.traceGap !== undefined || p.maxUncoupledLength !== undefined,
  )
  for (const bus of input.buses ?? []) {
    if (bus.preferredLayer || bus.preferredLayers?.length) return null
    if (
      bus.lengthMatchingPaths?.some((path) => !paired.has(path.connectionName))
    )
      return null
    if (
      hasBusLengthConstraints(bus) &&
      bus.connectionNames.some((n) => !paired.has(n))
    )
      return null
  }
  const preferred = preferPairCorridors(input)
  if (preferred) {
    const result = yield* negotiateBranches({
      input: preferred,
      request: preferred,
      paired,
      options,
      coupled: true,
    })
    if (result) return result
  }
  return yield* negotiateBranches({ input, request, paired, options, coupled })
}

function* negotiateBranches({
  input,
  request,
  paired,
  options,
  coupled,
}: {
  input: SimpleRouteJson
  request: SimpleRouteJson
  paired: Set<ConnectionName>
  options: BusLanesPipelineOptions
  coupled: boolean
}): Generator<void, Trace[] | null> {
  const connections = input.connections.filter(
    (c) => !coupled || !paired.has(c.name),
  )
  if (!connections.length) return null
  const layers = new Set<string>()
  for (const connection of connections) {
    const allowed = signalLayers(input, connection)
    if (
      connection.pointsToConnect.some(
        (p) => p.layers || !allowed.includes(p.layer),
      )
    )
      return null
    for (const layer of allowed) layers.add(layer)
  }
  let references: Trace[] = []
  if (coupled) {
    const reserved = yield* reserveBranchPairs({ request, options })
    if (!reserved) return null
    references = reserved
  }

  const demands = branchAccess({
    input,
    connections,
    references,
    width: signalWidth(input, connections[0]),
  })
  const longest = Math.max(
    ...connections.map((c) =>
      octileDistance(c.pointsToConnect[0], c.pointsToConnect[1]),
    ),
  )
  for (const fine of [false, true]) {
    const grid = buildSurfaceChannelGrid({
      input: { ...input, traces: references },
      connections: demands.map((d) => d.connection),
      signalLayers: layers,
      alignLaunches: true,
      fine,
    })
    if (!grid) continue
    const channels = demands.map((d) => ({
      ...d,
      carriers: signalLayers(input, d.connection)
        .map((layer) => grid.layers.indexOf(layer))
        .filter((i) => i >= 0),
      allowDirect: true,
      maxLength: longest * 2,
    }))
    planPairTransitions({
      pairs: input.differentialPairs,
      channels,
      layers: grid.layers,
    })
    const trees = yield* negotiateBranchChannels({ grid, channels })
    if (!trees) continue
    const { raw, reservations } = collectBranches({
      input,
      grid,
      demands,
      trees,
    })
    let traces = finishBranches({
      input,
      raw,
      paired: references,
      reservations,
    })
    if (!traces) return null
    if (!coupled)
      traces = yield* matchPairLengths({ input, traces, options, paired })
    if (!traces) return null
    const reports = [
      ...busLengthReports(input, traces),
      ...pairLengthReports(input, traces),
    ]
    for (const report of reports) {
      if (!report.aboveMinimumLength || !report.withinLengthLimit) return null
      if (report.toleranceMm !== null && !report.matched) return null
    }
    if (pairCouplingReports(input, traces).some((p) => !p.matched)) return null
    const clearance =
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
    if (
      !validateBoardBranches(
        { ...input, defaultObstacleMargin: clearance },
        traces,
      )
    )
      return null
    return traces
  }
  return null
}
