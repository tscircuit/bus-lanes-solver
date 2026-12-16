import type { CompletedGeneratedSurfaceCarriers } from "./finish-generated-surface-carriers"
import { routeNativeBgaSignals } from "./route-native-bga-signals"
import { carrierCompactionView } from "./carrier-compaction-view"
import { finishSurfaceTiming } from "./finish-surface-timing"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import {
  BusLanesPipelineSolver,
  type BusLanesPipelineOptions,
} from "./bus-lanes-pipeline-solver"
import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import { distance } from "./geometry"
import { busLengthReports, pairLengthReports } from "./route-lengths"
import { getSignalPathEndpoints } from "./measure-signal-path"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { selectBranchAttachment } from "./select-branch-attachment"
import { joinMultiTerminalEscapes } from "./join-multi-terminal-escapes"
import { prepareMultiTerminalFanouts } from "./prepare-multi-terminal-fanouts"
import { prepareMultiTerminalFanoutsTogether } from "./prepare-multi-terminal-fanouts-together"
import type {
  Connection,
  ConnectionName,
  Obstacle,
  PcbTraceId,
  SimpleRouteJson,
  Terminal,
  Trace,
  Wire,
} from "./types"

type ComponentId = NonNullable<Obstacle["componentId"]>
type CopperLayer = Terminal["layer"]

/** Route native terminals in board-world mm, +X right and +Y up.
 * Retain successful sequential routes; negotiate fresh branches together only
 * after an explicit routing failure. Supplied copper stays immutable. */
export function* routeMultiTerminalBuses({
  input,
  options,
  plan = { traces: [] },
}: {
  input: SimpleRouteJson
  options: BusLanesPipelineOptions
  plan?: { traces: Trace[] }
}): Generator<void, Trace[] | null> {
  const sequential = yield* routeMultiTerminalBusesAttempt({
    input,
    options,
    prepareTogether: false,
    plan,
  })
  if (sequential) return sequential
  return yield* routeMultiTerminalBusesAttempt({
    input,
    options,
    prepareTogether: true,
    plan,
  })
}

/** Preserve accepted main-first routes. Reallocate fresh native escapes only
 * after an explicit routing failure, keeping supplied copper immutable. */
