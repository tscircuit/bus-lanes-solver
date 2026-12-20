import { backwardFacingPackageTerminals } from "./backward-facing-package-terminals"
import { repairGridJogs } from "./repair-grid-jogs"
import {
  pairHasUnroutedNativePads,
  pairRouteKey,
  routeCoupledPair,
} from "./coupled-pair-routing"
import { fixedRouteLength } from "./route-lengths"
import { length } from "./geometry"
import { compactLaneLimit, negotiateLanes } from "./negotiate-lanes"
import type { Copper } from "./vector-scene"
import type { SimpleRouteJson, Trace } from "./types"

/** Independent signal layers can finish their bus before the next layer is
 * searched. Bound each fresh paired topology so a closed package approach
 * cannot consume the entire board's routing budget. */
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

/** Avoid locking a pair that would force every other lane past the compact
 * search budget. Joint negotiation can still move the pair and the lanes. */
function pairStretchesBus({
  input,
  paired,
}: {
  input: SimpleRouteJson
  paired: Trace[]
}): boolean {
  const pairNames = new Set(paired.map((t) => t.connection_name))
  for (const bus of input.buses ?? []) {
    if (bus.maxLengthSkew === undefined) continue
    if (bus.skewReference && bus.skewReference !== "range") continue
    const members = input.connections.filter((c) =>
      bus.connectionNames.includes(c.name),
    )
    if (members.every((c) => pairNames.has(c.name))) continue
    const longestFixed = Math.max(
      ...members.map((c) => fixedRouteLength(input, c.name)),
    )
    const budget = Math.max(
      bus.minLength ?? 0,
      compactLaneLimit(members) + longestFixed,
    )
    for (const trace of paired) {
      const name = trace.connection_name!
      if (!bus.connectionNames.includes(name)) continue
      const total = fixedRouteLength(input, name) + length(trace.route)
      if (total - bus.maxLengthSkew > budget + 1e-7) return true
    }
  }
  return false
}

export function* routeIndependentBuses(
  groups: SimpleRouteJson[],
  fixed: Copper[],
  widths: Map<string, number>,
  finish: (input: SimpleRouteJson, traces: Trace[]) => Trace[] | null,
): Generator<Trace[], Trace[] | null> {
  const completed: Trace[] = []
  for (const input of groups) {
    const pair = input.differentialPairs?.[0]
    const ordinary = input.connections.filter(
      (c) => !pair?.connectionNames.includes(c.name),
    )
    let solved: Trace[] | null = null
    const attemptedPairRoutes = new Set<string>()
    // Alternate nearby and distant handoffs for backward-facing packages;
    // consecutive neighboring retries often repeat the same closed topology.
    const variants = backwardFacingPackageTerminals(input)
      ? [0, 5, 1, 4, 2, 3]
      : [0, 1, 2, 3, 4, 5]
    for (const variant of variants) {
      if (solved) break
      let paired: Trace[] = []
      if (pair) {
        const search = routeCoupledPair(input, pair, fixed, {
          copper: [],
          penalty: 0,
          variant,
          excludedPairRoutes: attemptedPairRoutes,
        })
        let state = search.next(),
          steps = 0
        try {
          while (!state.done && steps++ < 12000) {
            yield completed
            state = search.next()
          }
        } finally {
          if (!state.done) search.return(null)
        }
        if (!state.done || !state.value) continue
        const pairKey = pairRouteKey(state.value)
        if (attemptedPairRoutes.has(pairKey)) continue
        attemptedPairRoutes.add(pairKey)
        paired = state.value
        if (pairStretchesBus({ input, paired })) continue
      }
      if (!ordinary.length) {
        solved = finish(input, paired)
        continue
      }
      const search = negotiateLanes({
        input: input,
        connections: ordinary,
        fixedCopper: fixed,
        pairedTraces: paired,
        traceWidths: widths,
        reportProgress: undefined,
        terminalLayers: new Map(),
        enableTerminalReservations: () => false,
        checkReachability: !!pair && pairHasUnroutedNativePads(input, pair),
      })
      let state = search.next(),
        steps = 0
      try {
        while (!state.done && steps++ < 12000) {
          yield [...completed, ...state.value]
          state = search.next()
        }
      } finally {
        if (!state.done) search.return(null)
      }
      if (state.done && state.value) {
        const repair = repairGridJogs(input, state.value, fixed)
        let repaired = repair.next(),
          repairSteps = 0
        try {
          while (!repaired.done && repairSteps++ < 6000) {
            yield [...completed, ...state.value]
            repaired = repair.next()
          }
        } finally {
          if (!repaired.done) repair.return(false)
        }
        if (!repaired.done || !repaired.value) continue
        solved = finish(input, state.value)
      }
    }
    if (!solved) return null
    completed.push(...solved)
    yield completed
  }
  return completed
}
