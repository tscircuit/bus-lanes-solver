import { packageApproachRegions, pointInBox } from "./package-approach-regions"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { remapCurvedSegments } from "./remap-curved-segments"
import type { SimpleRouteJson, Trace, Wire } from "./types"
import { fixedCopper, routeCopper, VectorScene } from "./vector-scene"

/** Remove old individual tuning before rebuilding a pair's package approaches.
 * This deliberately invalidates length matching; callers must rematch and fully
 * validate the result. Shared corridors and immutable input copper stay fixed. */
export function shortenPairApproaches(
  input: SimpleRouteJson,
  traces: Trace[],
): Trace[] {
  const result = [...traces],
    fixed = fixedCopper(input)
  for (let i = 0; i < result.length; i++) {
    const t = result[i]
    if (!t.coupledSection) continue
    const [s, e] = t.coupledSection
    const coupledWire =
      t.route
        .slice(s, e + 1)
        .find((point): point is Wire => point.route_type === "wire") ??
      t.route.find((point): point is Wire => point.route_type === "wire")
    const connection = input.connections.find(
      (candidate) => candidate.name === t.connection_name,
    )
    if (!coupledWire || !connection) continue
    const layeredConnection =
      connection.pointsToConnect[0]?.layer === coupledWire.layer
        ? connection
        : {
            ...connection,
            pointsToConnect: connection.pointsToConnect.map((point, index) =>
              index === 0 ? { ...point, layer: coupledWire.layer } : point,
            ),
          }
    const scene = new VectorScene(input, layeredConnection, coupledWire.width, [
      ...fixed,
      ...result.flatMap(routeCopper),
    ])
    const regions = packageApproachRegions(
      input,
      coupledWire.width +
        (input.differentialPairs?.find((pair) =>
          pair.connectionNames.includes(t.connection_name ?? ""),
        )?.traceGap ?? 0.1) /
          2 +
        (input.minTraceToPadEdgeClearance ??
          input.defaultObstacleMargin ??
          0.075),
    )
    let prefixStart = s
    while (prefixStart > 0) {
      const previous = t.route[prefixStart - 1]
      if (
        previous?.route_type !== "wire" ||
        previous.layer !== coupledWire.layer
      )
        break
      prefixStart--
    }
    let suffixEnd = e
    while (suffixEnd + 1 < t.route.length) {
      const next = t.route[suffixEnd + 1]
      if (next?.route_type !== "wire" || next.layer !== coupledWire.layer) break
      suffixEnd++
    }
    const prefixLocal = regions.find((region) =>
      pointInBox(t.route[prefixStart], region.copper),
    )
    const prefixExternalCurve = (t.curvedSegments ?? []).some(
      (curveIndex) =>
        curveIndex > prefixStart &&
        curveIndex <= s &&
        (!prefixLocal ||
          !pointInBox(t.route[curveIndex - 1], prefixLocal.copper) ||
          !pointInBox(t.route[curveIndex], prefixLocal.copper)),
    )
    const prefixWires = (
      prefixExternalCurve
        ? reduceOrdinaryTurns(t.route.slice(prefixStart, s + 1), scene)
        : t.route.slice(prefixStart, s + 1)
    ).map((point) => ({
      ...point,
      route_type: "wire" as const,
      layer: coupledWire.layer,
      width: coupledWire.width,
    }))
    const suffixLocal = regions.find((region) =>
      pointInBox(t.route[suffixEnd], region.copper),
    )
    const suffixExternalCurve = (t.curvedSegments ?? []).some(
      (curveIndex) =>
        curveIndex > e &&
        curveIndex <= suffixEnd &&
        (!suffixLocal ||
          !pointInBox(t.route[curveIndex - 1], suffixLocal.copper) ||
          !pointInBox(t.route[curveIndex], suffixLocal.copper)),
    )
    const suffixWires = (
      suffixExternalCurve
        ? reduceOrdinaryTurns(t.route.slice(e, suffixEnd + 1), scene)
        : t.route.slice(e, suffixEnd + 1)
    ).map((point) => ({
      ...point,
      route_type: "wire" as const,
      layer: coupledWire.layer,
      width: coupledWire.width,
    }))
    const coupledStart = prefixStart + prefixWires.length - 1
    const route = [
      ...t.route.slice(0, prefixStart),
      ...prefixWires.slice(0, -1),
      ...t.route.slice(s, e + 1),
      ...suffixWires.slice(1),
      ...t.route.slice(suffixEnd + 1),
    ]
    result[i] = {
      ...t,
      route,
      curvedSegments: remapCurvedSegments(t, route),
      coupledSection: [coupledStart, coupledStart + e - s],
    }
  }
  return result
}
