import { CopperIndex } from "./copper-index"
import { distance, pointSegmentDistanceToPoints } from "./geometry"
import { sharedPairSpacingReports } from "./shared-pair-spacing"
import type {
  ConnectionName,
  Point,
  SimpleRouteJson,
  Trace,
  Wire,
} from "./types"

type WireSegment = { a: Wire; b: Wire }
type LayerName = Wire["layer"]
type ConductorCouplingReport = {
  name: ConnectionName
  totalLengthMm: number
  uncoupledLengthMm: number
  coupledFraction: number
}
type PairCouplingReport = {
  connectionNames: [ConnectionName, ConnectionName]
  conductors: ConductorCouplingReport[]
  maxUncoupledLengthMm: number | null
  matched: boolean
}

type CouplingInterval = {
  start: number
  end: number
  tolerance: number
  errorAt: (position: number) => number
}

/** Distance to the nearest copper is 1-Lipschitz. Refine only intervals
 * whose midpoint cannot prove either coupling or separation; count the
 * unresolved sub-micron remainder as uncoupled. */
function uncoupledIntervalLength({
  start,
  end,
  tolerance,
  errorAt,
}: CouplingInterval): number {
  const middle = (start + end) / 2
  const radius = (end - start) / 2
  const error = errorAt(middle)
  if (error + radius <= tolerance) return 0
  if (error - radius > tolerance || end - start <= 0.0001) return end - start
  return (
    uncoupledIntervalLength({ start, end: middle, tolerance, errorAt }) +
    uncoupledIntervalLength({ start: middle, end, tolerance, errorAt })
  )
}

function conductorSegments({
  traces,
  connectionName,
}: {
  traces: Trace[]
  connectionName: ConnectionName
}): WireSegment[] {
  const segments: WireSegment[] = []
  for (const trace of traces) {
    if (
      trace.connection_name !== connectionName &&
      trace.source_trace_id !== connectionName
    )
      continue
    for (let i = 1; i < trace.route.length; i++) {
      const a = trace.route[i - 1]
      const b = trace.route[i]
      if (
        a.route_type === "wire" &&
        b.route_type === "wire" &&
        a.layer === b.layer
      )
        segments.push({ a, b })
    }
  }
  return segments
}

function copperIndexesByLayer(
  segments: WireSegment[],
): Map<LayerName, CopperIndex> {
  const layers = new Set(segments.map((segment) => segment.a.layer))
  return new Map(
    [...layers].map((layer) => [
      layer,
      new CopperIndex(
        segments
          .filter((segment) => segment.a.layer === layer)
          .map((segment) => ({
            ...segment,
            radius: segment.a.width / 2,
            layer,
            owners: [],
          })),
      ),
    ]),
  )
}

function copperEdgeGap({
  point,
  mate,
  wireWidth,
}: {
  point: Point
  mate: CopperIndex | undefined
  wireWidth: number
}): number {
  if (!mate) return Infinity
  return mate.distanceToPoint(
    point,
    (segment) =>
      pointSegmentDistanceToPoints(point, segment.a, segment.b) -
      (wireWidth + segment.radius * 2) / 2,
    wireWidth / 2,
  )
}

function measureConductorCoupling({
  route,
  connectionName,
  mateIndexes,
  gap,
  tolerance,
  maxUncoupledLength,
}: {
  route: WireSegment[]
  connectionName: ConnectionName
  mateIndexes: Map<LayerName, CopperIndex>
  gap: number
  tolerance: number
  maxUncoupledLength: number | undefined
}): ConductorCouplingReport {
  let uncoupled = 0,
    provedUncoupled = 0,
    total = 0
  const uncertainIntervals: CouplingInterval[] = []
  for (const { a, b } of route) {
    const span = distance(a, b),
      count = Math.max(1, Math.ceil(span / (tolerance / 2)))
    total += span
    const mate = mateIndexes.get(a.layer)
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count,
        p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      const error = Math.abs(
        copperEdgeGap({ point: p, mate, wireWidth: a.width }) - gap,
      )
      if (error + span / (2 * count) <= tolerance) continue
      uncoupled += span / count
      if (error - span / (2 * count) > tolerance) {
        provedUncoupled += span / count
        continue
      }
      if (
        maxUncoupledLength !== undefined &&
        provedUncoupled <= maxUncoupledLength + 1e-8
      )
        uncertainIntervals.push({
          start: (span * k) / count,
          end: (span * (k + 1)) / count,
          tolerance,
          errorAt: (position: number): number => {
            const fraction = position / span
            return Math.abs(
              copperEdgeGap({
                point: {
                  x: a.x + (b.x - a.x) * fraction,
                  y: a.y + (b.y - a.y) * fraction,
                },
                mate,
                wireWidth: a.width,
              }) - gap,
            )
          },
        })
    }
  }
  // Preserve a proven conservative pass. Only ambiguous intervals can
  // turn an apparent budget failure into a valid coupled route. A proven
  // uncoupled lower bound above the budget needs no finer measurement.
  if (
    maxUncoupledLength !== undefined &&
    uncoupled > maxUncoupledLength &&
    provedUncoupled <= maxUncoupledLength + 1e-8
  )
    for (const interval of uncertainIntervals)
      uncoupled +=
        uncoupledIntervalLength(interval) - (interval.end - interval.start)
  let coupledFraction = 0
  if (total > 0) coupledFraction = 1 - uncoupled / total
  return {
    name: connectionName,
    totalLengthMm: total,
    uncoupledLengthMm: uncoupled,
    coupledFraction,
  }
}

/** Measure total uncoupled copper per conductor in board-world mm (+X right,
 * +Y up). Fixed dogbones count too. Sampling reports a conservative interval:
 * ambiguous intervals count as uncoupled, never as proof of compliance. */
export function pairCouplingReports(
  input: SimpleRouteJson,
  traces: Trace[],
): PairCouplingReport[] {
  const shared = sharedPairSpacingReports(input, traces)
  const all = [...(input.traces ?? []), ...traces]
  return (input.differentialPairs ?? [])
    .filter(
      (p) => p.traceGap !== undefined || p.maxUncoupledLength !== undefined,
    )
    .map((pair) => {
      const routes = pair.connectionNames.map((connectionName) =>
        conductorSegments({ traces: all, connectionName }),
      )
      const gap =
        pair.traceGap ??
        input.minTraceToPadEdgeClearance ??
        input.defaultObstacleMargin ??
        0.075
      const tolerance = Math.max(0.002, gap * 0.1)
      const indexes = routes.map(copperIndexesByLayer)
      const conductors = routes.map((route, index) =>
        measureConductorCoupling({
          route,
          connectionName: pair.connectionNames[index],
          mateIndexes: indexes[1 - index],
          gap,
          tolerance,
          maxUncoupledLength: pair.maxUncoupledLength,
        }),
      )
      return {
        connectionNames: pair.connectionNames,
        conductors,
        maxUncoupledLengthMm: pair.maxUncoupledLength ?? null,
        matched:
          shared.find(
            (report) => report.connectionNames === pair.connectionNames,
          )!.matched &&
          (pair.maxUncoupledLength === undefined ||
            conductors.every(
              (c) => c.uncoupledLengthMm <= pair.maxUncoupledLength! + 1e-8,
            )),
      }
    })
}
