import { backwardFacingPackageTerminals } from "./backward-facing-package-terminals"
import { repairGridJogs } from "./repair-grid-jogs"
import {
  pairHasUnroutedNativePads,
  pairRouteKey,
  routeCoupledPair,
} from "./coupled-pair-routing"
import { negotiateLanes } from "./negotiate-lanes"
import type { Copper } from "./vector-scene"
import type { SimpleRouteJson, Trace } from "./types"

export { independentBusGroups } from "./independent-bus-groups"

/** Independent signal layers can finish their bus before the next layer is
 * searched. Bound each fresh paired topology so a closed package approach
 * cannot consume the entire board's routing budget. */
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
      // The pair and the remaining lanes try the same topology. Share its
      // search limit so an expensive pair cannot restart the budget.
      let stepsLeft = 12_000
      let paired: Trace[] = []
      if (pair) {
        const search = routeCoupledPair(input, pair, fixed, {
          copper: [],
          penalty: 0,
          variant,
          excludedPairRoutes: attemptedPairRoutes,
        })
        let state = search.next()
        try {
          while (!state.done && stepsLeft-- > 0) {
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
      let state = search.next()
      try {
        while (!state.done && stepsLeft-- > 0) {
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
