import { normalizeCarrierEnds } from "./normalize-surface-carriers"
import { VectorVisibilitySearch } from "./vector-visibility"
import { chamferOrdinaryCorners } from "./chamfer-ordinary-corners"
import { VectorScene, type Copper } from "./vector-scene"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import type { SimpleRouteJson, Trace, Wire } from "./types"

export function splitBgaCarrier(
  trace: Trace,
): { carrier: Trace; escapes: Trace[] } | null {
  const firstVia = trace.route.findIndex((point) => point.route_type === "via")
  if (firstVia < 0)
    return {
      carrier: trace,
      escapes: [trace.route[0], trace.route.at(-1)!].map((point, end) => ({
        ...trace,
        pcb_trace_id: `${trace.pcb_trace_id}_escape_${end}`,
        route: [point],
      })),
    }
  const start = firstVia + 1
  let end = start
  while (end < trace.route.length && trace.route[end].route_type === "wire")
    end++
  if (end - start < 2) return null
  const carrier = { ...trace, route: trace.route.slice(start, end) }
  const suffix = trace.route
    .slice(end - 1)
    .toReversed()
    .map((point) => {
      if (point.route_type === "wire") return point
      return {
        ...point,
        from_layer: point.to_layer,
        to_layer: point.from_layer,
      }
    })
  return {
    carrier,
    escapes: [trace.route.slice(0, start + 1), suffix].map((route, end) => ({
      ...trace,
      pcb_trace_id: `${trace.pcb_trace_id}_escape_${end}`,
      route,
    })),
  }
}

export function* cleanBgaWireRuns({
  input,
  trace,
  copper,
}: {
  input: SimpleRouteJson
  trace: Trace
  copper: Copper[]
}): Generator<void, Trace | null> {
  const route: Trace["route"] = []
  let start = 0
  for (let end = 0; end <= trace.route.length; end++) {
    const point = trace.route[end]
    if (point?.route_type === "wire") continue
    if (end > start) {
      const points = trace.route.slice(start, end) as Wire[]
      const connection = input.connections.find(
        (connection) => connection.name === trace.connection_name,
      )!
      const scene = new VectorScene(
        input,
        { ...connection, pointsToConnect: [points[0], points.at(-1)!] },
        points[0].width,
        copper,
      )
      const path = reduceOrdinaryTurns(points, scene)
      let run: Trace = {
        ...trace,
        route: path.map((point) => ({
          ...point,
          route_type: "wire" as const,
          layer: points[0].layer,
          width: points[0].width,
        })),
      }
      run = normalizeCarrierEnds(
        chamferOrdinaryCorners(input, [run], copper)[0],
        scene,
      )
      if (
        !scene.pathVisible(run.route) ||
        !joinedSignalGeometryIsValid({ input, trace: run, smoothTuning: true })
      ) {
        const search = new VectorVisibilitySearch(
          scene,
          points[0],
          points.at(-1)!,
        )
        while (!search.solved && !search.failed) {
          search.step()
          yield
        }
        if (!search.solved) return null
        run = {
          ...trace,
          route: search.result.map((point) => ({
            ...point,
            route_type: "wire" as const,
            layer: points[0].layer,
            width: points[0].width,
          })),
        }
        run = normalizeCarrierEnds(
          chamferOrdinaryCorners(input, [run], copper)[0],
          scene,
        )
      }
      if (
        !scene.pathVisible(run.route) ||
        !joinedSignalGeometryIsValid({ input, trace: run, smoothTuning: true })
      )
        return null
      route.push(...run.route)
    }
    if (point) route.push(point)
    start = end + 1
  }
  return { ...trace, route }
}
