import type { SimpleRouteJson, Trace } from "./types"

/** Keep calculated later paths hard during cleanup without exporting them. */
export function withRoutingReservations({
  input,
  traces,
}: {
  input: SimpleRouteJson
  traces: Trace[]
}): SimpleRouteJson {
  if (!traces.length) return input
  return { ...input, traces: [...(input.traces ?? []), ...traces] }
}
