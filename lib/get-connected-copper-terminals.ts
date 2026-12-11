import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import { getComponentPad } from "./get-component-pad"
import { distance } from "./geometry"
import { measureSignalPath } from "./measure-signal-path"
import type { Connection, SimpleRouteJson, Terminal } from "./types"

/** Reuse connected barrels on completed component-to-component traces.
 * Keeping both native endpoints excludes dangling fanout prefixes. Supplied
 * copper stays fixed, and each alternative retains its manufactured span. */
export function getConnectedCopperTerminals({
  input,
  connection,
  terminal,
}: {
  input: SimpleRouteJson
  connection: Connection
  terminal: Terminal
}): Terminal[] {
  const terminals = [terminal]
  const physicalLayers = getCopperLayerNames(input.layerCount)
  for (const trace of input.traces ?? []) {
    if (
      trace.connection_name !== connection.name &&
      trace.source_trace_id !== connection.name &&
      (!connection.source_trace_id ||
        trace.source_trace_id !== connection.source_trace_id)
    )
      continue
    const first = trace.route[0]
    const last = trace.route.at(-1)
    if (first?.route_type !== "wire" || last?.route_type !== "wire") continue
    const fromPad = getComponentPad({ input, connection, point: first })
    const toPad = getComponentPad({ input, connection, point: last })
    if (!fromPad || !toPad || fromPad === toPad) continue
    for (const via of trace.route) {
      if (via.route_type !== "via") continue
      const layers = getRouteViaSpanLayers({
        fromLayer: via.from_layer,
        toLayer: via.to_layer,
        layers: via.layers,
        layerNames: physicalLayers,
        allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
      })
      if (
        terminals.some(
          (point) =>
            distance(point, via) < 1e-8 &&
            layers.every((layer) =>
              (point.layers ?? [point.layer]).includes(layer),
            ),
        )
      )
        continue
      const point: Terminal = {
        x: via.x,
        y: via.y,
        layer: via.from_layer,
        layers,
      }
      if (
        measureSignalPath({
          input,
          traces: input.traces ?? [],
          connectionName: connection.name,
          from: terminal,
          to: point,
        }) !== null
      )
        terminals.push(point)
    }
  }
  return terminals
}
