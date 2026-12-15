import { length } from "./geometry"
import { fixedRouteLength } from "./route-lengths"
import type { SimpleRouteJson, Trace } from "./types"

/** Planar length of a trace's route plus its connection's fixed escapes, in
 * board mm. */
export function totalTraceLength(input: SimpleRouteJson, trace: Trace): number {
  return length(trace.route) + fixedRouteLength(input, trace.connection_name!)
}
