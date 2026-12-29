import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import type { Connection, SimpleRouteJson, Terminal } from "./types"

/** Reuse a supplied wire junction or the verified span of its owned barrel. */
export function getSuppliedTerminalLayers({
  input,
  connection,
  terminal,
}: {
  input: SimpleRouteJson
  connection: Connection
  terminal: Terminal
}): Terminal["layer"][] | undefined {
  const declaredLayers = terminal.layers ?? [terminal.layer]
  if (!declaredLayers.includes(terminal.layer)) return undefined
  const physicalLayers = getCopperLayerNames(input.layerCount)
  for (const trace of input.traces ?? []) {
    if (
      trace.connection_name !== connection.name &&
      (connection.source_trace_id === undefined ||
        trace.source_trace_id !== connection.source_trace_id)
    )
      continue
    for (const point of trace.route) {
      if (
        point.route_type === "wire" &&
        declaredLayers.length === 1 &&
        point.layer === terminal.layer &&
        Math.hypot(point.x - terminal.x, point.y - terminal.y) < 1e-8
      )
        return declaredLayers
      if (
        point.route_type !== "via" ||
        Math.hypot(point.x - terminal.x, point.y - terminal.y) > 1e-8
      )
        continue
      const layers = getRouteViaSpanLayers({
        fromLayer: point.from_layer,
        toLayer: point.to_layer,
        layers: point.layers,
        layerNames: physicalLayers,
        allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
      })
      if (
        declaredLayers.every(
          (layer) => physicalLayers.includes(layer) && layers.includes(layer),
        )
      )
        return declaredLayers
    }
  }
  return undefined
}
