import {
  effectiveCarrierLayers,
  explicitlyAllowsCarrierLayer,
} from "./effective-carrier-layers"
import { joinSignalEscapes } from "./join-signal-escapes"
import { signalWidth } from "./repair-bus-dogbones"
import type { Connection, Point, SimpleRouteJson, Trace } from "./types"

/** Only fresh, solver-owned dogbones participate in site negotiation. Supplied
 * traces live in native.traces and are never removed from a search scene. */
export interface FlexibleSignalState {
  native: SimpleRouteJson
  pending: SimpleRouteJson
  escapes: Trace[]
  retained: Trace[]
  traces: Trace[]
}
export function signalLayers(input: SimpleRouteJson, connection: Connection) {
  return effectiveCarrierLayers(input, connection).filter(
    (layer) =>
      !connection.pointsToConnect.some((point) => point.layer === layer) ||
      explicitlyAllowsCarrierLayer(input, connection, layer),
  )
}
export function signalTrace(
  input: SimpleRouteJson,
  connection: Connection,
  route: Point[],
  layer: string,
): Trace {
  const width = signalWidth(input, connection)
  return {
    type: "pcb_trace",
    pcb_trace_id: `bus_lane_${connection.name}`,
    connection_name: connection.name,
    source_trace_id: connection.source_trace_id ?? connection.name,
    route: route.map((point) => ({
      ...point,
      route_type: "wire",
      layer,
      width,
    })),
  }
}

/** Include both pad approaches when checking lengths and occupied space. */
export function joinedSignalTraces(state: FlexibleSignalState): Trace[] {
  const escapes = Map.groupBy(state.escapes, (trace) => trace.connection_name)
  return [...state.retained, ...state.traces].map((carrier) =>
    joinSignalEscapes(carrier, escapes.get(carrier.connection_name) ?? []),
  )
}

/** Keep the pending terminals and fixed approaches in sync with a new carrier. */
export function replaceSignalCarrier({
  state,
  carrier,
  approaches,
}: {
  state: FlexibleSignalState
  carrier: Trace
  approaches: Trace[]
}): FlexibleSignalState {
  const name = carrier.connection_name
  const start = carrier.route[0]
  const end = carrier.route.at(-1)
  if (!name || start?.route_type !== "wire" || end?.route_type !== "wire") {
    throw Error(
      "A replacement carrier needs two wire terminals and a connection",
    )
  }
  const replace = (trace: Trace): Trace =>
    trace.connection_name === name ? carrier : trace
  const retained = state.retained.map(replace)
  const escapes = [
    ...state.escapes.filter((trace) => trace.connection_name !== name),
    ...approaches,
  ]
  const connections = state.pending.connections.map((connection) => {
    if (connection.name !== name) return connection
    return { ...connection, pointsToConnect: [start, end] }
  })
  return {
    ...state,
    retained,
    traces: state.traces.map(replace),
    escapes,
    pending: {
      ...state.pending,
      connections,
      traces: [...(state.native.traces ?? []), ...escapes, ...retained],
    },
  }
}
