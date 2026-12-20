import { distance } from "@tscircuit/math-utils"
import { nativeSignalGeometryIsValid } from "../native-signal-geometry"
import { routeAnglesAreConventional } from "../route-angle-validation"
import type { Trace } from "../types"
import type { Replacement, RoutePoint } from "./types"

// Imported routes may already contain non-octilinear segments. Check newly
// routed copper and both joins without disqualifying distant, untouched bends.
export function validReplacement({
  trace,
  route,
  span,
}: {
  trace: Trace
  route: RoutePoint[]
  span: Replacement
}) {
  const end = route.length - (trace.route.length - span.end)
  if (
    !nativeSignalGeometryIsValid({
      ...trace,
      route: route.slice(span.start, end + 1),
    })
  )
    return false
  let first = span.start
  let last = end
  while (first > 0 && distance(route[first], route[span.start]) < 1e-8) first--
  while (last + 1 < route.length && distance(route[last], route[end]) < 1e-8)
    last++
  return routeAnglesAreConventional([
    { ...trace, route: route.slice(first, last + 1) },
  ])
}
