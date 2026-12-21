import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { isUnroutedComponentPad } from "./is-unrouted-component-pad"
import type { ConnectionName, SimpleRouteJson } from "./types"

/** Rank legal carriers for the first fanout, balancing pad density, bus
 * preferences and crossings. Generated handoffs can be renegotiated later. */
export function allocateSignalLayers(
  input: SimpleRouteJson,
  attempt: number,
): {
  layers: string[]
  physicalLayers: string[]
  groups: Set<ConnectionName>[]
  targets: Map<ConnectionName, string>
} {
  const physicalLayers = getCopperLayerNames(input.layerCount)
  if (input.allowedLayers?.some((layer) => !physicalLayers.includes(layer)))
    throw Error("Allowed signal layer is not in the physical stack")
  const layers = physicalLayers.filter(
    (layer) => !input.allowedLayers || input.allowedLayers.includes(layer),
  )
  if (!layers.length) throw Error("No allowed signal layers")
  // Matching buses constrain total copper lengths, not carrier-layer identity.
  // Only differential partners require a shared carrier layer.
  const names = new Set(input.connections.map((c) => c.name))
  for (const bus of input.buses ?? [])
    if (bus.connectionNames.some((name) => !names.has(name)))
      throw Error("Unknown bus member")
  const groups = input.connections.map((c) => new Set([c.name]))
  for (const members of [
    ...(input.differentialPairs ?? []).map((p) => p.connectionNames),
  ]) {
    const related = groups.filter((g) => members.some((n) => g.has(n)))
    if (members.some((n) => !related.some((g) => g.has(n))))
      throw Error("Unknown bus or differential pair member")
    const merged = new Set(related.flatMap((g) => [...g]))
    for (const group of related) groups.splice(groups.indexOf(group), 1)
    groups.push(merged)
  }
  // Co-locate small matching cohorts when they fit a fair share of the
  // available stack and their handoffs permit it. This is a routing preference,
  // not a bus invariant: oversized or mixed-handoff buses remain separate,
  // and a failed first allocation retries without bus-wide co-location.
  const layerShare = Math.ceil(input.connections.length / layers.length)
  const balancedCohorts =
    attempt === 0 &&
    (input.buses ?? []).every((bus) => bus.connectionNames.length <= layerShare)
  for (const bus of balancedCohorts ? (input.buses ?? []) : []) {
    const related = groups.filter((group) =>
      bus.connectionNames.some((name) => group.has(name)),
    )
    const merged = new Set(related.flatMap((group) => [...group]))
    if (merged.size > layerShare) continue
    const relatedBuses = (input.buses ?? []).filter((candidate) =>
      candidate.connectionNames.some((name) => merged.has(name)),
    )
    const members = input.connections.filter((connection) =>
      merged.has(connection.name),
    )
    if (
      !layers.some(
        (layer) =>
          relatedBuses.every(
            (candidate) =>
              !candidate.allowedLayers ||
              candidate.allowedLayers.includes(layer),
          ) &&
          members.every((connection) =>
            connection.pointsToConnect.every(
              (point) =>
                (point.layers ?? [point.layer]).includes(layer) ||
                isUnroutedComponentPad(input, connection, point),
            ),
          ),
      )
    )
      continue
    for (const group of related) groups.splice(groups.indexOf(group), 1)
    groups.push(merged)
  }
  groups.sort((a, b) => b.size - a.size)
  const load = new Map(layers.map((l) => [l, 0]))
  const targets = new Map<ConnectionName, string>()
  for (const group of groups) {
    const buses = (input.buses ?? []).filter((b) =>
      b.connectionNames.some((n) => group.has(n)),
    )
    const members = input.connections.filter((c) => group.has(c.name))
    const allowed = layers.filter(
      (layer) =>
        buses.every(
          (b) => !b.allowedLayers || b.allowedLayers.includes(layer),
        ) &&
        members.every((connection) =>
          connection.pointsToConnect.every(
            (point) =>
              (point.layers ?? [point.layer]).includes(layer) ||
              isUnroutedComponentPad(input, connection, point),
          ),
        ),
    )
    if (!allowed.length)
      throw Error(
        "Bus/pair has no common allowed signal layer; existing fanout handoffs cannot be dogboned again",
      )
    const preferred = buses
      .flatMap((b) => [b.preferredLayer, ...(b.preferredLayers ?? [])])
      .filter((l): l is string => !!l)
    const countVias = (l: string) =>
      members
        .flatMap((c) => c.pointsToConnect)
        .filter((p) => !(p.layers ?? [p.layer]).includes(l)).length
    const rank = (l: string) =>
      preferred.includes(l) ? preferred.indexOf(l) : preferred.length
    const layerCost = new Map(
      allowed.map((layer) => [
        layer,
        countVias(layer) +
          input.obstacles.filter(
            (o) => o.componentId && o.layers.includes(layer),
          ).length /
            8,
      ]),
    )
    const retryOrder = new Map(
      allowed.map((layer) => {
        const peers = allowed.filter(
          (other) =>
            rank(other) === rank(layer) &&
            layerCost.get(other) === layerCost.get(layer),
        )
        return [
          layer,
          (peers.indexOf(layer) - (attempt % peers.length) + peers.length) %
            peers.length,
        ]
      }),
    )
    allowed.sort((a, b) => {
      // Prefer explicit signal-layer intent, then balance via count against
      // pad-field congestion. Empty compatible layers retain zero-via routes.
      const via = layerCost.get(a)! - layerCost.get(b)!
      const crossingCost = (layer: string) => {
        const cross = (
          p: { x: number; y: number },
          q: { x: number; y: number },
          r: { x: number; y: number },
        ) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
        let crossings = 0
        for (const member of members)
          for (const other of input.connections) {
            if (targets.get(other.name) !== layer) continue
            const [p, q] = member.pointsToConnect,
              [r, s] = other.pointsToConnect
            if (
              cross(p, q, r) * cross(p, q, s) < 0 &&
              cross(r, s, p) * cross(r, s, q) < 0
            )
              crossings++
          }
        return crossings * (attempt === 1 ? 0 : 4) + load.get(layer)!
      }
      return (
        (group.size > 2
          ? rank(a) - rank(b) || via || crossingCost(a) - crossingCost(b)
          : via ||
            4 * (rank(a) - rank(b)) + crossingCost(a) - crossingCost(b)) ||
        retryOrder.get(a)! - retryOrder.get(b)!
      )
    })
    // Reconsider equally good layers without discarding load balancing.
    // Selecting the second-ranked layer for every group puts independent
    // buses onto the same crowded layer instead of exploring an alternative.
    const target = allowed[0]
    for (const name of group) targets.set(name, target)
    load.set(target, load.get(target)! + group.size)
  }

  return { physicalLayers, layers, groups, targets }
}