function* routeMultiTerminalBusesAttempt({
  input,
  options,
  prepareTogether,
  plan,
}: {
  input: SimpleRouteJson
  options: BusLanesPipelineOptions
  prepareTogether: boolean
  plan: { traces: Trace[] }
}): Generator<void, Trace[] | null> {
  const branchedNames = new Set(
    input.connections
      .filter((connection) => connection.pointsToConnect.length > 2)
      .map((connection) => connection.name),
  )
  for (const bus of input.buses ?? []) {
    if (!bus.connectionNames.some((name) => branchedNames.has(name))) continue
    if (
      bus.minLength !== undefined ||
      bus.maxLength !== undefined ||
      bus.maxLengthSkew !== undefined
    )
      for (const connectionName of bus.connectionNames) {
        if (!branchedNames.has(connectionName)) continue
        if (
          !bus.lengthMatchingPaths?.some(
            (path) => path.connectionName === connectionName,
          )
        )
          throw Error(
            "A branched timing constraint requires explicit path endpoints",
          )
      }
  }
  for (const pair of input.differentialPairs ?? []) {
    if (pair.connectionNames.some((name) => branchedNames.has(name)))
      throw Error("Multi-terminal differential pairs are not supported")
  }

  const padCounts = new Map<ComponentId, number>()
  for (const obstacle of input.obstacles) {
    if (!obstacle.componentId) continue
    padCounts.set(
      obstacle.componentId,
      (padCounts.get(obstacle.componentId) ?? 0) + 1,
    )
  }
  let connections = input.connections.map((connection) => ({
    ...connection,
    pointsToConnect: connection.pointsToConnect
      .map((terminal) => {
        const pad = input.obstacles.find(
          (obstacle) =>
            obstacle.componentId &&
            obstacle.layers.includes(terminal.layer) &&
            Math.hypot(
              obstacle.center.x - terminal.x,
              obstacle.center.y - terminal.y,
            ) < 1e-8,
        )
        let padCount = 0
        if (pad?.componentId) padCount = padCounts.get(pad.componentId)!
        return { terminal, padCount }
      })
      .sort((a, b) => b.padCount - a.padCount)
      .map(({ terminal }) => terminal),
  }))
  for (const connection of connections) {
    const selectedPaths =
      input.buses
        ?.flatMap((bus) => bus.lengthMatchingPaths ?? [])
        .filter((path) => path.connectionName === connection.name) ?? []
    const paths = selectedPaths.map((path) =>
      getSignalPathEndpoints({ input, path }),
    )
    if (!paths.length) continue
    const { from, to } = paths[0]
    if (
      paths.some(
        (path) =>
          distance(path.from, from) > 1e-8 ||
          path.from.layer !== from.layer ||
          distance(path.to, to) > 1e-8 ||
          path.to.layer !== to.layer,
      )
    )
      throw Error(
        "Overlapping timing constraints select different endpoint paths",
      )
    const first = connection.pointsToConnect.find(
      (terminal) =>
        terminal.layer === from.layer && distance(terminal, from) < 1e-8,
    )
    const second = connection.pointsToConnect.find(
      (terminal) =>
        terminal.layer === to.layer && distance(terminal, to) < 1e-8,
    )
    if (!first || !second || first === second)
      throw Error("Timing path endpoints must belong to the routed connection")
    connection.pointsToConnect = [
      first,
      second,
      ...connection.pointsToConnect.filter(
        (terminal) => terminal !== first && terminal !== second,
      ),
    ]
  }
  let prepared
  if (prepareTogether) {
    prepared = yield* prepareMultiTerminalFanoutsTogether({
      input,
      connections,
    })
    if (!prepared.escapes.length) return null
  } else {
    prepared = yield* prepareMultiTerminalFanouts({
      input,
      connections,
      options,
    })
  }
  if (!prepared) return null
  connections = prepared.connections
  const branchParents = new Map<ConnectionName, ConnectionName>()
  let routingBuses = input.buses
  if (prepared.escapes.length) {
    const expanded: Connection[] = []
    for (const connection of connections) {
      expanded.push({
        ...connection,
        pointsToConnect: connection.pointsToConnect.slice(0, 2),
      })
      for (let index = 2; index < connection.pointsToConnect.length; index++) {
        const terminal = connection.pointsToConnect[index]
        const attachment = [...connection.pointsToConnect.slice(0, 2)].sort(
          (a, b) => distance(a, terminal) - distance(b, terminal),
        )[0]
        let name = connection.name + "__tap_" + index
        while (
          connections.some((candidate) => candidate.name === name) ||
          branchParents.has(name)
        )
          name += "_"
        branchParents.set(name, connection.name)
        expanded.push({
          ...connection,
          name,
          source_trace_id: connection.source_trace_id ?? connection.name,
          parentConnectionName: connection.name,
          pointsToConnect: [attachment, terminal],
        })
      }
    }
    const branchBuses = (input.buses ?? [])
      .map((bus) => ({
        busId: bus.busId + "__taps",
        name: bus.name,
        connectionNames: [...branchParents]
          .filter(([, parent]) => bus.connectionNames.includes(parent))
          .map(([name]) => name),
        allowedLayers: bus.allowedLayers,
        traceWidth: bus.traceWidth,
        preferredLayer: bus.preferredLayer,
        preferredLayers: bus.preferredLayers,
      }))
      .filter((bus) => bus.connectionNames.length)
    connections = expanded
    routingBuses = [...(input.buses ?? []), ...branchBuses]
  }
  const pendingTraces: Trace[] = []
  const completed: Trace[] = [...prepared.traces]
  const physicalLayers = getCopperLayerNames(input.layerCount)
  let groups: Connection[][] = [
    connections.map((connection) => ({
      ...connection,
      pointsToConnect: connection.pointsToConnect.slice(0, 2),
    })),
  ]
  const terminalCount = Math.max(
    ...connections.map((connection) => connection.pointsToConnect.length),
  )
  for (let terminalIndex = 1; terminalIndex < terminalCount; terminalIndex++) {
    const pendingConnections = connections
      .filter(
        (connection) => connection.pointsToConnect.length > terminalIndex + 1,
      )
      .map((connection) => ({
        ...connection,
        pointsToConnect: [
          connection.pointsToConnect[0],
          ...connection.pointsToConnect.slice(terminalIndex + 1),
        ],
      }))
    const pendingRoutingAccess = [...(input.pendingRoutingAccess ?? [])]
    if (pendingConnections.length)
      pendingRoutingAccess.unshift({ connections: pendingConnections })
    for (const group of groups) {
      const names = new Set(group.map((connection) => connection.name))
      const request = {
        ...input,
        connections: group,
        traces: [...(input.traces ?? []), ...pendingTraces, ...completed],
        buses: routingBuses
          ?.map((bus) => {
            const requested = {
              ...bus,
              lengthMatchingPaths: bus.lengthMatchingPaths?.map((path) => ({
                ...path,
                ...getSignalPathEndpoints({ input, path }),
              })),
              connectionNames: bus.connectionNames.filter((name) =>
                names.has(name),
              ),
            }
            if (terminalIndex > 1) {
              requested.minLength = undefined
              requested.maxLength = undefined
              requested.maxLengthSkew = undefined
              requested.skewReference = undefined
              requested.referenceConnectionNames = undefined
              requested.lengthMatchingPaths = undefined
            }
            return requested
          })
          .filter((bus) => bus.connectionNames.length > 0),
        pendingRoutingAccess: pendingRoutingAccess
          .map((request) => ({
            ...request,
            connections: request.connections.filter(
              (connection) =>
                !pendingTraces.some(
                  (trace) => trace.connection_name === connection.name,
                ),
            ),
          }))
          .filter((request) => request.connections.length),
        differentialPairs: input.differentialPairs?.filter((pair) =>
          pair.connectionNames.every((name) => names.has(name)),
        ),
      }
      // Keep the existing branch router unless a coordinated plan reserves later copper.
      let bga: CompletedGeneratedSurfaceCarriers | null = null
      if (pendingTraces.length)
        bga = yield* routeNativeBgaSignals({ native: request, options })
      if (bga) {
        for (const trace of bga.traces)
          completed.push({
            ...trace,
            pcb_trace_id: `multi_terminal_${terminalIndex}_${trace.pcb_trace_id}`,
          })
        continue
      }
      const solver = new BusLanesPipelineSolver(request, options)
      while (!solver.solved && !solver.failed) {
        solver.step()
        yield
      }
      if (!solver.solved) return null
      pendingTraces.push(...solver.pendingRoutingPlan.traces)
      for (const trace of solver.traces) {
        completed.push({
          ...trace,
          pcb_trace_id: `multi_terminal_${terminalIndex}_${trace.pcb_trace_id}`,
        })
      }
    }
    const branches = new Map<CopperLayer, Connection[]>()
    for (const connection of connections) {
      const terminal = connection.pointsToConnect[terminalIndex + 1]
      if (!terminal) continue
      if (!effectiveCarrierLayers(input, connection).includes(terminal.layer))
        throw Error("No permitted surface layer for a multi-terminal branch")
      const attachments: Terminal[] = completed
        .filter((trace) => trace.connection_name === connection.name)
        .flatMap((trace) => {
          const vias: Terminal[] = trace.route.flatMap((point) => {
            if (point.route_type !== "via") return []
            const layers = getRouteViaSpanLayers({
              fromLayer: point.from_layer,
              toLayer: point.to_layer,
              layers: point.layers,
              layerNames: physicalLayers,
              allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
            })
            if (!layers.includes(terminal.layer)) return []
            return [{ x: point.x, y: point.y, layer: terminal.layer, layers }]
          })
          return [
            ...vias,
            ...trace.route.flatMap((point) =>
              point.route_type === "wire" && point.layer === terminal.layer
                ? [point]
                : [],
            ),
          ]
        })
      const carrierLayers = effectiveCarrierLayers(input, connection)
      attachments.sort((a, b) => {
        const reachesAnotherCarrierA = !!a.layers?.some(
          (layer) => layer !== terminal.layer && carrierLayers.includes(layer),
        )
        const reachesAnotherCarrierB = !!b.layers?.some(
          (layer) => layer !== terminal.layer && carrierLayers.includes(layer),
        )
        return (
          Number(reachesAnotherCarrierB) - Number(reachesAnotherCarrierA) ||
          Math.hypot(a.x - terminal.x, a.y - terminal.y) -
            Math.hypot(b.x - terminal.x, b.y - terminal.y)
        )
      })
      if (!attachments.length) {
        attachments.push(
          ...completed
            .filter((trace) => trace.connection_name === connection.name)
            .flatMap((trace) =>
              trace.route.filter(
                (point): point is Wire =>
                  point.route_type === "wire" &&
                  effectiveCarrierLayers(input, connection).includes(
                    point.layer,
                  ),
              ),
            ),
        )
        attachments.sort(
          (a, b) => distance(a, terminal) - distance(b, terminal),
        )
      }
      if (!attachments.length)
        throw Error("No routed copper for a multi-terminal branch")
      const attachment = yield* selectBranchAttachment({
        input: { ...input, traces: [...(input.traces ?? []), ...completed] },
        connection,
        terminal,
        attachments,
      })
      const branch = {
        ...connection,
        pointsToConnect: [attachment, terminal],
      }
      const group = branches.get(terminal.layer) ?? []
      group.push(branch)
      branches.set(terminal.layer, group)
    }
    groups = [...branches.values()]
  }
  const namesByTraceId = new Map<PcbTraceId, ConnectionName>(
    completed
      .filter((trace) => !prepared.escapes.includes(trace))
      .map((trace) => [trace.pcb_trace_id, trace.connection_name!]),
  )
  let traces = joinMultiTerminalEscapes({
    traces: completed.map((trace) => {
      const parent = branchParents.get(trace.connection_name!)
      if (!parent) return trace
      return { ...trace, connection_name: parent }
    }),
    escapes: prepared.escapes,
  })
  if (
    prepareTogether &&
    traces.some(
      (trace) =>
        !joinedSignalGeometryIsValid({
          input,
          trace,
          smoothTuning: options.smoothTuning,
        }),
    )
  ) {
    const fixed = traces.filter(
      (trace) => !namesByTraceId.has(trace.pcb_trace_id),
    )
    const movable = traces
      .filter((trace) => namesByTraceId.has(trace.pcb_trace_id))
      .map((trace) => ({
        ...trace,
        connection_name: namesByTraceId.get(trace.pcb_trace_id)!,
      }))
    const view = carrierCompactionView(
      {
        ...input,
        connections,
        buses: routingBuses,
        traces: [...(input.traces ?? []), ...fixed],
      },
      movable,
    )
    if (!view) throw Error("Completed branch carriers cannot be refined")
    const finished = yield* finishSurfaceTiming(
      {
        native: view.input,
        pending: view.input,
        retained: [],
        traces: view.carriers,
        escapes: [],
      },
      options,
      { preserveTiming: true },
    )
    if (!finished)
      throw Error("Completed branch joins cannot satisfy geometry and matching")
    const byName = new Map<ConnectionName, Trace>(
      [...finished.retained, ...finished.traces].map((trace) => [
        trace.connection_name!,
        trace,
      ]),
    )
    traces = [
      ...fixed,
      ...view
        .join(view.carriers.map((trace) => byName.get(trace.connection_name!)!))
        .map((trace) => ({
          ...trace,
          connection_name:
            branchParents.get(trace.connection_name!) ?? trace.connection_name,
        })),
    ]
  }
  if (
    [
      ...busLengthReports(input, traces),
      ...pairLengthReports(input, traces),
    ].some(
      (report) =>
        !report.aboveMinimumLength ||
        !report.withinLengthLimit ||
        (report.toleranceMm !== null && !report.matched),
    )
  ) {
    throw Error("Completed branch paths do not meet their length constraints")
  }
  plan.traces = pendingTraces
  return traces
}
