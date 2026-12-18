import {
  BgaEscapeRoutingSolver,
  type BgaEscapeRoutingSolverInput,
} from "@tscircuit/bga-escape-routing-solver"
import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { joinSignalEscapes } from "./join-signal-escapes"
import { hasBusLengthConstraints } from "./route-lengths"
import { signalWidth } from "./repair-bus-dogbones"
import type { FlexibleSignalState } from "./flexible-signal-state"
import type {
  Connection,
  ConnectionName,
  Terminal,
  Obstacle,
  SimpleRouteJson,
  Trace,
} from "./types"

interface PreparedNativeBgaSignals {
  solver: BgaEscapeRoutingSolver
  planningInput: SimpleRouteJson
  fixed: Trace[]
  completed: Trace[]
  currentNames: Set<ConnectionName>
}

type PadFamilyKey = string

function getBgaLattice(
  input: SimpleRouteJson,
): { center: Obstacle["center"]; pitch: number } | null {
  const groups: Map<PadFamilyKey, Obstacle[]> = Map.groupBy(
    input.obstacles.filter((pad) => pad.shape === "circle" && pad.componentId),
    (pad): PadFamilyKey =>
      JSON.stringify([pad.componentId, pad.width, pad.height, pad.layers]),
  )
  const pads = [...groups.values()].sort((a, b) => b.length - a.length)[0]
  if (!pads || pads.length < 4) return null
  const xs = [
    ...new Set(pads.map((pad) => Number(pad.center.x.toFixed(8)))),
  ].sort((a, b) => a - b)
  const ys = [
    ...new Set(pads.map((pad) => Number(pad.center.y.toFixed(8)))),
  ].sort((a, b) => a - b)
  if (xs.length < 2 || ys.length < 2) return null
  const pitch =
    Math.round(
      Math.min(
        ...xs.slice(1).map((x, i) => x - xs[i]),
        ...ys.slice(1).map((y, i) => y - ys[i]),
      ) * 1e6,
    ) / 1e6
  if (pitch <= 0) return null
  const center = pads[0].center
  if (
    pads.some((pad) =>
      [pad.center.x - center.x, pad.center.y - center.y].some(
        (offset) =>
          Math.abs(offset / pitch - Math.round(offset / pitch)) > 1e-6,
      ),
    )
  )
    return null
  return { center, pitch }
}

function findTraceContact({
  input,
  trace,
  terminal,
}: {
  input: SimpleRouteJson
  trace: Trace
  terminal: Terminal
}): number {
  const layerNames = getCopperLayerNames(input.layerCount)
  return trace.route.findIndex((point) => {
    if (Math.hypot(point.x - terminal.x, point.y - terminal.y) > 1e-8)
      return false
    if (point.route_type === "wire") return point.layer === terminal.layer
    return getRouteViaSpanLayers({
      fromLayer: point.from_layer,
      toLayer: point.to_layer,
      layers: point.layers,
      layerNames,
      allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
    }).includes(terminal.layer)
  })
}

function withTraceContacts({
  input,
  trace,
  terminals,
}: {
  input: SimpleRouteJson
  trace: Trace
  terminals: Terminal[]
}): Trace & { connection_name: ConnectionName } {
  const contacts = new Set(trace.connectsTo)
  for (const terminal of terminals) {
    const id = terminal.pcb_port_id ?? terminal.pointId
    if (id && findTraceContact({ input, trace, terminal }) >= 0)
      contacts.add(id)
  }
  return {
    ...trace,
    connection_name:
      trace.connection_name ?? trace.source_trace_id ?? trace.pcb_trace_id,
    connectsTo: [...contacts],
  }
}

/** Include named ports already connected by supplied same-net copper so
 * the tree can attach to that whole physical component. */
function withConnectedNetTerminals({
  input,
  connection,
  traces,
}: {
  input: SimpleRouteJson
  connection: Connection
  traces: Trace[]
}): Connection {
  const owners = getConnectionCopperOwners({ input, connection })
  const pointsToConnect = [...connection.pointsToConnect]
  const terminalIds = new Set(
    pointsToConnect.map((point) => point.pcb_port_id ?? point.pointId),
  )
  const owned = traces.filter(
    (trace) =>
      (trace.connection_name && owners.has(trace.connection_name)) ||
      (trace.source_trace_id && owners.has(trace.source_trace_id)),
  )
  for (const sibling of input.connections) {
    if (!owners.has(sibling.name)) continue
    for (const terminal of sibling.pointsToConnect) {
      const id = terminal.pcb_port_id ?? terminal.pointId
      if (!id || terminalIds.has(id)) continue
      if (
        !owned.some(
          (trace) => findTraceContact({ input, trace, terminal }) >= 0,
        )
      )
        continue
      pointsToConnect.push(terminal)
      terminalIds.add(id)
    }
  }
  return { ...connection, pointsToConnect }
}

/** Internal contacts name existing same-net copper vertices, never fabricated pads. */
function identifyCopperTerminal({
  input,
  connection,
  terminal,
}: {
  input: SimpleRouteJson
  connection: Connection
  terminal: Terminal
}): Terminal {
  if (terminal.pcb_port_id || terminal.pointId) return terminal
  const owners = getConnectionCopperOwners({ input, connection })
  for (const trace of input.traces ?? []) {
    if (
      (!trace.connection_name || !owners.has(trace.connection_name)) &&
      (!trace.source_trace_id || !owners.has(trace.source_trace_id))
    )
      continue
    const index = findTraceContact({ input, trace, terminal })
    if (index >= 0)
      return { ...terminal, pointId: `${trace.pcb_trace_id}:vertex:${index}` }
  }
  return terminal
}

