import { distance, pointSegmentDistanceToPoints } from "./geometry"
import type { Point, SimpleRouteJson, Trace, Wire } from "./types"

/** Board-world XY mm (+X right, +Y up). Preserve the existing terminal approach,
 * but reject added tuning copper that cuts through its own via land. */
export function createTerminalViaClearanceChecker(
  input: SimpleRouteJson,
  trace: Trace,
  options: { preserveExistingApproach?: boolean } = {},
) {
  const firstWire = trace.route.find(
    (point): point is Wire => point.route_type === "wire",
  )
  if (!firstWire) return (_path: Point[]) => true
  const width = firstWire.width
  const sourceTraceId =
    trace.source_trace_id ??
    input.connections.find(
      (connection) => connection.name === trace.connection_name,
    )?.source_trace_id
  const vias = (input.traces ?? [])
    .filter(
      (fixed) =>
        (Boolean(trace.connection_name) &&
          (fixed.connection_name === trace.connection_name ||
            fixed.source_trace_id === trace.connection_name)) ||
        (Boolean(sourceTraceId) &&
          (fixed.source_trace_id === sourceTraceId ||
            fixed.connection_name === sourceTraceId)),
    )
    .flatMap((fixed) =>
      fixed.route.filter((point) => point.route_type === "via"),
    )
    .map((via) => ({
      via,
      reach: ((via.via_diameter ?? input.minViaPadDiameter ?? 0.6) + width) / 2,
    }))
  if (!vias.length) return (_path: Point[]) => true
  const original = trace.route.filter((point) => point.route_type === "wire")
  const same = (a: Point, b: Point) =>
    Math.abs(a.x - b.x) < 1e-8 && Math.abs(a.y - b.y) < 1e-8
  return (path: Point[]) => {
    if (path.length < 2) return true
    let prefix = 0,
      suffix = 0
    while (
      prefix < Math.min(path.length, original.length) &&
      same(path[prefix], original[prefix])
    )
      prefix++
    while (
      suffix < Math.min(path.length, original.length) &&
      same(
        path[path.length - 1 - suffix],
        original[original.length - 1 - suffix],
      )
    )
      suffix++
    for (const { via, reach } of vias) {
      const atStart = same(via, path[0])
      if (!atStart && !same(via, path.at(-1)!)) continue
      let along = 0
      for (let step = 1; step < path.length; step++) {
        const i = atStart ? step : path.length - step
        const a = path[atStart ? i - 1 : i]
        const b = path[atStart ? i : i - 1]
        const unchanged =
          options.preserveExistingApproach !== false &&
          (atStart ? i < prefix : i >= path.length - suffix + 1)
        if (
          !unchanged &&
          along > reach + 1e-9 &&
          Math.min(a.x, b.x) <= via.x + reach &&
          Math.max(a.x, b.x) >= via.x - reach &&
          Math.min(a.y, b.y) <= via.y + reach &&
          Math.max(a.y, b.y) >= via.y - reach &&
          pointSegmentDistanceToPoints(via, a, b) <= reach + 1e-9
        )
          return false
        // Only the initial land approach needs accumulated distance. Most
        // candidate copper is far away and needs just the bounding-box test.
        if (along <= reach + 1e-9) along += distance(a, b)
      }
    }
    return true
  }
}

export function terminalViaCopperIsClear(
  input: SimpleRouteJson,
  trace: Trace,
  path: Point[],
) {
  return createTerminalViaClearanceChecker(input, trace)(path)
}

/** Newly generated copper cannot grandfather an approach inside its via land. */
export function generatedTraceTerminalViasAreClear(
  input: SimpleRouteJson,
  trace: Trace,
) {
  const local = { ...input, traces: [trace] }
  let run: Wire[] = []
  const clear = () =>
    run.length < 2 ||
    createTerminalViaClearanceChecker(
      local,
      { ...trace, route: run },
      { preserveExistingApproach: false },
    )(run)
  for (const point of trace.route) {
    if (
      point.route_type !== "wire" ||
      (run.length && run[0].layer !== point.layer)
    ) {
      if (!clear()) return false
      run = []
    }
    if (point.route_type === "wire") run.push(point)
  }
  return clear()
}
