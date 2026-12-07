import type { ConnectionName, SimpleRouteJson, Terminal } from "./types"

type DifferentialPair = NonNullable<
  SimpleRouteJson["differentialPairs"]
>[number]
type CopperLayer = Terminal["layer"]

/**
 * Pairs declared by length only (no trace gap, no uncoupled-length limit)
 * whose lanes belong to a bus with a skew bound. Such a pair has no coupled
 * polygon, yet its two lanes are tuned with the bus.
 */
export function getLengthOnlyPairsOfMatchedBuses(
  input: SimpleRouteJson,
): DifferentialPair[] {
  return (input.differentialPairs ?? []).filter(
    (pair) =>
      pair.traceGap === undefined &&
      pair.maxUncoupledLength === undefined &&
      (input.buses ?? []).some(
        (bus) =>
          bus.maxLengthSkew !== undefined &&
          pair.connectionNames.some((name: ConnectionName) =>
            bus.connectionNames.includes(name),
          ),
      ),
  )
}

/**
 * Carrier layers to offer both legs of each length-only pair: the layers that
 * both legs reach, so lane negotiation can keep the pair on one layer, even
 * when that is a single layer (a leg with a fixed approach reaches only the
 * layer its escape ends on). A pair is left out when a leg reaches no layer at
 * all. Throws when both legs reach layers but share none, since such a pair
 * cannot be routed on one layer.
 */
export function getSharedLayersOfLengthOnlyPairs(params: {
  pairs: DifferentialPair[]
  reachableLayers: ReadonlyMap<ConnectionName, CopperLayer[]>
}): Map<ConnectionName, CopperLayer[]> {
  const { pairs, reachableLayers } = params
  const sharedLayers = new Map<ConnectionName, CopperLayer[]>()
  for (const pair of pairs) {
    const [first, second] = pair.connectionNames.map((name: ConnectionName) =>
      reachableLayers.get(name),
    )
    if (!first?.length || !second?.length) continue
    const shared = first.filter((layer) => second.includes(layer))
    if (shared.length === 0)
      throw new Error(
        `Length-only pair ${pair.connectionNames.join(" and ")} has no carrier layer that both legs reach`,
      )
    for (const name of pair.connectionNames) sharedLayers.set(name, shared)
  }
  return sharedLayers
}