/** Adapt native requests and physical copper in board-world XY millimeters. */
export function prepareNativeBgaSignals({
  native,
  previous,
  terminalRouting,
}: {
  native: SimpleRouteJson
  previous: FlexibleSignalState
  terminalRouting?: BgaEscapeRoutingSolverInput["terminalRouting"]
}): PreparedNativeBgaSignals | null {
  const completed = [...previous.retained, ...previous.traces]
  const fixed = completed.map((trace) =>
    joinSignalEscapes(
      trace,
      previous.escapes.filter(
        (escape) => escape.connection_name === trace.connection_name,
      ),
    ),
  )
  const completedNames = new Set(
    completed.map((trace) => trace.connection_name),
  )
  const connections = native.connections
    .filter((connection) => !completedNames.has(connection.name))
    .map((connection) => ({
      ...connection,
      nominalTraceWidth: signalWidth(native, connection),
      pointsToConnect: connection.pointsToConnect.map((terminal) =>
        identifyCopperTerminal({ input: native, connection, terminal }),
      ),
    }))
  const timedNames = new Set([
    ...(native.differentialPairs?.flatMap((pair) => pair.connectionNames) ??
      []),
    ...(native.buses
      ?.filter(hasBusLengthConstraints)
      .flatMap((bus) => bus.connectionNames) ?? []),
  ])
  if (connections.some((connection) => timedNames.has(connection.name)))
    return null
  if (
    !connections.length ||
    connections.some(
      (connection) =>
        connection.pointsToConnect.length !== 2 ||
        connection.pointsToConnect.some(
          (point) =>
            (point.layer !== "top" && point.layer !== "bottom") ||
            !(point.pcb_port_id ?? point.pointId),
        ),
    )
  )
    return null
  const layers = effectiveCarrierLayers(native, connections[0])
  if (!layers.some((layer) => /^inner\d+$/.test(layer))) return null
  if (
    connections.some(
      (connection) =>
        JSON.stringify(effectiveCarrierLayers(native, connection)) !==
        JSON.stringify(layers),
    )
  )
    return null
  const currentNames = new Set(
    native.connections.map((connection) => connection.name),
  )
  const request = native.pendingRoutingAccess?.find((pending) =>
    pending.connections.some(
      (connection) => !currentNames.has(connection.name),
    ),
  )
  let future: Connection[] = []
  if (request) {
    if (
      request.buses?.some(hasBusLengthConstraints) ||
      request.differentialPairs?.length
    )
      return null
    if (
      Object.entries(request.drcTolerances ?? {}).some(
        ([key, value]) => value !== native[key as keyof SimpleRouteJson],
      )
    )
      return null
    const pending = {
      ...native,
      buses: request.buses,
      connections: [...native.connections, ...request.connections],
    }
    future = request.connections
      .filter((connection) => !currentNames.has(connection.name))
      .map((connection) =>
        withConnectedNetTerminals({
          input: pending,
          connection: {
            ...connection,
            nominalTraceWidth: signalWidth(pending, connection),
          },
          traces: [...(native.traces ?? []), ...fixed],
        }),
      )
    if (
      future.some((connection) =>
        layers.some(
          (layer) =>
            !effectiveCarrierLayers(pending, connection).includes(layer),
        ),
      )
    )
      return null
  }
  if (
    future.some(
      (connection) =>
        connection.pointsToConnect.length < 2 ||
        connection.pointsToConnect.some(
          (point) =>
            (point.layer !== "top" && point.layer !== "bottom") ||
            !(point.pcb_port_id ?? point.pointId),
        ),
    )
  )
    return null
  const planningInput = {
    ...native,
    connections: [...native.connections, ...future],
  }
  const bga = getBgaLattice(native)
  if (!bga) return null
  const physical = getCopperLayerNames(native.layerCount)
  const solver = new BgaEscapeRoutingSolver({
    terminalRouting,
    board: {
      bounds: native.bounds,
      layerCount: native.layerCount,
      minTraceWidth: native.minTraceWidth,
      minBoardEdgeClearance: native.minBoardEdgeClearance,
      minPadEdgeToPadEdgeClearance: native.minPadEdgeToPadEdgeClearance,
      minViaHoleEdgeToViaHoleEdgeClearance: Math.max(
        native.minViaHoleEdgeToViaHoleEdgeClearance ?? 0,
        native.minPlatedHoleDrillEdgeToDrillEdgeClearance ?? 0,
      ),
      minTraceToHoleEdgeClearance: native.minTraceToHoleEdgeClearance,
      traceClearance:
        native.minTraceToPadEdgeClearance ??
        native.defaultObstacleMargin ??
        0.075,
      viaToPadClearance:
        native.minViaEdgeToPadEdgeClearance ??
        native.minTraceToPadEdgeClearance ??
        0.075,
      via: {
        padDiameter: native.minViaPadDiameter ?? 0.6,
        holeDiameter: native.minViaHoleDiameter ?? 0.3,
      },
      obstacles: native.obstacles.map((pad) => ({ ...pad, type: "rect" })),
      connections: [...connections, ...future],
      fixedTraces: [...(native.traces ?? []), ...fixed].map((trace) =>
        withTraceContacts({
          input: native,
          trace,
          terminals: [...native.connections, ...future].flatMap(
            (connection) => connection.pointsToConnect,
          ),
        }),
      ),
    },
    bga,
    pointPairs: future.length ? undefined : connections,
    signalLayers: layers.map((layer) => physical.indexOf(layer)),
  })
  return { solver, planningInput, fixed, completed, currentNames }
}
