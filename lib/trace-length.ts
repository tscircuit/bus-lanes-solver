import { length } from "./geometry"
import type { SimpleRouteJson, Trace } from "./types"

/** Distances are between the copper centers actually traversed. Unused
 * portions of the drilled barrel are stubs, not series length. */
export function viaTravel({
  input,
  fromLayer,
  toLayer,
}: {
  input: SimpleRouteJson
  fromLayer: string
  toLayer: string
}): number {
  if (!input.layerDepths) return 0
  const distance = Math.abs(
    input.layerDepths[toLayer] - input.layerDepths[fromLayer],
  )
  if (!Number.isFinite(distance)) throw Error("Missing copper depth for via")
  return distance
}

export function traceLength(input: SimpleRouteJson, trace: Trace): number {
  let total = length(trace.route)
  if (!input.layerDepths) return total
  for (const point of trace.route) {
    if (point.route_type !== "via") continue
    total += viaTravel({
      input,
      fromLayer: point.from_layer,
      toLayer: point.to_layer,
    })
  }
  return total
}
