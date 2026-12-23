import { expect, test } from "bun:test"
import { allocateSignalLayers } from "../lib/allocate-signal-layers"
import { routeAlternateSignalDogbones } from "../lib/alternate-signal-dogbones"
import { length } from "../lib/geometry"
import {
  type PairCorridorPlan,
  planSharedPairCorridors,
} from "../lib/plan-shared-pair-corridors"
import {
  ownedSignalEscapes,
  signalDogboneOptions,
} from "../lib/repair-bus-dogbones"
import { withSkewRoundoffReserve } from "../lib/skew-roundoff-reserve"
import type { SimpleRouteJson } from "../lib/types"
import { createBlockedPairsBoard } from "./fixtures/blocked-pairs-board"

test("blocked pairs try every other quadrant when data lanes share their bus", () => {
  // With these lanes the first via sites come from another quadrant than they
  // would for the pairs alone.
  const dataLanes = [4.95, 5.75, 6.55].map((y, i) => ({
    name: `dq${i}`,
    from: [5.54, 5.3 + i * 0.5] as const,
    to: [16.54, y] as const,
  }))
  const input = withSkewRoundoffReserve(createBlockedPairsBoard(dataLanes))
  const { targets } = allocateSignalLayers(input, 0)
  const allocated = routeAlternateSignalDogbones(
    input,
    signalDogboneOptions(input, targets),
    0,
  )
  const pairNames = input.differentialPairs!.flatMap(
    (pair) => pair.connectionNames,
  )
  const escapes = ownedSignalEscapes(input, allocated.traces).filter((escape) =>
    pairNames.includes(escape.connection_name!),
  )
  const plans = planSharedPairCorridors({
    input: {
      ...input,
      connections: allocated.connections as SimpleRouteJson["connections"],
      traces: escapes,
    },
    terminalLayers: new Map(
      [...targets].map(([name, layer]) => [name, [layer]]),
    ),
    freshDogbones: true,
    preferPackageOnlyTuning: true,
    nativeInput: input,
    generatedEscapes: escapes,
  })
  let firstPlan: PairCorridorPlan | undefined
  while (!firstPlan) {
    const step = plans.next()
    if (step.done) throw Error("The pairs have no plan")
    firstPlan = step.value
  }
  plans.return(undefined)

  expect(firstPlan.traces).toHaveLength(6)
  const pairCopper = firstPlan.traces.reduce(
    (sum, trace) => sum + length(trace.route),
    0,
  )
  // The first via sites need 83.7 mm, the skipped quadrant only 78.2 mm.
  expect(pairCopper).toBeLessThan(79)
})
