import type { SimpleRouteJson } from "./types"

export function independentBusGroups(
  input: SimpleRouteJson,
): SimpleRouteJson[] | null {
  if ((input.buses?.length ?? 0) < 2) return null
  const constrained = new Set([
    ...(input.buses ?? []).flatMap((b) => b.connectionNames),
    ...(input.differentialPairs ?? []).flatMap((p) => p.connectionNames),
  ])
  if (
    input.connections.some(
      (c) =>
        !constrained.has(c.name) ||
        c.pointsToConnect.some((p) => p.layer !== c.pointsToConnect[0].layer),
    )
  )
    return null
  const layers = [
    ...new Set(input.connections.map((c) => c.pointsToConnect[0].layer)),
  ]
  if (layers.length < 2) return null
  const groups = layers.map((layer) => {
    const connections = input.connections.filter(
      (c) => c.pointsToConnect[0].layer === layer,
    )
    const names = new Set(connections.map((c) => c.name))
    const buses = (input.buses ?? []).filter((b) =>
      b.connectionNames.some((n) => names.has(n)),
    )
    const differentialPairs = (input.differentialPairs ?? []).filter((p) =>
      p.connectionNames.some((n) => names.has(n)),
    )
    if (
      buses.some((b) => b.connectionNames.some((n) => !names.has(n))) ||
      differentialPairs.some((p) =>
        p.connectionNames.some((n) => !names.has(n)),
      ) ||
      differentialPairs.length > 1
    )
      return null
    return { ...input, connections, buses, differentialPairs }
  })
  return groups.every((g) => g !== null) ? (groups as SimpleRouteJson[]) : null
}
