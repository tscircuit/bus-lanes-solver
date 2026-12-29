import { distance } from "./geometry"
import type { SimpleRouteJson, Trace, Wire } from "./types"

/** Compact each planned via-to-via span or the longest continuous run.
 * The surrounding local escapes, including every via, become fixed copper.
 * Reassembly adjusts annotations when refinement changes the carrier vertices. */
export function carrierCompactionView({
  input,
  traces,
  preserveEscapes = false,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  preserveEscapes?: boolean
}): {
  input: SimpleRouteJson
  carriers: Trace[]
  join: (result: Trace[]) => Trace[]
} | null {
  const runs = traces.map((trace) => {
    // A planned escape can be longer than the bus span. Moving it after
    // access planning can close the only way out of a neighboring pad.
    if (preserveEscapes) {
      const vias: number[] = []
      for (const [index, point] of trace.route.entries())
        if (point.route_type === "via") vias.push(index)
      if (vias.length === 2) return { start: vias[0] + 1, end: vias[1] - 1 }
    }
    let best = { start: 0, end: 0, length: 0 }
    let start = 0,
      span = 0
    for (let i = 1; i < trace.route.length; i++) {
      const a = trace.route[i - 1],
        b = trace.route[i]
      if (
        a.route_type !== "wire" ||
        b.route_type !== "wire" ||
        a.layer !== b.layer
      ) {
        start = i
        span = 0
        continue
      }
      span += distance(a, b)
      if (span > best.length) best = { start, end: i, length: span }
    }
    return best
  })
  if (runs.some((run) => run.end <= run.start)) return null
  const carriers = traces.map((trace, i) => {
    const { start, end } = runs[i]
    return {
      ...trace,
      route: trace.route.slice(start, end + 1),
      curvedSegments: trace.curvedSegments
        ?.filter((k) => k > start && k <= end)
        .map((k) => k - start),
      coupledSection: trace.coupledSection?.map((k) => k - start) as
        | [number, number]
        | undefined,
    }
  })
  const byName = new Map(
    carriers.map((trace) => [trace.connection_name, trace]),
  )
  if (input.connections.some((c) => !byName.has(c.name))) return null
  // Fixed pieces need distinct IDs from the carrier and from each other.
  const fixed = [...(input.traces ?? [])]
  for (const [index, trace] of traces.entries()) {
    const { start, end } = runs[index]
    if (start > 0) {
      fixed.push({
        ...trace,
        pcb_trace_id: `prefix_${trace.pcb_trace_id}`,
        route: trace.route.slice(0, start + 1),
      })
    }
    if (end < trace.route.length - 1) {
      fixed.push({
        ...trace,
        pcb_trace_id: `suffix_${trace.pcb_trace_id}`,
        route: trace.route.slice(end),
      })
    }
  }
  const local: SimpleRouteJson = {
    ...input,
    connections: input.connections.map((c) => {
      const carrier = byName.get(c.name)!
      return {
        ...c,
        pointsToConnect: [
          carrier.route[0] as Wire,
          carrier.route.at(-1)! as Wire,
        ],
      }
    }),
    traces: fixed,
  }
  return {
    input: local,
    carriers,
    join: (result: Trace[]): Trace[] =>
      traces.map((trace, i) => {
        const { start, end } = runs[i]
        const carrier = result[i]
        const offset = carrier.route.length - (end - start + 1)
        const joined: Trace = {
          ...trace,
          route: [
            ...trace.route.slice(0, start),
            ...carrier.route,
            ...trace.route.slice(end + 1),
          ],
        }
        if (trace.curvedSegments || carrier.curvedSegments) {
          joined.curvedSegments = [
            ...(trace.curvedSegments ?? []).filter((index) => index <= start),
            ...(carrier.curvedSegments ?? []).map((index) => index + start),
            ...(trace.curvedSegments ?? [])
              .filter((index) => index > end)
              .map((index) => index + offset),
          ]
        }
        if (trace.coupledSection || carrier.coupledSection) {
          joined.coupledSection = carrier.coupledSection?.map(
            (index) => index + start,
          ) as Trace["coupledSection"]
        }
        return joined
      }),
  }
}

export function signalEnvelope(traces: Trace[]) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (const trace of traces)
    for (const p of trace.route) {
      const radius =
        p.route_type === "wire" ? p.width / 2 : (p.via_diameter ?? 0.3) / 2
      minX = Math.min(minX, p.x - radius)
      maxX = Math.max(maxX, p.x + radius)
      minY = Math.min(minY, p.y - radius)
      maxY = Math.max(maxY, p.y + radius)
    }
  return {
    minX,
    maxX,
    minY,
    maxY,
    areaMm2: traces.length ? (maxX - minX) * (maxY - minY) : 0,
  }
}
