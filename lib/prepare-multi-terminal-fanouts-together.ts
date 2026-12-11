import { initialSignalDogbones } from "./initial-signal-dogbones"
import { distance } from "./geometry"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import {
  ownedSignalEscapes,
  signalDogboneOptions,
  signalWidth,
} from "./repair-bus-dogbones"
import { isUnroutedComponentPad } from "./is-unrouted-component-pad"
import type {
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Terminal,
  Trace,
} from "./types"

/** Reserve every fresh branched terminal together before routing its carriers.
 * Sites stay on native package grids: right-handed board-world XY,
 * +X right, +Y up, positions in mm. */
export function* prepareMultiTerminalFanoutsTogether({
  input,
  connections,
}: {
  input: SimpleRouteJson
  connections: Connection[]
}): Generator<
  void,
  { connections: Connection[]; traces: Trace[]; escapes: Trace[] }
> {
  const branched = connections.filter(
    (connection) => connection.pointsToConnect.length > 2,
  )
  if (
    !branched.length ||
    input.traces?.length ||
    branched.some((connection) =>
      connection.pointsToConnect.some(
        (point) => !isUnroutedComponentPad(input, connection, point),
      ),
    )
  )
    return { connections, traces: [], escapes: [] }
  const targets = new Map<ConnectionName, Terminal["layer"]>(
    connections.map((connection) => {
      const native = new Set(
        connection.pointsToConnect.map((point) => point.layer),
      )
      const allowed = effectiveCarrierLayers(input, connection)
      const layer =
        allowed.find((candidate) => !native.has(candidate)) ?? allowed[0]
      if (!layer) throw Error("No permitted carrier for a branched connection")
      return [connection.name, layer]
    }),
  )
  const request = { ...input, connections }
  const result = initialSignalDogbones(
    request,
    signalDogboneOptions(request, targets),
    0,
  )
  const connectionsByName = new Map<ConnectionName, Connection>(
    connections.map((connection) => [connection.name, connection]),
  )
  const traces = ownedSignalEscapes(request, result.traces).map((trace) => {
    const connection = connectionsByName.get(trace.connection_name!)!
    return {
      ...trace,
      route: trace.route.map((point) => {
        if (point.route_type !== "wire") return point
        return { ...point, width: signalWidth(input, connection) }
      }),
    }
  })
  const prepared: Connection[] = []
  for (const connection of result.connections) {
    const original = connectionsByName.get(connection.name)!
    prepared.push({
      ...connection,
      pointsToConnect: connection.pointsToConnect.map(
        (point, index): Terminal => {
          const escape = traces.find(
            (trace) =>
              trace.connection_name === connection.name &&
              distance(trace.route[0], original.pointsToConnect[index]) < 1e-8,
          )
          const via = escape?.route.find((at) => at.route_type === "via")
          return {
            ...point,
            layer:
              "layer" in point ? point.layer : targets.get(connection.name)!,
            ...(via?.route_type === "via" ? { layers: via.layers } : {}),
          }
        },
      ),
    })
    yield
  }
  const escapes = [...traces]
  return { connections: prepared, traces, escapes }
}
