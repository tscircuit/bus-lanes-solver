import { octileDistance } from "./negotiate-surface-channels"
import type { SimpleRouteJson } from "./types"

/** A skew-only pair can still share a trunk. Try to couple half the direct
 * span at the board clearance. In a tree, allow half a terminal pitch to
 * leave access for taps. These are search goals, never acceptance rules. */
export function preferPairCorridors(
  input: SimpleRouteJson,
): SimpleRouteJson | null {
  if (!input.differentialPairs?.length) return null
  const points = new Map(
    input.connections.map((c) => [c.name, c.pointsToConnect]),
  )
  const branched = input.connections.some((c) => c.pointsToConnect.length > 2)
  const paths = new Set(
    input.buses?.flatMap(
      (bus) =>
        bus.lengthMatchingPaths?.map((path) => path.connectionName) ?? [],
    ),
  )
  const traceGap =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const differentialPairs = []
  for (const pair of input.differentialPairs) {
    if (pair.traceGap !== undefined || pair.maxUncoupledLength !== undefined)
      return null
    const [p, n] = pair.connectionNames.map((name) => points.get(name))
    if (p?.length !== 2 || n?.length !== 2) return null
    const span = Math.max(
      octileDistance(p[0], p[1]),
      octileDistance(n[0], n[1]),
    )
    let maxUncoupledLength = span / 2
    if (branched) {
      const straight = Math.max(
        octileDistance(p[0], n[0]),
        octileDistance(p[1], n[1]),
      )
      const reversed = Math.max(
        octileDistance(p[0], n[1]),
        octileDistance(p[1], n[0]),
      )
      maxUncoupledLength += Math.min(straight, reversed) / 2
    }
    // A selected endpoint path may extend beyond the local pair. Leave
    // its final balance to the pass that sees the whole path.
    let lengthTolerance = 0
    if (pair.connectionNames.some((name) => paths.has(name)))
      lengthTolerance = pair.lengthTolerance
    differentialPairs.push({
      ...pair,
      lengthTolerance,
      traceGap,
      maxUncoupledLength,
    })
  }
  return { ...input, differentialPairs }
}
