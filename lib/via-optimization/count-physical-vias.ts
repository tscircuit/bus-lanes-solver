import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import type { Trace } from "../types"
import type { Board } from "./types"

export function countPhysicalVias(
  input: Board,
  traces: readonly Trace[],
): number {
  const sites = new Set<string>()
  const layerNames = getCopperLayerNames(input.layerCount)
  for (const trace of traces) {
    for (const point of trace.route) {
      if (point.route_type !== "via") continue
      const layers = getRouteViaSpanLayers({
        fromLayer: point.from_layer,
        toLayer: point.to_layer,
        layers: point.layers,
        layerNames,
        allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
      })
      sites.add(`${point.x},${point.y},${layers.join(",")}`)
    }
  }
  return sites.size
}
