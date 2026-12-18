import { simplify } from "./geometry"
import type {
  ConnectionName,
  Point,
  SimpleRouteJson,
  Trace,
  Wire,
} from "./types"

type Layer = Wire["layer"]

/** Ignore endpoint escapes. Between two vias the entire route must stay
 * on a single carrier. Supplied copper remains the caller's responsibility. */
function carrier(trace: Trace): Trace["route"] {
  const first = trace.route.findIndex((p) => p.route_type === "via")
  const last = trace.route.findLastIndex((p) => p.route_type === "via")
  return first < last ? trace.route.slice(first + 1, last) : trace.route
}

function sameTurns(a: Point[], b: Point[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 1; i < a.length; i++) {
    const ax = a[i].x - a[i - 1].x
    const ay = a[i].y - a[i - 1].y
    const bx = b[i].x - b[i - 1].x
    const by = b[i].y - b[i - 1].y
    if (ax * bx + ay * by <= 0 || Math.abs(ax * by - ay * bx) > 1e-8)
      return false
  }
  return true
}

/** Look for an uninterrupted strip, at least one trace wide, crossed once
 * in parallel by every member. A tuning loop may sit outside the strip.
 * Subtract every turn and backward segment from the shared endpoint span. */
function sharedRun(
  routes: Trace["route"][],
  axis: "x" | "y",
  width: number,
): boolean {
  const excluded: Array<[number, number]> = []
  const across = axis === "x" ? "y" : "x"
  let start = -Infinity
  let end = Infinity
  for (const route of routes) {
    const a = route[0][axis]
    const b = route.at(-1)![axis]
    start = Math.max(start, Math.min(a, b))
    end = Math.min(end, Math.max(a, b))
    if (end - start < width) return false
    for (let i = 1; i < route.length; i++) {
      const u = route[i - 1][axis]
      const v = route[i][axis]
      if (
        (b - a) * (v - u) > 0 &&
        Math.abs(route[i][across] - route[i - 1][across]) < 1e-8
      )
        continue
      excluded.push([Math.min(u, v), Math.max(u, v)])
    }
  }
  excluded.sort(([a], [b]) => a - b)
  for (const [lo, hi] of excluded) {
    if (lo >= end) break
    if (lo - start >= width) return true
    start = Math.max(start, hi)
  }
  return end - start >= width
}

function hasParallelLanes({
  routes,
  tuned,
  width,
}: {
  routes: Trace["route"][]
  tuned: boolean
  width: number
}): boolean {
  if (routes.length < 2) return true
  const reference = simplify(routes[0])
  const parallel = routes.every((route) => {
    const path = simplify(route)
    return sameTurns(reference, path) || sameTurns(reference, path.reverse())
  })
  if (parallel) return true
  if (!tuned) return false
  return sharedRun(routes, "x", width) || sharedRun(routes, "y", width)
}

/** Check the emitted routes, including a reused plan, before reporting success. */
export function busLaneViolation(
  input: SimpleRouteJson,
  traces: Trace[],
): string | undefined {
  const byName = new Map<ConnectionName, Trace>()
  const tunedNames = new Set(
    input.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  for (const bus of input.buses ?? []) {
    if (bus.maxLengthSkew !== undefined || bus.minLength !== undefined)
      for (const name of bus.connectionNames) tunedNames.add(name)
  }
  for (const trace of traces) {
    if (trace.connection_name) byName.set(trace.connection_name, trace)
  }
  for (const bus of input.buses ?? []) {
    const carriers = new Map<Layer, Trace["route"][]>()
    for (const name of bus.connectionNames) {
      const trace = byName.get(name)
      if (!trace) continue
      if (trace.route.filter((p) => p.route_type === "via").length > 2)
        return `Bus ${bus.busId}: ${name} exceeds the two-via lane limit`
      const route = carrier(trace)
      const wire = route.find((p) => p.route_type === "wire")
      if (!wire) return `Bus ${bus.busId}: ${name} has no carrier`
      const lanes = carriers.get(wire.layer) ?? []
      lanes.push(route)
      carriers.set(wire.layer, lanes)
    }
    const tuned = bus.connectionNames.some((name) => tunedNames.has(name))
    if (!tuned && carriers.size > 1)
      return `Bus ${bus.busId}: lanes split across layers`
    for (const [layer, lanes] of carriers) {
      if (
        !hasParallelLanes({
          routes: lanes,
          tuned,
          width: bus.traceWidth ?? input.minTraceWidth,
        })
      )
        return `Bus ${bus.busId}: no parallel lane corridor on ${layer}`
    }
  }
}
