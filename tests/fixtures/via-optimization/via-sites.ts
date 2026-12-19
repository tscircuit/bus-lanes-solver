import type { Trace } from "../../../lib/types"

// Both boards use two layers, so one XY position represents one physical drill.
export function viaSites(traces: readonly Trace[]) {
  const sites = new Set<string>()
  for (const trace of traces) {
    for (const point of trace.route) {
      if (point.route_type === "via") sites.add(`${point.x},${point.y}`)
    }
  }
  return sites
}
